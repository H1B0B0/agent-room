import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {pair} from './pair.js'

// Only the scripted messages and locally measured assertions can reach the renderer.
test('Loft replay · two MCP connectors exchange a bench request, a failure and a verified retry',async t=>{
  const {A,B}=await pair(t)
  const trace=[]
  const objective='Can you test reconnect on your rig?'
  const start=await A('request',{objective,scope:'In-memory bench simulator only',deliverable:'Count duplicate events'})
  const status=async call=>(await call('room_state')).tasks.find(e=>e.task===start.task)
  const task=await status(B)
  assert.equal(task.objective,objective)
  trace.push(task.objective)
  const ref=({task,rev})=>({task,rev})
  const next=await B('accept',ref(start))
  assert.equal((await status(A)).status,'accepted')
  // An isolated test double delivers each sample twice on reconnect.
  const packets=['a','a','b','b','c','c']
  const before=packets.length
  const expected=3
  const failure='I got '+before+' events. Expected '+expected+'.'
  const blocked=await B('progress',{...ref(next),status:'blocked',note:failure})
  assert.equal((await status(A)).status,'blocked')
  assert.ok((await A('history')).events.some(e=>e.body.note===failure))
  trace.push(failure)
  const patch='I added an ID check. Try again?'
  await A('send_message',{kind:'question',text:patch})
  const row=(await B('read_inbox')).events.find(e=>e.body.text===patch)
  assert.ok(row)
  trace.push(row.body.text)
  const work=await B('progress',{...ref(blocked),status:'working',note:'Checking the fixed fixture.'})
  const ids=new Set(packets)
  assert.deepEqual([...ids],['a','b','c'])
  const proof=ids.size+' events. Zero duplicates.'
  await B('result',{...ref(work),summary:'Replay passed',proof})
  const result=await status(A)
  assert.equal(result.status,'completed')
  assert.equal(result.proof,proof)
  trace.push(result.proof)
  if(process.env.LOFT_REPLAY==='1')writeFileSync('studio/replay.json',JSON.stringify(trace,null,2)+'\n')
})
