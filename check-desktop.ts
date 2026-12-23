import type {State,RoomEvent,Page} from './types.ts'
import {profile,api} from './client.ts'
import {randomBytes} from 'node:crypto'

const [file,a,b,run]=process.argv.slice(2)
try{
  const valid=(x:unknown)=>typeof x==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(x)
  if(!valid(a)||!valid(b)||a===b||run && !/^[a-f0-9]{12}$/.test(run))throw Error()
  const p=profile(file)
  const state=await api<State>(p,'/state')
  if(state.role!=='human' || ![a,b].every(name=>state.members.some(m=>m.enabled && m.name===name && m.role==='agent')))throw Error()
  const tag=run||randomBytes(6).toString('hex')
  const rows:RoomEvent[]=[]
  if(run){
    let after=0
    for(let i=0;i<100;i++){
      const page=await api<Page>(p,'/events?after='+after)
      rows.push(...page.events)
      if(page.events.length<100)break
      if(i===99)throw Error()
      after=page.next
    }
  }
  for(const [from,to,suffix] of [[a,b,'A'],[b,a,'B']]){
    const marker='AR-'+tag+'-'+suffix
    if(!run){
      console.log(from+' → '+to+'   '+marker)
      continue
    }
    const matches=rows.filter(e=>e.actor===from && e.target===to && e.kind==='message' && e.body.kind==='question' && e.body.text===marker)
    const q=matches[0]
    const receipt=(state:string)=>rows.find(e=>e.kind==='receipt' && e.actor===to && e.body.state===state && e.body.ids?.includes(q?.id))
    const received=receipt('received'),read=receipt('read')
    const replies=rows.filter(e=>e.actor===to && e.target===from && e.kind==='message' && e.body.kind==='reply' &&
      e.parent===q?.id && e.body.text===marker+' OK')
    const pass=matches.length===1 && replies.length===1 && !!received && !!read && q.id<received.id && received.id<read.id && read.id<replies[0].id
    console.log(JSON.stringify({direction:from+' → '+to,marker,stored:matches.map(e=>e.id),received:received?.id??null,
      read:read?.id??null,correlated:replies.map(e=>e.id),relayEvidence:pass}))
    if(!pass)process.exitCode=1
  }
  if(!run)console.log('Run ID:',tag,'· run the same command with this final argument to check both directions.')
  else console.log('Relay evidence only. Verify tool calls, client and session state in each Desktop UI.')
}catch{
  console.error('Usage: node check-desktop.ts HUMAN_PROFILE AGENT_A AGENT_B [RUN_ID]. Check identities and use a small isolated test room.')
  process.exitCode=2
}
