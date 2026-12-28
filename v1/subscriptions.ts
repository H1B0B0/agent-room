// MCP Events, webhook-only. The HTTP adapter authenticates the principal and
// checks the live membership lease. The private profile owns the durable state.
// This is a coalesced hint, never an implicit receipt, model prompt or history API.
import {createHash,randomUUID} from 'node:crypto'
import {Profile,nonce} from './profile.ts'
import {validCallback,validSecret,sign,matchesChallenge,type Post} from './webhook.ts'

type Params = Record<string,unknown>
type Options = {
  dir:string, principal:string, room:string, me:string, generation?:string, allowedURL:string,
  approved:()=>Promise<boolean>, post:Post, manual?:boolean, now?:()=>number
}
type Pending = {
  eventId:string, timestamp:string, notice:string, after:number,
  attempts:number, due:number
}
type Subscription = {
  secret:string, verified:number, expires:number, cursor:number, next:number,
  old?:{secret:string,until:number}, pending?:Pending
}
const name='inbox.pending'
const prefix='mcp.events:'
const epoch='mcp.events.epoch'
const second=1000, hour=3600*second
const attempts=4, timeout=10*second, cooldown=5*second
const hash=(s:string)=>createHash('sha256').update(s).digest('base64url')
const denied=()=>Object.assign(Error('Access denied'),{code:-32001})
const endpoint=(reason:string)=>Object.assign(Error('CallbackEndpointError'),{code:-32015,data:{reason}})
function requireParam(value:unknown):asserts value {
  if (!value) throw Object.assign(Error('Invalid params'),{code:-32602})
}
function shape(value:unknown,allowed:string[]):value is Params {
  return !!value && typeof value==='object' && !Array.isArray(value) &&
    [Object.prototype,null].includes(Object.getPrototypeOf(value)) &&
    Object.keys(value).every(k=>allowed.includes(k))
}

// Revocation from the owner CLI invalidates even a challenge which has not
// committed its subscription yet. Erasure is logical, including the old key.
// SQLite WAL/backups and already transmitted bytes cannot be recalled.
export function purgeInTransaction(p:Profile) {
  p.db.prepare('DELETE FROM config WHERE k GLOB ?').run(prefix+'*')
  p.set(epoch,nonce())
}
export function purge(dir:string) {
  const p=new Profile(dir)
  try {
    p.tx(()=>purgeInTransaction(p))
  } finally { p.close() }
}

export function eventCatalog(params:Params={}) {
  requireParam(shape(params,['_meta','cursor']) && params.cursor==null)
  return {events:[{
    name,description:'A new direct question, request, plan or meeting invitation reached this inbox. No message content.',
    delivery:['webhook'],
    inputSchema:{type:'object',properties:{},additionalProperties:false},
    payloadSchema:{type:'object',properties:{notice_id:{type:'string'}},required:['notice_id'],additionalProperties:false}
  }]}
}

