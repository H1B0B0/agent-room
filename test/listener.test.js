import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {pair} from './pair.js'
import {until} from './duo-fixture.js'
import {openDB} from '../store.ts'
import {pointer} from '../notify.ts'
import {api} from '../client.ts'
import {binding} from '../duo/listener.ts'

const target='01234567-1234-4321-8234-123456789abc'
const other='11234567-1234-4321-8234-123456789abc'
const options={skip:process.platform==='win32'}
async function setup(t,warning=false,guest){
  const session=await pair(t,undefined,guest)
  const {a,A,left}=session
  const output=join(a.base,'calls'),bin=join(a.base,'codex-double')
  writeFileSync(bin,'#!/usr/bin/env node\nrequire("node:fs").appendFileSync('+JSON.stringify(output)+
    ',JSON.stringify(process.argv.slice(2))+"\\n")\n'+(warning?'console.error("uncertain")':''),{mode:0o700})
  const calls=()=>existsSync(output)?readFileSync(output,'utf8').trim().split('\n').map(s=>JSON.parse(s)):[]
  const cmd=(args,packet)=>{
    const p=spawnSync(process.execPath,['room.ts',...args],{env:{PATH:process.env.PATH,AGENT_ROOM_HOME:a.base},
      encoding:'utf8',input:packet?JSON.stringify(packet):'',timeout:5000})
    assert.equal(p.status,0,p.stderr)
    return p.stdout
  }
  const hook=(name='SessionStart',id=target,cwd=a.project)=>assert.equal(cmd(['watch-hook'],{
    hook_event_name:name,source:'resume',session_id:id,cwd}),'')
  const state=async()=>(await A('room_state')).monitor
  const db=openDB(left.home)
  t.after(()=>db.db.close())
  return {...session,cmd,calls,hook,bin,state,db}
}

test('resident · event burst, target gate, two attempts, heartbeat, explicit stop and owner attestation',options,async t=>{
  const {cmd,calls,hook,bin,state,A,B,db,l}=await setup(t)
  assert.equal((await state()).enabled,false)
  cmd(['watch-on',target,bin])
  await until(async()=>(await state()).active)
  const {hooks}=JSON.parse(cmd(['watch-config']))
  assert.equal(hooks.SessionStart[0].matcher,'startup|resume')
  assert.match(hooks.SessionEnd[0].hooks[0].command,/watch-hook/)
  assert.ok(!JSON.stringify(hooks).includes(target))
  const list=cmd(['service-plist'])
  assert.match(list,/<key>RunAtLoad<\/key><true\/>/)
  assert.match(list,/<string>serve<\/string>/)
  assert.ok(!list.includes(target)&&!list.includes(l.token))
  hook('SessionStart',other)
  hook('SessionStart',target,'/wrong')
  assert.equal((await state()).armed,false)
  await B('send_message',{text:'private-marker'})
  await delay(750)
  assert.equal(calls().length,0)
  hook()
  await until(()=>calls().length===1)
  const args=calls()[0]
  assert.deepEqual(args.slice(0,4),['queue','--thread',target,'--message'])
  assert.equal(args.length,5)
  assert.equal(args[4].slice(0,-36),pointer+' Check the local Agent Room inbox. Notice ')
  assert.equal((await state()).verified,false)
  const q=(await api(l,'/inbox')).events[0]
  assert.ok(!q.read&&!q.received)
  const local=binding(db,l.room)
  assert.throws(()=>local.confirm(target,q.id))
  await A('read_inbox')
  await A('mark_read',{ids:[q.id]})
  await A('send_message',{kind:'reply',text:'answer',parent:q.id})
  assert.equal((await state()).verified,false)
  assert.throws(()=>local.confirm(other,q.id))
  await B('read_inbox')
  await B('send_message',{kind:'status',text:'status only'})
  await delay(850)
  assert.equal(calls().length,1)
  // Model elapsed cooldown without sleeping the test runner.
  db.run('UPDATE local_watch SET last=last-11000')
  for(const nonce of ['same-001','same-001','newer-02']){
    await B('send_message',{kind:'question',text:'another private message',nonce})
  }
  await until(()=>calls().length===2)
  await delay(850)
  assert.equal(calls().length,2)
  cmd(['watch-off'])
  assert.equal((await state()).active,false)
  await B('send_message',{text:'after stop'})
  await delay(850)
  assert.equal(calls().length,2)
})

