import {Lease,leaseMs as lease} from './lease.ts'
import {openWan} from './wan.ts'
import {storage} from './platform.ts'
import {createServer,connect} from 'node:tls'
import type {TLSSocket} from 'node:tls'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {constants,createPrivateKey,X509Certificate} from 'node:crypto'
import {StringDecoder} from 'node:string_decoder'
import {once} from 'node:events'
import {check,roster,route,type Profile} from './profile.ts'
import {Events,wire} from './events.ts'
import type {Member} from './types.ts'
import {openNoise,type Channel,type Transport,type Attach,type Engine} from './noise.ts'

type Link={s:Channel,id:string,revision:number,last:number,sent:number,busy:string,until:number,lease?:Lease,echo?:string}
const heartbeat=1000
const max=65536
const now=()=>Date.now()
const stalled=new WeakSet<Channel>()
function write(s:Channel,obj:unknown){
  const data=JSON.stringify(obj)+'\n'
  if((s.writableLength??0)>max*2||Buffer.byteLength(data)>max){s.destroy();return}
  // streamx can apply backpressure on one valid large frame. Give it time
  // to drain, but never enqueue more frames on an already stalled stream.
  if(stalled.has(s)){s.destroy();return}
  if(s.write(Buffer.from(data))===false&&s.writableLength===undefined){
    stalled.add(s)
    s.once('drain',()=>stalled.delete(s))
  }
}

function credentials(p:Profile){
  storage(p.dir,[join(p.dir,'identity.pem'),join(p.dir,'identity.private')])
  const options={
    cert:readFileSync(join(p.dir,'identity.pem')),key:readFileSync(join(p.dir,'identity.private')),
    minVersion:'TLSv1.3' as const,secureOptions:constants.SSL_OP_NO_TICKET,
    // Trust comes from a pinned certificate hash, never a system CA or the CN.
    rejectUnauthorized:false
  }
  // Inspect the same bytes passed to TLS, before opening any listener.
  const local=new X509Certificate(options.cert)
  check(local.fingerprint256.replaceAll(':','').toLowerCase()===p.me.id)
  check(local.checkPrivateKey(createPrivateKey(options.key)))
  check(Date.parse(local.validFrom)<=now()&&Date.parse(local.validTo)>=now())
  return options
}
async function tls(p:Profile,attach:Attach):Promise<Transport>{
  const options=credentials(p)
  function ready(s:TLSSocket,target?:Member){
    const cert=s.getPeerCertificate()
    const id=cert?.fingerprint256?.replaceAll(':','').toLowerCase()
    if(!id||!(Date.parse(cert.valid_from)<=now()&&Date.parse(cert.valid_to)>=now())){
      s.destroy();return
    }
    s.setNoDelay(true)
    s.setTimeout(6500,()=>s.destroy())
    attach(s,id,target)
  }
  const server=createServer({...options,requestCert:true,handshakeTimeout:4000},s=>ready(s))
  server.maxConnections=96
  server.listen(p.me.port,p.me.host)
  await once(server,'listening')
  return {
    dial(m){
      check(route(m)===route(p.me))
      const s=connect({...options,host:m.host,port:m.port},()=>ready(s,m))
      return s
    },
    async close(){server.close()}
  }
}

