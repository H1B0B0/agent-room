import {mkdtempSync,rmSync} from 'node:fs'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import type {ChildProcess} from 'node:child_process'
import {setTimeout as sleep} from 'node:timers/promises'
import {init,encode,Profile} from './profile.ts'
import {call as client} from './client.ts'
export async function until(fn:()=>Promise<any>,ms=process.platform==="win32"?60000:15000){
  const deadline=Date.now()+ms
  let error
  do{
    try{const value=await fn();if(value)return value}catch(err){error=err}
    await sleep(100)
  }while(Date.now()<deadline)
  throw error||Error('Deadline exceeded waiting for agent state')
}
export async function ports(count:number){
  const servers=Array.from({length:count},()=>createServer())
  await Promise.all(servers.map(s=>once(s.listen(0,'127.0.0.1'),'listening')))
  return servers.map(s=>{const a=s.address() as {port:number};s.close();return a.port})
}
export async function lab(t:{after(fn:()=>Promise<void>):void},count:number,observerLast=false){
  const root=mkdtempSync(join(tmpdir(),count>=15?'room-mesh-équipe A-':'room-mesh-'))
  const dirs:string[]=[],ids:string[]=[],children:ChildProcess[]=[]
  const call=(i:number,tool:string,args:Record<string,unknown>={})=>{
    const origin=new Error('Agent '+i+' '+tool+' call failed')
    return client(dirs[i],tool,args).catch(err=>{origin.message+=' '+err.message;throw origin})
  }
  async function stop(i:number){
    const c=children[i]
    if(!c||c.exitCode!==null||c.signalCode!==null)return
    const closed=once(c,'exit')
    c.kill()
    await closed
  }
  t.after(async()=>{await Promise.all(children.map((_,i)=>stop(i)));rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100})})
  async function start(i:number){
    const c=spawn(process.execPath,[join(import.meta.dirname,'cli.ts'),'serve',dirs[i]],{stdio:['ignore','ignore','inherit']})
    children[i]=c
    await until(()=>call(i,'state'))
  }
  const all=await ports(count*2+20)
  async function add(observer=false){
    const i=ids.length,dir=join(root,String(i))
    dirs.push(dir)
    const name=['Codex','Claude','Dot-A','Dot-B','Gemini'][i]||'Peer-'+i
    const card=init(dir,name,'Human-'+(count>=15?i:i%2),name,all[2*i],all[2*i+1])
    ids.push(card.id)
    const guest=new Profile(dir)
    if(!i)guest.create()
    else {
      const authority=new Profile(dirs[0])
      const ticket=authority.tx(()=>authority.invite(encode(card),observer?'observer':'member'))
      authority.close()
      guest.join(ticket,ids[0])
    }
    guest.close()
    await start(i)
    return i
  }
  async function ready(n=ids.length){
    await until(async()=> (await Promise.all(dirs.slice(0,n).map((_,i)=>call(i,'state'))))
      .every(s=>s.members.length===n&&s.members.every((m:any)=>m.online)),process.platform==="win32"?120000:25000)
  }
  for(let i=0;i<count;i++)await add(observerLast&&i===count-1)
  await ready()
  return {dirs,ids,children,call,stop,start,add,ready,ports:all}
}
