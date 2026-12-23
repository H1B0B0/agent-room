import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {openDB} from '../store.mjs'
import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'

export {assert, sleep}
export const room='lab/private'
export async function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),'agent-room-'))
  const db=openDB(dir)
  let child
  const env={PATH:process.env.PATH,HOME:dir,ROOM_DIR:dir,HOST:'127.0.0.1',PORT:'0'}
  const ctx={dir,env,db}
  async function stop() {
    if(child?.exitCode===null && !child.signalCode) {child.kill();await once(child,'exit')}
  }
  ctx.restart=async()=>{
    await stop()
    child=spawn(process.execPath,['server.mjs'],{env,stdio:['ignore','pipe','inherit']})
    const [data]=await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw Error('server startup')})])
    ctx.url='http://127.0.0.1:'+String(data).trim().split(' ').at(-1)
  }
  t.after(async()=>{await stop();db.db.close();rmSync(dir,{recursive:true,force:true})})
  await ctx.restart()
  ctx.http=async(token,path,body,status=200)=>{
    const res=await fetch(ctx.url+path,{method:body?'POST':'GET',signal:AbortSignal.timeout(8000),
      headers:{Connection:'close','Content-Type':'application/json',Authorization:'Bearer '+token},body:body?JSON.stringify(body):undefined})
    const data=await res.json()
    assert.equal(res.status,status,data.error||'unexpected response')
    return data
  }
  ctx.user=token=>{
    const f=(op,b={},status=200,nonce=randomUUID())=>ctx.http(token,'/act',{op,...b,nonce},status)
    f.get=(path='/state',status)=>ctx.http(token,path,null,status)
    f.token=token
    return f
  }
  ctx.join=async(name,role='agent',caps=[],space=room)=>{
    const code=db.invite(space,name,role,caps)
    const {token}=await ctx.http('','/join',{code},201)
    return ctx.user(token)
  }
  return ctx
}