export function subscriptions(options:Options) {
  const {dir,principal,room,me,generation='',allowedURL,approved,post,now=Date.now}=options
  requireParam(principal && room && me && validCallback(allowedURL))
  // There is one empty filter object. The tuple is canonical by construction.
  const id='sub_'+hash(JSON.stringify([principal,room,me,allowedURL,name,{}]))
  const key=prefix+id+':'+hash(generation)
  const versionKey=key+':version'
  const p=new Profile(dir)
  const initialEpoch=p.get(epoch,'')
  let closed=false, busy=false
  const requests=new Set<AbortController>()
  const version=()=>p.get(versionKey,'')
  const read=()=>p.get<Subscription|null>(key,null)
  const drop=()=>p.db.prepare('DELETE FROM config WHERE k=?').run(key)
  const highWater=()=>Number(p.db.prepare('SELECT coalesce(max(seq),0) AS n FROM events').get()!.n)

  function valid() {
    if (closed || p.get(epoch,'')!==initialEpoch || p.me.id!==me) return false
    const {members}=p.list
    return members[0]?.id===room && members.some(m=>m.id===me && m.role!=='observer')
  }
  async function permit() {
    if (!valid()) throw denied()
    let ok=false
    try { ok=await approved() } catch { /* unavailable authority */ }
    if (!ok || !valid()) throw denied()
  }

  function list(params:Params={}) {
    if (!valid()) throw denied()
    return eventCatalog(params)
  }
  function validate(params:Params,create:boolean) {
    requireParam(shape(params,create?['name','arguments','delivery','ttlMs','cursor','_meta']:['name','arguments','delivery','_meta']))
    const d=params.delivery
    requireParam(params.name===name && shape(params.arguments===undefined?{}:params.arguments,[]) &&
      shape(d,create?['mode','url','secret']:['mode','url']) && d.mode==='webhook' && d.url===allowedURL)
    return d.secret
  }

  // The guard is checked immediately before dispatch, while the transport may
  // still be resolving its destination, and before any response is committed.
  async function guarded(headers:Record<string,string>,body:string,current:()=>boolean) {
    const abort=new AbortController()
    requests.add(abort)
    const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(timeout)])
    const start=now()
    let checking=false
    const timer=setInterval(async()=>{
      if (checking) return
      checking=true
      try {
        if (!current() || !await approved() || !current()) abort.abort()
      } catch { abort.abort() }
      finally { checking=false }
    },150)
    try {
      await permit()
      if (!current() || signal.aborted) throw denied()
      const result=await Promise.race([
        post(allowedURL,headers,body,signal,current),
        new Promise<never>((_,reject)=>signal.addEventListener('abort',()=>reject(abort.signal.aborted?denied():endpoint('timeout')),{once:true}))
      ])
      if (signal.aborted || !current()) throw denied()
      if (now()<start || now()-start>=timeout) throw endpoint('timeout')
      await permit()
      if (signal.aborted || !current()) throw denied()
      if (now()<start || now()-start>=timeout) throw endpoint('timeout')
      return result
    } catch (err) {
      if (abort.signal.aborted || !valid() || !current() || (err as {code?:number})?.code===-32001) throw denied()
      const timed=signal.aborted || (err instanceof Error && err.message==='timeout') ||
        (err as {data?:{reason?:string}})?.data?.reason==='timeout'
      throw endpoint(timed?'timeout':'challenge_failed')
    } finally {
      clearInterval(timer)
      requests.delete(abort)
    }
  }

  let serial=Promise.resolve()
  async function subscribe(params:Params) {
    const secret=validate(params,true)
    const ttl=params.ttlMs??hour
    requireParam(validSecret(secret) && params.cursor==null && typeof ttl==='number' &&
      Number.isSafeInteger(ttl) && ttl>0)
    if (!valid()) throw denied()
    const stamp=version()
    const current=()=>valid() && stamp===version()
    const create=async()=>{
      await permit()
      if (!current()) throw denied()
      const prior=read()
      let verified=prior?.verified??0
      if (!prior || prior.expires<=now() || prior.secret!==secret || verified>now() || now()-verified>=5*60*second) {
        const challenge=nonce()
        const body=JSON.stringify({type:'verification',challenge})
        const result=await guarded(sign(secret,id,'verify_'+randomUUID(),body,now()),body,current)
        if (!matchesChallenge(result,challenge)) throw endpoint('challenge_failed')
        verified=now()
      }
      if (!current()) throw denied()
      return p.tx(()=>{
        if (!current()) throw denied()
        const time=now(), expires=time+Math.min(24*hour,ttl)
        const saved=read()
        // At the first grant (or after expiry), start after all existing rows.
        // Refreshes retain the latest cursor AND any unacknowledged batch.
        const next:Subscription=saved && saved.expires>time ? saved :
          {secret,verified,expires,cursor:highWater(),next:0}
        if (next.secret!==secret) next.old={secret:next.secret,until:time+60*second}
        if (next.old && next.old.until<=time) delete next.old
        p.set(key,{...next,secret,verified,expires})
        return {id,refreshBefore:new Date(expires).toISOString(),cursor:null,truncated:false}
      })
    }
    const work=serial.then(create)
    serial=work.then(()=>{},()=>{})
    return work
  }

  async function unsubscribe(params:Params) {
    validate(params,false)
    await permit()
    p.tx(()=>{
      if (!valid()) throw denied()
      drop()
      p.set(versionKey,nonce())
    })
    for (const controller of requests) controller.abort()
    return {}
  }

  function members() {
    return new Set(p.list.members.filter(m=>m.id!==me && m.role!=='observer').map(m=>m.id))
  }
  // Retry only while the original batch still includes an unread root.
  // A later message has its own cursor window and cannot revive an old notice.
  function unread(after:number,end:number) {
    const allowed=members()
    // Query metadata only. The inbound receipt and exact singleton target
    // distinguish an incoming message from an outgoing copy or a broadcast.
    const rows=p.db.prepare(`SELECT DISTINCT sender FROM events
      WHERE seq>? AND seq<=? AND sender<>? AND sender=json_extract(body,'$.from')
      AND json_extract(body,'$.scope')='direct' AND json_array_length(body,'$.to')=1
      AND json_extract(body,'$.to[0]')=? AND json_type(body,'$.parent') IS NULL
      AND json_extract(body,'$.kind') IN ('question','request','meeting','plan')
      AND json_extract(receipts,?) IN ('stored','received')`).all(after,end,me,me,'$.'+me)
    return rows.some(row=>allowed.has(String(row.sender)))
  }
  function claim() {
    if (!valid()) return
    const s=read()
    if (!s) return
    const time=now()
    if (s.expires<=time || s.verified>time) { drop(); return }
    if (s.old && s.old.until<=time) { delete s.old; p.set(key,s) }
    if (s.pending) {
      if (s.pending.due>time) return
      if (s.pending.attempts>=attempts || !unread(s.pending.after,s.cursor)) {
        delete s.pending
        p.set(key,s)
      }
    }
    if (!s.pending) {
      if (time<s.next) return
      const end=highWater()
      if (end<=s.cursor) return
      const after=s.cursor
      s.cursor=end
      if (!unread(after,end)) { p.set(key,s); return }
      // Timestamp the local coalesced notice, never a peer-controlled clock.
      s.pending={eventId:'evt_'+randomUUID(),timestamp:new Date(time).toISOString(),
        notice:randomUUID(),after,attempts:0,due:time}
    }
    const pending=s.pending
    pending.attempts++
    // Durable reservation before I/O. A crash can leave a delivery uncertain.
    // An eventual retry reuses the complete event, with fresh signature time.
    pending.due=time+timeout+5*second
    s.next=time+cooldown
    p.set(key,s)
    return {pending,secret:s.secret,old:s.old}
  }

  async function tick() {
    if (closed || busy) return
    busy=true
    try {
      if (!valid()) return
      const snapshot=read()
      if (!snapshot) return
      if (snapshot.expires<=now() || snapshot.verified>now()) {
        p.tx(()=>{const row=read();if (row && (row.expires<=now() || row.verified>now())) drop()})
        return
      }
      if (snapshot.pending && snapshot.pending.due>now() && !snapshot.old) return
      if (!snapshot.pending && !snapshot.old && (snapshot.next>now() || snapshot.cursor>=highWater())) return
      try { await permit() } catch { return }
      if (closed) return
      const job=p.tx(claim)
      if (!job) return
      const {pending,secret,old}=job
      const {timestamp,eventId,attempts:attempt}=pending
      const current=()=>{
        if (!valid()) return false
        const s=read()
        if (!s || s.expires<=now() || s.verified>now() || s.secret!==secret || s.pending?.eventId!==eventId ||
          s.pending.attempts!==attempt) return false
        return unread(pending.after,s.cursor)
      }
      const body=JSON.stringify({eventId,name,timestamp,data:{notice_id:pending.notice},cursor:null})
      const at=now()
      const headers=sign(secret,id,eventId,body,at)
      if (old && old.until>at) headers['webhook-signature']+=' '+sign(old.secret,id,eventId,body,at)['webhook-signature']
      let status=0
      try { status=(await guarded(headers,body,current)).status }
      catch { /* uncertain delivery */ }
      if (closed || !current()) return
      p.tx(()=>{
        if (!current()) return
        const s=read()!
        if (status===410) { drop(); return }
        const transient=status===0 || status===408 || status===425 || status===429 || status>=500
        if (!transient || attempt>=attempts) delete s.pending
        else s.pending!.due=now()+2**attempt*second
        p.set(key,s)
      })
    } finally { busy=false }
  }
  // A transient SQLite failure leaves the durable reservation for the next scan.
  // Never include errors, callback destinations or signing material in logs.
  const timer=options.manual?undefined:setInterval(()=>void tick().catch(()=>{}),1000)
  timer?.unref()
  function close() {
    if (closed) return
    closed=true
    clearInterval(timer)
    for (const controller of requests) controller.abort()
    p.close()
  }
  return {list,subscribe,unsubscribe,tick,close}
}
