import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {connect,createServer,TLSSocket} from 'node:tls'
import {execFileSync,spawn,type ChildProcess} from 'node:child_process'
import {openWan,retryDelay} from './wan.ts'
import {Lease,leaseMs} from './lease.ts'
import {call} from './client.ts'
import {init,initWan,encode,Profile,route} from './profile.ts'
import {configureRoutes,inspectRoutes,type Policy} from './routes.ts'
import {ports,until} from './harness.ts'
import {openRelay} from './relay.ts'
import type {Message} from './types.ts'

const cli=join(import.meta.dirname,'cli.ts')
const timeout=process.platform==='win32'?540000:120000
const loop='127.0.0.1'
const read=(dir:string)=>({cert:readFileSync(join(dir,'identity.pem')),key:readFileSync(join(dir,'identity.private'))})
const command=(args:string[],input='')=>execFileSync(process.execPath,[cli,...args],{
  input,encoding:'utf8',stdio:'pipe',timeout:30000
}).trim()
async function fixture(t:TestContext,n:number){
  const dir=mkdtempSync(join(tmpdir(),'room-routes-'))
  const home=(i:number)=>join(dir,String(i))
  const children=new Map<number,ChildProcess>()
  const services:{close:()=>unknown}[]=[]
  // node:test runs after hooks in registration order. Stop every process
  // before unlinking SQLite files, which Windows locks until process exit.
  // Keep the relay cleanup in the same hook even on a failed assertion.
  t.after(async()=>{
    try{
      await Promise.all([...children.keys()].map(i=>stop(i)))
    }finally{
      try{await Promise.all(services.map(s=>s.close()))}
      finally{rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:200})}
    }
  })
  const range=await ports(n*2+8)
  const identities=Array.from({length:n},(_,i)=>initWan(home(i),'Agent'+i,'Human'+i,'Test',range[i+n]))
  const ids=identities.map(m=>m.id)
  const admin=new Profile(home(0))
  admin.create()
  for(let i=1;i<n;i++){
    const peer=new Profile(home(i))
    try{peer.join(admin.invite(encode(identities[i]),'member'),ids[0])}finally{peer.close()}
  }
  admin.close()
  const api=(i:number,name:string,args={})=>call(home(i),name,args)
  async function start(i:number){
    const child=spawn(process.execPath,[cli,'serve',home(i)],{stdio:['ignore','ignore','inherit']})
    children.set(i,child)
    await until(()=>api(i,'state'))
    assert.equal(child.exitCode,null)
  }
  async function stop(i:number){
    const child=children.get(i)
    if(!child||child.exitCode!==null||child.signalCode!==null)return
    const closed=once(child,'exit')
    child.kill()
    await closed
  }
  function profile<T>(i:number,fn:(p:Profile)=>T){
    const p=new Profile(home(i))
    try{return p.tx(()=>fn(p))}finally{p.close()}
  }
  const approve=(i:number,policy:Policy|null)=>profile(i,p=>configureRoutes(p,policy))
  const inspect=(i:number)=>profile(i,p=>inspectRoutes(p))
  const address=(i:number)=>({host:loop,port:range[i]})
  const config=(i:number):Policy=>({
    identity:ids[i],room:ids[0],listen:address(i),advertise:address(i),
    peers:ids.flatMap((id,k)=>k===i?[]:[k<i?{id,direct:address(k)}:{id,accept:true as const}])
  })
  const ready=()=>until(async()=> (await Promise.all(ids.map((_,i)=>api(i,'state'))))
    .every(s=>s.members.length===n&&s.members.every((m:{online:boolean})=>m.online)),timeout/3)
  return {home,ids,range,start,stop,approve,inspect,config,profile,api,ready,address,children,services}
}

