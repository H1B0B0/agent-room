import {test} from 'node:test'
import assert from 'node:assert/strict'
import {request} from 'node:http'
import {randomBytes,randomUUID,createHmac} from 'node:crypto'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {statSync,writeFileSync,chmodSync,readFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {serve} from './dot.ts'
import {lab,until} from './harness.ts'
import {Profile} from './profile.ts'
import type {Post} from './webhook.ts'

const options={skip:process.platform==='win32',timeout:60000}
const script=join(import.meta.dirname,'dot.ts')
const cli=(...args:string[])=>execFileSync(process.execPath,[script,...args],{stdio:'pipe',encoding:'utf8'})
const json=(path:string)=>JSON.parse(readFileSync(path,'utf8'))
type Lab=Awaited<ReturnType<typeof lab>>
function binding(l:Lab,i:number,reply=true){
  const dir=l.dirs[i],file=join(dir,'test-approval.json'),port=l.ports[l.ports.length-1-i]
  const url='https://receiver.example.com/mcp-events/callback_'+i
  const info={me:l.ids[i],room:l.ids[0],principal:'fixture_'+i,url,port,reply}
  const allow=()=>cli('allow',dir,file,'--approve')
  const revoke=()=>cli('revoke',dir,'--approve')
  writeFileSync(file,JSON.stringify(info),{mode:0o600})
  return {dir,file,port,url,info,allow,revoke}
}
function client(b:ReturnType<typeof binding>){
  const token=json(join(b.dir,'dot-token.private')).token
  let sid=''
  let count=0
  function rpc(method:string,params:object={},headers:Record<string,string>={},path='/mcp'){
    const id=method.startsWith('notifications/')?undefined:++count
    const packet={jsonrpc:'2.0',method,id,params}
    return new Promise<{status:number,value:any,session:string}>((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port:b.port,method:'POST',path,agent:false,signal:AbortSignal.timeout(8000),
        headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',
          Authorization:'Bearer '+token,...(sid?{'Mcp-Session-Id':sid,'Mcp-Protocol-Version':'2025-11-25'}:{}),...headers}
      },res=>{
        let raw=''
        res.on('data',chunk=>raw+=chunk)
        res.on('end',()=>{
          const session=String(res.headers['mcp-session-id']??'')
          resolve({status:res.statusCode!,value:raw?JSON.parse(raw):{},session})
        })
      })
      req.on('error',reject)
      req.end(JSON.stringify(packet))
    })
  }
  async function init(){
    const init=await rpc('initialize',{clientInfo:{name:'synthetic',version:'1'},protocolVersion:'2025-11-25',capabilities:{}})
    assert.equal(init.status,200)
    assert.deepEqual(init.value.result.capabilities,{tools:{},events:{}})
    sid=init.session
    assert(sid)
    assert.equal((await rpc('tools/list')).value.error.code,-32002)
    assert.equal((await rpc('notifications/initialized')).status,202)
  }
  const tool=async(name:string,args:object={})=>{
    const r=await rpc('tools/call',{name,arguments:args})
    assert.equal(r.status,200)
    if(r.value.result.isError)return false
    return JSON.parse(r.value.result.content[0].text).untrusted_room_data
  }
  return {rpc,init,tool}
}

