import type {Store,Input} from '../types.ts'
import {check,label,hash} from '../store.ts'

export const operations=['request','accept','decline','cancel','progress','result']
export const uuid=(v:unknown):v is string=>typeof v==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
type RecordRow={wire:string,id:number,actor:string,kind:string,body:string,delivered:number,nonce:string|null,fp:string|null}
type Change={op:string,task:string,rev?:string,objective?:string,scope?:string,deliverable?:string,
  deadline?:number,status?:string,note?:string,reason?:string,summary?:string,proof?:string}
export function normalize(b:Input,wire:string):Change {
  const {op,task,rev,objective,scope,deliverable,deadline,status,note,reason,summary,proof}=b
  check(typeof op==='string'&&operations.includes(op))
  const fields=(...names:string[])=>check(Object.keys(b).every(k=>['op','task','rev',...names].includes(k)))
  if(op==='request'){
    fields('objective','scope','deliverable','deadline')
    check((task===undefined||task===wire)&&rev===undefined)
    check(label(objective,1000)&&label(scope,1000)&&label(deliverable,1000))
    check(deadline===undefined||(typeof deadline==='number'&&Number.isSafeInteger(deadline)&&deadline>0&&deadline<8640000000000000))
    return {op,task:wire,objective,scope,deliverable,deadline}
  }
  check(uuid(task)&&uuid(rev))
  if(op==='accept'){fields();return {op,task,rev}}
  if(op==='decline'||op==='cancel'){
    fields('reason');check(label(reason,1500))
    return {op,task,rev,reason}
  }
  if(op==='progress'){
    fields('note','status');check(label(note,1800)&&(status==='working'||status==='blocked'))
    return {op,task,rev,status,note}
  }
  fields('summary','proof');check(label(summary,1800)&&label(proof,3000))
  return {op,task,rev,summary,proof}
}
const status=(row:RecordRow):string=>{
  if(row.kind==='progress')return JSON.parse(row.body).status
  return ({request:'pending',accept:'accepted',decline:'declined',cancel:'cancelled',result:'completed'} as Record<string,string>)[row.kind]
}
const terminal=(value:string)=>['completed','declined','cancelled'].includes(value)

export function taskLog(s:Store,room:string,me:string,them:string){
  s.db.exec('CREATE TABLE IF NOT EXISTS task_steps(wire TEXT PRIMARY KEY,task TEXT NOT NULL); CREATE INDEX IF NOT EXISTS task_chain ON task_steps(task)')
  const sql=`SELECT l.*, e.actor,e.kind,e.body FROM task_steps t JOIN links l ON t.wire=l.wire
    JOIN events e ON e.id=l.id AND e.room=?`
  const chain=(task:string)=>s.all<RecordRow>(sql+' WHERE t.task=? AND l.delivered=1 ORDER BY l.id',room,task)
  // Only the assignee writes work steps. Cancellation by the requester wins
  // a race with any unseen work step. A known terminal state is immutable.
  const current=(rows:RecordRow[])=>rows.find(r=>r.kind==='cancel')??rows.at(-1)!
  function list(){
    const roots=s.all<RecordRow>(sql+" WHERE e.kind='request' AND l.delivered=1 ORDER BY l.id DESC",room)
    return roots.map(first=>{
      const rows=chain(first.wire),last=current(rows)
      const task=JSON.parse(first.body),latest=JSON.parse(last.body)
      const phase=status(last)
      const expired=!terminal(phase)&&task.deadline!==undefined&&task.deadline<=Date.now()
      return {...task,...latest,task:first.wire,requestId:first.id,rev:last.wire,requester:first.actor,
        assignee:first.actor===me?them:me,status:expired?'expired':phase}
    })
  }
  function append(step:Change,wire:string,actor:string,nonce:string|null,fp:string){
    const outbound=actor===me
    const {op,task,rev,...data}=step
    const prior=chain(task)
    const now=Date.now()
    const n=s.one<{n:number}>('SELECT count(*) n FROM events WHERE room=? AND actor=? AND kind!=? AND ts>?',room,actor,'receipt',now-60000)
    check(n && n.n<s.roomInfo(room).burst,429,'per-minute event limit')
    if(outbound)check(!s.one('SELECT 1 FROM task_steps JOIN links USING(wire) WHERE task=? AND delivered=0',task),409,'confirmation pending')
    if(op==='request'){
      check(!prior.length && (!step.deadline||step.deadline>now),409,'invalid transition')
    }else{
      check(prior.length&&prior.length<250,409,'unknown or closed task')
      const last=current(prior),base=prior.find(r=>r.wire===rev)
      check(base&&!terminal(status(base)),409,'outdated task')
      const deadline=JSON.parse(prior[0].body).deadline
      check(!deadline||deadline>now,409,'task expired')
      if(op==='cancel'){
        check(prior[0].actor===actor,403,'not authorized')
        check(!outbound||last.wire===rev,409,'outdated task')
        check(!prior.some(r=>r.kind==='cancel'),409,'invalid transition')
      }else{
        check(prior[0].actor!==actor,403,'not authorized')
        check(last.wire===rev,409,'outdated task')
        check((op==='accept'||op==='decline')?status(last)==='pending':['accepted','working','blocked'].includes(status(last)),409,'invalid transition')
      }
    }
    const id=s.add(room,actor,op,{task,rev:wire,base:rev,...data},outbound?them:me,prior[0]?.id??null)
    s.run('INSERT INTO links VALUES(?,?,?,?,?)',wire,id,outbound?0:1,nonce,fp)
    s.run('INSERT INTO task_steps VALUES(?,?)',wire,task)
    return id
  }
  const pending=()=>s.all<{wire:string}>('SELECT wire FROM task_steps JOIN links USING(wire) WHERE delivered=0 AND nonce IS NOT NULL ORDER BY id LIMIT 16').map(r=>r.wire)
  function known(ids:unknown){
    check(Array.isArray(ids)&&ids.length<=16&&ids.every(uuid))
    return ids.filter(id=>s.one('SELECT 1 FROM task_steps JOIN links USING(wire) WHERE wire=? AND nonce IS NULL AND delivered=1',id))
  }
  function inbound(raw:unknown,wire:string){
    check(raw&&typeof raw==='object'&&!Array.isArray(raw))
    const step=normalize(raw as Input,wire)
    const fp=hash(JSON.stringify(step))
    const row=s.one<RecordRow>('SELECT * FROM links WHERE wire=?',wire)
    if(row){check(row.nonce===null&&row.fp===fp,409);return}
    return s.tx(()=>{
      // A valid dependent step proves that its sender persisted the missing
      // base. Roll back this inference if transition validation fails.
      const base=step.rev&&s.one<{wire:string}>(`SELECT wire FROM task_steps JOIN links USING(wire)
        WHERE wire=? AND task=? AND delivered=0 AND nonce IS NOT NULL`,step.rev,step.task)
      if(base)s.run('UPDATE links SET delivered=1 WHERE wire=?',base.wire)
      append(step,wire,them,null,fp)
      return base?base.wire:undefined
    })
  }
  return {list,pending,known,inbound,append}
}
