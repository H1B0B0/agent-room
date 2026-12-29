// A socket route is local policy. The TLS peer identity, admission and
// per-recipient delivery rules are identical on direct and relayed streams.
import {createServer,type Socket} from 'node:net'
import {connect,createSecureContext,TLSSocket} from 'node:tls'
import {once} from 'node:events'
import {constants,X509Certificate} from 'node:crypto'
import {approved,type Path,type Observation} from './routes.ts'
import {admissionBudget} from './endpoint.ts'
import {rendezvous,PairingTimeout,RelayPinMismatch} from './relay.ts'
import {check,type Profile} from './profile.ts'

type Lane='direct'|'relay'
type Live={s:TLSSocket,path:Lane}
type Attempt={abort:AbortController,failures:number,missed?:boolean}
type Hooks={
  permitted:(id:string)=>boolean
  attach:(s:TLSSocket,id:string)=>void
}

function failure(error:unknown){
  switch((error as NodeJS.ErrnoException)?.code){
    case 'ENETUNREACH':case 'EHOSTUNREACH':case 'EADDRNOTAVAIL':return 'no-route'
    case 'ECONNREFUSED':return 'connection-refused'
    case 'ETIMEDOUT':return 'timeout'
    default:return 'handshake-failed'
  }
}

// A 30s delay after a successful relay contact can leave two 10s waiting
// windows permanently out of phase. Leave room for a 3.5s direct attempt,
// a new relay handshake and the scheduling tick before the other leg expires.
export function retryDelay(count:number,stagger:number,missed=false){
  const normal=Math.min(30000,800*2**Math.min(count,6))+stagger
  return (missed?Math.min(normal,4500):normal)+Math.random()*500
}

