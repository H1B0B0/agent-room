import {randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import {isAbsolute} from 'node:path'
import {realpathSync,statSync} from 'node:fs'
import {uptime} from 'node:os'
import {check} from '../store.ts'
import {pointer} from '../notify.ts'
import {uuid} from './tasks.ts'
import type {Input,Store} from '../types.ts'
import type {PeerRoom} from './peer.ts'

type Watch={generation:string,target:string,bin:string,identity:string,pid:number,boot:number,
  beat:number,last:number,item:number,verified:number,failed:number}
const boot=()=>Date.now()-uptime()*1000
function identity(path:string){
  const st=statSync(path)
  check(st.isFile()&&(st.mode&0o111)&&!(st.mode&0o002),403,'Untrusted executable')
  return [st.dev,st.ino,st.size,st.mtimeMs].join('/')
}
function attached(row:Watch){
  if(row.pid<=1||Math.abs(boot()-row.boot)>60000)return false
  try{process.kill(row.pid,0);return true}catch{return false}
}
// Only local CLI commands can change the binding. Nothing here is an MCP tool.
export function binding(s:Store,room:string){
  s.db.exec(`CREATE TABLE IF NOT EXISTS local_watch(room TEXT PRIMARY KEY,generation TEXT,
    target TEXT,bin TEXT,identity TEXT,pid INTEGER,boot INTEGER,beat INTEGER,last INTEGER,
    item INTEGER,verified INTEGER,failed INTEGER);
    CREATE TABLE IF NOT EXISTS reply_policy(room TEXT PRIMARY KEY,generation TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS reply_wait(room TEXT,question INTEGER,generation TEXT NOT NULL,
      expires INTEGER NOT NULL,reply INTEGER,PRIMARY KEY(room,question),UNIQUE(room,reply))`)
  const read=()=>s.one<Watch>('SELECT * FROM local_watch WHERE room=?',room)
  const allowed=(generation:string)=>!!s.one('SELECT 1 FROM reply_policy WHERE room=? AND generation=?',room,generation)
  function clearReplies(){
    s.run('DELETE FROM reply_policy WHERE room=?',room)
    s.run('DELETE FROM reply_wait WHERE room=?',room)
  }
  function replies(on:boolean){
    s.tx(()=>{
      if(!on)return clearReplies()
      const row=read()
      check(row&&!row.failed,409,'Enable the resident listener first')
      s.run('INSERT OR REPLACE INTO reply_policy VALUES(?,?)',room,row.generation)
    })
  }
  // Called inside the send transaction, before the question can go on the wire.
  function expect(question:number){
    const row=read()
    check(row&&status().armed&&allowed(row.generation)&&!s.roomInfo(room).paused,403,'reply alerts not armed')
    const now=Date.now()
    prune(0,now)
    s.run('INSERT INTO reply_wait VALUES(?,?,?,?,NULL)',room,question,row.generation,now+86400000)
  }
  // Pin the first direct reply at ingestion, even when read before dispatch.
  // A retry, later reply or re-registration must never resurrect a spent wait.
  function match(question:number,reply:number){
    s.run(`UPDATE reply_wait SET reply=? WHERE room=? AND question=? AND reply IS NULL
      AND expires>? AND generation=(SELECT generation FROM local_watch WHERE room=?)`,reply,room,question,Date.now(),room)
  }
  function expected(reply:number){
    return !!s.one(`SELECT 1 FROM reply_wait JOIN reply_policy USING(room,generation)
      JOIN local_watch USING(room,generation) WHERE room=? AND reply=? AND expires>?`,room,reply,Date.now())
  }
  function prune(cursor:number,now=Date.now()){
    s.run('DELETE FROM reply_wait WHERE room=? AND (expires<=? OR reply<=?)',room,now,cursor)
  }
  function status(){
    const r=read(),age=r?Date.now()-r.beat:Infinity
    const active=!!r&&age>=0&&age<8000&&!r.failed
    const armed=active&&!!r&&attached(r)
    return {enabled:!!r,replies:!!r&&allowed(r.generation),active,heartbeat:r?.beat||null,armed,
      verified:armed&&!!r?.verified,failed:!!r?.failed,lastAttempt:r?.last||null}
  }
  function enable(target:string,path:string){
    check(uuid(target)&&isAbsolute(path),400,'Expected a thread UUID and absolute executable path')
    const bin=realpathSync(path)
    check(!read(),409,'Disable the current watcher first')
    s.run('INSERT INTO local_watch VALUES(?,?,?,?,?,0,0,0,0,0,0,0)',room,randomUUID(),target,bin,identity(bin))
  }
  function hook(input:Input,project:string){
    const row=read()
    if(!row||input.session_id!==row.target)return
    if(input.hook_event_name==='SessionEnd'){
      s.run('UPDATE local_watch SET pid=0,verified=0 WHERE generation=?',row.generation)
    }else if(input.hook_event_name==='SessionStart'&&input.cwd===project&&
      ['startup','resume'].includes(String(input.source))&&process.ppid>1){
      s.run('UPDATE local_watch SET pid=?,boot=?,verified=0,item=0 WHERE generation=?',
        process.ppid,boot(),row.generation)
    }
  }
  // Evidence of a real Desktop turn must be independently witnessed by the
  // owner. Never infer it from an exit status, an MCP client name or a timer.
  function confirm(target:string,id:number){
    const row=read()
    check(row&&row.target===target&&row.item===id&&id>0&&status().armed,409,'No matching active signal')
    const proof=s.one(`SELECT 1 FROM events q JOIN receipts r USING(room,id)
      JOIN events a ON a.room=q.room AND a.parent=q.id AND a.actor=q.target
      JOIN links l ON l.id=a.id AND l.delivered=1
      WHERE q.room=? AND q.id=? AND q.kind='message' AND r.received>=? AND r.read>=r.received
      AND a.kind='message' AND json_extract(a.body,'$.kind')='reply' AND a.ts>=r.read`,room,id,row.last)
    check(proof,409,'Receipt, read and stored reply required')
    s.run('UPDATE local_watch SET verified=1 WHERE generation=?',row.generation)
  }
  const off=()=>s.tx(()=>{
    clearReplies()
    s.run('DELETE FROM local_watch WHERE room=?',room)
  })
  return {read,status,enable,hook,confirm,off,replies,expect,match,expected,prune}
}

// The resident process owns the HTTP port. Incoming frames signal it directly.
// Heartbeats also recover changes made by a local hook, wake or restart.
export function listen(peer:PeerRoom){
  const {store:s,room}=peer,watch=peer.watch
  let timer:ReturnType<typeof setTimeout>|undefined,closed=false,busy=false
  let stopChild:(()=>void)|undefined
  function eligible(row:Watch){
    return !row.failed&&attached(row)&&!!s.member(room,peer.me)&&!s.roomInfo(room).paused&&
      (peer.me==='Peer_B'||!!s.one("SELECT 1 FROM devices WHERE status='approved' AND deadline>?",Date.now()))
  }
  function failed(generation:string){
    if(!closed)s.run('UPDATE local_watch SET failed=1,verified=0,beat=0 WHERE generation=?',generation)
  }
  function dispatch(){
    timer=undefined
    if(closed||busy)return
    const row=watch.read()
    const rowReady=()=>!!row&&eligible(row)&&Date.now()-row.last>=10000
    if(!row)return
    try{
      if(!rowReady())return
      check(row.identity===identity(row.bin))
      const claimed=s.tx(()=>{
        const live=watch.read()
        if(!live||live.generation!==row.generation||!eligible(live))return false
        const cursor=s.one<{cursor:number}>('SELECT cursor FROM duo_notice WHERE room=?',room)?.cursor??0
        const batch=peer.notices(cursor,true)
        if(batch.next>cursor)s.run('INSERT OR REPLACE INTO duo_notice VALUES(?,?)',room,batch.next)
        watch.prune(batch.next)
        if(!batch.item)return false
        // Commit before dispatch. A lost or ambiguous outcome cannot replay.
        s.run('UPDATE local_watch SET last=?,item=? WHERE generation=?',Date.now(),batch.item,row.generation)
        return true
      })
      if(!claimed)return
      const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>['HOME','PATH','LANG','TMPDIR','USER','LOGNAME'].includes(k)))
      const child=spawn(row.bin,['queue','--thread',row.target,'--message',pointer+' Check the local Agent Room inbox. Notice '+randomUUID()],
        {shell:false,env,timeout:15000,stdio:['ignore','ignore','pipe']})
      busy=true
      stopChild=()=>child.kill()
      let warning=false
      child.stderr.on('data',()=>{warning=true})
      child.once('error',()=>{warning=true})
      child.once('close',code=>{
        stopChild=undefined
        busy=false
        if(code!==0||warning)failed(row.generation)
      })
    }catch{failed(row.generation)}
  }
  function schedule(){
    if(!closed&&!busy&&!timer)timer=setTimeout(dispatch,500)
  }
  function pulse(){
    const row=watch.read()
    if(!row||row.failed){stopChild?.();return}
    if(peer.me==='Peer_A'&&s.one("SELECT 1 FROM devices WHERE status='retired'")){
      watch.off();stopChild?.();return
    }
    s.run('UPDATE local_watch SET beat=? WHERE generation=?',Date.now(),row.generation)
    if(!eligible(row)){stopChild?.();return}
    const after=s.one<{cursor:number}>('SELECT cursor FROM duo_notice WHERE room=?',room)?.cursor??0
    if(s.roomInfo(room).version>after)schedule()
  }
  peer.onIncoming=schedule
  const tick=()=>{try{pulse()}catch{stopChild?.()}}
  tick()
  const interval=setInterval(tick,2000)
  return ()=>{
    closed=true
    peer.onIncoming=undefined
    clearInterval(interval)
    clearTimeout(timer)
    stopChild?.()
    s.run('UPDATE local_watch SET beat=0 WHERE room=?',room)
  }
}
