import type {Store} from '../types.ts'
import {check} from '../store.ts'
import {hash,validFingerprint} from '../pairing.ts'

export const roomName=(host:string)=>'duo/'+hash(host).slice(0,20)
export const verification=(host:string,guest:string)=>
  hash(JSON.stringify(['agent-room/duo/1',host,guest])).slice(0,16)
type Device={id:string,code:string,status:'waiting'|'approved'|'blocked'|'retired',deadline:number}

// Consent is pinned to the two transport public keys. There is deliberately
// no token, endpoint, port or command to copy from one machine to another.
export function admissions(s:Store,host:string){
  check(validFingerprint(host))
  s.db.exec("CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY,code TEXT UNIQUE,status TEXT,deadline INTEGER)")
  const find=(id:string)=>s.one<Device>('SELECT * FROM devices WHERE id=?',id)
  const approved=()=>s.one<Device>("SELECT * FROM devices WHERE status='approved'")
  function knock(id:string){
    check(validFingerprint(id)&&id!==host)
    return s.tx(()=>{
      const now=Date.now(),prev=find(id)
      if(prev?.status==='blocked'||s.one("SELECT 1 FROM devices WHERE status='retired'"))return 'blocked'
      const active=approved()
      if(active)return active.id===id&&active.deadline>now?'approved':'blocked'
      if(prev&&prev.deadline>now)return 'waiting'
      s.run("DELETE FROM devices WHERE status='waiting' AND deadline<=?",now)
      const pending=s.one<{n:number}>("SELECT count(*) n FROM devices WHERE status='waiting'")
      check(pending && pending.n<16,429,'approval queue full')
      s.run("INSERT INTO devices VALUES(?,?,'waiting',?)",id,verification(host,id),now+600000)
      return 'waiting'
    })
  }
  function decide(command:'allow'|'revoke',code:string){
    check(/^[0-9a-f]{16}$/.test(code))
    return s.tx(()=>{
      const row=s.one<Device>('SELECT * FROM devices WHERE code=?',code)
      check(row && row.status!=='blocked' && row.status!=='retired',404,'No such request')
      if(command==='allow'){
        check(!approved()&&row.status==='waiting'&&row.deadline>Date.now(),409,'Request expired or already handled')
        // One counterpart for the lifetime of this history. A new teammate
        // belongs in a separate room, without the previous conversation.
        check(!s.one("SELECT 1 FROM devices WHERE status='retired'"),409,'Use a new room')
        s.run("UPDATE devices SET status='approved',deadline=? WHERE code=?",Date.now()+30*86400000,code)
        s.run("DELETE FROM devices WHERE status='waiting'")
      }else s.run("UPDATE devices SET status=? WHERE code=?",row.status==='approved'?'retired':'blocked',code)
    })
  }
  const trusted=(id:string)=>{const a=approved();return a?.id===id && a.deadline>Date.now()}
  const list=()=>s.all<Device>("SELECT * FROM devices WHERE status='approved' OR (status='waiting' AND deadline>?)",Date.now())
  return {knock,decide,trusted,list}
}
