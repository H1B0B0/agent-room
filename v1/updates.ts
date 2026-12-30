// Owner-controlled V1 service supervisor. The CLI never takes a feed, build path,
// network key or command from a peer. This bootstrap stays in the reviewed checkout.
import {createHash,createPublicKey,randomUUID,verify} from 'node:crypto'
import {spawn,type ChildProcess} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {isDeepStrictEqual} from 'node:util'
import {call} from './client.ts'
import {storage,windows,databaseFiles} from './platform.ts'
import {atomic,checkStore,localIdentity} from './profile.ts'

const root=resolve(import.meta.dirname,'..')
const json=(path:string)=>JSON.parse(readFileSync(path,'utf8'))
const pkg='v1/package.json',installed=json(join(root,pkg))
const source='https://raw.githubusercontent.com/H1B0B0/agent-room/'
const manifest=source+'main/updates/v1.json'
const sha=(b:Buffer|string)=>createHash('sha256').update(b).digest('hex')
const hex=(s:unknown,n=64):s is string=>typeof s==='string'&&s.length===n&&/^[0-9a-f]+$/.test(s)
function check(ok:unknown):asserts ok {if(!ok)throw Error('V1 service update refused')}
type Metadata={version:string,commit:string,checksum:string}
type Release=Metadata&{signature:string}
type Build={key:string,release:Release,folder:string}
type State={binding:string,active:Build|null,previous?:Build|null,highest:number,result:string}
type Reader=(url:string)=>Promise<Buffer>
type Options={identity?:string,read?:Reader,intervalMs?:number,idleMs?:number,signal?:AbortSignal}

// Initial betas precede every RC. Never re-enter beta on a later patch.
function rank(version:string){
  const m=typeof version==='string'&&/^1\.0\.(0|[1-9]\d{0,5})(?:-(beta|rc)\.([1-9]\d{0,5}))?$/.exec(version)
  check(m)
  if(m[2]==='beta'){check(m[1]==='0');return Number(m[3])}
  return (Number(m[1])+1)*1_000_000+(m[3]?Number(m[3]):1_000_000)
}
export function signedText(r:Metadata){
  return Buffer.from(['H1B0B0/agent-room','v1-service/1',r.version,r.commit,r.checksum,''].join('\n'))
}
export function validate(r:Release,key:string){
  check(r&&Object.keys(r).sort().join(',')==='checksum,commit,signature,version')
  check(hex(key)&&hex(r.commit,40)&&hex(r.checksum)&&hex(r.signature,128))
  check(rank(r.version)>rank(installed.version))
  const pub=createPublicKey({format:'der',type:'spki',key:Buffer.from('302a300506032b6570032100'+key,'hex')})
  check(verify(null,signedText(r),pub,Buffer.from(r.signature,'hex')))
  return r
}
function privateDir(path:string){
  storage(dirname(dirname(path)),[path])
  check(lstatSync(path).isDirectory())
}
function scope(dir:string){
  const files=databaseFiles(dir,'room.sqlite')
  check(files.includes(join(dir,'room.sqlite')))
  const me=localIdentity(dir,files).id
  const db=new DatabaseSync(join(dir,'room.sqlite'),{readOnly:true})
  try{
    checkStore(db,me)
    const row=db.prepare("SELECT v FROM config WHERE k='roster'").get()
    const room=row&&JSON.parse(String(row.v)).members[0].id
    check(hex(me)&&hex(room))
    const baseline=snapshot(root)
    return {me,room,baseline,binding:sha(JSON.stringify(['v1-baseline/1',me,room,baseline]))}
  }finally{db.close()}
}
function approval(binding:string,baseline:string,key:string,generation:string){
  return {enabled:true,channel:'fixture',baseline,key,generation,
    binding:sha(JSON.stringify([binding,key,generation]))}
}

// Beta ships without a publisher. Only a caller injecting an in-memory source
// can enroll a disposable fixture. No CLI flag, environment or persisted URL.
export function configure(dir:string,key:string,options:Pick<Options,'read'>={}){
  localIdentity(dir)
  const file=join(dir,'updates.json')
  if(key==='off')return atomic(file,{enabled:false})
  check(hex(key)&&typeof options.read==='function')
  const {binding,baseline}=scope(dir)
  atomic(file,approval(binding,baseline,key,randomUUID()))
}

