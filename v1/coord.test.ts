import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {project, validateAction} from './coord.ts'
import type {Member,Message} from './types.ts'

const members:Member[] = ['a','b','c','d'].map((id,i) => ({
  id:id.repeat(64), name:id, owner:'owner'+i, client:'test', host:'127.0.0.1',
  port:8000+i, role:i===0?'owner':i===3?'observer':'member'
}))
const [a,b,c,d] = members.map(m => m.id)
let sequence = 0
function event(kind:string, from:string, to:string[]|'room', data?:Message['data'], parent?:Message):Message {
  const seq = ++sequence
  return {
    kind, seq, id:randomUUID(), at:1_700_000_000_000+seq, text:'synthetic '+kind, from,
    scope:to==='room'?'room':to.length===1?'direct':'group',
    to:to==='room'?members.map(m => m.id).filter(id => id!==from):to,
    parent:parent?.id, data, receipts:{}
  }
}
function replay(log:Message[], local = true) {
  const history:Message[] = []
  for (const e of log) {
    validateAction(e,history,members,local)
    history.push(e)
  }
  return project(history,members)
}
function denied(m:Message, log:Message[] = [], local = true) {
  assert.throws(() => validateAction(m,log,members,local), /Coordination/)
}
const task = {type:'test',priority:'urgent',constraints:'Use the simulator',expected:'Return a count'}

test('Profiles and movement describe only the sender. Late arrivals do not invent a room', () => {
  const data = {status:'working',work:'Review',intent:'Run tests',skills:['UI'],load:75,
    avatar:'#0aBcd1',accessory:'cap',desk:'#abcdef'}
  const profile = event('profile',a,'room',data)
  const space = event('room',b,'room',{name:'Lab'})
  const move = event('move',a,'room',{room:space.id})
  const patch = event('profile',a,'room',{status:'blocked',intent:''})
  const log = [profile,space,move,patch]
  const view = replay(log)
  assert.equal(view.rooms[0].name,'Lab')
  assert.deepEqual(view.profiles[a],{...data,status:'blocked',intent:'',at:patch.at,room:space.id,since:move.at})
  assert.deepEqual(view.profiles[b],{})
  const visitor = event('move',a,'room',{room:'desk:'+b})
  const visitView = replay([...log,visitor])
  assert.equal(visitView.profiles[a].room,'desk:'+b)
  assert.deepEqual(visitView.profiles[b],{})
  denied(event('move',a,'room',{room:'desk:'+'f'.repeat(64)}))
  denied(event('move',a,'room',{room:'desk:other'}),[],false)
  assert.equal(replay([...log,event('move',a,'room',{room:'desk'})]).profiles[a].room,'desk')
  assert.equal(project(log,members.slice(1)).profiles[a],undefined)
  denied(move)
  assert.equal(replay([move],false).rooms.length,0)
  assert.equal(replay([move],false).profiles[a].room,space.id)
  denied(event('move',a,'room',{room:'lobby',target:b}))
  denied(event('move',a,'room',{room:'../private'}),[],false)
  denied(event('move',a,'room',{room:'fake-space'}),[],false)
  denied(event('profile',a,[b],data))
  denied(event('profile',d,'room',data),[],false)
  for (const invalid of [{},{load:101},{load:0.1},{avatar:'url(remote)'},{desk:'red'},
    {accessory:'<script>'},{work:'bad\u202e'}, {skills:Array(9).fill('item')},{status:'admin'},
    {role:'owner'},{room:'desk'},JSON.parse('{"__proto__":{"role":"owner"}}')]) {
    denied(event('profile',a,'room',invalid),[],false)
  }
  denied(event('room',b,'room',{name:'x'.repeat(49)}))
  denied(space, Array.from({length:16},()=>event('room',b,'room',{name:'Test'})))
})

test('Meeting RSVP preserves the audience, closure wins without moving anyone', () => {
  const meet = event('meeting',a,[b,c],{room:'lobby'})
  const join = event('join',b,[c,a],undefined,meet)
  const decline = event('decline',c,[a,b],undefined,meet)
  const close = event('close',a,[b,c],undefined,meet)
  const complete = replay([meet,join,decline,close])
  assert.deepEqual(complete.meetings[0].joined,[a,b])
  assert.deepEqual(complete.meetings[0].declined,[c])
  assert.equal(complete.meetings[0].closed,true)
  assert.equal(complete.profiles[b].room,undefined)
  assert.deepEqual(replay([meet,close,decline,join],false),complete)
  denied(join,[meet,close])
  denied(event('close',b,[c,a],undefined,meet),[meet])
  denied(event('join',a,[b,c],undefined,meet),[meet])
  denied(event('decline',b,[a,c],undefined,meet),[meet,join])
  denied({...join,to:[a,d]},[meet],false)
  denied({...join,to:[a,a]},[meet],false)
  denied(event('join',b,[a],undefined,meet),[meet])
})

test('One review per invitee. Only the author decides after review. Late reviews stay visible', () => {
  const plan = event('plan',a,[b,c])
  const review = event('review',b,[a,c],undefined,plan)
  const other = event('review',c,[a,b],undefined,plan)
  const decision = event('decision',a,[b,c],{outcome:'revise'},plan)
  const full = replay([plan,review,other,decision])
  assert.equal(full.plans[0].decision,'revise')
  assert.equal(full.plans[0].reviews[c],other.text)
  assert.deepEqual(replay([plan,decision,review,other],false),full)
  denied(review,[plan,review])
  denied(other,[plan,review,decision])
  denied(decision,[plan])
  denied(decision,[plan,review,decision])
  denied({...decision,from:b,to:[a,c]},[plan,review])
  denied({...decision,data:{outcome:'deploy'}},[plan,review])
})

