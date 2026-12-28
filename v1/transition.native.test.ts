// Cold backup and side-by-side rollback of disposable local profiles only.
// The historical CLI runner gets a stream fixture. V1 uses real loopback TLS.
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {chmodSync,existsSync,mkdirSync,readdirSync,readFileSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,relative} from 'node:path'
import {createInterface} from 'node:readline'
import {isDeepStrictEqual} from 'node:util'
import {LocalStreams,run} from '../test/duo-fixture.js'
import {sample} from '../test/fixture-plugin.ts'
import {createPrivate,storage,windows} from './platform.ts'
import {lab,until} from './harness.ts'
import {Profile} from './profile.ts'

const temporary=()=>join(realpathSync.native(tmpdir()),'ar-'+randomUUID().slice(0,12))
const cleanup=(dir:string)=>rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100})
const json=(file:string)=>JSON.parse(readFileSync(file,'utf8'))
const digest=(file:string)=>createHash('sha256').update(readFileSync(file)).digest('hex')

// Inspect the complete tree before reading any private bytes. Never copy ACLs,
// follow links, restore over live data, or log credential values.
function checked(root:string){
  storage(root)
  const entries=readdirSync(root,{recursive:true,withFileTypes:true})
  const paths=entries.map(e=>join(e.parentPath,e.name))
  storage(root,paths)
  return {entries,paths}
}
function inspect(root:string){
  const {entries,paths}=checked(root)
  return paths.map((file,i)=>({name:relative(root,file),sha:entries[i].isDirectory()?null:digest(file)}))
    .sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)
}
function matches(records:ReturnType<typeof inspect>,expected:ReturnType<typeof inspect>){
  // Avoid dumping private paths and fingerprints in a failure report.
  assert(isDeepStrictEqual(records,expected),'Cold profile integrity check failed')
}
function backup(root:string,dest:string,beforeFile=()=>{}){
  const records=inspect(root)
  const stage=dest+'-partial'
  assert(!existsSync(dest),'Refuse existing backup')
  createPrivate(stage)
  for(const {name,sha} of records){
    const path=join(stage,name)
    if(sha===null)mkdirSync(path,{mode:0o700})
    else{
      beforeFile()
      writeFileSync(path,readFileSync(join(root,name)),{mode:0o600,flag:'wx',flush:true})
    }
  }
  matches(inspect(stage),records)
  matches(inspect(root),records)
  assert(!existsSync(dest))
  renameSync(stage,dest)
  matches(inspect(dest),records)
  return records
}

test('Cold copy refuses excessive access before creating a backup',{timeout:windows?90000:15000},t=>{
  const root=temporary()
  createPrivate(root)
  t.after(()=>cleanup(root))
  const src=join(root,'empty'),dest=join(root,'copy'),stub=join(src,'marker')
  createPrivate(src)
  writeFileSync(stub,'',{mode:0o600,flag:'wx'})
  storage(src,[stub])
  // A zero-byte synthetic marker under an owner-only parent, never a credential.
  if(windows){
    const system=process.env.SystemRoot
    assert(system&&/^[a-z]:\\Windows$/i.test(system))
    execFileSync(join(system,'System32','icacls.exe'),[stub,'/grant','*S-1-1-0:(R)'],
      {stdio:'ignore',timeout:15000,windowsHide:true})
  }else chmodSync(stub,0o640)
  assert.throws(()=>backup(src,dest),/Private/)
  assert(!existsSync(dest))
})

test('Interrupted or full-disk cold copy never publishes a partial backup or changes the source',
  {timeout:windows?90000:15000},t=>{
    const root=temporary(),src=join(root,'original')
    createPrivate(root)
    t.after(()=>cleanup(root))
    createPrivate(src)
    for(const marker of ['one','two'])writeFileSync(join(src,marker),marker,{mode:0o600,flag:'wx'})
    const previous=inspect(src)
    for(const code of ['ENOSPC','EINTR']){
      const dest=join(root,code)
      let writes=0
      assert.throws(()=>backup(src,dest,()=>{
        if(++writes===2)throw Object.assign(Error('Synthetic write interruption'),{code})
      }),{code})
      assert(!existsSync(dest))
      assert.equal(inspect(dest+'-partial').length,1)
      assert.throws(()=>backup(src,dest))
      matches(inspect(src),previous)
    }
    const dest=join(root,'verified')
    matches(backup(src,dest),previous)
    assert.throws(()=>backup(src,dest))
    matches(inspect(dest),previous)
  })

// Keep the exact generated generic MCP command. Await exit before a cold copy,
// including on platforms where an open file handle can prevent cleanup.
async function connector(home:string,stops:Array<()=>Promise<void>>){
  const folder=join(home,readdirSync(home).find(f=>f.startsWith('pair-'))!)
  const binding=json(join(folder,'binding.json'))
  assert.equal(binding.command,process.execPath)
  assert.equal(dirname(dirname(binding.args[0])),folder)
  const child=spawn(process.execPath,binding.args as string[],{stdio:['pipe','pipe','ignore'],windowsHide:true})
  const closed=new Promise<void>(done=>child.once('close',()=>done()))
  stops.push(async()=>{child.stdin.end();const timer=setTimeout(()=>child.kill(),3000)
    try{await closed}finally{clearTimeout(timer)}})
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  let id=0
  const send=(o:object)=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...o})+'\n')
  async function ask(method:string,params:object){
    send({method,params,id:++id})
    const reply=JSON.parse((await lines.next()).value!)
    assert.equal(reply.id,id)
    return reply.result
  }
  await ask('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'fixture',version:'1'}})
  send({method:'notifications/initialized'})
  return async(name:string,args:object={})=>{
    const r=await ask('tools/call',{name,arguments:args})
    assert.equal(r.isError,false,name)
    return JSON.parse(r.content[0].text).untrusted_room_data
  }
}

