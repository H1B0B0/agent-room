// Interactive CLI over pipes in the isolated loopback lab only. Each owner
// sees just the other owner's card and signal, copied as ordinary files.
import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {basename,dirname,isAbsolute,join,relative} from 'node:path'
import {constants,copyFileSync,existsSync,lstatSync,mkdtempSync,readFileSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {setTimeout as sleep} from 'node:timers/promises'
import {iceFixture} from './ice-fixture.test.ts'
import {createPrivate,storage} from './platform.ts'
import {call} from './client.ts'
import {Profile} from './profile.ts'

const enabled=!!process.env.AGENT_ROOM_PYTHON&&!!process.env.AGENT_ROOM_NICE_PATH
const timeout=process.platform==='win32'?450000:240000
const cwd=dirname(import.meta.dirname)
const loop='127.0.0.1'

function owner(t:TestContext,base:string,role:'host'|'join',fr:boolean){
  const root=mkdtempSync(join(base,role+' '))
  const proc=spawn(process.execPath,['v1/cli.ts','guide',...(fr?['--fr']:[])],{
    cwd,windowsHide:true,stdio:'pipe',env:{...process.env,
      AGENT_ROOM_ICE_LOOPBACK_TEST:'1',AGENT_ROOM_GUIDE_TEST_ROOT:root}
  })
  const stop=()=>{if(proc.exitCode===null&&proc.signalCode===null)proc.kill()}
  t.signal.addEventListener('abort',stop,{once:true})
  let output='',errors='',closed=false
  proc.stdin.on('error',()=>{})
  proc.stdout.setEncoding('utf8').on('data',s=>{output+=s})
  proc.stderr.setEncoding('utf8').on('data',s=>{errors+=s})
  const done=new Promise<void>(resolve=>{
    proc.on('error',stop)
    proc.once('close',()=>{closed=true;t.signal.removeEventListener('abort',stop);resolve()})
  })
  const lines=()=>output.split(/\r?\n/).slice(0,-1)
  const has=(marker:string)=>lines().includes(marker)
  // Never include stdout, stdin or untrusted file contents in a test error.
  async function wait(label:string,ready:()=>boolean,budget=55000){
    const end=performance.now()+budget
    while(!ready()){
      if(closed||performance.now()>=end){
        const status=['CHECK FAILED','TIMEOUT','LINK LOST','Cancelled or refused.','Annulé ou refusé.']
          .find(has)??(closed?'exited':'test deadline')
        throw Error(role+' did not reach '+label+' ('+status+')')
      }
      await sleep(25)
    }
  }
  function enter(value:string){
    if(value==='EOF')proc.stdin.end()
    else proc.stdin.write(value+'\n')
  }
  async function prompt(name:string,value:string){
    await wait(name,()=>has('['+name+']'))
    enter(value)
  }
  async function prepare(port:number){
    await prompt('MODE',role)
    await prompt('RUNTIME','CHECK')
    await prompt('BIND',loop)
    await prompt('STUN',loop+':'+port)
    await prompt('PORTS','1024-65535')
    await wait('PROBE',()=>has('[PROBE]'))
  }
  async function value(label:string,n=0){
    const read=()=>lines().filter(line=>line.startsWith(label+' '))[n]
    await wait(label,()=>!!read())
    return read().slice(label.length+1)
  }
  function local(file:string){
    const stat=lstatSync(file),path=relative(root,realpathSync.native(file))
    assert(isAbsolute(file)&&path&&!isAbsolute(path)&&!path.startsWith('..')&&!stat.isSymbolicLink())
    return stat
  }
  const paths:string[]=[]
  async function sent(name:'card.txt'|'signal.txt'){
    const file=await value('SEND',name==='card.txt'?0:1)
    assert(basename(file)===name&&local(file).isFile())
    paths.push(file)
    return file
  }
  async function create(){
    enter('PROBE')
    await prompt('CREATE','CREATE')
    const id=await value('ID'),inbox=await value('INBOX')
    assert(/^[a-f0-9]{64}$/.test(id)&&local(inbox).isDirectory())
    const profile=join(dirname(inbox),'profile')
    assert(local(profile).isDirectory())
    paths.push(join(inbox,'card.txt'),join(inbox,'signal.txt'))
    return {id,inbox,profile,card:await sent('card.txt')}
  }
  async function exit(success:boolean,budget?:number){
    await wait('exit',()=>closed,budget)
    assert(proc.exitCode!==null&&(success?proc.exitCode===0:proc.exitCode!==0),
      role+' unexpected guide exit')
    if(success)assert(!paths.some(p=>existsSync(p)),'A transfer file remained after STOP')
    else assert(errors.trim()||/cancel|refus|lost|abort|stop|failed/i.test(output),
      'Missing failure diagnostic')
  }
  function clean(secrets:string[]){
    const log=output+'\n'+errors
    assert(!/BEGIN .*PRIVATE KEY|ice-pwd|["'](?:password|ufrag|token)["']\s*:/i.test(log))
    assert(!secrets.some(s=>log.includes(s)),'Credential or private signal in guide output')
  }
  return {prepare,enter,create,prompt,sent,exit,clean,has,done,stop,
    pass:()=>wait('PASS ICE',()=>has('PASS ICE')&&has('[STOP]')),
    lost:()=>wait('LINK LOST',()=>has('LINK LOST')),
    sends:()=>lines().filter(s=>s.startsWith('SEND ')).length}
}

type Scenario='stop'|'save'|'replay'|'lost'|'reject'|'cancel'|'blocked'
test('guide CLI · two clean starts, stale signal, live loss, refusal, cancellation and blocked UDP',
  {timeout,skip:!enabled},async t=>{
    const base=mkdtempSync(join(realpathSync.native(tmpdir()),'guide lab '))
    t.after(()=>rmSync(base,{recursive:true,force:true,maxRetries:10,retryDelay:100}))
    const saved=join(base,'saved')
    createPrivate(saved)
    const ids=new Set<string>(),secrets:string[]=[]
    function copy(file:string,inbox:string){
      const dest=join(inbox,basename(file))
      copyFileSync(file,dest,constants.COPYFILE_EXCL)
      return dest
    }
    function signal(file:string){
      const wire=readFileSync(file,'utf8').trim(),body=wire.split('.')[1]
      assert(body&&body.length>64)
      const data=JSON.parse(Buffer.from(body,'base64url').toString())
      secrets.push(wire,body,data.candidate.password)
      if(data.invitation){
        secrets.push(data.invitation,JSON.parse(Buffer.from(data.invitation,'base64url').toString()).code)
      }
      return file
    }
    async function trial(scenario:Scenario){
      const udp=await iceFixture({probes:2,autoAttach:true,dropFirst:1,delayMs:20,dropAll:scenario==='blocked'})
      const fr=scenario==='save'
      const a=owner(t,base,'host',fr),b=owner(t,base,'join',fr)
      const both=[a,b]
      try{
        await Promise.all(both.map(p=>p.prepare(udp.stun.port)))
        assert.equal(udp.stats.requests,0)
        if(scenario==='cancel'){
          a.enter('NO');b.enter('EOF')
          await Promise.all(both.map(p=>p.exit(false)))
          assert.equal(udp.stats.requests,0)
          assert(both.every(p=>p.sends()===0))
          return
        }
        const [alice,blake]=await Promise.all(both.map(p=>p.create()))
        assert.equal(udp.stats.probes,2)
        const afterProbe=udp.stats.requests
        for(const {id,profile} of [alice,blake]){
          assert(!ids.has(id),'Reused a previous test identity')
          ids.add(id)
          for(const file of ['agent.json','viewer.private']){
            const data=JSON.parse(readFileSync(join(profile,file),'utf8'))
            secrets.push(file==='agent.json'?data.token:data)
          }
        }
        copy(alice.card,blake.inbox)
        copy(blake.card,alice.inbox)
        await Promise.all([a.prompt('VERIFY',blake.id),b.prompt('VERIFY',scenario==='reject'?blake.id:alice.id)])
        if(scenario==='reject'){
          await a.prompt('OFFER','NO')
          await Promise.all(both.map(p=>p.exit(false)))
          assert(!b.has('[READY]')&&both.every(p=>p.sends()===1))
          assert.equal(udp.stats.requests,afterProbe)
          return
        }
        await b.prompt('READY','READY')
        if(scenario==='replay'){
          copy(join(saved,'signal.txt'),blake.inbox)
          await a.prompt('OFFER','EOF')
          await Promise.all(both.map(p=>p.exit(false)))
          assert(!b.has('[ANSWER]')&&both.every(p=>p.sends()===1))
          assert.equal(udp.stats.requests,afterProbe)
          return
        }
        await a.prompt('OFFER','OFFER')
        const offer=signal(await a.sent('signal.txt'))
        if(scenario==='save')storage(saved,[copy(offer,saved)])
        copy(offer,blake.inbox)
        await b.prompt('ANSWER','ANSWER')
        copy(signal(await b.sent('signal.txt')),alice.inbox)
        await a.prompt('FINISH','FINISH')
        if(scenario==='blocked'){
          // Allow the native connectivity-check deadline to elapse. Neither
          // guide may invite a test or claim success on a blocked path.
          await Promise.all(both.map(p=>p.exit(false,90000)))
          assert(both.every(p=>!p.has('[TEST]')&&!p.has('PASS ICE')&&p.sends()===2))
          assert(udp.stats.dropped>0&&udp.stats.forwarded===0)
          return
        }
        await Promise.all(both.map(p=>p.prompt('TEST','TEST')))
        await Promise.all(both.map(p=>p.pass()))
        assert(udp.stats.dropped>0&&udp.stats.forwarded>0)
        const histories=await Promise.all([alice,blake].map(async p=>(await call(p.profile,'history')).messages))
        for(const history of histories){
          assert.equal(history.length,2)
          const [q,r]=history
          assert(q.kind==='question'&&r.kind==='reply'&&q.id===r.parent&&q.id!==r.id)
          assert(q.from===alice.id&&r.from===blake.id&&q.to[0]===r.from&&r.to[0]===q.from)
          assert(q.receipts[r.from]==='stored'&&r.receipts[q.from]==='stored')
          assert(history.every((m:any,i:number)=>m.id===histories[0][i].id&&m.text===histories[0][i].text))
        }
        if(scenario==='lost'){
          await udp.rebind(0)
          await Promise.all(both.map(p=>p.lost()))
          await Promise.all(both.map(p=>p.exit(false)))
        }else{
          for(const p of both)p.enter('STOP')
          await Promise.all(both.map(p=>p.exit(true)))
          for(const [local,peer] of [[alice,blake],[blake,alice]]){
            const p=new Profile(local.profile)
            try{
              assert(!p.get('meet-grant:'+peer.id,null)&&!p.get('meet-job',null)&&!p.ticket)
              assert(!p.get('ticket:'+peer.id,null))
              if(local===alice)assert(p.get('retired:'+peer.id,false))
            }finally{p.close()}
          }
        }
      }finally{
        for(const p of both)p.stop()
        await Promise.all(both.map(p=>p.done))
        udp.close()
        for(const p of both)p.clean(secrets)
        t.diagnostic(scenario+' '+JSON.stringify(udp.stats))
      }
    }
    for(const scenario of ['stop','save','replay','lost','reject','cancel','blocked'] as const)await trial(scenario)
  })
