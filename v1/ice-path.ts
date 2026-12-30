// The helper can only send to loopback proxies. Discovery and the nominated
// peer share one exterior UDP socket. No datagram can select its destination.
import {createSocket,type RemoteInfo,type Socket} from 'node:dgram'
import {once} from 'node:events'
import {isIPv4} from 'node:net'
import os from 'node:os'
import {endpoint,type Endpoint} from './endpoint.ts'

const loop='127.0.0.1'
const size=2048
const match=(r:RemoteInfo,e:Endpoint)=>r.address===e.host&&r.port===e.port
const same=(a:Endpoint,b:Endpoint)=>a.host===b.host&&a.port===b.port
function requirePath(ok:unknown):asserts ok{if(!ok)throw Error('Invalid or expired UDP path')}

export function validBind(bind:string):boolean{
  try{return isIPv4(endpoint({host:bind,port:1024}).host)}catch{return false}
}

// endpoint() already excludes special use and metadata ranges. A public
// local interface may be announced, but must never become a dial target.
function advertisable(bind:string,host:string){
  if(!validBind(bind)||!isIPv4(host))return false
  if(bind===loop)return host===loop
  return host!==loop&&!/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
}

export function validAdvertisement(bind:string,value:Endpoint):boolean{
  try{return advertisable(bind,endpoint(value).host)}catch{return false}
}

export function validTarget(bind:string,target:Endpoint):boolean{
  try{
    const {host}=endpoint(target)
    if(!advertisable(bind,host))return false
    if(bind===loop)return true
    if(host===bind)return false
    const interfaces=Object.values(os.networkInterfaces())
    return interfaces.some(rows=>rows?.length)&&!interfaces.some(rows=>rows?.some(r=>r.address===host))
  }catch{return false}
}

// Do not parse candidates, authenticate ICE or derive a destination here.
// libnice owns those tasks. Permit only bounded Binding discovery messages.
// Bytes 4..19 cover either a legacy transaction ID or cookie + modern ID.
function binding(data:Buffer,response:boolean){
  if(data.length<20||data.length>size||data.length%4||
    data.readUInt16BE(0)!==(response?0x0101:0x0001)||data.readUInt16BE(2)!==data.length-20)return
  let mapped=false
  for(let offset=20;offset<data.length;){
    const type=data.readUInt16BE(offset),length=data.readUInt16BE(offset+2)
    offset+=4
    if(offset+length>data.length)return
    if(type===0x8022&&length<=128){/* SOFTWARE */}
    else if(type===0x8028&&length===4&&offset+length===data.length){/* FINGERPRINT */}
    else if(response&&[0x0001,0x0020,0x8020,0x0004,0x0005,0x802b,0x802c].includes(type)&&
      length===8&&data[offset]===0&&data[offset+1]===1){
      if(type===0x0001||type===0x0020||type===0x8020)mapped=true
    }else return // No redirects, response-address, change-request or TURN.
    offset+=(length+3)&~3
  }
  if(response&&!mapped)return
  return data.subarray(4,20).toString('hex')
}

function budget(limit:number,period:number){
  let start=Date.now(),used=0
  return ()=>{
    const now=Date.now()
    if(now<start||now-start>=period){start=now;used=0}
    if(used>=limit)return false
    used++
    return true
  }
}