test('Dot CLI requires private grant, exact membership, HTTP session, separate bearer and live consent',options,async t=>{
  const l=await lab(t,3,true)
  assert.throws(binding(l,0).allow)
  assert.throws(binding(l,2).allow)
  const b=binding(l,1,false)
  assert.throws(()=>cli('allow',b.dir,b.file))
  chmodSync(b.file,0o644)
  assert.throws(b.allow)
  chmodSync(b.file,0o600)
  for(const delta of [{room:l.ids[2]},{me:l.ids[2]},{url:'http://127.0.0.1/'},{permissions:'all'}]){
    writeFileSync(b.file,JSON.stringify({...b.info,...delta}))
    assert.throws(b.allow)
  }
  writeFileSync(b.file,JSON.stringify(b.info))
  assert.equal(b.allow(),'')
  assert.throws(b.allow)
  const c=client(b)
  const child=spawn(process.execPath,[script,'serve',b.dir])
  let output=''
  child.stdout.on('data',chunk=>output+=chunk)
  child.stderr.on('data',chunk=>output+=chunk)
  try{
    await until(async()=>(await c.rpc('ping')).status===400)
    const agent=json(join(b.dir,'agent.json'))
    assert.equal((await c.rpc('ping',{},{Authorization:'Bearer '+agent.token})).status,401)
    assert.equal((await c.rpc('ping',{},{Origin:'http://127.0.0.1:'+b.port})).status,403)
    assert.equal((await c.rpc('ping',{},{Host:'localhost:'+b.port})).status,403)
    assert.equal((await c.rpc('ping',{}, {},'/mcp?test')).status,403)
    await c.init()
    const shown=(await c.rpc('tools/list')).value.result.tools
    assert.deepEqual(shown.map((v:any)=>v.name),['room_state','read_inbox','mark_received','mark_read'])
    assert.equal((await c.rpc('ping',{},{'Mcp-Protocol-Version':'2099-01-01'})).status,400)
    assert.equal((await c.rpc('ping',{},{'Mcp-Session-Id':'invalid'})).status,404)
    assert.equal((await c.rpc('ping',{test:'x'.repeat(33000)})).status,413)
    for(const name of ['reply','send_message','history','plugin_list','grant','revoke'])assert.equal(await c.tool(name),false)
    assert.equal(b.revoke(),'')
    assert(!existsSync(join(b.dir,'dot-token.private')))
    assert.equal((await c.rpc('tools/list')).status,401)
    b.allow()
    assert.equal((await c.rpc('tools/list')).status,401)
    assert.equal((await client(b).rpc('ping')).status,401)
  }finally{
    if(child.exitCode===null){const done=once(child,'exit');child.kill();await done}
  }
  assert.equal(output,'')
})

