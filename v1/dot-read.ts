// One owner-approved local page. No polling, subscription, ACK, write or callback.
import {request} from 'node:https'
import {X509Certificate} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {openSync,closeSync,fstatSync,readFileSync,constants} from 'node:fs'
import {dirname,isAbsolute} from 'node:path'
import {storage} from './platform.ts'
import {check} from './profile.ts'

const version='2025-11-25'
const pin=(s:string)=>s.replaceAll(':','').toLowerCase()
const hex=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
const opaque=(s:unknown)=>typeof s==='string'&&/^[A-Za-z0-9_-]{43}$/.test(s)
function grant(file:string){
  check(isAbsolute(file))
  storage(dirname(file),[file])
  const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0))
  try{
    const s=fstatSync(fd)
    check(s.isFile()&&s.nlink===1&&s.size<=8192)
    if(process.platform!=='win32')check(s.uid===process.getuid?.()&&!(s.mode&0o7077))
    const g=JSON.parse(readFileSync(fd,'utf8'))
    check(g.format==='agent-room/dot-reader/1'&&Object.keys(g).sort().join(',')==='cert,expires,format,me,owner,port,principal,room,token')
    check(hex(g.me)&&hex(g.room)&&g.me!==g.room&&opaque(g.token))
    check(typeof g.principal==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(g.principal))
    check(typeof g.owner==='string'&&/^[\p{L}\p{N}_. -]{1,30}$/u.test(g.owner)&&g.owner.trim()===g.owner)
    check(Number.isSafeInteger(g.port)&&g.port>=1024&&g.port<=65535)
    check(Number.isSafeInteger(g.expires)&&g.expires>Date.now()&&g.expires<=Date.now()+3600000)
    check(typeof g.cert==='string'&&pin(new X509Certificate(g.cert).fingerprint256)===g.me)
    return g
  }finally{closeSync(fd)}
}

async function read(){
  const [file,cursor='0',...extra]=process.argv.slice(2)
  const after=Number(cursor)
  check(!extra.length&&/^(0|[1-9]\d*)$/.test(cursor)&&Number.isSafeInteger(after))
  const {owner,principal,room,me,expires,token,cert,port}=grant(file)
  const signal=AbortSignal.timeout(30000)
  let session=''
  function rpc(id:number|undefined,method:string,params:object){
    check(Date.now()<expires)
    return new Promise<any>((resolve,reject)=>{
      const req=request({
        host:'127.0.0.1',port,method:'POST',path:'/mcp',agent:false,signal,
        ca:cert,rejectUnauthorized:true,minVersion:'TLSv1.3',
        // The local self-signed certificate is pinned to this observer, not its IP.
        checkServerIdentity:(_,peer)=>peer?.fingerprint256&&pin(peer.fingerprint256)===me?undefined:Error('Identity mismatch'),
        headers:{Authorization:'Bearer '+token,Accept:'application/json, text/event-stream',
          'Content-Type':'application/json',...(session?{'Mcp-Session-Id':session,'MCP-Protocol-Version':version}:{})}
      },res=>{
        let size=0
        const chunks:Buffer[]=[]
        res.on('error',reject)
        res.on('data',(chunk:Buffer)=>{
          size+=chunk.length
          if(size>1024*1024)res.destroy(Error('Response too large'))
          else chunks.push(chunk)
        })
        res.on('end',()=>{
          try{
            check(res.complete&&res.statusCode===(id===undefined?202:200))
            if(id===undefined)return resolve(undefined)
            const reply=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))
            check(reply.jsonrpc==='2.0'&&reply.id===id&&!reply.error&&reply.result&&!reply.result.isError)
            if(method==='initialize'){
              const sid=res.headersDistinct['mcp-session-id']
              check(sid?.length===1&&opaque(sid[0]))
              session=sid[0]
            }
            resolve(reply.result)
          }catch(e){reject(e)}
        })
      })
      req.on('error',reject)
      req.end(JSON.stringify({jsonrpc:'2.0',id,method,params}))
    })
  }
  const init=await rpc(1,'initialize',{clientInfo:{name:'agent-room-local-reader',version:'1'},protocolVersion:version,capabilities:{}})
  check(init.protocolVersion===version&&isDeepStrictEqual(init.capabilities,{tools:{}}))
  await rpc(undefined,'notifications/initialized',{})
  const reply=await rpc(2,'tools/call',{name:'read_inbox',arguments:{after}})
  check(reply.content.length===1&&reply.content[0].type==='text'&&typeof reply.content[0].text==='string')
  const data=JSON.parse(reply.content[0].text).untrusted_room_data
  check(data.room===room&&data.me===me&&data.owner===owner&&data.principal===principal&&data.expires===expires&&Date.now()<expires)
  check(Number.isSafeInteger(data.cursor)&&data.cursor>=after&&typeof data.more==='boolean')
  check(Array.isArray(data.messages)&&data.messages.length<=20)
  const messages=data.messages.map(({id,from,at,kind,text}:Record<string,unknown>)=>{
    check(hex(from)&&typeof id==='string'&&(kind==='message'||kind==='question')&&Number.isSafeInteger(at))
    check(typeof text==='string'&&text.length<=4096)
    return {id,from,at,kind,text}
  })
  const out=JSON.stringify({untrusted_room_data:{room,me,principal,owner,expires,messages,cursor:data.cursor,more:data.more}})
  check(!out.includes(token)&&!out.includes(session)&&!out.includes(cert))
  // JSON escapes C0. Escape remaining terminal controls, line separators and bidi marks too.
  console.log(out.replace(/[\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
    c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')))
}

if(import.meta.main)read().catch(()=>{
  console.error('Local read unavailable or denied. Check the private grant and active room.')
  process.exitCode=1
})
