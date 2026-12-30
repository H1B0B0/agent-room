// Real owner commands, fresh identities and libnice. Every UDP mapping is
// synthetic, on loopback only. No network listener other than the local API
// and the per-attempt UDP sockets is configured.
import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {spawn,type ChildProcess} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {call} from './client.ts'
import {ports,until} from './harness.ts'
import {iceFixture} from './ice-fixture.test.ts'
import {createPrivate,storage} from './platform.ts'
import {decode,encode,initWan,Profile} from './profile.ts'
import {inspectRoutes} from './routes.ts'

const cli=join(import.meta.dirname,'cli.ts')
const enabled=!!process.env.AGENT_ROOM_PYTHON&&!!process.env.AGENT_ROOM_NICE_PATH
const options={timeout:process.platform==='win32'?480000:180000,skip:!enabled}
const env={...process.env,AGENT_ROOM_ICE_LOOPBACK_TEST:'1'}
const alter=(s:string)=>s.slice(0,-3)+(s.at(-3)==='A'?'B':'A')+s.slice(-2)
type Mapping=Awaited<ReturnType<typeof iceFixture>>
type Observed={id:string,online:boolean}

async function room(t:TestContext,count:number){
  const root=mkdtempSync(join(tmpdir(),'room meet '))
  const home=(i:number)=>join(root,'peer '+i)
  const profiles:Profile[]=[],mappings:Mapping[]=[]
  const running=new Map<ChildProcess,Promise<number|null>>()
  const serving=new Set<number>()
  const logs:Buffer[]=[],secrets:string[]=[]
  t.after(async()=>{
    const done=[...running.values()]
    for(const child of running.keys())child.kill()
    await Promise.all(done)
    for(const u of mappings)u.close()
    for(const p of profiles)p.close()
    rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:100})
    const output=Buffer.concat(logs).toString()
    assert(!/private key|ice-pwd|password|ufrag/i.test(output))
    assert(!secrets.some(s=>output.includes(s)),'Private signal, invitation or credential in CLI output')
  })
  const cards=(await ports(count)).map((port,i)=>initWan(home(i),'Peer'+i,'Owner'+i,'Test',port))
  const ids=cards.map(c=>c.id)
  for(const i of ids.keys()){
    profiles.push(new Profile(home(i)))
    secrets.push(JSON.parse(readFileSync(join(home(i),'agent.json'),'utf8')).token)
  }
  const host=profiles[0]
  host.tx(()=>host.create())
  for(let i=1;i<count;i++){
    const ticket=host.tx(()=>host.invite(encode(cards[i]),'member'))
    secrets.push(ticket,decode(ticket).code)
  }
  const api=(i:number,name='state',args={})=>call(home(i),name,args)
  const lane=(i:number,j:number)=>inspectRoutes(profiles[i]).status?.peers.find(r=>r.id===ids[j])?.path
  async function online(i:number,j:number){
    return (await api(i)).members.some((m:Observed)=>m.id===ids[j]&&m.online)
  }
  async function waitLink(i:number,j:number,on=true){
    await until(async()=>[lane(i,j),lane(j,i)].every(p=>on?p==='ice':p!=='ice')&&
      await online(i,j)===on&&await online(j,i)===on,40000)
  }

  // spawn keeps the local mapping fixture responsive while an approval
  // waits for its signal. Never include inputs or argv in test diagnostics.
  function launch(args:string[],input:string,service=false,recipe=false){
    let executable=process.execPath,argv=[cli,...args]
    const vars:NodeJS.ProcessEnv={...env}
    if(recipe){
      // The documented native PowerShell pipeline, for a guest whose
      // service is already running. Only fixed commands and local paths.
      assert(process.platform==='win32'&&!service&&args[1]==='answer'&&[5,7].includes(args.length))
      const dir=join(root,randomUUID()),cfg=join(dir,'ice.txt'),file=join(dir,'offer.txt')
      createPrivate(dir)
      const [line,packet]=input.split(/\r?\n/)
      writeFileSync(cfg,line+'\r\n',{flag:'wx',mode:0o600})
      writeFileSync(file,packet+'\r\n',{flag:'wx',mode:0o600})
      storage(dir,[cfg,file])
      executable=join(process.env.SystemRoot!,'System32','WindowsPowerShell','v1.0','powershell.exe')
      Object.assign(vars,{LAB_NODE:process.execPath,LAB_CLI:cli,LAB_CONFIG:cfg,LAB_SIGNAL:file,
        LAB_HOME:args[2],LAB_PEER:args[3],LAB_OUT:args[4],LAB_APPROVE:args[6]??''})
      const script=`
        $ErrorActionPreference='Stop'
        $extra=@()
        if ($env:LAB_APPROVE) { $extra=@('--approve',$env:LAB_APPROVE) }
        Get-Content -LiteralPath $env:LAB_CONFIG,$env:LAB_SIGNAL | & $env:LAB_NODE $env:LAB_CLI meet answer $env:LAB_HOME $env:LAB_PEER $env:LAB_OUT @extra
        exit $LASTEXITCODE
      `
      argv=['-NoProfile','-NonInteractive','-NoLogo','-Command',script]
    }
    const child=spawn(executable,argv,{stdio:'pipe',env:vars,windowsHide:true})
    const out:Buffer[]=[]
    child.stdout.on('data',b=>{out.push(b);logs.push(b)})
    child.stderr.on('data',b=>logs.push(b))
    child.stdin.on('error',()=>{})
    child.stdin.end(recipe?'':input)
    const timer=service?null:setTimeout(()=>child.kill(),45000)
    const done=new Promise<number|null>(resolve=>{
      child.once('error',()=>resolve(null))
      child.once('close',code=>{
        if(timer)clearTimeout(timer)
        running.delete(child)
        resolve(code)
      })
    })
    running.set(child,done)
    return {child,done,text:()=>Buffer.concat(out).toString()}
  }
  async function run(args:string[],input='',refuse=false,recipe=false){
    const proc=launch(args,input,false,recipe)
    assert.equal(await proc.done,refuse?1:0,(args[1]??'CLI')+(refuse?' must refuse':' failed'))
    return proc.text()
  }
  async function publish(i:number,j:number,op:'offer'|'answer',input:string,negative=false){
    const dir=join(root,randomUUID()),file=join(dir,'signal.txt'),start=!serving.has(i)
    const args=['meet',op,home(i),ids[j],dir,...(start?['--start']:[])]
    if(negative){
      await run(args,input.replace('127.0.0.1 127.0.0.1','127.0.0.1 169.254.169.254'),true)
      if(op==='answer'){
        await run(args,alter(input),true)
        await run(['meet',op,home(2),ids[j],dir,'--start'],input,true)
      }
    }
    const recipe=op==='answer'&&!start&&process.platform==='win32'
    const review=JSON.parse(await run(args,input,false,recipe))
    assert(review.identity===ids[i]&&review.peer===ids[j]&&review.room===ids[0])
    assert(typeof review.approval==='string'&&review.approval.length>0)
    const approved=[...args,'--approve',review.approval]
    if(negative){
      await run(approved,input.replace('1024 65535','1025 65535'),true)
      assert(!existsSync(file))
      if(op==='offer')assert.equal(mappings[0].stats.requests,0)
      else assert.equal(profiles[i].list.revision,0)
    }
    if(start){
      const proc=launch(approved,input,true)
      await until(async()=>proc.child.exitCode!==null||proc.child.signalCode!==null||
        existsSync(file)&&!!await api(i),45000)
      assert(proc.child.exitCode===null&&proc.child.signalCode===null,op+' did not start the service')
      serving.add(i)
    }else await run(approved,input,false,recipe)
    storage(dir,[file])
    const signal=readFileSync(file,'utf8').trim()
    assert(signal.length>64)
    const payload=signal.split('.')[1]
    assert(payload&&payload.length>64)
    secrets.push(signal,payload)
    JSON.parse(Buffer.from(payload,'base64url').toString(),(k,v)=>{
      if(k==='password'&&typeof v==='string')secrets.push(v)
      return v
    })
    return signal
  }
  async function link(i:number,j:number,{negative=false,blocked=false}={}){
    const udp=await iceFixture({autoAttach:true,delayMs:25,dropFirst:1,dropAll:blocked})
    mappings.push(udp)
    const local='127.0.0.1 127.0.0.1 1024 65535 127.0.0.1 '+udp.stun.port
    const offer=await publish(i,j,'offer',local,negative)
    assert.equal(udp.stats.forwarded,0)
    const answer=await publish(j,i,'answer',local+'\r\n'+offer,negative)
    const finish=['meet','finish',home(i),ids[j],'--approve']
    if(negative){
      await run(finish,alter(answer),true)
      await run(['meet','finish',home(i),ids[2],'--approve'],answer,true)
      assert.equal(host.list.members.length,1,'an answer alone cannot admit a member')
      assert.equal(udp.stats.forwarded,0)
    }
    await run(finish,answer)
    if(!blocked){
      await waitLink(i,j)
      assert(udp.stats.requests>=2&&udp.stats.dropped>=1&&udp.stats.forwarded>0)
    }
    await run(finish,answer,true)
    if(negative)await run(['meet','answer',home(j),ids[i],join(root,randomUUID())],local+'\n'+offer,true)
    return {...udp,replay:()=>run(
      ['meet','answer',home(j),ids[i],join(root,randomUUID())],local+'\r\n'+offer,true)}
  }
  return {profiles,link,ids,api,lane,online,waitLink,run,home}
}

