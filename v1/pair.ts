// Local owner only. Contacts are short-lived signed routing proposals, never
// commands or bearer access to the local API. Nothing here opens a socket.
import {createHash,createPrivateKey,sign,verify,X509Certificate} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {endpoint,type Endpoint} from './endpoint.ts'
import {createPrivate,storage,syncDirectory} from './platform.ts'
import {Profile,check,decode,encode,member,route} from './profile.ts'
import {approved,configureRoutes,validateRoutes,type Path,type Policy} from './routes.ts'

type Ticket=NonNullable<Profile['ticket']>
type Contact={
  room:string,from:string,to:string,sequence:number,issued:number,expires:number,
  direct?:Endpoint,relay?:Path['relay'],invitation?:string
}
const ttl=600000
const domain='agent-room/routed-contact/v1\0'
const reviewDomain='agent-room/local-pair-review/v1\0'
const pin=(s:unknown):s is string=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s)
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
function binary(s:string){
  check(typeof s==='string'&&s.length>0)
  const raw=Buffer.from(s,'base64url')
  check(raw.toString('base64url')===s)
  return raw
}
function certificate(bytes:Buffer,id:string){
  const c=new X509Certificate(bytes)
  check(c.fingerprint256.replaceAll(':','').toLowerCase()===id&&
    c.publicKey.asymmetricKeyType==='ec'&&c.publicKey.asymmetricKeyDetails?.namedCurve==='prime256v1'&&
    Date.parse(c.validFrom)<=Date.now()&&Date.parse(c.validTo)>=Date.now())
  return c
}
function localKeys(p:Profile){
  const cert=join(p.dir,'identity.pem'),key=join(p.dir,'identity.private')
  storage(p.dir,[cert,key])
  const c=certificate(readFileSync(cert),p.me.id),k=createPrivateKey(readFileSync(key))
  check(c.checkPrivateKey(k))
  return {c,k}
}
function signed({c,k}:ReturnType<typeof localKeys>,contact:unknown,domain:string){
  const payload=encode(contact)
  const signature=sign('sha256',Buffer.from(domain+payload),{key:k,dsaEncoding:'ieee-p1363'})
  const text=[c.raw.toString('base64url'),payload,signature.toString('base64url')].join('.')
  check(text.length<=16384)
  return text
}
function seal(keys:ReturnType<typeof localKeys>,contact:Contact,out:string){
  const text=signed(keys,contact,domain)
  createPrivate(out)
  const file=join(out,'contact.txt')
  writeFileSync(file,text+'\n',{mode:0o600,flag:'wx',flush:true})
  storage(out,[file])
  syncDirectory(out)
}
function verified(text:string,peer:string,domain:string){
  const [cert,payload,sig,...extra]=text.split('.')
  check(!extra.length&&cert&&payload&&sig)
  const raw=binary(cert),c=certificate(raw,peer),signature=binary(sig)
  check(c.raw.equals(raw)&&signature.length===64&&verify('sha256',Buffer.from(domain+payload),
    {key:c.publicKey,dsaEncoding:'ieee-p1363'},signature))
  const data:Contact=JSON.parse(binary(payload).toString('utf8'))
  check(encode(data)===payload)
  return data
}
// Distinct signature domain. Never accept a routing contact as an ICE signal.
const meetDomain='agent-room/ice-contact/v1\0'
export function signSignal(p:Profile,data:unknown){return signed(localKeys(p),data,meetDomain)}
export function verifySignal(text:string,peer:string):unknown{return verified(text,peer,meetDomain)}
// A public identity card carries no ticket or ICE password. Its certificate
// is only self-asserted until the owner independently verifies the full pin.
const guideDomain='agent-room/guide-card/v1\0'
export function signCard(p:Profile,data:unknown){return signed(localKeys(p),data,guideDomain)}
export function openCard(text:string){
  check(text.length<=4096)
  const peer=certificateId(binary(text.split('.')[0]))
  return {peer,data:verified(text,peer,guideDomain) as unknown}
}
function certificateId(bytes:Buffer){return createHash('sha256').update(bytes).digest('hex')}
function unseal(text:string,peer:string){
  const data=verified(text,peer,domain)
  check(Object.keys(data).every(k=>
    ['room','from','to','sequence','issued','expires','direct','relay','invitation'].includes(k)))
  check(data.from===peer&&pin(data.room)&&Number.isSafeInteger(data.sequence)&&data.sequence>0)
  check(Number.isSafeInteger(data.issued)&&Number.isSafeInteger(data.expires)&&
    data.issued<=Date.now()+30000&&data.expires>Date.now()&&data.expires>data.issued&&
    data.expires-data.issued<=ttl)
  return data
}
export function validateTicket(code:string,p:Profile,issuer:string,expires:number){
  const t:Ticket=decode(code)
  const host=member(t.host),guest=member(t.guest)
  check(encode({host,guest,expires:t.expires,code:t.code})===code)
  check(host.id===issuer&&host.role==='owner'&&route(host)==='routed'&&guest.role!=='owner'&&
    Number.isSafeInteger(t.expires)&&t.expires>=expires&&t.expires<=Date.now()+610000&&
    typeof t.code==='string'&&/^[a-zA-Z0-9_-]{43}$/.test(t.code))
  check(isDeepStrictEqual(guest,{...p.me,role:guest.role}))
  if(p.list.revision){
    const old=p.ticket
    check(old&&isDeepStrictEqual(host,old.host)&&isDeepStrictEqual(guest,old.guest))
  }
  return t
}