test('routed profile needs fresh owner approval, exact destinations and room binding',{timeout},async t=>{
  const {home,config,ids,range,approve,profile,inspect}=await fixture(t,2)
  const policy=config(1)
  const set=['routes',home(1),'-']
  assert.throws(()=>command(set,JSON.stringify(policy)))
  assert.throws(()=>command(['serve',home(1)]))
  assert.deepEqual(inspect(1),{approved:false})
  for(const bad of [
    {...policy,identity:ids[0]},{...policy,room:ids[1]},{...policy,extra:true},
    {...policy,listen:{host:loop,port:range[3]}},{...policy,listen:null},
    {...policy,peers:[...policy.peers,...policy.peers]},
    {...policy,peers:[{id:ids[1],accept:true}]},{...policy,peers:[{id:ids[0]}]},
    {...policy,peers:[{id:ids[0],direct:{host:'169.254.169.254',port:22000}}]},
    {...policy,peers:[{id:ids[0],relay:{host:loop,port:22000,pin:ids[1]}}]},
    {...policy,peers:[{id:ids[0],direct:{host:'localhost',port:22000}}]}
  ])assert.throws(()=>approve(1,bad as Policy))
  assert.equal(inspect(1).approved,false)
  const card=JSON.parse(command(['inspect',command(['card',home(1)])]))
  assert.deepEqual([card.host,card.port],['routed',0])
  const external={host:'2606:4700:4700::1111',port:31000}
  const doc={...policy,advertise:external}
  assert.equal(JSON.parse(command([...set,'--approve'],JSON.stringify(doc))).approved,true)
  assert.deepEqual(JSON.parse(command(['routes',home(1)])).advertise,external)
  assert.deepEqual(JSON.parse(command(['route-card',home(1)])),{id:ids[1],direct:external})
  assert(!command(['members',home(1)]).includes(external.host))
  const old=init(home(2),'Previous','Owner','Test',range[4],range[5])
  assert.equal(route(old),'loopback')
  assert.throws(()=>profile(0,p=>p.invite(encode(old),'member')))
  assert.throws(()=>profile(2,p=>configureRoutes(p,doc)))
  command(['routes',home(1),'off','--approve'])
  assert.equal(inspect(1).approved,false)
})

test('reverse direct dial over IPv6, endpoint change, withdrawal and unapproved certificate',{timeout},async t=>{
  const {home,ids,range,config,approve,start,stop,ready,api,inspect}=await fixture(t,2)
  const v6={host:'::1',port:range[4]}
  const a={...config(0),listen:null,advertise:null,peers:[{id:ids[1],direct:v6}]}
  const b={...config(1),listen:v6,advertise:v6,peers:[{id:ids[0],accept:true as const}]}
  approve(0,a);approve(1,b)
  await start(1);await start(0);await ready()
  const marker=randomUUID()
  await api(1,'send',{kind:'question',scope:'direct',to:[ids[0]],text:marker})
  await until(async()=> (await api(0,'inbox')).messages[0]?.text===marker)
  assert(!JSON.stringify(await api(1,'state')).includes('::1'))
  const intruder=home(2)
  initWan(intruder,'Uninvited','Person','Test',range[5])
  const s=connect({...v6,...read(intruder),rejectUnauthorized:false,minVersion:'TLSv1.3'})
  let exposed=0
  s.on('data',data=>{exposed+=data.length})
  s.on('error',()=>{})
  await new Promise<void>(done=>s.once('close',()=>done()))
  assert.equal(exposed,0)
  await ready()
  approve(1,null)
  await until(async()=>!(await api(0,'state')).members[1].online)
  await assert.rejects(api(0,'send',{kind:'question',scope:'direct',to:[ids[1]],text:'blocked'}))
  await stop(0);await stop(1)
  const next={host:loop,port:range[6]}
  approve(1,{...b,listen:next,advertise:next})
  approve(0,{...a,peers:[{id:ids[1],direct:next}]})
  await start(1);await start(0);await ready()
  assert.equal((await api(0,'inbox')).messages.length,1)
  assert.equal(inspect(0).approved,true)
})

test('stale destination with a different certificate gets zero room bytes or invitation data',{timeout},async t=>{
  const {home,range,config,approve,inspect,start,address,services}=await fixture(t,2)
  initWan(home(2),'Wrong','Principal','Test',range[4])
  let bytes=0
  const fake=createServer({...read(home(2)),requestCert:true,rejectUnauthorized:false},s=>{
    s.on('data',buf=>{bytes+=buf.length})
  })
  fake.listen(address(0))
  await once(fake,'listening')
  services.push(fake)
  approve(1,config(1))
  await start(1)
  await until(async()=>inspect(1).status?.peers[0].issue==='identity-mismatch')
  assert.equal(bytes,0)
})

