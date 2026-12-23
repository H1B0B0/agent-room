import { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes, createPublicKey } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

export const dir = process.env.ROOM_DIR || '.room'
export const secret = () => randomBytes(32).toString('base64url')
export const hash = value => createHash('sha256').update(value).digest('hex')
export const valid = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(value)
export const check = (v, status=400, message='invalid fields') => {
  if (!v) throw Object.assign(new Error(message), {status})
}
export const label = (v, max=2000) => typeof v === 'string' && v.trim() && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(v)
export const labels = (v, predicate=valid) => Array.isArray(v) && v.length<=24 && v.every(predicate) && new Set(v).size===v.length
export function openDB(location=dir) {
  process.umask(0o077)
  mkdirSync(location, {recursive:true, mode:0o700})
  const db = new DatabaseSync(join(location,'relay-v3.sqlite'))
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;')
  db.exec([
    'CREATE TABLE IF NOT EXISTS rooms(room TEXT PRIMARY KEY, paused INTEGER DEFAULT 0, rounds INTEGER DEFAULT 2, burst INTEGER DEFAULT 30, depth INTEGER DEFAULT 12, version INTEGER DEFAULT 0)',
    'CREATE TABLE IF NOT EXISTS members(room TEXT, name TEXT, role TEXT, caps TEXT, digest TEXT UNIQUE, pub TEXT, profile TEXT, seen INTEGER, PRIMARY KEY(room,name))',
    'CREATE TABLE IF NOT EXISTS invites(room TEXT, name TEXT, role TEXT, caps TEXT, digest TEXT UNIQUE, until INTEGER, PRIMARY KEY(room,name))',
    'CREATE TABLE IF NOT EXISTS events(room TEXT,id INTEGER,actor TEXT,kind TEXT,target TEXT,parent INTEGER,root INTEGER,body TEXT,ts INTEGER,PRIMARY KEY(room,id))',
    'CREATE INDEX IF NOT EXISTS inbox_idx ON events(room,target,id)',
    'CREATE TABLE IF NOT EXISTS receipts(room TEXT,id INTEGER,received INTEGER,read INTEGER,PRIMARY KEY(room,id))',
    'CREATE TABLE IF NOT EXISTS ops(room TEXT,actor TEXT,nonce TEXT,fingerprint TEXT,response TEXT,PRIMARY KEY(room,actor,nonce))',
    'CREATE INDEX IF NOT EXISTS history_idx ON events(room,actor,ts)',
    'CREATE TABLE IF NOT EXISTS jobs(room TEXT,ticket TEXT,data TEXT,due INTEGER,PRIMARY KEY(room,ticket))',
    'CREATE INDEX IF NOT EXISTS due_idx ON jobs(due) WHERE due IS NOT NULL'
  ].join(';'))
  const one = (sql,...args) => db.prepare(sql).get(...args)
  const all = (sql,...args) => db.prepare(sql).all(...args)
  const run = (sql,...args) => db.prepare(sql).run(...args)
  const tx = f => {
    db.exec('BEGIN IMMEDIATE')
    try {const x=f(); db.exec('COMMIT'); return x}
    catch (e) {db.exec('ROLLBACK'); throw e}
  }
  const roomInfo = room => one('SELECT * FROM rooms WHERE room=?',room)
  const member = (room,name) => one('SELECT * FROM members WHERE room=? AND name=? AND digest IS NOT NULL',room,name)
  const event = (room,id) => one('SELECT * FROM events WHERE room=? AND id=?',room,id)
  function add(room,actor,kind,body={},target=null,parent=null) {
    const {id}=one('UPDATE rooms SET version=version+1 WHERE room=? RETURNING version AS id',room)
    const root=parent ? event(room,parent).root : id
    run('INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?)',room,id,actor,kind,target,parent,root,JSON.stringify(body),Date.now())
    return id
  }
  function invite(room,name,role,caps=[],minutes=15,rotate=false) {
    check(typeof room==='string' && room.split('/').length===2 && room.split('/').every(valid) && valid(name))
    check(['agent','human'].includes(role) && labels(caps) && Number.isInteger(minutes) && minutes>=1 && minutes<=1440)
    return tx(()=>{
      run('INSERT OR IGNORE INTO rooms(room) VALUES(?)',room)
      const prev=one('SELECT * FROM members WHERE room=? AND name=?',room,name)
      check(!prev || (rotate && role===prev.role),409,'identity reserved, use rotate with same role')
      if (prev) run('UPDATE members SET digest=NULL,pub=NULL,seen=NULL WHERE room=? AND name=?',room,name)
      const code=secret(), until=Date.now()+minutes*60000
      run('INSERT OR REPLACE INTO invites VALUES(?,?,?,?,?,?)',room,name,role,JSON.stringify(caps),hash(code),until)
      add(room,'@admin',rotate?'rotate':'invite',{name,role,caps,until})
      return code
    })
  }
  function revoke(room,name) {
    return tx(()=>{
      const a=run('DELETE FROM invites WHERE room=? AND name=?',room,name)
      const b=run('UPDATE members SET digest=NULL,pub=NULL,seen=NULL WHERE room=? AND name=?',room,name)
      check(a.changes || b.changes,404,'unknown member')
      add(room,'@admin','revoke',{name})
    })
  }
  function joinRoom({code,pub=null}) {
    check(typeof code==='string' && code.length===43,401,'invalid invitation')
    const i=one('SELECT * FROM invites WHERE digest=? AND until>?',hash(code),Date.now())
    check(i,401,'invalid invitation')
    const {name,room,role,caps}=i
    if(pub!==null) {
      check(role==='agent' && label(pub,200))
      let key
      try {key=createPublicKey(pub)} catch {}
      check(key?.asymmetricKeyType==='ed25519' && key.export({type:'spki',format:'pem'})===pub)
    }
    const token=secret()
    run('INSERT OR REPLACE INTO members VALUES(?,?,?,?,?,?,?,?)',room,name,role,caps,hash(token),pub,'{}',Date.now())
    run('DELETE FROM invites WHERE digest=?',i.digest)
    add(room,'@admin','joined',{name,role})
    return {room,name,role,token}
  }
  function auth(digest) {
    const user=one('SELECT * FROM members WHERE digest=?',digest)
    check(user,401,'unauthorized')
    if(Date.now() - user.seen > 5000) run('UPDATE members SET seen=? WHERE digest=?',Date.now(),digest)
    return user
  }
  function state({room,name,role}) {
    const members=all('SELECT name,role,caps,profile,seen,digest IS NOT NULL AS enabled FROM members WHERE room=? ORDER BY name',room)
      .map(m=>({...m,caps:JSON.parse(m.caps),profile:JSON.parse(m.profile),online:!!m.enabled && Date.now()-m.seen<65000}))
    const jobs=all('SELECT data FROM jobs WHERE room=? ORDER BY ticket',room).map(j=>JSON.parse(j.data))
    return {...roomInfo(room),now:Date.now(),name,role,members,jobs}
  }
  function page({room,name},after,inbox=false,unread=false) {
    const sql='SELECT e.*, r.received, r.read FROM events e LEFT JOIN receipts r USING(room,id) WHERE e.room=? AND e.id>?'
      + (inbox?' AND target=? AND kind NOT IN (\'receipt\')':'') + (unread?' AND r.read IS NULL':'') + ' ORDER BY e.id LIMIT 100'
    const events=all(sql,room,after,...(inbox?[name]:[])).map(e=>({...e,body:JSON.parse(e.body)}))
    return {events,next:events.at(-1)?.id??after,paused:!!roomInfo(room).paused}
  }
  return {db,one,all,run,tx,roomInfo,member,event,add,invite,revoke,joinRoom,auth,state,page}
}
