// A loopback impairment fixture. Timings include local scheduling and API work.
// Each proxy has exactly one fixed destination. It has no TLS credentials.
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFile,type ChildProcess} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {promisify} from 'node:util'
import {mkdtempSync,rmSync} from 'node:fs'
import {createConnection,createServer,type Socket} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {call} from './client.ts'
import {ports,until} from './harness.ts'
import {initWan,encode,Profile} from './profile.ts'
import {configureRoutes} from './routes.ts'
import type {Message} from './types.ts'

const host='127.0.0.1'
const oneWayMs=45
const timeout=process.platform==='win32'?240000:80000

async function path(port:number,destination:number,marker:Buffer){
  const sessions=new Set<(reset:boolean)=>void>()
  const stats={connections:0,closed:0,upBytes:0,downBytes:0,droppedBytes:0,resets:0,plaintext:false}
  let blocked=false,stall=false
  const listener=createServer(client=>{
    if(blocked){client.destroy();return}
    const server=createConnection({host,port:destination})
    stats.connections++
    const timers=new Set<NodeJS.Timeout>()
    function end(reset:boolean){
      if(!sessions.delete(end))return
      stats.closed++
      for(const timer of timers)clearTimeout(timer)
      for(const s of [client,server]){
        if(reset&&s.readyState==='open'){s.resetAndDestroy();stats.resets++}
        else s.destroy()
      }
    }
    sessions.add(end)
    function forward(source:Socket,sink:Socket,returning:boolean){
      let tail=Buffer.alloc(0)
      source.setNoDelay()
      source.on('error',()=>end(false))
      source.once('close',()=>end(false))
      source.on('data',(chunk:Buffer)=>{
        // Scan across TCP chunk boundaries. Retain no trace or payload.
        const bytes=Buffer.concat([tail,chunk])
        if(bytes.includes(marker))stats.plaintext=true
        tail=Buffer.from(bytes.subarray(1-marker.length))
        if(returning&&stall){stats.droppedBytes+=chunk.length;return}
        const timer=setTimeout(()=>{
          timers.delete(timer)
          if(sink.destroyed)return
          if(returning)stats.downBytes+=chunk.length
          else stats.upBytes+=chunk.length
          if(!sink.write(chunk)){
            source.pause()
            sink.once('drain',()=>source.resume())
          }
        },oneWayMs)
        timers.add(timer)
      })
    }
    forward(client,server,false)
    forward(server,client,true)
  })
  await once(listener.listen(port,host),'listening')
  return {
    stats,
    stallResponses(){stall=true},
    cut(){
      blocked=true
      for(const end of sessions)end(true)
    },
    reconnect(){stall=false;blocked=false},
    async close(){
      const closed=once(listener,'close')
      listener.close()
      for(const end of sessions)end(false)
      await closed
    }
  }
}