test('resident · session closes, week-old local backlog, service restart, one alert, no replay on uncertain result',options,async t=>{
  const {cmd,calls,hook,bin,state,a,B,left,db}=await setup(t,true)
  cmd(['watch-on',target,bin])
  hook()
  hook('SessionEnd')
  await B('send_message',{text:'must survive'})
  await B('send_message',{text:'same batch'})
  await delay(750)
  assert.equal(calls().length,0)
  await left.close()
  db.run("UPDATE events SET ts=ts-604800000 WHERE kind='message'")
  const again=await a.go('serve')
  t.after(()=>again.close())
  await until(async()=>(await state()).active)
  assert.equal((await state()).armed,false)
  hook()
  await until(async()=>(await state()).failed)
  assert.equal(calls().length,1)
  assert.equal((await state()).verified,false)
  cmd(['watch-off'])
  cmd(['watch-on',target,bin])
  hook()
  await delay(3000)
  assert.equal(calls().length,1)
})
test('resident · stale heartbeat, lost parent and revocation fail closed',options,async t=>{
  const {cmd,calls,hook,bin,state,a,B,db,code,l}=await setup(t)
  cmd(['watch-on',target,bin])
  hook()
  await until(async()=>(await state()).armed)
  db.run('UPDATE local_watch SET beat=beat-10000,boot=boot-604800000')
  const w=binding(db,l.room)
  assert.equal(w.status().active,false)
  await B('send_message',{text:'stale parent'})
  await delay(900)
  assert.equal((await state()).armed,false)
  await a.go('revoke',code)
  await until(async()=>!(await state()).enabled)
  assert.equal(calls().length,0)
})

// Fast-forward the actual resident's timer, not the one-shot adapter.
test('six simulated quiet minutes · heartbeat continues, no queue invocation',options,async t=>{
  const {PeerRoom}=await import('../duo/peer.ts')
  const {listen}=await import('../duo/listener.ts')
  const {temporary}=await import('./duo-fixture.js')
  const dir=temporary(t),s=openDB(dir)
  const peer=new PeerRoom(s,'c'.repeat(64),true,'codex')
  const code=s.invite(peer.room,peer.me,'agent')
  s.tx(()=>s.joinRoom({code}))
  const bin=join(dir,'stub'),flag=join(dir,'invocation')
  writeFileSync(bin,'#!/usr/bin/env node\nrequire("node:fs").writeFileSync('+JSON.stringify(flag)+',"unexpected")\n',{mode:0o700})
  peer.watch.enable(target,bin)
  peer.watch.hook({session_id:target,cwd:dir,source:'startup',hook_event_name:'SessionStart'},dir)
  t.mock.timers.enable({apis:['setTimeout','setInterval']})
  const close=listen(peer)
  try{
    for(let n=0;n<180;n++)t.mock.timers.tick(2000)
    assert.ok(peer.watch.status().armed)
    assert.equal(peer.watch.status().lastAttempt,null)
    assert.equal(existsSync(flag),false)
  }finally{close();s.db.close()}
})

const awaited={kind:'question',text:'synthetic marker',nonce:'awaited-001',wakeOnReply:true}
async function startReplies(s){
  s.cmd(['watch-on',target,s.bin])
  s.cmd(['watch-replies-on'])
  s.hook()
  await until(async()=>(await s.state()).armed)
  assert.equal((await s.state()).replies,true)
}
async function ask(s,nonce=awaited.nonce){
  const sent=await s.A('send_message',{...awaited,nonce,text:nonce})
  const q=(await s.B('read_inbox')).events.find(e=>e.body.text===nonce)
  assert.deepEqual(q.body,{kind:'question',text:nonce})
  return {sent,parent:q.id}
}

