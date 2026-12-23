import test from 'node:test'
import {readFileSync} from 'node:fs'
import {sign} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {setup,assert,room} from './env.mjs'
import {enroll} from './enroll.mjs'
import {assertion} from '../assertion.mjs'

import {clones,details} from './fixture.mjs'
test('two clones · unpublished blocked, moving branch, signed exact SHA, replay, distinct hardware owner',async t=>{
  const c=await setup(t),a=await c.join('a','agent',['bench']),device=enroll(c,'claude','b')
  const b=c.user(device.p.token)
  const {git,right,sha,base,commit,push}=clones(c.dir)
  const ticket='P1'
  await a('claim',{ticket,title:'Fixture'})
  const offer={ticket,kind:'handoff',to:'b',context:'fixture only',constraints:'no checkout',
    expected:'read',deadline:Date.now()+60000,rev:1,git:{...details(sha,'a'),ref:'--upload-pack=ignored'}}
  const {id}=await a('request',offer)
  const accept=ref=>spawnSync(process.execPath,['handoff.mjs','--accept',device.path,right,ticket,String(id),ref],{env:c.env,encoding:'utf8'})
  await b('accept',{ticket,rev:2,request:id},403)
  await b('transfer',{ticket,rev:2,request:id,signature:'invalid'},403)
  assert.equal(accept(sha).status,1)
  assert.equal((await a.get()).jobs[0].owner,'a')
  assert.throws(()=>git(right,'cat-file','-t',sha))
  const newer=commit('new head');push()
  assert.equal(accept(newer).status,1)
  const res=accept(sha)
  assert.equal(res.status,0,res.stderr)
  assert.equal(git(right,'cat-file','-t',sha),'commit')
  assert.equal(git(right,'rev-parse','HEAD'),base)
  assert.ok(accept(sha).stdout.includes('already recorded'))
  const task=(await b.get()).jobs[0]
  assert.equal(task.owner,'b')
  assert.equal(task.requests[0].git.sha,sha)
  assert.equal(task.hardware.owner,'a')
  assert.equal(task.hardware.status,'unverified')
  assert.equal((await b.get('/events')).events.filter(e=>e.kind==='transfer').length,1)
  await b('finish',{ticket,rev:3,note:'cannot',proof:'no'},409)
  console.log('unavailable → pending; published SHA reachable, tip different, 1 acceptance; worktree unchanged')
})
test('competing signed acceptances · one transaction and stale revision rejection',async t=>{
  const c=await setup(t),a=await c.join('a'),device=enroll(c,'codex','b'),b=c.user(device.p.token)
  const ticket='Z'
  await a('claim',{ticket,title:'Race'})
  const {id}=await a('request',{ticket,rev:1,to:'b',kind:'handoff',context:'synthetic race',expected:'none',
    constraints:'simulation only',deadline:Date.now()+60000,git:details('1'.repeat(40))})
  const j=(await b.get()).jobs[0]
  const signature=sign(null,assertion(room,j,j.requests[0]),readFileSync(device.path+'.owner')).toString('base64url')
  const send=nonce=>fetch(c.url+'/act',{method:'POST',headers:{Authorization:'Bearer '+device.p.token,'Content-Type':'application/json'},
    body:JSON.stringify({op:'transfer',nonce,request:id,rev:2,ticket,signature})})
  const results=await Promise.all(['one-test','two-test'].map(send))
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
  const winner=results[0].status===200?'one-test':'two-test'
  assert.equal((await (await send(winner)).json()).duplicate,true)
  assert.equal((await b.get('/events')).events.filter(e=>e.kind==='transfer').length,1)
})

test('open test remains assigned across a change in code owner, proof goes to the new owner',async t=>{
  const c=await setup(t),a=await c.join('a'),device=enroll(c,'claude','b'),b=c.user(device.p.token)
  const bench=await c.join('bench','agent',['simulator'])
  const ticket='CODE'
  const fields={ticket,context:'synthetic only',constraints:'no device',expected:'report',deadline:Date.now()+90000}
  await a('claim',{ticket,title:'Sample'})
  const check=await a('request',{...fields,rev:1,kind:'test',capability:'simulator',to:'bench'})
  await bench('accept',{ticket,request:check.id,rev:2})
  const {id}=await a('request',{...fields,rev:3,to:'b',kind:'handoff',git:details('2'.repeat(40),'bench')})
  const job=(await b.get()).jobs[0]
  const signature=sign(null,assertion(room,job,job.requests[1]),readFileSync(device.path+'.owner')).toString('base64url')
  await b('transfer',{ticket,request:id,rev:4,signature})
  await bench('result',{ticket,rev:5,request:check.id,outcome:'inconclusive',summary:'No device',proof:'Simulated only'})
  const e=(await b.get('/inbox')).events.find(e=>e.kind==='result')
  assert.equal(e.parent,check.id)
  assert.equal(e.actor,'bench')
  assert.equal(e.body.owner,'b')
  await a('finish',{ticket,rev:6,note:'old owner',proof:'none'},403)
  await b('finish',{ticket,rev:6,note:'new owner',proof:'insufficient'},409)
})

