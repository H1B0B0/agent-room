import {check,valid,label,labels,hash} from './store.mjs'
import {coordinate} from './work.mjs'

const canonical=x=>Array.isArray(x)?x.map(canonical):x && typeof x==='object'
  ? Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])) : x
const exists=(s,room,to,me)=>check(valid(to) && to!==me && s.member(room,to),404,'recipient unavailable')
const isID=id=>Number.isSafeInteger(id) && id>0

export function act(s,user,b) {
  const {name,room,role}=user, policy=s.roomInfo(room)
  const {op,nonce}=b
  check(valid(op) && typeof nonce==='string' && /^[a-zA-Z0-9_-]{8,96}$/.test(nonce))
  const fp=hash(JSON.stringify(canonical(b)))
  const prev=s.one('SELECT * FROM ops WHERE room=? AND actor=? AND nonce=?',room,name,nonce)
  if(prev) {
    check(prev.fingerprint===fp,409,'operation key reused')
    return {...JSON.parse(prev.response),duplicate:true}
  }
  const human=role==='human'
  if (op==='control') check(human,403,'human control only')
  else if (!['received','read'].includes(op)) {
    check(!policy.paused || human && ['cancel','drop'].includes(op),423,'room paused')
    check(s.one('SELECT count(*) n FROM events WHERE room=? AND actor=? AND ts>? AND kind!=?',room,name,Date.now()-60000,'receipt').n < policy.burst,429,'per-minute event limit')
  }
  let result
  if(op==='control') {
    const {paused=!!policy.paused,burst=policy.burst,depth=policy.depth,rounds=policy.rounds}=b
    check(typeof paused==='boolean' && [burst,depth,rounds].every(Number.isInteger) && burst>=1 && burst<=120 && depth>=1 && depth<=30 && rounds>=1 && rounds<=4)
    s.run('UPDATE rooms SET paused=?,burst=?,depth=?,rounds=? WHERE room=?',+paused,burst,depth,rounds,room)
    result={id:s.add(room,name,op,{paused,burst,depth,rounds})}
  } else if(op==='profile') {
    const profile={}
    for(const k of ['client','model','machine','expertise','pace','focus']) {
      if(b[k]!==undefined){check(label(b[k],100));profile[k]=b[k]}
    }
    check(['available','working','blocked','review'].includes(b.status))
    profile.status=b.status
    s.run('UPDATE members SET profile=? WHERE room=? AND name=?',JSON.stringify(profile),room,name)
    result={id:s.add(room,name,op,profile)}
  } else if(op==='message') {
    const {text,to=null,parent=null,kind='chat',ticket=null}=b
    check(label(text,5000) && ['chat','question','reply','decision','status'].includes(kind))
    if(to!==null) exists(s,room,to,name)
    if(ticket!==null) check(valid(ticket) && s.one('SELECT 1 FROM jobs WHERE room=? AND ticket=?',room,ticket),404,'unknown ticket')
    if(parent!==null){
      const p=isID(parent) && s.event(room,parent)
      check(p && !['receipt','invite','joined','revoke','rotate','profile','control'].includes(p.kind),404,'unknown parent')
      check(s.one('SELECT count(*) n FROM events WHERE room=? AND root=? AND kind=?',room,p.root,'message').n<policy.depth,409,'thread budget reached')
      if(kind==='reply') check(to===p.actor && (!p.target || p.target===name),409,'reply to its author')
    } else check(kind!=='reply')
    result={id:s.add(room,name,op,{text,kind,ticket},to,parent)}
  } else if(op==='received'||op==='read') {
    const {ids}=b
    check(Array.isArray(ids) && ids.length>0 && ids.length<=100 && ids.every(isID))
    const changed=[]
    for(const id of new Set(ids)){
      const e=s.event(room,id)
      check(e && e.target===name,404,'unknown delivery')
      const row=s.one('SELECT * FROM receipts WHERE room=? AND id=?',room,id)
      if(row?.[op]) continue
      const now=Date.now()
      s.run('INSERT OR REPLACE INTO receipts VALUES(?,?,?,?)',room,id,row?.received??now,op==='read'?now:null)
      changed.push(id)
    }
    result={changed}
    if(changed.length) result.id=s.add(room,name,'receipt',{state:op,ids:changed})
  } else result=coordinate(s,user,b)
  s.run('INSERT INTO ops VALUES(?,?,?,?,?)',room,name,nonce,fp,JSON.stringify(result))
  return result
}
