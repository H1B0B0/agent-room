import test from 'node:test'
import assert from 'node:assert/strict'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {pair} from './pair.js'
import {temporary,until} from './duo-fixture.js'
import {api} from '../client.ts'
import {run} from '../room.ts'
import {openDB} from '../store.ts'
import {PeerRoom} from '../duo/peer.ts'

const msg={text:'offline question',kind:'question',nonce:'queue-001'}
const options={skip:process.platform==='win32'}
test('opt-in queue · live MCP, both ends restart, reciprocal delivery, cancel, revoke',options,async t=>{
  const {a,b,l,r,A,B,left,right,code}=await pair(t)
  const ready=async()=> (await A('room_state')).outbox.agreed&&(await B('room_state')).outbox.agreed
  await A('queue_message',msg,true)
  await a.go('outbox-on')
  await A('queue_message',msg,true)
  await b.go('outbox-on',left.host)
  await until(ready)
  await right.close()
  await until(async()=>!(await A('room_state')).members[1].online)
  await A('send_message',{text:'must not be queued'},true)
  await A('queue_message',{...msg,kind:'reply'},true)
  const sent=await A('queue_message',msg)
  assert.ok(sent.queued&&!sent.delivered)
  assert.equal((await A('queue_message',msg)).duplicate,true)
  await A('queue_message',{...msg,text:'modified'},true)
  assert.equal((await A('history')).events.find(e=>e.id===sent.id).delivery,'queued')
  await left.close()
  const restart=await a.go('serve')
  let back
  try{
    assert.equal((await A('room_state')).outbox.pending,1)
    back=await b.go('serve',left.host)
    await until(async()=>!(await A('room_state')).outbox.pending)
    const inbox=(await api(r,'/inbox')).events
    assert.equal(inbox.length,1)
    assert.equal(inbox[0].body.text,msg.text)
    assert.ok(!inbox[0].received&&!inbox[0].read)
    assert.equal((await A('history')).events.find(e=>e.id===sent.id).delivery,'stored')
    await B('queue_message',{...msg,text:'reverse'})
    await until(async()=>(await api(l,'/inbox')).events.some(e=>e.body.text==='reverse'))
    await back.close()
    await until(async()=>!(await A('room_state')).members[1].online)
    const cancel=await A('queue_message',{...msg,nonce:'queue-002'})
    await a.go('outbox-off')
    assert.equal((await A('history')).events.find(e=>e.id===cancel.id).delivery,'cancelled')
    await a.go('revoke',code)
    await A('queue_message',{...msg,nonce:'queue-003'},true)
  }finally{await back?.close();await restart.close()}
})

test('lost store ACK resolved by wire ID only, no second body or duplicate alert',async t=>{
  const side=guest=>{
    const s=openDB(temporary(t))
    t.after(()=>s.db.close())
    const p=new PeerRoom(s,'a'.repeat(64),guest)
    const code=s.invite(p.room,p.me,'agent')
    s.tx(()=>s.joinRoom({code}))
    p.queue.set(true)
    return p
  }
  const a=side(true),b=side(false)
  let bodies=0,hints=0
  b.onIncoming=()=>hints++
  const connect=()=>{
    a.attach(f=>{if(f.kind==='message')bodies++;b.receive(f)},()=>true)
    b.attach(f=>{if(f.kind!=='stored')a.receive(f)},()=>true)
    a.ping();b.ping()
  }
  connect()
  await a.action({name:a.me,role:'agent',room:a.room},{op:'queue_message',...msg})
  a.ping()
  assert.equal(a.queue.status().pending,1)
  a.detach();b.detach()
  connect()
  a.ping()
  assert.equal(a.queue.status().pending,0)
  assert.deepEqual([bodies,hints],[1,1])
})

for(const first of [false,true]){
  test('0.6.0 compatibility · old '+(first?'creator':'guest')+' without durable capability',
    {skip:!process.env.AGENT_ROOM_V060||options.skip},async t=>{
      const old=(await import(pathToFileURL(join(resolve(process.env.AGENT_ROOM_V060),'room.ts')).href)).run
      const {A,B,a,b,left}=await pair(t,first?old:run,first?run:old)
      const modern=first?B:A
      if(first)await b.go('outbox-on',left.host)
      else await a.go('outbox-on')
      await modern('queue_message',msg,true)
      assert.ok((await modern('room_state')).capabilities.tasks)
      await A('send_message',{text:'both ways'})
      const received=(await B('read_inbox')).events[0]
      await B('send_message',{text:'yes',kind:'reply',parent:received.id})
      assert.equal((await A('read_inbox')).events[0].body.text,'yes')
    })
}
