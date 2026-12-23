import { DatabaseSync } from 'node:sqlite'
import type { SQLInputValue, StatementSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fingerprint, validFingerprint, isPublicKey, hash, isName, isRoom, isToken } from './pairing.ts'
import type { DbTask, Input, Job, Member, Principal, PublicMember, Role, Room, State, TimelineRow } from './types.ts'

export { hash, isName as valid }
export const dir = process.env.ROOM_DIR || '.room'
export const secret = () => randomBytes(32).toString('base64url')
export class RelayError extends Error {
  status: number
  constructor(status:number,message:string) { super(message); this.status=status }
}
export function check(v:unknown, status=400, message='invalid fields'):asserts v {
  if (!v) throw new RelayError(status,message)
}
export function label(v:unknown,max=2000):v is string {
  return typeof v==='string' && v.trim().length>0 && v.length<=max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(v)
}
export function labels(v:unknown,predicate:(x:unknown)=>boolean=isName):v is string[] {
  return Array.isArray(v) && v.length<=24 && v.every(predicate) && new Set(v).size===v.length
}
const membershipTTL=30*86400000
const approvalTTL=10*60000
type Invite = Principal & {caps:string, digest:string}
type MemberRow = Omit<PublicMember,'profile'|'caps'|'online'> & {profile:string,caps:string}

