import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdirSync,existsSync,statSync,copyFileSync,readdirSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {join,dirname} from 'node:path'
import {pair} from './pair.js'
import {until,temporary,LocalStreams} from './duo-fixture.js'
import {supervise,policy} from '../duo/manager.ts'
import {discover,root,installed,stage} from '../duo/channel.ts'
import {snapshot,extract} from '../update.ts'
import {api} from '../client.ts'

const windows=process.platform==='win32'
const version=n=>'0.8.'+(Number(installed.split('.')[2])+n)
const release={version:version(1),commit:'a'.repeat(40),checksum:'1'.repeat(64)}
function makeFeed(r=release){
  const message='H1B0B0/agent-room duo-service '+r.version+' '+r.commit+' '+r.checksum
  const head={author:{id:125913838},committer:{id:19864447},sha:'d'.repeat(40),
    commit:{message,verification:{verified:true,reason:'valid',signature:'-----BEGIN PGP SIGNATURE-----fixture',payload:'fixture\n\n'+message+'\n'}}}
  const manifest={channel:'agent-room/duo-service-0.8/v1',release:r}
  return {head,manifest,read:async url=>{
    if(url.endsWith('/main/package.json'))return {name:'agent-room',version:r.version}
    if(url.startsWith('https://api.github.com/repos/H1B0B0/agent-room/commits?sha=main&path='))return [head]
    assert.equal(url,'https://raw.githubusercontent.com/H1B0B0/agent-room/'+head.sha+'/updates/duo-0.8.json')
    return manifest
  }}
}
test('GitHub channel · owner, signature status, signed metadata and exact immutable path',async()=>{
  assert.deepEqual((await discover(makeFeed().read)).release,release)
  for(const change of [
    f=>f.head.author.id++,f=>f.head.committer.id++,f=>f.head.commit.verification.verified=false,
    f=>f.head.commit.verification.reason='expired_key',f=>f.head.commit.verification.payload='other',
    f=>f.manifest.release={...release,checksum:'2'.repeat(64)},f=>f.manifest.release={...release,version:'0.9.0'},
    f=>f.manifest.url='https://invalid.example/',f=>f.head.sha='../../private'
  ]){
    const fixture=makeFeed()
    change(fixture)
    await assert.rejects(discover(fixture.read))
  }
  const empty=makeFeed()
  empty.manifest.release=null
  assert.equal((await discover(empty.read)).release,null)
})

