import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {join} from 'node:path'
import {lab,until} from './harness.ts'
import {Profile} from './profile.ts'
import {stamp} from './coord.ts'
import {Events,wire} from './events.ts'
import {initial,path} from './world.ts'

const options={timeout:process.platform==='win32'?180000:60000}
function cli(...args:string[]){
  const out=execFileSync(process.execPath,[join(import.meta.dirname,'cli.ts'),...args],{encoding:'utf8',stdio:'pipe'}).trim()
  return out==='ok'?out:JSON.parse(out)
}
const move=(room:string,x:number,y:number,revision:number)=>({
  kind:'move',scope:'room',text:'Synthetic room transition',id:randomUUID(),data:{room,x,y,revision}
})
async function mcp(dir:string,readOnly:boolean,args:object){
  const child=spawn(process.execPath,[join(import.meta.dirname,'mcp.ts'),'--profile',dir,...(readOnly?['--read-only']:[])])
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  const next=async()=>{
    const line=await lines.next()
    if(line.done)throw Error('MCP closed before sending its response')
    return JSON.parse(line.value)
  }
  const send=(method:string,params:object,id?:number)=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n')
  try{
    send('initialize',{clientInfo:{name:'world-test',version:'1'},capabilities:{},protocolVersion:'2025-11-25'},1)
    assert.match((await next()).result.instructions,/moveId/)
    send('notifications/initialized',{})
    send('tools/call',{name:'send_message',arguments:args},2)
    return await next()
  }finally{child.stdin.end();child.kill()}
}

test('World CLI, reviewed movement, gates, authority revocation and restart on four TLS peers',options,async t=>{
  const {call,ids,dirs,ready,start,stop,add}=await lab(t,4,true)
  const state=(i:number)=>call(i,'state')
  const send=(i:number,a:object)=>call(i,'send',{...a})
  const edit=(i:number,...args:string[])=>cli('layout',dirs[i],...args,'--approve')
  const all=async(field:(s:any)=>boolean)=>until(async()=>(await Promise.all(dirs.map((_,i)=>state(i)))).every(field))
  const at=(who:number,id:string)=>all(s=>s.profiles[ids[who]]?.moveId===id)
  const revision=(n:number)=>all(s=>s.layout.revision===n)
  const publicMove={kind:'move',scope:'room',text:'Test location'}
  assert.deepEqual(cli('layout',dirs[0]),initial())
  const s0=await state(0)
  assert.deepEqual([s0.profiles[ids[0]].x,s0.profiles[ids[0]].y],[1,3])
  const target={room:'review' as const,x:1,y:3}
  const source={room:'lobby' as const,x:1,y:3}
  const firstPath=path(s0.layout,source,target)
  assert(firstPath.some(tile=>tile.y!==3))
  assert.deepEqual(firstPath.slice(-3,-1),[{room:'lobby',x:7,y:3},{room:'review',x:0,y:3}])
  const request=move('review',1,3,1)
  assert.equal((await mcp(dirs[0],true,request)).error.code,-32602)
  await assert.rejects(call(0,'layout',{open:false}))
  await assert.rejects(send(3,request))
  await assert.rejects(send(0,{...request,from:ids[1]}))
  await assert.rejects(send(1,{...request,data:{...request.data,target:ids[2]}}))
  await assert.rejects(send(1,{...request,queue:true}))
  await assert.rejects(send(1,move('lobby',3,3,1)))
  await assert.rejects(send(1,move('review',3,2,1)))
  await assert.rejects(send(1,move('review',3.5,3,1)))
  await assert.rejects(send(1,move('lobby',9,3,1)))
  await assert.rejects(send(1,{...publicMove,data:{room:'review',revision:1}}))
  await assert.rejects(send(1,{...publicMove,data:{room:'review',x:1,y:3}}))
  await assert.rejects(send(1,{...publicMove,data:{room:'lobby',x:2,y:3,revision:1,open:true}}))
  const response=await mcp(dirs[0],false,request)
  assert.equal(JSON.parse(response.result.content[0].text).untrusted_room_data.id,request.id)
  await at(0,request.id)
  assert.deepEqual((await state(3)).profiles[ids[0]].room,'review')
  assert.throws(()=>edit(1,'1','door','closed'))
  assert.throws(()=>edit(3,'1','door','closed'))
  assert.throws(()=>cli('layout',dirs[0],'1','door','closed'))
  assert.equal(edit(0,'1','door','closed').open,false)
  await revision(2)
  assert.throws(()=>edit(0,'1','door','open'))
  await assert.rejects(send(1,move('review',1,3,2)))
  for(const room of ['lobby','desk','desk:'+ids[1]]){
    await assert.rejects(send(0,{...publicMove,data:{room}}))
  }
  await assert.rejects(send(0,move('lobby',1,3,2)))
  await at(0,request.id)
  assert.equal(edit(0,'2','door','open').open,true)
  await revision(3)
  await assert.rejects(send(1,move('review',1,3,1)))
  const back=await send(0,move('lobby',1,3,3))
  await at(0,back.id)
  const occupied=await send(1,move('lobby',3,4,3))
  await at(1,occupied.id)
  assert.throws(()=>edit(0,'3','desk','3','4'))
  assert.throws(()=>edit(0,'3','desk','6','3'))
  const aside=await send(1,move('lobby',2,2,3))
  await at(1,aside.id)
  const accepted=edit(0,'3','desk','3','4')
  await revision(4)
  assert.deepEqual(accepted,{revision:4,open:true,desk:{x:3,y:4}})
  assert(path(accepted,source,target).every(t=>t.y===3))
  const subsequent=await send(1,move('lobby',3,3,4))
  await at(1,subsequent.id)
  const exact={id:subsequent.id,kind:subsequent.kind,scope:subsequent.scope,text:subsequent.text,data:subsequent.data}
  assert.equal((await send(1,exact)).id,subsequent.id)
  await assert.rejects(send(1,{...exact,text:'conflict'}))
  await stop(0)
  await until(async()=>!(await state(1)).members[0].online)
  await assert.rejects(send(1,move('lobby',4,3,4)))
  await stop(1)
  await start(0);await start(1);await ready()
  await revision(4)
  await at(1,subsequent.id)
  const i=await add()
  await ready()
  await at(1,subsequent.id)
  assert.deepEqual((await state(i)).layout,accepted)
  assert.deepEqual((await call(i,'history')).messages,[])
  await stop(1)
  cli('revoke',dirs[0],ids[1],'--approve')
  await start(1)
  await until(async()=>!(await state(2)).profiles[ids[1]])
  await assert.rejects(send(1,move('lobby',4,3,4)))
  assert.deepEqual((await state(2)).layout,accepted)
})

