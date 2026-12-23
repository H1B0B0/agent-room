import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {pair} from './pair.js'
import {temporary} from './duo-fixture.js'
import {PeerRoom} from '../duo/peer.ts'
import {openDB} from '../store.ts'
import {api} from '../client.ts'

const ask={objective:'Verify sample',scope:'Fixture only',deliverable:'Short report'}
const ref=({task,rev})=>({task,rev})
test('MCP delegation · both directions, read vs accept, evidence, refusal, cancellation, deadline and revocation',{skip:process.platform==='win32'},async t=>{
  const {A,B,a,l,r,code}=await pair(t)
  for(const [sender,target,who] of [[A,B,r],[B,A,l]]){
    assert.equal((await sender('room_state')).capabilities.tasks,true)
    const start=await sender('request',{...ask,nonce:'idem-request-123'})
    assert.equal((await sender('request',{...ask,nonce:'idem-request-123'})).duplicate,true)
    assert.equal((await sender('request',{...ask,scope:'changed',nonce:'idem-request-123'},true)).includes('409'),true)
    const row=(await api(who,'/inbox')).events.find(e=>e.body.task===start.task)
    assert.ok(row&&!row.read&&!row.received)
    await target('read_inbox')
    await target('mark_read',{ids:[row.id]})
    const status=async agent=>(await agent('room_state')).tasks.find(e=>e.task===start.task)
    assert.equal((await status(target)).status,'pending')
    await sender('accept',ref(start),true)
    await target('result',{...ref(start),summary:'Too early',proof:'None'},true)
    const accepted=await target('accept',ref(start))
    assert.equal((await status(sender)).status,'accepted')
    await target('decline',{...ref(start),reason:'late'},true)
    const blocked=await target('progress',{...ref(accepted),status:'blocked',note:'missing synthetic sample'})
    assert.equal((await status(sender)).status,'blocked')
    const working=await target('progress',{...ref(blocked),status:'working',note:'fixture ready'})
    await target('result',{...ref(working),summary:'nothing'},true)
    const done=await target('result',{...ref(working),summary:'all good',proof:'2/2 synthetic cases'})
    for(const actor of [sender,target]){
      const task=await status(actor)
      assert.equal(task.status,'completed')
      assert.equal(task.rev,done.rev)
      assert.equal(task.proof,'2/2 synthetic cases')
    }
    await sender('cancel',{...ref(done),reason:'closed'},true)
    const no=await sender('request',ask)
    await target('decline',{...ref(no),reason:'no access'})
    const cancel=await sender('request',ask)
    await sender('cancel',{...ref(cancel),reason:'unneeded'})
    await target('accept',ref(cancel),true)
    const all=(await sender('room_state')).tasks
    assert.equal(all.find(x=>x.task===no.task).status,'declined')
    assert.equal(all.find(x=>x.task===cancel.task).status,'cancelled')
    await sender('request',{...ask,deadline:Date.now()-1},true)
  }
  await a.go('revoke',code)
  await A('request',ask,true)
})

// Two real SQLite stores and a deterministic frame switch for transport cuts.
function endpoints(t){
  const host=randomBytes(32).toString('hex')
  const peer=guest=>{
    const db=openDB(temporary(t))
    t.after(()=>db.db.close())
    const p=new PeerRoom(db,host,guest)
    db.invite(p.room,p.me,'agent')
    const user={role:'agent',room:p.room,name:p.me}
    return {p,call:(op,data,nonce=randomBytes(12).toString('hex'))=>p.action(user,{op,nonce,...data}),list:()=>p.snapshot({}).tasks}
  }
  const a=peer(false),b=peer(true)
  let mode='normal',queue=[],actions=0
  function wire(to,msg){
    if(msg.kind==='task')actions++
    if(mode==='drop-ack'&&msg.kind==='stored'||mode==='drop-action'&&msg.kind==='task')return
    if(mode==='hold'&&msg.kind==='task'){queue.push(()=>to.p.receive(msg));return}
    to.p.receive(msg)
  }
  function reconnect(){
    mode='normal'
    a.p.attach(msg=>wire(b,msg),()=>true)
    b.p.attach(msg=>wire(a,msg),()=>true)
    // Fresh challenges negotiate first. Only the next heartbeat may inspect
    // pending revisions, so a legacy peer sees no recovery request.
    a.p.ping();b.p.ping()
    a.p.ping();b.p.ping()
  }
  reconnect()
  return {a,b,reconnect,count:()=>actions,set:x=>mode=x,flush:()=>{mode='normal';for(const f of queue)f();queue=[]}}
}
test('interrupted delegation · reconcile identifiers after reconnect, never replay a command',async t=>{
  for(const kind of ['drop-ack','drop-action']){
    const e=endpoints(t)
    e.set(kind)
    const result=e.a.call('request',ask,'cut-test-001')
    e.a.p.detach();e.b.p.detach()
    await assert.rejects(result,/unconfirmed/)
    e.reconnect()
    assert.equal(e.a.list().length,kind==='drop-ack'?1:0)
    assert.equal(e.b.list().length,e.a.list().length)
    if(kind==='drop-ack'){
      const same=await e.a.call('request',ask,'cut-test-001')
      assert.equal(same.duplicate,true)
      assert.equal(same.task,e.b.list()[0].task)
    }else await assert.rejects(e.a.call('request',ask,'cut-test-001'),/rejected/)
    assert.equal(e.count(),1)
  }
})
test('concurrent accept and cancel converge, duplicate actions are bounded',async t=>{
  const e=endpoints(t)
  const q=await e.a.call('request',ask)
  e.set('hold')
  const decision=e.b.call('accept',ref(q))
  await assert.rejects(e.b.call('decline',{...ref(q),reason:'racing'}),/pending/)
  const cancellation=e.a.call('cancel',{...ref(q),reason:'no longer needed'})
  e.flush()
  await Promise.allSettled([decision,cancellation])
  for(const end of [e.a,e.b])assert.equal(end.list()[0].status,'cancelled')
  assert.equal(e.a.list()[0].rev,e.b.list()[0].rev)
})
test('request deadline expires without creating a result or accepting late',async t=>{
  const e=endpoints(t)
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  const q=await e.a.call('request',{...ask,deadline:Date.now()+500})
  t.mock.timers.tick(1000)
  assert.equal(e.a.list()[0].status,'expired')
  await assert.rejects(e.b.call('accept',ref(q)),/expired/)
})

test('a valid dependent step confirms a lost receipt without a second request',async t=>{
  const e=endpoints(t)
  e.set('drop-ack')
  const result=e.a.call('request',ask)
  const q=e.b.list()[0]
  e.set('normal')
  const accepted=await e.b.call('accept',ref(q))
  assert.equal((await result).task,q.task)
  assert.equal(e.a.list()[0].rev,accepted.rev)
  assert.equal(e.count(),2)
})
