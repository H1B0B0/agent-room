// Loopback only. No user profile, external service, model or hardware.
import {setup,assert} from './test/env.js'
import {api,action} from './client.ts'
let close!:()=>Promise<void>
const c=await setup({after:(fn:()=>Promise<void>)=>{close=fn}})
try {
  const one=await c.join('one'),two=await c.join('two')
  const a={token:one.token,url:c.url},b={token:two.token,url:c.url}
  const h=await c.join('observer','human')
  await h('control',{burst:120})
  const runs=[]
  let after=0
  for(let n=0;n<23;n++){
    const start=performance.now()
    const pending=api(b,'/inbox?after='+after+'&wait=4000')
    const ask=await action(a,'message',{to:'two',text:'ar-'+n,kind:'question'})
    const got=(await pending).events[0]
    assert.equal(got.id,ask.id)
    await action(b,'received',{ids:[got.id]})
    await action(b,'read',{ids:[got.id]})
    const wait=api(a,'/inbox?after='+after+'&wait=4000')
    const reply=await action(b,'message',{to:'one',text:got.body.text+' OK',kind:'reply',parent:got.id})
    const ack=(await wait).events[0]
    assert.equal(ack.parent,ask.id)
    assert.equal(ack.id,reply.id)
    assert.equal(ack.body.text,'ar-'+n+' OK')
    after=reply.id
    if(n>=3)runs.push(performance.now()-start)
  }
  runs.sort((a,b)=>a-b)
  console.log(JSON.stringify({scenario:'local HTTP round-trip, 2 scripted identities, 3 warm-ups then 20 samples',n:runs.length,median_ms:(runs[9]+runs[10])/2,p95_ms:runs[18],max_ms:runs[19]}))
}finally{await close()}
