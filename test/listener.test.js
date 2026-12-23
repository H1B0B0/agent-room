import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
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
async function setup(t,warning=false){
  const session=await pair(t)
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
