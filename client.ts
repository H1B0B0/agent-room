import {readFileSync,lstatSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {isToken,isRoom,isName} from './pairing.ts'
import type {Profile,Input} from './types.ts'

export function origin(url:string):string {
  let u:URL|undefined
  try{u=new URL(url)}catch{}
  if(!u || u.username || u.password || u.search || u.hash || u.pathname!=='/' ||
    !(u.protocol==='https:' || u.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname))) {
    throw Error('Use an HTTPS origin or loopback HTTP')
  }
  return u.origin
}
export function privateFile(path:string):string {
  const stat=lstatSync(path)
  if(!stat.isFile() || process.platform!=='win32' && ((stat.mode&0o077)!==0 || stat.uid!==process.getuid?.())) {
    throw Error('Expected private file (0600)')
  }
  return readFileSync(path,'utf8')
}
export function profile(path=process.env.AGENT_ROOM_CONFIG):Profile {
  if(!path)throw Error('Missing local profile')
  const p=JSON.parse(privateFile(path)) as Profile
  if(origin(p.url)!==p.url || !isToken(p.token) || !isRoom(p.room) || !isName(p.name) || !['agent','human'].includes(p.role))throw Error('Invalid profile')
  return p
}
const safeErrors=new Set(['workspace unavailable','workspace changed','reply alerts not armed','plugin store unavailable','invalid plugin contract or payload','plugin disabled','plugin quota exceeded','unknown plugin','plugin protocol unavailable','plugin catalog full','plugin not negotiated','outbox not negotiated','outbox full','confirmation pending','transition rejected','outdated task','task expired','unknown or closed task','peer does not support delegation','peer offline, nothing queued','delivery unconfirmed, check history before retrying','room paused','operation key reused','thread budget reached','per-minute event limit',
  'recipient unavailable','reply to its author','unknown parent','unknown ticket','invalid fields','ticket taken',
  'path already claimed','dependency open','review pending','missing capability','request active','outdated ticket',
  'invalid transition','local Git confirmation required','decision required','review budget reached','unknown delivery'])
export class HttpError extends Error {
  status:number
  constructor(status:number,detail:unknown) {
    super('Relay HTTP '+status+(typeof detail==='string' && safeErrors.has(detail)?' '+detail:''))
    this.status=status
  }
}
type Client = {url:string,token?:string}
export async function api<T=Input>(p:Client,path:string,data?:Input,signal?:AbortSignal):Promise<T> {
  const timeout=AbortSignal.timeout(33000)
  const url=origin(p.url)+path
  const headers:Record<string,string>={'Content-Type':'application/json',...(p.token?{Authorization:'Bearer '+p.token}:{})}
  const options={method:data?'POST':'GET',redirect:'error' as const,
    signal:signal?AbortSignal.any([signal,timeout]):timeout,body:data?JSON.stringify(data):undefined}
  // Never replay enrollment. For /act keep the same serialized body and nonce.
  const safe=!data || (path==='/act' && typeof data.nonce==='string' && data.nonce.length>=8)
  for(let n=0;;n++) {
    try {
      const res=await fetch(url,{...options,headers})
      const value=await res.json() as Input
      if(!res.ok)throw new HttpError(res.status,value.error)
      return value as T
    }catch(e){
      const code=(e as {cause?:{code?:string}}).cause?.code
      if(n || !safe || options.signal.aborted || !code || !['ECONNRESET','EPIPE','UND_ERR_SOCKET'].includes(code))throw e
      headers.Connection='close'
    }
  }
}
export const action=(p:Client,op:string,b:Input={},signal?:AbortSignal)=>api(p,'/act',{...b,op,nonce:b.nonce??randomUUID()},signal)
