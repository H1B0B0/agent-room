// Native, single-host acceptance. Disposable TLS profiles, scripted clients, no discovery.
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {readdirSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {performance} from 'node:perf_hooks'
import {lab,until} from './harness.ts'
import type {Message,Receipt} from './types.ts'

const count=15,windows=process.platform==='win32'
const wait=(fn:()=>Promise<unknown>)=>until(fn,windows?120000:45000)
const cli=(...args:string[])=>execFileSync(process.execPath,[join(import.meta.dirname,'cli.ts'),...args],
  {timeout:windows?60000:20000,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
const time=()=>Math.round(performance.now())

test('Native TLS team · 15 writers, late observer, rooms, isolation, restart and revocation',
  {timeout:windows?900000:240000},async t=>{
  const began=time()
  const {dirs,ids,children,ports,call,stop,start,ready,add}=await lab(t,count)
  const startup=time()-began
  const writers=ids.map((_,i)=>i)
  const sent:Message[]=[]
  const history=async(i:number):Promise<Message[]>=>{
    const page=await call(i,'history')
    assert.equal(page.more,false)
    return page.messages
  }
  const send=async(i:number,body:Record<string,unknown>)=>{
    const m:Message=await call(i,'send',{id:randomUUID(),...body})
    assert.equal(m.from,ids[i])
    sent.push(m)
    return m
  }
  const receipt=(i:number,m:Message,value:Receipt='stored')=>wait(async()=>{
    const row=(await history(i)).find(e=>e.id===m.id)
    return row&&m.to.every(id=>row.receipts[id]===value)
  })
  const direct=(i:number,text:string)=>({kind:'question',scope:'direct',text,to:[ids[i]]})
  const everyone=(fn:(i:number)=>Promise<unknown>)=>Promise.all(ids.map((_,i)=>fn(i)))

  // Ensure the late observer can see new room traffic but cannot read earlier history.
  const before=await send(0,{kind:'message',scope:'room',text:'Before admission'})
  assert.equal(before.to.length,count-1)
  await receipt(0,before)
  const admission=time()
  const observer=await add(true)
  await ready()
  const joinMs=time()-admission
  assert.equal(observer,count)
  assert.equal(new Set(ids).size,count+1)
  assert.equal(new Set(dirs).size,count+1)
  assert(dirs.every(dir=>dir.normalize('NFC').includes('équipe A')))
  assert.equal(new Set(ports.slice(0,2*ids.length)).size,2*ids.length)
  assert.equal(new Set(children.map(c=>c.pid)).size,count+1)
  assert(children.every(c=>c.pid&&c.exitCode===null&&c.signalCode===null))
  await everyone(async i=>{
    const s=await call(i,'state')
    assert.equal(s.me,ids[i])
    assert.equal(s.room,ids[0])
    const roles=new Map<string,string>(s.members.map((m:{id:string,role:string})=>[m.id,m.role]))
    assert.equal(roles.size,ids.length)
    const owners=new Map(s.members.map((m:{id:string,owner:string})=>[m.id,m.owner]))
    for(const k of writers)assert.equal(owners.get(ids[k]),'Human-'+k)
    for(const k of writers)assert.equal(roles.get(ids[k]),k===0?'owner':'member')
    assert.equal(roles.get(ids[observer]),'observer')
  })
  assert.deepEqual(await history(observer),[])
  await assert.rejects(call(observer,'send',direct(0,'Observer write denied')),/HTTP 400/)
  await assert.rejects(call(1,'send',{...direct(0,'Impersonation denied'),from:ids[2]}),/HTTP 400/)

  // A simultaneous fan-out exercises every writer and all 16 authenticated endpoints.
  const burst=time()
  const profiles=await Promise.all(writers.map(i=>send(i,{kind:'profile',scope:'room',
    text:'Ready '+i,data:{status:'working',work:'Équipe '+i,load:5*i}})))
  assert(profiles.every(m=>m.to.length===count))
  await Promise.all(profiles.map((m,i)=>receipt(i,m)))
  const burstMs=time()-burst
  const ring=time()
  await Promise.all(writers.map(async i=>{
    const j=(i+1)%count
    const q=await send(i,direct(j,'Question '+randomUUID()))
    await receipt(i,q)
    const received:Message[]=(await call(j,'inbox')).messages
    const source=received.find(m=>m.id===q.id)
    assert.equal(source?.from,ids[i])
    assert.equal(source?.text,q.text)
    assert.equal(source?.receipts[ids[j]],'stored')
    await call(j,'receive',{id:q.id})
    await receipt(i,q,'received')
    await call(j,'read',{id:q.id})
    await receipt(i,q,'read')
    const reply=await send(j,{kind:'reply',scope:'direct',to:[ids[i]],parent:q.id,text:'Reply '+q.text})
    await receipt(j,reply)
  }))
  const ringMs=time()-ring
  const group=[1,4,9,13]
  const topic=await send(1,{kind:'question',scope:'group',to:group.slice(1).map(i=>ids[i]),text:'Group only'})
  await receipt(1,topic)
  const response={kind:'reply',scope:'group',text:'Group response',parent:topic.id}
  await assert.rejects(call(4,'send',{...response,to:[ids[1],ids[9],ids[observer]]}),/HTTP 400/)
  await receipt(4,await send(4,{...response,to:[ids[1],ids[9],ids[13]]}))

  const room=await send(3,{scope:'room',kind:'room',text:'New project space',data:{name:'Atelier été'}})
  await receipt(3,room)
  const move=(i:number,data:object)=>send(i,{scope:'room',kind:'move',text:'Visit',data})
  const revision=(await call(8,'state')).layout.revision
  const visit=await move(3,{room:room.id})
  const review=await move(8,{room:'review',x:1,y:3,revision})
  await Promise.all([receipt(3,visit),receipt(8,review)])
  await everyone(i=>wait(async()=>{
    const s=await call(i,'state')
    return s.profiles[ids[3]].moveId===visit.id&&s.profiles[ids[3]].room===room.id&&
      s.profiles[ids[8]].moveId===review.id&&s.profiles[ids[8]].room==='review'
  }))

  // Persist queued work across BOTH restarts, then repeat exactly the original request.
  const sender=7,recipient=14
  await stop(recipient)
  await wait(async()=>(await call(sender,'state')).members.find((m:{id:string})=>m.id===ids[recipient])?.online===false)
  const queued={...direct(recipient,'Offline marker'),queue:true,id:randomUUID()}
  await assert.rejects(call(sender,'send',queued),/HTTP 400/)
  cli('outbox',dirs[sender],'on','--approve')
  const m=await send(sender,queued)
  assert.equal(m.receipts[ids[recipient]],'pending')
  await stop(sender)
  const restart=time()
  await start(sender)
  await start(recipient)
  await ready()
  await receipt(sender,m)
  const restartMs=time()-restart
  assert.equal((await call(sender,'send',queued)).id,m.id)

  await stop(observer)
  assert.throws(()=>cli('revoke',dirs[0],ids[observer]))
  assert.throws(()=>cli('revoke',dirs[1],ids[observer],'--approve'))
  cli('revoke',dirs[0],ids[observer],'--approve')
  await ready(count)
  await start(observer)
  await wait(async()=>!(await call(observer,'state')).members.some((m:{online:boolean})=>m.online))
  await assert.rejects(call(1,'send',direct(observer,'Retired identity')),/HTTP 400/)
  const after=await send(2,{kind:'message',scope:'room',text:'After revocation'})
  assert.deepEqual(new Set(after.to),new Set(writers.filter(i=>i!==2).map(i=>ids[i])))
  await receipt(2,after)

  // A second mesh has identical display names but distinct credentials and room keys.
  const separate=await lab(t,2)
  assert(!separate.ids.some(id=>ids.includes(id)))
  await assert.rejects(call(0,'send',{...direct(1,'Cross-room'),to:[separate.ids[1]]}),/HTTP 400/)
  await assert.rejects(separate.call(0,'send',direct(1,'Cross-room')),/HTTP 400/)
  const isolated=await separate.call(0,'send',{kind:'message',scope:'room',text:'Isolated room'})
  await wait(async()=>(await separate.call(1,'history')).messages.some((m:Message)=>m.id===isolated.id))
  for(const i of [0,1])assert.deepEqual((await separate.call(i,'history')).messages.map((m:Message)=>m.id),[isolated.id])

  // Compare every durable copy, including non-recipients and the retired profile.
  await everyone(async i=>{
    const expected=sent.filter(m=>m.from===ids[i]||m.to.includes(ids[i]))
    const rows=await history(i)
    assert.deepEqual(rows.map(m=>m.id).sort(),expected.map(m=>m.id).sort(),'audience or duplicate, peer '+i)
    for(const m of rows){
      const source=expected.find(e=>e.id===m.id)!
      for(const field of ['from','to','parent','scope','kind','text','data'] as const)assert.deepEqual(m[field],source[field])
    }
  })
  const deliveries=sent.reduce((n,m)=>n+m.to.length,0)
  assert.equal(sent.length,53)
  assert.equal(deliveries,335)
  const bytes=dirs.reduce((n,dir)=>n+readdirSync(dir).filter(f=>/^room\.sqlite(?:-wal|-shm)?$/.test(f))
    .reduce((sum,file)=>sum+statSync(join(dir,file)).size,0),0)
  t.diagnostic(JSON.stringify({os:process.platform,node:process.version,transport:'loopback TLS',
    writers:count,observers:1,secondRoom:separate.ids.length,primaryEvents:sent.length,deliveries,
    startupMs:startup,joinMs,burstDeliveries:count*count,burstMs,ringMs,restartMs,
    primarySQLiteBytesIncludingWALAndSHM:bytes,totalBeforeCleanupMs:time()-began}))
})
