// https://developers.openai.com/plugins/build/mcp-events
// The local owner selects one exact callback. The subscriber cannot select the network policy.
import {createHash,createHmac,timingSafeEqual} from 'node:crypto'
import {lookup} from 'node:dns/promises'
import {request} from 'node:https'
import type {RequestOptions} from 'node:https'
import type {ClientRequest,IncomingMessage} from 'node:http'
import {BlockList,isIP} from 'node:net'
import {checkServerIdentity} from 'node:tls'
import type {TLSSocket} from 'node:tls'

const bodyLimit=262144, responseLimit=8192
type Headers=Record<string,string>
type Reply={status:number,body:string}
export type Post=(url:string,headers:Headers,body:string,signal?:AbortSignal,current?:()=>boolean)=>Promise<Reply>

function requireValid(ok:unknown):asserts ok{
  if(!ok)throw Error('callback_failed')
}

export function validSecret(secret:unknown):secret is string{
  if(typeof secret!=='string'||secret.length>94||!secret.startsWith('whsec_'))return false
  const base64=secret.slice(6)
  const raw=Buffer.from(base64,'base64')
  return raw.length>=24&&raw.length<=64&&raw.toString('base64')===base64
}

const validId=(id:unknown)=>typeof id==='string'&&/^[A-Za-z0-9._:-]{1,256}$/.test(id)
function validateBody(id:string,body:string){
  requireValid(typeof body==='string'&&Buffer.byteLength(body)<=bodyLimit)
  let data
  try{data=JSON.parse(body)}catch{throw Error('callback_failed')}
  requireValid(data&&typeof data==='object'&&!Array.isArray(data))
  if(Object.hasOwn(data,'type')){
    requireValid(data.type==='verification'&&typeof data.challenge==='string'&&
      data.challenge.length>0&&data.challenge.length<=256&&Object.keys(data).length===2)
  }else requireValid(data.eventId===id)
}

// Sign the caller's serialized UTF-8 bytes once, including whitespace and non-ASCII text.
export function sign(secret:string,subscriptionId:string,webhookId:string,body:string,nowMs=Date.now()):Headers{
  requireValid(validSecret(secret)&&validId(subscriptionId)&&validId(webhookId)&&Number.isSafeInteger(nowMs)&&nowMs>=0)
  validateBody(webhookId,body)
  const timestamp=String(Math.floor(nowMs/1000))
  const digest=createHmac('sha256',Buffer.from(secret.slice(6),'base64'))
    .update(webhookId+'.'+timestamp+'.').update(body,'utf8').digest('base64')
  return {'Content-Type':'application/json','webhook-id':webhookId,'webhook-timestamp':timestamp,
    'webhook-signature':'v1,'+digest,'X-MCP-Subscription-Id':subscriptionId}
}

// Caller owns the one-use challenge, its expiry and the principal-scoped cache.
export function matchesChallenge(result:Reply,challenge:string):boolean{
  if(!Number.isInteger(result.status)||result.status<200||result.status>=300||
    !challenge||challenge.length>256||typeof result.body!=='string'||Buffer.byteLength(result.body)>responseLimit)return false
  try{
    const data=JSON.parse(result.body)
    if(!data||typeof data.challenge!=='string'||Object.keys(data).length!==1)return false
    const hash=(value:string)=>createHash('sha256').update(value,'utf8').digest()
    return timingSafeEqual(hash(challenge),hash(data.challenge))
  }catch{return false}
}

// A strict subset of HTTPS. Only canonical DNS names, port 443, and literal paths.
// Raw equality rejects normalized dot segments, alternate IP spellings, empty userinfo,
// default-port tricks and fragments, including an empty trailing '#'.
export function validCallback(value:unknown):value is string{
  if(typeof value!=='string'||value.length>2048||!/^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9._~/-]*$/.test(value))return false
  try{
    const url=new URL(value),host=url.hostname,labels=host.split('.')
    return url.href===value&&url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&
      !url.hash&&!url.search&&!url.pathname.includes('//')&&!url.pathname.includes('whsec_')&&
      !isIP(host)&&host.length<=253&&labels.length>=2&&
      labels.every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))&&
      !/(?:^|\.)(?:localhost|local|internal|arpa|onion|lan|home|corp|alt)$/.test(host)
  }catch{return false}
}

