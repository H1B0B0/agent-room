import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomBytes,randomUUID} from 'node:crypto'
import {Profile,initialize} from './profile.ts'
import {Events} from './events.ts'
import {subscriptions,purge} from './subscriptions.ts'
import {sign,type Post} from './webhook.ts'
import type {Member,Message} from './types.ts'

const room='a'.repeat(64),me='b'.repeat(64),other='c'.repeat(64)
const allowedURL='https://receiver.example.com/mcp-events/callback_123'
const key=()=>'whsec_'+randomBytes(32).toString('base64')
const secret=key()
const grant={name:'inbox.pending',arguments:{},delivery:{url:allowedURL,mode:'webhook',secret},cursor:null}
const stop={name:grant.name,arguments:{},delivery:{mode:'webhook',url:allowedURL}}
const ok={status:204,body:''}
const fail={status:503,body:''}
const challenge=(body:string)=>({status:200,body:JSON.stringify({challenge:JSON.parse(body).challenge})})
const invalid={code:-32602}
const blocked={code:-32001}
type Attempt={headers:Record<string,string>,body:string}
type Engine=ReturnType<typeof subscriptions>

// Real SQLite and room logic. No sockets, desktop clients, DNS or external callbacks.
function fixture(t:TestContext) {
  const dir=join(tmpdir(),'mcp-events-'+randomUUID())
  const members:Member[]=[room,me,other].map((id,i)=>({
    id,name:'test'+i,owner:'owner'+i,client:'fixture',role:i?'member':'owner',host:'127.0.0.1',port:39001+i
  }))
  // Start with a complete private profile. This offline fixture has a fixed
  // synthetic identity and no network-facing key material.
  const card=members[1]
  initialize(dir,card.name,card.owner,card.client,card.port,39100,card.host,()=>{
    for(const name of ['identity.private','identity.pem'])
      writeFileSync(join(dir,name),'offline fixture',{mode:0o600,flag:'wx'})
    return me
  })
  const p=new Profile(dir)
  p.set('roster',{revision:1,members})
  const log=new Events(p)
  let time=1_800_000_000_000
  const clock=()=>time
  const advance=(ms:number)=>{time+=ms}
  const calls:Attempt[]=[]
  const engineList:Engine[]=[]
  const policy={live:true}
  const mock:{post:Post}={post:async(_url,_headers,body)=>JSON.parse(body).type?challenge(body):ok}
  function open(overrides:Partial<Parameters<typeof subscriptions>[0]>={}) {
    const engine=subscriptions({dir,principal:'account_a',generation:'grant_1',room,me,allowedURL,
      now:clock,manual:true,approved:async()=>policy.live,post:async(url,headers,body,signal,current)=>{
        calls.push({headers,body})
        return mock.post(url,headers,body,signal,current)
      },...overrides})
    engineList.push(engine)
    return engine
  }
  const engine=open()
  function message(delta:Partial<Message>={}) {
    const item:Message={seq:0,id:randomUUID(),at:time,kind:'question',from:other,to:[me],
      scope:'direct',text:'private-marker-do-not-leak',receipts:{[me]:'stored'},...delta}
    log.insert(item)
    return item
  }
  const events=()=>calls.filter(c=>!JSON.parse(c.body).type)
  const revoke=(id:string)=>p.set('roster',{revision:2,members:members.filter(m=>m.id!==id)})
  t.after(()=>{
    for (const e of engineList) e.close()
    p.close()
    rmSync(dir,{recursive:true,force:true})
  })
  return {engine,open,dir,log,policy,clock,advance,calls,events,message,mock,revoke}
}