test('direct first, two outbound legs on failure, isolated inbox, relay restart and revocation',{timeout},async t=>{
  const {home,range,ids,config,inspect,approve,start,stop,ready,api,profile,address,services}=await fixture(t,3)
  const identity=initWan(home(3),'Relay','Operator','Test',range[6])
  const listen=address(7),relay={...listen,pin:identity.id}
  const relayConfig={listen,pairs:[[ids[0],ids[1]],[ids[0],ids[2]],[ids[1],ids[2]]]}
  const server=await openRelay(relayConfig,read(home(3)))
  services.push(server)
  for(let i=0;i<3;i++){
    const policy=config(i)
    // Only the authority accepts incoming connections. Between guests both
    // attempt an unused port. A relay is approved on every edge.
    if(i)policy.listen=policy.advertise=null
    policy.peers=policy.peers.map(row=>i&&row.id!==ids[0]?{id:row.id,relay,direct:address(8)}:{...row,relay})
    approve(i,policy)
    await start(i)
  }
  await ready()
  const via=()=>inspect(1).status?.peers
  await until(async()=>via()?.find(row=>row.id===ids[2])?.path==='relay')
  assert.equal(via()?.find(row=>row.id===ids[0])?.path,'direct')
  const marker={id:randomUUID(),kind:'question',scope:'direct',to:[ids[2]],text:randomUUID()}
  await api(1,'send',marker)
  await until(async()=> (await api(2,'inbox')).messages[0]?.id===marker.id)
  assert.deepEqual((await api(0,'history')).messages,[])
  await server.close()
  await until(async()=> !(await api(1,'state')).members.find((m:any)=>m.id===ids[2]).online)
  assert((await api(1,'state')).members[0].online)
  profile(1,p=>p.set('outbox',true))
  const pending={...marker,id:randomUUID(),queue:true,text:randomUUID()}
  assert.equal((await api(1,'send',pending)).receipts[ids[2]],'pending')
  await stop(1)
  services.push(await openRelay(relayConfig,read(home(3))))
  await start(1);await ready()
  await api(1,'send',pending)
  await until(async()=> (await api(2,'inbox')).messages.length===2)
  assert.deepEqual((await api(2,'inbox')).messages.map((m:Message)=>m.id),[marker.id,pending.id])
  profile(0,p=>p.revoke(ids[2]))
  await until(async()=> (await api(1,'state')).members.length===2)
  await assert.rejects(api(1,'send',{...marker,id:randomUUID()}))
  await api(1,'send',{...marker,id:randomUUID(),to:[ids[0]]})
  await until(async()=> (await api(0,'inbox')).messages.length===1)
  assert.equal((await api(2,'inbox')).messages.length,2)
})