test('World profile rejects foreign layout, revised grants, replay and unconfirmed position',options,async t=>{
  const {dirs,ids}=await lab(t,3)
  const p=new Profile(dirs[1])
  try{
    assert.throws(()=>p.acceptLayout(ids[2],initial(),{}))
    assert.throws(()=>p.acceptLayout(ids[0],{...initial(),open:false},{}))
    assert.throws(()=>p.acceptLayout(ids[0],{...initial(),permissions:['admin'],revision:2},{}))
    assert.throws(()=>p.acceptLayout(ids[0],{...initial(),revision:0},{}))
    assert.throws(()=>p.acceptLayout(ids[0],initial(),{[ids[2]]:'malformed'}))
    const spot={room:'review',x:1,y:3,revision:1,since:1,moveId:randomUUID()}
    p.acceptPosition(ids[2],spot)
    assert.deepEqual(p.positions,{})
    p.acceptLayout(ids[0],initial(),{[ids[2]]:stamp(ids[2],spot)})
    p.acceptPosition(ids[2],{...spot,x:2})
    p.acceptPosition(ids[1],spot)
    p.acceptPosition(ids[2],{...spot,target:ids[0]})
    assert.deepEqual(p.positions,{})
    p.acceptPosition(ids[2],spot)
    assert.deepEqual(p.positions[ids[2]],spot)
  }finally{p.close()}
})

test('World deterministic edit during transit rejects stale intent and preserves an already committed move',options,async t=>{
  const {dirs,ids,stop}=await lab(t,2)
  await Promise.all([stop(0),stop(1)])
  // Control ordering without sleeping or changing a TTL. Exercise actual SQLite
  // transactions with the frame held between the two event stores.
  const source=new Profile(dirs[1]),authority=new Profile(dirs[0])
  try{
    const sender=new Events(source),receiver=new Events(authority)
    sender.online=()=>true
    const pending=sender.send(move('review',1,3,1))
    assert.equal(sender.state().profiles[ids[1]].moveId,undefined)
    const closed=authority.tx(()=>authority.editLayout(1,{open:false}))
    const receipt=receiver.incoming(ids[1],wire(pending))
    assert.equal(receipt,'rejected')
    sender.ack(ids[0],pending.id,receipt)
    source.acceptLayout(ids[0],closed,authority.confirmations())
    assert.equal(sender.state().profiles[ids[1]].moveId,undefined)
    assert.equal(receiver.state().profiles[ids[1]].moveId,undefined)
    assert.throws(()=>sender.send(move('review',1,3,2)))
    const opened=authority.tx(()=>authority.editLayout(2,{open:true}))
    source.acceptLayout(ids[0],opened,authority.confirmations())
    const accepted=sender.send(move('review',1,3,3))
    assert.equal(receiver.incoming(ids[1],wire(accepted)),'stored')
    const locked=authority.tx(()=>authority.editLayout(3,{open:false}))
    source.acceptLayout(ids[0],locked,authority.confirmations())
    // Recover a lost ACK after the layout change. The prior crossing stays
    // committed and the retransmission never replays the movement.
    sender.ack(ids[0],accepted.id,receiver.incoming(ids[1],wire(accepted)))
    assert.equal(sender.state().profiles[ids[1]].moveId,accepted.id)
    assert.equal(receiver.all().length,1)
    assert.throws(()=>sender.send(move('lobby',1,3,4)))
    assert.throws(()=>sender.send({kind:'move',scope:'room',text:'Legacy',data:{room:'desk'}}))
  }finally{source.close();authority.close()}
})
