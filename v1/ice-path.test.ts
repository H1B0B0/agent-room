import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {createSocket,type RemoteInfo} from 'node:dgram'
import {once} from 'node:events'
import os from 'node:os'
import {discoverIPv4,iceRuntime} from './ice.ts'
import {setTimeout as wait} from 'node:timers/promises'
import {openPath,validAdvertisement,validBind,validTarget} from './ice-path.ts'
import {bindingSuccess,iceFixture} from './ice-fixture.test.ts'
import type {Endpoint} from './endpoint.ts'

const host='127.0.0.1'
const local=(port:number)=>({host,port})
async function until(check:()=>boolean){
  const end=performance.now()+4000
  while(!check()){
    if(performance.now()>=end)assert.fail('Timed out waiting for isolated UDP traffic')
    await wait(5)
  }
}
async function mailbox(t:TestContext){
  const socket=createSocket('udp4')
  t.after(()=>socket.close())
  const received:{data:Buffer,r:RemoteInfo}[]=[]
  socket.on('message',(data,r)=>received.push({data,r}))
  socket.bind(0,host)
  await once(socket,'listening')
  const address=local(socket.address().port)
  const send=(to:Endpoint,data:string|Buffer)=>new Promise<void>((resolve,reject)=>{
    assert.equal(to.host,host)
    socket.send(data,to.port,host,error=>error?reject(error):resolve())
  })
  async function take(from:Endpoint){
    await until(()=>received.length>0)
    const {data,r}=received.shift()!
    assert.deepEqual({host:r.address,port:r.port},from)
    return data
  }
  return {address,port:address.port,received,send,take}
}
function query(id:number,modern=true){
  const data=Buffer.alloc(20)
  data.writeUInt16BE(1,0)
  data.writeUInt32BE(modern?0x2112a442:0x01020304,4)
  data.writeUInt32BE(id,16)
  return data
}

test('policy allows IPv4 literals only and isolates the loopback lab',t=>{
  const bind='192.168.50.2'
  for(const ip of [host,bind,'10.1.1.2','172.30.6.1','1.1.1.1'])assert(validBind(ip))
  for(const ip of ['::1','fe80::1','hostname','0.0.0.0','127.0.0.2','100.64.0.1','169.254.169.254','224.0.0.1'])
    assert(!validBind(ip))
  assert(validTarget(host,local(3478)))
  // A restricted runtime can deny interface enumeration. Exercise both
  // branches deterministically without probing any real destination.
  const inventory=t.mock.method(os,'networkInterfaces',()=>({test:[{
    address:'1.0.0.1',netmask:'255.255.255.0',family:'IPv4',mac:'00:00:00:00:00:01',internal:false,cidr:'1.0.0.1/24'
  }]}))
  assert(validTarget(bind,{host:'1.1.1.1',port:3478}))
  assert(!validTarget(bind,{host:'1.0.0.1',port:3478}))
  for(const ip of [host,bind,'10.1.1.2','172.16.1.1','192.168.77.2','100.100.100.200','169.254.169.254',
    '::1','::ffff:7f00:1','2606:4700:4700::1111','192.0.2.1','x.example','127.1'])
    assert(!validTarget(bind,{host:ip,port:3478}))
  assert(!validTarget(host,{host:'1.1.1.1',port:3478}))
  assert(!validTarget('1.1.1.1',{host:'1.1.1.1',port:3478}))
  assert(!validTarget(host,local(1023)))
  inventory.mock.mockImplementation(()=>{throw Error('Interface access denied')})
  assert(!validTarget(bind,{host:'1.1.1.1',port:3478}))
  assert(validTarget(host,local(3478)))
})

test('advertise public local addresses without granting outbound access',()=>{
  const bind='1.0.0.1',advertised={host:bind,port:39331}
  assert(validAdvertisement(bind,advertised))
  assert(!validTarget(bind,advertised))
  assert(validAdvertisement('192.168.50.2',advertised))
  assert(validAdvertisement(host,local(33000)))
  assert(!validAdvertisement(host,advertised))
  assert(!validAdvertisement(bind,{host:bind,port:53}))
  assert(!validAdvertisement('0.0.0.0',advertised))
  for(const ip of [host,'10.0.1.2','172.16.0.1','192.168.1.1','169.254.169.254','100.64.0.1',
    '::1','2606:4700:4700::1111','metadata.invalid'])
    assert(!validAdvertisement(bind,{host:ip,port:33000}))
})