// Fixed by the installed baseline. No new files or dependency installation.
export function releaseFiles(){
  return ['plugin-sdk.ts','web/avatar.ts','v1/world.ts',
    pkg,'v1/ice_worker.py',...['ice','ice-path','meet','guide','cli','client','coord','events','mcp','mesh','lease','wan','pair','routes','endpoint','relay','noise','platform','windows','profile','server','types','updates'].map(n=>'v1/'+n+'.ts'),
    ...['index.html','index.ts','main.ts','model.ts','floor.ts','isometric.ts','loft.css'].map(n=>'v1/ui/'+n)].sort()
}
function regular(base:string,file:string){
  const path=join(base,file),stat=lstatSync(path)
  check(stat.isFile()&&stat.size<=4*1024*1024)
  return readFileSync(path)
}
export function snapshot(base:string){
  return sha(JSON.stringify(releaseFiles().map(path=>[path,sha(regular(base,path))])))
}
function verifyTree(base:string,release:Release){
  privateDir(base)
  const files=releaseFiles()
  function inspect(dir:string){
    for(const n of readdirSync(join(base,dir),{withFileTypes:true})){
      const path=dir?dir+'/'+n.name:n.name
      if(n.isDirectory()){
        check(files.some(f=>f.startsWith(path+'/')))
        inspect(path)
      }else check(n.isFile()&&files.includes(path))
    }
  }
  inspect('')
  storage(dirname(dirname(base)),files.map(f=>join(base,f)))
  check(snapshot(base)===release.checksum)
  check(isDeepStrictEqual(json(join(base,pkg)),{...installed,version:release.version}))
  for(const path of ['plugin-sdk.ts','v1/world.ts','v1/coord.ts','v1/updates.ts','v1/profile.ts','v1/client.ts','v1/mcp.ts','v1/noise.ts','v1/events.ts','v1/types.ts','v1/cli.ts','v1/platform.ts','v1/windows.ts',
    'v1/mesh.ts','v1/lease.ts','v1/wan.ts','v1/ice.ts','v1/meet.ts','v1/guide.ts','v1/ice-path.ts','v1/ice_worker.py','v1/pair.ts','v1/routes.ts','v1/endpoint.ts','v1/relay.ts'])
    check(regular(base,path).equals(regular(root,path)))
}
async function stage(base:string,r:Release,read:Reader,allowed:()=>boolean){
  for(const file of releaseFiles()){
    check(allowed())
    const bytes=await read(source+r.commit+'/'+file)
    check(bytes.length<=4*1024*1024)
    const path=join(base,file)
    mkdirSync(dirname(path),{recursive:true,mode:0o700})
    writeFileSync(path,bytes,{mode:0o600,flag:'wx',flush:true})
  }
  verifyTree(base,r)
}
function backup(home:string,dir:string,me:string){
  const tmp=join(dir,randomUUID()+'.sqlite')
  const db=new DatabaseSync(join(home,'room.sqlite'),{readOnly:true})
  try{
    checkStore(db,me)
    db.prepare('VACUUM INTO ?').run(tmp)
    const copy=new DatabaseSync(tmp,{readOnly:true})
    try{
      checkStore(copy,me)
      check(copy.prepare('PRAGMA quick_check').get()?.quick_check==='ok')
    }finally{copy.close()}
    renameSync(tmp,join(dir,'before-switch.sqlite'))
  }finally{db.close();rmSync(tmp,{force:true})}
}

