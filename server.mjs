import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {openDB,check,hash} from './store.mjs'
import {act} from './actions.mjs'
import {expire} from './work.mjs'

const store=openDB()
const waiting=new Set(), rates=new Map()
const assets=new Map([['/','index.html'],['/style.css','style.css'],['/app.js','app.js']])
const headers={
  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
}
function send(res,status,value,type='application/json') {
  if(res.destroyed||res.writableEnded) return
  res.writeHead(status,{...headers,'Content-Type':type+'; charset=utf-8'})
  res.end(type==='application/json'?JSON.stringify(value):value)
}
function failure(res,e) {
  if(!e.status) console.error('relay internal error')
  send(res,e.status||500,{error:e.status?e.message:'internal error'})
}
function limit(key,max) {
  const now=Date.now()
  let r=rates.get(key)
  if(!r||r.end<=now) {r={end:now+60000,n:0};rates.set(key,r)}
  check(++r.n<=max,429,'rate limited')
}
async function body(req) {
  check(req.headers['content-type']?.split(';')[0]==='application/json',415,'expected application/json')
  let n=0,sections=[]
  for await (const chunk of req) {
    n+=chunk.length
    check(n<=24576,413,'body too large')
    sections.push(chunk)
  }
  let b
  try {b=JSON.parse(Buffer.concat(sections))} catch {}
  check(b && typeof b==='object' && !Array.isArray(b))
  return b
}
function poll(w) {
  try {
    const user=store.auth(w.digest)
    const result=store.page(user,w.after,w.inbox,w.unread)
    if(!result.events.length && Date.now()<w.end && w.paused===result.paused) return false
    send(w.res,200,result)
  } catch(e){failure(w.res,e)}
  waiting.delete(w)
  return true
}
function wake(){for(const w of waiting)poll(w)}
setInterval(()=>{
  try {
    expire(store)
    for(const [k,v] of rates) if(v.end<=Date.now()) rates.delete(k)
    wake()
  } catch {console.error('maintenance failed')}
},750).unref()

const server=createServer({requestTimeout:15000,headersTimeout:12000},async(req,res)=>{
  try {
    const {pathname,searchParams}=new URL(req.url,'http://localhost')
    const get=req.method==='GET'
    if(get && pathname==='/health') return send(res,200,{ok:true})
    if(get && assets.has(pathname)) {
      const file=assets.get(pathname)
      return send(res,200,readFileSync(new URL('./web/'+file,import.meta.url)),
        file.endsWith('html')?'text/html':file.endsWith('js')?'text/javascript':'text/css')
    }
    const key=req.socket.remoteAddress
    if(req.method==='POST' && pathname==='/join'){
      limit('join:'+key,40)
      const input=await body(req)
      const result=store.tx(()=>store.joinRoom(input))
      send(res,201,result);wake();return
    }
    const token=req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1]
    const digest=hash(token||'')
    if(!token || !store.one('SELECT 1 FROM members WHERE digest=?',digest)){
      limit('fail:'+key,90);check(false,401,'unauthorized')
    }
    limit(digest,360)
    if(!get && req.method==='POST' && pathname==='/act') {
      const input=await body(req)
      expire(store)
      const result=store.tx(()=>act(store,store.auth(digest),input))
      send(res,200,result);wake();return
    }
    const user=store.auth(digest)
    if(get && pathname==='/state') {
      expire(store)
      return send(res,200,store.state(user))
    }
    if(get && (pathname==='/events' || pathname==='/inbox')) {
      const after=Number(searchParams.get('after')??0),wait=Number(searchParams.get('wait')??0)
      check(Number.isSafeInteger(after) && after>=0 && Number.isInteger(wait) && wait>=0 && wait<=25000)
      const inbox=pathname==='/inbox'
      const w={res,digest,after,inbox,unread:inbox && searchParams.get('unread')==='1',
        paused:!!store.roomInfo(user.room).paused,end:Date.now()+wait}
      if(poll(w))return
      check([...waiting].filter(x=>x.digest===digest).length<4,429,'long poll limit')
      waiting.add(w)
      res.on('close',()=>waiting.delete(w))
      return
    }
    send(res,404,{error:'unknown endpoint'})
  }catch(e){failure(res,e)}
})
server.maxConnections=256
server.listen(Number(process.env.PORT??8787),process.env.HOST||'127.0.0.1',
  ()=>console.log('Agent Room listening',server.address().port))
