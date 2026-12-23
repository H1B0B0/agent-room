import {check,valid,label,hash} from './store.ts'
import {coordinate} from './work.ts'
import type {Store,Member,Input} from './types.ts'

function canonical(x:unknown):unknown {
  if(Array.isArray(x))return x.map(canonical)
  if(x && typeof x==='object')return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical((x as Input)[k])]))
  return x
}
const isID=(id:unknown):id is number=>typeof id==='number' && Number.isSafeInteger(id) && id>0

export function act(s:Store,user:Member,b:Input) {
  const {name,room,role}=user, policy=s.roomInfo(room)
  const {op,nonce}=b
  check(valid(op) && typeof nonce==='string' && /^[a-zA-Z0-9_-]{8,96}$/.test(nonce))
  check(!['sender','actor','room','role','project','token'].some(k=>Object.hasOwn(b,k)),400,'identity and room are server-assigned')
  const fp=hash(JSON.stringify(canonical(b)))
  const prev=s.one<{fingerprint:string,response:string}>('SELECT * FROM ops WHERE room=? AND actor=? AND nonce=?',room,name,nonce)
  if(prev) {
    check(prev.fingerprint===fp,409,'operation key reused')
    return {...JSON.parse(prev.response),duplicate:true}
  }
  const human=role==='human'
  if(['control','approve','remove_agent'].includes(op))check(human,403,'human control only')
  if(!['control','remove_agent','received','read'].includes(op)) {
    check(!policy.paused || human && ['cancel','drop'].includes(op),423,'room paused')
    const count=s.one<{n:number}>('SELECT count(*) n FROM events WHERE room=? AND actor=? AND ts>? AND kind!=?',room,name,Date.now()-60000,'receipt')
    check(count && count.n<policy.burst,429,'per-minute event limit')
  }
  let result:object
  if(op==='approve'){
    result=s.approve(room,b.name,b.fingerprint,b.caps??[],name)
  } else if(op==='remove_agent'){
    result=s.remove(room,b.name,name)
  } else if(op==='control') {
    const {paused=!!policy.paused,burst=policy.burst,depth=policy.depth,rounds=policy.rounds}=b
    check(typeof paused==='boolean' && isID(burst) && isID(depth) && isID(rounds) && burst<=120 && depth<=30 && rounds<=4)
    s.run('UPDATE rooms SET paused=?,burst=?,depth=?,rounds=? WHERE room=?',+paused,burst,depth,rounds,room)
    result={id:s.add(room,name,op,{paused,burst,depth,rounds})}
  } else if(op==='profile') {
    const profile:Record<string,string>={}
    for(const k of ['client','model','machine','expertise','pace','focus']) {
      const value=b[k]
      if(value!==undefined){check(label(value,100));profile[k]=value}
    }
    check(typeof b.status==='string' && ['available','working','blocked','review'].includes(b.status))
    profile.status=b.status
    s.run('UPDATE members SET profile=? WHERE room=? AND name=?',JSON.stringify(profile),room,name)
    result={id:s.add(room,name,op,profile)}
  } else if(op==='message') {
    const {text,to=null,parent=null,kind='chat',ticket=null}=b
    check(label(text,5000) && typeof kind==='string' && ['chat','question','reply','decision','status'].includes(kind))
    if(to!==null)check(valid(to) && to!==name && s.member(room,to),404,'recipient unavailable')
    if(ticket!==null)check(valid(ticket) && s.one('SELECT 1 FROM jobs WHERE room=? AND ticket=?',room,ticket),404,'unknown ticket')
    if(parent!==null){
      check(isID(parent),404,'unknown parent')
      const p=s.event(room,parent)
      check(p && !['receipt','invite','joined','revoke','approve','renew','rotate','profile','control'].includes(p.kind),404,'unknown parent')
      const count=s.one<{n:number}>('SELECT count(*) n FROM events WHERE room=? AND root=? AND kind=?',room,p.root,'message')
      check(count && count.n<policy.depth,409,'thread budget reached')
      if(kind==='reply')check(to===p.actor && (!p.target || p.target===name),409,'reply to its author')
    } else check(kind!=='reply')
    result={id:s.add(room,name,op,{text,kind,ticket},to,parent)}
  } else if(op==='received'||op==='read') {
    const {ids}=b
    check(Array.isArray(ids) && ids.length>0 && ids.length<=100 && ids.every(isID))
    const changed:number[]=[]
    for(const id of new Set(ids)){
      const e=s.event(room,id)
      check(e && e.target===name,404,'unknown delivery')
      const row=s.one<{received:number,read:number|null}>('SELECT * FROM receipts WHERE room=? AND id=?',room,id)
      if(row?.[op])continue
      const now=Date.now()
      s.run('INSERT OR REPLACE INTO receipts VALUES(?,?,?,?)',room,id,row?.received??now,op==='read'?now:null)
      changed.push(id)
    }
    result=changed.length?{changed,id:s.add(room,name,'receipt',{state:op,ids:changed})}:{changed}
  } else result=coordinate(s,user,b)
  s.run('INSERT INTO ops VALUES(?,?,?,?,?)',room,name,nonce,fp,JSON.stringify(result))
  return result
}