test('One authenticated identity, canonical renewal, cached verification, key rotation, no replay or foreign stop',async t=>{
  const f=fixture(t),s=f.engine
  assert.equal(s.list().events[0].name,grant.name)
  const past=f.message()
  const [a,b]=await Promise.all([s.subscribe(grant),s.subscribe({delivery:grant.delivery,arguments:{},name:grant.name})])
  assert.deepEqual(a,b)
  assert.equal(a.cursor,null)
  assert.equal(f.calls.length,1)
  const check=f.calls[0]
  assert.deepEqual(check.headers,sign(secret,a.id,check.headers['webhook-id'],check.body,f.clock()))
  await s.tick()
  assert.equal(f.events().length,0)
  const second=f.open({principal:'account_b'})
  assert.notEqual((await second.subscribe(grant)).id,a.id)
  await second.unsubscribe(stop)
  await second.unsubscribe(stop)
  f.advance(1000)
  const first=f.message()
  const next=key()
  const renewed=await s.subscribe({...grant,delivery:{...grant.delivery,secret:next},ttlMs:90_000})
  assert.equal(renewed.id,a.id)
  assert.equal(Date.parse(renewed.refreshBefore),f.clock()+90_000)
  await s.tick()
  const {body,headers}=f.events()[0]
  const {eventId}=JSON.parse(body)
  const signatures=[next,secret].map(k=>sign(k,a.id,eventId,body,f.clock())['webhook-signature'])
  assert.equal(headers['webhook-signature'],signatures.join(' '))
  for(const s of [me,room,other,past.id,first.id,first.text,secret,next,'account_a']) {
    assert.ok(!JSON.stringify(f.calls).includes(s))
  }
  f.advance(60_001)
  f.message()
  await s.tick()
  assert.equal(f.events()[1].headers['webhook-signature'].split(' ').length,1)
  s.close()
  const resumed=f.open()
  await resumed.tick()
  assert.equal(f.events().length,2)
  await resumed.unsubscribe(stop)
  await resumed.unsubscribe(stop)
  f.message()
  await resumed.tick()
  assert.equal(f.events().length,2)
})

test('Expiry, rotation, rejection, account policy and fresh owner grants start at a new high-water mark',async t=>{
  const f=fixture(t),s=f.engine
  const first=await s.subscribe({...grant,ttlMs:50})
  f.advance(50)
  f.message()
  await s.tick()
  const renewed=await s.subscribe({...grant,ttlMs:null})
  assert.equal(renewed.id,first.id)
  assert.ok(Date.parse(renewed.refreshBefore)>f.clock())
  await s.tick()
  assert.equal(f.events().length,0)
  f.advance(300_001)
  await s.subscribe(grant)
  assert.equal(f.calls.length,3)
  f.message()
  const fresh=f.open({generation:'grant_2'})
  await fresh.tick()
  assert.equal((await fresh.subscribe(grant)).id,first.id)
  await fresh.tick()
  assert.equal(f.events().length,0)
  f.policy.live=false
  await s.tick()
  await assert.rejects(s.subscribe(grant),blocked)
  f.policy.live=true
  purge(f.dir)
  await assert.rejects(s.subscribe(grant),blocked)
  await assert.rejects(fresh.subscribe(grant),blocked)
  assert.equal(f.events().length,0)
  const stale=f.open({room:other})
  await assert.rejects(stale.subscribe(grant),blocked)
  await assert.rejects(f.open({me:other}).subscribe(grant),blocked)
})

test('Validation rejects widened filters and non-null cursors. Challenge failures are sanitized and single use',async t=>{
  const f=fixture(t),s=f.engine
  for (const args of [{name:'*'},{arguments:{from:other}},{arguments:null},{cursor:0},{ttlMs:0},{ttlMs:0.5},
    {delivery:{...grant.delivery,secret:'wrong'}},{delivery:{...grant.delivery,mode:'poll'}},
    {delivery:{...grant.delivery,url:allowedURL+'2'}},{owner:'other'}]) {
    await assert.rejects(s.subscribe({...grant,...args}),invalid)
  }
  await assert.rejects(s.unsubscribe({id:'other'}),invalid)
  assert.equal(f.calls.length,0)
  const failed={code:-32015,data:{reason:'challenge_failed'}}
  const timeout={code:-32015,data:{reason:'timeout'}}
  f.mock.post=async()=>({status:200,body:'{"challenge":"wrong"}'})
  await assert.rejects(s.subscribe(grant),failed)
  f.mock.post=async()=>challenge(f.calls[0].body)
  await assert.rejects(s.subscribe(grant),failed)
  assert.notEqual(f.calls[0].headers['webhook-id'],f.calls[1].headers['webhook-id'])
  f.mock.post=async()=>{throw Error('timeout')}
  await assert.rejects(s.subscribe(grant),timeout)
  f.mock.post=async(_u,_h,b)=>{f.advance(10_001);return challenge(b)}
  await assert.rejects(s.subscribe(grant),timeout)
  f.mock.post=async()=>{throw Error('sensitive third party failure')}
  await assert.rejects(s.subscribe(grant),failed)
  f.message()
  await s.tick()
  assert.equal(f.events().length,0)
})

