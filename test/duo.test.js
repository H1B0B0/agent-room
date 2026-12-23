import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
import {run,invite} from '../room.ts'
import {action,api} from '../client.ts'
import {openDB} from '../store.ts'
import {admissions,verification} from '../duo/access.ts'
import {PeerRoom} from '../duo/peer.ts'

import {LocalStreams,until,temporary,config,client} from './duo-fixture.js'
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
  db.run('UPDATE devices SET deadline=0')
  assert.equal(a.knock(g),'blocked')
  assert.equal(a.trusted(g),false)
  const sha='1'.repeat(40)
  assert.ok(invite(h,sha).includes(sha))
  assert.ok(!invite(h,'untrusted').includes('untrusted'))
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
