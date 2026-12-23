import test from 'node:test'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {setup,assert} from './env.mjs'
import {origin} from '../client.mjs'
import {pointer} from '../notify.mjs'

import {enroll} from './enroll.mjs'
async function mcp(t,c,name,type,channel=false) {
  const {path,p,snippet,env}=enroll(c,type,name)
  assert.ok(snippet.includes(path) && snippet.includes('connector.mjs'))
  const child=spawn(process.execPath,['connector.mjs'],{env:{...env,AGENT_ROOM_CONFIG:path,AGENT_ROOM_CLAUDE_CHANNEL:channel?'1':'0'}})
  t.after(()=>child.kill())
  const pending=new Map(),notices=[]
  let id=0
  createInterface({input:child.stdout}).on('line',line=>{
    const packet=JSON.parse(line)
    if(packet.id)pending.get(packet.id)?.(packet.result)
    else notices.push(packet)
  })
  const send=o=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...o})+'\n')
  const ask=(method,params={})=>new Promise((resolve,reject)=>{
    const key=++id, timer=setTimeout(()=>reject(Error('MCP timeout')),16000)
    pending.set(key,v=>{clearTimeout(timer);pending.delete(key);resolve(v)})
    send({id:key,method,params})
  })
  const init=await ask('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'script',version:'1'}})
  assert.equal(init.protocolVersion,'2025-11-25')
  assert.equal(!!init.capabilities.experimental,channel)
  send({method:'notifications/initialized'})
  const list=await ask('tools/list')
  assert.ok(list.tools.find(t=>t.name==='read_inbox'))
  const call=async(name,args={})=>{
    const r=await ask('tools/call',{name,arguments:args})
    assert.equal(r.isError,false,r.isError?r.content[0].text:'')
    return JSON.parse(r.content[0].text).untrusted_room_data
  }
  return {call,name,notices,user:c.user(p.token)}
}
test('real stdio MCP clients · two markers, correlated replies, neutral channel, no self-ack',async t=>{
  const c=await setup(t),a=await mcp(t,c,'north','codex'),b=await mcp(t,c,'south','claude',true)
  assert.deepEqual((await a.call('attention')).items,[])
  for(const [from,to,marker] of [[a,b,'AR-first'],[b,a,'AR-return']]){
    const {id}=await from.call('send_message',{kind:'question',to:to.name,text:marker})
    const stored=(await from.call('history')).events.find(e=>e.id===id)
    assert.equal(stored.body.text,marker)
    assert.ok(!stored.received && !stored.read)
    const received=(await to.call('read_inbox')).events.find(e=>e.id===id)
    assert.equal(received.body.text,marker)
    await to.call('mark_read',{ids:[id]})
    await to.call('send_message',{kind:'reply',to:from.name,parent:id,text:marker+' OK'})
    const reply=(await from.call('read_inbox')).events.find(e=>e.parent===id)
    assert.equal(reply.body.text,marker+' OK')
    assert.equal(reply.actor,to.name)
    const e=(await from.call('history')).events.find(e=>e.id===id)
    assert.ok(e.received && e.read)
    console.log(marker,'stored',id,'received and marked read by',to.name,'reply',reply.id,'parent',reply.parent)
  }
  assert.equal(a.notices.length,0)
  assert.deepEqual(b.notices.map(n=>n.params),[{content:pointer,meta:{}}])
})
test('reject off-device HTTP and credentials or data in URL',()=>{
  for(const u of ['http://example.test','https://a:b@example.test','https://example.test?q=test','https://example.test/#q','https://example.test/path']) assert.throws(()=>origin(u))
})