function address(host:string,port:string){
  check(/^[1-9][0-9]{3,4}$/.test(port))
  return endpoint({host,port:Number(port)})
}
function propose(current:Policy,peer:string,mode:string,source:string|undefined,input:string){
  const parts=input.split(/\s+/)
  let {listen,advertise}=current
  let relay:Path['relay']
  if(mode==='reuse'){
    check(pin(source)&&!input)
    const row=current.peers.find(v=>v.id===source)
    check(row&&(row.accept&&!row.relay||row.relay&&!row.accept))
    relay=row.relay
  }else{
    check(!source)
    if(mode==='relay'){
      check(parts.length===3&&pin(parts[2]))
      relay={...address(parts[0],parts[1]),pin:parts[2]}
    }else{
      check(mode==='direct'&&(parts.length===2||parts.length===4))
      const local=address(parts[0],parts[1])
      const published=parts.length===4?address(parts[2],parts[3]):local
      // Changing a shared listener would silently affect unrelated pairs.
      if(current.peers.some(v=>v.id!==peer&&v.accept))
        check(isDeepStrictEqual(local,listen)&&isDeepStrictEqual(published,advertise))
      listen=local;advertise=published
    }
  }
  if(relay)return {listen,advertise,row:{id:peer,relay},offer:{relay}}
  check(listen&&advertise)
  return {listen,advertise,row:{id:peer,accept:true as const},offer:{direct:advertise}}
}
async function stdin(){
  check(!process.stdin.isTTY)
  let text=''
  for await(const chunk of process.stdin){text+=chunk;check(text.length<=16400)}
  return text.trim()
}

