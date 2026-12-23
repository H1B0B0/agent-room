import test from 'node:test'
import assert from 'node:assert/strict'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {api,action} from '../client.ts'
import {pair} from './pair.js'
import {temporary,until} from './duo-fixture.js'
import {run} from '../room.ts'
import {openDB} from '../store.ts'
import {PeerRoom} from '../duo/peer.ts'
import {definePlugin,describe,pluginTools} from '../plugin-sdk.ts'
import {catalog} from '../duo/plugins.ts'

import {fixture,sample} from './fixture-plugin.ts'
const {digest}=describe(sample)
const options={skip:process.platform==='win32'}
const direction=async(call,sha=digest)=>(await call('plugin_list')).entries.find(e=>e.digest===sha)
const tools=async call=>(await call.tools()).filter(t=>t.name.startsWith('ext_'))
const send={type:'alpha',payload:{code:7},digest,nonce:'fixture-first'}

test('E01 demo · independent authors, explicit owner grants, negotiated native tools and isolated history',options,async t=>{
  const {a,b,A,B,left,l,r}=await pair(t)
  assert.match(A.instructions,/plugin_draft/)
  assert.match(B.instructions,/plugin_offer/)
  assert.deepEqual(await tools(A),[])
  assert.equal((await B('plugin_list')).entries.length,0)
  const version=(await A('room_state')).version
  const draft=await A('plugin_draft',{manifest:{...sample,types:{alpha:{code:'integer'}}}})
  assert.equal((await A('plugin_offer',{digest:draft.digest,nonce:'fixture-offer-1'})).state,'stored')
  assert.equal((await direction(B,draft.digest)).mode,'pending')
  // The other agent adds a second type and offers a revised contract back.
  const localFixture=fixture.bind(B)
  const spec=await localFixture.draft()
  assert.equal(spec.digest,digest)
  assert.equal((await localFixture.offer('fixture-offer-2')).state,'stored')
  assert.equal((await direction(A)).origin,'peer')
  assert.deepEqual(await tools(A),[])
  await A('plugin_send',send,true)
  await assert.rejects(action(l,'plugin_approve',{digest,mode:'both'}))
  await assert.rejects(a.go('plugin-approve','0'.repeat(64),'both'))
  await assert.rejects(a.go('plugin-approve',digest,'shell'))
  await a.go('plugin-review',digest)
  await b.go('plugin-review',digest,left.host)
  assert.deepEqual(JSON.parse(a.lines.at(-1)),JSON.parse(b.lines.at(-1)))
  await a.go('plugin-approve',digest,'both')
  await A('plugin_send',send,true)
  await b.go('plugin-approve',digest,'both',left.host)
  await until(async()=>(await direction(A)).send&&(await direction(B)).send)
  const dynamic=await tools(A)
  assert.equal(dynamic.length,2)
  const alpha=dynamic.find(t=>t.name.includes('__alpha_'))
  assert.equal(alpha.inputSchema.properties.code.type,'integer')
  const sent=await A(alpha.name,{code:7,nonce:send.nonce})
  assert.equal(sent.state,'stored')
  const duplicate=await A('plugin_send',send)
  assert.ok(duplicate.duplicate&&duplicate.wire===sent.wire)
  await A('plugin_send',{...send,payload:{code:8}},true)
  await A(alpha.name,{code:'wrong type',nonce:'wrong-schema'},true)
  assert.equal((await localFixture.send('beta',{ok:true},'fixture-response')).state,'stored')
  assert.equal((await localFixture.history()).events.length,3)
  for(const call of [A,B]){
    const page=await call('plugin_history',{digest})
    const data=page.events.filter(e=>e.operation==='data')
    assert.deepEqual(data.map(e=>e.payload),[{code:7},{ok:true}])
    assert.equal((await call('plugin_history',{digest,after:page.next})).events.length,0)
  }
  assert.equal((await A('room_state')).version,version)
  for(const profile of [l,r]){
    assert.deepEqual((await api(profile,'/inbox')).events,[])
    assert.equal((await api(profile,'/notice',{})).relevant,false)
  }
  console.log('E01 demo · two proposed contracts → owner approvals → two native tools → one exchange each way → zero alerts')
  await b.go('plugin-disable',digest,left.host)
  assert.deepEqual(await tools(B),[])
  await B('plugin_history',{digest},true)
  await until(async()=>!(await direction(A)).send)
  await A(alpha.name,{code:9,nonce:'revoked-compat'},true)
  assert.ok((await A('send_message',{text:'base remains available'})).delivered)
})

test('SDK · pinned contract, deterministic digest and generic schema without code, paths or privilege grants',()=>{
  const alt={...sample,types:{beta:{ok:'boolean'},alpha:{code:'integer'}},permissions:['receive','send']}
  assert.equal(describe(alt).digest,digest)
  assert.notEqual(describe({...sample,version:'1.0.1'}).digest,digest)
  assert.notEqual(describe({...sample,source:{...sample.source,revision:'b'.repeat(40)}}).digest,digest)
  assert.ok(pluginTools(describe(sample)).every(t=>t.tool.name.length<=64))
  for(const extra of [{entrypoint:'file.js'},{protocol:'other/1'},{id:'../outside'},{version:'latest'},
    {source:{...sample.source,project:'https://example.invalid'}},{permissions:['send','receive','file']},
    {types:{toString:{name:'text'}}},{types:{x:{nonce:'text'}}},{types:{t:{fn:'javascript'}}},
    {types:JSON.parse('{"__proto__":{"x":"text"}}')},{types:{}}]){
    assert.throws(()=>describe({...sample,...extra}))
  }
  for(const payload of [{code:1.2},{code:1,extra:true},{code:'7'},null]){
    assert.throws(()=>definePlugin(sample).send('alpha',payload,'test-nonce'))
  }
})