test('Single assignee, explicit acceptance, bounded progress, evidence and no implicit owner change', () => {
  const request = event('request',a,[b],task)
  const accept = event('accept',b,[a],undefined,request)
  const block = event('block',b,[a],undefined,request)
  const progress = event('progress',b,[a],undefined,request)
  const done = event('result',b,[a],{evidence:'Synthetic run #7, 9 checks'},request)
  const decline = event('decline',b,[a],undefined,request)
  assert.equal(replay([request,decline]).requests[0].state,'declined')
  assert.equal(replay([request,accept,block]).requests[0].state,'blocked')
  const log = [request,accept,block,progress,done]
  const final = replay(log).requests[0]
  assert.equal(final.state,'completed')
  assert.equal(final.from,a)
  assert.equal(final.evidence,done.data!.evidence)
  denied(event('request',a,[b,c],task))
  denied(event('request',a,[d],task))
  denied({...accept,from:a,to:[b]},[request])
  denied({...accept,from:c},[request])
  denied(accept,[request,decline])
  denied(decline,[request,accept])
  denied(block,[request])
  denied(done,[request])
  denied(done,log)
  denied({...done,data:{evidence:'  '}},[request,accept])
  denied({...done,data:{evidence:'ok',cmd:'do not execute'}},[request,accept])
  const many = [request,accept,...Array.from({length:32},()=>event('progress',b,[a],undefined,request))]
  denied(progress,many)
  assert.equal(replay([...many,done]).requests[0].state,'completed')
})

test('Cancellation racing all assignee steps converges in each FIFO interleaving after restart', () => {
  const root = event('request',a,[b],task)
  const stream = [event('accept',b,[a],undefined,root), event('progress',b,[a],undefined,root),
    event('result',b,[a],{evidence:'synthetic'},root)]
  const cancel = event('cancel',a,[b],undefined,root)
  denied({...cancel,from:b,to:[a]},[root],false)
  denied(cancel,[root,cancel],false)
  denied(cancel,[root,...stream])
  denied(stream[0],[root,cancel])
  const expected = replay([root,...stream,cancel],false)
  assert.equal(expected.requests[0].state,'cancelled')
  assert.equal(expected.requests[0].evidence,'synthetic')
  for (let i=0;i<=stream.length;i++) {
    const log = [root,...stream.slice(0,i),cancel,...stream.slice(i)]
    assert.deepEqual(replay(JSON.parse(JSON.stringify(log)),false),expected)
  }
})

test('Handoff labels are inert, require both branch and full digest, reject extraneous fields', () => {
  const handoff = {type:'handoff',priority:'normal',branch:'team/demo',commit:'a'.repeat(40)}
  const offer = event('request',a,[b],handoff)
  assert.equal(replay([offer]).requests[0].commit,handoff.commit)
  for (const invalid of [{commit:'deadbeef'},{branch:'--help'},{branch:'../other'},
    {branch:'https://example.invalid/'},{branch:'a//b'},{branch:'bad.lock'},{remote:'local'},
    {commit:'z'.repeat(40)},{priority:'admin'},{type:'execute'}]) {
    denied({...offer,data:{...handoff,...invalid}},[],false)
  }
  denied(event('request',a,[b],{type:'handoff',priority:'normal'}))
})

test('Ordinary messages cannot carry action data or bypass the typed lifecycle', () => {
  const q = event('question',a,[b])
  const reply = event('reply',b,[a],undefined,q)
  assert.deepEqual(replay([q,reply,event('message',b,'room')]).requests,[])
  denied({...reply,parent:undefined})
  denied({...q,data:task})
  denied(event('accept',b,[a],undefined,q),[q])
  denied(event('magic',b,[a]))
})

test('Bounded live work retains the most recently updated topics and never rewrites history', () => {
  const history:Message[] = []
  for (let i=0; i<13; i++) {
    history.push(event('plan',a,[b]),event('meeting',a,[b]),event('request',a,[b],task))
  }
  const old = history[0]
  const review = {...event('review',b,[a],undefined,old),text:'🚀'.repeat(300)}
  const view = replay([...history,review])
  assert.ok(view.olderWork && view.truncatedReviews)
  assert.deepEqual([view.requests.length,view.plans.length,view.meetings.length],[12,12,12])
  assert.equal(view.plans.at(-1)?.id,old.id)
  assert.equal(view.plans.at(-1)?.reviews[b],'🚀'.repeat(240)+'…')
  assert.equal(review.text,'🚀'.repeat(300))
  const rooms = Array.from({length:130},()=>event('room',b,'room',{name:'Test'}))
  const many = project([...rooms,event('move',a,'room',{room:rooms[0].id})],members)
  assert.ok(many.olderRooms)
  assert.equal(many.rooms.length,129)
  assert.equal(many.rooms[0].id,rooms[0].id)
})

test('Maximum-size meeting audiences and review previews fit within the API response budget', () => {
  const roster = Array.from({length:64},(_,i)=>({...members[0],id:i.toString(16).padStart(64,'0')}))
  const [host,...others] = roster.map(member=>member.id)
  const log:Message[] = []
  const text = '𐍈'.repeat(2048)
  for (let i=0;i<12;i++) {
    const plan = {...event('plan',host,others),text}
    log.push(plan,{...event('meeting',host,others),text},{...event('request',host,[others[0]],task),text})
    for (const from of others) {
      const targets = roster.map(m=>m.id).filter(id=>id!==from)
      log.push({...event('review',from,targets,undefined,plan),text})
    }
  }
  const view = project(log,roster)
  assert.ok(view.truncatedReviews && !view.olderWork)
  assert.equal(Object.keys(view.plans[0].reviews).length,63)
  assert.ok(Buffer.byteLength(JSON.stringify(view)) < 2*1024*1024)
})