// The caller supplies argv after "pair". The optional input is for offline
// tests, not a command line argument. Never put invitation material in argv.
export async function pair(args:string[],input?:string){
  const confirmed=args.at(-2)==='--approve'
  const token=confirmed?args.at(-1)!:''
  const [op,path,peer,...rest]=confirmed?args.slice(0,-2):args
  check(path&&pin(peer))
  const [out,mode,source]=rest
  const needsInput=op==='import'||op==='offer'&&mode!=='reuse'
  const text=input??(needsInput?await stdin():'')
  check(text.length<=16384&&(needsInput||!text))
  const p=new Profile(resolve(path))
  try{return p.tx(()=>{
    const me=p.me.id
    check(route(p.me)==='routed'&&peer!==me)
    const current:Policy=p.get('route-approval',null)?approved(p).policy:{
      identity:me,room:p.list.members[0]?.id,listen:null,advertise:null,peers:[]}
    const old=current.peers.find(v=>v.id===peer)
    const keep=current.peers.filter(v=>v.id!==peer&&!p.get('retired:'+v.id,false))
    let {room,listen,advertise}=current
    let row:Path|undefined,offer:Pick<Contact,'direct'|'relay'>|undefined
    let contact:Contact|undefined,ticket:Ticket|null=null
    const sendKey='pair-out:'+peer,receiveKey='pair-in:'+peer
    const next=p.get(sendKey,0)+1
    check(Number.isSafeInteger(next)&&next>0)
    if(op!=='drop')check(!p.get('retired:'+peer,false))
    if(op==='offer'){
      check(pin(room)&&out&&rest.length===(mode==='reuse'?3:2))
      if(p.admin)ticket=p.get<Ticket|null>('ticket:'+peer,null)
      if(ticket)check(ticket.guest.id===peer&&ticket.host.id===me&&ticket.expires>Date.now())
      else check(p.list.members.some(m=>m.id===peer))
      const reusable=source&&!p.get('retired:'+source,false)?source:undefined
      ;({listen,advertise,row,offer}=propose(current,peer,mode,reusable,text))
    }else if(op==='import'){
      contact=unseal(text,peer)
      check(contact.to===me&&contact.sequence>p.get(receiveKey,0)&&contact.issued>p.get('pair-drop:'+peer,0))
      if(contact.invitation!==undefined){
        check(typeof contact.invitation==='string'&&contact.room===peer)
        ticket=validateTicket(contact.invitation,p,peer,contact.expires)
        room=peer
      }else check(p.list.members.some(m=>m.id===peer))
      check(contact.room===room)
      if(contact.relay!==undefined){
        const r=contact.relay
        check(contact.direct===undefined&&rest.length===1&&pin(rest[0])&&r.pin===rest[0]&&
          Object.keys(r).length===3&&r.pin!==peer&&r.pin!==me&&r.pin!==room)
        row={id:peer,relay:{...endpoint({host:r.host,port:r.port}),pin:r.pin}}
      }else{
        check(!rest.length)
        row={id:peer,direct:endpoint(contact.direct)}
      }
    }else check(op==='drop'&&!rest.length&&old)
    check(pin(room))
    if(row)keep.push(row)
    if(!keep.some(v=>v.accept)){listen=null;advertise=null}
    const policy:Policy={identity:me,room,listen,advertise,peers:keep}
    // A fresh join has no roster until approval. Validate again inside
    // configureRoutes after join, in the same SQLite transaction.
    if(p.list.revision)validateRoutes(p,policy)
    const review={op,identity:me,room,peer,
      admission:ticket?{role:ticket.guest.role,expires:ticket.expires}:null,
      previous:old??null,route:row??null,listen,advertise,
      retiredRoutesRemoved:current.peers.filter(v=>v.id!==peer&&!keep.includes(v)).length,
      contactExpires:contact?.expires}
    const time=confirmed?Number(token.split('.')[0]):Date.now()
    check(Number.isSafeInteger(time)&&time<=Date.now()&&Date.now()-time<ttl)
    // An issuer knows the input and may know all state of a fresh guest.
    // Only this profile can sign the local review, under a distinct domain.
    // Never include ticket bytes, private keys or recovery state in argv.
    const keys=localKeys(p)
    const header=time+'.'+hash(JSON.stringify({review,time,next,
      generation:p.get('route-generation',null),input:hash(text),revision:p.list.revision,
      invitation:hash(encode(p.ticket)),presentation:hash(encode(p.get('pending-proof',null))),
      output:op==='offer'?resolve(out):null,ticket:ticket?hash(encode(ticket)):null}))
    const data=Buffer.from(reviewDomain+header)
    if(!confirmed){
      const signature=sign('sha256',data,{key:keys.k,dsaEncoding:'ieee-p1363'})
      return {...review,approval:header+'.'+signature.toString('base64url')}
    }
    check(token.startsWith(header+'.')&&token.length===header.length+87)
    check(verify('sha256',data,{key:keys.c.publicKey,dsaEncoding:'ieee-p1363'},binary(token.slice(header.length+1))))
    if(contact?.invitation)p.join(contact.invitation,peer)
    const result=configureRoutes(p,keep.length?policy:null)
    if(offer){
      const issued=Date.now(),expires=Math.min(issued+ttl,ticket?.expires??Infinity)
      check(expires>issued)
      seal(keys,{room,from:me,to:peer,sequence:next,issued,expires,...offer,
        invitation:ticket?encode(ticket):undefined},resolve(out))
      p.set(sendKey,next)
    }else if(contact)p.set(receiveKey,contact.sequence)
    else p.set('pair-drop:'+peer,Date.now())
    return {approved:result.approved,restartRequired:true,contactCreated:!!offer}
  })}finally{p.close()}
}
