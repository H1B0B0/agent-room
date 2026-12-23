import {test} from 'node:test'
import assert from 'node:assert/strict'
import {duplexPair} from 'node:stream'
import {createHash,randomBytes} from 'node:crypto'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {readFileSync,mkdirSync,mkdtempSync,readdirSync,rmSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {createInterface} from 'node:readline'
import {spawn} from 'node:child_process'
import {run} from '../room.ts'
import {action,api,profile} from '../client.ts'
import {openDB} from '../store.ts'
import {admissions,verification} from '../duo/access.ts'
import {PeerRoom} from '../duo/peer.ts'

// Stream fixture only. Never connect to the public DHT from automated tests.
class LocalStreams {
  static servers=new Map()
  static keyPair(seed){return {publicKey:createHash('sha256').update(seed).digest(),secretKey:seed}}
  createServer(opts,attach){
    let id
    return {
      async listen(key){id=key.publicKey.toString('hex');LocalStreams.servers.set(id,{opts,attach})},
      async close(){LocalStreams.servers.delete(id)}
    }
  }
  connect(key,{keyPair}){
    const [a,b]=duplexPair()
    a.remotePublicKey=key
    b.remotePublicKey=keyPair.publicKey
    const target=LocalStreams.servers.get(key.toString('hex'))
    a.on('close',()=>b.destroy())
    b.on('close',()=>a.destroy())
    setImmediate(()=>{
      if(!target||target.opts.firewall(keyPair.publicKey)){a.destroy();return}
      a.emit('open')
      target.attach(b)
    })
    return a
  }
  async destroy(){}
}
const until=async f=>{
  for(let i=0;i<110;i++){
    if(await f())return
    await delay(100)
  }
  assert.fail('state timeout')
}
function temporary(t){
  const dir=mkdtempSync(join(tmpdir(),'duo-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
const config=session=>profile(join(session.home,readdirSync(session.home).find(p=>p.startsWith('pair-')),'agent.room-profile.json'))

// Start the exact private MCP snapshot installed by room.ts.
async function client(t,session) {
  const home=join(session.home,readdirSync(session.home).find(p=>p.startsWith('pair-')))
  const spec=JSON.parse(readFileSync(join(home,'binding.json'),'utf8'))
  assert.ok(spec.args.includes('--duo'))
  const child=spawn(spec.command,spec.args,{stdio:['pipe','pipe','inherit']})
  t.after(()=>child.kill())
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  let id=0
  const send=o=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...o})+'\n')
  const ask=async(method,params={})=>{
    send({id:++id,method,params})
    const answer=JSON.parse((await lines.next()).value)
    assert.equal(answer.id,id)
    return answer.result
  }
  await ask('initialize',{protocolVersion:'2025-11-25'})
  send({method:'notifications/initialized'})
  const list=await ask('tools/list')
  assert.deepEqual(list.tools.map(t=>t.name).sort(),['history','mark_read','read_inbox','room_state','send_message'])
  return async(name,args={},failure=false)=>{
    const r=await ask('tools/call',{name,arguments:args})
    assert.equal(r.isError,failure,r.isError?r.content[0].text:undefined)
    const value=JSON.parse(r.content[0].text)
    return failure?value:value.untrusted_room_data
  }
}
export async function scenario(t,DHT){
  const dir=temporary(t)
  const computer=x=>{
    const project=join(dir,x,'project'),base=join(dir,x,'private'),lines=[]
    mkdirSync(project,{recursive:true})
    return {project,base,lines,go:(...args)=>run(args,{DHT,base,log:s=>lines.push(s)})}
  }
  const a=computer('left'),b=computer('right')
  let left=await a.go('create','codex',a.project),right
  t.after(async()=>{await right?.close();await left?.close()})
  const host=left.host,lc=config(left)
  const online=async p=>(await api(p,'/state')).members.every(m=>m.online)
  const board=async p=>(await fetch(p.url)).text()
  assert.match(a.lines.join(' '),new RegExp('join '+host+' CLIENT'))
  assert.ok(!a.lines.join(' ').includes(lc.token))
  assert.equal(await online(lc),false)
  await assert.rejects(action(lc,'message',{text:'do not queue'}),/peer offline/)
  assert.match(await board(lc),/Hors ligne/)
  right=await b.go('join',host,'codex',b.project)
  const rc=config(right)
  assert.ok(!b.lines.join(' ').includes(rc.token))
  assert.notEqual(rc.token,lc.token)
  await until(()=>b.lines.some(line=>line.startsWith('Code à confirmer')))
  const code=b.lines.join(' ').match(/confirmer .*?· ([a-f0-9]{16})/)[1]
  assert.equal(await online(rc),false)
  await assert.rejects(a.go('allow','0'.repeat(16)))
  await assert.rejects(api({url:rc.url,token:lc.token},'/state'),/401/)
  await a.go('allow',code)
  await until(async()=>await online(lc)&&await online(rc))
  assert.match(await board(rc),/Les deux instances sont connectées/)
  const agentA=await client(t,left),agentB=await client(t,right)
  assert.ok((await agentB('room_state')).members.every(x=>x.online))
  const q=await agentA('send_message',{to:'Peer_B',text:'probe',kind:'question',nonce:'request_001'})
  assert.equal(q.delivered,true)
  const repeat=await action(lc,'message',{to:'Peer_B',text:'probe',kind:'question',nonce:'request_001'})
  assert.equal(repeat.duplicate,true)
  const got=(await agentB('read_inbox')).events
  assert.equal(got.length,1)
  await agentB('mark_read',{ids:[got[0].id]})
  await agentB('send_message',{text:'probe OK',kind:'reply',parent:got[0].id})
  const events=(await agentA('history')).events
  assert.ok(events.find(e=>e.id===q.id).read)
  assert.equal(events.at(-1).parent,q.id)
  await left.close()
  await until(async()=>!(await online(rc)))
  assert.match(await agentB('send_message',{text:'offline 1'},true),/peer offline/)
  left=await a.go('create','codex',a.project)
  await until(async()=>await online(lc)&&await online(rc))
  assert.equal((await api(lc,'/inbox')).events.length,1)
  await right.close()
  await until(async()=>!(await online(lc)))
  await assert.rejects(action(lc,'message',{text:'offline 2'}),/peer offline/)
  right=await b.go('join',host,'codex',b.project)
  await until(async()=>await online(lc)&&await online(rc))
  assert.equal((await api(rc,'/inbox')).events.length,1)
  await a.go('revoke',code)
  await until(async()=>!(await online(lc))&&!(await online(rc)))
  await assert.rejects(action(rc,'message',{text:'blocked'}),/peer offline/)
  await assert.rejects(a.go('allow',code))
}
test('Duo entry point · isolated profiles, direct stream double, consent, both directions, both stops, reconnect without queue, revoke',t=>scenario(t,LocalStreams))

test('Duo trust · one device only, expired code rejected, no takeover after revocation',t=>{
  const db=openDB(temporary(t)); t.after(()=>db.db.close())
  const id=()=>randomBytes(32).toString('hex')
  const h=id(),g=id(),stranger=id(),code=verification(h,g)
  const a=admissions(db,h)
  assert.equal(a.knock(g),'waiting')
  db.run('UPDATE devices SET deadline=0')
  assert.throws(()=>a.decide('allow',code))
  a.knock(g)
  a.decide('allow',code)
  assert.equal(a.knock(stranger),'blocked')
  a.decide('revoke',code)
  assert.throws(()=>a.decide('revoke',code))
  assert.equal(a.knock(g),'blocked')
  assert.equal(a.knock(stranger),'blocked')
})
test('silent peer stays offline, stale heartbeat expires and an interrupted transmission never resends',async t=>{
  const s=openDB(temporary(t)); t.after(()=>s.db.close())
  const p=new PeerRoom(s,'a'.repeat(64),false)
  const me={room:p.room,name:p.me,role:'agent'}
  s.invite(p.room,p.me,'agent')
  const frames=[]
  p.attach(x=>frames.push(x),()=>true)
  p.ping()
  assert.equal(p.online,false)
  const pong={kind:'pong',id:frames[0].id}
  assert.equal(p.receive(pong),true)
  assert.equal(p.receive(pong),false)
  assert.equal(p.online,true)
  const msg={op:'message',nonce:'test_request',text:'check'}
  const result=p.action(me,msg)
  p.detach()
  await assert.rejects(result,/unconfirmed/)
  p.attach(x=>frames.push(x),()=>true)
  p.ping()
  p.receive({kind:'pong',id:frames.at(-1).id})
  await assert.rejects(p.action(me,msg),/unconfirmed/)
  assert.equal(frames.filter(x=>x.kind==='message').length,1)
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  t.mock.timers.tick(7100)
  assert.equal(p.online,false)
  await assert.rejects(p.action(me,{...msg,nonce:'new_nonce'}),/offline/)
})
