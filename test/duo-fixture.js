import assert from 'node:assert/strict'
import {duplexPair} from 'node:stream'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {readFileSync,mkdtempSync,readdirSync,rmSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {createInterface} from 'node:readline'
import {spawn} from 'node:child_process'
import {run} from '../room.ts'
import {profile} from '../client.ts'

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
  const init=await ask('initialize',{protocolVersion:'2025-11-25'})
  send({method:'notifications/initialized'})
  const list=await ask('tools/list')
  for(const name of ['history','mark_read','read_inbox','room_state','send_message'])assert.ok(list.tools.some(t=>t.name===name))
  const call=async(name,args={},failure=false)=>{
    const r=await ask('tools/call',{name,arguments:args})
    assert.equal(r.isError,failure,r.isError?r.content[0].text:undefined)
    const value=JSON.parse(r.content[0].text)
    return failure?value:value.untrusted_room_data
  }
  return Object.assign(call,{instructions:init.instructions,tools:async()=>(await ask('tools/list')).tools})
}

export {LocalStreams,until,temporary,config,client,run}
