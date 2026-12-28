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
import {atomic} from './profile.ts'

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
type Options={read?:(url:string)=>Promise<Buffer>,intervalMs?:number,idleMs?:number,signal?:AbortSignal}

// Only 1.0.x patches. A stable patch follows all its numbered release candidates.
function rank(version:string){
  const m=typeof version==='string'&&/^1\.0\.(0|[1-9]\d{0,5})(?:-rc\.([1-9]\d{0,5}))?$/.exec(version)
  check(m)
  return Number(m[1])*1_000_000+(m[2]?Number(m[2]):1_000_000)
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
  const info=lstatSync(path)
  check(info.isDirectory()&&info.uid===process.getuid?.()&&!(info.mode&0o077))
}
function scope(dir:string){
  check(process.platform!=='win32')
  privateDir(dir)
  const me=json(join(dir,'profile.json')).id
  const db=new DatabaseSync(join(dir,'room.sqlite'),{readOnly:true})
  try{
    db.exec('PRAGMA trusted_schema=OFF')
    check(db.prepare('PRAGMA user_version').get()?.user_version===0)
    const row=db.prepare("SELECT v FROM config WHERE k='roster'").get()
    const room=row&&JSON.parse(String(row.v)).members[0].id
    check(hex(me)&&hex(room))
    return {me,room,binding:sha(me+' '+room)}
  }finally{db.close()}
}
export function configure(dir:string,key:string){
  privateDir(dir)
  check(key==='off'||hex(key))
  atomic(join(dir,'updates.json'),key==='off'?{enabled:false}:{enabled:true,key,binding:scope(dir).binding})
}

// Fixed by the installed baseline. No new files or dependency installation.
export function releaseFiles(){
  return ['plugin-sdk.ts','web/avatar.ts','v1/world.ts',
    pkg,...['cli','client','coord','events','mcp','mesh','noise','profile','server','types','updates'].map(n=>'v1/'+n+'.ts'),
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
      const path=join(dir,n.name)
      if(n.isDirectory()){
        check(files.some(f=>f.startsWith(path+'/')))
        inspect(path)
      }else check(n.isFile()&&files.includes(path))
    }
  }
  inspect('')
  check(snapshot(base)===release.checksum)
  check(isDeepStrictEqual(json(join(base,pkg)),{...installed,version:release.version}))
  for(const path of ['plugin-sdk.ts','v1/world.ts','v1/coord.ts','v1/updates.ts','v1/profile.ts','v1/client.ts','v1/mcp.ts','v1/noise.ts','v1/events.ts','v1/types.ts','v1/cli.ts'])
    check(regular(base,path).equals(regular(root,path)))
}
async function download(url:string):Promise<Buffer>{
  const reply=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(9000)})
  check(reply.ok&&reply.body)
  let size=0
  const chunks:Buffer[]=[]
  for await(const data of reply.body){
    size+=data.length
    check(size<=(url===manifest?2048:4*1024*1024))
    chunks.push(Buffer.from(data))
  }
  return Buffer.concat(chunks)
}
async function stage(base:string,r:Release,read:typeof download,allowed:()=>boolean){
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
function backup(home:string,dir:string){
  const tmp=join(dir,randomUUID()+'.sqlite')
  const db=new DatabaseSync(join(home,'room.sqlite'),{readOnly:true})
  try{
    db.exec('PRAGMA trusted_schema=OFF')
    check(db.prepare('PRAGMA user_version').get()?.user_version===0)
    db.prepare('VACUUM INTO ?').run(tmp)
    const copy=new DatabaseSync(tmp,{readOnly:true})
    try{
      copy.exec('PRAGMA trusted_schema=OFF')
      check(copy.prepare('PRAGMA quick_check').get()?.quick_check==='ok')
    }finally{copy.close()}
    renameSync(tmp,join(dir,'before-switch.sqlite'))
  }finally{db.close();rmSync(tmp,{force:true})}
}

export async function supervise(home:string,options:Options={}):Promise<void>{
  process.umask(0o077)
  const dir=join(home,'service-updates'),file=join(dir,'selection.json'),policy=join(home,'updates.json')
  const {me,room,binding}=scope(home)
  mkdirSync(dir,{recursive:true,mode:0o700})
  privateDir(dir)
  // A process lock separate from the live SQLite database. Released even on crash.
  const lock=new DatabaseSync(join(dir,'supervisor.sqlite'))
  try{lock.exec('BEGIN IMMEDIATE')}catch(error){lock.close();throw error}
  const controller=new AbortController()
  const signal=options.signal??controller.signal
  const stop=()=>controller.abort()
  const pause=(ms:number)=>sleep(ms,undefined,{signal}).catch(()=>{})
  const read=options.read??download
  const interval=options.intervalMs??6*3600_000
  let state:State
  let child:ChildProcess|undefined
  let closed:Promise<void>
  let running=false
  function save(s:State){atomic(file,s);state=s}
  function pin(){
    if(!existsSync(policy))return ''
    const p=json(policy)
    return p.enabled===true&&p.binding===binding&&hex(p.key)?p.key:''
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
    const proc=spawn(process.execPath,[script,'serve',resolve(home)],{
      stdio:['ignore',options.read?'ignore':'inherit',options.read?'ignore':'inherit','ipc'],
      env:{PATH:process.env.PATH,AGENT_ROOM_BASELINE:root}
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
  async function attempt(key:string){
    const allowed=()=>!signal.aborted&&pin()===key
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
        backup(home,dir)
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
  if(!options.signal){process.once('SIGTERM',stop);process.once('SIGINT',stop)}
  try{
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
        const key=pin()
        if(key!==last){last=key;next=0;failures=0}
        if(key&&Date.now()>=next){
          const wait=await attempt(key)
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
    if(!options.signal){process.off('SIGTERM',stop);process.off('SIGINT',stop)}
    await halt()
    lock.close()
  }
}
