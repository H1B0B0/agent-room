// Private, process-scoped reader. It is not a member and cannot use /act.
import {randomBytes,timingSafeEqual} from 'node:crypto'
import {writeFileSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {check,hash} from './store.ts'
import type {PeerRoom} from './duo/peer.ts'
import type {Input} from './types.ts'

export function viewer(home:string,origin:string,room:string){
  const token=randomBytes(32).toString('base64url')
  const digest=Buffer.from(hash(token),'hex')
  const file=join(home,'preview-'+randomBytes(6).toString('hex')+'.private')
  writeFileSync(file,JSON.stringify({role:'duo-view',room,origin,token}),{flag:'wx',mode:0o600})
  let active=true
  return {
    file,
    accepts(header?:string){
      const value=header?.match(/^Viewer ([a-z0-9_-]{43})$/i)?.[1]
      return active&&!!value&&timingSafeEqual(digest,Buffer.from(hash(value),'hex'))
    },
    close(){
      if(!active)return
      active=false
      try{unlinkSync(file)}catch{/* A manually removed file is already invalid. */}
    }
  }
}

type Item={id:number,ts:number,actor:string,kind:string,body:string,root:number,parent:number|null,
  received:number|null,read:number|null,delivered:number}
const id=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0
const pageSize=40
export function preview(peer:PeerRoom,b:Input){
  if(Object.hasOwn(b,'plugins')){
    const digest=b.plugins
    check(Object.keys(b).length===1&&typeof digest==='string'&&(digest===''||/^[a-f0-9]{64}$/.test(digest)))
    return peer.store.tx(()=>peer.plugins.dashboard(peer.online,digest))
  }
  const {before=0,after=0,query='',thread=0,track=[],watch=null}=b
  check(Object.keys(b).every(k=>['before','after','query','thread','track','watch'].includes(k)))
  check((watch===null||id(watch))&&id(before)&&id(after)&&id(thread)&&!(before&&after))
  check(typeof query==='string'&&query.length<=160&&Array.isArray(track)&&track.length<=400&&track.every(id))
  const s=peer.store,room=peer.room
  const filter=query.trim().toLowerCase()
  const sql=`SELECT e.id,e.actor,e.kind,e.body,e.root,e.parent,e.ts,r.received,r.read,l.delivered
    FROM events e JOIN links l ON e.id=l.id LEFT JOIN receipts r ON r.room=e.room AND r.id=e.id
    WHERE e.room=? AND (?=0 OR e.root=?) AND (?='' OR instr(lower(e.actor||' '||e.kind||' '||e.body),?)>0)
    AND e.id ${after?'>':'<'} ? ORDER BY e.id ${after?'ASC':'DESC'} LIMIT 41`
  const rows=s.all<Item>(sql,room,thread,thread,filter,filter,after||before||Number.MAX_SAFE_INTEGER)
  const more=rows.length>pageSize
  if(more)rows.pop()
  if(!after)rows.reverse()
  const items=rows.map(r=>({...r,body:JSON.parse(r.body)}))
  const updates=track.length?s.all(`SELECT e.id,r.received,r.read,l.delivered
    FROM events e JOIN links l ON e.id=l.id LEFT JOIN receipts r ON r.room=e.room AND r.id=e.id
    WHERE e.room=? AND e.id IN (SELECT value FROM json_each(?))`,room,JSON.stringify(track)):[]
  const last=s.roomInfo(room).version
  const next=more&&after?items.at(-1)!.id:last
  const notice=watch!==null?peer.notices(watch):{next:last,relevant:false}
  return {workspace:peer.space.view(peer.online),monitor:peer.watch.status(),items,updates,more,next,notice,me:peer.me,labels:peer.labels(),online:peer.online}
}
