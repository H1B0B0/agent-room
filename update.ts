// Optional, owner-controlled launcher. No MCP or HTTP endpoint can configure it.
import {createPublicKey,verify,createHash,randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {closeSync,openSync,mkdirSync,readFileSync,writeFileSync,lstatSync,renameSync,existsSync,symlinkSync,rmSync,readdirSync,readlinkSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const root=import.meta.dirname
const source='https://github.com/H1B0B0/agent-room.git'
const feed='https://raw.githubusercontent.com/H1B0B0/agent-room/main/updates/duo-0.8.json'
const local=JSON.parse(readFileSync(join(root,'package.json'),'utf8')).version as string
type Release={version:string,commit:string,checksum:string,signature:string}
const sha=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex')
function check(ok:unknown):asserts ok {if(!ok)throw Error('Release verification failed')}
export function patch(v:string){
  check(typeof v==='string'&&/^0\.8\.(0|[1-9][0-9]{0,5})$/.test(v))
  return Number(v.split('.')[2])
}
export function signedText(r:Pick<Release,'version'|'commit'|'checksum'>){
  return Buffer.from(['H1B0B0/agent-room','duo-service-v1',r.version,r.commit,r.checksum,''].join('\n'))
}
export function validate(r:Release,key:string){
  check(/^[a-f0-9]{64}$/.test(key)&&typeof r.commit==='string'&&/^[a-f0-9]{40}$/.test(r.commit))
  check(typeof r.checksum==='string'&&/^[a-f0-9]{64}$/.test(r.checksum))
  check(typeof r.signature==='string'&&/^[a-f0-9]{128}$/.test(r.signature)&&Object.keys(r).sort().join(',')==='checksum,commit,signature,version')
  const pub=createPublicKey({type:'spki',format:'der',key:Buffer.from('302a300506032b6570032100'+key,'hex')})
  check(verify(null,signedText(r),pub,Buffer.from(r.signature,'hex')))
  check(patch(r.version)>patch(local))
  return r
}
async function latest():Promise<Release>{
  const reply=await fetch(feed,{redirect:'error',signal:AbortSignal.timeout(4500)})
  check(reply.ok&&reply.body)
  let data=''
  for await(const part of reply.body){
    data+=Buffer.from(part).toString('ascii')
    check(data.length<=1024)
  }
  return JSON.parse(data)
}
export function privateDir(dir:string){
  mkdirSync(dir,{mode:0o700,recursive:true})
  const st=lstatSync(dir)
  check(st.isDirectory()&&st.uid===process.getuid?.()&&!(st.mode&0o077))
}
export function snapshot(dir:string){
  check(lstatSync(dir).isDirectory())
  const paths:string[]=[]
  function visit(base:string){
    for(const entry of readdirSync(join(dir,base),{withFileTypes:true})){
      const path=join(base,entry.name)
      if(path==='duo/node_modules'){
        check(entry.isSymbolicLink()&&readlinkSync(join(dir,path))===join(root,path))
      }else if(entry.isDirectory())visit(path)
      else{check(entry.isFile());paths.push(path)}
    }
  }
  visit('')
  return sha(JSON.stringify(paths.sort().map(p=>[p,sha(readFileSync(join(dir,p)))])))
}
// Extract regular source blobs only, without checking out a tree, hooks, package scripts or filters.
export function extract(commit:string,dest:string,repo=source){
  check(/^[a-f0-9]{40}$/.test(commit))
  const gitdir=join(dest,'.git-source')
  const env={PATH:process.env.PATH,HOME:dest,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
    GIT_TERMINAL_PROMPT:'0',GIT_ALLOW_PROTOCOL:repo===source?'https':'file'}
  const git=(...args:string[])=>execFileSync('git',['-c','http.followRedirects=false','-c','core.hooksPath=/dev/null',...args],
    {cwd:gitdir,env,timeout:30000,maxBuffer:5000000,stdio:['ignore','pipe','pipe']})
  mkdirSync(gitdir)
  git('init','--bare','--template=')
  git('fetch','--no-tags','--depth=1',repo,commit)
  check(git('rev-parse','FETCH_HEAD^{commit}').toString().trim()===commit)
  const tree=git('ls-tree','-r',commit).toString().trim().split('\n')
  for(const entry of tree){
    const [meta,path]=entry.split('\t')
    if(!/^((duo|web)\/)?[a-zA-Z0-9-]+\.(ts|css)$|^(duo\/)?package\.json$|^studio\/src\/(loft|wall)\.png$/.test(path))continue
    check(/^100(644|755) blob [0-9a-f]{40}$/.test(meta))
    const bytes=git('cat-file','blob',meta.split(' ')[2])
    if(path.endsWith('package.json')){
      const prev=JSON.parse(readFileSync(join(root,path),'utf8'))
      const next=JSON.parse(bytes.toString())
      check(next.version===JSON.parse(git('show',commit+':package.json').toString()).version)
      check(next.name===prev.name&&next.type===prev.type&&JSON.stringify(next.dependencies)===JSON.stringify(prev.dependencies))
    }
    const filename=join(dest,path)
    mkdirSync(resolve(filename,'..'),{recursive:true})
    writeFileSync(filename,bytes,{flag:'wx'})
  }
  rmSync(gitdir,{recursive:true})
  for(const name of ['room.ts','duo/wire.ts','duo/package.json','server.ts','web/duo.ts','web/preview.ts','studio/src/loft.png','studio/src/wall.png','web/room-art.ts','web/loft.ts'])check(existsSync(join(dest,name)))
  symlinkSync(join(root,'duo/node_modules'),join(dest,'duo/node_modules'),'dir')
}
type Pointer={release:Release,folder:string}
type Options={base?:string,read?:typeof latest,stage?:typeof extract}
export async function choose(key:string,opts:Options={}){
  check(process.platform!=='win32'&&/^[a-f0-9]{64}$/.test(key))
  const parent=opts.base??join(root,'.duo-updates')
  privateDir(parent)
  const dir=join(parent,sha(key))
  privateDir(dir)
  const state=join(dir,'current.json')
  let current=root,version=local
  if(existsSync(state)){
    const p:Pointer=JSON.parse(readFileSync(state,'utf8'))
    validate(p.release,key)
    check(/^build-[a-f0-9-]{36}$/.test(p.folder))
    current=join(dir,p.folder)
    check(snapshot(current)===p.release.checksum)
    version=p.release.version
  }
  let temp='',locked=false
  const lock=join(dir,'staging.lock')
  try{
    const release=validate(await (opts.read??latest)(),key)
    if(patch(release.version)<=patch(version))return {current,version,status:'unchanged'}
    closeSync(openSync(lock,'wx',0o600));locked=true
    if(existsSync(state)){
      const existing:Pointer=JSON.parse(readFileSync(state,'utf8'))
      check(join(dir,existing.folder)===current)
    }
    const folder='build-'+randomUUID()
    temp=join(dir,folder)
    mkdirSync(temp,{mode:0o700})
    ;(opts.stage??extract)(release.commit,temp)
    check(JSON.parse(readFileSync(join(temp,'package.json'),'utf8')).version===release.version)
    check(snapshot(temp)===release.checksum)
    const p:Pointer={release,folder}
    const staged=state+'-'+randomUUID()
    writeFileSync(staged,JSON.stringify(p),{flag:'wx',mode:0o600})
    renameSync(staged,state)
    return {current:temp,version:release.version,status:'updated'}
  }catch{
    if(temp)rmSync(temp,{recursive:true,force:true})
    return {current,version,status:'unavailable or rejected'}
  }finally{if(locked)rmSync(lock,{force:true})}
}
async function launch(){
  const [cmd,key,room,...extra]=process.argv.slice(2)
  check(cmd==='serve'&&extra.length===0&&(room===undefined||/^[a-f0-9]{64}$/.test(room)))
  const selection=await choose(key)
  console.log('Duo '+selection.version+' · patch channel '+selection.status)
  const {run}=await import(pathToFileURL(join(selection.current,'room.ts')).href)
  const session=await run(['serve',...(room?[room]:[])])
  const stop=()=>void session.close().finally(()=>process.exit(0))
  process.once('SIGINT',stop)
  process.once('SIGTERM',stop)
}
if(import.meta.main)launch().catch(()=>{
  console.error('Duo did not start. Check the trusted key, local installation and profile. See docs/UPDATES.md.')
  process.exitCode=1
})