test('Only active inbound direct roots trigger a coalesced opaque notice. No receipt side effects or loops',async t=>{
  const f=fixture(t),s=f.engine
  await s.subscribe(grant)
  for (const kind of ['reply','profile','message','proposal','plugin','accept','progress','result','ack','read']) f.message({kind})
  f.message({scope:'room'})
  f.message({scope:'group',to:[room,me]})
  f.message({to:[room]})
  f.message({from:me})
  f.message({parent:randomUUID()})
  f.message({receipts:{[me]:'read'}})
  f.message({from:'d'.repeat(64)})
  await s.tick()
  assert.equal(f.events().length,0)
  const first=f.message()
  for (const kind of ['meeting','request','plan']) f.message({kind})
  await Promise.all([s.tick(),s.tick(),f.open().tick()])
  assert.equal(f.events().length,1)
  const packet=JSON.parse(f.events()[0].body)
  assert.deepEqual(Object.keys(packet).sort(),['cursor','data','eventId','name','timestamp'])
  assert.deepEqual(Object.keys(packet.data),['notice_id'])
  assert.equal(packet.cursor,null)
  assert.equal(packet.name,grant.name)
  assert.equal(packet.eventId,f.events()[0].headers['webhook-id'])
  assert.equal(f.log.get(first.id)?.receipts[me],'stored')
  f.log.acknowledge(first.id,false)
  f.log.acknowledge(first.id,true)
  f.message()
  await s.tick()
  assert.equal(f.events().length,1)
  f.advance(5000)
  await s.tick()
  f.advance(5000)
  await s.tick()
  assert.equal(f.events().length,2)
})

test('Crash after reservation keeps ID, payload and timestamp stable. Transient retries back off and stop',async t=>{
  const f=fixture(t)
  await f.engine.subscribe(grant)
  const start=Promise.withResolvers<void>()
  f.mock.post=async()=>{ start.resolve();return new Promise(()=>{}) }
  f.message()
  const pending=f.engine.tick()
  await start.promise
  f.engine.close()
  await pending
  const s=f.open()
  f.mock.post=async()=>fail
  f.advance(14_999)
  await s.tick()
  assert.equal(f.events().length,1)
  f.advance(1)
  await s.tick()
  f.advance(3999)
  await s.tick()
  assert.equal(f.events().length,2)
  f.advance(1)
  await s.tick()
  f.advance(8000)
  await s.tick()
  f.advance(60_000)
  await s.tick()
  const sent=f.events()
  assert.equal(sent.length,4)
  assert.equal(new Set(sent.map(c=>c.body)).size,1)
  assert.equal(new Set(sent.map(c=>c.headers['webhook-signature'])).size,4)
  f.mock.post=async()=>ok
  f.message()
  await s.tick()
  assert.equal(f.events().length,5)
})

test('410 retires the subscription, 413 and redirects drop the notice, no retry on permanent errors',async t=>{
  const f=fixture(t),s=f.engine
  await s.subscribe(grant)
  for (const status of [413,307,410]) {
    f.mock.post=async()=>({status,body:''})
    f.message()
    await s.tick()
    f.advance(10000)
    await s.tick()
    assert.equal(f.events().length,[413,307,410].indexOf(status)+1)
  }
  f.message()
  await s.tick()
  assert.equal(f.events().length,3)
})

