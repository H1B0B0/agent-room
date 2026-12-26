// Fixed publisher policy. GitHub is the signature verification authority for
// this channel. No room, plugin, viewer or manifest can pick an origin or key.
import {readFileSync,rmSync,mkdtempSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {Worker,isMainThread,workerData} from 'node:worker_threads'
import {extract,patch,snapshot} from '../update.ts'

export const root=resolve(import.meta.dirname,'..')
export const installed:string=JSON.parse(readFileSync(join(root,'package.json'),'utf8')).version
const project='H1B0B0/agent-room'
const channel='agent-room/duo-service-0.8/v1'
const marker='updates/duo-0.8.json'
const raw='https://raw.githubusercontent.com/'+project+'/'
const api='https://api.github.com/repos/'+project
export type Release={version:string,commit:string,checksum:string}
export type Feed={upstream:string,release:Release|null}
function requireValid(value:unknown):asserts value{if(!value)throw Error('Invalid update metadata')}
export function releaseInfo(value:unknown):Release{
  const x=value as Release
  requireValid(x&&Object.keys(x).sort().join(',')==='checksum,commit,version')
  requireValid(typeof x.commit==='string'&&/^[a-f0-9]{40}$/.test(x.commit))
  requireValid(typeof x.checksum==='string'&&/^[a-f0-9]{64}$/.test(x.checksum))
  patch(x.version)
  return x
}
const headline=(r:Release)=>project+' duo-service '+r.version+' '+r.commit+' '+r.checksum
async function get(url:string,limit:number):Promise<unknown>{
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(9000),
    headers:{Accept:'application/json','User-Agent':'Agent-Room-Duo-Updater'}})
  requireValid(response.ok&&response.body)
  const parts:Buffer[]=[]
  let length=0
  for await(const part of response.body){
    length+=part.length
    requireValid(length<=limit)
    parts.push(Buffer.from(part))
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'))
}
type GitHubCommit={sha:string,author?:{id:number},committer?:{id:number},commit:{
  message:string,verification:{verified:boolean,reason:string,signature:string,payload:string}}}
export async function discover(read=get):Promise<Feed>{
  const pkg=await read(raw+'main/package.json',32768) as {name:string,version:string}
  requireValid(pkg.name==='agent-room'&&typeof pkg.version==='string'&&/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(pkg.version))
  const list=await read(api+'/commits?sha=main&path='+marker+'&per_page=1',131072) as GitHubCommit[]
  requireValid(Array.isArray(list)&&list.length===1)
  const c=list[0]
  requireValid(typeof c.sha==='string'&&/^[a-f0-9]{40}$/.test(c.sha))
  const file=await read(raw+c.sha+'/'+marker,2048) as {channel:string,release:unknown}
  requireValid(file.channel===channel&&Object.keys(file).sort().join(',')==='channel,release')
  if(file.release===null)return {upstream:pkg.version,release:null}
  const release=releaseInfo(file.release)
  // Pin owner and GitHub Web Flow by numeric IDs. Match the signed message
  // with the exact service manifest, even on a branch with unrelated changes.
  const v=c.commit.verification
  requireValid(c.author?.id===125913838&&c.committer?.id===19864447)
  requireValid(v.verified===true&&v.reason==='valid'&&v.signature.startsWith('-----BEGIN PGP SIGNATURE-----'))
  requireValid(c.commit.message===headline(release)&&v.payload.trimEnd().endsWith('\n\n'+headline(release)))
  return {upstream:pkg.version,release}
}

// Patch delivery never modifies project MCP registrations or the trusted
// supervisor. A contract, launcher or storage change requires a new baseline.
export function compatible(folder:string){
  const read=(dir:string,file:string)=>readFileSync(join(dir,file),'utf8')
  for(const name of ['tools.ts','types.ts','client.ts','pairing.ts','notify.ts','attention.ts','plugin-sdk.ts',
      'store.ts','duo/service.ts','duo/manager.ts','duo/channel.ts','update.ts','duo/listener.ts']){
    requireValid(read(root,name)===read(folder,name))
  }
  for(const name of ['connector.ts','install.ts']){
    const normalize=(s:string)=>s.replace(/version:'0\.8\.\d+'/g,"version:'0.8.x'")
    requireValid(normalize(read(root,name))===normalize(read(folder,name)))
  }
  for(const name of ['package.json','duo/package.json']){
    const before=JSON.parse(read(root,name)),after=JSON.parse(read(folder,name))
    for(const field of ['name','type','dependencies','optionalDependencies','peerDependencies','engines','imports','exports'])
      requireValid(JSON.stringify(before[field])===JSON.stringify(after[field]))
  }
}

// Blocking Git commands run off the relay's event loop.
export async function stage(release:Release,folder:string,localFixture?:string){
  await new Promise<void>((ok,fail)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{commit:release.commit,folder,localFixture}})
    worker.once('error',fail)
    worker.once('exit',code=>code===0?ok():fail(Error('Staging failed')))
  })
}
if(!isMainThread&&workerData?.folder)extract(workerData.commit,workerData.folder,workerData.localFixture)

// Maintainer helper. Review the clean local commit, then use the exact title
// in a signed Web Flow commit of the JSON file. This command never publishes.
if(import.meta.main&&isMainThread){
  const folder=mkdtempSync(join(tmpdir(),'duo-manifest-'))
  try{
    const commit=process.argv[2]
    extract(commit,folder,root)
    const release=releaseInfo({commit,version:JSON.parse(readFileSync(join(folder,'package.json'),'utf8')).version,checksum:snapshot(folder)})
    console.log(JSON.stringify({channel,release},null,2))
    console.log(headline(release))
  }finally{rmSync(folder,{recursive:true,force:true})}
}
