import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync,spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {join} from 'node:path'
import {writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {describe,visualProtocol} from '../plugin-sdk.ts'
import {sample} from '../test/fixture-plugin.ts'
import {lab,until} from './harness.ts'
import type {Message} from './types.ts'

const script = (file:string) => fileURLToPath(new URL(file,import.meta.url))
const options = {timeout:process.platform==='win32'?180000:60_000}
const denied = (op:Promise<unknown>) => assert.rejects(op,/HTTP 400/)
const stored = (m:Message) => Object.values(m.receipts).every(v => v === 'stored')

async function sendByMcp(dir:string,args:object):Promise<Message> {
  const child = spawn(process.execPath,[script('mcp.ts'),'--profile',dir])
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]()
  const next = async () => JSON.parse((await lines.next()).value)
  const send = (method:string,params:object,id?:number) =>
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,id,params})+'\n')
  try {
    send('initialize',{protocolVersion:'2025-06-18',clientInfo:{name:'synthetic',version:'1'},capabilities:{}},1)
    assert.equal((await next()).result.protocolVersion,'2025-06-18')
    send('notifications/initialized',{})
    send('tools/call',{name:'send_message',arguments:args},2)
    const reply = await next()
    assert.equal(reply.id,2)
    assert.ok(!reply.result.isError)
    return JSON.parse(reply.result.content[0].text).untrusted_room_data
  } finally {
    child.stdin.end()
    child.kill()
  }
}

test('V1 actions over CLI, MCP and four separate peers, including an observer and a returning reviewer',options,async t => {
  const {dirs,ids,call,stop,start} = await lab(t,4,true)
  const [a,b,c] = ids
  const state = (i:number) => call(i,'state')
  const send = (i:number,args:object) => call(i,'send',{id:randomUUID(),...args})
  const history = async (i:number):Promise<Message[]> => (await call(i,'history')).messages
  const pub = {scope:'room',text:'Synthetic public note'}
  const direct = {scope:'direct',to:[b],text:'Synthetic private note'}
  const group = {scope:'group',to:[b,c],text:'Synthetic group note'}

  const profile:Message = JSON.parse(execFileSync(process.execPath,[script('client.ts'),'--profile',dirs[0],'send'],{
    input:JSON.stringify({...pub,kind:'profile',data:{status:'working',load:35,skills:['layout'],avatar:'#3469df'}}),
    encoding:'utf8'
  }))
  assert.equal(profile.from,a)
  await until(async()=> (await state(3)).profiles[a].load===35)
  await denied(send(3,{...pub,kind:'message'}))
  await denied(send(0,{...direct,to:[ids[3]],kind:'request',data:{type:'help',priority:'normal'}}))
  await denied(send(1,{...pub,kind:'move',data:{room:'desk',target:a}}))
  const space = await send(0,{...pub,kind:'room',data:{name:'Test workshop'}})
  await until(async()=> (await state(1)).rooms[0]?.id===space.id)
  const meeting = await sendByMcp(dirs[0],{...group,id:randomUUID(),kind:'meeting',data:{room:space.id}})
  assert.equal(meeting.from,a)
  await until(async()=> (await state(1)).meetings.length && (await state(2)).meetings.length)
  const rsvp = {scope:'group',parent:meeting.id,text:'Response'}
  await denied(send(1,{...rsvp,kind:'close',to:[a,c]}))
  await denied(send(1,{...rsvp,kind:'join',to:[a,ids[3]]}))
  await Promise.all([send(1,{...rsvp,kind:'join',to:[a,c]}),send(2,{...rsvp,kind:'decline',to:[a,b]})])
  await until(async()=> {
    const m = (await state(0)).meetings[0]
    return m.joined.includes(b) && m.declined.includes(c)
  })
  assert.equal((await state(0)).profiles[b].room,undefined)
  await send(1,{...pub,kind:'move',data:{room:'desk:'+a}})
  await until(async()=> (await state(0)).profiles[b].room==='desk:'+a)
  assert.equal((await state(0)).profiles[a].room,undefined)
  const workshop = await send(1,{...pub,kind:'move',data:{room:space.id}})
  await send(0,{...group,kind:'close',parent:meeting.id})
  await until(async()=> (await state(0)).profiles[b].room===space.id && (await state(2)).meetings[0].closed)

  // A third member needs the topic, review and decision across two separate paths.
  await stop(2)
  await until(async()=> !(await state(0)).members.find((m:{id:string})=>m.id===c).online)
  for(const i of [0,1])execFileSync(process.execPath,[script('cli.ts'),'outbox',dirs[i],'on','--approve'])
  const plan = await send(0,{...group,kind:'plan',queue:true})
  await until(async()=> (await state(1)).plans[0]?.id===plan.id)
  const decision = {...group,kind:'decision',parent:plan.id,data:{outcome:'revise'},queue:true}
  await denied(send(0,decision))
  await send(1,{...group,kind:'review',to:[c,a],parent:plan.id,text:'Missing a synthetic edge case',queue:true})
  await until(async()=> (await state(0)).plans[0].reviews[b])
  await send(0,decision)
  await start(2)
  await until(async()=> {
    const p = (await state(2)).plans[0]
    return p?.decision==='revise' && p.reviews[b]
  })
  assert.deepEqual((await state(2)).plans,(await state(0)).plans)
  // The plan and the direct proof of B's location travel independently.
  await until(async()=> (await state(2)).profiles[b].moveId===workshop.id)
  assert.equal((await state(2)).profiles[b].room,space.id)
  await denied(send(2,{...group,kind:'review',to:[a,b],parent:plan.id}))

  const request = await send(0,{...direct,kind:'request',data:{type:'test',priority:'high'}})
  await until(async()=> (await state(1)).requests[0]?.id===request.id)
  const step = {...direct,to:[a],parent:request.id}
  await denied(send(0,{...direct,kind:'accept',parent:request.id}))
  await denied(send(1,{...step,kind:'progress'}))
  await send(1,{...step,kind:'accept'})
  await send(1,{...step,kind:'block'})
  await send(1,{...step,kind:'progress'})
  await denied(send(1,{...step,kind:'result'}))
  await send(1,{...step,kind:'result',data:{evidence:'Synthetic run 42'}})
  await until(async()=> (await state(0)).requests[0].state==='completed')
  assert.equal((await state(0)).requests[0].evidence,'Synthetic run 42')
  assert.deepEqual((await state(2)).requests,[])
  assert.deepEqual((await state(3)).meetings,[])
  assert.deepEqual((await state(3)).plans,[])
  assert.deepEqual((await history(3)).map(m=>m.kind).sort(),['move','move','profile','room'])
  await until(async()=> (await history(0)).filter(m=>m.from===a).every(stored))
})

