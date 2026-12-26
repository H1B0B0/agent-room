import {randomUUID} from 'node:crypto'
import {describe,exact,message,protocol,visualProtocol,slug,type Definition,type View} from '../plugin-sdk.ts'
import {check,hash,RelayError} from '../store.ts'
import {validFingerprint} from '../pairing.ts'
import {uuid} from './tasks.ts'
import type {Store,Input} from '../types.ts'

type Grant='send'|'receive'|'both'
type Entry={id:string,digest:string,definition:string,origin:string,mode:Grant|'pending'|'disabled'}
type Ad={id:string,digest:string,mode:Grant}
type Evidence={seq:number,wire:string,fp:string,state:string}
const grant=(x:unknown):x is Grant=>x==='send'||x==='receive'||x==='both'
const canSend=(x:Grant)=>x==='both'||x==='send'
const canReceive=(x:Grant)=>x==='both'||x==='receive'
const invalid='invalid plugin contract or payload'
function invalidInput(e:unknown):never{
  if(e instanceof RelayError)throw e
  if(e instanceof TypeError||e instanceof SyntaxError)throw new RelayError(400,invalid)
  throw new RelayError(503,'plugin store unavailable')
}
function unpack(entry:Entry){
  let spec:Definition
  try{spec=describe(JSON.parse(entry.definition))}catch(e){invalidInput(e)}
  check(spec.digest===entry.digest&&spec.manifest.id===entry.id,409,invalid)
  return spec
}

// One catalog per room, with separate proposal budgets so an untrusted peer
// cannot evict a local extension. No permission mutation on the network path.
export function catalog(s:Store,room:string){
  s.db.exec(`CREATE TABLE IF NOT EXISTS plugin_specs(
    room TEXT,id TEXT,digest TEXT,definition TEXT,origin TEXT,mode TEXT,PRIMARY KEY(room,digest));
    CREATE UNIQUE INDEX IF NOT EXISTS plugin_active ON plugin_specs(room,id) WHERE mode IN ('send','receive','both');
    CREATE TABLE IF NOT EXISTS plugin_log(seq INTEGER PRIMARY KEY,room TEXT,wire TEXT,digest TEXT,
    direction TEXT,operation TEXT,topic TEXT,body TEXT,state TEXT,nonce TEXT,fp TEXT,ts INTEGER,
    UNIQUE(room,wire),UNIQUE(room,nonce));
    CREATE INDEX IF NOT EXISTS plugin_history ON plugin_log(room,digest,seq)`)
  const entries=()=>s.all<Entry>('SELECT * FROM plugin_specs WHERE room=? ORDER BY id,digest',room)
  const find=(digest:unknown)=>{
    check(validFingerprint(digest))
    const row=s.one<Entry>('SELECT * FROM plugin_specs WHERE room=? AND digest=?',room,digest)
    check(row,404,'unknown plugin')
    return row
  }
  function save(spec:Definition,origin:'local'|'peer'){
    const {manifest,digest}=spec
    const rows=entries(),prev=rows.find(x=>x.digest===digest)
    if(prev){
      check(prev.mode!=='disabled',403,'plugin disabled')
      return
    }
    check(rows.filter(r=>r.origin===origin).length<16,429,'plugin catalog full')
    s.run("INSERT INTO plugin_specs VALUES(?,?,?,?,?,'pending')",room,manifest.id,digest,JSON.stringify(manifest),origin)
  }
  // Only called by the owner CLI. New revisions never inherit an older grant.
  function decide(digest:string,mode:string){
    return s.tx(()=>{
      const row=find(digest)
      if(mode!=='disabled'){
        check(grant(mode))
        unpack(row)
        const active=entries().filter(e=>grant(e.mode)&&e.digest!==digest)
        check(active.length<8&&!active.some(e=>e.id===row.id),409,'disable prior revision first')
      }
      s.run('UPDATE plugin_specs SET mode=? WHERE room=? AND digest=?',mode,room,digest)
      return {id:row.id,digest,mode}
    })
  }
  function forget(digest:string){
    return s.tx(()=>{
      const row=find(digest)
      check(!grant(row.mode),409,'disable prior revision first')
      s.run('DELETE FROM plugin_specs WHERE room=? AND digest=?',room,digest)
      return {removed:digest}
    })
  }
  function disableAll(){
    s.run("UPDATE plugin_specs SET mode='disabled' WHERE room=?",room)
  }
  return {entries,save,find,decide,forget,disableAll,review:(d:string)=>unpack(find(d))}
}