test('two signed files bootstrap admission without a relay, then three agents maintain private ICE links',options,async t=>{
  const {profiles,link,ids,api,waitLink,run,home}=await room(t,3)
  const first=await link(0,1,{negative:true})
  const second=await link(0,2)
  await waitLink(0,1)
  await until(async()=>profiles.every(p=>p.list.members.length===3))
  const pair=await link(1,2)
  await Promise.all([waitLink(0,1),waitLink(0,2)])
  for(const [i,p] of profiles.entries()){
    const routes=inspectRoutes(p)
    assert(!routes.listen&&!routes.peers?.some(v=>v.relay||v.direct||v.accept))
    const state=await api(i)
    assert.equal(state.members.filter((m:Observed)=>m.online).length,3)
  }
  async function exchange(path:Pick<Mapping,'stats'>){
    const question={id:randomUUID(),scope:'direct',kind:'question',text:randomUUID(),to:[ids[2]]}
    const reply={...question,id:randomUUID(),kind:'reply',parent:question.id,text:randomUUID(),to:[ids[1]]}
    const previous=path.stats.forwarded
    await api(1,'send',question)
    await api(1,'send',question)
    await until(async()=> (await api(2,'inbox')).messages.some((m:any)=>m.id===question.id))
    await api(2,'send',reply)
    for(const [from,to,message] of [[1,2,question],[2,1,reply]] as const){
      await until(async()=> (await api(from,'history')).messages.find((m:any)=>m.id===message.id)?.receipts[ids[to]]==='stored')
      const records=(await api(to,'history')).messages.filter((m:any)=>m.id===message.id)
      assert.equal(records.length,1)
      assert.equal(records[0].from,ids[from])
      assert.equal(records[0].text,message.text)
      if(from===2)assert.equal(records[0].parent,question.id)
    }
    assert(path.stats.forwarded>previous)
    assert.equal((await api(0,'history')).messages.length,0)
  }
  await exchange(pair)
  await run(['meet','off',home(1),ids[2],'--approve'])
  await waitLink(1,2,false)
  await Promise.all([waitLink(0,1),waitLink(0,2)])
  await pair.replay()
  const restored=await link(1,2)
  await exchange(restored)
  for(const i of [1,2])assert.equal((await api(i,'history')).messages.length,4)
  await second.rebind(0)
  await waitLink(0,2,false)
  await waitLink(0,1)
  await run(['revoke',home(0),ids[1],'--approve'])
  await waitLink(0,1,false)
  assert(!profiles[0].list.members.some(m=>m.id===ids[1]))
  t.diagnostic(JSON.stringify([first.stats,second.stats,pair.stats,restored.stats]))
})

test('blocked UDP never admits the guest or starts a fallback without authorization',options,async t=>{
  const {profiles,link,ids,run,home,online,lane}=await room(t,2)
  const udp=await link(0,1,{blocked:true})
  await until(async()=>udp.stats.dropped>=2,30000)
  assert.equal(udp.stats.forwarded,0)
  assert.equal(profiles[0].list.members.length,1)
  assert(!(await online(0,1))&&!(await online(1,0)))
  for(const i of [0,1])assert([undefined,'offline'].includes(lane(i,1-i)))
  // A withdrawn endpoint can't stop retransmissions from a remote worker.
  // Withdraw both grants before letting the simulated network recover.
  await Promise.all([0,1].map(i=>run(['meet','off',home(i),ids[1-i],'--approve'])))
  await delay(500)
  udp.dropAll(false)
  await delay(1400)
  assert.equal(udp.stats.forwarded,0)
  assert.equal(profiles[0].list.members.length,1)
})
