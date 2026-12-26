// Stable local supervisor for the service only. Its inputs are fixed at boot.
// No network or staging work happens until the local owner opts in or checks.
import {randomBytes,randomUUID,timingSafeEqual} from 'node:crypto'
import {existsSync,renameSync,writeFileSync,readFileSync,unlinkSync,rmSync} from 'node:fs'
import {get} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {homedir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {roomName} from './access.ts'
import {hash,validFingerprint} from '../pairing.ts'
import {privateFile} from '../client.ts'
import {patch,privateDir,snapshot} from '../update.ts'
import {discover,compatible,installed,stage,root,releaseInfo} from './channel.ts'
import type {Release,Feed} from './channel.ts'
import type {Input} from '../types.ts'
import type {run,Options} from '../room.ts'

type Build=Release & {folder:string}
type State={active:Build|null,previous?:Build|null,highest:number,result:string}
type Session=NonNullable<Awaited<ReturnType<typeof run>>>
type Settings=Options & {feed?:()=>Promise<Feed>,prepare?:(r:Release,path:string)=>Promise<void>,interval?:number}
export type Control={
  accepts:(s?:string)=>boolean,
  status:()=>object,
  request:(body:Input)=>void
}
function guard(ok:unknown):asserts ok{if(!ok)throw Error('Local update refused')}
function atomic(file:string,value:unknown){
  const temp=file+'.'+randomUUID()
  writeFileSync(temp,JSON.stringify(value),{mode:0o600,flag:'wx'})
  try{renameSync(temp,file)}finally{if(existsSync(temp))unlinkSync(temp)}
}
function identity(home:string){return hash(privateFile(join(home,'device.json')))}
export function policy(home:string,enable?:boolean){
  const dir=join(home,'service-updates'),file=join(dir,'automatic.json')
  if(enable!==undefined){
    guard(process.platform!=='win32')
    privateDir(dir)
    atomic(file,{identity:identity(home),enable})
  }
  if(!existsSync(file))return false
  const p=JSON.parse(privateFile(file))
  return p.enable===true&&p.identity===identity(home)
}
function backup(home:string,dir:string){
  const file=join(dir,'before-switch.sqlite')
  const temp=file+'.'+randomUUID()
  const db=new DatabaseSync(join(home,'relay-v3.sqlite'),{readOnly:true})
  try{
    db.exec('PRAGMA trusted_schema=OFF')
    db.prepare('VACUUM INTO ?').run(temp)
    const copy=new DatabaseSync(temp,{readOnly:true})
    try{guard(copy.prepare('PRAGMA quick_check').get()?.quick_check==='ok')}finally{copy.close()}
    renameSync(temp,file)
  }finally{db.close();if(existsSync(temp))unlinkSync(temp)}
}

export async function supervise(args:string[],options:Settings={}){
  process.umask(0o077)
  const [op,id]=args
  guard(process.platform!=='win32'&&['serve','create','join'].includes(op))
  const guest=op==='join'||(op==='serve'&&args.length>1)
  if(guest)guard(validFingerprint(id))
  const base=resolve(options.base||process.env.AGENT_ROOM_HOME||join(homedir(),'.agent-room'))
  const home=join(base,'duo',guest?'guest-'+id:'host')
  if(op==='serve')guard(existsSync(join(home,'device.json')))
  const dir=join(home,'service-updates'),file=join(dir,'selection.json'),admin=join(home,'updates.private')
  for(const path of [base,join(base,'duo'),home,dir])privateDir(path)
  let state:State=existsSync(file)?JSON.parse(privateFile(file)):{active:null,highest:patch(installed),result:'idle'}
  guard(Number.isSafeInteger(state.highest)&&state.highest>=patch(installed))
  let busy=false,stopped=false,phase='',last=0,next=0
  let offered:Release|null=null,upstream='',session:Session|undefined
  let pending:Promise<void>|undefined
  const token=randomBytes(32).toString('base64url')
  const auto=()=>{try{return policy(home)}catch{return false}}
  function save(s:State){atomic(file,s);state=s}
  function pathFor(b:Build|null){
    if(!b)return root
    const {folder,...info}=b
    releaseInfo(info)
    guard(/^build-[a-f0-9-]{36}$/.test(folder)&&patch(b.version)>patch(installed)&&patch(b.version)<=state.highest)
    const path=join(dir,folder)
    guard(snapshot(path)===b.checksum)
    compatible(path)
    guard(JSON.parse(readFileSync(join(path,'package.json'),'utf8')).version===b.version)
    return path
  }
  function status(){
    return {version:state.active?.version??installed,auto:auto(),busy,phase:phase||state.result,last,upstream,
      available:offered?.version??'',commit:offered?.commit??'',
      rollback:state.previous===undefined?'':state.previous?.version??installed}
  }
  const control:Control={status,request,accepts(s){
    const value=s?.match(/^Maintenance ([a-zA-Z0-9_-]{43})$/)?.[1]
    return !!value&&!stopped&&timingSafeEqual(Buffer.from(value),Buffer.from(token))
  }}
  async function boot(path:string,initial=false){
    const mod:typeof import('../room.ts')=await import(pathToFileURL(join(path,'room.ts')).href)
    const action=initial?args:['serve',...(guest?[id]:[])]
    const live=await mod.run(action,{base,DHT:options.DHT,log:options.log,control})
    guard(live)
    try{
      // A replacement listens on the same port. Never reuse an old socket.
      const body=await new Promise<string>((ok,fail)=>{
        const req=get({host:'127.0.0.1',port:live.port,path:'/presence',agent:false,signal:AbortSignal.timeout(4000)},res=>{
          let data=''
          res.on('error',fail)
          res.on('data',chunk=>{data+=chunk;if(data.length>2048)res.destroy(Error('Invalid health check'))})
          res.on('end',()=>res.statusCode===200?ok(data):fail(Error('Not ready')))
        })
        req.on('error',fail)
      })
      guard(live.home===home&&JSON.parse(body).room===roomName(live.host))
      return live
    }catch(error){await live.close();throw error}
  }
  async function swap(target:Build|null,path:string,rollback:boolean){
    guard(session&&!stopped)
    if(!session.idle()){phase='busyRoom';return}
    const prior=state.active,priorPath=pathFor(prior)
    // Commit the anti-replay floor before attempting any new code. A crash
    // leaves the previous selection in place. Never overwrite live user data.
    if(!rollback)save({...state,highest:patch(target!.version),result:'interrupted'})
    policy(home,rollback?false:auto())
    phase='switching'
    offered=null
    await session.close()
    session=undefined
    try{
      backup(home,dir)
      guard(!stopped)
      session=await boot(path)
      save({active:target,highest:state.highest,...(rollback?{}:{previous:prior}),result:rollback?'rolledBack':'installed'})
      phase=''
    }catch{
      await session?.close()
      session=undefined
      policy(home,false)
      if(!stopped)session=await boot(priorPath)
      save({...state,result:'recovered'})
      phase=''
    }
  }
  async function execute(op:string,automatic:boolean){
    if(op==='rollback'){
      guard(state.previous!==undefined)
      return swap(state.previous,pathFor(state.previous),true)
    }
    const expected=offered
    offered=null
    phase='checking'
    const feed=await (options.feed??discover)()
    last=Date.now()
    upstream=feed.upstream
    const r=feed.release
    if(!r||patch(releaseInfo(r).version)<=state.highest){
      phase=state.result==='recovered'||state.result==='interrupted'?state.result:'current'
      return
    }
    offered=r
    phase='available'
    if(op==='check'||stopped)return
    if(!automatic)guard(expected?.commit===r.commit&&expected.checksum===r.checksum&&expected.version===r.version)
    if(automatic&&!auto())return
    const folder='build-'+randomUUID(),path=join(dir,folder)
    privateDir(path)
    phase='staging'
    try{
      await (options.prepare??stage)(r,path)
      guard(snapshot(path)===r.checksum&&JSON.parse(readFileSync(join(path,'package.json'),'utf8')).version===r.version)
      try{compatible(path)}catch{phase='review';offered=null;return}
      if(stopped||automatic&&!auto()){phase='available';return}
      await swap({...r,folder},path,false)
    }finally{
      if(state.active?.folder!==folder)rmSync(path,{recursive:true,force:true})
    }
  }
  function begin(action:string,automatic=false){
    guard(!busy&&!stopped)
    busy=true
    next=Date.now()+(options.interval??6*3600_000)
    pending=Promise.resolve().then(()=>execute(action,automatic)).catch(()=>{
      phase='failed'
      offered=null
      // An unrecoverable outage must be visible to the login service.
      if(!session&&!stopped){clearInterval(timer);process.exitCode=1}
    }).finally(()=>{busy=false})
    return pending
  }
  function request(b:Input){
    guard(!stopped&&Object.keys(b).every(k=>k==='action'||k==='target'))
    if(b.action==='disable'){policy(home,false);return}
    guard(!busy)
    if(b.action==='enable'){policy(home,true);next=0;return}
    if(b.action==='check'){void begin('check');return}
    if(b.action==='install')guard(offered&&b.target===offered.commit)
    else guard(b.action==='rollback'&&state.previous!==undefined&&b.target===status().rollback)
    void begin(b.action)
  }
  const first=pathFor(state.active)
  try{session=await boot(first,true)}catch(e){
    if(!state.active||state.previous===undefined||op!=='serve')throw e
    // Do not mistake a second service on the same port for a failed build.
    if((e as NodeJS.ErrnoException).code==='EADDRINUSE')throw e
    const previous=state.previous
    const live=await boot(pathFor(previous))
    session=live
    policy(home,false)
    save({active:previous,highest:state.highest,result:'recovered'})
  }
  try{
    atomic(admin,{role:'duo-updates',origin:'http://127.0.0.1:'+session.port,token})
  }catch(e){await session.close();throw e}
  const tick=()=>{if(!stopped&&!busy&&auto()&&Date.now()>=next)void begin('install',true)}
  const timer=setInterval(tick,options.interval??20000)
  timer.unref()
  return {
    get current(){return session},
    status,
    async close(){
      stopped=true
      clearInterval(timer)
      await pending
      await session?.close()
      if(existsSync(admin)&&JSON.parse(privateFile(admin)).token===token)unlinkSync(admin)
    }
  }
}
