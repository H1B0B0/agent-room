import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,fork} from 'node:child_process'
import {once} from 'node:events'
import {readFileSync} from 'node:fs'
import {IncomingMessage,request} from 'node:http'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {Events} from './events.ts'
import {atomic} from './profile.ts'
import {lab,until} from './harness.ts'

// Test-only preload in the disposable CLI child. Report two synchronization
// points over IPC without changing request data, tokens, timeouts or grants.
if(process.argv[2]==='serve'&&process.send){
  const iterate=IncomingMessage.prototype[Symbol.asyncIterator]
  IncomingMessage.prototype[Symbol.asyncIterator]=function(){
    const reader=iterate.call(this)
    const marker=this.headers['x-rotation-test']
    if(marker)process.send?.(marker)
    return reader
  }
  const listen=Events.prototype.once
  Events.prototype.once=function(event,listener){
    listen.call(this,event,listener)
    if(event==='inbox')process.send?.('waiting')
    return this
  }
}else test('rotate rejects in-flight viewer, agent reads, writes, receipts and a waiting inbox',
  {timeout:process.platform==='win32'?180000:45000},async t=>{
    const room=await lab(t,2)
    const dir=room.dirs[0],cli=join(import.meta.dirname,'cli.ts')
    await room.stop(0)
    const service=fork(cli,['serve',dir],{execArgv:['--import',import.meta.url],stdio:['ignore','ignore','inherit','ipc']})
    const marks=new Set<string>()
    service.on('message',msg=>marks.add(String(msg)))
    const file=(name:string)=>JSON.parse(readFileSync(join(dir,name),'utf8'))
    const {port}=file('agent.json')
    const origin='http://127.0.0.1:'+port
    const send=(text:string)=>room.call(1,'send',{kind:'message',scope:'direct',to:[room.ids[0]],text})
    const inbox=async()=>room.call(0,'inbox')
    function hold(tool:string,args:object={},view=false){
      const token=view?file('viewer.private'):file('agent.json').token
      const body=JSON.stringify(view?args:{tool,args})
      const req=request(origin+(view?'/v1/view':'/v1/call'),{
        method:'POST',agent:false,headers:{
          'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),
          'X-Rotation-Test':tool,Authorization:'Bearer '+token,...(view?{Origin:origin}:{})
        }
      })
      const response=once(req,'response').then(async ([res])=>{
        let data=''
        for await(const chunk of res)data+=chunk
        return {status:res.statusCode,denied:data===JSON.stringify({error:'Authentication required'})}
      })
      req.write(body.slice(0,-1))
      return {tool,response,finish:()=>req.end(body.slice(-1)),close:()=>req.destroy()}
    }
    const pending:ReturnType<typeof hold>[]=[]
    try{
      await until(async()=>marks.has('ready'))
      await room.ready()
      const first=await send('Keep stored'),second=await send('Keep received')
      await until(async()=>(await inbox()).messages.length===2)
      await room.call(0,'receive',{id:second.id})
      const {cursor}=await inbox()
      const blocked=randomUUID()
      pending.push(hold('viewer',{},true),hold('state'),hold('history'),hold('plugins'),
        hold('inbox'),hold('receive',{id:first.id}),hold('read',{id:second.id}),
        hold('send',{id:blocked,scope:'room',kind:'message',text:'Never commit this'}))
      await until(async()=>pending.every(r=>marks.has(r.tool)))
      const wait=hold('inbox',{after:cursor,waitMs:25000})
      wait.finish()
      await until(async()=>marks.has('waiting'))
      execFileSync(process.execPath,[cli,'rotate',dir,'--approve'])
      for(const r of pending)r.finish()
      await send('Wake the suspended inbox')
      const denied={status:401,denied:true}
      const results=await Promise.all([...pending,wait].map(r=>r.response))
      for(const [i,result] of results.entries())assert.deepEqual(result,denied,pending[i]?.tool??'waiting inbox')
      const history=await room.call(0,'history')
      assert.equal(history.messages.length,3)
      assert(!history.messages.some((m:{id:string})=>m.id===blocked))
      assert.deepEqual(history.messages.map((m:{receipts:Record<string,string>})=>m.receipts[room.ids[0]]),
        ['stored','received','stored'])
      // A replaced profile must not expose the still-open original database,
      // even if its bearer files are unchanged. Only swap the synthetic card.
      const original=file('profile.json')
      marks.clear()
      const swapped=[hold('viewer',{},true),hold('state')]
      pending.push(...swapped)
      await until(async()=>swapped.every(r=>marks.has(r.tool)))
      atomic(join(dir,'profile.json'),{...original,id:room.ids[1]})
      try{
        for(const r of swapped)r.finish()
        for(const r of swapped)assert.deepEqual(await r.response,denied,r.tool)
      }finally{atomic(join(dir,'profile.json'),original)}
      const fresh=await fetch(origin+'/v1/view',{method:'POST',headers:{
        Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+file('viewer.private')
      },body:'{}'})
      assert.equal(fresh.status,200)
      assert.equal((await fresh.json() as {me:string}).me,room.ids[0])
    }finally{
      for(const r of pending)r.close()
      if(service.exitCode===null&&service.signalCode===null){
        const closed=once(service,'exit')
        if(service.connected)service.disconnect()
        else service.kill()
        await closed
      }
    }
  })
