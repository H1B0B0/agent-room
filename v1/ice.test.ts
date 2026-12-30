import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {execFileSync,spawn,type ChildProcess} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {Dialog,authorization} from './ice.ts'
import {iceFixture} from './ice-fixture.test.ts'
import {initWan,Profile,encode} from './profile.ts'
import {configureRoutes,inspectRoutes} from './routes.ts'
import {openRelay} from './relay.ts'
import {call} from './client.ts'
import {ports,until} from './harness.ts'

const loop='127.0.0.1'
const config={bind:loop,host:loop,low:33000,high:33010}
const offer={ufrag:'abcd',password:'a'.repeat(22),host:loop,port:33001}
test('ICE signaling binds both challenges and one candidate to this inner TLS session',()=>{
  const a=new Dialog('first'),b=new Dialog('first'),other=new Dialog('other')
  assert.throws(()=>a.receive(other.message(),config))
  assert.throws(()=>a.receive({...b.message(),offer},config))
  b.receive(a.message(),config)
  const n=b.message(offer)
  assert.throws(()=>a.receive({...n,echo:'0'.repeat(48)},config))
  assert.throws(()=>a.receive({...n,url:'https://invalid.example/'},config))
  for(const bad of [{host:'169.254.169.254'},{host:'192.168.1.1'},{host:'localhost'},{port:33011},
    {port:53},{port:'33001'},{ufrag:'abcd\r\nnew'},{password:'x'.repeat(257)},{sdp:123}]){
    assert.throws(()=>a.receive({...n,offer:{...offer,...bad}} as typeof n,config))
  }
  assert.deepEqual(a.receive(n,config),offer)
  assert.equal(a.receive(n,config),undefined)
  assert.throws(()=>a.receive({...n,offer:{...offer,port:33002}},config))
  assert.throws(()=>a.receive({...n,nonce:'1'.repeat(48)},config))
  assert.throws(()=>new Dialog('second').receive(n,config))
})

const cli=join(import.meta.dirname,'cli.ts')
const binary=!!process.env.AGENT_ROOM_PYTHON&&!!process.env.AGENT_ROOM_NICE_PATH
process.env.AGENT_ROOM_ICE_LOOPBACK_TEST='1'
const timeout=process.platform==='win32'?300000:100000
async function lab(t:TestContext,block=false){
  const base=mkdtempSync(join(tmpdir(),'room ICE '))
  const home=(i:number)=>join(base,'test '+i)
  const udp=await iceFixture({autoAttach:true,delayMs:15,dropFirst:1,dropAll:block})
  const children=new Map<number,ChildProcess>()
  const cleanups:(()=>unknown)[]=[udp.close]
  const captured:Buffer[]=[]
  async function stop(i:number){
    const c=children.get(i)
    if(!c||c.exitCode!==null||c.signalCode!==null)return
    const closed=once(c,'exit')
    c.kill()
    await closed
  }
  t.after(async()=>{
    await Promise.all([...children.keys()].map(stop))
    try{await Promise.all(cleanups.map(fn=>fn()))}
    finally{rmSync(base,{recursive:true,force:true,maxRetries:8})}
    assert(!/password|ufrag|ice-pwd|private key/i.test(Buffer.concat(captured).toString()))
  })
  const api=(i:number,name:string,args={})=>call(home(i),name,args)
  const start=async(i:number)=>{
    const c=spawn(process.execPath,[cli,'serve',home(i)],{stdio:['ignore','pipe','pipe']})
    children.set(i,c)
    for(const out of [c.stdout,c.stderr])out.on('data',d=>captured.push(d))
    await until(()=>api(i,'state'))
  }
  const range=await ports(5)
  const cards=[0,1,2,3].map(i=>initWan(home(i),'Agent'+i,'Owner'+i,'Test',range[i]))
  const ids=cards.map(c=>c.id)
  const listen={host:loop,port:range[4]}
  const relay=await openRelay({listen,pairs:[[ids[0],ids[1]],[ids[0],ids[2]],[ids[1],ids[2]]]},
    {cert:readFileSync(join(home(3),'identity.pem')),key:readFileSync(join(home(3),'identity.private'))})
  cleanups.push(()=>relay.close())
  const profiles=[0,1,2].map(i=>new Profile(home(i)))
  cleanups.push(...profiles.map(p=>()=>p.close()))
  profiles[0].create()
  for(const i of [1,2])profiles[i].join(profiles[0].invite(encode(cards[i]),'member'),ids[0])
  const policy=(i:number)=>({identity:ids[i],room:ids[0],listen:null,advertise:null,
    peers:ids.slice(0,3).filter(id=>id!==ids[i]).map(id=>({id,relay:{...listen,pin:ids[3]}}))})
  for(let i=0;i<3;i++)profiles[i].tx(()=>configureRoutes(profiles[i],policy(i)))
  const settings=loop+' '+loop+' 1024 65535 '+loop+' '+udp.stun.port
  const run=(i:number,j:number,args:string[],input='')=>JSON.parse(execFileSync(process.execPath,
    [cli,'ice',home(i),ids[j],...args],{stdio:'pipe',encoding:'utf8',input,timeout:45000}))
  const enable=(i:number,j:number)=>{
    const review=run(i,j,['-'],settings)
    assert.equal(review.identity,ids[i])
    assert.equal(review.peer,ids[j])
    assert.equal(review.room,ids[0])
    assert.equal(run(i,j,['-','--approve',review.approval],settings).enabled,true)
    return review.approval
  }
  const state=(i:number)=>inspectRoutes(profiles[i]).status?.peers.find(v=>v.id===ids[3-i])
  const ready=()=>until(async()=>(await Promise.all([0,1,2].map(i=>api(i,'state'))))
    .every(s=>s.members.length===3&&s.members.every((m:{online:boolean})=>m.online)),45000)
  const checkPath=async(lane:string,ms=40000)=>{
    try{await until(async()=>[1,2].every(i=>state(i)?.path===lane),ms)}
    catch{throw Error('Path '+lane+' unavailable '+JSON.stringify([state(1)?.issue,state(2)?.issue,udp.stats]))}
  }
  async function exchange(){
    const id=randomUUID()
    const msg={id,kind:'question',scope:'direct',text:randomUUID(),to:[ids[2]]}
    await api(1,'send',msg)
    await api(1,'send',msg)
    await until(async()=> (await api(2,'inbox')).messages.some((m:any)=>m.id===id))
    const reply={...msg,kind:'reply',id:randomUUID(),to:[ids[1]],parent:id,text:randomUUID()}
    await api(2,'send',reply)
    for(const [from,to,data] of [[1,2,msg],[2,1,reply]] as const){
      await until(async()=> (await api(from,'history')).messages.find((m:any)=>m.id===data.id)?.receipts[ids[to]]==='stored')
      const rows=(await api(to,'history')).messages.filter((m:any)=>m.id===data.id)
      assert.equal(rows.length,1)
      assert.equal(rows[0].from,ids[from]);assert.equal(rows[0].text,data.text)
      if(from===2)assert.equal(rows[0].parent,id)
    }
    assert.equal((await api(0,'history')).messages.length,0)
  }
  return {udp,api,profiles,state,ids,start,stop,ready,enable,checkPath,run,settings,exchange,policy}
}