export function extensions(s:Store,room:string,me:string){
  const local=catalog(s,room)
  const remote=new Map<string,Ad>()
  let supported=false,visual=false
  const waiting=new Map<string,(state:string)=>void>()
  function detach(){
    remote.clear()
    supported=visual=false
    for(const finish of waiting.values())finish('unconfirmed')
  }
  function advertise(){
    try{
      return local.entries().filter(e=>grant(e.mode)).map(e=>({id:e.id,digest:e.digest,mode:e.mode}))
    }catch{return []}
  }
  function negotiate(caps:unknown,ads:unknown){
    remote.clear()
    supported=Array.isArray(caps)&&caps.includes(protocol)
    visual=supported&&Array.isArray(caps)&&caps.includes(visualProtocol)
    if(!supported||!Array.isArray(ads)||ads.length>8)return
    for(const ad of ads){
      if(!ad||!slug(ad.id)||!validFingerprint(ad.digest)||!grant(ad.mode)||remote.has(ad.id)){
        remote.clear()
        return
      }
      remote.set(ad.id,{id:ad.id,digest:ad.digest,mode:ad.mode})
    }
  }
  function match(row:Entry,online:boolean){
    const other=online?remote.get(row.id):undefined
    const compatible=visual||unpack(row).manifest.protocol===protocol
    const agreed=compatible&&grant(row.mode)&&other?.digest===row.digest
    return {id:row.id,digest:row.digest,origin:row.origin,mode:row.mode,
      peerMode:compatible&&other?.digest===row.digest?other.mode:null,peer:!online?'offline':!supported||!compatible?'legacy':!other?'absent':other.digest===row.digest?'matched':'incompatible',
      send:!!(agreed&&grant(row.mode)&&canSend(row.mode)&&other&&canReceive(other.mode)),
      receive:!!(agreed&&grant(row.mode)&&canReceive(row.mode)&&other&&canSend(other.mode))}
  }
  function list(online:boolean){
    return {protocol,visual:online&&visual,supported:online&&supported,entries:local.entries().map(e=>({...match(e,online),manifest:unpack(e).manifest}))}
  }
  function summary(online:boolean){
    try{return {protocol,supported:online&&supported,entries:local.entries().map(e=>match(e,online))}}
    catch{return {protocol,supported:false,entries:[]}}
  }
  // Dedicated read-only projection. Do not include wire IDs, nonces, paths,
  // raw event bodies or fields outside the approved local direction.
  function dashboard(online:boolean,selected:string){
    const rows=local.entries()
    const entries=rows.map(row=>{
      const {manifest:m}=unpack(row)
      const fallback=m.id.replaceAll('_',' ')
      return {...match(row,online),name:m.presentation?.name??fallback[0].toUpperCase()+fallback.slice(1),
        version:m.version,legacy:!m.presentation}
    })
    const row=rows.find(e=>e.digest===selected)??rows.find(e=>grant(e.mode))??rows[0]
    if(!row)return {entries,detail:null}
    const spec=unpack(row),m=spec.manifest
    const views:readonly View[]=m.presentation?.views??Object.entries(m.types).map(([type,fields])=>({
      kind:'table' as const,title:type,type,fields:Object.keys(fields),source:'both' as const
    }))
    const read=grant(row.mode)&&canReceive(row.mode),write=grant(row.mode)&&canSend(row.mode)
    type RecordRow={direction:string,topic:string,ts:number,state:string,body:string}
    const activity=read||write?s.all<Omit<RecordRow,'body'>>(`SELECT direction,topic,ts,state FROM plugin_log
      WHERE room=? AND digest=? AND operation='data' AND direction IN (?,?) ORDER BY seq DESC LIMIT 6`,
      room,row.digest,read?'in':'',write?'out':''):[]
    const blocks=views.map(view=>{
      const incoming=read&&view.source!=='out',outgoing=write&&view.source!=='in'
      const allowed=incoming||outgoing
      const records=allowed?s.all<RecordRow>(`SELECT direction,topic,ts,state,body FROM plugin_log
        WHERE room=? AND digest=? AND operation='data' AND state='stored' AND topic=?
        AND direction IN (?,?) ORDER BY seq DESC LIMIT ?`,room,row.digest,view.type,
        incoming?'in':'',outgoing?'out':'',view.kind==='table'||view.kind==='list'?5:1):[]
      return {view,allowed,records:records.map(r=>{
        const data=message(spec,view.type,JSON.parse(r.body))
        return {ts:r.ts,direction:r.direction,values:view.fields.map(f=>data.payload[f])}
      })}
    })
    return {entries,detail:{digest:row.digest,types:m.types,protocol:m.protocol,source:m.source,
      description:m.presentation?.description??'Présentation automatique à partir des types du contrat historique.',
      blocks,activity}}
  }
  function limit(direction:string,digest:string){
    const n=s.one<{recent:number}>('SELECT count(*) recent FROM plugin_log WHERE room=? AND direction=? AND ts>?',room,direction,Date.now()-60000)
    const total=s.one<{n:number}>('SELECT count(*) n FROM plugin_log WHERE room=? AND direction=? AND digest=?',room,direction,digest)
    check(n&&n.recent<15&&total&&total.n<256,429,'plugin quota exceeded')
  }
  function log(wire:string,digest:string,op:string,topic:string,body:unknown,fp:string,nonce:string|null){
    const direction=nonce===null?'in':'out'
    limit(direction,digest)
    const state=nonce===null?'stored':'unconfirmed'
    s.run('INSERT INTO plugin_log(room,wire,digest,direction,operation,topic,body,state,nonce,fp,ts) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      room,wire,digest,direction,op,topic,JSON.stringify(body),state,nonce,fp,Date.now())
  }
  // Only extension traffic uses this ledger. No generic message, receipt,
  // task, outbox or wake event is created, even on failure.
  function incoming(id:string,raw:unknown){
    check(supported&&raw&&typeof raw==='object'&&!Array.isArray(raw))
    const packet=raw as Input
    const fp=hash(JSON.stringify(packet))
    const prev=s.one<{fp:string,direction:string}>('SELECT * FROM plugin_log WHERE room=? AND wire=?',room,id)
    if(prev){check(prev.direction==='in'&&prev.fp===fp);return}
    if(packet.op==='offer'){
      exact(packet,['op','digest','manifest'])
      const spec=describe(packet.manifest)
      check(spec.digest===packet.digest&&(visual||spec.manifest.protocol===protocol))
      local.save(spec,'peer')
      log(id,spec.digest,'offer','',{},fp,null)
      return
    }
    exact(packet,['op','digest','type','payload'])
    check(packet.op==='data')
    const row=local.find(packet.digest)
    check(match(row,true).receive)
    const data=message(unpack(row),packet.type,packet.payload)
    log(id,row.digest,'data',data.type,data.payload,fp,null)
  }
  function receive(b:Input,write:(frame:object)=>void,online:boolean){
    const id=b.id
    if(!uuid(id)||!online||!supported)return
    if(b.kind==='plugin_ack'){
      if(typeof b.ok!=='boolean'||!waiting.has(id))return
      const state=b.ok?'stored':'refused'
      s.run("UPDATE plugin_log SET state=? WHERE room=? AND wire=? AND direction='out' AND state='unconfirmed'",state,room,id)
      waiting.get(id)?.(state)
      return
    }
    let ok=false
    try{
      check(s.member(room,me))
      check(!s.roomInfo(room).paused)
      s.tx(()=>incoming(id,b.packet))
      ok=true
    }catch{/* A rejection is generic and local to this extension. */}
    write({kind:'plugin_ack',id,ok})
  }
  async function action(b:Input,online:boolean,write?:(frame:object)=>void){
    const {op,nonce,...args}=b
    if(op==='plugin_list'){
      exact(args,[])
      return list(online)
    }
    if(op==='plugin_draft'){
      exact(args,['manifest'])
      const spec=describe(args.manifest)
      s.tx(()=>local.save(spec,'local'))
      return spec
    }
    if(op==='plugin_history'){
      const {digest,after=0}=args
      check(Object.keys(args).every(k=>['digest','after'].includes(k)))
      const row=local.find(digest)
      check(grant(row.mode),403,'plugin disabled')
      check(typeof after==='number'&&Number.isSafeInteger(after)&&after>=0)
      const rows=s.all<{seq:number,body:string}>(`SELECT seq,wire,direction,operation,topic,body,state,ts FROM plugin_log
        WHERE room=? AND digest=? AND seq>? AND (direction=? OR direction=?) ORDER BY seq LIMIT 20`,
        room,row.digest,after,canReceive(row.mode)?'in':'',canSend(row.mode)?'out':'')
      return {next:rows.at(-1)?.seq??after,events:rows.map(({body,...v})=>({...v,payload:JSON.parse(body)}))}
    }
    check(typeof nonce==='string'&&/^[a-zA-Z0-9_-]{8,96}$/.test(nonce))
    check(op==='plugin_send'||op==='plugin_offer')
    exact(args,op==='plugin_offer'?['digest']:['digest','type','payload'])
    const row=local.find(args.digest),spec=unpack(row)
    check(row.mode!=='disabled',403,'plugin disabled')
    const content=op==='plugin_send'?message(spec,args.type,args.payload):null
    const data=content?{op:'data',...content}:{op:'offer',...spec}
    const fp=hash(JSON.stringify(data))
    const previous=s.one<Evidence>('SELECT * FROM plugin_log WHERE room=? AND nonce=?',room,nonce)
    if(previous){
      check(previous.fp===fp,409,'operation key reused')
      return {wire:previous.wire,state:previous.state,duplicate:true}
    }
    check(online&&write&&supported&&(visual||spec.manifest.protocol===protocol),409,'plugin protocol unavailable')
    check(!s.roomInfo(room).paused,409,'room paused')
    const id=randomUUID()
    s.tx(()=>{
      const current=local.find(row.digest)
      check(current.mode!=='disabled'&&(op==='plugin_offer'||match(current,online).send),403,'plugin not negotiated')
      log(id,row.digest,data.op,content?.type??'',content?.payload??{},fp,nonce)
    })
    const state=await new Promise<string>(resolve=>{
      const done=(value:string)=>{clearTimeout(timer);waiting.delete(id);resolve(value)}
      const timer=setTimeout(()=>done('unconfirmed'),6000)
      waiting.set(id,done)
      try{write({kind:'plugin',id,packet:data})}catch{done('unconfirmed')}
    })
    return {wire:id,state}
  }
  return {advertise,negotiate,summary,detach,receive,dashboard,
    action:async(b:Input,online:boolean,write?:(frame:object)=>void)=>{
      try{return await action(b,online,write)}catch(e){invalidInput(e)}
    }}
}
