import {createServer,connect} from 'node:tls'
import type {TLSSocket} from 'node:tls'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {constants} from 'node:crypto'
import {StringDecoder} from 'node:string_decoder'
import {once} from 'node:events'
import {check,roster} from './profile.ts'
import {Events,wire} from './events.ts'
import type {Member} from './types.ts'

type Link={s:TLSSocket,id:string,revision:number,last:number,sent:number,busy:string,until:number}
const heartbeat=1000
const lease=4500
const max=65536
const now=()=>Date.now()
function write(s:TLSSocket,obj:unknown){
  const data=JSON.stringify(obj)+'\n'
  if(s.writableLength>max*2||Buffer.byteLength(data)>max){s.destroy();return}
  s.write(data)
}

// Control and application frames travel on pinned TLS 1.3 connections.
// Only the room authority can refresh the membership lease, never a forwarder.
export async function mesh(e:Events){
  const p=e.p,me=p.me,admin=p.admin
  let list=p.list
  const authority=list.members[0]
  check(authority)
  const links=new Map<string,Link>()
  const dialing=new Set<string>(),sockets=new Set<TLSSocket>()
  let lastRoster=0,stopped=false,lastTraffic=0
  const options={
    cert:readFileSync(join(p.dir,'identity.pem')),key:readFileSync(join(p.dir,'identity.private')),
    minVersion:'TLSv1.3' as const,secureOptions:constants.SSL_OP_NO_TICKET,
    // Trust comes from a pinned certificate hash, never a system CA or the CN.
    rejectUnauthorized:false
  }
  function fresh(){return admin||(links.has(authority.id)&&now()-lastRoster<lease&&now()>=lastRoster)}
  function known(id:string){return list.members.some(m=>m.id===id)}
  function valid(l:Link){
    return fresh()&&known(l.id)&&l.revision===list.revision&&links.get(l.id)===l&&!l.s.destroyed&&now()-l.last<lease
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
    const grants=p.grants().filter(g=>g.peer===l.id).map(({digest,send,receive})=>({digest,send,receive}))
    write(l.s,{op:'sync',revision:list.revision,roster:admin?list:undefined,grants})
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
      if(l.id===authority.id){
        const r=roster(f.roster,authority.id)
        check(r.revision>=list.revision&&r.revision===f.revision&&r.members.some(m=>m.id===me.id))
        if(r.revision>list.revision){
          p.acceptRoster(r)
          refresh()
        }
        lastRoster=now()
      }else check(!f.roster&&known(l.id))
      l.last=now()
      if(f.revision!==l.revision){
        l.revision=f.revision
        l.until=0
        l.busy=''
        if(!admin&&l.id===authority.id)sync(l)
      }
      for(const g of f.grants)check(typeof g.send==='boolean'&&typeof g.receive==='boolean'&&/^[a-f0-9]{64}$/.test(g.digest))
      e.rights.set(l.id,f.grants)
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
      reply('ack',e.incoming(l.id,f.body))
    }else if(f.op==='read'||f.op==='received'){
      e.ack(l.id,f.id,f.op)
      reply('seen',f.op)
    }else if(f.id===l.busy){
      if(f.op==='ack'){
        check(f.status!=='revoked')
        e.ack(l.id,f.id,f.status)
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
  function attach(s:TLSSocket,target?:Member){
    s.on('error',()=>s.destroy())
    if(stopped){s.destroy();return}
    sockets.add(s)
    s.setNoDelay(true)
    s.setTimeout(6500,()=>s.destroy())
    let link:Link|undefined
    s.on('close',()=>{
      sockets.delete(s)
      if(link&&links.get(link.id)===link){
        links.delete(link.id)
        e.rights.delete(link.id)
        if(link.id===authority.id)lastRoster=0
      }
    })
    const cert=s.getPeerCertificate()
    const id=cert?.fingerprint256?.replaceAll(':','').toLowerCase()
    if(!id||me.id===id||Date.parse(cert.valid_to)<now()||Date.parse(cert.valid_from)>now()||
      (target&&target.id!==id)||(!target&&!known(id)&&(!admin||!p.get('ticket:'+id,null)))){
      s.destroy();return
    }
    const hello=()=>write(s,{op:'hello',protocol:1,room:authority.id,code:target?.id===authority.id?p.ticket?.code:undefined})
    if(target)hello()
    function handle(f:any){
      check(f&&typeof f.op==='string')
      if(link){receive(link,f);return}
      check(f.op==='hello'&&f.protocol===1&&f.room===authority.id)
      if(admin){p.admit(id,f.code);refresh()}
      else check(id===authority.id||(known(id)&&fresh()))
      const pos=(key:string)=>list.members.findIndex(m=>m.id===key)
      check(!links.has(id)&&(target?id===authority.id||pos(id)<pos(me.id):pos(id)>pos(me.id)))
      if(!target)hello()
      link={s,id,revision:0,last:now(),sent:0,busy:'',until:0}
      links.set(id,link)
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
  const server=createServer({...options,requestCert:true,handshakeTimeout:4000},s=>attach(s))
  server.maxConnections=96
  server.listen(me.port,me.host)
  await once(server,'listening')
  function dial(m:Member){
    if(dialing.has(m.id)||links.has(m.id))return
    dialing.add(m.id)
    const s=connect({...options,host:m.host,port:m.port},()=>attach(s,m))
    s.setTimeout(5000,()=>s.destroy())
    s.on('error',()=>s.destroy())
    s.once('close',()=>dialing.delete(m.id))
  }
  e.prune()
  let nextDial=0
  const timer=setInterval(()=>{
    if(admin)refresh()
    if(now()>=nextDial){
      nextDial=now()+1200
      if(!admin)dial(authority)
      if(fresh())for(const m of list.members){if(m.id===me.id)break;dial(m)}
    }
    for(const l of links.values()){
      if(now()-l.last>lease){l.s.destroy();continue}
      if(now()-l.sent>=heartbeat)sync(l)
      pump(l)
    }
  },100)
  return {
    idle:()=>now()-lastTraffic>3000&&!Array.from(links.values()).some(l=>l.busy),
    close:()=>{stopped=true;clearInterval(timer);server.close();for(const s of sockets)s.destroy()}
  }
}
