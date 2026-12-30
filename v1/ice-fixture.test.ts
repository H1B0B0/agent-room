// Test-only, no external interface or route. Each mapping behaves like a
// restricted endpoint which requires the other side to have sent first.
import {createSocket,type Socket,type RemoteInfo} from 'node:dgram'
import {once} from 'node:events'
import {endpoint,type Endpoint} from './endpoint.ts'

const loop='127.0.0.1'
type Side=0|1
type Options={probes?:number,autoAttach?:boolean,delayMs?:number,dropFirst?:number,dropAll?:boolean}
function requireLab(ok:unknown):asserts ok{if(!ok)throw Error('Invalid isolated UDP fixture')}
function local(value:Endpoint){
  const e=endpoint(value)
  requireLab(e.host===loop)
  return e
}
function request(data:Buffer){
  if(data.length<20||data.length>2048||data.length%4||
    data.readUInt16BE(0)!==1||data.readUInt16BE(2)!==data.length-20)return false
  for(let i=20;i<data.length;){
    const type=data.readUInt16BE(i),n=data.readUInt16BE(i+2)
    if(i+4+n>data.length||!(type===0x8022&&n<=128||type===0x8028&&n===4&&i+8===data.length))return false
    i+=4+((n+3)&~3)
  }
  return true
}

// Canned IPv4 success for the test address only. No STUN implementation
// from this file is imported by the broker or the production helper.
export function bindingSuccess(query:Buffer,mapped:Endpoint){
  requireLab(request(query))
  const {port}=local(mapped)
  const modern=query.readUInt32BE(4)===0x2112a442
  const result=Buffer.alloc(32)
  result.writeUInt16BE(0x0101,0)
  result.writeUInt16BE(12,2)
  query.copy(result,4,4,20)
  result.writeUInt16BE(modern?0x0020:0x0001,20)
  result.writeUInt16BE(8,22)
  result[25]=1
  result.writeUInt16BE(modern?port^0x2112:port,26)
  result.writeUInt32BE(modern?0x7f000001^0x2112a442:0x7f000001,28)
  return result
}

export async function iceFixture(options:Options={}){
  const {autoAttach=false,delayMs=0,dropFirst=0,probes=0}=options
  requireLab(Number.isSafeInteger(probes)&&probes>=0&&probes<=128)
  const probeSources=new Map<number,string>()
  requireLab(Number.isInteger(delayMs)&&delayMs>=0&&delayMs<=30000&&Number.isSafeInteger(dropFirst)&&dropFirst>=0)
  const timers=new Set<NodeJS.Timeout>(),sockets=new Set<Socket>()
  const stats={requests:0,probes:0,filtered:0,dropped:0,forwarded:0}
  const paths:[Endpoint?,Endpoint?]=[],seen=[false,false]
  const outside:Socket[]=[]
  const lifetime=new AbortController()
  let stopped=false,dropping=!!options.dropAll,loss=dropFirst,revision=0,pending=0
  function close(){
    if(stopped)return
    stopped=true
    lifetime.abort()
    for(const timer of timers)clearTimeout(timer)
    timers.clear()
    for(const socket of sockets){try{socket.close()}catch{/* bind failed */}}
    sockets.clear()
  }
  async function open(){
    requireLab(!stopped)
    const socket=createSocket('udp4')
    sockets.add(socket)
    socket.bind({address:loop,port:0,exclusive:true})
    await once(socket,'listening',{signal:lifetime.signal})
    socket.on('error',close)
    requireLab(!stopped)
    return socket
  }
  const addr=(s:Socket)=>local({host:loop,port:s.address().port})
  const source=(r:RemoteInfo)=>r.address===loop?paths.findIndex(e=>e?.port===r.port):-1
  function attach(side:Side,address:Endpoint){
    const e=local(address)
    requireLab(!stopped&&(side===0||side===1)&&!paths[side]&&paths.every(p=>p?.port!==e.port))
    requireLab([...sockets].every(s=>s.address().port!==e.port))
    paths[side]=e
  }
  function send(socket:Socket,data:Buffer,to:Endpoint){
    if(stopped||pending>=128)return
    pending++
    try{socket.send(data,to.port,loop,err=>{pending--;if(err)close()})}
    catch{pending--;close()}
  }
  function forward(side:Side,socket:Socket){
    socket.on('message',(data,r)=>{
      if(stopped)return
      const from=side===0?1:0,target=paths[side]
      if(outside[side]!==socket||source(r)!==from||!target||!data.length||data.length>2048){stats.filtered++;return}
      seen[from]=true
      if(!seen[side]){stats.filtered++;return}
      if(dropping||loss>0||timers.size>=128){
        if(loss>0)loss--
        stats.dropped++
        return
      }
      const epoch=revision
      const relay=()=>{
        if(stopped||dropping||revision!==epoch){stats.dropped++;return}
        send(outside[from],data,target)
        stats.forwarded++
      }
      if(!delayMs)return relay()
      const timer=setTimeout(()=>{timers.delete(timer);relay()},delayMs)
      timers.add(timer)
    })
  }
  try{
    const server=await open()
    for(const side of [0,1] as const){
      const mapping=await open()
      outside.push(mapping)
      forward(side,mapping)
    }
    const mapped:[Endpoint,Endpoint]=[addr(outside[0]),addr(outside[1])]
    server.on('message',(data,r)=>{
      if(stopped||r.address!==loop||r.port<1024||!request(data)){stats.filtered++;return}
      let side=source(r)
      if(probes&&side===-1){
        // An initial probe reflects only its own loopback source. Retries
        // don't take a second slot. The OS may reuse a closed probe port
        // later for a real peer with a different transaction ID.
        const transaction=data.subarray(4,20).toString('hex')
        if(probeSources.size<probes||probeSources.get(r.port)===transaction){
          const address=local({host:loop,port:r.port})
          probeSources.set(r.port,transaction)
          stats.probes=probeSources.size
          stats.requests++
          send(server,bindingSuccess(data,address),address)
          return
        }
      }
      if(side===-1&&autoAttach&&(!paths[0]||!paths[1])){
        const fresh=paths[0]?1:0
        try{attach(fresh,{host:loop,port:r.port})}catch{stats.filtered++;return}
        side=fresh
      }
      if(side===-1){stats.filtered++;return}
      stats.requests++
      send(server,bindingSuccess(data,addr(outside[side])),paths[side]!)
    })
    async function rebind(side:Side){
      requireLab(!stopped&&(side===0||side===1))
      let next:Socket
      try{next=await open()}catch(error){close();throw error}
      const old=outside[side]
      outside[side]=next
      mapped[side]=addr(next)
      revision++
      seen.fill(false)
      forward(side,next)
      sockets.delete(old)
      old.close()
      return {...mapped[side]}
    }
    return {stun:addr(server),mapped,attach,rebind,stats,dropAll(enabled:boolean){dropping=enabled},close}
  }catch(error){close();throw error}
}