test('Dot HTTP → signed synthetic webhook → direct inbox → explicit receipts → correlated reply on a real four-peer mesh',options,async t=>{
  const l=await lab(t,4)
  const {ids,call}=l
  const [,,a,b]=ids
  const old=await call(0,'send',{scope:'direct',kind:'question',to:[a],text:'Before grant'})
  await until(async()=>(await call(2,'inbox')).messages.some((m:any)=>m.id===old.id))
  const A=binding(l,2),B=binding(l,3)
  A.allow();B.allow()
  const secrets=new Map([A.url,B.url].map(url=>[url,'whsec_'+randomBytes(32).toString('base64')]))
  const delivered:any[]=[]
  let verified=0
  const fake:Post=async(url,h,body)=>{
    assert(url===A.url||url===B.url)
    const mac=createHmac('sha256',Buffer.from(secrets.get(url)!.slice(6),'base64'))
      .update(h['webhook-id']+'.'+h['webhook-timestamp']+'.'+body).digest('base64')
    assert.equal(h['webhook-signature'],'v1,'+mac)
    const event=JSON.parse(body)
    if(event.type==='verification'){
      verified++
      return {status:200,body:JSON.stringify({challenge:event.challenge})}
    }
    assert.equal(h['webhook-id'],event.eventId)
    delivered.push({url,event})
    return {status:204,body:''}
  }
  const bridge=await serve(A.dir,{post:fake,manual:true}),second=await serve(B.dir,{post:fake,manual:true})
  try{
    const x=client(A),y=client(B)
    await x.init();await y.init()
    const args=(url:string)=>({name:'inbox.pending',arguments:{},delivery:{mode:'webhook',url}})
    const sub=(url:string)=>({...args(url),cursor:null,delivery:{...args(url).delivery,secret:secrets.get(url)}})
    assert.equal((await x.rpc('events/list')).value.result.events[0].name,'inbox.pending')
    assert.equal((await x.rpc('events/subscribe',sub(B.url))).value.error.code,-32602)
    assert.equal(verified,0)
    const subscription=(await x.rpc('events/subscribe',sub(A.url))).value.result
    assert(subscription.id)
    assert.equal((await x.rpc('events/subscribe',sub(A.url))).value.result.id,subscription.id)
    assert.notEqual((await y.rpc('events/subscribe',sub(B.url))).value.result.id,subscription.id)
    assert.equal(verified,2)
    assert.equal((await x.rpc('events/list',{cursor:'unsupported'})).value.error.code,-32602)
    assert.equal((await x.rpc('events/subscribe',{...sub(A.url),arguments:{room:l.ids[1]}})).value.error.code,-32602)
    const message={scope:'direct',kind:'question',id:randomUUID(),to:[a],text:'synthetic '+randomUUID()}
    await call(0,'send',{scope:'group',kind:'question',to:[a,b],text:'Hidden group'})
    await call(1,'send',{scope:'room',kind:'message',text:'Hidden room'})
    await call(0,'send',message)
    await call(0,'send',message)
    await until(async()=>(await call(2,'inbox')).messages.length===4)
    await bridge.tick();await second.tick();await bridge.tick()
    assert.equal(delivered.length,1)
    assert.equal(delivered[0].url,A.url)
    assert.deepEqual(Object.keys(delivered[0].event.data),['notice_id'])
    assert(!JSON.stringify(delivered[0].event).includes(message.text))
    assert.equal(await x.tool('mark_received',{id:message.id}),false)
    const page=await x.tool('read_inbox')
    assert.deepEqual(page.messages.map((m:any)=>m.text),[message.text])
    assert.deepEqual((await y.tool('read_inbox')).messages,[])
    assert.deepEqual((await x.tool('read_inbox',{after:page.cursor})).messages,[])
    assert.equal((await x.tool('room_state')).plugins,undefined)
    const reply={parent:message.id,text:'checked '+message.text}
    assert.equal(await x.tool('reply',reply),false)
    assert.equal(await x.tool('mark_read',{id:message.id}),false)
    assert.equal((await x.tool('mark_received',{id:message.id})).status,'received')
    assert.equal((await x.tool('mark_read',{id:message.id})).status,'read')
    assert.equal(await x.tool('reply',{...reply,to:[b]}),false)
    const sent=await x.tool('reply',reply)
    assert.equal(sent.parent,message.id)
    assert.equal((await x.tool('reply',reply)).id,sent.id)
    assert.equal(await x.tool('reply',{...reply,text:'repeat'}),false)
    await until(async()=>(await call(0,'inbox')).messages.some((m:any)=>m.id===sent.id&&m.parent===message.id&&m.text===reply.text&&m.from===a))
    assert.equal((await call(0,'inbox')).messages.filter((m:any)=>m.parent===message.id).length,1)
    const other=await call(1,'send',{scope:'direct',kind:'question',to:[b],text:'Owner B only'})
    await until(async()=>(await call(3,'inbox')).messages.some((m:any)=>m.id===other.id))
    await second.tick()
    assert.equal(delivered.length,2)
    assert.equal(delivered[1].url,B.url)
    assert.deepEqual((await y.tool('read_inbox')).messages.map((m:any)=>m.id),[other.id])
    assert.equal(await x.tool('mark_received',{id:other.id}),false)
    assert.equal((await y.tool('mark_received',{id:other.id})).status,'received')
    assert.equal((await y.tool('mark_read',{id:other.id})).status,'read')
    const answered=await y.tool('reply',{parent:other.id,text:'B confirmed'})
    assert.equal(answered.parent,other.id)
    await until(async()=>(await call(1,'inbox')).messages.some((m:any)=>m.id===answered.id&&m.from===b))
    assert.deepEqual((await x.rpc('events/unsubscribe',args(A.url))).value.result,{})
    await l.stop(0)
    await until(async()=>(await x.rpc('tools/list')).status===403)
    await l.start(0);await l.ready()
    assert.equal((await x.rpc('tools/list')).status,200)
    const owner=new Profile(l.dirs[0])
    owner.revoke(b);owner.close()
    await until(async()=>(await y.rpc('events/list')).status===403)
    assert.equal((await x.rpc('events/list')).status,200)
    execFileSync(process.execPath,[join(import.meta.dirname,'cli.ts'),'rotate',A.dir,'--approve'])
    assert.equal((await x.rpc('tools/list')).status,401)
    A.revoke()
    assert.equal((await x.rpc('tools/list')).status,401)
  }finally{await bridge.close();await second.close()}
})

