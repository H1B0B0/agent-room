import {validFingerprint} from '../pairing.ts'
import {admissions,verification} from './access.ts'
import type {PeerRoom} from './peer.ts'

// A small interface for a Noise stream. Only this module depends on the DHT API.
export type Keys={publicKey:Buffer,secretKey:Buffer}
interface Stream {
  remotePublicKey:Uint8Array
  on(event:'data',fn:(chunk:Buffer)=>void):void
  once(event:'open'|'error'|'close',fn:()=>void):void
  end(data?:Buffer):void
  write(data:Buffer):void
  destroy():void
}
export interface Network {
  createServer(options:{firewall:(key:Buffer)=>boolean},listener:(socket:Stream)=>void):{listen:(keys:Keys)=>Promise<unknown>,close:()=>Promise<unknown>}
  connect(remote:Buffer,options:{keyPair:Keys}):Stream
  destroy():Promise<unknown>
}
export type Engine={new(options:{ephemeral:boolean}): Network,keyPair(seed:Buffer):Keys}
export async function engine():Promise<Engine>{
  const name='hyperdht'
  return (await import(name)).default
}

const remote=(s:Stream)=>Buffer.from(s.remotePublicKey).toString('hex')
const interval=2000
type Link={socket:Stream,deadline:number,connected:boolean,close:()=>void,tick?:()=>void}

// Both sides use one authenticated, full-duplex stream. Only discovery differs.
// The creator accepts a peer. The invitee dials its pinned public key.
export async function connect(net:Network,keys:Keys,host:string,guest:boolean,room:PeerRoom,log:(s:string)=>void){
  const access=admissions(room.store,host)
  const self=Buffer.from(keys.publicKey).toString('hex')
  const links=new Set<Link>()
  let active:Link|undefined,closed=false,dialing=false,backoff=1000
  let nextDial=0,announced=false,gate:ReturnType<Network['createServer']>|undefined
  let attempts=0,window=Date.now()

  function attach(s:Stream,outbound:boolean){
    let rest=Buffer.alloc(0),admitted=false,live=true,id='',lastPing=0
    let frames=0,minute=Date.now()
    const link:Link={socket:s,deadline:Date.now()+18000,connected:false,close:()=>s.destroy()}
    const send=(packet:object)=>{
      if(!live||!link.connected)throw Error('offline')
      s.write(Buffer.from(JSON.stringify(packet)+'\n'))
    }
    const drop=()=>{
      if(!live)return
      live=false
      links.delete(link)
      if(outbound){
        dialing=false
        nextDial=Date.now()+backoff
        backoff=Math.min(backoff*2,15000)
      }
      if(active===link){active=undefined;room.detach()}
    }
    link.close=()=>{drop();s.destroy()}
    s.once('error',drop)
    s.once('close',drop)
    links.add(link)
    const start=()=>{
      try{
        id=remote(s)
        if(closed||!validFingerprint(id)||id===self||outbound && id!==host){link.close();return}
        link.connected=true
        if(!outbound){
          const result=access.knock(id)
          if(result==='blocked'){link.close();return}
          if(result==='waiting'){
            link.deadline=Date.now()+600000
            send({kind:'waiting'})
            return
          }
          accept()
        }
      }catch{link.close()}
    }
    function accept(){
      if(active && active!==link)active.close()
      active=link
      admitted=true
      backoff=1000
      link.deadline=Date.now()+10000
      if(!outbound)send({kind:'accepted'})
      room.attach(send,()=>outbound||access.trusted(id))
      lastPing=Date.now()
      room.ping()
    }
    function packet(msg:Record<string,unknown>){
      if(!msg||typeof msg!=='object'||!link.connected)throw Error()
      if(!admitted){
        if(!outbound)throw Error()
        if(msg.kind==='waiting'){
          if(!announced)log('Code à confirmer avec la personne qui invite · '+verification(host,self))
          announced=true
          link.deadline=Date.now()+600000
          return
        }
        if(msg.kind!=='accepted')throw Error()
        accept()
        return
      }
      if(active!==link || !outbound&&!access.trusted(id))throw Error()
      if(room.receive(msg))link.deadline=Date.now()+10000
    }
    s.on('data',chunk=>{
      try{
        if(!live || chunk.length>128*1024)throw Error()
        rest=Buffer.concat([rest,chunk])
        let pos=0
        while((pos=rest.indexOf(10))>=0){
          if(Date.now()-minute>=60000){minute=Date.now();frames=0}
          if(pos>24576||++frames>300)throw Error()
          const value=JSON.parse(rest.subarray(0,pos).toString('utf8'))
          rest=rest.subarray(pos+1)
          packet(value)
        }
        if(rest.length>24576)throw Error()
      }catch{link.close()}
    })
    link.tick=()=>{
      if(!live)return
      if(Date.now()>=link.deadline){link.close();return}
      if(!link.connected)return
      if(!outbound){
        if(!admitted&&access.trusted(id))accept()
        if(admitted&&!access.trusted(id)){link.close();return}
      }
      if(admitted && Date.now()-lastPing>=interval){lastPing=Date.now();room.ping()}
    }
    if(outbound)s.once('open',start)
    else start()
  }

  if(!guest){
    gate=net.createServer({firewall:key=>{
      if(Date.now()-window>60000){window=Date.now();attempts=0}
      return key.length!==32 || links.size>=16 || ++attempts>100
    }},s=>attach(s,false))
    await gate.listen(keys)
  }
  function tick(){
    if(closed)return
    for(const link of links){
      try{link.tick?.()}catch{link.close()}
    }
    if(guest&&!dialing&&Date.now()>=nextDial){
      dialing=true
      try{attach(net.connect(Buffer.from(host,'hex'),{keyPair:keys}),true)}
      catch{dialing=false;nextDial=Date.now()+5000}
    }
  }
  const timer=setInterval(tick,400)
  tick()
  return {async close(){
    closed=true
    clearInterval(timer)
    for(const link of links)link.close()
    await gate?.close()
  }}
}