export async function openPath(bind:string,stun:Endpoint|null,signal:AbortSignal,oob=false){
  signal.throwIfAborted()
  requirePath(typeof oob==='boolean')
  requirePath(validBind(bind))
  const discovery=stun===null?null:endpoint(stun)
  requirePath(!discovery||validTarget(bind,discovery))
  const sockets=new Set<Socket>()
  const guard=new AbortController()
  const queries=new Map<string,number>()
  let timer:NodeJS.Timeout|undefined
  function close(){
    if(guard.signal.aborted)return
    guard.abort()
    signal.removeEventListener('abort',close)
    clearInterval(timer)
    queries.clear()
    for(const s of sockets){try{s.close()}catch{/* bind already failed */}}
    sockets.clear()
  }
  signal.addEventListener('abort',close,{once:true})
  async function bindSocket(host:string){
    guard.signal.throwIfAborted()
    const s=createSocket('udp4')
    sockets.add(s)
    s.bind({address:host,port:0,exclusive:true})
    await once(s,'listening',{signal:guard.signal})
    s.on('error',close)
    s.setRecvBufferSize(128*1024)
    s.setSendBufferSize(128*1024)
    return s
  }
  try{
    const outer=await bindSocket(bind),inner=await bindSocket(loop)
    const gather=discovery?await bindSocket(loop):null
    guard.signal.throwIfAborted()
    const local=endpoint({host:bind,port:outer.address().port})
    const port=inner.address().port,stunPort=gather?.address().port
    const own=(e:Endpoint)=>same(e,local)||e.host===loop&&(e.port===port||e.port===stunPort)
    requirePath(!discovery||!own(discovery))
    let worker:Endpoint|undefined,peer:Endpoint|undefined
    // Manual exchange needs longer to select. This keeps our own port
    // bound, without assuming the NAT will keep its mapping for as long.
    const opened=performance.now(),wait=oob?120000:30000
    let lastOut=Date.now(),lastIn=lastOut
    const gatherBudget=budget(12,10000),outbound=budget(512,1000),inbound=budget(512,1000)
    function active(){
      if(guard.signal.aborted)return false
      const now=Date.now(),limit=peer?90000:wait
      if(!peer&&oob&&performance.now()-opened>=wait){close();return false}
      if(now<lastOut||now<lastIn||now-lastOut>=limit||now-lastIn>=limit){close();return false}
      return true
    }
    // Bound both libuv's pending sends and JS memory during a burst. Drop
    // excess datagrams. Reliability and congestion control live in libnice.
    let pending=0
    function send(s:Socket,data:Buffer,to:Endpoint){
      if(pending>=64||guard.signal.aborted)return
      pending++
      try{s.send(data,to.port,to.host,err=>{pending--;if(err)close()})}
      catch{pending--;close()}
    }
    function workerAddress(n:number){
      const e=endpoint({host:loop,port:n})
      requirePath(!own(e)&&(!discovery||!same(e,discovery)))
      return e
    }
    if(gather&&discovery)gather.on('message',(data,r)=>{
      if(peer||r.address!==loop||worker&&r.port!==worker.port||!active())return
      const id=binding(data,false)
      if(!id||!gatherBudget())return
      if(!worker){
        try{worker=workerAddress(r.port)}catch{return}
      }
      for(const [key,expires] of queries)if(Date.now()>=expires)queries.delete(key)
      if(!queries.has(id)&&queries.size>=8)return
      queries.set(id,Date.now()+10000)
      send(outer,data,discovery)
    })
    outer.on('message',(data,r)=>{
      if(!worker||!data.length||data.length>size||!active())return
      if(!peer){
        if(!gather||!discovery||!match(r,discovery))return
        const id=binding(data,true)
        if(!id||(queries.get(id)??0)<=Date.now())return
        queries.delete(id)
        send(gather,data,worker)
      }else if(match(r,peer)&&inbound()){
        lastIn=Date.now()
        send(inner,data,worker)
      }
    })
    inner.on('message',(data,r)=>{
      if(!peer||!worker||!match(r,worker)||!data.length||data.length>size||!active()||!outbound())return
      lastOut=Date.now()
      send(outer,data,peer)
    })
    function select(workerPort:number,target:Endpoint){
      requirePath(active()&&!peer)
      const source=workerAddress(workerPort),dest=endpoint(target)
      requirePath(!worker||same(source,worker))
      requirePath(validTarget(bind,dest)&&!own(dest)&&!same(source,dest)&&(!discovery||!same(dest,discovery)))
      worker=source
      peer=dest
      lastIn=lastOut=Date.now()
      queries.clear()
      // Keep the discovery port reserved and inert until close. A late
      // worker retry must not land in a newly bound local service.
    }
    timer=setInterval(()=>{
      const target=peer??discovery
      if(active()&&target&&!validTarget(bind,target))close()
    },1000)
    timer.unref()
    return {port,...(stunPort===undefined?{}:{stunPort}),local:{...local},select,close}
  }catch(error){close();throw error}
}
