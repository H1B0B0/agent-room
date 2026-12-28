// Optional, pinned HyperDHT adapter. No DHT creation or module resolution for TLS profiles.
import {createRequire} from 'node:module'
import {randomBytes} from 'node:crypto'
import {join,resolve} from 'node:path'
import {readFileSync,lstatSync,realpathSync,writeFileSync} from 'node:fs'
import {check,initialize,type Profile} from './profile.ts'
import type {Member} from './types.ts'

export interface Channel {
  readonly destroyed?:boolean
  readonly writableLength?:number
  on(event:'data',fn:(data:Buffer)=>void):void
  once(event:'drain'|'error'|'close',fn:()=>void):void
  write(data:Buffer):unknown
  destroy():void
}
interface Stream extends Channel {
  remotePublicKey:Uint8Array
  once(event:'open'|'drain'|'error'|'close',fn:()=>void):void
}
type Keys={publicKey:Buffer,secretKey:Buffer}
interface DHT {
  createServer(opts:{firewall:(key:Buffer)=>boolean},accept:(s:Stream)=>void):{
    listen:(key:Keys)=>Promise<unknown>,close:()=>Promise<unknown>
  }
  connect(key:Buffer,options:{keyPair:Keys}):Stream
  destroy():Promise<unknown>
}
export type Engine={new(options:{ephemeral:boolean}):DHT,keyPair(seed:Buffer):Keys}
export type Attach=(s:Channel,id:string,target?:Member)=>void
export interface Transport {
  dial(m:Member):Channel
  close():Promise<void>
}
function engine():Engine{
  // The signed service cannot introduce a native dependency in a staged tree.
  const root=process.connected&&process.env.AGENT_ROOM_BASELINE||resolve(import.meta.dirname,'..')
  const path=join(root,'duo','node_modules','hyperdht')
  check(realpathSync(path)===path)
  const pkg=JSON.parse(readFileSync(join(path,'package.json'),'utf8'))
  check(pkg.name==='hyperdht'&&pkg.version==='6.37.0')
  return createRequire(import.meta.url)(path)
}
export function initRemote(dir:string,name:string,owner:string,client:string,api:number,D:Engine=engine()){
  return initialize(dir,name,owner,client,0,api,'hyperdht',()=>{
    const seed=randomBytes(32)
    const id=Buffer.from(D.keyPair(seed).publicKey).toString('hex')
    writeFileSync(join(dir,'noise.private'),seed,{mode:0o600,flag:'wx',flush:true})
    return id
  })
}
export async function openNoise(p:Profile,allowed:(id:string)=>boolean,attach:Attach,injected?:Engine):Promise<Transport>{
  const active=()=>p.discoverable&&(p.ticket?.expires??Infinity)>Date.now()
  check(active())
  const path=join(p.dir,'noise.private'),st=lstatSync(path)
  check(st.isFile()&&st.uid===process.getuid?.()&&!(st.mode&0o077)&&st.size===32)
  const D=injected??engine(),keys=D.keyPair(readFileSync(path))
  check(Buffer.from(keys.publicKey).toString('hex')===p.me.id)
  const net=new D({ephemeral:true})
  let stopped=false
  function ready(s:Stream,target?:Member){
    try{
      const id=Buffer.from(s.remotePublicKey).toString('hex')
      check(!stopped&&p.discoverable&&allowed(id)&&(!target||target.id===id))
      attach(s,id,target)
    }catch{s.destroy()}
  }
  let window=0,attempts=0
  const gate=net.createServer({firewall(key){
    const time=Date.now()
    if(time<window||time-window>=10000){window=time;attempts=0}
    if(++attempts>192)return true
    try{return stopped||!p.discoverable||!allowed(Buffer.from(key).toString('hex'))}
    catch{return true}
  }},s=>{
    s.once('error',()=>s.destroy())
    ready(s)
  })
  async function close(){
    stopped=true
    try{await gate.close()}finally{await net.destroy()}
  }
  // An unreachable bootstrap must not keep discovering after local withdrawal.
  let monitor:ReturnType<typeof setInterval>|undefined
  const started=Date.now()
  const cancelled=new Promise<never>((_,reject)=>{
    monitor=setInterval(()=>{
      try{
        const elapsed=Date.now()-started
        if(elapsed>=0&&elapsed<30000&&active())return
      }catch{ /* fail closed when the local policy cannot be checked */ }
      reject(Error('Discovery cancelled'))
    },100)
  })
  try{
    await Promise.race([gate.listen(keys),cancelled])
    check(active())
  }catch(error){
    stopped=true
    await net.destroy()
    throw error
  }finally{clearInterval(monitor)}
  return {
    dial(m){
      check(!stopped&&m.host==='hyperdht'&&m.port===0&&p.discoverable)
      const s=net.connect(Buffer.from(m.id,'hex'),{keyPair:keys})
      s.once('open',()=>ready(s,m))
      return s
    },close
  }
}