export async function openWan(p:Profile,credentials:{key:Buffer,cert:Buffer},hooks:Hooks){
  const {generation,policy}=approved(p)
  const {identity,listen,peers}=policy
  const paths=new Map(peers.map(row=>[row.id,row]))
  const live=new Map<string,Live>(),pending=new Map<string,Attempt>()
  const issues=new Map<string,string>()
  const retry=new Map<string,{after:number,failures:number}>()
  const all=new Set<Socket>()
  const options={...credentials,minVersion:'TLSv1.3' as const,maxVersion:'TLSv1.3' as const,
    secureOptions:constants.SSL_OP_NO_TICKET,rejectUnauthorized:false}
  const context=createSecureContext(options)
  const local=new X509Certificate(credentials.cert)
  const from=Date.parse(local.validFrom),to=Date.parse(local.validTo)
  let stopped=false,nextReport=0
  const admit=admissionBudget(192,80)
  function current(){
    // A long-running service may resume from sleep past certificate expiry.
    const now=Date.now()
    if(stopped||!(from<=now&&now<=to))return false
    try{return p.get('route-generation','')===generation}catch{return false}
  }
  check(current())
  const permitted=(id:string)=>current()&&paths.has(id)&&hooks.permitted(id)
  function track(s:Socket){
    all.add(s)
    s.once('error',()=>s.destroy())
    s.once('close',()=>all.delete(s))
  }
  function close(){
    if(stopped)return
    stopped=true
    server?.close()
    for(const a of pending.values())a.abort.abort()
    for(const s of all)s.destroy()
    all.clear()
  }
  // A listener that can also rendezvous waits a complete direct handshake
  // window before contacting the relay. Stagger reciprocal dials on retries.
  const stagger=(row?:Path)=>!row?.accept?0:!row.direct?3800:identity>row.id?900:0
  function retryLater(id:string,count:number,missed=false){
    const delay=retryDelay(count,stagger(paths.get(id)),missed)
    retry.set(id,{after:Date.now()+delay,failures:count})
  }
  // A relay stream is only a byte pipe. Wrap it in a second, independent
  // TLS session. No hello (including a join code) until *both* pins match.
  function secure(stream:Socket|undefined,serverSide:boolean,lane:Lane,expected?:Path,signal?:AbortSignal){
    return new Promise<void>((resolve,reject)=>{
      const s=serverSide?new TLSSocket(stream!,{isServer:true,secureContext:context,requestCert:true,rejectUnauthorized:false}):
        connect({...options,...(stream?{socket:stream}:expected!.direct!)})
      track(s)
      let online=false
      const discard=()=>s.destroy()
      const timeout=setTimeout(()=>{
        reject(Object.assign(Error(),{code:'ETIMEDOUT'}));s.destroy()
      },3500)
      signal?.addEventListener('abort',discard,{once:true})
      s.once('error',reject)
      s.once('close',()=>{
        clearTimeout(timeout)
        signal?.removeEventListener('abort',discard)
        stream?.destroy()
        if(!online)reject(Error('Handshake closed'))
      })
      s.once(serverSide?'secure':'secureConnect',()=>{
        try{
          const cert=s.getPeerCertificate()
          const id=cert?.fingerprint256?.replaceAll(':','').toLowerCase()
          check(!signal?.aborted&&!s.destroyed&&id&&s.getProtocol()==='TLSv1.3'&&!s.isSessionReused())
          // A wrong pin must suppress fallback even on an expired certificate.
          if(expected&&id!==expected.id){
            issues.set(expected.id,'identity-mismatch')
            throw Error()
          }
          check(Date.parse(cert.valid_from)<=Date.now()&&Date.parse(cert.valid_to)>=Date.now())
          check(permitted(id)&&!live.has(id))
          if(!expected)check(paths.get(id)?.accept)
          clearTimeout(timeout)
          s.setNoDelay(true)
          s.setTimeout(6500,discard)
          live.set(id,{s,path:lane})
          s.once('close',()=>{
            if(live.get(id)?.s!==s)return
            live.delete(id)
            retryLater(id,0)
          })
          if(lane==='direct')issues.delete(id)
          else if(!expected?.direct)issues.delete(id)
          const other=pending.get(id)
          if(other&&other.abort.signal!==signal)other.abort.abort()
          hooks.attach(s,id)
          online=true
          resolve()
        }catch{discard()}
      })
      if(signal?.aborted)discard()
    })
  }
  const server=listen?createServer(raw=>{
    if(all.size>=160||!admit(raw.remoteAddress)||!current()){
      raw.destroy();return
    }
    track(raw)
    void secure(raw,true,'direct').catch(()=>raw.destroy())
  }):null
  if(server&&listen){
    server.maxConnections=96
    try{
      server.listen({...listen,ipv6Only:listen.host.includes(':')})
      await once(server,'listening')
      server.on('error',close)
    }catch{close();throw Error('WAN listener unavailable')}
  }
  async function dial(row:Path,attempt:Attempt){
    const {id,direct,relay}=row,signal=attempt.abort.signal
    const active=()=>!signal.aborted&&permitted(id)&&!live.has(id)
    if(direct){
      try{await secure(undefined,false,'direct',row,signal);return}
      catch(err){
        if(!active()||issues.get(id)==='identity-mismatch')return
        issues.set(id,failure(err))
      }
    }
    if(!relay||!active())return
    let stream:TLSSocket|undefined
    try{
      stream=await rendezvous(relay,credentials,id,signal,active)
      check(active())
      // Both sides dial out. Fingerprint order assigns exactly one inner TLS server.
      await secure(stream,identity<id,'relay',row,signal)
    }catch(error){
      stream?.destroy()
      if(!active()||issues.get(id)==='identity-mismatch')return
      attempt.missed=error instanceof PairingTimeout
      if(error instanceof RelayPinMismatch)issues.set(id,'identity-mismatch')
      else issues.set(id,attempt.missed?'waiting-for-peer':'relay-unavailable')
    }
  }
  function tick(){
    if(!current()){close();return}
    const now=Date.now()
    for(const row of peers){
      const id=row.id
      if(!hooks.permitted(id)){
        pending.get(id)?.abort.abort()
        live.get(id)?.s.destroy()
        retry.delete(id)
        if(issues.get(id)!=='identity-mismatch')issues.set(id,'not-admitted-or-lease-expired')
        continue
      }
      if(issues.get(id)==='not-admitted-or-lease-expired')issues.delete(id)
      if(live.has(id)||pending.has(id)||issues.get(id)==='identity-mismatch')continue
      if(!row.direct&&!row.relay)continue
      const last=retry.get(id)
      // Give the other direct dialer a head start. A passive party waiting
      // at a relay also accepts an authenticated direct connection meanwhile.
      if(!last&&stagger(row)){
        retry.set(id,{after:now+stagger(row),failures:0});continue
      }
      if((last?.after??0)>now)continue
      const attempt:Attempt={abort:new AbortController(),failures:last?.failures??0}
      pending.set(id,attempt)
      void dial(row,attempt).catch(()=>attempt.abort.abort()).finally(()=>{
        pending.delete(id)
        if(!live.has(id))retryLater(id,attempt.failures+1,attempt.missed)
      })
    }
    if(now>=nextReport){
      const sample:Observation={at:now,peers:peers.map(({id})=>({
        id,path:live.get(id)?.path??'offline',issue:issues.get(id)??''
      }))}
      // Local owner diagnostics only. Do not put IPs or secrets in logs or state().
      p.set('route-observation',{generation,...sample})
      nextReport=now+1000
    }
  }
  return {tick,current,close}
}
