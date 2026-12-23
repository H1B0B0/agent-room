import type {Store, DbTask,Member,Job,WorkRequest,GitOffer,Input} from './types.ts'
import {verify} from 'node:crypto'
import {check,valid,label,labels} from './store.ts'
import {assertion} from './assertion.ts'

const live=(r:WorkRequest)=>['pending','accepted'].includes(r.status)
const get=(s:Store,room:string,ticket:string):Job|undefined=>{
  const row=s.one<DbTask>('SELECT data FROM jobs WHERE room=? AND ticket=?',room,ticket)
  return row && JSON.parse(row.data)
}
function save(s:Store,room:string,j:Job) {
  j.rev++
  const due=j.requests.filter(live).map(r=>r.deadline)
  if(j.plan?.state==='pending')due.push(j.plan.deadline)
  s.run('INSERT OR REPLACE INTO jobs(room,ticket,data,due) VALUES(?,?,?,?)',room,j.ticket,JSON.stringify(j),due.length?Math.min(...due):null)
}
function audit(s:Store,room:string,j:Job,actor:string,kind:string,body:object,to:string|null=null,parent:number|null=null) {
  const id=s.add(room,actor,kind,{ticket:j.ticket,rev:j.rev+1,...body},to,parent)
  save(s,room,j)
  return {id,ticket:j.ticket,rev:j.rev,owner:j.owner}
}
export function expire(s:Store) {
  const now=Date.now()
  if(!s.one('SELECT 1 FROM jobs WHERE due<=? LIMIT 1',now))return
  s.tx(()=>{
    for(const {room,data} of s.all<DbTask>('SELECT room,data FROM jobs WHERE due<=?',now)){
      const j:Job=JSON.parse(data)
      if(j.plan?.state==='pending' && j.plan.deadline<=now) {
        j.plan.state='diverged'
        j.plan.reason='review timeout'
        audit(s,room,j,'@relay','escalation',{reason:'review timeout'},j.owner,j.plan.id)
      }
      for(const r of j.requests) if(live(r) && r.deadline<=now) {
        r.status='expired'
        if(r.kind==='test')j.hardware={owner:r.to,status:'expired'}
        audit(s,room,j,'@relay','escalation',{reason:'request expired',request:r.id},j.owner,r.id)
      }
    }
  })
}
function gitDetails(input:unknown,s:Store,room:string):GitOffer {
  const g=input as Partial<GitOffer>
  check(g && typeof g==='object' && typeof g.sha==='string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(g.sha))
  const out:Partial<GitOffer>={sha:g.sha}
  for(const k of ['done','ref','changes','tested','remaining','next','blockers'] as const){
    check(label(g[k],600))
    out[k]=g[k]
  }
  check(g.test_owner===null || valid(g.test_owner) && s.member(room,g.test_owner))
  out.test_owner=g.test_owner
  return out as GitOffer
}
const safePath=(x:unknown)=>label(x,180) && !/[\\:*?\n]/.test(x) && x.split('/').every(p=>p && p!=='.' && p!=='..')
function conflict(ok:unknown,msg='invalid transition'):asserts ok {check(ok,409,msg)}
function auth(ok:unknown):asserts ok {check(ok,403,'not authorized')}
function deadline(d:unknown):asserts d is number {check(typeof d==='number' && Number.isSafeInteger(d) && d>Date.now() && d<=Date.now()+30*86400000)}

export function coordinate(s:Store,u:Member,b:Input) {
  const {name,room}=u, {op,ticket,to,kind}=b, human=u.role==='human'
  check(valid(ticket) && typeof op==='string')
  const j=get(s,room,ticket)
  const recipient=(target:string)=>{
    const peer=target!==name && s.member(room,target)
    check(peer,404,'recipient unavailable')
    return peer
  }
  if(op==='claim'){
    conflict(!j,'ticket taken')
    const {title,files=[],depends=[],priority='normal'}=b
    check(label(title,160) && labels(files,safePath) && labels(depends) && (priority==='normal'||priority==='urgent'))
    check(depends.every(d=>{const job=get(s,room,d);return job && job.status!=='cancelled'}),404,'unknown ticket')
    const open=s.all<DbTask>('SELECT data FROM jobs WHERE room=?',room).map(r=>JSON.parse(r.data) as Job).filter(x=>!['done','cancelled'].includes(x.status))
    conflict(!open.some(x=>x.files.some(f=>files.includes(f))),'path already claimed')
    const job:Job={ticket,title,owner:name,files,depends,priority,status:'open',rev:0,requests:[],plan:null,hardware:null}
    return audit(s,room,job,name,op,{title,files,depends,priority,owner:name})
  }
  check(j,404,'unknown ticket')
  const record=(kind:string,body:object,target?:string,parent?:number)=>audit(s,room,j,name,kind,body,target,parent)
  conflict(b.rev===j.rev,'outdated ticket')
  conflict(!['done','cancelled'].includes(j.status))
  const owner=j.owner===name, policy=s.roomInfo(room)
  const free=()=>{
    conflict(j.depends.every(d=>get(s,room,d)?.status==='done'),'dependency open')
    if(j.plan)conflict(['approved','overridden'].includes(j.plan.state),'review pending')
  }
  if(op==='drop'){
    auth(human)
    check(label(b.reason))
    for(const r of j.requests.filter(live)) {
      r.status='cancelled'
      r.reason=b.reason
      s.add(room,name,'cancel',{ticket,request:r.id,reason:r.reason},r.to,r.id)
      if(r.kind==='test')j.hardware={owner:r.to,status:'cancelled'}
    }
    if(j.plan?.state==='pending')j.plan.state='cancelled'
    j.status='cancelled'
    j.note=b.reason
    return record(op,{reason:b.reason},j.owner)
  }
  if(op==='progress'||op==='finish') {
    auth(owner)
    check(label(b.note))
    if(op==='finish'){
      free()
      conflict(!j.requests.some(live),'request active')
      conflict(!j.hardware || j.hardware.status==='pass','hardware unresolved')
      check(label(b.proof))
      j.status='done'
      j.proof=b.proof
    }else{
      check(b.status==='working'||b.status==='blocked'||b.status==='review')
      if(b.status==='working')free()
      j.status=b.status
    }
    j.note=b.note
    return record(op,{status:j.status,note:j.note,proof:j.proof,escalated:j.status==='blocked'})
  }
  if(op==='plan'){
    auth(owner)
    check(valid(to))
    recipient(to)
    check(label(b.text))
    deadline(b.deadline)
    conflict(!j.plan || j.plan.state==='revise','decision required')
    const round=(j.plan?.round??0)+1
    conflict(round<=policy.rounds,'review budget reached')
    const parent=j.plan?.id
    const plan={to,text:b.text,deadline:b.deadline,round,state:'pending' as const}
    j.status='review'
    const id=s.add(room,name,op,{ticket,...plan},to,parent)
    j.plan={...plan,id}
    save(s,room,j)
    return {id,rev:j.rev,ticket}
  }
  if(op==='feedback'){
    auth(j.plan?.to===name)
    conflict(j.plan.state==='pending')
    check(typeof b.decision==='string' && ['approve','revise','disagree'].includes(b.decision) && label(b.reason))
    j.plan.reason=b.reason
    j.plan.state=b.decision==='approve'?'approved':
      b.decision==='revise' && j.plan.round<policy.rounds?'revise':'diverged'
    return record(op,{state:j.plan.state,reason:b.reason,round:j.plan.round},j.owner,j.plan.id)
  }
  if(op==='resolve'){
    auth(human)
    check(label(b.reason))
    conflict(j.plan && ['diverged','revise','pending'].includes(j.plan.state))
    j.plan.state='overridden'
    j.plan.resolution=b.reason
    return record(op,{reason:b.reason},j.owner,j.plan.id)
  }
  if(op==='request'){
    auth(owner)
    check(valid(to))
    const peer=recipient(to)
    check(kind==='help'||kind==='test'||kind==='review'||kind==='handoff')
    check(label(b.context,1000) && label(b.constraints,1000) && label(b.expected,1000))
    deadline(b.deadline)
    const capability=b.capability??null
    check(kind!=='test'||capability!==null)
    check(capability===null || valid(capability) && JSON.parse(peer.caps).includes(capability),422,'missing capability')
    conflict(!j.requests.some(r=>live(r) && (r.kind===kind || r.kind==='handoff' || kind==='handoff' && r.kind!=='test')),'request active')
    const r:Omit<WorkRequest,'id'>={kind,to,from:name,capability,context:b.context,constraints:b.constraints,
      expected:b.expected,deadline:b.deadline,status:'pending',priority:j.priority}
    if(kind==='handoff'){
      free()
      check(peer.pub,422,'recipient requires enrolled signing key')
      r.git=gitDetails(b.git,s,room)
      const hw=j.hardware?.owner
      if(hw) conflict(r.git.test_owner===hw,'test owner mismatch')
      if(!hw && r.git.test_owner) j.hardware={owner:r.git.test_owner,status:'unverified'}
    }
    if(kind==='test')j.hardware={owner:to,status:'requested'}
    const id=s.add(room,name,op,{ticket,...r},to)
    j.requests.push({...r,id})
    save(s,room,j)
    return {id,rev:j.rev,ticket}
  }
  check(['accept','decline','result','cancel','transfer'].includes(op))
  const r=j.requests.find(r=>r.id===b.request)
  check(r,404,'unknown request')
  conflict(live(r) && r.deadline>Date.now())
  const target=op==='cancel'?r.to:j.owner
  if(op==='cancel'||op==='decline'){
    auth(op==='cancel'?(human||owner):r.to===name)
    check(label(b.reason))
    conflict(op==='cancel'||r.status==='pending')
    r.reason=b.reason
    r.status=op==='cancel'?'cancelled':'declined'
    if(r.kind==='test')j.hardware={owner:r.to,status:r.status}
  }else{
    auth(r.to===name)
    if(op==='result'){
      conflict(r.status==='accepted' && r.kind!=='handoff')
      check(label(b.summary) && label(b.proof) && typeof b.outcome==='string' && ['pass','fail','inconclusive','provided'].includes(b.outcome))
      check(r.kind!=='test'||b.outcome!=='provided')
      Object.assign(r,{status:'completed',summary:b.summary,proof:b.proof,outcome:b.outcome})
      if(r.kind==='test')j.hardware={owner:name,status:b.outcome,proof:b.proof}
    }else{
      conflict(r.status==='pending')
      check(!r.capability||JSON.parse(u.caps).includes(r.capability),422,'missing capability')
      conflict(j.owner===r.from)
      if(r.kind==='handoff'){
        free()
        check(op==='transfer' && u.pub && r.git && label(b.signature,180) &&
          verify(null,assertion(room,j,r),u.pub,Buffer.from(b.signature,'base64url')),403,'local Git confirmation required')
        j.owner=name
        r.status='transferred'
      }else{
        check(op==='accept')
        r.status='accepted'
        if(r.kind==='test')j.hardware={owner:name,status:'accepted'}
      }
    }
  }
  return record(op,{request:r.id,kind:r.kind,status:r.status,owner:j.owner,reason:r.reason,
    outcome:r.outcome,summary:r.summary,proof:r.proof,sha:r.git?.sha},target,r.id)
}
