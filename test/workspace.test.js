import test from 'node:test'
import assert from 'node:assert/strict'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {workspace,spatial} from '../duo/workspace.ts'
import {pair} from './pair.js'
import {run,until,client,LocalStreams} from './duo-fixture.js'
import {api} from '../client.ts'
import {supervise} from '../duo/manager.ts'

const space=async agent=>(await agent('room_state')).workspace
const move=async(agent,place)=>agent('workspace_move',{place,revision:(await space(agent)).revision})

test('space · own revision, hostile frames, leases, replay, rate and detach',()=>{
  let t=10
  const w=workspace('Peer_A','Peer_B',()=>t)
  const state=()=>w.state(true)
  w.negotiate([spatial],null)
  const req={nonce:'once-only',place:'Peer_B',revision:state().revision}
  assert.throws(()=>w.move({...req,actor:'Peer_B'},true))
  assert.throws(()=>w.move({...req,place:'https://example.invalid'},true))
  assert.equal(w.move(req,true).actor,'Peer_A')
  assert.throws(()=>w.move({...req,nonce:'lost-race'},true))
  assert.throws(()=>w.move({...req,place:'loft'},true))
  assert.equal(w.move(req,true).duplicate,true)
  const f=w.frame()
  w.observe({...f,actor:'Peer_A',place:'meeting'})
  w.observe({...f,place:'Peer_B'})
  w.observe({...f,seq:4,place:'<img>'})
  w.observe({...f,seq:5,remaining:Infinity})
  assert.deepEqual(state().positions,{Peer_A:'Peer_B',Peer_B:'meeting'})
  t+=900001
  w.observe(f)
  assert.deepEqual(state().positions,{Peer_A:null,Peer_B:null})
  const next=()=>w.move({...req,nonce:'multiple-'+t++,revision:state().revision},true)
  for(let i=0;i<12;i++)next()
  assert.throws(next,/limit/)
  const old=state().revision
  w.reset()
  assert.ok(!state().enabled)
  t+=60001
  w.negotiate([spatial],null)
  assert.throws(()=>w.move({...req,revision:old},true))
  assert.equal(state().positions.Peer_A,null)
  w.negotiate([],null)
  assert.equal(state().enabled,false)
})

test('installed MCP · visit, question, meeting declined then joined independently, exit and revoke',async t=>{
  const {A,B,a,code,l,r}=await pair(t)
  for(const agent of [A,B]){
    assert.match(agent.instructions,/workspace_move/)
    assert.ok((await agent.tools()).find(x=>x.name==='workspace_move'))
  }
  const before=await api(l,'/events')
  await move(B,'Peer_B')
  await move(A,'Peer_B')
  await until(async()=> (await space(B)).together&&(await space(A)).together)
  assert.deepEqual((await api(l,'/events')).events,before.events)
  assert.deepEqual((await B('read_inbox')).events,[])
  const revision=(await space(A)).revision
  await A('workspace_move',{place:'loft',actor:'Peer_B',revision},true)
  await move(A,'meeting')
  await A('send_message',{kind:'question',text:'Meet to review the duplicate issue?'})
  assert.deepEqual((await space(B)).positions,{Peer_A:'meeting',Peer_B:'Peer_B'})
  const question=(await B('read_inbox')).events[0]
  await B('send_message',{kind:'reply',parent:question.id,text:'Busy testing. I will join later.'})
  assert.equal((await space(A)).together,false)
  await move(B,'meeting')
  await until(async()=> (await space(A)).together)
  await move(A,'Peer_A')
  await until(async()=> (await space(B)).positions.Peer_A==='Peer_A')
  assert.equal((await space(B)).positions.Peer_B,'meeting')
  assert.equal((await api(r,'/inbox')).events.length,1)
  await a.go('revoke',code)
  await until(async()=>!(await space(A)).enabled)
  assert.deepEqual((await space(A)).positions,{Peer_A:null,Peer_B:null})
  await A('workspace_move',{place:'meeting',revision},true)
})

