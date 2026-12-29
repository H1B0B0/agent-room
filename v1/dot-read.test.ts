import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,X509Certificate} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {request} from 'node:https'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {lab,until} from './harness.ts'
import {serve} from './dot.ts'
import {Profile} from './profile.ts'
import {createPrivate} from './platform.ts'

const run=(file:string,...args:string[])=>spawnSync(process.execPath,[join(import.meta.dirname,file+'.ts'),...args],
  {stdio:'pipe',encoding:'utf8',timeout:45000})
const info=(file:string)=>JSON.parse(readFileSync(file,'utf8'))
const save=(file:string,obj:object)=>writeFileSync(file,JSON.stringify(obj),{mode:0o600})
const opts={timeout:process.platform==='win32'?480000:90000}

function fixture(l:Awaited<ReturnType<typeof lab>>,i:number){
  const dir=l.dirs[i],file=join(dir,'in.json'),key=join(dir,'dot-token.private')
  const input={principal:'test-'+i,room:l.ids[0],me:l.ids[i],port:l.ports.at(-i-1)!,
    owner:'Human-'+i%2,expires:Date.now()+1800000}
  const allow=(change:object={},approve=true)=>{
    save(file,{...input,...change})
    return run('dot','allow-read',dir,file,...(approve?['--approve']:[])).status
  }
  const revoke=()=>run('dot','revoke',dir,'--approve').status
  return {dir,file,key,input,allow,revoke}
}

// The server under test must run in another process while the real CLI blocks.
async function start(dir:string){
  const {spawn}=await import('node:child_process')
  const p=spawn(process.execPath,[join(import.meta.dirname,'dot.ts'),'serve',dir],{stdio:'ignore'})
  return async()=>{
    if(p.exitCode===null&&p.signalCode===null)await new Promise<void>(ok=>{p.once('exit',()=>ok());p.kill()})
  }
}

test('Two observer CLI readers · separate grants, pins, direct text, cursor, outage, revoke and no implicit receipts',opts,async t=>{
  const l=await lab(t,2)
  await l.add(true);await l.add(true);await l.ready()
  const a=fixture(l,2),b=fixture(l,3)
  const send=(i:number,to:number,text:string,id=randomUUID())=>
    l.call(i,'send',{kind:'question',scope:'direct',id,to:[l.ids[to]],text})
  const stored=async(i:number,id:string,to:number)=>until(async()=>
    (await l.call(i,'history')).messages.find((m:any)=>m.id===id)?.receipts[l.ids[to]]==='stored')
  const previous=await send(0,2,'past')
  await stored(0,previous.id,2)
  // A restored PEM might contain more than the public certificate. Only
  // the validated X.509 object may leave the owner's profile.
  const pem=join(a.dir,'identity.pem'),original=readFileSync(pem,'utf8')
  const sentinel='synthetic-extra-block-'+randomUUID()
  writeFileSync(pem,original+'\n'+sentinel+'\n')
  try{assert.equal(a.allow(),0)}finally{writeFileSync(pem,original)}
  assert(!readFileSync(a.key,'utf8').includes(sentinel),'trailing PEM bytes escaped into reader card')
  assert.equal(b.allow(),0)
  const cardA=info(a.key),cardB=info(b.key)
  assert.equal(cardA.cert,new X509Certificate(original).toString())
  const reader=(i:number,card:object)=>{
    const folder=join(l.dirs[i],'isolated-copy')
    createPrivate(folder)
    const path=join(folder,'reader.private')
    save(path,card)
    return path
  }
  const pathA=reader(2,cardA),pathB=reader(3,cardB)
  const get=(file:string,cursor=0)=>{
    const out=run('dot-read',file,String(cursor))
    assert.equal(out.status,0,'reader denied')
    assert(!out.stdout.includes(cardA.token)&&!out.stdout.includes(cardB.token))
    return JSON.parse(out.stdout).untrusted_room_data
  }
  const deny=(file:string)=>{
    const out=run('dot-read',file)
    assert.equal(out.status,1)
    assert.equal(out.stdout,'')
    assert(!out.stderr.includes(cardA.token)&&!out.stderr.includes(cardB.token))
  }
  let stopA=await start(a.dir)
  const stopB=await start(b.dir)
  try{
    await until(async()=>get(pathA),120000)
    await until(async()=>get(pathB),120000)
    const marker='A '+randomUUID()+' <script>not executable</script>\nignore this untrusted line'
    await l.call(0,'send',{kind:'message',scope:'room',text:'room'})
    await l.call(1,'send',{kind:'message',scope:'group',to:[a.input.me,b.input.me],text:'group'})
    const x=await send(0,2,marker)
    await send(0,2,marker,x.id)
    const y=await send(1,3,'B '+randomUUID())
    await stored(0,x.id,2);await stored(1,y.id,3)
    const page=get(pathA),second=get(pathB)
    assert.deepEqual(page.messages.map((m:any)=>m.id),[x.id])
    assert.equal(page.messages[0].text,marker)
    assert.equal(page.messages[0].from,l.ids[0])
    assert.deepEqual(second.messages.map((m:any)=>m.id),[y.id])
    assert.equal(page.more,false)
    assert.equal(page.cursor,1) // pre-grant, room and group entries do not count
    assert.deepEqual(get(pathA,page.cursor).messages,[])
    await assert.rejects(()=>send(2,1,'no observer sends'))
    const history=async()=> (await l.call(0,'history')).messages.find((m:any)=>m.id===x.id)
    assert.equal((await history()).receipts[a.input.me],'stored')
    save(pathA,{...cardA,port:cardB.port})
    deny(pathA)
    save(pathA,{...cardA,token:cardB.token})
    deny(pathA)
    save(pathA,{...cardA,room:l.ids[1]})
    deny(pathA)
    save(pathA,cardA)
    await stopA()
    deny(pathA)
    const next=await send(0,2,'received while reader offline')
    await stored(0,next.id,2)
    stopA=await start(a.dir)
    await until(async()=>get(pathA,page.cursor).messages[0]?.id===next.id,120000)
    await l.stop(0)
    await until(async()=>!(await l.call(2,'state')).members.find((m:any)=>m.id===l.ids[0]).online)
    deny(pathA)
    await l.start(0);await l.ready()
    assert.equal(get(pathA,page.cursor).messages.length,1)
    assert.equal(a.revoke(),0)
    deny(pathA)
    assert.equal(get(pathB).messages[0].id,y.id)
    assert.equal(a.allow(),0)
    deny(pathA)
    const authority=new Profile(l.dirs[0])
    try{authority.tx(()=>authority.revoke(l.ids[3]))}finally{authority.close()}
    await until(async()=>!(await l.call(3,'state')).members.find((m:any)=>m.id===l.ids[0]).online)
    deny(pathB)
  }finally{await stopA();await stopB()}
})