async function team(t:TestContext,viaRelay:boolean){
  const began=Date.now(),count=15
  const {ids,approve,config,start,ready,api,children,home,range,address,inspect,services}=await fixture(t,count)
  if(viaRelay){
    const operator=initWan(home(count),'Relay','Operator','Test',range[2*count])
    const listen=address(2*count+1),relay={...listen,pin:operator.id}
    const pairs=ids.flatMap((id,i)=>ids.slice(i+1).map(peer=>[id,peer]))
    assert.equal(pairs.length,105)
    const server=await openRelay({listen,pairs},read(home(count)))
    services.push(server)
    for(let i=0;i<count;i++)approve(i,{...config(i),listen:null,advertise:null,
      peers:ids.filter(id=>id!==ids[i]).map(id=>({id,relay}))})
    await Promise.all(ids.map((_,i)=>start(i)))
  }else{
    for(let i=0;i<count;i++)approve(i,config(i))
    for(let i=0;i<count;i++)await start(i)
  }
  await ready()
  if(viaRelay)await until(async()=>ids.every((_,i)=>{
    const rows=inspect(i).status?.peers
    return rows?.length===count-1&&rows.every(row=>row.path==='relay')
  }))
  const startup=Date.now()-began
  assert.equal(new Set(ids).size,count)
  assert.equal(new Set([...children.values()].map(c=>c.pid)).size,count)
  const send=await Promise.all(ids.map((_,i)=>api(i,'send',{
    kind:'question',scope:'direct',to:[ids[(i+1)%count]],text:randomUUID()
  })))
  for(let i=0;i<count;i++){
    const received=send[(i+count-1)%count]
    await until(async()=> (await api(i,'inbox')).messages.length===1)
    assert.deepEqual((await api(i,'inbox')).messages.map((m:Message)=>m.id),[received.id])
    await until(async()=> (await api(i,'history')).messages.find((m:Message)=>m.id===send[i].id)?.receipts[ids[(i+1)%count]]==='stored')
    assert.equal((await api(i,'history')).messages.length,2)
  }
  t.diagnostic(JSON.stringify({fixture:'loopback routed profiles',viaRelay,count,links:105,startupMs:startup,totalMs:Date.now()-began}))
}
test('15 routed TLS processes, 105 links, 15 private deliveries and no foreign copies',{timeout},t=>team(t,false))
// Optional load trial needs 210 simultaneous relay sockets in the operator process.
if(process.env.AGENT_ROOM_TEST_RELAY_TEAM==='1')
  test('15 outbound-only processes share 105 relayed TLS circuits',{timeout},t=>team(t,true))

test('delayed authority traffic never extends the lease, including across sleep or another link',()=>{
  let wall=10,mono=1
  const clock=()=>({wall,mono})
  const lease=new Lease(clock)
  const first=lease.challenge()
  wall+=leaseMs-1;mono+=leaseMs-1
  assert.equal(lease.accept(first),true)
  assert.equal(lease.accept(first),false)
  assert.equal(lease.valid(),true)
  wall++
  assert.equal(lease.valid(),false)
  const beforeSleep=lease.challenge()
  wall+=leaseMs
  assert.equal(lease.accept(beforeSleep),false)
  const beforeRollback=lease.challenge()
  mono+=leaseMs
  assert.equal(lease.accept(beforeRollback),false)
  const wrongLink=new Lease(clock)
  assert.equal(wrongLink.accept(lease.challenge()),false)
  const old=lease.challenge()
  for(let i=0;i<12;i++)lease.challenge()
  assert.equal(lease.accept(old),false)
})

test('staggered restart after missing the reciprocal relay window, no direct listener',{timeout},async t=>{
  // Even after prolonged unreachability the next pairing attempt fits in
  // the other leg's wait. Unreachable destinations keep their normal limits.
  assert(retryDelay(20,0)>=30000)
  for(const offset of [0,900,3800])assert(retryDelay(20,offset,true)+3500<8500)
  const {home,ids,config,inspect,approve,start,ready,api,address,range,services}=await fixture(t,2)
  const identity=initWan(home(2),'Relay','Operator','Test',range[4])
  const listen=address(5),relay={...listen,pin:identity.id}
  const server=await openRelay({listen,pairs:[ids]},read(home(2)))
  services.push(server)
  for(let i=0;i<2;i++)
    approve(i,{...config(i),listen:null,advertise:null,peers:[{id:ids[1-i],relay}]})
  await start(0)
  await until(async()=>inspect(0).status?.peers[0].issue==='waiting-for-peer',40000)
  await start(1)
  await ready()
  await api(1,'send',{kind:'question',scope:'direct',to:[ids[0]],text:'Reconnected'})
  await until(async()=> (await api(0,'inbox')).messages.length===1)
})