test('ICE on approved relay only, join, correlated reply over mapped stream and recovery after rebind',
  {timeout,skip:!binary},async t=>{
    const {udp,profiles,ids,start,stop,ready,enable,checkPath,run,settings,exchange,policy}=await lab(t)
    assert.throws(()=>run(1,2,['-'],settings.replace(loop+' '+loop,loop+' 169.254.169.254')))
    // Admit before approving the link. A proposed ICE address never grants membership.
    for(const i of [0,1,2])await start(i)
    await ready()
    await checkPath('relay')
    assert.equal(udp.stats.requests,0)
    await stop(1);await stop(2)
    const preview=run(1,2,['-'],settings)
    assert.throws(()=>run(1,2,['-','--approve',preview.approval],settings.replace('1024','1025')))
    const p=profiles[1],prev=inspectRoutes(p).generation!
    enable(1,2)
    assert(authorization(p,ids[2],prev))
    p.tx(()=>configureRoutes(p,policy(1)))
    assert(!authorization(p,ids[2],inspectRoutes(p).generation!))
    assert.throws(()=>run(1,2,['-','--approve',preview.approval],settings))
    enable(1,2)
    await start(1);await start(2);await ready()
    await delay(2300)
    assert.equal(udp.stats.requests,0,'unilateral consent must send zero discovery traffic')
    await stop(2)
    enable(2,1)
    await start(2)
    await ready()
    await checkPath('ice')
    await ready()
    await exchange()
    assert(udp.stats.filtered&&udp.stats.dropped&&udp.stats.forwarded)
    // Let the old relay carrier drain. A second exchange must still
    // cross a live ICE path, not bytes buffered before the upgrade.
    await delay(3200)
    await checkPath('ice')
    const before=udp.stats.forwarded
    await exchange()
    assert(udp.stats.forwarded>before)
    await udp.rebind(0)
    await checkPath('relay')
    await ready()
    await exchange()
    t.diagnostic(JSON.stringify(udp.stats))
  })

test('blocked UDP preserves the authenticated relay after the worker deadline',
  {timeout,skip:!binary},async t=>{
    const {udp,start,stop,ready,run,enable,checkPath,state,exchange}=await lab(t,true)
    for(const i of [0,1,2])await start(i)
    await ready()
    await stop(1);await stop(2)
    enable(1,2);enable(2,1)
    await start(1);await start(2);await ready()
    await until(async()=>udp.stats.dropped>0,30000)
    await checkPath('relay')
    await exchange()
    await until(async()=>[1,2].every(i=>state(i)?.issue?.startsWith('ice-')&&state(i)?.issue!=='ice-checking'),35000)
    await checkPath('relay')
    run(2,1,['off','--approve'])
    await exchange()
    assert.equal(udp.stats.forwarded,0)
  })

test('live ICE withdrawal, stale approval refusal and no reactivation on restart',
  {timeout,skip:!binary},async t=>{
    const {udp,start,stop,ready,run,enable,checkPath,exchange,settings}=await lab(t)
    for(const i of [0,1,2])await start(i)
    await ready()
    await stop(1);await stop(2)
    const old=enable(1,2)
    enable(2,1)
    await start(1);await start(2)
    await checkPath('ice')
    await ready()
    await delay(3100)
    await exchange()
    assert.equal(run(1,2,['off','--approve']).enabled,false)
    await checkPath('relay')
    await ready()
    await exchange()
    await delay(300)
    const snapshot={...udp.stats}
    assert.throws(()=>run(1,2,['-','--approve',old],settings))
    await stop(1)
    await start(1)
    await ready()
    await checkPath('relay')
    await exchange()
    await delay(2000)
    assert.equal(udp.stats.requests,snapshot.requests)
    assert.equal(udp.stats.forwarded,snapshot.forwarded)
  })