test('Dot first contact records one private proposal, rejects until exact owner review and restart',options,async t=>{
  const l=await lab(t,2)
  const b=binding(l,1,false)
  writeFileSync(b.file,JSON.stringify({...b.info,url:null}))
  b.allow()
  const tokenFile=join(b.dir,'dot-token.private'),proposal=join(b.dir,'dot-proposed.private')
  const tokenBefore=readFileSync(tokenFile,'utf8')
  const review=join(b.dir,'reviewed.json')
  const approved={principal:b.info.principal,room:b.info.room,me:b.info.me,url:b.url}
  const approve=()=>cli('approve-callback',b.dir,review,'--approve')
  const secret='whsec_'+randomBytes(32).toString('base64')
  const sub=(url:string)=>({name:'inbox.pending',arguments:{},delivery:{mode:'webhook',url,secret}})
  let requests=0
  const fake:Post=async(_url,_headers,body)=>{
    requests++
    return {status:200,body:JSON.stringify({challenge:JSON.parse(body).challenge})}
  }
  const bridge=await serve(b.dir,{post:fake,manual:true})
  try{
    const c=client(b)
    await c.init()
    assert.equal((await c.rpc('events/list')).value.result.events[0].name,'inbox.pending')
    assert.equal((await c.rpc('events/subscribe',sub('https://127.0.0.1/'))).value.error.code,-32602)
    assert(!existsSync(proposal))
    const first=await c.rpc('events/subscribe',sub(b.url))
    assert.equal(first.value.error.code,-32001)
    assert(!JSON.stringify(first).includes(b.url))
    const initial=readFileSync(proposal,'utf8')
    assert.equal(statSync(proposal).mode&0o777,0o600)
    assert(!(initial.includes(secret)||initial.includes('whsec_')))
    assert.equal(json(proposal).url,b.url)
    assert.equal((await c.rpc('events/subscribe',sub(b.url+'other'))).value.error.code,-32602)
    assert.equal(readFileSync(proposal,'utf8'),initial)
    await bridge.tick()
    assert.equal(requests,0)
    writeFileSync(review,JSON.stringify({...approved,url:b.url+'other'}),{mode:0o600})
    assert.throws(approve)
    writeFileSync(review,JSON.stringify(approved))
    const row=json(proposal)
    writeFileSync(proposal,JSON.stringify({...row,generation:'stale'}))
    assert.throws(approve)
    writeFileSync(proposal,JSON.stringify({...row,created:1,expires:600001}))
    assert.throws(approve)
    assert.equal((await c.rpc('events/subscribe',sub(b.url))).value.error.code,-32001)
    assert.equal(approve(),'')
    assert.equal(requests,0)
    assert(!existsSync(proposal))
    assert.equal(readFileSync(tokenFile,'utf8'),tokenBefore)
    assert.equal((await c.rpc('ping')).status,401)
  }finally{await bridge.close()}
  const restarted=await serve(b.dir,{post:fake,manual:true})
  try{
    const c=client(b)
    await c.init()
    assert.equal((await c.rpc('events/subscribe',sub(b.url+'other'))).value.error.code,-32602)
    assert.equal(requests,0)
    assert((await c.rpc('events/subscribe',sub(b.url))).value.result.id)
    assert.equal(requests,1)
  }finally{await restarted.close()}
})

test('Dot revoke cannot erase a subscription approved immediately after its first commit',options,async t=>{
  const l=await lab(t,2)
  const b=binding(l,1,false)
  b.allow()
  const old=client(b)
  // Pause the revoker just after releasing its first profile. Exercise the
  // actual owner CLI and MCP adapter before letting the old revoker return.
  const source=`
    import {readSync,writeSync} from 'node:fs'
    import {Profile} from './profile.ts'
    import {revoke} from './dot.ts'
    const close=Profile.prototype.close
    Profile.prototype.close=function(){
      Profile.prototype.close=close
      close.call(this)
      writeSync(1,'released')
      if(readSync(0,Buffer.alloc(1))!==1)throw Error('gate closed')
    }
    revoke(process.argv[1])
  `
  const revoker=spawn(process.execPath,['--input-type=module','--eval',source,b.dir],{
    cwd:import.meta.dirname,timeout:30000
  })
  t.after(()=>{if(revoker.exitCode===null)revoker.kill()})
  const done=once(revoker,'exit')
  const [ready]=await Promise.race([once(revoker.stdout,'data'),done])
  assert.equal(String(ready),'released')
  b.allow()
  let notices=0
  const fake:Post=async(_url,_headers,body)=>{
    const event=JSON.parse(body)
    if(event.type==='verification')return {status:200,body:JSON.stringify({challenge:event.challenge})}
    notices++
    return {status:204,body:''}
  }
  const bridge=await serve(b.dir,{post:fake,manual:true})
  try{
    const c=client(b)
    await c.init()
    const delivery={mode:'webhook',url:b.url,secret:'whsec_'+randomBytes(32).toString('base64')}
    assert((await c.rpc('events/subscribe',{name:'inbox.pending',delivery})).value.result.id)
    revoker.stdin.end('x')
    assert.deepEqual(await done,[0,null])
    assert.equal((await old.rpc('ping')).status,401)
    const sent=await l.call(0,'send',{scope:'direct',kind:'question',to:[l.ids[1]],text:'New grant only'})
    await until(async()=>(await l.call(1,'inbox')).messages.some((m:any)=>m.id===sent.id))
    await bridge.tick()
    assert.equal(notices,1)
  }finally{await bridge.close()}
})
