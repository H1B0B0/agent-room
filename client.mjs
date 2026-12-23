import {readFileSync,lstatSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
export function origin(url) {
  let u
  try{u=new URL(url)}catch{}
  if(!u || u.username || u.password || u.search || u.hash || u.pathname!=='/' ||
    !(u.protocol==='https:' || u.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname))) {
    throw Error('Use an HTTPS origin or loopback HTTP')
  }
  return u.origin
}
export function privateFile(path) {
  const stat=lstatSync(path)
  if(!stat.isFile() || process.platform!=='win32' && (stat.mode&0o077)!==0) throw Error('Expected private file (0600)')
  return readFileSync(path,'utf8')
}
export function profile(path=process.env.AGENT_ROOM_CONFIG) {
  const p=JSON.parse(privateFile(path))
  origin(p.url)
  if(!/^[a-zA-Z0-9_-]{43}$/.test(p.token)) throw Error('Invalid profile')
  return p
}
const safeErrors=new Set(['room paused','operation key reused','thread budget reached','per-minute event limit',
  'recipient unavailable','reply to its author','unknown parent','unknown ticket','invalid fields','ticket taken',
  'path already claimed','dependency open','review pending','missing capability','request active','outdated ticket',
  'invalid transition','local Git confirmation required','decision required','review budget reached','unknown delivery'])

export async function api(p,path,data,signal) {
  const timeout=AbortSignal.timeout(33000)
  const url=origin(p.url)+path
  const headers={'Content-Type':'application/json',...(p.token?{Authorization:'Bearer '+p.token}:{})}
  const options={method:data?'POST':'GET',redirect:'error',
    signal:signal?AbortSignal.any([signal,timeout]):timeout,body:data?JSON.stringify(data):undefined}
  // A stale keep-alive or a lost response must not duplicate a write.
  // Never replay enrollment. For /act keep the same serialized body and nonce.
  const safe=!data || (path==='/act' && typeof data.nonce==='string' && data.nonce.length>=8)
  for(let n=0;;n++) {
    try {
      const res=await fetch(url,{...options,headers})
      const value=await res.json()
      if(!res.ok) throw Object.assign(Error('Relay HTTP '+res.status+(safeErrors.has(value.error)?' '+value.error:'')),{status:res.status})
      return value
    }catch(e){
      if(n || !safe || options.signal.aborted || !['ECONNRESET','EPIPE','UND_ERR_SOCKET'].includes(e.cause?.code))throw e
      headers.Connection='close'
    }
  }
}
export const action=(p,op,b={},signal)=>api(p,'/act',{...b,op,nonce:b.nonce??randomUUID()},signal)
