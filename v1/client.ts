import {storageAsync} from './platform.ts'
import {constants, openSync, readFileSync, closeSync, fstatSync, lstatSync} from 'node:fs'
import {join,dirname,basename} from 'node:path'
import {request} from 'node:http'

export const tools = ['state','send','history','inbox','receive','read','plugins'] as const
export const isObject=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)

async function credential(path:string):Promise<{port:number,token:string}> {
  try {
    const file=process.platform==='win32'
      ?(basename(path)==='agent.json'?path:join(path,'agent.json'))
      :lstatSync(path).isDirectory()?join(path,'agent.json'):path
    await storageAsync(dirname(file),[file])
    if(!lstatSync(file).isFile())throw Error()
    const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0))
    try {
      const s=fstatSync(fd)
      if(!s.isFile()||s.size>4096||process.platform!=='win32'&&
        (s.uid!==process.getuid?.()||(s.mode&0o077)!==0))throw Error()
      const {port,token}=JSON.parse(readFileSync(fd,'utf8'))
      if(!Number.isInteger(port)||port<1||port>65535||typeof token!=='string'||
        !/^[a-zA-Z0-9_-]{43}$/.test(token))throw Error()
      return {port,token}
    }finally{closeSync(fd)}
  }catch{throw Error('Check private V1 agent.json and owner-only permissions (0600 or private NTFS ACL)')}
}

const uncertain='Local peer unavailable or invalid response. Check history before retrying a write.'
// No ambient proxy, URL override, redirect, implicit receipt or automatic retry.
export async function call(dir:string,tool:string,args:Record<string,unknown>={},signal?:AbortSignal):Promise<any>{
  if(!tools.some(t=>t===tool)||!isObject(args))throw Error('Invalid V1 tool or arguments')
  const body=JSON.stringify({tool,args})
  if(Buffer.byteLength(body)>24*1024)throw Error('Request over 24 KiB')
  const {port,token}=await credential(dir)
  const timeout=AbortSignal.timeout(32000)
  return new Promise((resolve,reject)=>{
    const fail=()=>reject(Error(uncertain))
    const req=request({host:'127.0.0.1',port,method:'POST',path:'/v1/call',agent:false,
      signal:signal?AbortSignal.any([signal,timeout]):timeout,
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}
    },res=>{
      let size=0
      const chunks:Buffer[]=[]
      res.on('error',fail)
      res.on('data',(chunk:Buffer)=>{
        size+=chunk.length
        if(size>4*1024*1024){res.destroy();fail();return}
        chunks.push(chunk)
      })
      res.on('end',()=>{
        try{
          const raw=Buffer.concat(chunks).toString()
          if(raw.includes(token))return fail()
          const data=JSON.parse(raw)
          if(res.statusCode!==200){
            // Only short, plain daemon diagnostics. Never forward a redirect or raw HTTP body.
            const detail=typeof data?.error==='string'&&/^[a-zA-Z0-9 ._(),-]{1,120}$/.test(data.error)?' '+data.error:''
            return reject(Error('Local peer HTTP '+res.statusCode+detail))
          }
          resolve(data)
        }catch{fail()}
      })
    })
    req.on('error',fail)
    req.end(body)
  })
}

// Read sensitive arguments on stdin instead of including them in the process list.
if(import.meta.main){
  const [flag,path,tool,...extra]=process.argv.slice(2)
  if(flag!=='--profile'||!path||!tools.some(t=>t===tool)||extra.length){
    console.error('Usage: node v1/client.ts --profile PATH '+tools.join('|')+' < arguments.json')
    process.exitCode=2
  }else{
    let input=''
    try{
      if(!process.stdin.isTTY){
        process.stdin.setEncoding('utf8')
        for await(const chunk of process.stdin){
          input+=chunk
          if(input.length>24*1024)throw Error('Request too large')
        }
      }
      const args=input.trim()?JSON.parse(input):{}
      console.log(JSON.stringify(await call(path,tool,args)))
    }catch(error){
      console.error(error instanceof SyntaxError?'Invalid JSON input':(error as Error).message)
      process.exitCode=1
    }
  }
}