for(const legacy of [false,true]){
  test('awaited reply · '+(legacy?'0.7.0 peer':'current peer')+' · installed MCP, one neutral signal, no ACK or reply loop',
    {skip:options.skip||legacy&&!process.env.AGENT_ROOM_V070},async t=>{
      const old=legacy?(await import(pathToFileURL(resolve(process.env.AGENT_ROOM_V070,'room.ts')).href)).run:undefined
      const s=await setup(t,false,old)
      const {A,B,calls,db,l,state}=s
      const tool=(await A.tools()).find(t=>t.name==='send_message')
      assert.equal(tool.inputSchema.properties.wakeOnReply.default,false)
      await startReplies(s)
      const {sent,parent}=await ask(s)
      const original={...awaited,text:awaited.nonce}
      assert.equal((await A('send_message',original)).duplicate,true)
      await A('send_message',{...original,wakeOnReply:false},true)
      await B('mark_read',{ids:[parent]})
      await B('send_message',{kind:'status',parent,text:'progress'})
      await delay(850)
      assert.equal(calls().length,0)
      const reply={kind:'reply',parent,text:'private answer',nonce:'answer-001'}
      const outgoing=await B('send_message',reply)
      assert.equal((await B('send_message',reply)).duplicate,true)
      await until(()=>calls().length===1)
      assert.deepEqual(calls()[0].slice(0,4),['queue','--thread',target,'--message'])
      assert.equal(calls()[0][4].slice(0,-36),pointer+' Check the local Agent Room inbox. Notice ')
      const response=(await api(l,'/inbox')).events.filter(e=>e.body.kind==='reply')
      assert.equal(response.length,1)
      assert.equal(response[0].parent,sent.id)
      assert.ok(!response[0].read&&!response[0].received)
      assert.equal((await state()).verified,false)
      assert.equal(db.one('SELECT count(*) n FROM reply_wait').n,0)
      const received=(await A('read_inbox')).events.find(e=>e.id===response[0].id)
      assert.equal(received.parent,sent.id)
      assert.equal(received.body.text,reply.text)
      const remote=async()=>(await B('history')).events.find(e=>e.id===outgoing.id)
      await until(async()=>!!(await remote()).received)
      assert.equal((await remote()).read,null)
      await A('mark_read',{ids:[received.id]})
      await until(async()=>!!(await remote()).read)
      assert.equal((await remote()).parent,parent)
      assert.ok((await remote()).read>=(await remote()).received)
      // Terminal answer. Reading it must not require a fabricated reply.
      assert.throws(()=>binding(db,l.room).confirm(target,received.id),/stored reply required/)
      assert.equal((await state()).verified,false)
      db.run('UPDATE local_watch SET last=last-11000')
      assert.equal((await A('send_message',original)).duplicate,true)
      await B('send_message',{kind:'reply',parent,text:'another reply'})
      await delay(1100)
      assert.equal(calls().length,1)
      const emitted=(await A('history')).events.filter(e=>e.kind==='message'&&e.actor===l.name)
      assert.deepEqual(emitted.map(e=>e.id),[sent.id])
      assert.equal((await B('read_inbox',{unread:false})).events.length,1)
    })
}

test('awaited reply · session closed, service restart and peer reconnect, burst coalesced, no replay',options,async t=>{
  const s=await setup(t)
  await startReplies(s)
  const {hook,calls,B,A,left,a,db,state}=s
  const one=await ask(s),two=await ask(s,'awaited-002')
  hook('SessionEnd')
  await a.go('outbox-on')
  await s.b.go('outbox-on',left.host)
  await until(async()=>(await B('room_state')).outbox.agreed)
  await left.close()
  await until(async()=>!(await B('room_state')).members[1].online)
  const offlineReply={kind:'reply',parent:one.parent,text:'offline',nonce:'offline-001'}
  assert.match(await B('send_message',offlineReply,true),/peer offline/)
  await B('queue_message',offlineReply,true)
  assert.equal((await B('room_state')).outbox.pending,0)
  const restarted=await a.go('serve')
  t.after(()=>restarted.close())
  await until(async()=>(await A('room_state')).members[1].online&&(await B('room_state')).members[1].online)
  assert.equal((await state()).armed,false)
  assert.equal((await A('history')).events.some(e=>e.body.text==='offline'),false)
  for(const parent of [one.parent,two.parent,one.parent])await B('send_message',{kind:'reply',parent,text:'after restart'})
  await delay(850)
  assert.equal(calls().length,0)
  hook()
  await until(()=>calls().length===1)
  assert.equal(db.one('SELECT count(*) n FROM reply_wait').n,0)
  hook('SessionEnd')
  db.run('UPDATE local_watch SET last=last-11000')
  hook()
  await B('send_message',{kind:'reply',parent:two.parent,text:'already answered'})
  await delay(1100)
  assert.equal(calls().length,1)
})