export async function supervise(home:string,options:Options={}):Promise<void>{
  process.umask(0o077)
  const dir=join(home,'service-updates'),file=join(dir,'selection.json'),policy=join(home,'updates.json')
  const {me,room,binding,baseline}=scope(home)
  check(!options.identity||options.identity===me)
  if(!existsSync(dir))mkdirSync(dir,{mode:0o700})
  storage(home,[dir,...[file,policy,join(dir,'supervisor.sqlite'),join(dir,'supervisor.sqlite-journal')].filter(f=>existsSync(f))])
  check(lstatSync(dir).isDirectory())
  // A process lock separate from the live SQLite database. Released even on crash.
  const lock=new DatabaseSync(join(dir,'supervisor.sqlite'))
  try{lock.exec('BEGIN IMMEDIATE')}catch(error){lock.close();throw error}
  const controller=new AbortController()
  const signal=options.signal??controller.signal
  const stop=()=>controller.abort()
  const pause=(ms:number)=>sleep(ms,undefined,{signal}).catch(()=>{})
  const read=options.read
  const interval=options.intervalMs??6*3600_000
  let state:State
  let child:ChildProcess|undefined
  let closed:Promise<void>
  let running=false
  function save(s:State){atomic(file,s);state=s}
  function pin(){
    if(!read||!existsSync(policy))return
    const p=json(policy)
    if(!hex(p?.key)||typeof p.generation!=='string'||p.generation.length!==36)return
    const expected=approval(binding,baseline,p.key,p.generation)
    if(isDeepStrictEqual(p,expected))return expected
  }
  function pathFor(build:Build|null){
    if(!build)return root
    check(/^build-[0-9a-f-]{36}$/.test(build.folder))
    const path=join(dir,build.folder)
    const r=validate(build.release,build.key)
    check(rank(r.version)<=state.highest)
    verifyTree(path,r)
    return path
  }
  async function halt(){
    if(child&&running){
      const proc=child
      if(proc.connected)proc.disconnect()
      else proc.kill('SIGTERM')
      const timer=setTimeout(()=>proc.kill('SIGKILL'),5000)
      try{await closed}finally{clearTimeout(timer)}
    }
    child=undefined
  }
  async function health(build:Build|null){
    const value=await call(home,'state',{},AbortSignal.any([signal,AbortSignal.timeout(4000)]))
    check(running&&value.me===me&&value.room===room&&value.version===(build?.release.version??installed.version))
    return value.idle===true
  }
  async function boot(build:Build|null){
    check(!signal.aborted&&!running)
    const script=join(pathFor(build),'v1/cli.ts')
    const env:NodeJS.ProcessEnv={PATH:process.env.PATH,AGENT_ROOM_BASELINE:root}
    if(windows)for(const k of ['SystemRoot','WINDIR','TEMP','TMP','LOCALAPPDATA','ProgramFiles','USERPROFILE'])
      if(process.env[k])env[k]=process.env[k]
    const proc=spawn(process.execPath,[script,'serve',resolve(home),'--identity',me],{
      stdio:['ignore',options.read?'ignore':'inherit',options.read?'ignore':'inherit','ipc'],
      env
    })
    child=proc
    running=true
    closed=new Promise<void>(resolve=>{
      const done=()=>{running=false;resolve()}
      proc.once('exit',done)
      proc.once('error',done)
    })
    try{
      const ready=new Promise<boolean>(ok=>proc.once('message',v=>ok(v==='ready')))
      const timer=AbortSignal.any([signal,AbortSignal.timeout(12000)])
      const timeout=new Promise<boolean>(ok=>timer.addEventListener('abort',()=>ok(false),{once:true}))
      check(await Promise.race([ready,closed,timeout]))
      await health(build)
    }catch(error){await halt();throw error}
  }
  async function recover(){
    await halt()
    if(signal.aborted)return
    configure(home,'off')
    check(scope(home).binding===binding)
    const active=state.previous===undefined?state.active:state.previous
    await boot(active)
    save({binding,highest:state.highest,active,result:'recovered'})
  }
  async function attempt(grant:ReturnType<typeof approval>){
    const {key}=grant
    const allowed=()=>!signal.aborted&&pin()?.binding===grant.binding
    check(read&&allowed()&&scope(home).binding===binding)
    const bytes=await read(manifest)
    check(bytes.length<=2048)
    const release=validate(JSON.parse(bytes.toString()),key)
    const highest=rank(release.version)
    if(highest<=state.highest)return interval
    if(!allowed()||!await health(state.active))return options.intervalMs??60_000
    const folder='build-'+randomUUID(),path=join(dir,folder)
    const candidate={key,folder,release}
    mkdirSync(path,{mode:0o700})
    try{
      await stage(path,release,read,allowed)
      await pause(options.idleMs??5000)
      if(!allowed()||!await health(state.active))return options.intervalMs??60_000
      check(allowed()&&scope(home).binding===binding)
      const prior=state.active,obsolete=state.previous
      // Persist the replay floor *before* running the candidate. A crash here
      // leaves the old binary selected. Never replay or restore a message journal.
      save({binding,highest,active:prior,result:'interrupted'})
      await halt()
      if(signal.aborted)return interval
      try{
        check(allowed())
        backup(home,dir,me)
        check(allowed())
        await boot(candidate)
        check(allowed()&&scope(home).binding===binding)
        save({binding,highest,active:candidate,previous:prior,result:'installed'})
        if(obsolete&&/^build-[0-9a-f-]{36}$/.test(obsolete.folder)&&obsolete.folder!==prior?.folder)
          rmSync(join(dir,obsolete.folder),{recursive:true,force:true})
      }catch{await recover()}
      return interval
    }finally{
      if(state.active?.folder!==folder)rmSync(path,{recursive:true,force:true})
    }
  }
  if(!options.signal){
    process.once('SIGTERM',stop);process.once('SIGINT',stop)
    if(process.connected)process.once('disconnect',stop)
  }
  try{
    // The normal beta launcher never boots a fixture or an old selection.
    check(read||!existsSync(file))
    state=existsSync(file)?json(file):{binding,active:null,highest:rank(installed.version),result:'baseline'}
    check(state.binding===binding&&Number.isSafeInteger(state.highest)&&state.highest>=rank(installed.version))
    if(state.result==='interrupted'){
      configure(home,'off')
      save({...state,result:'interruption recovered'})
    }
    try{await boot(state.active)}catch(error){
      if(signal.aborted)return
      if(!state.active||state.previous===undefined)throw error
      await recover()
    }
    let next=0,failures=0,last=''
    while(!signal.aborted){
      if(!running){
        if(!state.active||state.previous===undefined)throw Error('V1 service stopped')
        await recover()
      }
      try{
        const grant=pin(),identity=grant?.binding??''
        if(identity!==last){last=identity;next=0;failures=0}
        if(grant&&Date.now()>=next){
          const wait=await attempt(grant)
          next=Date.now()+wait
          failures=0
        }
      }catch{
        if(!running&&!signal.aborted)throw Error('V1 recovery failed, manual review required')
        const backoff=options.intervalMs??Math.min(interval,60000*2**Math.min(failures++,9))
        next=Date.now()+backoff
        if(!signal.aborted)console.error('V1 update unavailable or refused. Service unchanged.')
      }
      await pause(options.intervalMs??2000)
    }
  }finally{
    if(!options.signal){process.off('SIGTERM',stop);process.off('SIGINT',stop);process.off('disconnect',stop)}
    await halt()
    lock.close()
  }
}
