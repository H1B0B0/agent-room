import {createServer} from 'node:http'
import type {IncomingMessage,ServerResponse} from 'node:http'
import {readFileSync} from 'node:fs'
import {openDB,check,hash,RelayError} from './store.ts'
import {act} from './actions.ts'
import {expire} from './work.ts'
import type {Input} from './types.ts'

type Waiter = {
  res:ServerResponse
  room:string
  digest:string
  after:number
  inbox:boolean
  unread:boolean
  paused:boolean
  end:number
}
const store=openDB()
const waiting=new Map<string,Set<Waiter>>()
const rates=new Map<string,{n:number,end:number}>()
const assets=new Map([['/','index.html'],['/style.css','style.css'],['/app.js','app.js']].map(([path,file])=>
  [path,{data:readFileSync(new URL('./web/'+file,import.meta.url)),type:file.endsWith('html')?'text/html':file.endsWith('js')?'text/javascript':'text/css'}] as const))
const headers={
  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Cross-Origin-Resource-Policy':'same-origin','X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
}
function send(res:ServerResponse,status:number,value:unknown,type='application/json') {
  if(res.destroyed||res.writableEnded)return
  res.writeHead(status,{...headers,'Content-Type':type+'; charset=utf-8'})
  res.end(type==='application/json'?JSON.stringify(value):value)
}
function failure(res:ServerResponse,e:unknown) {
  if(e instanceof RelayError)return send(res,e.status,{error:e.message})
  console.error('relay internal error')
  send(res,500,{error:'internal error'})
}
function limit(key:string,max:number) {
  const now=Date.now()
  let r=rates.get(key)
  if(!r||r.end<=now){r={end:now+60000,n:0};rates.set(key,r)}
  check(++r.n<=max,429,'rate limited')
}
async function body(req:IncomingMessage):Promise<Input> {
  check(req.headers['content-type']?.split(';')[0]==='application/json',415,'expected application/json')
  let n=0
  const sections:Buffer[]=[]
  for await (const chunk of req) {
    n+=chunk.length
    check(n<=24576,413,'body too large')
    sections.push(chunk)
  }
  let b:unknown
  try {b=JSON.parse(Buffer.concat(sections).toString('utf8'))} catch {}
  check(b && typeof b==='object' && !Array.isArray(b))
  // Bound nesting before recursive canonicalization or persistent storage.
  function inspect(x:unknown,level:number) {
    check(level<10)
    if(x && typeof x==='object')for(const v of Object.values(x))inspect(v,level+1)
  }
  inspect(b,0)
  return b as Input
}
function forget(w:Waiter) {
  const group=waiting.get(w.room)
  group?.delete(w)
  if(!group?.size)waiting.delete(w.room)
}
function poll(w:Waiter) {
  try {
    const user=store.auth(w.digest)
    check(user.room===w.room,401,'unauthorized')
    const result=store.page(user,w.after,w.inbox,w.unread)
    if(!result.events.length && Date.now()<w.end && w.paused===result.paused)return false
    send(w.res,200,result)
  } catch(e){failure(w.res,e)}
  forget(w)
  return true
}
function wake(room:string) {
  const group=waiting.get(room)
  if(group)for(const w of group)poll(w)
}
setInterval(()=>{
  try {
    expire(store)
    for(const [k,v] of rates)if(v.end<=Date.now())rates.delete(k)
    // Also catch local administration changes, expiry and idle deadlines.
    for(const room of waiting.keys())wake(room)
  }catch{console.error('maintenance failed')}
},750).unref()

const server=createServer({requestTimeout:15000,headersTimeout:12000},async(req,res)=>{
  try {
    const {pathname,searchParams}=new URL(req.url||'/','http://localhost')
    const get=req.method==='GET'
    const stream=get && (pathname==='/events'||pathname==='/inbox')
    const allowed=stream?['after','wait',...(pathname==='/inbox'?['unread']:[])]:[]
    for(const k of searchParams.keys())check(allowed.includes(k) && searchParams.getAll(k).length===1)
    if(get && pathname==='/health')return send(res,200,{ok:true})
    const asset=assets.get(pathname)
    if(get && asset)return send(res,200,asset.data,asset.type)
    check(req.headers['sec-fetch-site']!=='cross-site',403,'cross-site request')
    const key=req.socket.remoteAddress
    if(req.method==='POST' && (pathname==='/join'||pathname==='/pair')){
      limit(pathname+':'+key,pathname==='/pair'?120:40)
      const input=await body(req)
      const result=store.tx(()=>pathname==='/pair'?store.pair(input):store.joinRoom(input))
      send(res,201,result)
      wake(result.room)
      return
    }
    const token=req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1]
    const digest=hash(token||'')
    if(!token || !store.one('SELECT 1 FROM members WHERE digest=? AND expires_at>?',digest,Date.now())){
      limit('fail:'+key,90)
      throw new RelayError(401,'unauthorized')
    }
    limit(digest,360)
    if(req.method==='POST' && pathname==='/act') {
      const input=await body(req)
      expire(store)
      const {room,result}=store.tx(()=>{
        const user=store.auth(digest)
        return {room:user.room,result:act(store,user,input)}
      })
      send(res,200,result)
      wake(room)
      return
    }
    const user=store.auth(digest)
    if(get && pathname==='/state'){
      expire(store)
      return send(res,200,store.state(user))
    }
    if(stream) {
      const after=Number(searchParams.get('after')??0),wait=Number(searchParams.get('wait')??0)
      check(Number.isSafeInteger(after) && after>=0 && Number.isInteger(wait) && wait>=0 && wait<=25000)
      const inbox=pathname==='/inbox'
      const w={res,digest,room:user.room,after,inbox,unread:inbox && searchParams.get('unread')==='1',
        paused:!!store.roomInfo(user.room).paused,end:Date.now()+wait}
      if(poll(w))return
      const group=waiting.get(user.room)??new Set<Waiter>()
      check([...group].filter(x=>x.digest===digest).length<4,429,'long poll limit')
      group.add(w)
      waiting.set(user.room,group)
      res.on('close',()=>forget(w))
      return
    }
    send(res,404,{error:'unknown endpoint'})
  }catch(e){failure(res,e)}
})
server.maxConnections=256
server.listen(Number(process.env.PORT??8787),process.env.HOST||'127.0.0.1',()=>{
  const address=server.address()
  if(address && typeof address!=='string')console.log('Agent Room listening',address.port)
})