// Build actual service trees from the test checkout in an isolated Git repository.
function releases(t){
  const dir=temporary(t),repo=join(dir,'repo')
  mkdirSync(repo)
  const git=(...args)=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.invalid',
    '-c','commit.gpgsign=false','-c','core.hooksPath=/dev/null',...args],{cwd:repo,env:{PATH:process.env.PATH,HOME:dir,GIT_CONFIG_NOSYSTEM:'1'}}).toString().trim()
  git('init','--quiet','--template=')
  const files=['','duo','web','studio/src'].flatMap(dir=>readdirSync(join(root,dir)).map(name=>join(dir,name)))
  for(const file of files.filter(x=>/^((duo|web)\/)?[a-zA-Z0-9-]+\.(ts|css)$|^studio\/src\/(loft|wall)\.png$/.test(x))){
    mkdirSync(dirname(join(repo,file)),{recursive:true})
    copyFileSync(join(root,file),join(repo,file))
  }
  const prepare=async (r,path)=>stage(r,path,repo)
  function build(n,change=''){
    for(const file of ['package.json','duo/package.json']){
      const pkg=JSON.parse(readFileSync(join(root,file)))
      writeFileSync(join(repo,file),JSON.stringify({...pkg,version:version(n)}))
    }
    for(const file of ['tools.ts','room.ts'])copyFileSync(join(root,file),join(repo,file))
    if(change==='contract')writeFileSync(join(repo,'tools.ts'),'// changed')
    if(change==='failure')writeFileSync(join(repo,'room.ts'),"export async function run(){throw Error('test failure')}")
    git('add','.');git('commit','--quiet','-m','synthetic')
    const commit=git('rev-parse','HEAD'),path=join(dir,'stage-'+n)
    mkdirSync(path)
    extract(commit,path,repo)
    return {commit,version:version(n),checksum:snapshot(path)}
  }
  return {prepare,build}
}
function controls(s){
  const session=s.current
  const url='http://127.0.0.1:'+session.port
  const owner=JSON.parse(readFileSync(join(session.home,'updates.private')))
  const viewer=JSON.parse(readFileSync(session.reader))
  const headers={Origin:url,'Content-Type':'application/json',Authorization:'Maintenance '+owner.token,'X-Duo-Viewer':'Viewer '+viewer.token}
  const send=(b,h={})=>fetch(url+'/maintenance',{method:'POST',headers:{...headers,...h},body:JSON.stringify(b)})
  const inspect=async()=> (await (await fetch(url+'/preview',{method:'POST',headers:{...headers,Authorization:'Viewer '+viewer.token},body:'{}'})).json()).maintenance
  return {send,inspect,url,viewer,owner}
}
async function launch(t,options){
  const p=await pair(t)
  await p.left.close()
  const start=async()=>{
    const s=await supervise(['serve'],{base:p.a.base,DHT:LocalStreams,log:()=>{},...options})
    t.after(()=>s.close())
    await until(async()=> (await p.A('room_state')).members.every(m=>m.online))
    return s
  }
  return {...p,start,s:await start()}
}
const feedFor=r=>discover(makeFeed(r).read)
test('local dashboard · explicit consent, real install, rollback, private backup, downgrade barrier and offline restart',{skip:windows},async t=>{
  const {build,prepare}=releases(t)
  const r=build(1)
  let calls=0
  const {s,l,A,B,start}=await launch(t,{feed:async()=>{calls++;return feedFor(r)},prepare})
  const {send,inspect,url,viewer,owner}=controls(s)
  assert.equal((await inspect()).version,installed)
  assert.equal(calls,0)
  assert.equal((await send({action:'check'},{Origin:'https://remote.invalid'})).status,403)
  assert.equal((await send({action:'check'},{Authorization:'Viewer '+viewer.token})).status,401)
  assert.equal((await send({action:'check'},{Authorization:'Bearer '+l.token})).status,401)
  assert.equal((await send({action:'check'},{'X-Duo-Viewer':''})).status,401)
  assert.equal((await send({action:'check',url:'https://bad.invalid'})).status,409)
  assert.equal(calls,0)
  const html=await (await fetch(url)).text()
  assert.ok(!html.includes(owner.token)&&!html.includes(viewer.token))
  assert.equal((await send({action:'check'})).status,202)
  await until(()=>!s.status().busy)
  assert.equal((await inspect()).available,r.version)
  assert.equal((await send({action:'install',target:'a'.repeat(40)})).status,409)
  await A('send_message',{text:'before switch'})
  const db=join(s.current.home,'service-updates','before-switch.sqlite')
  assert.equal((await send({action:'install',target:r.commit})).status,202)
  await until(()=>!s.status().busy)
  assert.equal(s.status().phase,'installed')
  assert.equal(s.status().version,r.version)
  assert.ok(existsSync(db)&&!(statSync(db).mode&0o077))
  assert.equal((await send({action:'check'})).status,401)
  await until(async()=> (await A('room_state')).members.every(m=>m.online))
  await B('send_message',{text:'after switch'})
  assert.equal((await controls(s).send({action:'rollback',target:installed})).status,202)
  await until(()=>!s.status().busy)
  assert.equal(s.status().version,installed)
  assert.equal(s.status().phase,'rolledBack')
  assert.equal(s.status().auto,false)
  assert.deepEqual((await api(l,'/events')).events.filter(e=>e.kind==='message').map(e=>e.body.text),['before switch','after switch'])
  await s.close()
  const again=await start()
  assert.equal((await controls(again).send({action:'check'})).status,202)
  await until(()=>!again.status().busy)
  assert.equal(again.status().available,'')
})
test('unattended patch · disabled by default, verified switch, offline reboot, broken patch recovery',{skip:windows},async t=>{
  const {build,prepare}=releases(t)
  const first=build(1),bad=build(2,'failure')
  let candidate=first,calls=0
  const {s,start,A}=await launch(t,{prepare,interval:250,feed:async()=>{
    calls++
    if(!candidate)throw Error('offline')
    return feedFor(candidate)
  }})
  assert.equal(calls,0)
  const {send}=controls(s)
  assert.equal((await send({action:'enable'})).status,202)
  await until(()=>s.status().version===first.version)
  await s.close()
  candidate=null
  const again=await start()
  assert.equal(again.status().version,first.version)
  await until(()=>again.status().phase==='failed')
  candidate=bad
  await until(()=>again.status().phase==='recovered')
  assert.equal(again.status().version,first.version)
  assert.equal(again.status().auto,false)
  assert.equal((await A('room_state')).name,'Peer_A')
})
test('incompatible connector and invalid runtime checksum leave current service untouched',{skip:windows},async t=>{
  const {build,prepare}=releases(t)
  const r=build(1,'contract')
  let offer={...r,checksum:'0'.repeat(64)}
  const {s}=await launch(t,{prepare,feed:()=>feedFor(offer)})
  const {send}=controls(s)
  for(const expected of ['failed','review']){
    await send({action:'check'})
    await until(()=>!s.status().busy)
    await send({action:'install',target:r.commit})
    await until(()=>!s.status().busy)
    assert.equal(s.status().phase,expected)
    assert.equal(s.status().version,installed)
    offer=r
  }
  assert.equal(policy(s.current.home),false)
})

