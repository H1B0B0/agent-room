// One private file in each direction. No remote message can enqueue a job.
// Owner commands and the running broker share only the protected profile.
import {createHash,randomBytes} from 'node:crypto'
import {resolve,join} from 'node:path'
import {writeFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import type {Duplex} from 'node:stream'
import {check,encode,Profile,route} from './profile.ts'
import {createPrivate,storage,syncDirectory} from './platform.ts'
import {signSignal,verifySignal,validateTicket} from './pair.ts'
import {approved,configureRoutes} from './routes.ts'
import {checkedOffer,iceSettings,iceStream,type Config,type Offer} from './ice.ts'

type Ticket=NonNullable<Profile['ticket']>
type Packet={
  v:1,room:string,from:string,to:string,issued:number,expires:number,
  seq:number,nonce:string,reply:string|null,candidate:Offer,invitation?:string
}
type Job={
  service:string,created:number,expires:number,config:Config,seq:number,
  ticket:string,localAddress?:string,stage:'pending'|'gathering'|'export'|'waiting'|'checking',
  local?:Offer,remote?:Offer,offerHash?:string,answerHash?:string
}
type Service={generation:string,id:string,at:number}
type Review={digest:string,created:number,proof:string,incoming?:number}
const slot='meet-job',running='meet-service',windowMs=120000
const pin=(id:unknown):id is string=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)
const nonce=()=>randomBytes(32).toString('hex')
const digest=(s:string)=>createHash('sha256').update(s).digest('hex')
const payload=(packet:Packet)=>digest(encode(packet))
const transcript=(j:Job)=>digest('agent-room/ice-confirm/1\0'+j.offerHash+j.answerHash)
const grant=(id:string)=>'meet-grant:'+id
const preview=(id:string)=>'meet-review:'+id
const inbound=(id:string)=>'meet-in:'+id
const outbound=(id:string)=>'meet-out:'+id
const job=(p:Profile)=>p.get<Job|null>(slot,null)
const service=(p:Profile)=>p.get<Service|null>(running,null)
const ticket=(p:Profile,id:string)=>p.admin?p.get<Ticket|null>('ticket:'+id,null):p.ticket
const binding=(p:Profile,id:string)=>digest(encode([ticket(p,id),p.get('pending-proof',null)]))
function current(p:Profile,j:Job){
  const now=Date.now(),c=j.config
  return now>=j.created&&now<j.expires&&j.expires<=j.created+windowMs&&
    service(p)?.id===j.service&&p.get('route-generation','')===c.generation&&
    p.get(grant(c.peer),'')===c.grant&&!p.get('retired:'+c.peer,false)&&
    c.identity===p.me.id&&p.list.members[0]?.id===c.room&&binding(p,c.peer)===j.ticket
}

