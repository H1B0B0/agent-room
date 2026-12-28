import {readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {describe} from '../plugin-sdk.ts'
import {check,init,encode,decode,atomic,nonce,Profile} from './profile.ts'
import {serve} from './server.ts'

async function main(){
  process.umask(0o077)
  const [op,path,...args]=process.argv.slice(2)
  check(path)
  const dir=resolve(path)
  const [a,b,c,d,f,g]=args
  const confirm=()=>check(args.at(-1)==='--approve')
  if(op==='init')return init(dir,a,b,c,Number(d),Number(f),g)
  if(op==='init-remote'){
    confirm()
    check(args.length===5)
    return (await import('./noise.ts')).initRemote(dir,a,b,c,Number(d))
  }
  if(op==='inspect')return decode(path)
  if(op==='digest')return describe(JSON.parse(readFileSync(path,'utf8')))
  if(op==='serve')return serve(dir)
  if(op==='run'||op==='updates'){
    const u=await import('./updates.ts')
    if(op==='run')return u.supervise(dir)
    confirm()
    return u.configure(dir,a)
  }
  const p=new Profile(dir)
  try{
    return p.tx(()=>{
      switch(op){
        case 'card':return encode(p.me)
        case 'create':confirm();p.create();return p.me.id
        case 'invite':confirm();check(b==='member'||b==='observer');return p.invite(a,b)
        case 'join':confirm();p.join(a,b);break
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
          confirm();check(['on','off'].includes(a));p.discovery(a==='on');break
        case 'alerts':case 'outbox':
          confirm();check(['on','off'].includes(a));p.set(op,a==='on')
          if(op==='alerts'&&a==='off')p.db.exec('UPDATE signals SET at=0')
          break
        case 'rotate':{
          confirm()
          const file=join(dir,'agent.json')
          atomic(file,{port:JSON.parse(readFileSync(file,'utf8')).port,token:nonce()})
          atomic(join(dir,'viewer.private'),nonce())
          break
        }
        default:throw Error()
      }
      return 'ok'
    })
  }finally{p.close()}
}
main().then(value=>{if(value!==undefined)console.log(typeof value==='string'?value:JSON.stringify(value))})
.catch(()=>{console.error('Agent Room V1 refused this operation. Check the private profile, arguments and ports. See docs/V1.md.');process.exit(1)})