const denied=new BlockList(),global6=new BlockList()
for(const cidr of [
  '0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','168.63.129.16/32','169.254.0.0/16',
  '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16',
  '198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/4','240.0.0.0/4',
  '2001::/23','2001:db8::/32','2002::/16','3fff::/20'
]){
  const [ip,prefix]=cidr.split('/')
  denied.addSubnet(ip,Number(prefix),isIP(ip)===6?'ipv6':'ipv4')
}
global6.addSubnet('2000::',3,'ipv6')
export function publicAddress(ip:string):boolean{
  if(typeof ip!=='string'||ip.includes('%'))return false
  const family=isIP(ip)
  if(family===4)return !denied.check(ip,'ipv4')
  // Reject all mapped, translated, scoped and non-global IPv6 (including mapped public v4).
  return family===6&&global6.check(ip,'ipv6')&&!denied.check(ip,'ipv6')
}

type Transport={
  resolve:(hostname:string)=>Promise<string[]>
  request:(options:RequestOptions,receive:(res:IncomingMessage)=>void)=>ClientRequest
}
const direct:Transport={
  async resolve(host){return (await lookup(host+'.',{all:true,verbatim:true})).map(a=>a.address)},
  request
}

function postOnce(io:Transport,host:string,path:string,address:string,headers:Headers,body:string,
  signal:AbortSignal,allowed:()=>boolean):Promise<Reply>{
  return new Promise((resolve,reject)=>{
    let sent=false
    const fail=():void=>{reject(Error('callback_failed'));req.destroy()}
    // A numeric destination prevents another lookup. Host, SNI and certificate validation
    // always use the approved hostname. No global agent, connection reuse or redirect client.
    const req=io.request({
      protocol:'https:',method:'POST',agent:false,hostname:address,port:443,path,signal,
      servername:host,checkServerIdentity:(_name,cert)=>checkServerIdentity(host,cert),
      rejectUnauthorized:true,minVersion:'TLSv1.2',maxHeaderSize:8192,
      headers:{...headers,Host:host,'Content-Length':Buffer.byteLength(body)}
    },res=>{
      res.on('error',fail)
      res.on('aborted',fail)
      if(!sent)return fail()
      const status=res.statusCode??0
      if(status<200||status>=300){
        // Never follow Location or parse, log or forward an error page. Preserve 410/413.
        resolve({status,body:''})
        res.destroy()
        return
      }
      const chunks:Buffer[]=[]
      let size=0
      res.on('data',(chunk:Buffer)=>{
        size+=chunk.length
        if(size>responseLimit){fail();return}
        chunks.push(chunk)
      })
      res.on('end',()=>{
        if(!res.complete||size>responseLimit)return fail()
        resolve({status,body:Buffer.concat(chunks).toString('utf8')})
      })
    })
    req.on('error',fail)
    req.once('upgrade',(_response,socket)=>{socket.destroy();fail()})
    req.once('socket',socket=>{
      const tls=socket as TLSSocket
      tls.once('secureConnect',()=>{
        try{
          if(!tls.authorized||tls.remoteAddress!==address||signal.aborted||!allowed())return fail()
          sent=true
          req.end(body,'utf8')
        }catch{fail()}
      })
    })
  })
}

export function createPost(approved:()=>string|undefined,io:Transport=direct):Post{
  return async (url,headers,body,external,current=()=>true)=>{
    const deadline=new AbortController()
    const timer=setTimeout(()=>deadline.abort(),5000)
    const signal=external?AbortSignal.any([external,deadline.signal]):deadline.signal
    const allowed=()=>!signal.aborted&&approved()===url&&current()
    try{
      requireValid(validCallback(url)&&allowed())
      const {hostname,pathname}=new URL(url)
      // Snapshot, validate and whitelist the five signed headers before any await.
      const h={...headers}
      requireValid(Object.keys(h).length===5&&Object.values(h).every(v=>typeof v==='string')&&
        h['Content-Type']==='application/json'&&
        validId(h['X-MCP-Subscription-Id'])&&validId(h['webhook-id'])&&
        /^\d{1,13}$/.test(h['webhook-timestamp'])&&
        /^v1,[A-Za-z0-9+/]{43}=(?: v1,[A-Za-z0-9+/]{43}=)?$/.test(h['webhook-signature']))
      validateBody(h['webhook-id'],body)
      const aborted=new Promise<never>((_,reject)=>{
        signal.onabort=()=>reject(Error('callback_failed'))
      })
      const addresses=await Promise.race([io.resolve(hostname),aborted])
      requireValid(addresses.length&&addresses.length<=64&&addresses.every(publicAddress)&&allowed())
      return await Promise.race([postOnce(io,hostname,pathname,addresses[0],h,body,signal,allowed),aborted])
    }catch{
      throw Error(deadline.signal.aborted?'timeout':'callback_failed')
    }finally{signal.onabort=null;clearTimeout(timer)}
  }
}
