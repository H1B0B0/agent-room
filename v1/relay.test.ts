import assert from 'node:assert/strict'
import {test,type TestContext} from 'node:test'
import {setTimeout as sleep} from 'node:timers/promises'
import {execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {connect,createSecureContext,TLSSocket} from 'node:tls'
import {openRelay,rendezvous,RelayPinMismatch} from './relay.ts'
import {ports} from './harness.ts'
import {init} from './profile.ts'

const root=(t:TestContext)=>{
  const home=mkdtempSync(join(tmpdir(),'room-relay-'))
  t.after(()=>rmSync(home,{recursive:true,force:true,maxRetries:5}))
  return home
}
async function fixture(t:TestContext){
  const home=root(t)
  const [port]=await ports(1)
  const [relay,a,b,c,d]=['Relay','Alice','Bob','Carol','Dave'].map(name=>{
    const dir=join(home,name)
    const {id}=init(dir,name,'Human',name,22001,22002)
    return {id,cert:readFileSync(join(dir,'identity.pem')),key:readFileSync(join(dir,'identity.private'))}
  })
  const listen={host:'127.0.0.1',port}
  const pairs=[[a.id,b.id],[c.id,d.id]]
  const server=await openRelay({listen,pairs},relay)
  t.after(()=>server.close())
  const route={...listen,pin:server.pin}
  const dial=(from:typeof a,to:typeof b,signal=new AbortController().signal)=>rendezvous(route,from,to.id,signal)
  return {relay,a,b,c,d,listen,pairs,server,route,dial}
}

test('two reciprocal pairs carry isolated nested TLS over outbound sockets', {timeout:60000},async t=>{
  const {a,b,c,d,dial,listen}=await fixture(t)
  // Observe bytes at the relay itself, after the outer TLS layer has been
  // removed. This spy only exists in the test and never runs on a real host.
  const captured:Buffer[][]=[]
  const pipe=TLSSocket.prototype.pipe
  t.mock.method(TLSSocket.prototype,'pipe',function(this:TLSSocket,...args:unknown[]){
    if(this.localPort===listen.port&&this.alpnProtocol==='agent-room-rendezvous/1'){
      const chunks:Buffer[]=[]
      captured.push(chunks)
      this.on('data',(chunk:Buffer)=>chunks.push(Buffer.from(chunk)))
    }
    return Reflect.apply(pipe,this,args)
  })
  async function exchange(from:typeof a,to:typeof a,payload:string){
    const [left,right]=await Promise.all([dial(from,to),dial(to,from)])
    assert.ok(left.isPaused()&&right.isPaused())
    const client=connect({socket:left,cert:from.cert,key:from.key,rejectUnauthorized:false,minVersion:'TLSv1.3'})
    const secure=once(client,'secureConnect')
    // Start the client first. Its ClientHello can arrive before the remote
    // end wraps the existing relay connection in the second TLS layer.
    await sleep(20)
    const server=new TLSSocket(right,{
      isServer:true,requestCert:true,rejectUnauthorized:false,
      secureContext:createSecureContext({cert:to.cert,key:to.key,minVersion:'TLSv1.3'})
    })
    await Promise.all([once(server,'secure'),secure])
    assert.equal(client.getPeerCertificate().fingerprint256.replaceAll(':','').toLowerCase(),to.id)
    assert.equal(server.getPeerCertificate().fingerprint256.replaceAll(':','').toLowerCase(),from.id)
    await assert.rejects(dial(from,to))
    const message=once(server,'data')
    client.write(payload)
    assert.equal((await message)[0].toString(),payload)
    const reply=once(client,'data')
    server.write('reply '+payload)
    assert.equal((await reply)[0].toString(),'reply '+payload)
    server.destroy()
    client.destroy()
  }
  const first='first private message',second='second private message'
  await Promise.all([exchange(a,b,first),exchange(c,d,second)])
  assert.equal(captured.length,4)
  for(const chunks of captured){
    const bytes=Buffer.concat(chunks)
    assert.equal(bytes[0],0x16) // TLS handshake
    assert.ok(bytes.length>300)
    assert.ok(!bytes.includes(first)&&!bytes.includes(second))
  }
})

test('pins, reciprocal approval, strict destinations, cancellation and shutdown', {timeout:60000},async t=>{
  const {relay,a,b,c,listen,pairs,route,dial,server}=await fixture(t)
  await assert.rejects(openRelay({listen,pairs:[]},relay))
  await assert.rejects(openRelay({listen,pairs:[[a.id,a.id]]},relay))
  await assert.rejects(openRelay({listen,pairs:[...pairs,[b.id,a.id]]},relay))
  await assert.rejects(openRelay({listen,pairs:[[relay.id,a.id]]},relay))
  const controller=new AbortController()
  await assert.rejects(rendezvous({...route,host:'localhost'},a,b.id,controller.signal))
  await assert.rejects(rendezvous({...route,pin:c.id},a,b.id,controller.signal),RelayPinMismatch)
  await assert.rejects(dial(a,c))
  await assert.rejects(dial(a,a))
  // Even an authenticated member cannot send an extra byte in its
  // selection request. An unauthenticated connection must also be dropped.
  for(const credentials of [{},{cert:a.cert,key:a.key}]){
    const socket=connect({...listen,...credentials,minVersion:'TLSv1.3',
      ALPNProtocols:['agent-room-rendezvous/1'],rejectUnauthorized:false})
    const closed=new Promise<void>(resolve=>socket.once('close',()=>resolve()))
    socket.on('error',()=>socket.destroy())
    socket.on('data',()=>assert.fail('Malformed client received application bytes'))
    socket.once('secureConnect',()=>socket.write(Buffer.concat([Buffer.from(b.id,'hex'),Buffer.from([0])])))
    await closed
  }
  const waiting=assert.rejects(dial(a,b,controller.signal))
  controller.abort()
  await waiting
  await assert.rejects(dial(a,b,controller.signal))
  const [left,right]=await Promise.all([dial(a,b),dial(b,a)])
  left.on('error',()=>{});right.on('error',()=>{})
  left.resume();right.resume()
  const closed=Promise.all([left,right].map(s=>new Promise<void>(resolve=>s.once('close',()=>resolve()))))
  await server.close()
  await closed
})

test('unknown pins fail before target selection and the source budget runs before TLS', {timeout:60000},async t=>{
  const {listen,relay}=await fixture(t)
  // Freeze the quota clock only. Real sockets and handshake deadlines remain live.
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  function probe(){
    return new Promise<boolean>((resolve,reject)=>{
      // This valid certificate is intentionally absent from every participant pair.
      const s=connect({...listen,cert:relay.cert,key:relay.key,minVersion:'TLSv1.3',
        ALPNProtocols:['agent-room-rendezvous/1'],rejectUnauthorized:false})
      let secure=false
      s.on('error',()=>s.destroy())
      s.once('secureConnect',()=>{
        secure=true
        // Send no target. An unknown pin must not get the 4s selection window.
        s.setTimeout(2000,()=>{s.destroy();reject(Error('Unknown certificate kept waiting for a target'))})
      })
      s.once('close',()=>resolve(secure))
    })
  }
  // Small batches avoid stressing descriptor limits on CI. The first 256
  // attempts, including all 210 legs of a 15-member mesh, can negotiate TLS.
  for(let i=0;i<16;i++)assert.ok((await Promise.all(Array.from({length:16},probe))).every(Boolean))
  assert.equal(await probe(),false)
  t.mock.timers.tick(10000)
  assert.equal(await probe(),true)
})

test('operator CLI creates a distinct private identity and refuses to expose an empty policy', {timeout:60000},t=>{
  const dir=join(root(t),'operator')
  const cli=(...args:string[])=>execFileSync(process.execPath,[join(import.meta.dirname,'relay.ts'),...args],{stdio:'pipe',encoding:'utf8',timeout:20000}).trim()
  assert.throws(()=>cli('init',dir))
  assert.match(cli('init',dir,'--approve'),/^[0-9a-f]{64}$/)
  assert.throws(()=>cli('init',dir,'--approve'))
  assert.throws(()=>cli('serve',dir,'--approve'))
})

test('relay certificate expiry closes existing circuits without a restart',{timeout:60000},async t=>{
  const {a,b,dial}=await fixture(t)
  const pair=await Promise.all([dial(a,b),dial(b,a)])
  const closed=Promise.all(pair.map(s=>new Promise<void>(resolve=>{
    s.once('close',()=>resolve())
    s.resume()
  })))
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  t.mock.timers.tick(366*86400000)
  await closed
})