// Only the canonical payload contributes to the transcript. A different
// representation of a valid signature cannot reset the sequence number.
function packet(p:Profile,peer:string,text:string,reply:string|null){
  check(text.length<=16384&&pin(peer)&&peer!==p.me.id&&!p.get('retired:'+peer,false))
  const v=verifySignal(text,peer) as Packet
  check(v&&v.v===1&&v.to===p.me.id&&v.from===peer&&pin(v.room)&&pin(v.nonce)&&v.reply===reply&&
    Object.keys(v).every(k=>['v','to','from','room','nonce','reply','seq','issued','expires','candidate','invitation'].includes(k)))
  check(Number.isSafeInteger(v.seq)&&v.seq>p.get(inbound(peer),0)&&
    Number.isSafeInteger(v.issued)&&Number.isSafeInteger(v.expires)&&v.issued<=Date.now()+10000&&
    v.expires>Date.now()&&v.expires>v.issued&&v.expires-v.issued<=windowMs&&
    v.issued>p.get('meet-stop:'+peer,0))
  if(v.invitation!==undefined){
    check(reply===null&&v.room===peer&&typeof v.invitation==='string')
    validateTicket(v.invitation,p,peer,v.expires)
  }else{
    check(p.list.members[0]?.id===v.room)
    if(reply===null)check(p.list.members.some(m=>m.id===peer))
  }
  return v
}
function verifiedAnswer(p:Profile,peer:string,text:string){
  const j=job(p)
  check(j&&current(p,j)&&j.stage==='waiting'&&j.config.peer===peer&&j.offerHash)
  const answer=packet(p,peer,text,j.offerHash)
  check(answer.expires<=j.expires&&answer.room===j.config.room)
  const remote=checkedOffer(answer.candidate,j.config)
  return {j,answer,remote}
}
export function previewAnswer(p:Profile,peer:string,text:string){
  const {answer,remote}=verifiedAnswer(p,peer,text)
  return {expires:answer.expires,host:remote.host,port:remote.port}
}
function finish(p:Profile,peer:string,text:string){
  const {j,answer,remote}=verifiedAnswer(p,peer,text)
  j.remote=remote
  j.expires=answer.expires
  j.answerHash=payload(answer)
  j.stage='checking'
  p.set(inbound(peer),answer.seq)
  p.set(slot,j)
  return {checking:true}
}
export function withdraw(p:Profile,peer:string){
  const pending=p.get<Review|null>(preview(peer),null)
  // The remote clock may run a few seconds ahead. Explicit withdrawal
  // burns even the last unconfirmed offer independently of clock skew.
  if(pending?.incoming)p.set(inbound(peer),Math.max(pending.incoming,p.get(inbound(peer),0)))
  p.set(preview(peer),null)
  p.set(grant(peer),null)
  p.set('meet-stop:'+peer,Date.now())
  if(job(p)?.config.peer===peer)p.set(slot,null)
  return {enabled:false}
}
function plan(p:Profile,op:string,peer:string,out:string,start:boolean,input:string,approval?:string,localAddress?:string){
  const [line,wire,...extra]=input.trim().split(/\r?\n/)
  check((op==='offer'?wire===undefined:op==='answer'&&!!wire)&&!extra.length&&line.length<=256)
  check(!p.get('retired:'+peer,false))
  const existing=p.get('route-approval',null)?approved(p):null
  // No silent combination with inbound listeners, direct dials or relays.
  check(!existing||!existing.policy.listen&&!existing.policy.peers.length)
  const incoming=wire?packet(p,peer,wire,null):undefined
  const invitation=incoming?.invitation
  const me=p.me.id,room=incoming?.room??p.list.members[0]?.id
  check(pin(room))
  const t=invitation?validateTicket(invitation,p,peer,incoming!.expires):ticket(p,peer)
  // A guest can lose its first roster after presenting the ticket. Only a
  // fresh signed offer by that same authority can use the local retry window.
  // mesh.hello never transmits a stale ticket and the authority must still
  // recognize this guest as a member before accepting a ticket-free hello.
  let limit=t?.expires??Infinity
  if(t){
    check(t.host.id===room&&(p.admin?!incoming&&t.guest.id===peer:
      !!incoming&&peer===room&&t.guest.id===me))
    if(t.expires<=Date.now()){
      const proof=p.get<{until:number}|null>('pending-proof',null)
      check(!p.admin&&!invitation&&proof&&p.authorityContact())
      limit=proof.until
    }
  }else check(p.list.members.some(m=>m.id===peer))
  const c=iceSettings(me,room,peer,existing?.generation??'',[],line)
  const remote=incoming?checkedOffer(incoming.candidate,c):undefined
  const seq=p.get(outbound(peer),0)+1
  check(Number.isSafeInteger(seq)&&seq>0)
  const review={op,localAddress,identity:me,peer,room,start,bind:c.bind,host:c.host,low:c.low,high:c.high,
    selectedPort:remote?.port,stun:c.stun,runtime:c.runtime,contactDeadline:incoming?.expires,recoveryUntil:limit!==t?.expires&&Number.isFinite(limit)?limit:undefined,
    admission:t?{host:t.host,guest:t.guest,expires:t.expires}:null}
  const hash=digest(JSON.stringify([review,seq,c.generation,resolve(out),digest(input),p.list.revision,
    binding(p,peer),p.get('route-generation',null),p.get(grant(peer),null)]))
  if(!approval){
    const token=nonce()
    p.set(preview(peer),{digest:hash,created:Date.now(),proof:digest(token),incoming:incoming?.seq})
    return {review:{...review,approval:token}}
  }
  const prior=p.get<Review|null>(preview(peer),null)
  check(prior&&prior.proof===digest(approval)&&prior.digest===hash&&
    Date.now()>=prior.created&&Date.now()-prior.created<windowMs)
  const old=job(p)
  if(!start){
    check(!old||!current(p,old))
    const live=service(p)
    check(live&&existing&&live.generation===existing.generation&&Math.abs(live.at-Date.now())<5000)
    check(!p.get<{peers:{id:string,path:string}[]}|null>('route-observation',null)?.peers
      .some(r=>r.id===peer&&r.path==='ice'))
  }else if(existing){
    const live=service(p)
    check(!live||live.generation!==existing.generation||Math.abs(live.at-Date.now())>=5000)
  }
  if(invitation)p.join(invitation,peer)
  if(!existing)configureRoutes(p,{identity:me,room,listen:null,advertise:null,peers:[]})
  c.generation=approved(p).generation
  c.grant=nonce()
  const created=Date.now()
  const expires=Math.min(created+windowMs,incoming?.expires??Infinity,limit)
  check(expires>created)
  const request:Job={localAddress,service:service(p)?.id??'',config:c,created,expires,seq,stage:'pending',
    remote,offerHash:incoming?payload(incoming):undefined,ticket:binding(p,peer)}
  p.set(preview(peer),null)
  p.set(grant(peer),c.grant)
  p.set(outbound(peer),seq)
  if(incoming)p.set(inbound(peer),incoming.seq)
  return {request}
}

