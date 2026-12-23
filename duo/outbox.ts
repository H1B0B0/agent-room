import {randomUUID} from 'node:crypto'
import type {Input,Store} from '../types.ts'
import {check,hash,label} from '../store.ts'
import {uuid} from './tasks.ts'

// Pending rows live in the sender's SQLite history. Only explicit plain chat
// and questions can be queued. A task, command, reply or notification cannot.
export const feature='outbox/1'
export function outbox(s:Store,room:string,me:string,them:string){
  s.db.exec('CREATE TABLE IF NOT EXISTS outbox_policy(room TEXT PRIMARY KEY,agreed INTEGER)')
  const policy=()=>s.one<{agreed:number}>('SELECT agreed FROM outbox_policy WHERE room=?',room)
  const enabled=()=>!!policy()
  function set(on:boolean){
    if(on)s.run('INSERT OR IGNORE INTO outbox_policy VALUES(?,0)',room)
    else s.tx(()=>{
      s.run('DELETE FROM outbox_policy WHERE room=?',room)
      // Never label an in-flight transmission as cancelled or delivered.
      s.run('UPDATE links SET delivered=CASE delivered WHEN 2 THEN -2 ELSE 0 END WHERE delivered IN (2,3)')
    })
  }
  const count=()=>s.one<{n:number}>('SELECT count(*) n FROM links WHERE delivered IN (2,3)')!.n
  const allowed=()=>!!policy()?.agreed&&(me==='Peer_B'||!!s.one("SELECT 1 FROM devices WHERE status='approved' AND deadline>?",Date.now()))
  const status=()=>({enabled:enabled(),agreed:allowed(),pending:count()})
  function enqueue(b:Input,limit:()=>void){
    const {nonce,text,kind='chat'}=b
    check(Object.keys(b).every(k=>['op','nonce','text','kind'].includes(k)))
    check(typeof nonce==='string'&&/^[a-zA-Z0-9_-]{8,96}$/.test(nonce)&&label(text,5000)&&(kind==='chat'||kind==='question'))
    const fp=hash(JSON.stringify(['queue_message',text,kind]))
    return s.tx(()=>{
      const prev=s.one<{id:number,fp:string,delivered:number}>('SELECT * FROM links WHERE nonce=?',nonce)
      if(prev){
        check(prev.fp===fp,409,'operation key reused')
        return {id:prev.id,duplicate:true,queued:prev.delivered>=2,delivered:prev.delivered===1}
      }
      check(allowed(),409,'outbox not negotiated')
      check(count()<100,429,'outbox full')
      limit()
      const id=s.add(room,me,'message',{text,kind},them)
      s.run('INSERT INTO links VALUES(?,?,2,?,?)',randomUUID(),id,nonce,fp)
      return {id,queued:true,delivered:false}
    })
  }
  function next(){
    if(!allowed())return
    return s.one<{wire:string}>('SELECT wire FROM links WHERE delivered IN (2,3) ORDER BY id LIMIT 1')?.wire
  }
  function has(wire:unknown){
    check(uuid(wire))
    return !!s.one(`SELECT 1 FROM links l JOIN events e ON e.id=l.id WHERE l.wire=? AND
      e.room=? AND e.actor=? AND e.kind='message' AND l.nonce IS NULL`,wire,room,them)
  }
  // Each fresh heartbeat inspects at most one ID. If its ACK was lost and
  // the receiver already has it, resolve locally without resending content.
  function reconcile(common:boolean,wire:string|undefined,known:unknown){
    const current=policy()
    if(!current)return
    if(!!current.agreed!==common)s.run('UPDATE outbox_policy SET agreed=? WHERE room=?',Number(common),room)
    if(!common||!wire||typeof known!=='boolean'||!s.member(room,me)||wire!==next())return
    if(known){
      s.run('UPDATE links SET delivered=1 WHERE wire=? AND delivered IN (2,3)',wire)
      return
    }
    const row=s.one<{body:string}>(`SELECT e.body FROM events e JOIN links l ON l.id=e.id
      WHERE e.room=? AND e.actor=? AND e.kind='message' AND l.wire=? AND l.delivered IN (2,3)`,room,me,wire)
    if(!row)return
    const {text,kind}=JSON.parse(row.body)
    if(!s.run('UPDATE links SET delivered=3 WHERE wire=? AND delivered IN (2,3)',wire).changes)return
    return {kind:'message',durable:true,id:wire,text,format:kind}
  }
  return {set,enabled,status,enqueue,next,has,reconcile}
}
