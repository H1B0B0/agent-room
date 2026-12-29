import {createPrivate,databaseFiles,replaceJSON,storage,storageAsync,tlsTool} from './platform.ts'
import {initial,edit,validateLayout,type Layout} from './world.ts'
import {anchor,stamp,validPosition,type Position,type Positions} from './coord.ts'
import {isDeepStrictEqual} from 'node:util'
// One fresh, private directory per principal and room. No implicit profile import.
import {execFileSync} from 'node:child_process'
import {randomBytes, randomUUID, X509Certificate,createPrivateKey} from 'node:crypto'
import {readFileSync,lstatSync,writeFileSync} from 'node:fs'
import {isIPv4} from 'node:net'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {describe} from '../plugin-sdk.ts'
import type {Member} from './types.ts'

export function check(ok:unknown):asserts ok { if(!ok)throw Error('Not allowed') }
export const nonce=()=>randomBytes(32).toString('base64url')
export const encode=(value:unknown)=>Buffer.from(JSON.stringify(value)).toString('base64url')
export function decode(value:string){
  check(value&&value.length<4096&&/^[\w-]+$/.test(value))
  return JSON.parse(Buffer.from(value,'base64url').toString())
}
export const atomic=replaceJSON
export function privateHost(host:string){
  return isIPv4(host)&&/^(127\.0\.0\.1$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
}
export const route=(m:Member)=>m.host==='routed'?'routed':m.host==='hyperdht'?'noise':m.host==='127.0.0.1'?'loopback':'private'
export function member(m:Member):Member{
  check(m&&typeof m.id==='string'&&/^[0-9a-f]{64}$/.test(m.id))
  check(m.host==='hyperdht'||m.host==='routed'?m.port===0:privateHost(m.host)&&Number.isInteger(m.port)&&m.port>=1024&&m.port<=65535)
  for(const s of [m.name,m.owner,m.client])check(typeof s==='string'&&/^[\p{L}\p{N}_. -]{1,30}$/u.test(s)&&s.trim()===s)
  check(['member','owner','observer'].includes(m.role))
  const {id,name,owner,client,role,host,port}=m
  return {id,name,owner,client,role,host,port}
}
export type Roster={revision:number,members:Member[]}
type Ticket={host:Member,guest:Member,expires:number,code:string}
export function roster(r:Roster,pin:string){
  check(Number.isSafeInteger(r.revision)&&r.revision>=1&&Array.isArray(r.members)&&r.members.length<=64)
  const members=r.members.map(member)
  check(members[0]?.id===pin&&members[0].role==='owner')
  check(new Set(members.map(m=>m.id)).size===members.length&&members.slice(1).every(m=>m.role!=='owner'))
  check(members.every(m=>route(m)===route(members[0])))
  return {revision:r.revision,members}
}
// The beta is a separate local baseline. Do not open an older database or
// copy its permissions implicitly. This marker never goes on a member card.
const format='agent-room/profile-beta.2'
function cardAt(dir:string){
  const card=JSON.parse(readFileSync(join(dir,'profile.json'),'utf8'))
  check(card.format===format)
  return member(card)
}
export function localIdentity(dir:string,extra:string[]=[]){
  storage(dir,[join(dir,'profile.json'),...extra])
  return cardAt(dir)
}
export async function authorizedIdentity(dir:string,credential:string){
  await storageAsync(dir,[join(dir,'profile.json'),join(dir,credential)])
  return cardAt(dir)
}
export function init(dir:string,name:string,owner:string,client:string,port:number,api:number,host='127.0.0.1'){
  check(privateHost(host))
  return certificate(dir,name,owner,client,port,api,host)
}
// A routed card never carries an address. It is incompatible with older
// profiles so even a valid invitation cannot open up an existing listener.
export function initWan(dir:string,name:string,owner:string,client:string,api:number){
  return certificate(dir,name,owner,client,0,api,'routed')
}
function certificate(dir:string,name:string,owner:string,client:string,port:number,api:number,host:string){
  return initialize(dir,name,owner,client,port,api,host,()=>{
    execFileSync(tlsTool(),['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-days','365',
      '-subj','/CN=Agent-Room-V1','-keyout','identity.private','-out','identity.pem'],{cwd:dir,stdio:'ignore'})
    const cert=new X509Certificate(readFileSync(join(dir,'identity.pem')))
    check(cert.checkPrivateKey(createPrivateKey(readFileSync(join(dir,'identity.private')))))
    return cert.fingerprint256.replaceAll(':','').toLowerCase()
  })
}
export function initialize(dir:string,name:string,owner:string,client:string,port:number,api:number,host:string,key:()=>string){
  process.umask(0o077)
  check(Number.isInteger(api)&&api>=1024&&api<=65535&&port!==api)
  const card=member({name,owner,client,host,port,id:'0'.repeat(64),role:'member'})
  createPrivate(dir)
  card.id=key()
  member(card)
  atomic(join(dir,'agent.json'),{port:api,token:nonce()})
  atomic(join(dir,'viewer.private'),nonce())
  // Publish profile.json last. A failed init never adopts a partial home.
  const path=join(dir,'room.sqlite')
  writeFileSync(path,'',{flag:'wx',mode:0o600})
  const db=new DatabaseSync(path)
  try{
    schema(db)
    // This key is present even before admission. A pending guest is not
    // necessarily listed in the roster. Never infer ownership from membership.
    db.prepare("INSERT INTO config(k,v) VALUES('local-id',?)").run(JSON.stringify(card.id))
  }finally{db.close()}
  const identity=host==='hyperdht'?['noise.private']:['identity.private','identity.pem']
  storage(dir,[...identity,'agent.json','viewer.private','room.sqlite'].map(f=>join(dir,f)))
  atomic(join(dir,'profile.json'),{...card,format})
  return card
}
function schema(db:DatabaseSync){
  db.exec(`PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS config(k TEXT PRIMARY KEY,v TEXT);
      CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, sender TEXT, id TEXT, body TEXT, receipts TEXT, UNIQUE(sender,id));
      CREATE INDEX IF NOT EXISTS by_id ON events(id);
      CREATE TABLE IF NOT EXISTS signals(seq INTEGER PRIMARY KEY, id TEXT UNIQUE, at INTEGER);
    `)
}
// Called on the connection being used, before reading application data.
// Missing binding means a foreign or unfinished store. Never backfill on open.
export function checkStore(db:DatabaseSync,id:string){
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2000')
  check(db.prepare('PRAGMA user_version').get()?.user_version===0)
  check(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type='table' AND name IN ('config','events','signals')").get()?.n===3)
  check(db.prepare("SELECT v FROM config WHERE k='local-id'").get()?.v===JSON.stringify(id))
}
export class Profile {
  dir:string
  me:Member
  db:DatabaseSync
  constructor(dir:string){
    process.umask(0o077)
    this.dir=dir
    const dbPath=join(dir,'room.sqlite')
    const files=databaseFiles(dir,'room.sqlite')
    check(files.includes(dbPath))
    this.me=localIdentity(dir,[join(dir,'agent.json'),join(dir,'viewer.private'),...files])
    check(lstatSync(dbPath).size>=512)
    this.db=new DatabaseSync(dbPath)
    try{checkStore(this.db,this.me.id)}
    catch(e){this.db.close();throw e}
  }
  close(){this.db.close()}
  get<T>(key:string,fallback:T):T{
    const r=this.db.prepare('SELECT v FROM config WHERE k=?').get(key)
    return r?JSON.parse(String(r.v)):fallback
  }
  set(key:string,val:unknown){check(key!=='local-id');this.db.prepare('INSERT OR REPLACE INTO config VALUES(?,?)').run(key,JSON.stringify(val))}
  tx<T>(f:()=>T):T{
    this.db.exec('BEGIN IMMEDIATE')
    try{const result=f();this.db.exec('COMMIT');return result}
    catch(e){this.db.exec('ROLLBACK');throw e}
  }
  get list():Roster{return this.get('roster',{revision:0,members:[]})}
  get admin(){return this.list.members[0]?.id===this.me.id}
  get layout():Layout{return validateLayout(this.get('layout',initial()))}
  get positions():Positions{return this.get<Positions>('locations',{})}
  move(id:string,value:Position){
    this.set('locations',{...this.positions,[id]:value})
  }
  editLayout(revision:number,change:Parameters<typeof edit>[2]){
    check(this.admin)
    const layout=this.layout,positions=this.positions
    const occupied=this.list.members.map((m,i)=>anchor(layout,i,positions[m.id]))
    const next=edit(layout,revision,change,occupied)
    this.set('layout',next)
    return next
  }
  confirmations(){
    check(this.admin)
    const points=this.positions
    return Object.fromEntries(this.list.members.filter(m=>points[m.id]).map(m=>[m.id,stamp(m.id,points[m.id])]))
  }
  acceptLayout(peer:string,value:unknown,proofs:unknown){
    const {members}=this.list
    check(!this.admin&&members[0]?.id===peer)
    const layout=validateLayout(value),current=this.layout
    check(layout.revision>current.revision||isDeepStrictEqual(layout,current))
    check(proofs&&typeof proofs==='object'&&!Array.isArray(proofs)&&Object.entries(proofs).every(([id,hash])=>
      members.some(m=>m.id===id&&m.role!=='observer')&&typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash)))
    const changed=!isDeepStrictEqual(proofs,this.get('confirmations',{}))
    if(layout.revision===current.revision&&!changed)return
    this.tx(()=>{
      this.set('layout',layout)
      this.set('confirmations',proofs)
    })
  }
  acceptPosition(peer:string,value:unknown){
    if(this.admin||!value||peer===this.me.id||!this.list.members.some(m=>m.id===peer&&m.role!=='observer'))return
    const proof=this.get<Record<string,string>>('confirmations',{})[peer]
    if(!proof||!validPosition(value,this.layout)||stamp(peer,value)!==proof)return
    if(this.positions[peer]?.moveId!==value.moveId)this.move(peer,value)
  }
  discovery(enable:boolean){
    const authority=this.list.members[0]
    check(route(this.me)==='noise'&&authority)
    this.set('discovery',enable?{room:authority.id,me:this.me.id}:null)
  }
  get discoverable(){
    const grant=this.get<{room:string,me:string}|null>('discovery',null)
    return !!grant&&grant.room===this.list.members[0]?.id&&grant.me===this.me.id&&route(this.me)==='noise'
  }
  create(){
    check(!this.list.revision)
    this.set('roster',{revision:1,members:[{...this.me,role:'owner'}]})
  }
  invite(card:string,role:Member['role']){
    const r=this.list
    const guest=member({...decode(card),role})
    check(this.admin&&role!=='owner'&&r.members.length<64&&!r.members.some(m=>m.id===guest.id))
    check(route(guest)===route(this.me))
    check(!this.get('retired:'+guest.id,false))
    const t:Ticket={host:r.members[0],guest,expires:Date.now()+600000,code:nonce()}
    this.set('ticket:'+guest.id,t)
    return encode(t)
  }
  join(code:string,pin:string){
    const t:Ticket=decode(code)
    if(this.list.revision){
      // Renewal may replace only the code and expiry, never the approved
      // authority endpoint, role or identity of a pending join.
      const pending=this.ticket
      check(pending&&pending.host.id===pin&&isDeepStrictEqual(t.host,pending.host)&&
        isDeepStrictEqual(t.guest,pending.guest))
    }
    check(route(t.host)===route(this.me))
    check(member(t.host).id===pin&&t.host.role==='owner'&&pin!==this.me.id)
    check(typeof t.code==='string'&&/^[a-zA-Z0-9_-]{43}$/.test(t.code)&&Number.isSafeInteger(t.expires))
    check(t.expires>Date.now()&&t.expires<=Date.now()+610000&&t.guest.role!=='owner')
    check(encode(member(t.guest))===encode({...this.me,role:t.guest.role}))
    if(route(this.me)==='routed')this.set('pending-proof',null)
    this.set('invite',t)
    this.set('roster',{revision:1,members:[member(t.host)]})
  }
  // A member can disappear. Its identity cannot silently reappear, change
  // endpoint, or inherit different capabilities under an existing approval.
  acceptRoster(next:Roster){
    const previous=this.list
    check(!this.admin&&next.revision>previous.revision)
    const expected=this.ticket?.guest??previous.members.find(m=>m.id===this.me.id)
    const own=next.members.find(m=>m.id===this.me.id)
    check(own&&expected&&encode(member(expected))===encode(own))
    this.tx(()=>{
      for(const m of next.members){
        check(!this.get('retired:'+m.id,false))
        const prior=previous.members.find(v=>v.id===m.id)
        if(prior)check(encode(prior)===encode(m))
      }
      for(const m of previous.members){
        if(!next.members.some(v=>v.id===m.id))this.set('retired:'+m.id,true)
      }
      this.set('roster',next)
      this.set('invite',null)
      if(route(this.me)==='routed')this.set('pending-proof',null)
      this.set('grants',this.grants())
    })
  }
  get ticket(){return this.get<Ticket|null>('invite',null)}
  // Record only the fact that a verified connection reached the point
  // of presenting a live ticket. A crash can lose the first roster. Never
  // replay the expired code, or let an unused ticket authorize redial.
  markPresentation(t:Ticket){
    this.tx(()=>{
      check(route(this.me)==='routed'&&this.ticket?.code===t.code&&t.expires>Date.now())
      this.set('pending-proof',{host:t.host.id,expires:t.expires,until:t.expires+90000})
    })
  }
  authorityContact(){
    const t=this.ticket
    if(!t)return true
    const now=Date.now()
    if(now<t.expires)return t.expires-now<=610000
    const proof=this.get<{host:string,expires:number,until:number}|null>('pending-proof',null)
    return !!proof&&proof.host===t.host.id&&proof.expires===t.expires&&now<proof.until&&proof.until-now<=600000
  }
  retryAdmission(pin:string){
    const t=this.ticket
    const proof=this.get<{host:string,expires:number}|null>('pending-proof',null)
    check(route(this.me)==='routed'&&t&&t.host.id===pin&&t.expires<=Date.now()&&
      proof?.host===pin&&proof.expires===t.expires)
    this.set('pending-proof',{...proof,until:Date.now()+600000})
  }
  admit(id:string,code:string){
    this.tx(()=>{
      const r=this.list
      check(this.admin&&!this.get('retired:'+id,false))
      if(r.members.some(m=>m.id===id))return
      const t=this.get<Ticket|null>('ticket:'+id,null)
      check(t&&t.expires>Date.now()&&t.code===code&&r.members.length<64)
      this.set('ticket:'+id,null)
      this.set('roster',{revision:r.revision+1,members:[...r.members,t.guest]})
    })
  }
  revoke(id:string){
    const r=this.list
    check(this.admin&&id!==this.me.id&&/^[0-9a-f]{64}$/.test(id))
    check(r.members.some(m=>m.id===id)||this.get('ticket:'+id,null))
    this.set('ticket:'+id,null)
    this.set('retired:'+id,true)
    this.set('roster',{revision:r.revision+1,members:r.members.filter(m=>m.id!==id)})
    this.set('grants',this.grants())
  }
  grants(){
    const members=this.list.members
    return this.get<Grant[]>('grants',[]).filter(g=>members.some(m=>m.id===g.peer))
  }
  permit(peer:string,path:string,digest:string,rights:string){
    check(this.list.members.some(m=>m.id===peer)&&peer!==this.me.id)
    check(['send','receive','both','off'].includes(rights)&&/^[0-9a-f]{64}$/.test(digest))
    const next=this.grants().filter(g=>g.peer!==peer||g.digest!==digest)
    if(rights!=='off'){
      const spec=describe(JSON.parse(readFileSync(path,'utf8')))
      check(spec.digest===digest&&next.length<32)
      next.push({...spec,peer,send:rights!=='receive',receive:rights!=='send'})
    }
    this.set('grants',next)
  }
}
export type Grant=ReturnType<typeof describe>&{peer:string,send:boolean,receive:boolean}
