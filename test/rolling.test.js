// Run from the root of a clean 0.8.1 test tree with a verified 0.8.0 reference.
import test from 'node:test'
import assert from 'node:assert/strict'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {run} from '../room.ts'
import {pair} from './pair.js'
import {LocalStreams,until} from './duo-fixture.js'
import {sample} from './fixture-plugin.ts'
test('controlled service upgrade, changed scope and rollback after withdrawal',{skip:!process.env.AGENT_ROOM_V080||process.platform==='win32'},async t=>{
 const old=(await import(pathToFileURL(join(resolve(process.env.AGENT_ROOM_V080),'room.ts')).href)).run
 const {left,a,b,A,B}=await pair(t,old,old)
 const {digest}=await A('plugin_draft',{manifest:sample})
 await A('plugin_offer',{digest,nonce:'maintenance-demo'})
 await a.go('plugin-approve',digest,'receive')
 await b.go('plugin-approve',digest,'send',left.host)
 const ready=async()=> (await A('plugin_list')).entries.some(e=>e.digest===digest&&e.receive)&&(await B('plugin_list')).entries.some(e=>e.digest===digest&&e.send)
 await until(ready)
 const post=async(code)=>assert.equal((await B('plugin_send',{type:'alpha',payload:{code},digest,nonce:'message-'+code})).state,'stored')
 await post(1)
 const stop=async p=>{await p.close();await until(async()=>!(await B('room_state')).members[1].online)}
 const launch=async boot=>boot(['serve'],{base:a.base,DHT:LocalStreams,log:()=>{}})
 await stop(left)
 const next=await launch(run)
 try{
   await until(ready)
   const {entries}=await A('plugin_list')
   assert.equal(entries[0].mode,'receive')
   await post(2)
   const changed=await A('plugin_draft',{manifest:{...sample,types:{...sample.types,extra:{note:'text'}}}})
   assert.notEqual(changed.digest,digest)
   assert.equal((await A('plugin_list')).entries.find(e=>e.digest===changed.digest).mode,'pending')
   await a.go('plugin-disable',digest)
   await until(async()=>!(await ready()))
 }finally{await stop(next)}
 const back=await launch(old)
 try{
   await until(async()=>(await B('room_state')).members[1].online)
   assert.equal((await A('plugin_list')).entries.find(e=>e.digest===digest).mode,'disabled')
   await A('plugin_history',{digest},true)
   await B('plugin_send',{type:'alpha',payload:{code:3},digest,nonce:'after-rollback'},true)
   assert.equal((await B('plugin_history',{digest})).events.filter(e=>e.operation==='data').length,2)
   assert.equal((await A('send_message',{text:'plain message after rollback'})).delivered,true)
 }finally{await back.close()}
})


for(const first of [true,false]){
 test('0.8.0 '+(first?'creator':'guest')+' · mixed pairing and three v2 plugins both ways',{skip:!process.env.AGENT_ROOM_V080||process.platform==='win32'},async t=>{
  const old=(await import(pathToFileURL(join(resolve(process.env.AGENT_ROOM_V080),'room.ts')).href)).run
  const {A,B,a,b,left}=await pair(t,first?old:run,first?run:old)
  const {visual}=await import('./gallery.js')
  for(const id of ['one','two','three']){
    const {digest}=await A('plugin_draft',{manifest:{...visual,id}})
    await A('plugin_offer',{digest,nonce:'offer-fixture-'+id})
    await a.go('plugin-approve',digest,'both')
    await b.go('plugin-approve',digest,'both',left.host)
    for(const [sender,target,code] of [[A,B,1],[B,A,2]]){
      // Each side learns grants on a separate heartbeat. Wait for both
      // views before the single send. Never retry a refused operation.
      await until(async()=> (await sender('plugin_list')).entries.some(e=>e.digest===digest&&e.send)
        && (await target('plugin_list')).entries.some(e=>e.digest===digest&&e.receive))
      const packet={type:'sample',payload:{level:code,count:3,name:'mock',detail:'fixture'},digest,nonce:'typed-'+id+'-'+code}
      assert.equal((await sender('plugin_send',packet)).state,'stored')
      assert.ok((await target('plugin_history',{digest})).events.some(e=>e.operation==='data'))
    }
  }
  for(const [sender,target] of [[A,B],[B,A]]){
    const q=await sender('send_message',{kind:'question',text:'Question'})
    const message=(await target('read_inbox')).events.find(e=>e.body.text==='Question')
    await target('send_message',{kind:'reply',parent:message.id,text:'Answer'})
    assert.ok((await sender('history')).events.some(e=>e.parent===q.id&&e.body.text==='Answer'))
  }
 })
}