test('V1 plugin grants require both owners, the correct peer, matching digest and direction after reconnect',options,async t => {
  const {dirs,ids,call,stop,start} = await lab(t,3)
  const spec = describe({...sample,protocol:visualProtocol,presentation:{
    version:1,name:'Synthetic values',description:'Test fixture only',
    views:[{kind:'metric',title:'Value',type:'alpha',source:'both',fields:['code']}]
  }})
  const {digest,manifest} = spec
  const other = describe({...manifest,version:'2.0.0'})
  const send = (i:number,j:number,kind:string,data:object) =>
    call(i,'send',{id:randomUUID(),scope:'direct',to:[ids[j]],kind,text:'Fixture',data})
  const permit = (i:number,j:number,rights:string,definition=spec,hash=definition.digest,approve=true) => {
    const path = join(dirs[i],'local-fixture.json')
    writeFileSync(path,JSON.stringify(definition.manifest),{mode:0o600})
    const args = [script('cli.ts'),'permit',dirs[i],ids[j],path,hash,rights]
    if (approve) args.push('--approve')
    execFileSync(process.execPath,args,{stdio:'pipe'})
  }
  const compatible = async (i:number) =>
    (await call(i,'plugins')).some((g:{compatible:boolean,digest:string})=>g.digest===digest && g.compatible)
  const log = async (i:number):Promise<Message[]> => (await call(i,'history')).messages
  const data = {digest,type:'alpha',payload:{code:7}}
  const proposal = await send(0,1,'proposal',{manifest})
  await until(async()=> (await log(1)).some(m=>m.id===proposal.id))
  assert.deepEqual(await call(1,'plugins'),[])
  await denied(send(0,1,'plugin',data))
  await denied(send(0,1,'proposal',{manifest:{...manifest,entrypoint:'invalid'}}))
  assert.throws(()=>permit(0,1,'both',spec,digest,false))
  assert.throws(()=>permit(0,1,'both',spec,other.digest))
  assert.deepEqual(await call(0,'plugins'),[])
  permit(0,1,'send')
  await denied(send(0,1,'plugin',data))
  permit(1,0,'receive',other)
  assert.equal(await compatible(0),false)
  await denied(send(0,1,'plugin',data))
  permit(1,0,'off',other)
  permit(1,0,'receive')
  await until(async()=> await compatible(0) && await compatible(1))
  await denied(send(1,0,'plugin',data))
  await denied(send(0,2,'plugin',data))
  await denied(send(0,1,'plugin',{...data,payload:{code:'seven'}}))
  const first = await send(0,1,'plugin',data)
  await until(async()=> (await log(0)).some(m=>m.id===first.id && stored(m)))
  assert.deepEqual((await log(1)).find(m=>m.id===first.id)?.data,data)
  await stop(1)
  await until(async()=> !await compatible(0))
  await denied(send(0,1,'plugin',data))
  await start(1)
  await until(async()=> await compatible(0) && await compatible(1))
  assert.equal((await log(1)).filter(m=>m.id===first.id).length,1)
  permit(1,0,'off')
  await until(async()=> !await compatible(0))
  await denied(send(0,1,'plugin',data))
  await stop(1)
  await start(1)
  await until(async()=> (await call(0,'state')).members.every((m:{online:boolean})=>m.online))
  assert.deepEqual(await call(1,'plugins'),[])
  await denied(send(0,1,'plugin',data))
  const fallback = await call(0,'send',{scope:'direct',to:[ids[1]],kind:'message',text:'Chat still works'})
  await until(async()=> (await log(1)).some(m=>m.id===fallback.id))
  assert.deepEqual(await log(2),[])
})
