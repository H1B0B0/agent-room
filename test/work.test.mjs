import test from 'node:test'
import {setup,assert,sleep} from './env.mjs'
const future=()=>Date.now()+3600000
const ticket='CAM-1'
const spec=()=>({ticket,kind:'test',to:'b',capability:'bench',context:'Synthetic test',
  constraints:'Fixture only',expected:'Pass or fail',deadline:future()})
test('competing claims, path conflict, dependencies and bounded review',async t=>{
  const c=await setup(t),a=await c.join('a'),b=await c.join('b'),h=await c.join('h','human')
  await a('claim',{ticket,title:'Sample',files:['src/fake.ts']})
  await b('claim',{ticket,title:'Collision'},409)
  await b('claim',{ticket:'other',title:'Overlap',files:['src/fake.ts']},409)
  await b('claim',{ticket:'other',title:'Depends',depends:[ticket]})
  await b('progress',{ticket:'other',rev:1,note:'early',status:'working'},409)
  const plan={ticket,to:'b',text:'Compare samples',deadline:future()}
  await a('plan',{...plan,rev:1})
  await a('progress',{ticket,rev:2,note:'early',status:'working'},409)
  await a('feedback',{ticket,rev:2,decision:'approve',reason:'self'},403)
  await b('feedback',{ticket,rev:2,decision:'revise',reason:'add baseline'})
  await a('plan',{...plan,text:'Compare baseline and sample',rev:3})
  await b('feedback',{ticket,rev:4,decision:'revise',reason:'still missing fixture'})
  assert.equal((await a.get()).jobs[0].plan.state,'diverged')
  await a('plan',{...plan,rev:5},409)
  await a('resolve',{ticket,rev:5,reason:'skip'},403)
  await h('resolve',{ticket,rev:5,reason:'fixture verified in sandbox'})
  await a('finish',{ticket,rev:6,note:'ready',proof:'scenario fixture 1'})
  await b('progress',{ticket:'other',rev:1,note:'after',status:'working'})
})
test('capability, parallel work, timeouts, refusals, cancellation, stale revision, evidence',async t=>{
  const c=await setup(t),a=await c.join('a'),b=await c.join('b','agent',['bench']),h=await c.join('h','human')
  await a('claim',{ticket,title:'Synthetic',priority:'urgent'})
  await a('request',{...spec(),rev:1,capability:'absent'},422)
  const d=await a('request',{...spec(),rev:1})
  await b('decline',{ticket,rev:2,request:d.id,reason:'busy'})
  const f=await a('request',{...spec(),rev:3,deadline:Date.now()+1500})
  await sleep(1650)
  await b('accept',{ticket,request:f.id,rev:4},409)
  const j=(await a.get()).jobs[0]
  assert.equal(j.requests[1].status,'expired')
  assert.ok((await a.get('/inbox')).events.find(e=>e.kind==='escalation'))
  const g=await a('request',{...spec(),rev:5})
  await h('control',{paused:true})
  await h('cancel',{ticket,rev:6,request:g.id,reason:'pause'})
  await h('control',{paused:false})
  const r=await a('request',{...spec(),rev:7})
  await a('claim',{ticket:'parallel',title:'Other work'})
  await b('accept',{ticket,rev:8,request:r.id})
  await b('result',{ticket,rev:9,request:r.id,outcome:'pass',summary:'fake'},400)
  await b('result',{ticket,rev:9,request:r.id,outcome:'inconclusive',summary:'No device',proof:'sandbox only'})
  const current=(await a.get()).jobs[0]
  assert.equal(current.owner,'a')
  assert.deepEqual(current.hardware,{owner:'b',status:'inconclusive',proof:'sandbox only'})
  await a('finish',{ticket,rev:10,note:'wrong',proof:'x'},409)
  assert.ok((await a.get('/inbox')).events.some(e=>e.kind==='result' && e.parent===r.id))
})