test('actual room.ts CLI · service starts with a local transport double, policy persists and viewer reports the version',{skip:windows},async t=>{
  const {spawn}=await import('node:child_process')
  const {once}=await import('node:events')
  const {readdirSync}=await import('node:fs')
  const {a,left,l}=await pair(t)
  await left.close()
  const src=temporary(t)
  for(const name of ['','duo','web']){
    mkdirSync(join(src,name),{recursive:true})
    for(const file of readdirSync(join(root,name)).filter(f=>/\.(ts|css)$|^package\.json$/.test(f)))copyFileSync(join(root,name,file),join(src,name,file))
  }
  const fixture=join(src,'duo','node_modules','hyperdht')
  mkdirSync(fixture,{recursive:true})
  writeFileSync(join(fixture,'package.json'),'{"name":"hyperdht","type":"module","main":"index.js"}')
  writeFileSync(join(fixture,'index.js'),`import {createHash} from "node:crypto"
    export default class {
      static keyPair(seed){return {publicKey:createHash("sha256").update(seed).digest(),secretKey:seed}}
      createServer(){return {listen:async()=>{},close:async()=>{}}}
      async destroy(){}
    }`)
  const opts={cwd:src,env:{PATH:process.env.PATH,AGENT_ROOM_HOME:a.base},stdio:'ignore'}
  const cmd=action=>execFileSync(process.execPath,['room.ts',action],opts)
  cmd('updates-on')
  assert.equal(policy(left.home),true)
  cmd('updates-off')
  assert.equal(policy(left.home),false)
  const child=spawn(process.execPath,['room.ts','serve'],opts)
  const exited=once(child,'exit')
  t.after(()=>{if(child.exitCode===null)child.kill()})
  await until(()=>existsSync(join(left.home,'updates.private')))
  const reader=join(left.home,readdirSync(left.home).find(f=>/^preview-.*\.private$/.test(f)))
  const session={...left,reader}
  const {inspect,url}=controls({current:session})
  assert.equal(url,l.url)
  assert.equal((await inspect()).version,installed)
  assert.equal((await inspect()).auto,false)
  child.kill('SIGTERM')
  assert.equal((await exited)[0],0)
  assert.ok(!existsSync(reader)&&!existsSync(join(left.home,'updates.private')))
})