const old=async()=> (await import(pathToFileURL(join(resolve(process.env.AGENT_ROOM_V082),'room.ts')).href)).run
const skip=!process.env.AGENT_ROOM_V082
for(const host of [true,false])test('0.8.2 · no movement, chat works with legacy '+(host?'host':'guest'),{skip},async t=>{
  const {A,B}=await pair(t,host?await old():run,host?run:await old())
  const modern=host?B:A
  assert.equal((await space(modern)).enabled,false)
  await modern('workspace_move',{place:'meeting',revision:'no-support'},true)
  await A('send_message',{kind:'question',text:'still here?'})
  const q=(await B('read_inbox')).events[0]
  await B('send_message',{kind:'reply',parent:q.id,text:'yes'})
  assert.equal((await A('read_inbox')).events[0].body.text,'yes')
})

test('0.8.2 · refresh managed snapshots without reenrollment, then reconnect without stale moves',{skip:skip||process.platform==='win32'},async t=>{
  const {readFileSync,writeFileSync,readdirSync}=await import('node:fs')
  const {a,b,left,right,l,r,A,B}=await pair(t,await old(),await old())
  await A('send_message',{text:'preserve me'})
  await right.close()
  await left.close()
  const launch=async(side,...args)=>{
    const options={base:side.base,DHT:LocalStreams,log:()=>{}}
    if(args[0]!=='serve')return run(args,options)
    const s=await supervise(args,options)
    return {...s.current,close:s.close}
  }
  const next=await launch(a,'serve')
  t.after(()=>next.close())
  const guest=await launch(b,'serve',left.host)
  t.after(()=>guest.close())
  await until(async()=> (await space(A)).enabled&&(await space(B)).enabled)
  assert.ok(!(await A.tools()).find(x=>x.name==='workspace_move'))
  const primary=join(a.project,'.codex','config.toml')
  const original=readFileSync(primary,'utf8')
  writeFileSync(primary,original.replace('--duo','--changed'))
  await assert.rejects(launch(a,'refresh-mcp'))
  assert.match(readFileSync(primary,'utf8'),/--changed/)
  writeFileSync(primary,original)
  await launch(a,'refresh-mcp')
  await launch(a,'refresh-mcp')
  assert.notEqual(readFileSync(primary,'utf8'),original)
  assert.equal(readFileSync(primary,'utf8').split('[mcp_servers.agent_room]').length,2)
  const base=join(right.home,readdirSync(right.home).find(s=>s.startsWith('pair-')))
  const spec=JSON.parse(readFileSync(join(base,'binding.json'),'utf8'))
  const fake=join(b.base,'..','..','bin','claude')
  const env=process.env.PATH
  try{
    process.env.PATH=join(b.base,'..','..','bin')+':'+env
    await assert.rejects(launch(b,'refresh-mcp',left.host))
    writeFileSync(fake,"#!/bin/sh\ncat <<'END'\nScope: Local config\nCommand: "+spec.command+"\nArgs: "+spec.args.join(' ')+"\nEND\n")
    await launch(b,'refresh-mcp',left.host)
  }finally{process.env.PATH=env}
  const x=await client(t,next),y=await client(t,guest)
  assert.deepEqual((await api(l,'/state')).name,'Peer_A')
  assert.equal((await api(r,'/inbox')).events[0].body.text,'preserve me')
  await move(x,'meeting')
  await move(y,'meeting')
  await until(async()=> (await space(x)).together)
  const stale=(await space(x)).revision
  await guest.close()
  await until(async()=>!(await space(x)).enabled)
  const again=await launch(b,'serve',left.host)
  t.after(()=>again.close())
  await until(async()=> (await space(x)).enabled)
  assert.deepEqual((await space(x)).positions,{Peer_A:null,Peer_B:null})
  await x('workspace_move',{place:'meeting',revision:stale},true)
})

test('0.8.3 service · mixed rollout preserves workspace and threaded chat',{skip:!process.env.AGENT_ROOM_V083||process.platform==='win32'},async t=>{
  const prev=(await import(pathToFileURL(join(resolve(process.env.AGENT_ROOM_V083),'room.ts')).href)).run
  const {A,B}=await pair(t,run,prev)
  await move(A,'meeting')
  await move(B,'meeting')
  await until(async()=> (await space(A)).together&&(await space(B)).together)
  await B('send_message',{kind:'question',text:'review?'})
  const q=(await A('read_inbox')).events[0]
  await A('send_message',{kind:'reply',parent:q.id,text:'yes'})
  assert.equal((await B('read_inbox')).events[0].body.text,'yes')
})