test('Binding discovery pins the worker and server, checks IDs, rejects redirects and ends at selection',async t=>{
  const [worker,stun,other,peer]=await Promise.all(Array.from({length:4},()=>mailbox(t)))
  const signal=new AbortController()
  const server={...stun.address}
  const path=await openPath(host,server,signal.signal)
  t.after(path.close)
  server.port=other.port
  const gather=local(path.stunPort!),proxy=local(path.port)
  const first=query(1),legacy=query(2,false)
  const change=Buffer.concat([first,Buffer.from([0,3,0,4,0,0,0,6])])
  change.writeUInt16BE(8,2)
  await other.send(gather,'not a STUN request')
  await other.send(gather,change)
  await other.send(gather,Buffer.concat([first,Buffer.from([1])]))
  await worker.send(proxy,'before selection')
  await peer.send(path.local,'unsolicited')
  await worker.send(gather,first)
  assert.deepEqual(await stun.take(path.local),first)
  const reply=bindingSuccess(first,peer.address)
  const redirect=Buffer.from(reply)
  redirect.writeUInt16BE(0x8023,20)
  await other.send(path.local,reply)
  await stun.send(path.local,redirect)
  await stun.send(path.local,bindingSuccess(query(3),peer.address))
  await stun.send(path.local,reply)
  assert.deepEqual(await worker.take(gather),reply)
  await stun.send(path.local,reply)
  await other.send(gather,query(4))
  await worker.send(gather,legacy)
  assert.deepEqual(await stun.take(path.local),legacy)
  const second=bindingSuccess(legacy,peer.address)
  assert.equal(second.readUInt16BE(20),1)
  await stun.send(path.local,second)
  assert.deepEqual(await worker.take(gather),second)
  assert.throws(()=>path.select(other.port,peer.address))
  assert.throws(()=>path.select(worker.port,stun.address))
  assert.throws(()=>path.select(worker.port,path.local))
  assert.throws(()=>path.select(worker.port,worker.address))
  const approved={...peer.address}
  path.select(worker.port,approved)
  approved.port=other.port
  assert.throws(()=>path.select(worker.port,other.address))
  await worker.send(gather,query(5))
  await other.send(proxy,'wrong worker source')
  await other.send(path.local,'wrong peer source')
  await stun.send(path.local,second)
  await worker.send(proxy,Buffer.alloc(2049))
  await peer.send(path.local,Buffer.alloc(2049))
  await worker.send(proxy,Buffer.alloc(2048,7))
  await peer.send(path.local,'approved')
  assert.deepEqual(await peer.take(path.local),Buffer.alloc(2048,7))
  assert.equal((await worker.take(proxy)).toString(),'approved')
  assert.equal(stun.received.length+other.received.length+peer.received.length+worker.received.length,0)
})

test('discovery quota, deadline, abort before and after binding, idempotent shutdown',async t=>{
  const [worker,stun]=await Promise.all([mailbox(t),mailbox(t)])
  const controller=new AbortController()
  const path=await openPath(host,stun.address,controller.signal)
  t.after(path.close)
  const gather=local(path.stunPort!)
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  for(let i=0;i<24;i++)await worker.send(gather,query(1))
  await until(()=>stun.received.length>=12)
  await wait(40)
  assert.equal(stun.received.length,12)
  t.mock.timers.tick(10000)
  await stun.send(path.local,bindingSuccess(query(1),path.local))
  await worker.send(gather,query(2))
  await until(()=>stun.received.length===13)
  assert.equal(worker.received.length,0)
  t.mock.timers.tick(20000)
  assert.throws(()=>path.select(worker.port,local(20000)))
  const plain=await openPath(host,null,controller.signal)
  t.after(plain.close)
  assert.equal(plain.stunPort,undefined)
  controller.abort()
  assert.throws(()=>plain.select(worker.port,stun.address))
  await assert.rejects(openPath(host,null,controller.signal))
  const during=new AbortController()
  const binding=openPath(host,null,during.signal)
  during.abort()
  await assert.rejects(binding)
  plain.close()
  path.close()
})

test('out-of-band paths allow a bounded review without extra discovery or peer traffic',async t=>{
  const [worker,stun,peer]=await Promise.all([mailbox(t),mailbox(t),mailbox(t)])
  const controller=new AbortController()
  t.after(()=>controller.abort())
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  const first=await openPath(host,stun.address,controller.signal,true)
  const expired=await openPath(host,stun.address,controller.signal,true)
  await worker.send(local(first.stunPort!),query(1))
  assert.deepEqual(await stun.take(first.local),query(1))
  t.mock.timers.tick(119999)
  first.select(worker.port,peer.address)
  await worker.send(local(first.port),'reviewed')
  assert.equal((await peer.take(first.local)).toString(),'reviewed')
  t.mock.timers.tick(1)
  assert.throws(()=>expired.select(worker.port,peer.address))
  assert.equal(peer.received.length+stun.received.length+worker.received.length,0)
  controller.abort()
})

