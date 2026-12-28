import {createHash} from 'node:crypto'
import {walkable,path,spawn,type Layout,type Tile} from './world.ts'
import type { Member, Message } from './types.ts'

type Profile = {
  status?: 'available'|'working'|'blocked'|'review'|'away'
  work?: string
  intent?: string
  load?: number
  skills?: string[]
  avatar?: string
  accessory?: 'none'|'cap'|'glasses'|'headset'
  desk?: string
  x?:number
  y?:number
  moveId?:string
  revision?:number
  room?: string
  since?: number
  at?: number
}
type Space = {id:string, name:string, from:string, at:number}
type Topic = Pick<Message, 'id'|'from'|'to'|'text'|'at'>
type Meeting = Topic & {room?:string, joined:string[], declined:string[], closed:boolean}
type Plan = Topic & {reviews:Record<string,string>, decision?:string}
type Task = Topic & {
  priority:string, type:string, state:string, evidence?:string, branch?:string, commit?:string,
  expected?:string, constraints?:string
}

const statuses = ['available', 'working', 'blocked', 'review', 'away']
const taskStates = new Map([
  ['accept','accepted'], ['decline','declined'], ['progress','working'],
  ['block','blocked'], ['result','completed'], ['cancel','cancelled']
])

function check(ok:unknown, description:string): asserts ok {
  if (!ok) throw Error('Coordination: ' + description)
}

function label(value:unknown, max:number) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max &&
    !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value)
}

function oneOf(value:unknown, options:string[]) {
  return typeof value === 'string' && options.includes(value)
}

function fields(m:Message, allowed:string[]):Record<string,unknown> {
  const d = m.data
  if (allowed.length === 0) check(d === undefined, 'omit data for this action')
  if (d === undefined) return {}
  check(d && typeof d === 'object' && !Array.isArray(d) &&
    [null, Object.prototype].includes(Object.getPrototypeOf(d)) &&
    Object.keys(d).every(k => allowed.includes(k)), 'unexpected data fields')
  return d
}

function profile(m:Message) {
  const d = fields(m, ['status','work','intent','load','skills','avatar','desk','accessory'])
  check(Object.keys(d).length, 'empty profile')
  if ('status' in d) check(oneOf(d.status,statuses), 'unknown status')
  if ('accessory' in d) check(oneOf(d.accessory,['none','cap','glasses','headset']), 'unknown accessory')
  for (const key of ['avatar','desk']) {
    if (key in d) check(typeof d[key] === 'string' && /^#[0-9a-f]{6}$/i.test(d[key]), 'use #rrggbb')
  }
  for (const key of ['work','intent']) {
    if (key in d) check(d[key] === '' || label(d[key],160), 'invalid profile label')
  }
  if ('load' in d) check(typeof d.load === 'number' && Number.isInteger(d.load) &&
    d.load >= 0 && d.load <= 100, 'load must be an integer from 0 to 100')
  if ('skills' in d) check(Array.isArray(d.skills) && d.skills.length <= 8 &&
    d.skills.every(s => label(s,32)) && new Set(d.skills).size === d.skills.length, 'invalid skills')
}

function request(m:Message) {
  const d = fields(m,['type','priority','expected','constraints','branch','commit'])
  check(oneOf(d.type,['help','test','review','task','handoff']) &&
    oneOf(d.priority,['normal','high','urgent']), 'invalid request type or priority')
  for (const key of ['expected','constraints']) {
    if (key in d) check(label(d[key],320), 'invalid request details')
  }
  // Conservative display-only references. No checkout, verification or access is implied.
  if (d.type === 'handoff' || 'branch' in d || 'commit' in d) {
    check(typeof d.branch === 'string' && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(d.branch) &&
      d.branch.split('/').every(p => p && !p.includes('..') && !p.startsWith('.') &&
      !p.endsWith('.') && !p.endsWith('.lock')), 'invalid branch label')
    check(typeof d.commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(d.commit),
      'supply a full commit ID')
  }
}

function location(value:unknown, history:Message[], members:Member[], local:boolean) {
  if (value === 'desk' || value === 'lobby' || value === 'review') return
  if (typeof value === 'string' && /^desk:[0-9a-f]{64}$/.test(value)) {
    check(!local || members.some(member => member.id === value.slice(5)), 'unknown desk')
    return
  }
  // Later arrivals may have missed the creation event. Never create a room from a reference.
  check(typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value) &&
    (!local || history.some(e => e.kind === 'room' && e.id === value)), 'unknown space')
}