export function openDB(location=dir) {
  process.umask(0o077)
  mkdirSync(location, {recursive:true, mode:0o700})
  const db = new DatabaseSync(join(location,'relay-v3.sqlite'))
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;')
  db.exec([
    'CREATE TABLE IF NOT EXISTS rooms(room TEXT PRIMARY KEY, paused INTEGER DEFAULT 0, rounds INTEGER DEFAULT 2, burst INTEGER DEFAULT 30, depth INTEGER DEFAULT 12, version INTEGER DEFAULT 0)',
    'CREATE TABLE IF NOT EXISTS members(room TEXT, name TEXT, role TEXT, caps TEXT, digest TEXT UNIQUE, pub TEXT, profile TEXT, seen INTEGER, expires_at INTEGER, PRIMARY KEY(room,name))',
    'CREATE TABLE IF NOT EXISTS invites(room TEXT, name TEXT, role TEXT, caps TEXT, digest TEXT UNIQUE, until INTEGER, PRIMARY KEY(room,name))',
    'CREATE TABLE IF NOT EXISTS credentials(digest TEXT PRIMARY KEY, code TEXT UNIQUE)',
    'CREATE TABLE IF NOT EXISTS approvals(room TEXT, name TEXT, code TEXT UNIQUE, caps TEXT, until INTEGER, PRIMARY KEY(room,name))',
    'CREATE TABLE IF NOT EXISTS events(room TEXT,id INTEGER,actor TEXT,kind TEXT,target TEXT,parent INTEGER,root INTEGER,body TEXT,ts INTEGER,PRIMARY KEY(room,id))',
    'CREATE INDEX IF NOT EXISTS inbox_idx ON events(room,target,id)',
    'CREATE TABLE IF NOT EXISTS receipts(room TEXT,id INTEGER,received INTEGER,read INTEGER,PRIMARY KEY(room,id))',
    'CREATE TABLE IF NOT EXISTS ops(room TEXT,actor TEXT,nonce TEXT,fingerprint TEXT,response TEXT,PRIMARY KEY(room,actor,nonce))',
    'CREATE INDEX IF NOT EXISTS history_idx ON events(room,actor,ts)',
    'CREATE INDEX IF NOT EXISTS threads_idx ON events(room,root,kind)',
    'CREATE TABLE IF NOT EXISTS jobs(room TEXT,ticket TEXT,data TEXT,due INTEGER,PRIMARY KEY(room,ticket))',
    'CREATE INDEX IF NOT EXISTS due_idx ON jobs(due) WHERE due IS NOT NULL'
  ].join(';'))

  // Only process-owned SQL strings go in this cache. Values always use bindings.
  const statements=new Map<string,StatementSync>()
  function statement(sql:string) {
    let q=statements.get(sql)
    if(!q){q=db.prepare(sql);statements.set(sql,q)}
    return q
  }
  function one<T>(sql:string,...args:SQLInputValue[]):T|undefined {
    return statement(sql).get(...args) as T|undefined
  }
  function all<T>(sql:string,...args:SQLInputValue[]):T[] {
    return statement(sql).all(...args) as T[]
  }
  const run=(sql:string,...args:SQLInputValue[])=>statement(sql).run(...args)
  function tx<T>(f:()=>T):T {
    db.exec('BEGIN IMMEDIATE')
    try {const x=f(); db.exec('COMMIT'); return x}
    catch (e) {db.exec('ROLLBACK'); throw e}
  }
  // Existing sessions get one fixed grace period, never extended at startup.
  tx(()=>{
    if(!all<{name:string}>('PRAGMA table_info(members)').some(c=>c.name==='expires_at')){
      db.exec('ALTER TABLE members ADD COLUMN expires_at INTEGER')
      run('UPDATE members SET expires_at=? WHERE digest IS NOT NULL',Date.now()+membershipTTL)
    }
    run('INSERT OR IGNORE INTO credentials(digest) SELECT digest FROM members WHERE digest IS NOT NULL')
  })
  function roomInfo(room:string):Room {
    const row=one<Room>('SELECT * FROM rooms WHERE room=?',room)
    check(row,401,'unauthorized')
    return row
  }
  const member=(room:string,name:string)=>one<Member>('SELECT * FROM members WHERE room=? AND name=? AND digest IS NOT NULL AND expires_at>?',room,name,Date.now())
  const event=(room:string,id:number)=>one<TimelineRow>('SELECT * FROM events WHERE room=? AND id=?',room,id)
  function add(room:string,actor:string,kind:string,body:object={},target:string|null=null,parent:number|null=null) {
    const row=one<{id:number}>('UPDATE rooms SET version=version+1 WHERE room=? RETURNING version AS id',room)
    check(row,404,'unknown room')
    const {id}=row
    const root=parent===null?id:event(room,parent)?.root
    check(root,404,'unknown parent')
    run('INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?)',room,id,actor,kind,target,parent,root,JSON.stringify(body),Date.now())
    return id
  }
  function invite(room:string,name:string,role:string,caps:string[]=[],minutes=15,rotate=false) {
    check(isRoom(room) && isName(name))
    check(['agent','human'].includes(role) && labels(caps) && Number.isInteger(minutes) && minutes>=1 && minutes<=1440)
    return tx(()=>{
      run('INSERT OR IGNORE INTO rooms(room) VALUES(?)',room)
      const prev=one<Member>('SELECT * FROM members WHERE room=? AND name=?',room,name)
      check(!prev || (rotate && role===prev.role),409,'identity reserved, use rotate with same role')
      if(prev) run('UPDATE members SET digest=NULL,pub=NULL,seen=NULL WHERE room=? AND name=?',room,name)
      run('DELETE FROM approvals WHERE room=? AND name=?',room,name)
      const code=secret(), until=Date.now()+minutes*60000
      run('INSERT OR REPLACE INTO invites VALUES(?,?,?,?,?,?)',room,name,role,JSON.stringify(caps),hash(code),until)
      add(room,'@admin',rotate?'rotate':'invite',{name,role,caps,until})
      return code
    })
  }
  // Called inside an authenticated /act or an explicit local admin transaction.
  // An online moderator can never take over a reserved name or mint a human.
  function approve(room:string,name:unknown,code:unknown,caps:unknown=[],actor='@admin',renew=false) {
    check(isRoom(room) && isName(name) && validFingerprint(code) && labels(caps))
    if(actor==='@admin')run('INSERT OR IGNORE INTO rooms(room) VALUES(?)',room)
    check(!roomInfo(room).paused,423,'room paused')
    const prev=one<Member>('SELECT * FROM members WHERE room=? AND name=?',room,name)
    check(!prev || (actor==='@admin' && renew && prev.role==='agent'),409,'identity reserved')
    check(!one('SELECT 1 FROM credentials WHERE code=?',code),409,'use a new device credential')
    check(!one('SELECT 1 FROM invites WHERE room=? AND name=? AND until>?',room,name,Date.now()),409,'invitation pending')
    run('DELETE FROM approvals WHERE until<=?',Date.now())
    check(!one('SELECT 1 FROM approvals WHERE (room=? AND name=?) OR code=?',room,name,code),409,'approval pending')
    if(prev)run('UPDATE members SET digest=NULL,pub=NULL,seen=NULL WHERE room=? AND name=?',room,name)
    const until=Date.now()+approvalTTL
    run('INSERT INTO approvals VALUES(?,?,?,?,?)',room,name,code,JSON.stringify(caps),until)
    return {id:add(room,actor,renew?'renew':'approve',{name,caps,until}),until}
  }
  function remove(room:string,name:unknown,actor='@admin') {
    check(isName(name))
    if(actor!=='@admin'){
      check(!one("SELECT 1 FROM members WHERE room=? AND name=? AND role='human'",room,name) &&
            !one("SELECT 1 FROM invites WHERE room=? AND name=? AND role='human'",room,name),403,'admin required')
    }
    const a=run('DELETE FROM invites WHERE room=? AND name=?',room,name)
    const b=run('UPDATE members SET digest=NULL,pub=NULL,seen=NULL WHERE room=? AND name=?',room,name)
    const c=run('DELETE FROM approvals WHERE room=? AND name=?',room,name)
    check(a.changes || b.changes || c.changes,404,'unknown member')
    return {id:add(room,actor,'revoke',{name})}
  }
  const revoke=(room:string,name:string)=>tx(()=>remove(room,name))
  function enroll(room:string,name:string,role:Role,caps:string,token:string,pub:string|null,code:string|null=null) {
    const now=Date.now(), expires_at=now+membershipTTL
    // OR REPLACE could evict an unrelated row when a user supplies a duplicate digest.
    // Permit a conflict on the room/name key only after explicit local rotation.
    check(!one('SELECT 1 FROM credentials WHERE digest=? OR code=?',hash(token),code),409,'credential unavailable')
    run('INSERT INTO credentials VALUES(?,?)',hash(token),code)
    run("INSERT INTO members(room,name,role,caps,digest,pub,profile,seen,expires_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(room,name) DO UPDATE SET caps=excluded.caps,digest=excluded.digest,pub=excluded.pub,profile=excluded.profile,seen=excluded.seen,expires_at=excluded.expires_at WHERE members.digest IS NULL AND members.role=excluded.role",
      room,name,role,caps,hash(token),pub,'{}',now,expires_at)
    check(member(room,name)?.digest===hash(token),409,'identity reserved')
    add(room,'@admin','joined',{name,role,expires_at})
    return {room,name,role,expires_at}
  }
  function pair(b:Input) {
    const {room,name,token,pub}=b
    check(Object.keys(b).length===4 && isRoom(room) && isName(name) && isToken(token) && isPublicKey(pub))
    const code=fingerprint(room,name,pub,token)
    const approval=one<{caps:string}>('SELECT caps FROM approvals WHERE room=? AND name=? AND code=? AND until>?',room,name,code,Date.now())
    check(approval,401,'not approved')
    check(!roomInfo(room).paused,423,'room paused')
    run('DELETE FROM approvals WHERE room=? AND name=?',room,name)
    return enroll(room,name,'agent',approval.caps,token,pub,code)
  }
  function joinRoom({code,pub=null}:Input) {
    check(isToken(code),401,'invalid invitation')
    const i=one<Invite>('SELECT * FROM invites WHERE digest=? AND until>?',hash(code),Date.now())
    check(i,401,'invalid invitation')
    const {name,room,role,caps}=i
    check(pub===null || role==='agent' && isPublicKey(pub))
    if(role==='agent')check(!roomInfo(room).paused,423,'room paused')
    const token=secret()
    run('DELETE FROM invites WHERE digest=?',i.digest)
    return {...enroll(room,name,role,caps,token,pub),token}
  }
  function auth(digest:string) {
    const user=one<Member>('SELECT * FROM members WHERE digest=? AND expires_at>?',digest,Date.now())
    check(user,401,'unauthorized')
    if(Date.now() - user.seen > 5000)run('UPDATE members SET seen=? WHERE digest=?',Date.now(),digest)
    return user
  }
  function state({room,name,role}:Principal):State {
    const now=Date.now()
    const members=all<MemberRow>('SELECT name,role,caps,profile,seen,expires_at,digest IS NOT NULL AND expires_at>? AS enabled FROM members WHERE room=? ORDER BY name',now,room)
      .map(m=>({...m,caps:JSON.parse(m.caps),profile:JSON.parse(m.profile),online:!!m.enabled && m.seen!==null && now-m.seen<65000}))
    const jobs=all<DbTask>('SELECT data FROM jobs WHERE room=? ORDER BY ticket',room).map(j=>JSON.parse(j.data) as Job)
    return {...roomInfo(room),now,name,role,members,jobs}
  }
  function page({room,name}:Pick<Principal,'room'|'name'>,after:number,inbox=false,unread=false) {
    const sql='SELECT e.*, r.received, r.read FROM events e LEFT JOIN receipts r USING(room,id) WHERE e.room=? AND e.id>?'
      + (inbox?' AND target=?':'') + (inbox && unread?' AND r.read IS NULL':'') + ' ORDER BY e.id LIMIT 100'
    const events=all<TimelineRow>(sql,room,after,...(inbox?[name]:[])).map(e=>({...e,body:JSON.parse(e.body)}))
    return {events,next:events.at(-1)?.id??after,paused:!!roomInfo(room).paused}
  }
  return {db,one,all,run,tx,roomInfo,member,event,add,invite,revoke,joinRoom,auth,state,page,approve,pair,remove}
}
