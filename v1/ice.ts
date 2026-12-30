// One optional ICE attempt on an already admitted, mutually pinned relay link.
// Only local owner inputs configure sockets, STUN, Python and the native runtime.
import {spawn} from 'node:child_process'
import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {isAbsolute,join} from 'node:path'
import {realpathSync,statSync,readFileSync} from 'node:fs'
import {Duplex,type Readable} from 'node:stream'
import type {TLSSocket} from 'node:tls'
import {endpoint,type Endpoint} from './endpoint.ts'
import {openPath,validBind,validTarget,validAdvertisement} from './ice-path.ts'
import {check,type Profile} from './profile.ts'
import {approved,type Path} from './routes.ts'

export type Config={
  identity:string,room:string,peer:string,generation:string,grant:string,
  bind:string,host:string,low:number,high:number,stun:Endpoint|null,runtime:string
}
export type Offer={ufrag:string,password:string,host:string,port:number}
type Notice={v:1,binding:string,nonce:string,echo?:string,offer?:Offer}
const sha=(s:string)=>createHash('sha256').update(s).digest('hex')
const key=(id:string)=>'ice-v1:'+id
const loop='127.0.0.1'
const windowMs=30000
const fields=(o:unknown,keys:string[])=>{
  check(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k)))
}
export function iceRuntime(){
  function local(value:string|undefined){
    check(value&&isAbsolute(value)&&!value.startsWith('\\\\')&&!value.startsWith('//'))
    const file=realpathSync.native(value)
    check(statSync(file).isFile())
    return file
  }
  const python=local(process.env.AGENT_ROOM_PYTHON)
  const library=local(process.env.AGENT_ROOM_NICE_PATH)
  const worker=join(import.meta.dirname,'ice_worker.py')
  // The baseline protects the worker. System runtimes remain owner-managed.
  const stamp=sha(JSON.stringify([python,library,worker].map(file=>{
    check(statSync(file).size<64*1024*1024)
    return [file,createHash('sha256').update(readFileSync(file)).digest('hex')]
  })))
  return {python,library,worker,stamp}
}
const port=(p:string)=>{check(/^[1-9]\d{3,4}$/.test(p));const n=Number(p);check(n>=1024&&n<=65535);return n}
function validate(c:Config){
  check(typeof c.bind==='string'&&validBind(c.bind)&&typeof c.host==='string')
  check(Number.isInteger(c.low)&&Number.isInteger(c.high)&&c.low>=1024&&c.high<=65535&&c.low<=c.high)
  check(validTarget(c.bind,{host:c.host,port:c.low}))
  if(c.stun)check(validTarget(c.bind,endpoint(c.stun)))
  else check(validAdvertisement(c.bind,{host:c.bind,port:c.low}))
  return c
}
export function iceSettings(identity:string,room:string,peer:string,generation:string,peers:Path[],input:string){
  const [bind,host,lo,hi,server,service,...rest]=input.trim().split(/\s+/)
  check(!rest.length&&!!server===!!service)
  const stun=server?endpoint({host:server,port:port(service)}):null
  if(bind===loop){
    check(process.env.AGENT_ROOM_ICE_LOOPBACK_TEST==='1'&&peers.every(r=>
      r.relay?.host===loop&&!r.direct&&!r.accept))
  }
  const {stamp}=iceRuntime()
  return validate({identity,room,peer,generation,bind,host,low:port(lo),high:port(hi),
    stun,runtime:stamp,grant:''})
}
// Subject, room, peer and approved relay are read from local state. The input
// is never accepted via MCP, a roster, a contact file or a signaling packet.
export function icePolicy(p:Profile,peer:string,input:string|undefined,confirm?:string){
  check(/^[a-f0-9]{64}$/.test(peer)&&peer!==p.me.id)
  const preview='ice-review:'+peer
  if(input===undefined){
    check(confirm==='off')
    p.set(preview,null)
    p.set(key(peer),null)
    return {enabled:false}
  }
  const {generation,policy:{identity,room,peers}}=approved(p)
  check(peers.some(row=>row.id===peer&&row.relay)&&!p.get('retired:'+peer,false))
  check(p.list.members.some(m=>m.id===peer)||p.admin&&
    (p.get<{expires:number}|null>('ticket:'+peer,null)?.expires??0)>Date.now())
  const settings=iceSettings(identity,room,peer,generation,peers,input)
  const {bind,host,stun,runtime:stamp}=settings
  const previous=p.get<Config|null>(key(peer),null)
  const digest=sha(JSON.stringify(['agent-room/ice-owner/1',settings,previous?.grant,p.list.revision,
    p.ticket,p.get('ticket:'+peer,null),p.get('pending-proof',null)]))
  if(!confirm){
    const approval=randomBytes(32).toString('hex')
    p.set(preview,{digest,created:Date.now(),proof:sha(approval)})
    return {identity,room,peer,bind,host,low:settings.low,high:settings.high,
      stun,runtime:stamp,approval}
  }
  const reviewed=p.get<{digest:string,created:number,proof:string}|null>(preview,null)
  check(reviewed&&reviewed.digest===digest&&reviewed.proof===sha(confirm)&&
    Date.now()>=reviewed.created&&Date.now()-reviewed.created<600000)
  p.set(preview,null)
  p.set(key(peer),{...settings,grant:randomUUID()})
  return {enabled:true,restartRequired:true}
}
export function authorization(p:Profile,peer:string,generation:string){
  const c=p.get<Config|null>(key(peer),null)
  if(!c||c.generation!==generation||c.peer!==peer||!c.grant||c.identity!==p.me.id||
      c.room!==p.list.members[0].id||p.get('retired:'+peer,false))return
  try{
    if(c.bind===loop&&process.env.AGENT_ROOM_ICE_LOOPBACK_TEST!=='1')return
    return {config:validate(c),valid:()=>p.get<Config|null>(key(peer),null)?.grant===c.grant}
  }catch{return} // A changed network must not disable the approved relay.
}

