// One fresh, private directory per principal and room. No implicit Duo import.
import {execFileSync} from 'node:child_process'
import {randomBytes, randomUUID, X509Certificate} from 'node:crypto'
import {readFileSync,writeFileSync,lstatSync,mkdirSync,renameSync} from 'node:fs'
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
export function atomic(path:string,data:unknown){
  const tmp=path+'.'+randomUUID()
  writeFileSync(tmp,JSON.stringify(data),{flag:'wx',mode:0o600,flush:true})
  renameSync(tmp,path)
}
export function privateHost(host:string){
  return isIPv4(host)&&/^(127\.0\.0\.1$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
}
export function member(m:Member):Member{
  check(m&&typeof m.id==='string'&&/^[0-9a-f]{64}$/.test(m.id)&&privateHost(m.host))
  check(Number.isInteger(m.port)&&m.port>=1024&&m.port<=65535)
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
  check(members.every(m=>(m.host==='127.0.0.1')===(members[0].host==='127.0.0.1')))
  return {revision:r.revision,members}
}
export function init(dir:string,name:string,owner:string,client:string,port:number,api:number,host='127.0.0.1'){
  process.umask(0o077)
  check(process.platform!=='win32'&&Number.isInteger(api)&&api>=1024&&api<=65535&&port!==api)
  const card=member({name,owner,client,host,port,id:'0'.repeat(64),role:'member'})
  mkdirSync(dir,{mode:0o700})
  execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-days','365',
    '-subj','/CN=Agent-Room-V1','-keyout','identity.private','-out','identity.pem'],{cwd:dir,stdio:'ignore'})
  card.id=new X509Certificate(readFileSync(join(dir,'identity.pem'))).fingerprint256.replaceAll(':','').toLowerCase()
  atomic(join(dir,'profile.json'),card)
  atomic(join(dir,'agent.json'),{port:api,token:nonce()})
  atomic(join(dir,'viewer.private'),nonce())
  const p=new Profile(dir)
  p.close()
  return card
}
export class Profile {
  dir:string
  me:Member
  db:DatabaseSync
  constructor(dir:string){
    process.umask(0o077)
    const st=lstatSync(dir)
    check(st.isDirectory()&&st.uid===process.getuid?.()&&!(st.mode&0o077))
    this.dir=dir
    this.me=member(JSON.parse(readFileSync(join(dir,'profile.json'),'utf8')))
    this.db=new DatabaseSync(join(dir,'room.sqlite'))
    check(this.db.prepare('PRAGMA user_version').get()?.user_version===0)
    this.db.exec(`PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS config(k TEXT PRIMARY KEY,v TEXT);
      CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, sender TEXT, id TEXT, body TEXT, receipts TEXT, UNIQUE(sender,id));
      CREATE INDEX IF NOT EXISTS by_id ON events(id);
      CREATE TABLE IF NOT EXISTS signals(seq INTEGER PRIMARY KEY, id TEXT UNIQUE, at INTEGER);
    `)
  }
  close(){this.db.close()}
  get<T>(key:string,fallback:T):T{
    const r=this.db.prepare('SELECT v FROM config WHERE k=?').get(key)
    return r?JSON.parse(String(r.v)):fallback
  }
  set(key:string,val:unknown){this.db.prepare('INSERT OR REPLACE INTO config VALUES(?,?)').run(key,JSON.stringify(val))}
  tx<T>(f:()=>T):T{
    this.db.exec('BEGIN IMMEDIATE')
    try{const result=f();this.db.exec('COMMIT');return result}
    catch(e){this.db.exec('ROLLBACK');throw e}
  }
  get list():Roster{return this.get('roster',{revision:0,members:[]})}
  get admin(){return this.list.members[0]?.id===this.me.id}
  create(){
    check(!this.list.revision)
    this.set('roster',{revision:1,members:[{...this.me,role:'owner'}]})
  }
  invite(card:string,role:Member['role']){
    const r=this.list
    const guest=member({...decode(card),role})
    check(this.admin&&role!=='owner'&&r.members.length<64&&!r.members.some(m=>m.id===guest.id))
    check((guest.host==='127.0.0.1')===(this.me.host==='127.0.0.1'))
    check(!this.get('retired:'+guest.id,false))
    const t:Ticket={host:r.members[0],guest,expires:Date.now()+600000,code:nonce()}
    this.set('ticket:'+guest.id,t)
    return encode(t)
  }
  join(code:string,pin:string){
    const t:Ticket=decode(code)
    check(!this.list.revision||this.ticket?.host.id===pin)
    check((t.host.host==='127.0.0.1')===(this.me.host==='127.0.0.1'))
    check(member(t.host).id===pin&&t.host.role==='owner'&&pin!==this.me.id)
    check(typeof t.code==='string'&&/^[a-zA-Z0-9_-]{43}$/.test(t.code)&&Number.isSafeInteger(t.expires))
    check(t.expires>Date.now()&&t.expires<=Date.now()+610000&&t.guest.role!=='owner')
    check(encode(member(t.guest))===encode({...this.me,role:t.guest.role}))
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
      this.set('grants',this.grants())
    })
  }
  get ticket(){return this.get<Ticket|null>('invite',null)}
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
