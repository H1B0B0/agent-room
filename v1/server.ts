import {createServer} from 'node:http'
import {once} from 'node:events'
import {lstatSync,readFileSync} from 'node:fs'
import {timingSafeEqual} from 'node:crypto'
import {join} from 'node:path'
import {mesh} from './mesh.ts'
import {check,authorizedIdentity,Profile} from './profile.ts'
import {Events} from './events.ts'
import {asset} from './ui/index.ts'

export const rotationMarker='rotation.pending'
function tokenEqual(value:string|undefined,token:string){
  const input=Buffer.from(value||'')
  const expected=Buffer.from('Bearer '+token)
  return input.length===expected.length&&timingSafeEqual(input,expected)
}
export async function serve(dir:string,pin?:string,lifetime?:AbortSignal){
  lifetime?.throwIfAborted()
  const p=new Profile(dir)
  check(pin===undefined||p.me.id===pin)
  const e=new Events(p)
  const version=JSON.parse(readFileSync(new URL('./package.json',import.meta.url),'utf8')).version
  const rotating=()=>lstatSync(join(dir,rotationMarker),{throwIfNoEntry:false})!==undefined
  const credential=()=>JSON.parse(readFileSync(join(dir,'agent.json'),'utf8'))
  const {port}=credential()
  const net=await mesh(e)
  let writes=0,stop=false
  let start=0,calls=0
  let signalled=0
  const local=createServer({requestTimeout:10000,headersTimeout:5000,maxHeaderSize:4096},async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
    const send=(data:unknown,status=200)=>{
      res.writeHead(status,{'Content-Type':'application/json'})
      res.end(JSON.stringify(data))
    }
    try{
      const host='127.0.0.1:'+port
      const view=req.url==='/v1/view'
      if(stop||req.headers.host!==host||(req.headers.origin&&req.headers.origin!=='http://'+host)||
         req.headers['sec-fetch-site']==='cross-site')return send({error:'Forbidden'},403)
      if(req.method==='GET'){
        const a=asset(req.url||'')
        if(!a)return send({error:'Missing asset'},404)
        res.writeHead(200,{'Content-Type':a.type});res.end(a.body);return
      }
      if(req.method!=='POST'||(!view&&req.url!=='/v1/call')||!req.headers['content-type']?.startsWith('application/json')||
        (!view&&req.headers.origin))return send({error:'Forbidden'},403)
      // Rotation can happen in another process while the request body or inbox
      // is pending. Check the original bearer against the current role's file.
      const authorized=async()=>{
        try{
          if((await authorizedIdentity(dir,view?'viewer.private':'agent.json')).id!==p.me.id)return false
          if(rotating())return false
          const token=view?JSON.parse(readFileSync(join(dir,'viewer.private'),'utf8')):credential().token
          return typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token)&&
            tokenEqual(req.headers.authorization,token)&&!rotating()
        }catch{return false}
      }
      const deny=()=>send({error:'Authentication required'},401)
      if(!await authorized())return deny()
      if(Date.now()-start>10000){start=Date.now();calls=0}
      if(++calls>400)return send({error:'Rate limited'},429)
      let n=0
      const chunks:Buffer[]=[]
      for await(const chunk of req){n+=chunk.length;check(n<=24576);chunks.push(chunk)}
      if(stop||res.destroyed)return
      if(!await authorized())return deny()
      const input=JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if(view)return send({...e.state(),...e.history(input.before,input.search),version})
      const {tool,args:a}=input
      check(a&&typeof a==='object'&&!Array.isArray(a))
      switch(tool){
        case 'state':return send({...e.state(),version,idle:net.idle()&&Date.now()-writes>3000})
        case 'history':return send(e.history(a.before,a.search))
        case 'plugins':return send(e.plugins())
        case 'inbox':{
          const wait=a.waitMs??0
          check(Number.isInteger(wait)&&wait>=0&&wait<=25000)
          if(wait&&!e.inbox(a.after).messages.length){
            check(e.listenerCount('inbox')<32)
            await new Promise<void>(resolve=>{
              const done=()=>{clearTimeout(timer);e.off('inbox',done);res.off('close',done);resolve()}
              const timer=setTimeout(done,wait)
              e.once('inbox',done);res.once('close',done)
            })
            if(stop||res.destroyed)return
            if(!await authorized())return deny()
          }
          return send(e.inbox(a.after))
        }
        case 'send':writes=Date.now();return send(e.send(a))
        case 'receive':case 'read':writes=Date.now();return send(e.acknowledge(a.id,tool==='read'))
        default:throw Error()
      }
    }catch{if(!res.headersSent)send({error:'Request refused. Check input, permissions and peer state.'},400)}
  })
  local.maxConnections=64
  local.listen(port,'127.0.0.1')
  await once(local,'listening')
  const timer=setInterval(()=>{
    if(Date.now()-signalled<5000||!p.get('alerts',false))return
    const count=p.db.prepare('SELECT count(*) AS n FROM signals WHERE at>0').get()?.n
    if(!count)return
    p.db.exec('UPDATE signals SET at=0 WHERE at>0')
    signalled=Date.now()
    console.log('Agent Room · new direct request in the local inbox')
  },500)
  console.log('Agent Room '+version+' · http://127.0.0.1:'+port)
  function shutdown(){
    if(stop)return
    stop=true;clearInterval(timer);net.close();local.close();local.closeAllConnections()
    e.emit('inbox');p.close()
  }
  if(lifetime?.aborted){shutdown();throw Error('Stopped')}
  lifetime?.addEventListener('abort',shutdown,{once:true})
  process.once('SIGTERM',shutdown)
  if(process.connected)process.once('disconnect',shutdown)
  if(process.connected)process.send?.('ready')
  process.once('SIGINT',shutdown)
}