function credentials(value:Pick<Offer,'ufrag'|'password'>){
  const {ufrag,password}=value
  check(typeof ufrag==='string'&&/^[A-Za-z0-9+/]{4,256}$/.test(ufrag)&&
    typeof password==='string'&&/^[A-Za-z0-9+/]{22,256}$/.test(password))
  return {ufrag,password}
}
function line(stream:Readable,signal:AbortSignal){
  signal.throwIfAborted()
  return new Promise<string>((resolve,reject)=>{
    const close=()=>{clean();reject(Error('ICE helper unavailable'))}
    function clean(){
      signal.removeEventListener('abort',close)
      stream.off('readable',read).off('end',close).off('close',close).off('error',close)
    }
    let text=''
    function read(){
      for(;;){
        const b=stream.read(1) as Buffer|null
        if(!b)return
        if(b[0]===10){clean();resolve(text);return}
        if(text.length>=2048||b[0]>126||b[0]<32)return close()
        text+=String.fromCharCode(b[0])
      }
    }
    signal.addEventListener('abort',close,{once:true})
    stream.on('readable',read).once('end',close).once('close',close).once('error',close)
    if(stream.destroyed||stream.readableEnded)close()
    else read()
  })
}

// An opaque, link-specific value from the existing inner TLS connection.
// The relay has no access to this exporter or the signaling frames.
export function channelBinding(s:TLSSocket,room:string,me:string,peer:string){
  const context=Buffer.from(room+[me,peer].sort().join(''))
  return sha(s.exportKeyingMaterial(32,'EXPORTER-Agent-Room-ICE-v1',context).toString('hex'))
}
export function checkedOffer(value:Offer,c:Pick<Config,'host'|'low'|'high'|'bind'>){
  fields(value,['ufrag','password','host','port'])
  const address=endpoint({host:value.host,port:value.port})
  check(address.host===c.host&&address.port>=c.low&&address.port<=c.high&&validTarget(c.bind,address))
  return {...address,...credentials(value)}
}
export class Dialog {
  readonly binding:string
  readonly nonce=randomBytes(24).toString('hex')
  #peer=''
  #remote?:Offer
  constructor(binding:string){this.binding=binding}
  message(offer?:Offer):Notice{
    return {v:1,binding:this.binding,nonce:this.nonce,echo:this.#peer||undefined,
      offer:this.#peer?offer:undefined}
  }
  receive(n:Notice,c:Pick<Config,'host'|'low'|'high'|'bind'>){
    fields(n,['v','binding','nonce','echo','offer'])
    check(n.v===1&&n.binding===this.binding&&typeof n.nonce==='string'&&
      /^[a-f0-9]{48}$/.test(n.nonce)&&n.nonce!==this.nonce&&(!this.#peer||n.nonce===this.#peer))
    check(n.echo===undefined||n.echo===this.nonce)
    this.#peer=n.nonce
    if(n.offer===undefined)return
    check(n.echo===this.nonce)
    const offer=checkedOffer(n.offer,c)
    if(this.#remote){
      check(JSON.stringify(this.#remote)===JSON.stringify(offer))
      return
    }
    this.#remote=offer
    return offer
  }
}

type Bridge={
  current:()=>boolean
  change:(stream:Duplex,signal:AbortSignal)=>Promise<void>
  status:(issue:string)=>void
}
export function upgrade(s:TLSSocket,c:Config,bridge:Bridge){
  const abort=new AbortController(),{signal}=abort
  const started=performance.now(),wall=Date.now()
  const dialog=new Dialog(channelBinding(s,c.room,c.identity,c.peer))
  let local:Offer|undefined,remote:Offer|undefined
  let launched=false,connected=false,done=false
  const fresh=()=>!signal.aborted&&bridge.current()&&Date.now()>=wall&&Date.now()-wall<windowMs&&
    performance.now()-started<windowMs
  function stop(issue:string){
    if(done||connected)return
    done=true
    clearTimeout(timer)
    abort.abort()
    bridge.status(issue)
  }
  const timer=setTimeout(()=>stop(launched?'ice-timeout':'ice-peer-not-enabled'),windowMs)
  timer.unref()
  signal.addEventListener('abort',()=>wake?.(),{once:true})
  s.once('close',()=>stop('ice-carrier-closed'))
  let wake:(()=>void)|undefined
  async function attempt(){
    const stream=await iceStream(c,false,signal,fresh,()=>{
      if(!connected)stop('ice-worker-closed')
      else abort.abort()
      wake?.()
    },async candidate=>{
      local=candidate
      if(!remote)await new Promise<void>(resolve=>{wake=resolve})
      check(remote)
      return remote
    })
    await bridge.change(stream,signal)
    connected=true
    clearTimeout(timer)
  }
  return {
    send(){
      if(!fresh()){stop('ice-expired');return}
      return dialog.message(local)
    },
    receive(value:Notice){
      if(!fresh()||connected)return
      try{
        const offer=dialog.receive(value,c)
        if(offer){remote=offer;wake?.()}
        if(!launched){
          launched=true
          bridge.status('ice-checking')
          void attempt().catch(()=>stop('ice-unavailable'))
        }
      }catch{stop('ice-invalid-signal')}
    },
    cancel(){if(connected)abort.abort();else stop('ice-withdrawn')}
  }
}


// Discovery and negotiated links use the same restricted native worker.
// A probe stops before remote credentials, peer selection or a TLS stream.
type Discovery=Pick<Config,'bind'|'stun'|'runtime'>
async function gather(c:Discovery,controller:boolean,oob:boolean,signal:AbortSignal,
  fresh:()=>boolean,failed:()=>void){
  check(fresh())
  const r=iceRuntime()
  check(r.stamp===c.runtime)
  const path=await openPath(c.bind,c.stun,signal,oob)
  check(fresh())
  const env:NodeJS.ProcessEnv={AGENT_ROOM_NICE_PATH:r.library}
  if(process.platform==='win32')env.SystemRoot=process.env.SystemRoot
  const child=spawn(r.python,['-I','-B',r.worker],{
    stdio:'pipe',env,windowsHide:true,cwd:import.meta.dirname
  })
  const stopped=new Promise<void>(resolve=>child.once('close',()=>resolve()))
  const close=()=>failed()
  child.once('error',close).once('exit',close)
  child.stdin.on('error',close)
  child.stdout.on('error',close)
  child.stderr.resume()
  const kill=()=>{
    path.close()
    if(child.exitCode===null&&child.signalCode===null)child.kill()
  }
  signal.addEventListener('abort',kill,{once:true})
  child.stdin.write(JSON.stringify({controller,oob:oob||undefined,port:path.port,stunPort:path.stunPort})+'\n')
  return {child,path,stopped}
}
type Worker=Awaited<ReturnType<typeof gather>>
async function gathered(c:Discovery,{path,child}:Worker,signal:AbortSignal,fresh:()=>boolean){
  const candidate=JSON.parse(await line(child.stdout,signal))
  fields(candidate,['port','ufrag','password','mapped'])
  const workerPort=endpoint({host:loop,port:candidate.port}).port
  const publicAddress=endpoint(c.stun?candidate.mapped:path.local)
  check(fresh()&&validAdvertisement(c.bind,publicAddress))
  return {workerPort,offer:{...publicAddress,...credentials(candidate)}}
}

// Owner preflight only. This observation is not proof of reachability or
// identity. The caller must obtain separate consent for any peer contact.
export async function discoverIPv4(bind:string,stun:Endpoint,stamp:string):Promise<string>{
  const abort=new AbortController(),{signal}=abort
  const started=performance.now(),wall=Date.now(),limit=15000
  const fresh=()=>!signal.aborted&&Date.now()>=wall&&Date.now()-wall<limit&&performance.now()-started<limit
  const stop=()=>abort.abort()
  const timeout=setTimeout(stop,limit)
  let worker:Worker|undefined
  try{
    const server=endpoint(stun)
    const lab=process.env.AGENT_ROOM_ICE_LOOPBACK_TEST==='1'
    check((bind===loop)===lab&&(server.host===loop)===lab&&validTarget(bind,server))
    const config={bind,stun:server,runtime:stamp}
    worker=await gather(config,false,false,signal,fresh,stop)
    const {offer}=await gathered(config,worker,signal,fresh)
    return offer.host
  }catch{throw Error('STUN discovery unavailable')}
  finally{
    clearTimeout(timeout)
    stop()
    if(worker){
      // Do not return an address until the subprocess and pipes are closed.
      const {child,stopped}=worker
      const force=setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')},500)
      try{
        await new Promise<void>((resolve,reject)=>{
          const deadline=setTimeout(()=>reject(Error('ICE helper did not stop')),2500)
          stopped.then(()=>{clearTimeout(deadline);resolve()})
        })
      }finally{clearTimeout(force)}
    }
  }
}

// The broker owns every network destination. Both signaling methods use
// the same guarded worker and return an untrusted stream for pinned TLS.
export async function iceStream(c:Config,oob:boolean,signal:AbortSignal,
  fresh:()=>boolean,failed:()=>void,exchange:(candidate:Offer)=>Promise<Offer>){
  const worker=await gather(c,c.identity<c.peer,oob,signal,fresh,failed)
  const {path,child}=worker
  const {offer,workerPort}=await gathered(c,worker,signal,fresh)
  const remote=await exchange(offer)
  check(remote&&fresh())
  const selected=checkedOffer(remote,c)
  path.select(workerPort,{host:selected.host,port:selected.port})
  child.stdin.write(JSON.stringify(credentials(remote))+'\n')
  check(await line(child.stdout,signal)==='READY'&&fresh())
  const stream=Duplex.from({readable:child.stdout,writable:child.stdin})
  stream.once('error',failed).once('close',failed)
  signal.addEventListener('abort',()=>stream.destroy(),{once:true})
  return stream
}
