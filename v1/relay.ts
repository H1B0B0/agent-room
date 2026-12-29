// Optional rendezvous. Authenticate both outbound legs independently. The only
// destination is an already connected socket. The nested TLS is owned by peers.
import {execFileSync} from 'node:child_process'
import {constants,createPrivateKey,X509Certificate} from 'node:crypto'
import {once} from 'node:events'
import {readFileSync,statSync} from 'node:fs'
import {createServer,type Socket} from 'node:net'
import {join,resolve} from 'node:path'
import {connect,createSecureContext,TLSSocket} from 'node:tls'
import {admissionBudget,endpoint} from './endpoint.ts'
import {createPrivate,replaceJSON,storage,tlsTool} from './platform.ts'

type Credentials={cert:Buffer,key:Buffer}
type Address={host:string,port:number}
type Policy={listen:Address,pairs:string[][]}
const protocol='agent-room-rendezvous/1'
const ready=1
const pin=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
const normalize=(s:string)=>s.replaceAll(':','').toLowerCase()
const current=(start:string,end:string)=>Date.parse(start)<=Date.now()&&Date.now()<=Date.parse(end)
function requireValid(ok:unknown):asserts ok{if(!ok)throw Error('Invalid relay configuration')}
function identity({cert,key}:Credentials){
  const leaf=new X509Certificate(cert)
  const from=Date.parse(leaf.validFrom),to=Date.parse(leaf.validTo)
  const valid=()=>{const now=Date.now();return from<=now&&now<=to}
  requireValid(leaf.checkPrivateKey(createPrivateKey(key))&&valid())
  return {pin:normalize(leaf.fingerprint256),valid}
}
// These certificates are independently provisioned. Root store and subject
// names grant nothing. No application bytes before manual pin verification.
const tlsOptions={
  minVersion:'TLSv1.3' as const,ALPNProtocols:[protocol],
  secureOptions:constants.SSL_OP_NO_TICKET,rejectUnauthorized:false
}
function remote(s:TLSSocket){
  if(s.alpnProtocol!==protocol||s.isSessionReused())return
  const cert=s.getPeerCertificate()
  if(cert?.fingerprint256&&current(cert.valid_from,cert.valid_to))return normalize(cert.fingerprint256)
}

// Only a long wait after selection on the pinned relay qualifies for an
// earlier rendezvous retry. Refusals and unreachable hosts keep backing off.
export class PairingTimeout extends Error {}
export class RelayPinMismatch extends Error {}

// A single byte separates the rendezvous response from the inner ClientHello.
// Never consume bytes beyond it, even if TCP coalesces the two writes.
export async function rendezvous(relay:Address&{pin:string},credentials:Credentials,target:string,
  signal:AbortSignal,canSelect:()=>boolean=()=>true){
  const {host,port}=endpoint({host:relay.host,port:relay.port})
  const expected=relay.pin,{pin:me,valid}=identity(credentials)
  requireValid(pin(expected)&&pin(target)&&new Set([expected,me,target]).size===3)
  signal.throwIfAborted()
  return new Promise<TLSSocket>((resolve,reject)=>{
    const s=connect({...tlsOptions,host,port,cert:credentials.cert,key:credentials.key})
    let selectedAt:number|undefined
    const cancel=()=>s.destroy()
    const deadline=setTimeout(cancel,12000)
    signal.addEventListener('abort',cancel,{once:true})
    s.on('error',cancel)
    s.once('close',()=>{
      clearTimeout(deadline)
      signal.removeEventListener('abort',cancel)
      const expired=selectedAt!==undefined&&performance.now()-selectedAt>=9000
      reject(expired?new PairingTimeout():Error('Relay unavailable or pairing refused'))
    })
    s.once('secureConnect',()=>{
      if(remote(s)!==expected){reject(new RelayPinMismatch());return cancel()}
      // Recheck consent after the asynchronous handshake. The next tick
      // may not yet have aborted this socket after a route withdrawal.
      try{
        if(s.destroyed||signal.aborted||!valid()||!canSelect())return cancel()
      }catch{return cancel()}
      selectedAt=performance.now()
      s.setNoDelay(true)
      s.pause()
      s.write(Buffer.from(target,'hex'))
      s.once('readable',()=>{
        const ack=s.read(1)
        if(!ack||ack[0]!==ready||s.destroyed||signal.aborted)return cancel()
        clearTimeout(deadline)
        resolve(s)
      })
    })
  })
}

const pairKey=(a:string,b:string)=>a<b?a+b:b+a
function policy(config:Policy,me:string){
  requireValid(config&&Object.keys(config).sort().join(',')==='listen,pairs')
  const listen=endpoint(config.listen)
  const allowed=new Set<string>(),participants=new Set<string>()
  requireValid(Array.isArray(config.pairs)&&config.pairs.length>0&&config.pairs.length<=2016)
  for(const pair of config.pairs){
    requireValid(Array.isArray(pair)&&pair.length===2&&pair.every(pin))
    const [a,b]=pair,k=pairKey(a,b)
    requireValid(a!==b&&a!==me&&b!==me&&!allowed.has(k))
    allowed.add(k)
    participants.add(a);participants.add(b)
  }
  return {listen,allowed,participants}
}
function budget(max:number){
  let since=Date.now(),total=0
  return (n:number)=>{
    const t=Date.now()
    if(t-since>=10000||t<since){since=t;total=0}
    total+=n
    return total<=max
  }
}
function bridge(a:TLSSocket,b:TLSSocket){
  for(const [source,dest] of [[a,b],[b,a]]){
    const within=budget(4*1024*1024)
    source.once('close',()=>dest.destroy())
    source.setTimeout(60000,()=>source.destroy())
    source.write(Buffer.from([ready]))
    source.on('data',(chunk:Buffer)=>{if(!within(chunk.length))source.destroy()})
  }
  a.pipe(b)
  b.pipe(a)
  a.resume();b.resume()
}