test('routed TLS through delayed TCP, withheld ACK, partition, restart, lease loss and revocation',{timeout},async t=>{
  const began=performance.now()
  const root=mkdtempSync(join(tmpdir(),'agent-room-delay-'))
  const children=new Map<number,ChildProcess>()
  const paths:Awaited<ReturnType<typeof path>>[]=[]
  const cli=join(import.meta.dirname,'cli.ts')
  const home=(i:number)=>join(root,String(i))
  const api=(i:number,tool:string,args={})=>call(home(i),tool,args)
  function configure<T>(i:number,fn:(p:Profile)=>T){
    const profile=new Profile(home(i))
    try{return profile.tx(()=>fn(profile))}finally{profile.close()}
  }
  async function start(i:number){
    const child=spawn(process.execPath,[cli,'serve',home(i)],{stdio:['ignore','ignore','inherit']})
    children.set(i,child)
    await until(()=>api(i,'state'))
    assert.equal(child.exitCode,null)
  }
  async function stop(i:number){
    const child=children.get(i)
    if(!child||child.exitCode!==null||child.signalCode!==null)return
    const exited=once(child,'exit')
    child.kill()
    await exited
  }
  // On Windows, wait for each process to release SQLite before removing the directory.
  t.after(async()=>{
    try{await Promise.all([...children.keys()].map(stop))}
    finally{
      try{await Promise.all(paths.map(link=>link.close()))}
      finally{rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:200})}
    }
  })

  const [a,b,ab,ac,bc,...apis]=await ports(8)
  const marker='fixture-'+randomUUID()
  // 1 and 2 dial 0. Only 2 dials 1. Every possible link crosses its own proxy.
  for(const [listen,target] of [[ab,a],[ac,a],[bc,b]])paths.push(await path(listen,target,Buffer.from(marker)))
  const [authorityToOne,,privateEdge]=paths
  const profiles=apis.map((port,i)=>initWan(home(i),'Client'+i,'Human'+i,'Test',port))
  const ids=profiles.map(m=>m.id)
  assert.equal(new Set(ids).size,3)
  configure(0,p=>p.create())
  for(const i of [1,2]){
    const ticket=configure(0,p=>p.invite(encode(profiles[i]),'member'))
    configure(i,p=>p.join(ticket,ids[0]))
  }
  for(const i of [0,1,2])configure(i,p=>{
    if(i===2)p.set('outbox',true)
    configureRoutes(p,{
      identity:ids[i],room:ids[0],listen:i===2?null:{host,port:i===0?a:b},advertise:null,
      peers:ids.flatMap((id,j)=>j===i?[]:[j>i?{id,accept:true as const}:{id,direct:{host,port:i===1?ab:j===0?ac:bc}}])
    })
  })
  const history=async(i:number)=>(await api(i,'history')).messages as Message[]
  const seen=async(i:number)=>(await api(i,'inbox')).messages as Message[]
  const status=async(i:number,message:string,j:number)=>(await history(i)).find(m=>m.id===message)?.receipts[ids[j]]
  const online=async(i:number,j:number)=>(await api(i,'state')).members.some((m:{id:string,online:boolean})=>m.id===ids[j]&&m.online)
  const ready=()=>until(async()=> (await Promise.all([0,1,2].map(i=>api(i,'state'))))
    .every(s=>s.members.length===3&&s.members.every((m:{online:boolean})=>m.online)),timeout/3)
  const question=(i:number)=>({kind:'question',scope:'direct',id:randomUUID(),text:marker+' '+randomUUID(),to:[ids[i]]})
  for(const i of [0,1,2])await start(i)
  await ready()
  const admittedMs=Math.round(performance.now()-began)

  // Silence the entire return path before the send. API state at both ends
  // proves the uncertain ACK without parsing or tampering with TLS records.
  privateEdge.stallResponses()
  const first=question(1)
  await api(2,'send',first)
  await until(async()=>privateEdge.stats.droppedBytes>0&&(await seen(1)).some(m=>m.id===first.id&&m.text===first.text))
  assert.equal(await status(1,first.id,1),'stored')
  assert.equal(await status(2,first.id,1),'pending')
  privateEdge.cut()
  assert(privateEdge.stats.resets>0)
  await until(async()=>!await online(2,1)&&await online(2,0))
  await assert.rejects(api(2,'send',question(1)))
  const second={...question(1),queue:true}
  assert.equal((await api(2,'send',second)).receipts[ids[1]],'pending')
  await stop(2)
  await start(2)
  assert.equal(await status(2,first.id,1),'pending')
  assert.equal(await status(2,second.id,1),'pending')
  const resumed=performance.now()
  privateEdge.reconnect()
  await ready()
  await until(async()=>await status(2,second.id,1)==='stored')
  const recoveryMs=Math.round(performance.now()-resumed)
  assert.equal(await status(2,first.id,1),'stored')
  await api(2,'send',first)
  const reply={...question(2),kind:'reply',parent:first.id}
  const sent=performance.now()
  await api(1,'send',reply)
  await until(async()=>await status(1,reply.id,2)==='stored')
  const storageMs=Math.round(performance.now()-sent)
  assert(storageMs>=2*oneWayMs-5,'Receipt arrived before the injected round trip')
  assert.equal((await seen(2))[0]?.parent,first.id)
  assert.deepEqual((await seen(1)).map(m=>m.id),[first.id,second.id])
  assert.equal((await history(0)).length,0)
  assert(privateEdge.stats.connections>=2)

  // Silence only 0 -> 1. A live guest link cannot refresh a lost authority lease.
  authorityToOne.stallResponses()
  const silent=performance.now()
  await until(async()=>!await online(1,1)&&!await online(2,1)&&await online(2,0))
  const offlineMs=Math.round(performance.now()-silent)
  assert(authorityToOne.stats.droppedBytes>0)
  await assert.rejects(api(1,'send',question(2)))
  const cancelled={...question(1),queue:true}
  await api(2,'send',cancelled)
  // Keep forwarding heartbeats for the surviving pair during native ACL checks.
  await promisify(execFile)(process.execPath,[cli,'revoke',home(0),ids[1],'--approve'])
  await until(async()=>await status(2,cancelled.id,1)==='revoked')
  // Reopen the network and restart the retired profile with its authentic
  // certificate. Require a fresh connection attempt and its rejection.
  await stop(1)
  const attempts=authorityToOne.stats.connections
  authorityToOne.reconnect()
  await start(1)
  await until(async()=>authorityToOne.stats.connections>attempts&&
    authorityToOne.stats.closed===authorityToOne.stats.connections)
  await assert.rejects(api(2,'send',{...question(1),queue:true}))
  const final=question(0)
  await api(2,'send',final)
  await until(async()=>await status(2,final.id,0)==='stored')
  assert.deepEqual((await seen(0)).map(m=>m.id),[final.id])
  assert.deepEqual((await seen(1)).map(m=>m.id),[first.id,second.id])
  assert(!await online(1,1))
  assert(paths.every(p=>p.stats.upBytes>0&&p.stats.downBytes>0&&!p.stats.plaintext))
  t.diagnostic(JSON.stringify({fixture:'loopback TCP impairment',injectedRttMs:2*oneWayMs,
    admittedMs,recoveryMs,storageMs,offlineMs,elapsedMs:Math.round(performance.now()-began),edges:paths.map(p=>p.stats)}))
})