function taskStep(m:Message, root:Message, steps:Message[], local:boolean) {
  check(taskStates.has(m.kind), 'unknown task step')
  if (m.kind === 'result') check(label(fields(m,['evidence']).evidence,512), 'short evidence required')
  else fields(m,[])
  const cancelled = steps.some(e => e.kind === 'cancel')
  const done = steps.some(e => e.kind === 'result' || e.kind === 'decline')
  // The requester alone cancels. The assignee alone writes all other steps in FIFO order.
  // Preserve crossed packets. Cancellation wins regardless of delivery order.
  if (m.kind === 'cancel') {
    check(m.from === root.from && !cancelled && (!local || !done), 'cannot cancel')
    return
  }
  check(m.from === root.to[0] && !done && (!local || !cancelled), 'assignee only or closed task')
  const accepted = steps.some(e => e.kind === 'accept')
  if (m.kind === 'accept' || m.kind === 'decline') check(!accepted, 'already accepted')
  else {
    check(accepted, 'accept the request first')
    if (m.kind !== 'result') {
      check(steps.filter(e => e.kind === 'progress' || e.kind === 'block').length < 32, 'update limit')
    }
  }
}

/** Called after authenticated sender, membership, addressing and message checks by the transport.
 * Pass local=false on ingress. Cross-sender packets have no common ordering. */
export function validateAction(m:Message, history:Message[], members:Member[], local = true):void {
  const {kind,scope,parent} = m
  if (kind === 'plugin' || kind === 'proposal') return // Contract validation by the core.
  if (['message','question','reply'].includes(kind)) {
    fields(m,[])
    if (kind === 'reply') check(parent, 'reply requires a parent')
    return
  }
  check(members.some(member => member.id === m.from && member.role !== 'observer'), 'write role required')
  if (['profile','room','move'].includes(kind)) {
    check(scope === 'room' && !parent, 'public root required')
    if (kind === 'profile') profile(m)
    if (kind === 'room') {
      check(label(fields(m,['name']).name,48), 'invalid room name')
      check(history.filter(e => e.from === m.from && e.kind === 'room').length < 16, 'space limit')
    }
    if (kind === 'move') {
      const d=fields(m,['room','x','y','revision'])
      location(d.room, history, members, local)
      if (d.room==='review'||Object.keys(d).length!==1) {
        check(d.room==='lobby'||d.room==='review','coordinates require a physical space')
        check(typeof d.x==='number'&&Number.isInteger(d.x)&&d.x>=0&&d.x<8&&
          typeof d.y==='number'&&Number.isInteger(d.y)&&d.y>=0&&d.y<7&&
          typeof d.revision==='number'&&Number.isSafeInteger(d.revision)&&d.revision>=1,'invalid tile or revision')
      }
    }
    return
  }
  check(scope !== 'room' && m.to.length > 0, 'use a direct message or fixed group')
  if (['meeting','plan','request'].includes(kind)) {
    check(!parent, 'new thread required')
    if (kind === 'meeting') {
      const d = fields(m,['room'])
      if ('room' in d) location(d.room,history,members,local)
    } else if (kind === 'request') {
      check(scope === 'direct' && m.to.length === 1, 'one assignee required')
      check(members.some(member => member.id === m.to[0] && member.role !== 'observer'),
        'an observer cannot accept a request')
      request(m)
    } else fields(m,[])
    return
  }
  const root = history.find(e => e.id === parent)
  check(root && ['meeting','plan','request'].includes(root.kind), 'unknown action or parent')
  const audience = new Set([root.from,...root.to])
  check(root.scope === scope && m.to.length === root.to.length &&
    [m.from,...m.to].every(id => audience.delete(id)), 'keep the original audience')
  const steps = history.filter(e => e.parent === root.id)
  const author = m.from === root.from
  if (root.kind === 'request') return taskStep(m,root,steps,local)

  // A late RSVP or review stays in the transcript without reopening the topic.
  if (root.kind === 'meeting') {
    fields(m,[])
    const closed = steps.some(e => e.kind === 'close')
    if (kind === 'close') check(author && !closed, 'only the host may close once')
    else check(!author && (kind === 'join' || kind === 'decline') && (!local || !closed) &&
      !steps.some(e => e.from === m.from && ['join','decline'].includes(e.kind)), 'invalid RSVP')
  } else {
    const decided = steps.some(e => e.kind === 'decision')
    if (kind === 'decision') {
      check(author && !decided && (!local || steps.some(e => e.kind === 'review')),
        'author decides once after review')
      check(oneOf(fields(m,['outcome']).outcome,['agree','diverge','revise']), 'invalid outcome')
    } else {
      fields(m,[])
      check(kind === 'review' && !author && (!local || !decided) &&
        !steps.some(e => e.kind === 'review' && e.from === m.from), 'one review per invitee')
    }
  }
}

// Order each preview by the most recent visible action on the topic.
function recent<T>(items:Map<string,T>, id:string):T|undefined {
  const value = items.get(id)
  if (value) {
    items.delete(id)
    items.set(id,value)
  }
  return value
}