function exportFile(p:Profile,request:Job,out:string){
  const j=job(p)
  check(j&&j.config.grant===request.config.grant&&current(p,j))
  if(j.stage!=='export')return
  const {peer,room,identity}=j.config
  const t=p.admin?ticket(p,peer):null
  check(j.local)
  const data:Packet={v:1,room,from:identity,to:peer,issued:Date.now(),expires:j.expires,
    seq:j.seq,nonce:nonce(),reply:j.offerHash??null,candidate:j.local,invitation:t?encode(t):undefined}
  // ACL checks can launch a system helper on Windows. Keep them outside
  // the DB writer lock so they cannot starve a running member's lease.
  const wire=signSignal(p,data)
  createPrivate(out)
  const file=join(out,'signal.txt')
  check(current(p,j))
  writeFileSync(file,wire+'\n',{mode:0o600,flag:'wx',flush:true})
  storage(out,[file])
  syncDirectory(out)
  return p.tx(()=>{
    const latest=job(p)
    check(latest&&latest.config.grant===j.config.grant&&latest.stage==='export'&&current(p,j))
    delete j.local
    if(j.offerHash){j.answerHash=payload(data);j.stage='checking'}
    else{j.offerHash=payload(data);j.stage='waiting'}
    p.set(slot,j)
    return {signalCreated:true,expires:j.expires}
  })
}

// Only the in-process disposable trial supplies a preflight pin and lifetime.
export async function meet(args:string[],input:string,trial?:{address:string,signal:AbortSignal}){
  trial?.signal.throwIfAborted()
  const [op,path,peer,...rest]=args
  check(path&&pin(peer)&&input.length<=17000)
  const p=new Profile(resolve(path))
  try{
    check(route(p.me)==='routed'&&p.me.id!==peer)
    if(op==='off'||op==='finish'){
      check(rest.length===1&&rest[0]==='--approve'&&(op==='finish'||!input))
      return p.tx(()=>op==='off'?withdraw(p,peer):finish(p,peer,input.trim()))
    }
    const out=rest.shift()
    check(out&&out!=='--start'&&out!=='--approve')
    const start=rest[0]==='--start'
    if(start)rest.shift()
    check(!rest.length||rest.length===2&&rest[0]==='--approve'&&pin(rest[1]))
    const {review,request}=p.tx(()=>plan(p,op,peer,out,start,input,rest[1],trial?.address))
    if(review)return review
    check(request)
    const since=performance.now()
    if(start)await (await import('./server.ts')).serve(p.dir,p.me.id,trial?.signal)
    // A job belongs to one running service only. No work after restart.
    while(start&&(service(p)?.id??'')===request.service&&performance.now()-since<5000)await delay(60)
    p.tx(()=>{
      const live=service(p)
      check(live&&live.generation===request.config.generation&&Math.abs(live.at-Date.now())<5000&&
        (start?live.id!==request.service:live.id===request.service))
      request.service=live.id
      const old=job(p)
      check(current(p,request)&&(!old||!current(p,old)))
      p.set(slot,request)
    })
    try{
      while(performance.now()-since<23000){
        trial?.signal.throwIfAborted()
        await delay(100)
        if(job(p)?.stage==='export'){
          const ready=exportFile(p,request,resolve(out))
          if(ready)return ready
        }
        if(job(p)?.config.grant!==request.config.grant)break
      }
      throw Error()
    }catch{
      p.tx(()=>{if(job(p)?.config.grant===request.config.grant)withdraw(p,peer)})
      throw Error('ICE gathering failed')
    }
  }finally{p.close()}
}

