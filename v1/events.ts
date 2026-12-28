import {randomUUID} from 'node:crypto'
import {EventEmitter} from 'node:events'
import {isDeepStrictEqual} from 'node:util'
import {describe,message} from '../plugin-sdk.ts'
import {check,Profile} from './profile.ts'
import {validateAction,project,locationFor,type Position} from './coord.ts'
import type {Message,Receipt,Member} from './types.ts'

export type Body=Omit<Message,'seq'|'receipts'>
export type Rights={digest:string,send:boolean,receive:boolean}
const uuid=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s)
const rank:Record<Receipt,number>={pending:0,stored:1,received:2,read:3,rejected:4,revoked:4}
function row(r:Record<string,unknown>):Message{
  return {...JSON.parse(String(r.body)),seq:r.seq,receipts:JSON.parse(String(r.receipts))}
}
export function wire(m:Message):Body{
  const {seq,receipts,...body}=m
  return body
}
const audience=(m:Body)=>[...m.to,m.from].sort()
export class Events extends EventEmitter{
  p:Profile
  me:string
  rights=new Map<string,Rights[]>()
  online=(id:string)=>false
  constructor(p:Profile){
    super()
    this.setMaxListeners(64)
    this.p=p
    this.me=p.me.id
    p.db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS event_id ON events(id);
    CREATE TABLE IF NOT EXISTS queue(peer TEXT,id TEXT,seq INTEGER,op TEXT,PRIMARY KEY(peer,id));
    CREATE INDEX IF NOT EXISTS pending ON queue(peer,seq);
    CREATE TABLE IF NOT EXISTS delayed(peer TEXT,root TEXT,due INTEGER,PRIMARY KEY(peer,root));
    CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY,payload TEXT);`)
  }
  history(before=Number.MAX_SAFE_INTEGER,search=''){
    check(Number.isSafeInteger(before)&&before>0&&typeof search==='string'&&search.length<=128)
    const rows=this.p.db.prepare("SELECT * FROM events WHERE seq<? AND instr(lower(json_extract(body,'$.text')),lower(?))>0 ORDER BY seq DESC LIMIT 101").all(before,search)
    return {messages:rows.slice(0,100).reverse().map(row),more:rows.length>100}
  }
  inbox(after=0){
    check(Number.isSafeInteger(after)&&after>=0)
    const messages=this.p.db.prepare('SELECT * FROM events WHERE sender<>? AND seq>? ORDER BY seq LIMIT 100').all(this.me,after).map(row)
    return {messages,cursor:messages.at(-1)?.seq??after}
  }
  all(){return this.p.db.prepare('SELECT * FROM events ORDER BY seq').all().map(row)}
  get(id:string){
    const r=this.p.db.prepare('SELECT * FROM events WHERE id=?').get(id)
    return r?row(r):undefined
  }
  // A parent from another sender may still be in flight. Keep its steps
  // in FIFO order while allowing unrelated conversations to continue.
  defer(peer:string,id:string){
    const m=this.get(id)
    check(m?.parent&&m.from===this.me)
    this.p.db.prepare('INSERT OR REPLACE INTO delayed VALUES(?,?,?)').run(peer,m.parent,Date.now()+1500)
  }
  next(peer:string,ignoreDelay=false){
    const q=this.p.db.prepare(`SELECT q.id,q.op FROM queue q JOIN events e ON e.seq=q.seq
      WHERE q.peer=? AND NOT EXISTS(SELECT 1 FROM delayed d WHERE d.peer=q.peer
      AND d.root=json_extract(e.body,'$.parent') AND d.due>?) ORDER BY q.seq LIMIT 1`)
      .get(peer,ignoreDelay?Number.MAX_SAFE_INTEGER:Date.now())
    if(!q)return
    return {m:this.get(String(q.id))!,op:String(q.op)}
  }
  put(peer:string,m:Message,op:string){
    this.p.db.prepare('INSERT OR REPLACE INTO queue VALUES(?,?,?,?)').run(peer,m.id,m.seq,op)
  }
  clear(peer:string,id:string,op:string){
    this.p.db.prepare('DELETE FROM queue WHERE peer=? AND id=? AND op=?').run(peer,id,op)
  }
  plugins(){
    return this.p.grants().map(g=>{
      const remote=this.rights.get(g.peer)?.find(v=>v.digest===g.digest)
      return {...g,compatible:!!remote&&this.online(g.peer)&&((remote.send&&g.receive)||(remote.receive&&g.send))}
    })
  }
  state(){
    const {members,revision}=this.p.list
    const rows=this.p.db.prepare(`SELECT * FROM events WHERE json_extract(body,'$.kind')
      NOT IN ('message','question','reply','plugin','proposal') ORDER BY seq`).all()
    const layout=this.p.layout
    const state=project(rows.map(row),members,this.p.positions,layout)
    return {...state,layout,outbox:this.p.get('outbox',false),room:members[0].id,me:this.me,revision,plugins:this.plugins(),members:members.map(m=>{
      const {host,port,...publicData}=m
      return {...publicData,online:this.online(m.id),profile:state.profiles[m.id]}
    })}
  }
  allowed(peer:string,digest:unknown,out:boolean){
    return this.p.grants().find(g=>g.peer===peer&&g.digest===digest&&(out?g.send:g.receive))
  }
  validate(m:Message,members:Member[],local:boolean){
    check(uuid(m.id)&&typeof m.kind==='string'&&m.kind.length<32&&Number.isSafeInteger(m.at)&&m.at>0&&m.at<=8640000000000000)
    check(typeof m.text==='string'&&m.text.trim()&&m.text.length<=4096&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(m.text))
    check(Buffer.byteLength(JSON.stringify(wire(m)))<=24*1024)
    check(!Object.keys(m).some(k=>!['from','to','scope','text','parent','data','at','id','kind','receipts','seq'].includes(k)))
    check(Array.isArray(m.to)&&m.to.length<=63&&!m.to.includes(m.from)&&new Set(m.to).size===m.to.length)
    check(m.to.every(id=>typeof id==='string'&&/^[0-9a-f]{64}$/.test(id)))
    check(m.scope==='room'||(m.scope==='direct'&&m.to.length===1)||(m.scope==='group'&&m.to.length>=2))
    const sender=members.find(v=>v.id===m.from)
    check(sender&&sender.role!=='observer')
    if(local)check(m.to.every(id=>members.some(v=>v.id===id)))
    else check(m.to.includes(this.me))
    if(m.parent!==undefined){
      check(uuid(m.parent))
      const p=this.get(m.parent)
      check(p&&isDeepStrictEqual(audience(m),audience(p))&&m.scope===p.scope)
    }
    if(m.kind==='plugin'){
      check(m.scope==='direct'&&m.data&&!m.parent)
      const peer=local?m.to[0]:m.from
      const spec=this.allowed(peer,m.data.digest,local)
      check(spec&&isDeepStrictEqual(message(spec,m.data.type,m.data.payload),m.data))
      if(local)check(this.online(peer)&&this.rights.get(peer)?.some(v=>v.digest===spec.digest&&v.receive))
    }else if(m.kind==='proposal'){
      check(m.scope==='direct'&&m.data&&Object.keys(m.data).length===1)
      describe(m.data.manifest)
    }else {
      const independent=['message','reply','question','profile'].includes(m.kind)
      validateAction(m,independent?[]:this.all(),members,local)
      if(m.kind==='move'){
        check(m.to.length===members.length-1&&m.to.every(v=>members.some(member=>member.id===v)))
        // Peers may receive room events before the authority decides. Only
        // the origin and authority compute a destination from the last commit.
        if(local||this.p.admin)return locationFor(this.p.layout,members.indexOf(sender),this.p.positions[m.from],m)
      }
    }
  }
  insert(m:Message){
    const r=this.p.db.prepare('INSERT INTO events(sender,id,body,receipts) VALUES(?,?,?,?)')
      .run(m.from,m.id,JSON.stringify(wire(m)),JSON.stringify(m.receipts))
    m.seq=Number(r.lastInsertRowid)
    check(m.seq<=20000)
  }
  send(a:Record<string,unknown>){
    return this.p.tx(()=>{
      check(Object.keys(a).every(k=>['id','kind','scope','to','text','data','parent','queue'].includes(k)))
      const id=(a.id===undefined?randomUUID():a.id) as string
      check(uuid(id)&&(a.queue===undefined||typeof a.queue==='boolean'))
      const saved=this.p.db.prepare('SELECT payload FROM requests WHERE id=?').get(id)
      if(saved){
        check(isDeepStrictEqual(JSON.parse(String(saved.payload)),a))
        return this.get(id)!
      }
      const {members}=this.p.list
      const {queue,...fields}=a
      if(fields.scope==='room'){
        check(a.to===undefined)
        const parent=typeof a.parent==='string'?this.get(a.parent):null
        fields.to=parent?audience(parent).filter(x=>x!==this.me):members.map(v=>v.id).filter(x=>x!==this.me)
      }
      const m={...fields,id,from:this.me,at:Date.now(),seq:0,receipts:{}} as Message
      const point=this.validate(m,members,true)
      if(point){
        check(!queue&&!this.p.get('pendingMove',null))
        if(this.p.admin)this.p.move(this.me,point)
        else this.p.set('pendingMove',point)
      }
      check(!queue||this.p.get('outbox',false))
      check(m.to.every(v=>this.online(v)||queue===true))
      for(const peer of m.to)m.receipts[peer]='pending'
      this.insert(m)
      this.p.db.prepare('INSERT INTO requests VALUES(?,?)').run(id,JSON.stringify(a))
      for(const peer of m.to)this.put(peer,m,'send')
      return m
    })
  }
  incoming(peer:string,b:Body):Receipt{
    check(b.from===peer&&uuid(b.id)&&!('seq' in b)&&!('receipts' in b))
    const existing=this.get(b.id)
    if(existing){
      check(isDeepStrictEqual(wire(existing),b))
      return existing.receipts[this.me]
    }
    const m={...b,seq:0,receipts:{[this.me]:'stored' as const}}
    const accepted=this.p.tx(()=>{
      let point
      try{point=this.validate(m,this.p.list.members,false)}catch{return false}
      if(point)this.p.move(peer,point)
      this.insert(m)
      if(this.p.get('alerts',false)&&m.scope==='direct'&&['question','request','meeting','plan'].includes(m.kind))
        this.p.db.prepare('INSERT OR IGNORE INTO signals VALUES(?,?,?)').run(m.seq,m.id,Date.now())
      return true
    })
    if(!accepted)return 'rejected'
    this.emit('inbox')
    return 'stored'
  }
  save(m:Message){
    this.p.db.prepare('UPDATE events SET receipts=? WHERE id=?').run(JSON.stringify(m.receipts),m.id)
  }
  acknowledge(id:string,read:boolean){
    return this.p.tx(()=>{
      check(uuid(id))
      const m=this.get(id)
      check(m&&m.from!==this.me&&this.p.list.members.some(v=>v.id===m.from))
      const next=read?'read':'received'
      check(!read||rank[m.receipts[this.me]]>=2)
      if(rank[next]>rank[m.receipts[this.me]]){
        m.receipts[this.me]=next
        this.save(m)
        this.put(m.from,m,next)
      }
      return m
    })
  }
  ack(peer:string,id:string,value:Receipt){
    this.p.tx(()=>{
      const m=this.get(id)
      check(m&&m.from===this.me&&m.to.includes(peer)&&['stored','received','read','rejected','revoked'].includes(value))
      if(m.kind==='move'&&peer===this.p.list.members[0]?.id){
        const point=this.p.get<Position|null>('pendingMove',null)
        if(point?.moveId===m.id){
          if(rank[value]<4)this.p.move(this.me,point)
          this.p.set('pendingMove',null)
        }
      }
      const old=m.receipts[peer]
      if(rank[value]>rank[old]&&(rank[value]<4||old==='pending')){
        m.receipts[peer]=value
        this.save(m)
      }
      this.clear(peer,id,'send')
    })
  }
  prune(){
    const ids=this.p.list.members.map(m=>m.id)
    for(const r of this.p.db.prepare('SELECT DISTINCT peer FROM queue').all()){
      const id=String(r.peer)
      if(!ids.includes(id)){
        let q
        while((q=this.next(id,true))){
          if(q.op==='send')this.ack(id,q.m.id,'revoked')
          else this.clear(id,q.m.id,q.op)
        }
      }
    }
  }
}