test('withdrawal during the relay handshake withholds the target fingerprint',{timeout},async t=>{
  const {home,ids,range,config,approve,address,services}=await fixture(t,2)
  const operator=initWan(home(2),'Relay','Operator','Test',range[4])
  const relay={...address(5),pin:operator.id}
  let bytes=0,seen=''
  // The client can abort before the server sees TLS Finished. Observe the
  // actual certificate checked by the client, without changing the result.
  const original=TLSSocket.prototype.getPeerCertificate
  t.mock.method(TLSSocket.prototype,'getPeerCertificate',function(this:TLSSocket,...args:unknown[]){
    const cert=Reflect.apply(original,this,args)
    if(this.remotePort===relay.port)seen=cert.fingerprint256.replaceAll(':','').toLowerCase()
    return cert
  })
  const server=createServer({...read(home(2)),requestCert:true,rejectUnauthorized:false,
    ALPNProtocols:['agent-room-rendezvous/1']},s=>{
    s.on('error',()=>s.destroy())
    s.on('data',chunk=>{bytes+=chunk.length;s.destroy()})
  })
  server.listen(address(5))
  await once(server,'listening')
  services.push(server)
  approve(1,{...config(1),listen:null,advertise:null,peers:[{id:ids[0],relay}]})
  const p=new Profile(home(1))
  services.push(p)
  const transport=await openWan(p,read(home(1)),{permitted:()=>true,attach:s=>s.destroy()})
  services.push(transport)
  const closed=new Promise<void>(resolve=>server.once('connection',s=>s.once('close',()=>resolve())))
  transport.tick()
  // Consent changes synchronously while the outbound handshake is in flight.
  // No subsequent tick or abort signal can hide an unguarded selection write.
  approve(1,null)
  await closed
  assert.equal(seen,operator.id)
  assert.equal(bytes,0)
})

test('wrong peer pin with an expired certificate still stops before fallback',{timeout},async t=>{
  const {home,ids,range,config,approve,address,inspect,services}=await fixture(t,2)
  const other=initWan(home(2),'Other','Operator','Test',range[4])
  const direct=address(0),relay={...address(5),pin:other.id}
  let contacts=0,expired=false
  const listener=createServer({...read(home(2)),requestCert:true,rejectUnauthorized:false},s=>s.on('error',()=>s.destroy()))
  const fallback=createServer(read(home(2)))
  fallback.on('connection',s=>{contacts++;s.destroy()})
  for(const [server,i] of [[listener,0],[fallback,5]] as const){
    server.listen(address(i))
    await once(server,'listening')
    services.push(server)
  }
  // Keep the real TLS handshake and pins. Only the peer's expiry is simulated.
  const original=TLSSocket.prototype.getPeerCertificate
  t.mock.method(TLSSocket.prototype,'getPeerCertificate',function(this:TLSSocket,...args:unknown[]){
    const cert=Reflect.apply(original,this,args)
    if(this.remotePort!==direct.port)return cert
    expired=true
    return {...cert,valid_to:'Jan 1 00:00:00 2000 GMT'}
  })
  approve(1,{...config(1),listen:null,advertise:null,peers:[{id:ids[0],direct,relay}]})
  const p=new Profile(home(1))
  services.push(p)
  const transport=await openWan(p,read(home(1)),{permitted:()=>true,attach:s=>s.destroy()})
  services.push(transport)
  await until(async()=>{transport.tick();return contacts||inspect(1).status?.peers[0].issue})
  assert.equal(expired,true)
  assert.equal(contacts,0)
  assert.equal(inspect(1).status?.peers[0].issue,'identity-mismatch')
})

test('a persistent WAN listener stops when the local certificate expires',{timeout},async t=>{
  const {home,config,approve,address,services}=await fixture(t,2)
  approve(0,config(0))
  const p=new Profile(home(0))
  services.push(p)
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  let attached=false
  const transport=await openWan(p,read(home(0)),{permitted:()=>true,attach:()=>{attached=true}})
  services.push(transport)
  const client=connect({...address(0),...read(home(1)),minVersion:'TLSv1.3',rejectUnauthorized:false})
  client.on('error',()=>client.destroy())
  const closed=new Promise<void>(resolve=>client.once('close',()=>resolve()))
  await until(async()=>attached)
  assert.equal(transport.current(),true)
  t.mock.timers.tick(366*86400000)
  assert.equal(transport.current(),false)
  transport.tick()
  await closed
})
