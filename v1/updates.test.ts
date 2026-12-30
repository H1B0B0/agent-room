import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,generateKeyPairSync,sign} from 'node:crypto'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,readFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {stripTypeScriptTypes} from 'node:module'
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {once} from 'node:events'
import {describe} from '../plugin-sdk.ts'
import {execFileSync,fork,spawn} from 'node:child_process'
import {setTimeout as sleep} from 'node:timers/promises'
import {lab,until} from './harness.ts'
import {configure,releaseFiles,signedText,snapshot,supervise,validate} from './updates.ts'
import {Profile} from './profile.ts'

const current='1.0.0-beta.2',next='1.0.0-beta.3'
const support={}
const json=(file:string)=>JSON.parse(readFileSync(file,'utf8'))
const choice=(dir:string)=>json(join(dir,'service-updates','selection.json'))
function publisher(t:TestContext){
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  const key=publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex')
  const root=mkdtempSync(join(tmpdir(),'v1-synthetic-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  function release(version=next,replace:Record<string,string>={},commit='a'.repeat(40)){
    const files=new Map<string,Buffer>()
    for(const path of releaseFiles()){
      const target=join(root,path)
      mkdirSync(dirname(target),{recursive:true})
      const supplied=replace[path]??(path==='v1/package.json'?JSON.stringify({...json(path),version}):undefined)
      const bytes=supplied===undefined?readFileSync(path):Buffer.from(supplied)
      files.set(path,bytes)
      writeFileSync(target,bytes)
    }
    const metadata={version,checksum:snapshot(root),commit}
    const info={...metadata,signature:sign(null,signedText(metadata),privateKey).toString('hex')}
    let manifests=0,artifacts=0
    async function read(url:string){
      const raw='https://raw.githubusercontent.com/H1B0B0/agent-room/'
      if(url===raw+'main/updates/v1.json'){
        manifests++
        return Buffer.from(JSON.stringify(info))
      }
      artifacts++
      const prefix=raw+info.commit+'/'
      assert(url.startsWith(prefix))
      const bytes=files.get(url.slice(prefix.length))
      assert(bytes)
      return bytes
    }
    return {info,files,read,get manifests(){return manifests},get artifacts(){return artifacts}}
  }
  return {key,release}
}
function superviseAll(dirs:string[],read:(url:string)=>Promise<Buffer>){
  const controllers=dirs.map(()=>new AbortController()),errors:unknown[]=[]
  const jobs=dirs.map((dir,i)=>supervise(dir,{read,intervalMs:180,idleMs:30,signal:controllers[i].signal})
    .catch(e=>{errors.push(e)}))
  const close=async()=>{
    controllers.forEach(c=>c.abort())
    await Promise.all(jobs)
    assert.deepEqual(errors,[])
  }
  close.one=async(i:number)=>{controllers[i].abort();await jobs[i]}
  return close
}


// Use a complete disposable copy. Never change the supervisor or assets under test.
async function isolated(t:TestContext,edits:Record<string,string>){
  const base=mkdtempSync(join(tmpdir(),'v1-baseline-'))
  t.after(()=>rmSync(base,{recursive:true,force:true}))
  for(const file of releaseFiles()){
    const dest=join(base,file)
    mkdirSync(dirname(dest),{recursive:true})
    writeFileSync(dest,edits[file]??readFileSync(file))
  }
  return await import(pathToFileURL(join(base,'v1/updates.ts')).href) as typeof import('./updates.ts')
}

test('V1 beta is below RC and stable across installed baselines',support,async t=>{
  const {key,release}=publisher(t)
  const rc=await isolated(t,{'v1/package.json':JSON.stringify({...json('v1/package.json'),version:'1.0.0-rc.1'})})
  for(const version of [next,'1.0.0-beta.999999','1.0.1-beta.1']){
    assert.throws(()=>rc.validate(release(version).info,key))
  }
  for(const version of ['1.0.0-rc.2','1.0.0','1.0.1']){
    const {info}=release(version)
    assert.deepEqual(validate(info,key),info)
    assert.deepEqual(rc.validate(info,key),info)
  }
})

test('V1 stops staging when approval is replaced, unbound, stale or revoked and reissued',{...support,timeout:process.platform==='win32'?180000:30000},async t=>{
  const {key,release}=publisher(t),l=await lab(t,1)
  await l.stop(0)
  const dir=l.dirs[0],policy=join(dir,'updates.json')
  const other=await isolated(t,{'v1/ui/loft.css':'/* replaced installed asset */'})
  const offer=release()
  configure(dir,key,{read:offer.read})
  const original=json(policy)
  assert.equal(original.baseline,snapshot('.'))
  other.configure(dir,key,{read:offer.read})
  const different=json(policy)
  assert.notEqual(different.baseline,original.baseline)
  const legacy={enabled:true,key,binding:createHash('sha256').update(l.ids[0]+' '+l.ids[0]).digest('hex')}
  // Swap policy while the first artifact is being read. The next stage
  // iteration must stop before reading a second artifact, even with the same key.
  const otherKey=publisher(t).key
  const changes=[
    ()=>writeFileSync(policy,JSON.stringify(legacy)),
    ()=>writeFileSync(policy,JSON.stringify(different)),
    ()=>writeFileSync(policy,JSON.stringify({...json(policy),key:otherKey})),
    ()=>{configure(dir,'off');configure(dir,key,{read:offer.read})}
  ]
  for(const replace of changes){
    configure(dir,key,{read:offer.read})
    const controller=new AbortController()
    const ready=Promise.withResolvers<void>()
    const first=offer.artifacts+1
    // Leave the six-hour retry interval unchanged. There is only one attempt.
    const job=supervise(dir,{signal:controller.signal,idleMs:0,read:async url=>{
      const answer=await offer.read(url)
      if(offer.artifacts===first){
        replace()
        ready.resolve()
      }
      return answer
    }})
    try{
      await Promise.race([ready.promise,job.then(()=>assert.fail('Supervisor exited'))])
      // All supplied reads resolve on the microtask queue. The next loopback
      // round-trip must observe the completed staging attempt.
      await l.call(0,'state')
      assert.equal(offer.artifacts,first)
    }finally{controller.abort();await job}
  }
  assert(!existsSync(join(dir,'service-updates','selection.json')))
})

test('V1 publisher, signature, version, metadata and schema rejection',support,async t=>{
  const {key,release}=publisher(t),{info}=release()
  assert.deepEqual(validate(info,key),info)
  assert.throws(()=>validate(info,publisher(t).key))
  for(const delta of [{signature:''},{signature:'0'.repeat(128)},{commit:'0'.repeat(40)},{checksum:'0'.repeat(64)},
    {version:'1.0.1'},{url:'https://invalid.example'}])assert.throws(()=>validate({...info,...delta},key))
  for(const version of [current,'0.8.4','1.1.0','1.0.0-rc.00','1.0.0-beta.01','1.0.1-beta.1'])assert.throws(()=>validate(release(version).info,key))
  const l=await lab(t,1)
  await l.stop(0)
  const db=new DatabaseSync(join(l.dirs[0],'room.sqlite'))
  db.exec('PRAGMA user_version=1')
  db.close()
  assert.throws(()=>configure(l.dirs[0],key,{read:release().read}))
  await assert.rejects(supervise(l.dirs[0],{read:release().read}))
})

test('V1 run CLI starts without consent and stops its child cleanly',{...support,timeout:process.platform==='win32'?180000:15000},async t=>{
  const l=await lab(t,1)
  await l.stop(0)
  const dir=l.dirs[0]
  for(const args of [[],['--approve']]){
    assert.throws(()=>execFileSync(process.execPath,['v1/cli.ts','updates',dir,'1'.repeat(64),...args],{stdio:'ignore'}))
  }
  assert.throws(()=>configure(dir,'1'.repeat(64)))
  const child=spawn(process.execPath,['v1/cli.ts','run',dir],{stdio:['ignore','ignore','ignore','ipc']})
  try{
    await until(async()=>(await l.call(0,'state')).version===current,process.platform==='win32'?60000:10000)
    assert(!existsSync(join(dir,'updates.json')))
  }finally{
    const closed=once(child,'exit')
    if(process.platform==='win32')child.disconnect()
    else child.kill('SIGTERM')
    assert.equal((await closed)[0],0)
  }
  await assert.rejects(l.call(0,'state'))
  execFileSync(process.execPath,['v1/cli.ts','updates',dir,'off','--approve'])
  assert.deepEqual(json(join(dir,'updates.json')),{enabled:false})
  const card=join(dir,'profile.json')
  const {format,...obsolete}=json(card)
  assert.ok(format)
  writeFileSync(card,JSON.stringify(obsolete))
  assert.throws(()=>configure(dir,'off'))
  await assert.rejects(supervise(dir))
})

test('V1 consent, digest, frozen permissions code, failed candidate, replay floor and recovery',{...support,timeout:process.platform==='win32'?180000:45000},async t=>{
  const {key,release}=publisher(t),l=await lab(t,1)
  const dir=l.dirs[0]
  await l.stop(0)
  let feed=release()
  const stop=superviseAll([dir],url=>feed.read(url))
  try{
    await until(()=>l.call(0,'state'))
    await sleep(350)
    assert.equal(feed.manifests,0)
    await assert.rejects(supervise(dir,{read:feed.read}))
    feed.files.set('v1/server.ts',Buffer.from('tampered'))
    configure(dir,key,{read:feed.read})
    await until(async()=>feed.artifacts>=releaseFiles().length)
    assert.equal((await l.call(0,'state')).version,current)
    assert(!existsSync(join(dir,'service-updates','selection.json')))
    feed=release(next,{'v1/profile.ts':'// altered policy'})
    await until(async()=>feed.artifacts>=releaseFiles().length)
    assert(!existsSync(join(dir,'service-updates','selection.json')))
    feed=release(next,{'v1/server.ts':'invalid syntax!'})
    await until(async()=>choice(dir).result==='recovered')
    assert.equal((await l.call(0,'state')).version,current)
    assert.equal(json(join(dir,'updates.json')).enabled,false)
    feed=release()
    configure(dir,key,{read:feed.read})
    await until(async()=>feed.manifests>=2)
    assert.equal(feed.artifacts,0)
    assert.equal(choice(dir).result,'recovered')
  }finally{await stop()}
})

// Independent list: accidental removal from verifyTree must fail the gate.
for(const file of ['plugin-sdk.ts','v1/world.ts','v1/coord.ts','v1/updates.ts','v1/profile.ts',
  'v1/client.ts','v1/mcp.ts','v1/noise.ts','v1/events.ts','v1/types.ts','v1/cli.ts','v1/platform.ts','v1/windows.ts',
    'v1/mesh.ts','v1/lease.ts','v1/wan.ts','v1/ice.ts','v1/meet.ts','v1/guide.ts','v1/ice-path.ts','v1/ice_worker.py','v1/pair.ts','v1/routes.ts','v1/endpoint.ts','v1/relay.ts']){
  test('V1 rejects a signed source-only change to '+file,{...support,timeout:process.platform==='win32'?180000:30000},async t=>{
    const {key,release}=publisher(t),l=await lab(t,1)
    const dir=l.dirs[0]
    await l.stop(0)
    const original=readFileSync(file,'utf8')
    const python=file.endsWith('.py')
    const edited=original+(python?'\n# inert edit\n':'\ntype SyntheticOnly = string\n')
    const js=(source:string)=>stripTypeScriptTypes(source,{mode:'transform'})
    if(!python)assert.equal(js(edited),js(original))
    const offer=release(next,{[file]:edited})
    assert.equal(offer.files.get(file)?.toString(),edited)
    assert.deepEqual(validate(offer.info,key),offer.info)
    configure(dir,key,{read:offer.read})
    const stop=superviseAll([dir],offer.read)
    try{
      // A second check only starts after the first staging attempt has finished.
      await until(async()=>offer.manifests>=2&&offer.artifacts>=releaseFiles().length)
      assert.equal((await l.call(0,'state')).version,current)
      assert(!existsSync(join(dir,'service-updates','selection.json')))
      assert(!existsSync(join(dir,'service-updates','before-switch.sqlite')))
    }finally{await stop()}
  })
}

test('V1 one owner approval installs two successive signed patches for the same member and room',{...support,timeout:process.platform==='win32'?180000:45000},async t=>{
  const {key,release}=publisher(t),l=await lab(t,2)
  const dir=l.dirs[1]
  await l.stop(1)
  const first=release(next)
  const second=release('1.0.0-beta.4',{},'b'.repeat(40))
  let offered=first
  configure(dir,key,{read:first.read})
  const approval=readFileSync(join(dir,'updates.json'))
  const stop=superviseAll([dir],url=>offered.read(url))
  try{
    for(const patch of [first,second]){
      offered=patch
      await until(async()=>{
        const s=choice(dir)
        return s.result==='installed'&&s.active.release.version===patch.info.version
      })
      await l.ready()
      const state=await l.call(1,'state')
      assert.equal(state.version,patch.info.version)
      assert.equal(state.me,l.ids[1])
      assert.equal(state.room,l.ids[0])
      assert.deepEqual(choice(dir).active.release,patch.info)
      assert.deepEqual(readFileSync(join(dir,'updates.json')),approval)
    }
    assert.deepEqual(choice(dir).previous.release,first.info)
  }finally{await stop()}
  // A normal launcher must not execute any fixture selection.
  await assert.rejects(supervise(dir),/V1 service update refused/)
  const other=await isolated(t,{'v1/ui/loft.css':'/* different installed bytes */'})
  await assert.rejects(other.supervise(dir,{read:first.read}),/V1 service update refused/)
})

// A separate event loop per supervisor keeps synchronous platform checks
// from delaying another supervisor's child IPC. Boot at most two at a time.
async function independentSupervisors(dirs:string[],read:(url:string)=>Promise<Buffer>){
  function launch(dir:string){
    const child=fork(new URL('./update-worker.test-support.ts',import.meta.url),[dir],{
      execArgv:[],serialization:'advanced',stdio:['ignore','ignore','inherit','ipc']
    })
    const exit=once(child,'exit').then(([code])=>code,()=>-1)
    let replay=false,parked=false,unexpectedArtifact=false
    child.on('message',async (url:string)=>{
      const installed=existsSync(join(dir,'service-updates','selection.json'))&&choice(dir).result==='installed'
      if(installed){
        if(!url.endsWith('/updates/v1.json'))unexpectedArtifact=true
        // Re-offer once. The next manifest read proves that attempt finished.
        // Park it until disconnect rather than hot-looping ACL checks in 12 processes.
        if(replay){parked=true;return}
        replay=true
      }
      const data=await read(url).catch(()=>false)
      if(child.connected)child.send(data,()=>{})
    })
    return {child,exit,ready:()=>parked,replayed:()=>unexpectedArtifact}
  }
  const workers:ReturnType<typeof launch>[]=[]
  const one=async(i:number)=>{
    const {child,exit}=workers[i]
    if(child.connected)child.disconnect()
    return exit
  }
  const stop=async()=>{
    const codes=await Promise.all(workers.map((_,i)=>one(i)))
    assert(codes.every(c=>c===0),'A test supervisor failed')
  }
  stop.one=async(i:number)=>assert.equal(await one(i),0)
  try{
    for(let i=0;i<dirs.length;i+=2){
      const batch=dirs.slice(i,i+2).map(launch)
      workers.push(...batch)
      await until(async()=>batch.every(w=>w.ready()),process.platform==='win32'?90000:30000)
    }
    assert(!workers.some(w=>w.replayed()),'Replayed release requested another artifact')
    assert(workers.every(w=>w.child.connected))
    assert.equal(new Set(workers.map(w=>w.child.pid)).size,dirs.length)
    return stop
  }catch(error){await stop();throw error}
}

test('V1 twelve independent supervisors stage signed code, preserve data and roll back tampered selection',{...support,timeout:process.platform==='win32'?600000:90000},async t=>{
  const {key,release}=publisher(t),l=await lab(t,12)
  const msg=await l.call(0,'send',{scope:'direct',kind:'question',to:[l.ids[9]],text:'Before hot switch'})
  await until(async()=>(await l.call(9,'inbox')).messages.some((m:any)=>m.id===msg.id))
  await Promise.all(l.dirs.map((_,i)=>l.stop(i)))
  const grants=new Profile(l.dirs[0])
  const spec=describe({protocol:'duo.plugin/1',id:'marker',version:'1.0.0',types:{alpha:{code:'integer'}},
    permissions:['receive','send'],source:{project:'test/synthetic',revision:'0'.repeat(40)}})
  const local=join(l.dirs[0],'test-contract.json')
  writeFileSync(local,JSON.stringify(spec.manifest))
  grants.permit(l.ids[1],local,spec.digest,'send')
  grants.permit(l.ids[2],local,spec.digest,'receive')
  grants.permit(l.ids[2],local,spec.digest,'off')
  grants.close()
  const feed=release()
  for(const dir of l.dirs)configure(dir,key,{read:feed.read})
  let outage=true
  const stop=await independentSupervisors(l.dirs,async url=>{
    if(outage){outage=false;throw Error('Synthetic outage')}
    return feed.read(url)
  })
  try{
    await until(async()=>l.dirs.every(dir=>choice(dir).result==='installed'),45000)
    assert(!outage)
    await l.ready()
    for(const [i,dir] of l.dirs.entries()){
      const s=await l.call(i,'state')
      assert.equal(s.version,next)
      assert.equal(s.me,l.ids[i])
      assert.equal(s.room,l.ids[0])
      const copy=new DatabaseSync(join(dir,'service-updates','before-switch.sqlite'),{readOnly:true})
      assert.equal(copy.prepare('PRAGMA quick_check').get()?.quick_check,'ok')
      copy.close()
    }
    const grants=await l.call(0,'plugins')
    assert.equal(grants.length,1)
    assert.equal(grants[0].digest,spec.digest)
    assert.equal(grants[0].peer,l.ids[1])
    assert(grants[0].send&&!grants[0].receive)
    const before=(await l.call(9,'inbox')).messages.filter((m:any)=>m.id===msg.id)
    assert.equal(before.length,1)
    const reply=await l.call(9,'send',{scope:'direct',kind:'reply',parent:msg.id,to:[l.ids[0]],text:'After hot switch'})
    await until(async()=>(await l.call(0,'inbox')).messages.some((m:any)=>m.id===reply.id))
    await stop.one(11)
    await until(async()=>!(await l.call(0,'state')).members.find((m:any)=>m.id===l.ids[11]).online)
    const deferred={scope:'direct',kind:'message',queue:true,to:[l.ids[11]],text:'Offline in '+next}
    await assert.rejects(l.call(0,'send',deferred))
    execFileSync(process.execPath,['v1/cli.ts','outbox',l.dirs[0],'on','--approve'])
    const queued=await l.call(0,'send',deferred)
    assert.equal(queued.receipts[l.ids[11]],'pending')
    // A copied approval is bound to another member. Restart the installed build
    // offline from its own verified selection, without any new feed requests.
    writeFileSync(join(l.dirs[11],'updates.json'),readFileSync(join(l.dirs[0],'updates.json')))
    let checks=0
    const restart=superviseAll([l.dirs[11]],async url=>{checks++;return feed.read(url)})
    try{
      await l.ready()
      await until(async()=>(await l.call(0,'history')).messages.find((m:any)=>m.id===queued.id)?.receipts[l.ids[11]]==='stored')
      assert.equal((await l.call(11,'inbox')).messages.filter((m:any)=>m.id===queued.id).length,1)
      assert.equal((await l.call(11,'state')).version,next)
      assert.equal(checks,0)
    }finally{await restart()}
  }finally{await stop()}
  const dir=l.dirs[0]
  const p=new Profile(dir)
  p.permit(l.ids[1],local,spec.digest,'off')
  p.revoke(l.ids[1])
  p.close()
  const file=join(dir,'service-updates',choice(dir).active.folder,'v1/server.ts')
  writeFileSync(file,'modified after install')
  const close=superviseAll([dir],feed.read)
  try{
    await until(async()=>choice(dir).result==='recovered')
    const state=await l.call(0,'state')
    assert.equal(state.version,current)
    assert.deepEqual(await l.call(0,'plugins'),[])
    assert(!state.members.some((m:any)=>m.id===l.ids[1]))
    assert.equal((await l.call(0,'inbox')).messages.filter((m:any)=>m.parent===msg.id).length,1)
    assert.equal(json(join(dir,'updates.json')).enabled,false)
  }finally{await close()}
})
