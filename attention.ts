import type {State} from './types.ts'
// Read-only hints for a proactive check at a human-authorized milestone.
// Never execute a tool or send a message on a peer's behalf.
export function attention(state:State){
  if(state.paused)return {paused:true,items:[]}
  const items:Array<{priority:string,deadline?:number,reason:string,ticket:string}>=[]
  const me=state.members.find(m=>m.name===state.name)
  if(!me)throw Error('missing self')
  const available=['available','review'].includes(me.profile.status)
  for(const j of state.jobs){
    if(['done','cancelled'].includes(j.status))continue
    const base={ticket:j.ticket,rev:j.rev,priority:j.priority,owner:j.owner}
    const add=(reason:string,info:object={})=>items.push({...base,reason,...info})
    const active=j.requests.filter(r=>['pending','accepted'].includes(r.status))
    if(j.plan?.state==='pending' && j.plan.to===me.name)add('review plan',{deadline:j.plan.deadline})
    if(j.owner===me.name){
      if(j.plan && ['diverged','revise'].includes(j.plan.state))add('review decision needed')
      if(j.status==='blocked')add('blocked, escalate to human')
      if(j.requests.some(r=>r.status==='expired') && !active.length)add('check expired request before retry')
      const depends=j.depends.filter(t=>state.jobs.find(row=>row.ticket===t)?.status!=='done')
      if(depends.length)add('waiting for dependencies',{depends})
    }else if(available && j.status==='blocked' && !active.length && !j.requests.some(r=>r.to===me.name && r.status==='declined')){
      add('consider offering help, ask first',{declaredCapabilities:me.caps})
    }
    for(const r of active){
      const info={request:r.id,kind:r.kind,deadline:r.deadline}
      if(r.to===me.name)add(r.status==='pending'?'accept or decline':'report with evidence',info)
      else if(j.owner===me.name && r.deadline-state.now<=300000)add('due within five minutes',info)
    }
  }
  items.sort((a,b)=>Number(b.priority==='urgent')-Number(a.priority==='urgent') || (a.deadline??Infinity)-(b.deadline??Infinity))
  return {paused:false,items:items.slice(0,20),remaining:Math.max(0,items.length-20)}
}