test('0.8.3 cold backup, fresh private V1 and return preserve both identities, history and plugin decisions',
  {timeout:windows?480000:100000},async t=>{
  assert.equal(json(join(import.meta.dirname,'..','package.json')).version,'0.8.3')
  const root=temporary(),live=join(root,'live'),copy=join(root,'copy')
  createPrivate(root)
  const stops:Array<()=>Promise<void>>=[]
  async function stop(){while(stops.length)await stops.pop()!()}
  t.after(async()=>{try{await stop()}finally{cleanup(root)}})
  createPrivate(live)
  function side(i:number){
    const base=join(live,String(i)),project=join(root,'project'+i)
    createPrivate(base)
    createPrivate(project)
    let code=''
    const go=async(...args:string[])=>{
      const session=await run(args,{base,DHT:LocalStreams,log:(line:string)=>{
        const value=line.match(/Code à confirmer .*?· ([a-f0-9]{16})/)
        if(value)code=value[1]
      }})
      if(session)stops.push(()=>session.close())
      return session
    }
    return {project,go,code:()=>code}
  }
  const a=side(0),b=side(1)
  const left=await a.go('create','mcp',a.project)
  const right=await b.go('join',left.host,'mcp',b.project)
  await until(async()=>!!b.code())
  await a.go('allow',b.code())
  async function coldStop(){
    await stop()
    // The HTTP server releases its own SQLite handle on the close event.
    await until(async()=>[left.home,right.home].every(home=>
      !readdirSync(home).some(name=>/^relay-v3\.sqlite-(?:wal|shm|journal)$/.test(name))))
  }
  const open=async()=>{
    checked(live)
    const A=await connector(left.home,stops),B=await connector(right.home,stops)
    for(const call of [A,B])await until(async()=>(await call('room_state')).members.every((m:{online:boolean})=>m.online))
    return {A,B}
  }
  const {A,B}=await open()
  const before='Historical marker '+randomUUID(),during='Trial marker '+randomUUID()
  assert.equal((await A('send_message',{text:before})).delivered,true)
  const {digest:contract}=await A('plugin_draft',{manifest:sample})
  assert.equal((await A('plugin_offer',{digest:contract,nonce:randomUUID()})).state,'stored')
  await a.go('plugin-approve',contract,'receive')
  await b.go('plugin-approve',contract,'send',left.host)
  await b.go('plugin-disable',contract,left.host)
  await coldStop()

  const cold=backup(live,copy)
  for(const file of ['device.json','relay-v3.sqlite','agent.room-profile.json','agent.room-profile.json.owner','binding.json','mcp.txt']){
    assert.equal(cold.filter(r=>r.name.endsWith(file)).length,2,file)
  }
  for(const home of [left.home,right.home])assert.throws(()=>new Profile(home))
  const oldIDs=[left.home,right.home].map(home=>createHash('sha256').update(Buffer.from(json(join(home,'device.json')).seed,'hex')).digest('hex'))
  assert(oldIDs[0]===left.host&&oldIDs[1]!==left.host)
  const trial=await lab(t,2)
  for(const i of [0,1]){
    assert(!oldIDs.includes(trial.ids[i]))
    assert.deepEqual((await trial.call(i,'history')).messages,[])
    assert.deepEqual(await trial.call(i,'plugins'),[])
    assert.equal((await trial.call(i,'state')).outbox,false)
  }
  const sent=await trial.call(0,'send',{kind:'message',scope:'room',text:during})
  await until(async()=>(await trial.call(1,'inbox')).messages.some((m:{id:string})=>m.id===sent.id))
  await Promise.all([trial.stop(0),trial.stop(1)])
  matches(inspect(live),cold)
  matches(inspect(copy),cold)

  // Reopen the unchanged original profiles. Never restore a stale grant from backup.
  for(const [session,prior] of [[await a.go('serve'),left],[await b.go('serve',left.host),right]]){
    assert.equal(session.home,prior.home)
    assert.equal(session.host,prior.host)
    assert.equal(session.port,prior.port)
  }
  const back=await open()
  for(const [call,mode] of [[back.A,'receive'],[back.B,'disabled']] as const){
    const log=(await call('history')).events
    assert.equal(log.filter((m:{body:{text:string}})=>m.body.text===before).length,1)
    assert(!JSON.stringify(log).includes(during))
    const grants=(await call('plugin_list')).entries
    assert.equal(grants.find((g:{digest:string})=>g.digest===contract)?.mode,mode)
  }
  const after='Return marker '+randomUUID()
  assert.equal((await back.B('send_message',{text:after})).delivered,true)
  assert(JSON.stringify((await back.A('history')).events).includes(after))
  await coldStop()
  const stable=(records:typeof cold)=>records.filter(f=>!f.name.includes('relay-v3.sqlite'))
  matches(stable(inspect(live)),stable(cold))
  matches(inspect(copy),cold)
  t.diagnostic(JSON.stringify({platform:process.platform,files:cold.filter(f=>f.sha).length,legacyTransport:'LocalStreams',
    clients:'generic MCP stdio',trial:'2 TLS loopback peers',rollback:'original profiles'}))
})