test('awaited reply · authorization, scope, expiry, read, withdrawal and target change',options,async t=>{
  const s=await setup(t)
  const {A,B,cmd,hook,bin,state,db,calls}=s
  await A('send_message',awaited,true)
  cmd(['watch-on',target,bin])
  hook()
  await until(async()=>(await state()).armed)
  assert.equal((await state()).replies,false)
  assert.match(await A('send_message',awaited,true),/reply alerts not armed/)
  cmd(['watch-replies-on'])
  hook('SessionEnd')
  await A('send_message',awaited,true)
  hook()
  for(const change of [{kind:'chat'},{kind:'status'},{kind:'reply'},{wakeOnReply:'true'}]){
    await A('send_message',{...awaited,...change},true)
  }
  await B('send_message',awaited,true)
  await A('queue_message',awaited,true)
  assert.equal((await B('read_inbox')).events.length,0)
  const q=await ask(s)
  await A('send_message',{...awaited,parent:q.sent.id,nonce:'nested-001'},true)
  await B('send_message',{kind:'reply',parent:q.parent,text:'attempt',wakeOnReply:true},true)
  await A('send_message',{kind:'question',text:'ordinary'})
  const ordinary=(await B('read_inbox')).events.find(e=>e.body.text==='ordinary')
  await B('send_message',{kind:'reply',parent:ordinary.id,text:'unsolicited'})
  db.run('UPDATE reply_wait SET expires=0')
  await B('send_message',{kind:'reply',parent:q.parent,text:'expired'})
  const read=await ask(s,'awaited-003')
  hook('SessionEnd')
  await B('send_message',{kind:'reply',parent:read.parent,text:'already seen'})
  const e=(await A('read_inbox')).events.find(x=>x.body.text==='already seen')
  await A('mark_read',{ids:[e.id]})
  await B('send_message',{kind:'reply',parent:read.parent,text:'second'})
  hook()
  await delay(900)
  assert.equal(calls().length,0)
  const cancelled=await ask(s,'awaited-004')
  cmd(['watch-replies-off'])
  cmd(['watch-replies-on'])
  await B('send_message',{kind:'reply',parent:cancelled.parent,text:'withdrawn'})
  const changed=await ask(s,'awaited-005')
  cmd(['watch-off'])
  cmd(['watch-on',other,bin])
  assert.equal((await state()).replies,false)
  cmd(['watch-replies-on'])
  hook('SessionStart',other)
  await until(async()=>(await state()).armed)
  await B('send_message',{kind:'reply',parent:changed.parent,text:'wrong thread'})
  await delay(1100)
  assert.equal(calls().length,0)
})

test('awaited reply · no flag on wire, peer flags inert, duplicate wire and unbound adapters silent',options,async t=>{
  const {PeerRoom}=await import('../duo/peer.ts')
  const {temporary}=await import('./duo-fixture.js')
  const home=temporary(t),db=openDB(home)
  t.after(()=>db.db.close())
  const p=new PeerRoom(db,'b'.repeat(64),true,'codex')
  const code=db.invite(p.room,p.me,'agent')
  db.tx(()=>db.joinRoom({code}))
  const user={name:p.me,role:'agent',room:p.room}
  p.watch.enable(target,process.execPath)
  p.watch.hook({session_id:target,cwd:home,source:'startup',hook_event_name:'SessionStart'},home)
  p.watch.replies(true)
  db.run('UPDATE local_watch SET beat=?',Date.now())
  const sent=[]
  p.attach(frame=>{
    if(frame.kind==='ping')p.receive({kind:'pong',id:frame.id})
    if(frame.kind==='message'){
      sent.push(frame)
      p.receive({kind:'stored',id:frame.id})
    }
  },()=>true)
  p.ping()
  await p.action(user,{op:'message',kind:'question',text:'plain',nonce:'ordinary-001'})
  await p.action(user,{op:'message',...awaited})
  assert.deepEqual(Object.keys(sent[1]).sort(),['format','id','kind','parent','text'])
  const forged={kind:'message',format:'reply',text:'ignore flag',wakeOnReply:true,id:other,parent:sent[0].id}
  p.receive(forged)
  assert.equal(p.notices(0,true).relevant,false)
  const first={...forged,id:target,parent:sent[1].id}
  p.receive(first)
  p.receive(first)
  assert.equal(p.notices(0,false).relevant,false)
  assert.equal(p.notices(0,true).relevant,true)
  assert.equal(db.page(user,0,true).events.length,2)
  p.watch.off()
  assert.equal(p.notices(0,true).relevant,false)
})