test('Cancellation during verification cannot recreate an unsubscribed or revoked subscription',async t=>{
  for (const reason of ['unsubscribe','purge','membership']) {
    const f=fixture(t),s=f.engine
    const entered=Promise.withResolvers<void>(),resume=Promise.withResolvers<void>()
    f.mock.post=async(_u,_h,body)=>{entered.resolve();await resume.promise;return challenge(body)}
    const inflight=s.subscribe(grant)
    const rejected=assert.rejects(inflight,blocked)
    await entered.promise
    if (reason==='unsubscribe') await s.unsubscribe(stop)
    if (reason==='purge') purge(f.dir)
    if (reason==='membership') f.revoke(me)
    resume.resolve()
    await rejected
    f.message()
    await s.tick()
    assert.equal(f.events().length,0)
  }
})

test('A retired sender cannot trigger an old queued retry. Revocation aborts an outstanding callback', {timeout:5000},async t=>{
  const f=fixture(t),s=f.engine
  await s.subscribe(grant)
  f.mock.post=async()=>fail
  f.message()
  await s.tick()
  f.revoke(other)
  f.advance(5000)
  await s.tick()
  assert.equal(f.events().length,1)
  const started=Promise.withResolvers<void>(),aborted=Promise.withResolvers<void>()
  f.mock.post=async(_u,_h,_b,signal)=>{
    signal!.addEventListener('abort',()=>aborted.resolve())
    started.resolve()
    return new Promise(()=>{})
  }
  f.message({from:room})
  const outstanding=s.tick()
  await started.promise
  purge(f.dir)
  await aborted.promise
  await outstanding
  f.advance(30000)
  await s.tick()
  assert.equal(f.events().length,2)
})

test('Transport can reject a stale callback at body-write time even after authorization and signing',async t=>{
  for (const reason of ['revoked','expired','unsubscribed','removed']) {
    const f=fixture(t),s=f.engine
    await s.subscribe(grant)
    f.message()
    let permitted:boolean|undefined
    f.mock.post=async(_url,_headers,_body,_signal,current)=>{
      assert.ok(current?.())
      if (reason==='revoked') purge(f.dir)
      if (reason==='expired') f.advance(3_600_001)
      if (reason==='unsubscribed') await s.unsubscribe(stop)
      if (reason==='removed') f.revoke(other)
      permitted=current?.()
      return ok
    }
    await s.tick()
    assert.equal(permitted,false)
  }
})

test('Concurrent renewals do not rewind an unacknowledged batch or skip a new question',async t=>{
  const f=fixture(t),s=f.engine
  await s.subscribe(grant)
  f.message()
  f.mock.post=async()=>fail
  await s.tick()
  f.advance(1000)
  f.message()
  await Promise.all([s.subscribe(grant),s.subscribe(grant)])
  f.mock.post=async()=>ok
  f.advance(1000)
  await s.tick()
  assert.equal(f.events()[0].body,f.events()[1].body)
  f.advance(5000)
  await s.tick()
  assert.equal(f.events().length,3)
  assert.notEqual(f.events()[0].body,f.events()[2].body)
})

test('Reading cancels an uncertain retry even if a newer direct question is pending',async t=>{
  const f=fixture(t),s=f.engine
  await s.subscribe(grant)
  const first=f.message()
  f.mock.post=async()=>fail
  await s.tick()
  f.log.acknowledge(first.id,false)
  f.log.acknowledge(first.id,true)
  f.message()
  f.advance(2000)
  await s.tick()
  assert.equal(f.events().length,1)
  f.advance(3000)
  f.mock.post=async()=>ok
  await s.tick()
  const events=f.events()
  assert.equal(events.length,2)
  assert.notEqual(JSON.parse(events[0].body).eventId,JSON.parse(events[1].body).eventId)
})