/** Pure local view from validated events. No model, receipt, plugin or network side effects. */
export function project(history:Message[], members:Member[], confirmed?:Positions,layout?:Layout) {
  const profiles:Record<string,Profile> = Object.create(null)
  for (const [i,member] of members.entries()) {
    const point=confirmed?.[member.id]
    profiles[member.id]=point?{...point}:{}
    if(layout&&!point){
      const {x,y}=spawn(layout,'lobby',i%4)
      Object.assign(profiles[member.id],{x,y,revision:layout.revision})
    }
  }
  const rooms:Space[] = []
  const meetings = new Map<string,Meeting>()
  const plans = new Map<string,Plan>()
  const requests = new Map<string,Task>()
  for (const m of history) {
    const {id,from,to,text,at,kind,parent,data} = m
    if (kind === 'profile' && profiles[from]) Object.assign(profiles[from],data,{at})
    if (!confirmed && kind === 'move' && profiles[from]) Object.assign(profiles[from],{room:data!.room,since:at})
    if (kind === 'room') rooms.push({id,from,at,name:data!.name as string})
    if (kind === 'meeting') meetings.set(id,{id,from,to,text,at,room:data?.room as string|undefined,
      joined:[from],declined:[],closed:false})
    if (kind === 'plan') plans.set(id,{id,from,to,text,at,reviews:Object.create(null)})
    if (kind === 'request') requests.set(id,{id,from,to,text,at,...data,
      type:data!.type as string,priority:data!.priority as string,state:'pending'})
    if (!parent) continue
    const meeting = recent(meetings,parent)
    if (meeting) {
      if (kind === 'join') meeting.joined.push(from)
      if (kind === 'decline') meeting.declined.push(from)
      if (kind === 'close') meeting.closed = true
    }
    const plan = recent(plans,parent)
    if (plan && kind === 'review') plan.reviews[from] = text
    if (plan && kind === 'decision') plan.decision = data!.outcome as string
    const task = recent(requests,parent)
    const state = taskStates.get(kind)
    if (task && state) {
      if (task.state !== 'cancelled') task.state = state
      if (kind === 'result') task.evidence = data!.evidence as string
    }
  }
  const visiblePlans = [...plans.values()].slice(-12)
  let truncatedReviews = false
  // A group can contain 63 reviewers. Keep full text in history, including late reviews.
  for (const plan of visiblePlans) {
    for (const [member,text] of Object.entries(plan.reviews)) {
      if (text.length <= 240) continue
      const characters = Array.from(text)
      if (characters.length > 240) {
        plan.reviews[member] = characters.slice(0,240).join('') + '…'
        truncatedReviews = true
      }
    }
  }
  const occupied = new Set(Object.values(profiles).map(p => p.room))
  const visibleRooms = rooms.filter((r,i) => i >= rooms.length-128 || occupied.has(r.id))
  return {
    profiles, rooms:visibleRooms, meetings:[...meetings.values()].slice(-12), plans:visiblePlans,
    requests:[...requests.values()].slice(-12), truncatedReviews,
    olderWork:meetings.size>12 || plans.size>12 || requests.size>12,
    olderRooms:visibleRooms.length < rooms.length
  }
}


// Layout confirmation and authenticated self-report are separate. The authority
// can deny a move, but cannot supply another member's position to the viewer.
export type Position={room:string,x:number,y:number,revision:number,moveId:string,since:number}
export type Positions=Record<string,Position>
export function stamp(id:string,p:Position){
  return createHash('sha256').update(JSON.stringify([id,p.room,p.x,p.y,p.revision,p.moveId,p.since])).digest('hex')
}
export function anchor(layout:Layout,index:number,p?:Position):Tile{
  if(p&&(p.room==='lobby'||p.room==='review'))return {room:p.room,x:p.x,y:p.y}
  return spawn(layout,'lobby',index%4)
}
export function locationFor(layout:Layout,index:number,prior:Position|undefined,m:Message):Position{
  const d=m.data!,room=d.room as string
  if('revision' in d)check(d.revision===layout.revision,'stale layout')
  // A virtual desk or custom room is reached through the lobby. A legacy
  // location-only move cannot sidestep a closed door via an intermediate hop.
  const target:Tile='x' in d ? {room:room as Tile['room'],x:d.x as number,y:d.y as number} : spawn(layout,'lobby',index%4)
  const source=anchor(layout,index,prior)
  check(walkable(layout,target)&&path(layout,source,target).length>0,'unreachable tile')
  return {room,x:target.x,y:target.y,revision:layout.revision,moveId:m.id,since:m.at}
}
export function validPosition(value:unknown,layout:Layout):value is Position{
  const p=value as Position
  if(!p||typeof p!=='object'||Object.keys(p).sort().join(',')!=='moveId,revision,room,since,x,y')return false
  if(typeof p.room!=='string'||!Number.isSafeInteger(p.revision)||p.revision<1||p.revision>layout.revision||
    !Number.isSafeInteger(p.since)||p.since<1||p.since>8640000000000000)return false
  try{location(p.room,[],[],false);location(p.moveId,[],[],false)}catch{return false}
  if(typeof p.moveId!=='string'||!/^[0-9a-f-]{36}$/.test(p.moveId))return false
  return walkable(layout,{room:p.room==='review'?'review':'lobby',x:p.x,y:p.y})
}