// One outstanding exchange per profile, independent connected workers per peer.
// No command polling the network. Only the local owner's short-lived job can
// make the broker allocate a socket or start the reviewed ICE helper.
export type FirstLink={authorized:()=>boolean,fresh:()=>boolean,cancel:()=>void,proof:Buffer}
type Broker={
  allowed:(id:string)=>boolean,
  connected:(id:string)=>boolean,
  issue:(id:string,why:string)=>void,
  attach:(id:string,stream:Duplex,signal:AbortSignal,link:FirstLink)=>Promise<void>
}
export function broker(p:Profile,generation:string,hooks:Broker){
  const id=nonce()
  let next=0,closed=false
  const attempts=new Map<string,{cancel:()=>void,established:boolean}>()
  const known=new Set<string>()
  function run(request:Job){
    const c=request.config,peer=c.peer
    const controller=new AbortController(),{signal}=controller
    const started=performance.now(),wall=Date.now()
    let expires=request.expires,until=Infinity,proof:Buffer|undefined
    const authorized=()=>!closed&&!signal.aborted&&hooks.allowed(peer)&&
      service(p)?.id===id&&p.get(grant(peer),'')===c.grant
    const fresh=()=>{
      const now=Date.now(),elapsed=performance.now()-started
      return authorized()&&now>=wall&&now<expires&&elapsed>=0&&elapsed<expires-wall&&
        performance.now()<until&&binding(p,peer)===request.ticket
    }
    const attempt={cancel:()=>controller.abort(),established:false}
    attempts.set(peer,attempt)
    const clean=()=>{
      if(attempts.get(peer)!==attempt)return
      attempts.delete(peer)
      if(!closed)p.tx(()=>{if(job(p)?.config.grant===c.grant)p.set(slot,null)})
    }
    signal.addEventListener('abort',clean,{once:true})
    async function exchange(candidate:Offer){
      // Reject changed public IPs before exporting or selecting any peer.
      check(request.localAddress===undefined||request.localAddress===candidate.host)
      p.tx(()=>{
        const j=job(p)
        check(fresh()&&j?.config.grant===c.grant&&j.stage==='gathering')
        p.set(slot,{...j,local:candidate,stage:'export'})
      })
      hooks.issue(peer,'ice-awaiting-contact')
      while(fresh()){
        await delay(80,undefined,{signal})
        if(job(p)?.stage!=='checking')continue
        const remote=p.tx(()=>{
          const j=job(p)
          check(j&&current(p,j)&&j.config.grant===c.grant&&j.stage==='checking'&&j.remote&&
            pin(j.offerHash)&&pin(j.answerHash))
          expires=j.expires
          proof=Buffer.from(transcript(j),'hex')
          p.set(slot,null)
          return j.remote
        })
        until=performance.now()+65000
        hooks.issue(peer,'ice-checking')
        return remote
      }
      throw Error()
    }
    async function connect(){
      try{
        const stream=await iceStream(c,true,signal,fresh,attempt.cancel,exchange)
        check(fresh()&&proof)
        await hooks.attach(peer,stream,signal,{authorized,fresh,cancel:attempt.cancel,proof})
        attempt.established=true
      }catch{
        if(!closed&&(!attempts.has(peer)||attempts.get(peer)===attempt)){
          const enabled=p.get(grant(peer),'')===c.grant
          hooks.issue(peer,!enabled?'ice-withdrawn':Date.now()>=expires?'ice-expired':'ice-unavailable')
        }
        attempt.cancel()
      }
    }
    void connect().catch(attempt.cancel)
    return fresh
  }
  const deadlines=new Map<string,()=>boolean>()
  function tick(){
    if(closed)return
    if(Date.now()>=next){
      if(next&&service(p)?.id!==id){close();return}
      p.set(running,{generation,id,at:Date.now()})
      next=Date.now()+1000
    }
    for(const [peer,a] of attempts){
      if(!a.established&&!deadlines.get(peer)?.())a.cancel()
    }
    const pending=job(p)
    if(!pending)return
    if(pending.service!==id||!current(p,pending)){
      p.tx(()=>{if(job(p)?.config.grant===pending.config.grant)p.set(slot,null)})
      return
    }
    if(pending.stage!=='pending')return
    const c=pending.config,peer=c.peer
    const ready=attempts.size<63&&hooks.allowed(peer)&&!attempts.has(peer)&&!hooks.connected(peer)&&
      Date.now()-pending.created<23000&&
      (c.bind!=='127.0.0.1'||process.env.AGENT_ROOM_ICE_LOOPBACK_TEST==='1')
    const claimed=p.tx(()=>{
      const j=job(p)
      if(!j||j.config.grant!==c.grant||j.stage!=='pending')return false
      if(!ready||!current(p,j)){p.set(slot,null);return false}
      p.set(slot,{...j,stage:'gathering'})
      return true
    })
    if(!claimed)return
    // Bound diagnostic history even across many expired, unadmitted invitations.
    if(known.size>=96&&!known.has(peer)){
      for(const previous of known){
        if(!attempts.has(previous)&&!hooks.connected(previous)){
          known.delete(previous)
          deadlines.delete(previous)
          hooks.issue(previous,'')
          break
        }
      }
    }
    known.add(peer)
    hooks.issue(peer,'ice-gathering')
    deadlines.set(peer,run(pending))
  }
  function close(){
    closed=true
    for(const a of attempts.values())a.cancel()
    attempts.clear()
    try{
      p.tx(()=>{
        if(service(p)?.id===id)p.set(running,null)
        if(job(p)?.service===id)p.set(slot,null)
      })
    }catch{/* A stopped profile cannot resume a job bound to this service. */}
  }
  return {tick,close,known}
}