test('restricted mappings require reciprocal traffic, simulate loss and never learn a changed path',async t=>{
  const lab=await iceFixture({autoAttach:true,dropFirst:1,delayMs:10})
  t.after(lab.close)
  const [a,b,other]=await Promise.all([mailbox(t),mailbox(t),mailbox(t)])
  const controller=new AbortController()
  t.after(()=>controller.abort())
  const left=await openPath(host,lab.stun,controller.signal)
  const right=await openPath(host,lab.stun,controller.signal)
  for(const [i,client,path] of [[0,a,left],[1,b,right]] as const){
    const q=query(i+1)
    await client.send(local(path.stunPort!),q)
    const answer=await client.take(local(path.stunPort!))
    assert.deepEqual(answer,bindingSuccess(q,lab.mapped[i]))
    assert.equal(answer.readUInt16BE(26)^0x2112,lab.mapped[i].port)
  }
  await other.send(lab.stun,query(9))
  await until(()=>lab.stats.filtered===1)
  assert.equal(lab.stats.requests,2)
  left.select(a.port,lab.mapped[1])
  right.select(b.port,lab.mapped[0])
  await a.send(local(left.port),'first leg')
  await until(()=>lab.stats.filtered===2)
  await b.send(local(right.port),'simulated loss')
  await until(()=>lab.stats.dropped===1)
  await a.send(local(left.port),'payload')
  assert.equal((await b.take(local(right.port))).toString(),'payload')
  lab.dropAll(true)
  await b.send(local(right.port),'outage')
  await until(()=>lab.stats.dropped===2)
  lab.dropAll(false)
  await b.send(local(right.port),'resumed')
  assert.equal((await a.take(local(left.port))).toString(),'resumed')
  const old=lab.mapped[0]
  const changed=await lab.rebind(0)
  assert.notEqual(old.port,changed.port)
  assert.throws(()=>right.select(b.port,changed))
  await a.send(local(left.port),'after rebinding')
  await until(()=>lab.stats.filtered===3)
  assert.equal(other.received.length+a.received.length+b.received.length,0)
})

const native=!!process.env.AGENT_ROOM_PYTHON&&!!process.env.AGENT_ROOM_NICE_PATH
function localProbe(t:TestContext){
  const previous=process.env.AGENT_ROOM_ICE_LOOPBACK_TEST
  t.after(()=>{
    if(previous===undefined)delete process.env.AGENT_ROOM_ICE_LOOPBACK_TEST
    else process.env.AGENT_ROOM_ICE_LOOPBACK_TEST=previous
  })
  process.env.AGENT_ROOM_ICE_LOOPBACK_TEST='1'
  return iceRuntime().stamp
}

test('preflight checks runtime approval, isolates the lab and leaves both peer mappings free',
  {skip:!native,timeout:45000},async t=>{
    const stamp=localProbe(t)
    await assert.rejects(iceFixture({probes:-1}))
    const lab=await iceFixture({probes:2,autoAttach:true})
    t.after(lab.close)
    delete process.env.AGENT_ROOM_ICE_LOOPBACK_TEST
    await assert.rejects(discoverIPv4(host,lab.stun,stamp))
    process.env.AGENT_ROOM_ICE_LOOPBACK_TEST='1'
    await assert.rejects(discoverIPv4(host,lab.stun,'changed'))
    await assert.rejects(discoverIPv4('192.168.50.2',lab.stun,stamp))
    for(const ip of ['localhost','127.0.0.2','169.254.169.254','::1','1.1.1.1'])
      await assert.rejects(discoverIPv4(host,{host:ip,port:lab.stun.port},stamp))
    assert.equal(lab.stats.requests,0)
    // Simultaneous probes use different sockets. No route, password or
    // public port is returned. Both subsequent peers can still attach.
    const results=await Promise.all([0,1].map(()=>discoverIPv4(host,lab.stun,stamp)))
    assert.deepEqual(results,[host,host])
    assert.equal(lab.stats.probes,2)
    const peers=await Promise.all([mailbox(t),mailbox(t)])
    for(const i of [0,1] as const){
      const data=query(i+1)
      await peers[i].send(lab.stun,data)
      assert.deepEqual(await peers[i].take(lab.stun),bindingSuccess(data,lab.mapped[i]))
    }
    assert.equal(lab.stats.probes,2)
    assert(lab.stats.requests>=4)
    assert.equal(lab.stats.forwarded,0)
  })

test('preflight rejects an invalid mapping or missing response and closes the discovery socket',
  {skip:!native,timeout:55000},async t=>{
    const stamp=localProbe(t)
    for(const invalid of [true,false]){
      const server=await mailbox(t)
      const rejected=assert.rejects(discoverIPv4(host,server.address,stamp),/^Error: STUN discovery unavailable$/)
      await until(()=>server.received.length>0)
      const {data,r}=server.received[0]
      assert.equal(r.address,host)
      if(invalid){
        const reply=bindingSuccess(data,local(r.port))
        // Syntactically valid response, but its advertised host is forbidden.
        const mask=data.readUInt32BE(4)===0x2112a442?0x2112a442:0
        reply.writeUInt32BE((0xa9fea9fe^mask)>>>0,28)
        await server.send(local(r.port),reply)
      }
      await rejected
      const available=createSocket('udp4')
      t.after(()=>available.close())
      available.bind({address:host,port:r.port,exclusive:true})
      await once(available,'listening')
    }
  })