// Pinned TLS and Noise feed the same authorization and delivery state machine.
// Only the room authority can refresh the membership lease, never a forwarder.
export async function mesh(e:Events,injected?:Engine){
  const p=e.p,me=p.me,admin=p.admin
  let list=p.list
  const authority=list.members[0]
  check(authority&&route(authority)===route(me))
  roster(list,authority.id)
  const remote=route(me)==='noise',routed=route(me)==='routed'
  let wan:Awaited<ReturnType<typeof openWan>>|undefined
  const links=new Map<string,Link>()
  const dialing=new Set<string>(),sockets=new Set<Channel>()
  let lastRoster=0,stopped=false,lastTraffic=0
  let changed=false,lastBroadcast=0
  function fresh(){
    if(stopped||wan&&!wan.current())return false
    if(admin)return true
    const owner=links.get(authority.id)
    return !!owner&&!owner.s.destroyed&&(routed?!!owner.lease?.valid():now()-lastRoster<lease&&now()>=lastRoster)
  }
  function known(id:string){return list.members.some(m=>m.id===id)}
  function valid(l:Link){
    return fresh()&&(!wan||wan.activeLink(l.id,l.s))&&known(l.id)&&l.revision===list.revision&&links.get(l.id)===l&&!l.s.destroyed&&now()-l.last<lease
  }
  e.online=id=>id===me.id?fresh():!!links.get(id)&&valid(links.get(id)!)
  function refresh(){
    const r=p.list
    if(r.revision===list.revision)return
    list=r
    for(const l of links.values()){
      l.busy=''
      if(!known(l.id)){e.rights.delete(l.id);l.s.destroy()}
      else sync(l)
    }
    e.prune()
  }
  function sync(l:Link){
    if(stopped||wan&&!wan.activeLink(l.id,l.s)){l.s.destroy();return}
    const grants=p.grants().filter(g=>g.peer===l.id).map(({digest,send,receive})=>({digest,send,receive}))
    // Location data waits for a fresh lease and matching membership on this
    // link. Never broadcast a new pose while a connection is only negotiating.
    const share=valid(l)
    const ice=share?wan?.offer(l.id,l.s):undefined
    write(l.s,{op:'sync',ice,challenge:l.lease?.challenge(),echo:l.echo,revision:list.revision,roster:admin?list:undefined,grants,
      layout:admin&&share?p.layout:undefined,confirmations:admin&&share?p.confirmations():undefined,
      selfPosition:share?p.positions[me.id]:undefined})
    l.echo=undefined
    l.sent=now()
  }
  function pump(l:Link){
    if(!valid(l)||l.until>now())return
    if(l.busy){l.s.destroy();return}
    const q=e.next(l.id)
    if(!q)return
    const {m,op}=q
    if(m.kind==='plugin'&&op==='send'&&(!e.allowed(l.id,m.data?.digest,true)||!e.rights.get(l.id)?.some(g=>g.digest===m.data?.digest&&g.receive))){
      e.ack(l.id,m.id,'revoked')
      return
    }
    l.busy=m.id
    l.until=now()+6000
    write(l.s,{op,rev:list.revision,id:m.id,body:op==='send'?wire(m):undefined})
  }
  function receive(l:Link,f:any){
    check(links.get(l.id)===l)
    if(admin)refresh()
    if(f.op==='sync'){
      check(Number.isSafeInteger(f.revision)&&Array.isArray(f.grants)&&f.grants.length<=32)
      if(routed&&admin){
        check(typeof f.challenge==='string'&&/^[a-f0-9]{48}$/.test(f.challenge))
        l.echo=f.challenge
      }
      if(l.id===authority.id){
        // The initial sync may have crossed our first challenge. Ignore it
        // and any delayed or replayed response before reading its roster.
        if(routed&&!l.lease?.accept(f.echo))return
        const r=roster(f.roster,authority.id)
        check(r.revision>=list.revision&&r.revision===f.revision&&r.members.some(m=>m.id===me.id))
        if(r.revision>list.revision){
          p.acceptRoster(r)
          refresh()
        }
        if(f.layout!==undefined)p.acceptLayout(l.id,f.layout,f.confirmations)
        lastRoster=now()
      }else check(!f.roster&&f.layout===undefined&&f.confirmations===undefined&&known(l.id))
      if(!admin&&fresh()&&f.revision===list.revision&&f.selfPosition)p.acceptPosition(l.id,f.selfPosition)
      l.last=now()
      if(f.revision!==l.revision){
        l.revision=f.revision
        l.until=0
        l.busy=''
        // Send the current geometry or our confirmed position as soon as
        // both sides have the same roster, without waiting for a heartbeat.
        if(l.revision===list.revision)sync(l)
      }
      for(const g of f.grants)check(typeof g.send==='boolean'&&typeof g.receive==='boolean'&&/^[a-f0-9]{64}$/.test(g.digest))
      e.rights.set(l.id,f.grants)
      if(f.ice!==undefined&&valid(l))wan?.receive(l.id,l.s,f.ice)
      return
    }
    if(f.rev!==list.revision||!valid(l))return
    lastTraffic=now()
    check(typeof f.id==='string'&&f.id.length===36)
    const reply=(op:string,status?:string)=>write(l.s,{op,id:f.id,status,rev:list.revision})
    if(f.op==='send'){
      check(f.body.id===f.id)
      // A group response may arrive on a different path before its parent.
      if(f.body.parent&&typeof f.body.parent==='string'&&!e.get(f.body.parent))return reply('defer')
      const status=e.incoming(l.id,f.body)
      reply('ack',status)
      if(admin&&f.body.kind==='move'&&status==='stored')changed=true
    }else if(f.op==='read'||f.op==='received'){
      e.ack(l.id,f.id,f.op)
      reply('seen',f.op)
    }else if(f.id===l.busy){
      if(f.op==='ack'){
        check(f.status!=='revoked')
        const ownMove=l.id===authority.id&&p.get<{moveId:string}|null>('pendingMove',null)?.moveId===f.id
        e.ack(l.id,f.id,f.status)
        if(ownMove)changed=true
      }else if(f.op==='seen'){
        check(['received','read'].includes(f.status))
        e.clear(l.id,f.id,f.status)
      }else {
        check(f.op==='defer')
        e.defer(l.id,f.id)
      }
      l.busy=''
      l.until=0
    }
  }
  const budgets=new Map<string,{start:number,n:number}>()
  function allowed(id:string){
    if(stopped||me.id===id||!/^[a-f0-9]{64}$/.test(id))return false
    if(routed&&id===authority.id&&!p.authorityContact())return false
    if(routed&&p.get('retired:'+id,false))return false
    if(known(id))return true
    return admin&&(p.get<{expires:number}|null>('ticket:'+id,null)?.expires??0)>now()
  }
  function attach(s:Channel,id:string,target?:Member){
    s.once('error',()=>s.destroy())
    if(stopped||sockets.size>=96||!allowed(id)||(target&&target.id!==id)){s.destroy();return}
    sockets.add(s)
    let link:Link|undefined
    const timeout=setTimeout(()=>s.destroy(),6500)
    s.once('close',()=>{
      clearTimeout(timeout)
      sockets.delete(s)
      if(link&&links.get(link.id)===link){
        links.delete(link.id)
        e.rights.delete(link.id)
        if(link.id===authority.id)lastRoster=0
      }
    })
    const hello=()=>{
      // A lost first roster may leave a stale ticket after durable admission.
      // Only the pinned identity can reconnect. Never send an expired code.
      const ticket=target?.id===authority.id?p.ticket:null
      if(routed){
        check(wan?.current()&&allowed(id))
        if(ticket&&ticket.expires>now())p.markPresentation(ticket)
      }
      write(s,{op:'hello',protocol:1,room:authority.id,code:ticket&&ticket.expires>now()?ticket.code:undefined})
    }
    if(target){try{hello()}catch{s.destroy();return}}
    function handle(f:any){
      check(!stopped&&(!wan||wan.activeLink(id,s)&&allowed(id))&&(!remote||p.discoverable)&&f&&typeof f.op==='string')
      if(link){receive(link,f);return}
      check(f.op==='hello'&&f.protocol===1&&f.room===authority.id)
      if(admin){p.admit(id,f.code);refresh()}
      else check(id===authority.id||(known(id)&&fresh()))
      const pos=(key:string)=>list.members.findIndex(m=>m.id===key)
      check(!links.has(id)&&(target?id===authority.id||pos(id)<pos(me.id):pos(id)>pos(me.id)))
      link={s,id,revision:0,last:now(),sent:0,busy:'',until:0}
      if(routed&&id===authority.id)link.lease=new Lease()
      clearTimeout(timeout)
      // The stream may respond synchronously to hello. Install the link first.
      links.set(id,link)
      if(!target)hello()
      sync(link)
    }
    const decoder=new StringDecoder('utf8')
    let buf=''
    s.on('data',chunk=>{
      try{
        buf+=decoder.write(chunk)
        let n
        while((n=buf.indexOf('\n'))>=0){
          let budget=budgets.get(id)
          if(!budget||now()-budget.start>10000){budget={start:now(),n:0};budgets.set(id,budget)}
          check(++budget.n<=400&&n<=max)
          const line=buf.slice(0,n)
          check(Buffer.byteLength(line)<=max)
          buf=buf.slice(n+1)
          handle(JSON.parse(line))
        }
        check(buf.length<=max)
      }catch{s.destroy()}
    })
  }
  // Transport direction and application direction are independent. A guest
  // sends the invitation proof even if only the authority can dial out.
  if(routed)wan=await openWan(p,credentials(p),{
    permitted:id=>allowed(id)&&(admin||id===authority.id||fresh()),
    attach(s,id,prior){
      if(prior){
        const old=links.get(id)
        check(old&&old.s===prior)
        links.delete(id)
        sockets.delete(prior)
        e.rights.delete(id)
        // Drain neither application traffic nor grants from the old link.
        // Give the remote a short grace period to receive the TLS barrier
        // before closing the old carrier, which backs its pending upgrade.
        prior.pause()
        setTimeout(()=>prior.destroy(),2500).unref()
      }
      const index=list.members.findIndex(m=>m.id===id)
      const initiator=id===authority.id||(!admin&&index>=0&&index<list.members.findIndex(m=>m.id===me.id))
      attach(s,id,initiator?list.members[index]:undefined)
    }
  })
  const transport=routed?undefined:remote?await openNoise(p,allowed,attach,injected):await tls(p,attach)
  const backoff=new Map<string,{delay:number,until:number}>()
  function dial(m:Member){
    if(dialing.has(m.id)||links.has(m.id)||(backoff.get(m.id)?.until??0)>now())return
    const delay=Math.min(30000,(backoff.get(m.id)?.delay??600)*2)
    if(remote)backoff.set(m.id,{delay,until:now()+delay})
    let s:Channel
    try{s=transport!.dial(m)}catch{return}
    dialing.add(m.id)
    sockets.add(s)
    const timeout=setTimeout(()=>{if(links.get(m.id)?.s!==s)s.destroy()},remote?18000:5000)
    s.once('error',()=>s.destroy())
    s.once('close',()=>{
      if(links.get(m.id)?.s===s)backoff.delete(m.id)
      clearTimeout(timeout)
      dialing.delete(m.id)
      sockets.delete(s)
    })
  }
  e.prune()
  let nextDial=0
  const timer=setInterval(()=>{
    if(remote&&(!p.discoverable||(p.ticket?.expires??Infinity)<=now())){void close();return}
    if(wan&&!wan.current()){void close();return}
    if(admin)refresh()
    if(wan){
      try{wan.tick()}catch{void close();return}
      if(!wan.current()){void close();return}
    }else if(now()>=nextDial){
      nextDial=now()+1200
      if(!admin)dial(authority)
      if(fresh())for(const m of list.members){if(m.id===me.id)break;dial(m)}
    }
    // Coalesce position changes under bursts. Ordinary chat and receipts
    // still flow independently of cosmetic layout synchronization.
    const broadcast=changed&&now()-lastBroadcast>=300
    if(broadcast){lastBroadcast=now();changed=false}
    for(const l of links.values()){
      if(now()-l.last>lease){l.s.destroy();continue}
      if(broadcast||now()-l.sent>=heartbeat)sync(l)
      pump(l)
    }
  },100)
  let closing:Promise<void>|undefined
  function close(){
    if(closing)return closing
    stopped=true
    clearInterval(timer)
    for(const s of sockets)s.destroy()
    wan?.close()
    closing=transport?transport.close().catch(()=>{process.exitCode=1}):Promise.resolve()
    return closing
  }
  return {
    idle:()=>!stopped&&now()-lastTraffic>3000&&!Array.from(links.values()).some(l=>l.busy),
    close
  }
}