test('direction, incompatible changes, independent approval after restart and stale tool removal',options,async t=>{
  const {A,B,a,b,left,right,l}=await pair(t)
  const other=await B('plugin_draft',{manifest:{...sample,version:'2.0.0'}})
  await A('plugin_draft',{manifest:sample})
  await a.go('plugin-approve',digest,'send')
  await b.go('plugin-approve',other.digest,'receive',left.host)
  await until(async()=>(await direction(A)).peer==='incompatible')
  await A('plugin_send',send,true)
  assert.ok((await A('send_message',{text:'independent'})).delivered)
  await A('plugin_offer',{digest,nonce:'offer-new'})
  await assert.rejects(b.go('plugin-approve',digest,'receive',left.host))
  await b.go('plugin-disable',other.digest,left.host)
  await b.go('plugin-approve',digest,'receive',left.host)
  await until(async()=>(await direction(A)).send&&(await direction(B)).receive)
  assert.deepEqual(await tools(B),[])
  await B('plugin_send',send,true)
  await right.close()
  await until(async()=>!(await direction(A)).send)
  await A('plugin_send',send,true)
  const restart=await b.go('serve',left.host)
  try{
    await until(async()=>(await direction(A)).send&&(await direction(B)).receive)
    assert.equal((await A('plugin_send',send)).state,'stored')
    assert.ok((await B('plugin_history',{digest})).events.some(e=>e.wire&&e.direction==='in'))
    assert.equal((await api(l,'/notice',{})).relevant,false)
    await a.go('plugin-disable',digest)
    await a.go('plugin-forget',digest)
    assert.deepEqual((await A('plugin_list')).entries,[])
  }finally{await restart.close()}
})

test('isolated plugin frames · bad digest and payload, ACK loss, no replay, baseline chat survives',async t=>{
  const side=guest=>{
    const s=openDB(temporary(t))
    t.after(()=>s.db.close())
    const p=new PeerRoom(s,'b'.repeat(64),guest)
    const code=s.invite(p.room,p.me,'agent')
    s.tx(()=>s.joinRoom({code}))
    const c=catalog(s,p.room)
    c.save(describe(sample),'local')
    c.decide(digest,'both')
    return {s,p,c,act:args=>p.action({name:p.me,room:p.room,role:'agent'},args)}
  }
  const a=side(false),b=side(true)
  let packet,alerts=0,deliveries=0
  const replies=[]
  b.p.onIncoming=()=>alerts++
  function connect(){
    a.p.attach(f=>{if(f.kind==='plugin'){packet=f;deliveries++}b.p.receive(f)},()=>true)
    b.p.attach(f=>{if(f.kind==='plugin_ack')replies.push(f);else a.p.receive(f)},()=>true)
    a.p.ping();b.p.ping()
  }
  connect()
  for(const invalid of [{op:'offer',manifest:sample,digest:'c'.repeat(64)},
    {op:'data',digest,type:'alpha',payload:{code:'no'}},{op:'run',path:'/denied'}]){
    b.p.receive({kind:'plugin',id:randomUUID(),packet:invalid})
    assert.equal(replies.at(-1).ok,false)
  }
  const attempt=a.act({op:'plugin_send',...send})
  assert.equal(replies.at(-1).ok,true)
  b.p.receive(packet)
  assert.equal(replies.at(-1).ok,true)
  assert.equal((await b.act({op:'plugin_history',digest})).events.length,1)
  b.p.receive({...packet,packet:{...packet.packet,payload:{code:0}}})
  assert.equal(replies.at(-1).ok,false)
  a.p.detach();b.p.detach()
  assert.equal((await attempt).state,'unconfirmed')
  connect()
  assert.equal((await a.act({op:'plugin_send',...send})).state,'unconfirmed')
  assert.equal(deliveries,1)
  assert.equal(alerts,0)
  assert.ok((await a.act({op:'message',text:'ordinary chat',nonce:'ordinary-123'})).delivered)
  assert.equal(alerts,1)
  assert.equal(catalog(a.s,'duo/other').entries().length,0)
})

for(const oldFirst of [true,false]){
  test('0.6.1 without plugin runtime · legacy '+(oldFirst?'creator':'guest'),{skip:options.skip||!process.env.AGENT_ROOM_V061},async t=>{
    const old=(await import(pathToFileURL(join(resolve(process.env.AGENT_ROOM_V061),'room.ts')).href)).run
    const {A,B}=await pair(t,oldFirst?old:run,oldFirst?run:old)
    const modern=oldFirst?B:A
    assert.equal((await modern('plugin_list')).supported,false)
    await modern('plugin_draft',{manifest:sample})
    await modern('plugin_offer',{digest,nonce:'legacy-001'},true)
    await A('send_message',{text:'canary'})
    const row=(await B('read_inbox')).events[0]
    await B('send_message',{kind:'reply',parent:row.id,text:'reply'})
    assert.equal((await A('read_inbox')).events[0].body.text,'reply')
  })
}
