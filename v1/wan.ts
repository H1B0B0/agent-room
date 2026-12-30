// A socket route is local policy. The TLS peer identity, admission and
// per-recipient delivery rules are identical on direct and relayed streams.
import {createServer,type Socket} from 'node:net'
import {connect,createSecureContext,TLSSocket} from 'node:tls'
import {once} from 'node:events'
import {constants,X509Certificate} from 'node:crypto'
import type {Duplex} from 'node:stream'
import type {Channel} from './noise.ts'
import {broker,type FirstLink} from './meet.ts'
import {authorization,upgrade} from './ice.ts'
import {approved,type Path,type Observation} from './routes.ts'
import {admissionBudget} from './endpoint.ts'
import {rendezvous,PairingTimeout,RelayPinMismatch} from './relay.ts'
import {check,type Profile} from './profile.ts'

type Lane='direct'|'relay'|'ice'
type AttemptICE=ReturnType<typeof upgrade>
type Live={s:TLSSocket,path:Lane,ice?:Partial<AttemptICE> & {cancel:()=>void},authorized?:()=>boolean,certificate:()=>boolean}
type Attempt={abort:AbortController,failures:number,missed?:boolean}
type Hooks={
  permitted:(id:string)=>boolean
  attach:(s:TLSSocket,id:string,prior?:TLSSocket)=>void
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
  const cooldown=new Map<string,number>()
  // Grant changes need a fresh service start. Withdrawal always wins.
  const grants=new Map(peers.filter(v=>v.relay).map(({id})=>[id,authorization(p,id,generation)]))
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
  const meet=!listen&&!peers.length?broker(p,generation,{
    allowed:id=>current()&&hooks.permitted(id),
    connected:id=>live.has(id)||issues.get(id)==='identity-mismatch',
    issue:(id,why)=>{
      if(!why)issues.delete(id)
      else if(issues.get(id)!=='identity-mismatch')issues.set(id,why)
    },
    attach:(id,stream,signal,link)=>secure(stream,identity<id,'ice',{id},signal,undefined,link)
  }):undefined
  const permitted=(id:string)=>current()&&(paths.has(id)||!!meet?.known.has(id))&&hooks.permitted(id)
  function track(s:Socket){
    all.add(s)
    s.once('error',()=>s.destroy())
    s.once('close',()=>all.delete(s))
  }
  function close(){
    if(stopped)return
    stopped=true
    meet?.close()
    server?.close()
    for(const link of live.values())link.ice?.cancel()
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
  function secure(stream:Duplex|undefined,serverSide:boolean,lane:Lane,expected?:Path,signal?:AbortSignal,prior?:Live,first?:FirstLink){
    return new Promise<void>((resolve,reject)=>{
      const s=serverSide?new TLSSocket(stream!,{isServer:true,secureContext:context,requestCert:true,rejectUnauthorized:false}):
        connect({...options,...(stream?{socket:stream as Socket}:expected!.direct!)})
      track(s)
      let online=false
      const discard=()=>s.destroy()
      const timeout=setTimeout(()=>{
        reject(Object.assign(Error(),{code:'ETIMEDOUT'}));s.destroy()
      },lane==='ice'?8000:3500)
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
          const start=Date.parse(cert.valid_from),end=Date.parse(cert.valid_to)
          const certificate=()=>{const t=Date.now();return t>=start&&t<=end}
          check(certificate())
          check(permitted(id)&&live.get(id)===prior)
          if(prior)check(lane==='ice'&&prior.authorized?.()&&!prior.s.destroyed&&prior.ice)
          if(first)check(lane==='ice'&&first.fresh())
          if(!expected)check(paths.get(id)?.accept)
          // A TLS client receives secureConnect before the server validates
          // its Finished. Keep carrying application traffic until both sides
          // have demonstrated possession of the pinned key on the new path.
          const activate=()=>{
            check(!signal?.aborted&&!s.destroyed&&certificate()&&permitted(id)&&live.get(id)===prior)
            if(prior)check(prior.authorized?.()&&!prior.s.destroyed)
            clearTimeout(timeout)
            if(first)check(first.fresh())
            if(lane!=='ice')s.setNoDelay(true)
            s.setTimeout(6500,discard)
            const link:Live={s,path:lane,certificate,ice:prior?.ice??first,authorized:prior?.authorized??first?.authorized}
            live.set(id,link)
            s.once('close',()=>{
              if(live.get(id)?.s!==s)return
              link.ice?.cancel()
              live.delete(id)
              if(first)issues.set(id,'ice-new-contact-required')
              else retryLater(id,0)
            })
            if(lane==='direct'||lane==='ice')issues.delete(id)
            else if(!expected?.direct)issues.delete(id)
            const other=pending.get(id)
            if(other&&other.abort.signal!==signal)other.abort.abort()
            hooks.attach(s,id,prior?.s)
            online=true
            if(lane==='ice')s.resume()
            resolve()
          }
          if(lane!=='ice')return activate()
          // Out-of-band admission requires a matching signed transcript on
          // both sides before either can send a ticket or a roster.
          const token=(server:boolean)=>first?s.exportKeyingMaterial(32,
            'EXPORTER-Agent-Room-Meet-v1',Buffer.concat([first.proof,Buffer.from([server?1:0])])):Buffer.from([1])
          const barrier=token(!serverSide)
          s.pause()
          function ready(){
            try{
              const got=s.read(barrier.length) as Buffer|null
              if(!got)return
              s.off('readable',ready)
              check(got.equals(barrier))
              activate()
            }catch{discard()}
          }
          s.on('readable',ready)
          s.write(token(serverSide))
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
  // Negotiation rides the authenticated post-admission sync. No UDP or
  // process before both owners opt in and the connected peer participates.
  function activeLink(id:string,s:Channel){
    const link=live.get(id)
    return !!link&&link.s===s&&link.certificate()&&
      (link.path!=='ice'||!!link.authorized?.())&&current()
  }
  function offer(id:string,s:Channel){
    const link=live.get(id),grant=grants.get(id)
    if(!link||link.s!==s||link.path!=='relay'||!grant||!grant.valid()||!permitted(id))return
    if(!link.ice){
      if(performance.now()<(cooldown.get(id)??0))return
      const active=()=>activeLink(id,s)&&!link.s.destroyed&&permitted(id)&&grant.valid()
      const row=paths.get(id)!
      link.authorized=grant.valid
      link.ice=upgrade(link.s,grant.config,{
        current:active,
        status:issue=>{
          if(issue==='ice-checking')cooldown.set(id,performance.now()+120000)
          if(live.get(id)===link)issues.set(id,issue)
        },
        change:(stream,signal)=>{
          check(active())
          return secure(stream,identity<id,'ice',row,signal,link)
        }
      })
    }
    return link.ice.send?.()
  }
  function receive(id:string,s:Channel,value:Parameters<AttemptICE['receive']>[0]){
    const link=live.get(id)
    if(link&&link.s===s&&link.path==='relay')link.ice?.receive?.(value)
  }
  function tick(){
    if(!current()){close();return}
    const now=Date.now()
    meet?.tick()
    const observed=meet?Array.from(meet.known,(id):Path=>({id})):peers
    for(const row of observed){
      const id=row.id
      const link=live.get(id)
      if(link&&!link.certificate()){
        issues.set(id,'peer-certificate-expired')
        link.s.destroy()
        continue
      }
      if(link?.authorized&&!link.authorized()){
        link.ice?.cancel()
        if(link.path==='ice')link.s.destroy()
      }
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
      const sample:Observation={at:now,peers:observed.map(({id})=>({
        id,path:live.get(id)?.path??'offline',issue:issues.get(id)??''
      }))}
      // Local owner diagnostics only. Do not put IPs or secrets in logs or state().
      p.set('route-observation',{generation,...sample})
      nextReport=now+1000
    }
  }
  return {tick,current,close,offer,receive,activeLink}
}