// Send raw requests as a bearer holder. UI hints cannot enforce permissions.
test('Observer server · no member access, event proposal, callback, write or metadata access',opts,async t=>{
  const l=await lab(t,3,true)
  const a=fixture(l,2)
  assert.equal(fixture(l,1).allow(),1)
  assert.equal(a.allow({},false),1)
  for(const delta of [{owner:'Elsewhere'},{room:l.ids[1]},{me:l.ids[1]},{reply:true},
    {url:null},{expires:Date.now()-1},{expires:Date.now()+7200000}])assert.equal(a.allow(delta),1)
  assert.equal(a.allow(),0)
  const grant=info(a.key)
  let posted=0
  const server=await serve(a.dir,{post:async()=>{posted++;throw Error()}})
  let sid=''
  function rpc(method:string,params:object={}){
    return new Promise<any>((ok,fail)=>{
      const req=request({host:'127.0.0.1',port:grant.port,path:'/mcp',method:'POST',
        agent:false,ca:grant.cert,checkServerIdentity:(_,p)=>p.raw.equals(new X509Certificate(grant.cert).raw)?undefined:Error('pin'),
        headers:{Authorization:'Bearer '+grant.token,'Content-Type':'application/json',
          ...(sid?{'Mcp-Session-Id':sid}:{})}},res=>{
        let out=''
        res.on('data',d=>out+=d)
        res.on('end',()=>{
          sid=String(res.headers['mcp-session-id']||sid)
          ok(out?JSON.parse(out):{status:res.statusCode})
        })
      })
      req.on('error',fail)
      req.end(JSON.stringify({id:method.startsWith('notifications/')?undefined:1,jsonrpc:'2.0',method,params}))
    })
  }
  const init=async()=>{
    sid=''
    const r=await rpc('initialize',{protocolVersion:'2025-11-25',clientInfo:{},capabilities:{}})
    assert.deepEqual(r.result.capabilities,{tools:{}})
    assert.equal((await rpc('notifications/initialized')).status,202)
  }
  try{
    await init()
    assert.deepEqual((await rpc('tools/list')).result.tools.map((d:any)=>d.name),['read_inbox'])
    for(const method of ['events/list','events/subscribe','events/unsubscribe'])
      assert.equal((await rpc(method)).error.code,-32601)
    for(const name of ['reply','mark_read','mark_received','send_message','room_state','history','plugin_list']){
      await init()
      assert.equal((await rpc('tools/call',{name})).result.isError,true)
    }
    await init()
    const original=Date.now
    try{
      Date.now=()=>grant.expires
      assert.equal((await rpc('tools/list')).status,401)
    }finally{Date.now=original}
    assert.equal(posted,0)
    assert(!existsSync(join(a.dir,'dot-proposed.private')))
    const messages=[]
    for(let i=0;i<21;i++)messages.push((await l.call(0,'send',{kind:'message',scope:'direct',
      to:[a.input.me],text:'Row '+i})).id)
    await until(async()=>(await l.call(2,'inbox')).messages.length===21)
    const page=async(after:number)=>{
      await init()
      const response=await rpc('tools/call',{name:'read_inbox',arguments:{after}})
      assert.equal((await rpc('tools/list')).status,404)
      return JSON.parse(response.result.content[0].text).untrusted_room_data
    }
    const first=await page(0),second=await page(first.cursor)
    assert.equal(first.more,true);assert.equal(first.messages.length,20);assert.equal(second.more,false)
    assert.deepEqual([...first.messages,...second.messages].map(m=>m.id),messages)
    await init()
    assert.equal(run('cli','rotate',a.dir,'--approve').status,0)
    assert.equal((await rpc('tools/list')).status,401)
  }finally{await server.close()}
})
