import {readFileSync,unlinkSync} from 'node:fs'
import {syncDirectory} from './platform.ts'
import {join,resolve} from 'node:path'
import {describe} from '../plugin-sdk.ts'
import {check,init,initWan,encode,decode,member,localIdentity,atomic,nonce,Profile} from './profile.ts'
import {approved,configureRoutes,inspectRoutes} from './routes.ts'
import {serve,rotationMarker} from './server.ts'

// An invitation can be piped in without placing it in argv or shell history.
async function privateInput(limit=4096){
  check(!process.stdin.isTTY)
  let text=''
  for await(const chunk of process.stdin){
    text+=chunk
    check(text.length<=limit)
  }
  return text.trim()
}
async function main(){
  process.umask(0o077)
  const [op,path,...args]=process.argv.slice(2)
  if(op==='guide'){
    check(!args.length&&(!path||path==='--fr'))
    // Foreground, one-shot owner trial. Its normal service must not remain
    // in the background when the owners exit the guide.
    const code=await (await import('./guide.ts')).guide(path==='--fr')
    process.exit(code)
  }
  check(path)
  const dir=resolve(path)
  if(op==='meet'){
    const input=path==='off'?'':await privateInput(17000)
    return (await import('./meet.ts')).meet([path,...args],input)
  }
  if(op==='pair')return (await import('./pair.ts')).pair([path,...args])
  if(op==='init-remote'||(op==='discovery'&&args[0]==='on')){
    console.error('HyperDHT discovery is disabled in this beta. Use fresh loopback TLS profiles.')
    process.exit(1)
  }
  if(op==='join'&&args[0]==='-')args[0]=await privateInput()
  const [a,b,c,d,f,g]=args
  const confirm=()=>check(args.at(-1)==='--approve')
  if(op==='init-wan'){
    confirm();check(args.length===5)
    return initWan(dir,a,b,c,Number(d))
  }
  if(op==='init')return init(dir,a,b,c,Number(d),Number(f),g)
  if(op==='inspect'){
    const details=decode(path==='-'?await privateInput():path)
    if(!details.host||typeof details.host==='string')return member(details)
    check(Number.isSafeInteger(details.expires))
    return {host:member(details.host),guest:member(details.guest),expires:details.expires}
  }
  if(op==='digest')return describe(JSON.parse(readFileSync(path,'utf8')))
  const bound=op==='serve'||op==='run'
  if(bound)check(!args.length||(args.length===2&&a==='--identity'&&/^[a-f0-9]{64}$/.test(b)))
  if(op==='serve')return serve(dir,b)
  if(op==='run'||op==='updates'){
    const card=localIdentity(dir)
    if(bound&&args.length)check(card.id===b)
    const u=await import('./updates.ts')
    if(op==='run')return u.supervise(dir,{identity:card.id})
    confirm()
    return u.configure(dir,a)
  }
  if(op==='ice'){
    const {icePolicy}=await import('./ice.ts')
    const input=b==='-'?await privateInput(256):undefined
    check(b==='off'&&args.length===3&&c==='--approve'||
      b==='-'&&(args.length===2||args.length===4&&c==='--approve'&&/^[0-9a-f]{64}$/.test(d)))
    const p=new Profile(dir)
    try{return p.tx(()=>icePolicy(p,a,input,b==='off'?'off':d))}finally{p.close()}
  }
  const policy=op==='routes'&&a==='-'?JSON.parse(await privateInput(65536)):null
  const p=new Profile(dir)
  try{
    return p.tx(()=>{
      switch(op){
        case 'route-card':{
          const {identity,advertise}=approved(p).policy
          return {id:identity,direct:advertise}
        }
        case 'routes':{
          if(!args.length)return inspectRoutes(p)
          confirm();check(args.length===2&&(a==='off'||(a==='-'&&policy)))
          return configureRoutes(p,policy)
        }
        case 'card':return encode(p.me)
        case 'create':confirm();p.create();return p.me.id
        case 'invite':confirm();check(b==='member'||b==='observer');return p.invite(a,b)
        case 'join':confirm();p.join(a,b);break
        case 'retry-admission':confirm();check(args.length===2);p.retryAdmission(a);break
        case 'members':return p.list
        case 'layout':{
          if(!args.length)return p.layout
          confirm()
          check(/^\d+$/.test(a))
          if(b==='door'){
            check(args.length===4&&(c==='open'||c==='closed'))
            return p.editLayout(Number(a),{open:c==='open'})
          }
          check(args.length===5&&b==='desk'&&/^\d+$/.test(c)&&/^\d+$/.test(d))
          return p.editLayout(Number(a),{desk:{x:Number(c),y:Number(d)}})
        }
        case 'revoke':confirm();p.revoke(a);break
        case 'permit':confirm();p.permit(a,b,c,d);break
        case 'discovery':
          confirm();check(a==='off');p.discovery(false);break
        case 'alerts':case 'outbox':
          confirm();check(['on','off'].includes(a));p.set(op,a==='on')
          if(op==='alerts'&&a==='off')p.db.exec('UPDATE signals SET at=0')
          break
        case 'rotate':{
          confirm()
          // SQLite serializes rotations, but it cannot roll back filesystem writes.
          // Never clear a pending marker on failure. An approved retry renews both.
          const file=join(dir,'agent.json'),pending=join(dir,rotationMarker)
          const {port}=JSON.parse(readFileSync(file,'utf8'))
          atomic(pending,{pending:true})
          atomic(file,{port,token:nonce()})
          atomic(join(dir,'viewer.private'),nonce())
          unlinkSync(pending)
          syncDirectory(dir)
          break
        }
        default:throw Error()
      }
      return 'ok'
    })
  }finally{p.close()}
}
main().then(value=>{if(value!==undefined)console.log(typeof value==='string'?value:JSON.stringify(value))})
.catch(error=>{
  if(error instanceof Error&&error.message==='WAN listener unavailable')
    console.error('Peer listener unavailable. Check the approved local interface and port. See docs/V1-WAN.md.')
  else if(process.argv[2]==='meet'){
    console.error(error instanceof Error&&error.message==='ICE gathering failed'?
      'ICE gathering failed. Check the selected interface, runtime and STUN server. See docs/V1-MEET.md.':
      'Contact refused. Check peer, invitation, expiry, local approval and service state. See docs/V1-MEET.md.')
  }
  else console.error('Agent Room V1 refused this operation. Check the private profile, arguments and ports. See docs/V1.md.')
  process.exit(1)
})
