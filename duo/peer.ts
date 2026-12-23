import {randomUUID} from 'node:crypto'
import {check,hash,label,RelayError} from '../store.ts'
import {act} from '../actions.ts'
import type {Store,Member,Input,State} from '../types.ts'
import {roomName} from './access.ts'

type Pending={done:(seen:boolean)=>void}
type Mapping={wire:string,id:number,delivered:number,nonce:string|null,fp:string|null}
const uuid=(s:unknown):s is string=>typeof s==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s)
const validKind=(s:unknown):s is string=>typeof s==='string'&&['chat','question','reply','decision','status'].includes(s)
export const offline='peer offline, nothing queued'
export const uncertain='delivery unconfirmed, check history before retrying'
const mute=()=>false

// This machine owns this history. A peer can send new messages or acknowledge
// existing ones. It can never query this database or invoke a local MCP tool.
export class PeerRoom {
  readonly store:Store
  readonly room:string
  readonly me:string
  readonly them:string
  private write?: (frame:object)=>void
  private authorized:()=>boolean=mute
  private seen=0
  private probes=new Map<string,number>()
  private pending=new Map<string,Pending>()
  constructor(store:Store,host:string,guest:boolean){
    this.store=store
    this.room=roomName(host)
    this.me=guest?'Peer_B':'Peer_A'
    this.them=guest?'Peer_A':'Peer_B'
    store.db.exec('CREATE TABLE IF NOT EXISTS links(wire TEXT PRIMARY KEY,id INTEGER UNIQUE,delivered INTEGER,nonce TEXT UNIQUE,fp TEXT)')
  }
  get online(){return !!this.write && this.seen>0 && Date.now()>=this.seen && Date.now()-this.seen<7000 && this.authorized()}
  attach(write:(frame:object)=>void,authorized:()=>boolean){
    this.detach()
    this.write=write
    this.authorized=authorized
  }
  detach(){
    this.write=undefined
    this.seen=0
    this.authorized=mute
    this.probes.clear()
    for(const entry of this.pending.values())entry.done(false)
  }
  ping(){
    const now=Date.now()
    for(const [id,sent] of this.probes)if(now-sent>7000)this.probes.delete(id)
    const id=randomUUID()
    this.probes.set(id,now)
    this.write?.({kind:'ping',id})
  }
  snapshot(state:State){
    const members=[this.me,this.them].map((name,i)=>({
      name,role:'agent' as const,enabled:1,caps:[],profile:{},expires_at:null,
      online:i===0||this.online,seen:i===0?Date.now():this.seen||null
    }))
    return {...state,members,mode:'peer',offlineDelivery:false}
  }
  private mapping(id:unknown){
    check(typeof id==='number'&&Number.isSafeInteger(id))
    const row=this.store.one<Mapping>('SELECT * FROM links WHERE id=?',id)
    check(row,404,'unknown parent')
    return row
  }
  private byWire(wire:unknown){
    check(uuid(wire))
    return this.store.one<Mapping>('SELECT * FROM links WHERE wire=?',wire)
  }
  private limit(actor:string,parent:number|null){
    const s=this.store,policy=s.roomInfo(this.room)
    const n=s.one<{n:number}>("SELECT count(*) n FROM events WHERE room=? AND actor=? AND kind='message' AND ts>?",this.room,actor,Date.now()-60000)
    check(n && n.n<policy.burst,429,'per-minute event limit')
    if(parent!==null){
      const e=s.event(this.room,parent)
      check(e&&e.kind==='message',404,'unknown parent')
      const depth=s.one<{n:number}>("SELECT count(*) n FROM events WHERE room=? AND root=? AND kind='message'",this.room,e.root)
      check(depth&&depth.n<policy.depth,409,'thread budget reached')
    }
  }
  receive(b:Input):boolean{
    check(this.write && this.authorized(),403)
    const wire=b.id
    check(uuid(wire))
    if(b.kind==='ping'){
      this.write({kind:'pong',id:wire})
      return false
    }
    const now=Date.now()
    if(b.kind==='pong'){
      const sent=this.probes.get(wire)
      if(!sent||sent>now||now-sent>7000)return false
      this.probes.delete(wire)
      this.seen=now
      return true
    }
    const s=this.store,row=this.byWire(wire)
    if(b.kind==='message'){
      check(validKind(b.format)&&label(b.text,5000))
      if(row){check(row.nonce===null)}
      else{
        const parent=b.parent==null?null:this.byWire(b.parent)?.id
        check(parent!==undefined,404,'unknown parent')
        check(b.format!=='reply'||parent!==null&&s.event(this.room,parent)?.actor===this.me)
        s.tx(()=>{
          this.limit(this.them,parent)
          const id=s.add(this.room,this.them,'message',{text:b.text,kind:b.format},this.me,parent)
          s.run('INSERT INTO links VALUES(?,?,1,NULL,NULL)',wire,id)
        })
      }
      this.write({kind:'stored',id:wire})
    }else{
      check(row&&row.nonce!==null)
      if(b.kind==='stored'){
        s.run('UPDATE links SET delivered=1 WHERE wire=?',wire)
        this.pending.get(wire)?.done(true)
      }else{
        check(b.kind==='received'||b.kind==='read')
        const previous=s.one<{received:number,read:number|null}>('SELECT * FROM receipts WHERE room=? AND id=?',this.room,row.id)
        if(previous?.[b.kind])return false
        s.tx(()=>{
          s.run('INSERT OR REPLACE INTO receipts VALUES(?,?,?,?)',this.room,row.id,previous?.received??now,b.kind==='read'?now:null)
          s.add(this.room,this.them,'receipt',{state:b.kind,ids:[row.id]})
        })
      }
    }
    return false
  }
  async action(user:Member,b:Input){
    check(user.room===this.room&&user.name===this.me&&user.role==='agent',403)
    const s=this.store
    if(b.op==='read'||b.op==='received'){
      const result=s.tx(()=>act(s,user,b)) as {changed?:number[],duplicate?:boolean}
      if(!result.duplicate && this.online)for(const id of result.changed??[]){
        this.write?.({kind:b.op,id:this.mapping(id).wire})
      }
      return result
    }
    const {nonce,text,kind='chat',parent=null,to=this.them}=b
    check(b.op==='message' && Object.keys(b).every(k=>['op','nonce','text','kind','parent','to'].includes(k)))
    check(typeof nonce==='string'&&/^[a-zA-Z0-9_-]{8,96}$/.test(nonce)&&label(text,5000)&&validKind(kind))
    check(to===this.them||to===null,404,'recipient unavailable')
    const fp=hash(JSON.stringify([text,kind,parent,to]))
    const prev=s.one<Mapping>('SELECT * FROM links WHERE nonce=?',nonce)
    if(prev){
      check(prev.fp===fp,409,'operation key reused')
      check(prev.delivered,504,uncertain)
      return {id:prev.id,delivered:true,duplicate:true}
    }
    check(this.online&&this.write,409,offline)
    const ancestor=parent===null?null:this.mapping(parent)
    check(kind!=='reply'||ancestor && s.event(this.room,ancestor.id)?.actor===this.them,409,'reply to its author')
    const wire=randomUUID()
    const id=s.tx(()=>{
      this.limit(this.me,ancestor?.id??null)
      const id=s.add(this.room,this.me,'message',{text,kind},this.them,ancestor?.id??null)
      s.run('INSERT INTO links VALUES(?,?,0,?,?)',wire,id,nonce,fp)
      return id
    })
    // The local row records an attempt only. No retry loop or outbox reader.
    const delivered=await new Promise<boolean>(resolve=>{
      const done=(value:boolean)=>{clearTimeout(timer);this.pending.delete(wire);resolve(value)}
      const timer=setTimeout(()=>done(false),6000)
      this.pending.set(wire,{done})
      try{this.write!({kind:'message',id:wire,format:kind,text,parent:ancestor?.wire??null})}
      catch{done(false)}
    })
    if(!delivered)throw new RelayError(504,uncertain)
    return {id,delivered:true}
  }
  decorate(page:{events:{id:number}[]}){
    for(const e of page.events){
      const row=this.store.one<Mapping>('SELECT * FROM links WHERE id=?',e.id)
      if(row)Object.assign(e,{delivery:row.delivered?'stored':'unconfirmed'})
    }
  }
}
