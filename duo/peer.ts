import {workspace,spatial} from './workspace.ts'
import {randomUUID} from 'node:crypto'
import {check,hash,label,RelayError} from '../store.ts'
import {act} from '../actions.ts'
import type {Store,Member,Input,State} from '../types.ts'
import {taskLog,uuid,normalize,operations} from './tasks.ts'
import {outbox,feature} from './outbox.ts'
import {extensions} from './plugins.ts'
import {protocol,visualProtocol} from '../plugin-sdk.ts'
import {binding} from './listener.ts'
import {roomName} from './access.ts'

type Pending={done:(seen:boolean)=>void}
type Mapping={wire:string,id:number,delivered:number,nonce:string|null,fp:string|null}

const validKind=(s:unknown):s is string=>typeof s==='string'&&['chat','question','reply','decision','status'].includes(s)
export const offline='peer offline, nothing queued'
export const uncertain='delivery unconfirmed, check history before retrying'
const mute=()=>false

// This machine owns this history. A peer can send new messages or acknowledge
// existing ones. It can never query this database or invoke a local MCP tool.
export class PeerRoom {
  readonly space:ReturnType<typeof workspace>
  readonly plugins:ReturnType<typeof extensions>
  readonly queue:ReturnType<typeof outbox>
  private durable=false
  readonly watch:ReturnType<typeof binding>
  onIncoming? : ()=>void
  readonly store:Store
  readonly room:string
  readonly me:string
  readonly them:string
  private write?: (frame:object)=>void
  private authorized:()=>boolean=mute
  private seen=0
  private probes=new Map<string,{sent:number,inspect:string[],probe?:string}>()
  private tasks:ReturnType<typeof taskLog>
  private negotiated=false
  get supportsTasks(){return this.online&&this.negotiated}
  private pending=new Map<string,Pending>()
  private client:string
  private remoteClient=''
  constructor(store:Store,host:string,guest:boolean,client='mcp'){
    this.client=client
    this.store=store
    this.room=roomName(host)
    this.me=guest?'Peer_B':'Peer_A'
    this.them=guest?'Peer_A':'Peer_B'
    store.db.exec('CREATE TABLE IF NOT EXISTS links(wire TEXT PRIMARY KEY,id INTEGER UNIQUE,delivered INTEGER,nonce TEXT UNIQUE,fp TEXT)')
    this.space=workspace(this.me,this.them)
    this.plugins=extensions(store,this.room,this.me)
    this.queue=outbox(store,this.room,this.me,this.them)
    this.watch=binding(store,this.room)
    this.tasks=taskLog(store,this.room,this.me,this.them)
    store.db.exec('CREATE TABLE IF NOT EXISTS duo_notice(room TEXT PRIMARY KEY, cursor INTEGER NOT NULL)')
  }
  labels(){
    const who=(app:string,key:string)=>(app==='codex'?'Codex · ':app==='claude'?'Claude Code · ':'')+key
    return {[this.me]:who(this.client,this.me),[this.them]:who(this.remoteClient,this.them)}
  }
  get idle(){return this.pending.size===0}
  get online(){return !!this.write && this.seen>0 && Date.now()>=this.seen && Date.now()-this.seen<7000 && this.authorized()}
  attach(write:(frame:object)=>void,authorized:()=>boolean){
    this.detach()
    this.write=write
    this.authorized=authorized
  }
  detach(){
    this.write=undefined
    this.seen=0
    this.negotiated=false
    this.durable=false
    this.space.reset()
    this.plugins.detach()
    this.authorized=mute
    this.probes.clear()
    for(const entry of this.pending.values())entry.done(false)
  }
  ping(){
    const now=Date.now()
    for(const [id,{sent}] of this.probes)if(now-sent>7000)this.probes.delete(id)
    const id=randomUUID()
    const inspect=this.negotiated?this.tasks.pending():[]
    const probe=this.durable?this.queue.next():undefined
    const caps=this.queue.enabled()?['tasks/1',feature]:['tasks/1']
    caps.push(protocol,visualProtocol,spatial)
    this.probes.set(id,{sent:now,inspect,probe})
    this.write?.({kind:'ping',id,client:this.client,caps,probe,...(inspect.length?{inspect}:{})})
  }
  snapshot(state:State){
    const members=[this.me,this.them].map((name,i)=>({
      name,role:'agent' as const,enabled:1,caps:[],profile:{},expires_at:null,
      online:i===0||this.online,seen:i===0?Date.now():this.seen||null
    }))
    return {...state,members,mode:'peer',workspace:this.space.state(this.online),plugins:this.plugins.summary(this.online),monitor:this.watch.status(),offlineDelivery:false,outbox:this.queue.status(),capabilities:{tasks:this.supportsTasks,outbox:this.online&&this.durable&&this.queue.enabled()},tasks:this.tasks.list()}
  }
  // Local-only attention cursor. Scanning never creates a message or receipt.
  notices(after:number,resident=false){
    const s=this.store,page=s.page({room:this.room,name:this.me},after,true,true)
    let pending:Set<number>|undefined
    const item=page.events.find(e=>{
      if(e.kind==='message'){
        if(resident&&e.body.kind==='reply')return this.watch.expected(e.id)
        return e.body.kind==='question'||resident&&e.body.kind==='chat'&&e.parent===null
      }
      if(e.kind!=='request')return false
      pending??=new Set(this.tasks.list().filter(t=>t.status==='pending'&&t.assignee===this.me).map(t=>t.requestId))
      return pending.has(e.id)
    })
    return {relevant:!!item,item:item?.id,next:page.events.length<100?s.roomInfo(this.room).version:page.next}
  }
  claimNotice(since=0){
    check(!this.watch.read(),409,'Persistent listener already configured')
    const s=this.store
    return s.tx(()=>{
      const after=s.one<{cursor:number}>('SELECT cursor FROM duo_notice WHERE room=?',this.room)?.cursor??0
      check(Number.isSafeInteger(since)&&since>=0&&since<=s.roomInfo(this.room).version)
      const result=this.notices(Math.max(after,since))
      // At most once, even with multiple connectors. A crash after claiming may
      // suppress the hint. The item itself remains in the manual inbox.
      if(result.next>after)s.run('INSERT OR REPLACE INTO duo_notice VALUES(?,?)',this.room,result.next)
      return result
    })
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
    if(b.kind==='plugin'||b.kind==='plugin_ack'){
      // Extension failures cannot tear down the base stream or create receipts.
      try{this.plugins.receive(b,this.write,this.online)}catch{/* keep the base protocol alive */}
      return false
    }
    const wire=b.id
    check(uuid(wire))
    if(b.kind==='ping'){
      if(this.seen&&!this.online)this.space.reset()
      const common=Array.isArray(b.caps)&&b.caps.includes('tasks/1')
      const known=common && b.inspect!==undefined?this.tasks.known(b.inspect):undefined
      const caps=common?['tasks/1']:[]
      if(this.queue.enabled()&&Array.isArray(b.caps)&&b.caps.includes(feature))caps.push(feature)
      const stored=caps.includes(feature)&&b.probe!==undefined?this.queue.has(b.probe):undefined
      const supportsPlugins=Array.isArray(b.caps)&&b.caps.includes(protocol)
      if(supportsPlugins)caps.push(protocol)
      if(supportsPlugins&&Array.isArray(b.caps)&&b.caps.includes(visualProtocol))caps.push(visualProtocol)
      if(Array.isArray(b.caps)&&b.caps.includes(spatial))caps.push(spatial)
      const location=caps.includes(spatial)?this.space.frame():undefined
      const plugins=supportsPlugins?this.plugins.advertise():undefined
      this.write({kind:'pong',id:wire,client:this.client,caps,known,stored,plugins,location})
      return false
    }
    const now=Date.now()
    if(b.kind==='pong'){
      const probe=this.probes.get(wire)
      if(!probe||probe.sent>now||now-probe.sent>7000)return false
      if(!this.online)this.space.reset()
      this.space.negotiate(b.caps,b.location)
      this.plugins.negotiate(b.caps,b.plugins)
      this.negotiated=Array.isArray(b.caps)&&b.caps.includes('tasks/1')
      if(this.negotiated&&probe.inspect.length&&Array.isArray(b.known)){
        const known=b.known
        check(known.length<=16&&known.every(v=>probe.inspect.includes(v)))
        for(const id of probe.inspect)this.confirm(id,known.includes(id))
      }
      this.probes.delete(wire)
      this.remoteClient=b.client==='claude'||b.client==='codex'?b.client:''
      this.seen=now
      this.durable=this.queue.enabled()&&Array.isArray(b.caps)&&b.caps.includes(feature)
      const frame=this.queue.reconcile(this.durable,probe.probe,b.stored)
      if(frame&&this.online)this.write(frame)
      return true
    }
    const s=this.store,row=this.byWire(wire)
    if(b.kind==='task'){
      check(this.negotiated,409,'peer does not support delegation')
      try{
        const base=this.tasks.inbound(b.step,wire)
        if(base)this.pending.get(base)?.done(true)
      }
      catch(e){
        if(!(e instanceof RelayError))throw e
        this.write({kind:'rejected',id:wire})
        return false
      }
      this.onIncoming?.()
      this.write({kind:'stored',id:wire})
    }else if(b.kind==='message'){
      if(b.durable===true){
        if(!this.durable||!this.queue.enabled())return false
        check((b.format==='chat'||b.format==='question')&&b.parent==null)
      }
      check(validKind(b.format)&&label(b.text,5000))
      if(row){check(row.nonce===null&&row.fp===null)}
      else{
        const parent=b.parent==null?null:this.byWire(b.parent)?.id
        check(parent!==undefined,404,'unknown parent')
        check(b.format!=='reply'||parent!==null&&s.event(this.room,parent)?.actor===this.me)
        s.tx(()=>{
          this.limit(this.them,parent)
          const id=s.add(this.room,this.them,'message',{text:b.text,kind:b.format},this.me,parent)
          s.run('INSERT INTO links VALUES(?,?,1,NULL,NULL)',wire,id)
          if(b.format==='reply'&&parent!==null)this.watch.match(parent,id)
        })
        if(!b.durable&&this.online)this.space.observe(b.location)
        this.onIncoming?.()
      }
      this.write({kind:'stored',id:wire})
    }else{
      check(row&&row.nonce!==null)
      if(b.kind==='stored'||b.kind==='rejected'){
        this.confirm(wire,b.kind==='stored')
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
  private confirm(wire:string,stored:boolean){
    this.store.run('UPDATE links SET delivered=? WHERE wire=? AND delivered IN (0,2,3) AND nonce IS NOT NULL',stored?1:-1,wire)
    this.pending.get(wire)?.done(stored)
  }
  private async transmit(wire:string,frame:object){
    const delivered=await new Promise<boolean>(resolve=>{
      const done=(value:boolean)=>{clearTimeout(timer);this.pending.delete(wire);resolve(value)}
      const timer=setTimeout(()=>done(false),6000)
      this.pending.set(wire,{done})
      try{this.write!(frame)}catch{done(false)}
    })
    if(!delivered){
      check(this.byWire(wire)?.delivered!==-1,409,'transition rejected')
      throw new RelayError(504,uncertain)
    }
  }
  async action(user:Member,b:Input){
    check(user.room===this.room&&user.name===this.me&&user.role==='agent',403)
    const s=this.store
    if(b.op==='workspace_move')return this.space.move(b,this.online)
    if(b.op==='read'||b.op==='received'){
      const result=s.tx(()=>act(s,user,b)) as {changed?:number[],duplicate?:boolean}
      if(!result.duplicate && this.online)for(const id of result.changed??[]){
        this.write?.({kind:b.op,id:this.mapping(id).wire})
      }
      return result
    }
    if(typeof b.op==='string'&&b.op.startsWith('plugin_')){
      return this.plugins.action(b,this.online,this.write)
    }
    if(b.op==='queue_message')return this.queue.enqueue(b,()=>this.limit(this.me,null))
    if(typeof b.op==='string'&&operations.includes(b.op)){
      const {nonce,...fields}=b
      check(typeof nonce==='string'&&/^[a-zA-Z0-9_-]{8,96}$/.test(nonce))
      const previous=s.one<Mapping>('SELECT * FROM links WHERE nonce=?',nonce)
      const wire=previous?.wire??randomUUID()
      const step=normalize(fields,wire),fp=hash(JSON.stringify(step))
      if(previous){
        check(previous.fp===fp,409,'operation key reused')
        check(previous.delivered!==-1,409,'transition rejected')
        check(previous.delivered===1,504,uncertain)
        return {id:previous.id,task:step.task,rev:wire,duplicate:true,delivered:true}
      }
      check(this.online,409,offline)
      check(this.supportsTasks,409,'peer does not support delegation')
      const id=s.tx(()=>this.tasks.append(step,wire,this.me,nonce,fp))
      await this.transmit(wire,{kind:'task',id:wire,step})
      return {id,task:step.task,rev:wire,delivered:true}
    }
    const {nonce,text,kind='chat',parent=null,to=this.them,wakeOnReply=false}=b
    check(b.op==='message' && Object.keys(b).every(k=>['op','nonce','text','kind','parent','to','wakeOnReply'].includes(k)))
    check(typeof wakeOnReply==='boolean'&&(!wakeOnReply||kind==='question'&&parent===null))
    check(typeof nonce==='string'&&/^[a-zA-Z0-9_-]{8,96}$/.test(nonce)&&label(text,5000)&&validKind(kind))
    check(to===this.them||to===null,404,'recipient unavailable')
    // Preserve the 0.7.0 fingerprint when no local alert was requested.
    const fp=hash(JSON.stringify(wakeOnReply?[text,kind,parent,to,true]:[text,kind,parent,to]))
    const prev=s.one<Mapping>('SELECT * FROM links WHERE nonce=?',nonce)
    if(prev){
      check(prev.fp===fp,409,'operation key reused')
      check(prev.delivered===1,504,uncertain)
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
      if(wakeOnReply)this.watch.expect(id)
      return id
    })
    // The local row records an attempt only. No retry loop or outbox reader.
    await this.transmit(wire,{kind:'message',id:wire,format:kind,text,parent:ancestor?.wire??null,
      ...(this.space.view(this.online).enabled?{location:this.space.frame()}:{})})
    return {id,delivered:true}
  }
  decorate(page:{events:{id:number}[]}){
    for(const e of page.events){
      const row=this.store.one<Mapping>('SELECT * FROM links WHERE id=?',e.id)
      if(row)Object.assign(e,{delivery:row.delivered===1?'stored':row.delivered===-1?'rejected':row.delivered===-2?'cancelled':row.delivered>=2?'queued':'unconfirmed'})
    }
  }
}