export async function openRelay(config:Policy,credentials:Credentials){
  const {pin:me,valid}=identity(credentials)
  const {listen,allowed,participants}=policy(config,me)
  const live=new Set<Socket>(),active=new Set<string>()
  const waiting=new Map<string,{socket:TLSSocket,timer:NodeJS.Timeout}>()
  const context=createSecureContext({...tlsOptions,cert:credentials.cert,key:credentials.key})
  const rates=new Map<string,ReturnType<typeof budget>>()
  let stopped=false
  function select(s:TLSSocket){
    const id=remote(s)
    const drop=()=>s.destroy()
    // Reject unknown certificates before starting a selection timer, reading
    // a target or allocating any per-identity state.
    if(!id||!participants.has(id)||stopped||!valid())return drop()
    s.setNoDelay(true)
    s.pause()
    const expiry=setTimeout(drop,4000)
    s.once('close',()=>clearTimeout(expiry))
    const request=()=>{
      if(s.readableLength<32)return
      s.off('readable',request)
      if(s.readableLength!==32)return drop()
      const target=(s.read(32) as Buffer).toString('hex')
      const key=pairKey(id,target)
      if(!allowed.has(key)||active.has(key))return drop()
      const quota=rates.get(id)??budget(96)
      rates.set(id,quota)
      if(!quota(1))return drop()
      clearTimeout(expiry)
      const pending=waiting.get(target+id)
      if(waiting.has(id+target))return drop()
      if(pending){
        waiting.delete(target+id)
        clearTimeout(pending.timer)
        const other=pending.socket
        if(other.destroyed||other.readableEnded||other.readableLength){other.destroy();return drop()}
        active.add(key)
        s.once('close',()=>active.delete(key))
        bridge(s,other)
        return
      }
      const timer=setTimeout(drop,10000)
      waiting.set(id+target,{socket:s,timer})
      s.once('close',()=>{
        clearTimeout(timer)
        if(waiting.get(id+target)?.socket===s)waiting.delete(id+target)
      })
    }
    s.on('readable',request)
  }
  // One bounded map per window. Rejections for an over-budget source cannot
  // spend the remaining global allowance. Fifteen peers behind the same NAT
  // can still establish all 15 * 14 outbound legs in a single window.
  const admit=admissionBudget(512,256)
  const server=createServer(raw=>{
    if(stopped||!valid()||!admit(raw.remoteAddress)){raw.destroy();return}
    // Do not allocate a TLS session or process certificates before admission.
    const s=new TLSSocket(raw,{...tlsOptions,isServer:true,secureContext:context,requestCert:true})
    live.add(s)
    const deadline=setTimeout(()=>s.destroy(),4000)
    s.on('error',()=>s.destroy())
    s.once('close',()=>{clearTimeout(deadline);live.delete(s)})
    s.once('secure',()=>{clearTimeout(deadline);select(s)})
  })
  server.maxConnections=Math.min(512,allowed.size*2+32)
  server.listen({...listen,ipv6Only:listen.host.includes(':')})
  await once(server,'listening')
  // The operator can keep the relay running for months. Stop existing
  // circuits as well as new handshakes once the operator certificate expires.
  const expiry=setInterval(()=>{if(!valid())void close()},1000)
  expiry.unref()
  async function close(){
    if(stopped)return
    stopped=true
    clearInterval(expiry)
    const closed=once(server,'close')
    server.close()
    for(const s of live)s.destroy()
    await closed
  }
  return {pin:me,close}
}

async function main(){
  process.umask(0o077)
  const [op,path,approval,...rest]=process.argv.slice(2)
  requireValid(path&&approval==='--approve'&&!rest.length)
  const dir=resolve(path),cert=join(dir,'relay.pem'),key=join(dir,'relay.private'),file=join(dir,'relay.json')
  if(op==='init'){
    createPrivate(dir)
    execFileSync(tlsTool(),['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1',
      '-nodes','-days','365','-subj','/CN=Agent-Room-Relay','-keyout','relay.private','-out','relay.pem'],
      {cwd:dir,stdio:'ignore'})
    replaceJSON(file,{listen:{host:'127.0.0.1',port:32770},pairs:[]})
  }
  storage(dir,[key,cert,file])
  const credentials={cert:readFileSync(cert),key:readFileSync(key)}
  if(op==='init'){console.log(identity(credentials).pin);return}
  requireValid(op==='serve'&&statSync(file).size<=384*1024)
  const relay=await openRelay(JSON.parse(readFileSync(file,'utf8')),credentials)
  console.log('Agent Room rendezvous listening. SHA-256',relay.pin)
  const stop=()=>{void relay.close()}
  process.once('SIGTERM',stop)
  process.once('SIGINT',stop)
}
if(import.meta.main)main().catch(()=>{
  console.error('Agent Room relay refused. Check approval, private storage, certificate, port and pair policy.')
  process.exitCode=1
})
