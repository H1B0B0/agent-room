import test from 'node:test'
import {setup,assert} from './env.mjs'
import {enroll} from './enroll.mjs'
import {spawnSync} from 'node:child_process'
test('Desktop evidence checker requires both directions and distinct ordered receipts',async t=>{
  const c=await setup(t),a=await c.join('a'),b=await c.join('b'),h=enroll(c,'human','human','human')
  const run=(...args)=>spawnSync(process.execPath,['check-desktop.mjs',h.path,'a','b',...args],{env:c.env,encoding:'utf8'})
  const start=run()
  assert.equal(start.status,0)
  const id=start.stdout.match(/Run ID: ([a-f0-9]+)/)[1]
  assert.equal(run(id).status,1)
  for(const [from,to,sender,target,suffix] of [[a,b,'a','b','A'],[b,a,'b','a','B']]){
    const text='AR-'+id+'-'+suffix
    const q=await from('message',{kind:'question',to:target,text})
    await to('received',{ids:[q.id]})
    await to('read',{ids:[q.id]})
    if(suffix==='B')assert.equal(run(id).status,1)
    await to('message',{kind:'reply',to:sender,parent:q.id,text:text+' OK'})
  }
  assert.equal(run(id).status,0)
})
