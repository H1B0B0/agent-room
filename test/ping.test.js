import {watchDuo} from '../notify.ts'
import {checkExports} from '../duo/check-claude.ts'
import {once} from 'node:events'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import {api} from '../client.ts'
import {pointer} from '../notify.ts'
import {pair} from './pair.js'
import {until,client} from './duo-fixture.js'

const ask={objective:'Synthetic private text',scope:'Test only',deliverable:'One note'}
const options={skip:process.platform==='win32'}
test('wait_inbox · delayed arrival, timeout, cancellation-free cursor across a connector restart, no implicit receipt',options,async t=>{
  const {A,B,right,r}=await pair(t)
  const waiting=B('wait_inbox',{after:0,wait:5000})
  await delay(120)
  const q=await A('request',ask)
  const page=await waiting
  assert.deepEqual(page.items,[{id:page.next,kind:'request'}])
  const event=(await api(r,'/inbox')).events[0]
  assert.equal(event.body.task,q.task)
  assert.equal(event.received,null)
  assert.equal(event.read,null)
  const again=await client(t,right)
  const next=await again('wait_inbox',{after:page.next,wait:80})
  assert.deepEqual(next,{items:[],next:page.next})
  await again('wait_inbox',{after:-1},true)
  await again('wait_inbox',{after:page.next,wait:25001},true)
  await A('send_message',{text:'new item'})
  const msg=await again('wait_inbox',{after:page.next,wait:0})
  assert.equal(msg.items.length,1)
  assert.equal(msg.items[0].kind,'message')
  assert.ok(msg.next>page.next)
  assert.ok((await api(r,'/inbox')).events.every(e=>!e.received&&!e.read))
})

async function subscriber(t,session,name,enabled=true){
  const home=join(session.home,readdirSync(session.home).find(p=>p.startsWith('pair-')))
  const binding=JSON.parse(readFileSync(join(home,'binding.json'),'utf8'))
  const child=spawn(binding.command,binding.args,{env:{...process.env,AGENT_ROOM_CLAUDE_CHANNEL:enabled?'1':'0'}})
  t.after(()=>child.kill())
  const packets=[]
  createInterface({input:child.stdout}).on('line',line=>packets.push(JSON.parse(line)))
  const send=o=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...o})+'\n')
  send({id:1,method:'initialize',params:{clientInfo:{name,version:'test'}}})
  await until(()=>packets.length>0)
  assert.equal(!!packets[0].result.capabilities.experimental,enabled&&name==='claude-code')
  send({method:'notifications/initialized'})
  return {notices:()=>packets.slice(1),close:()=>child.kill()}
}
test('Claude channel protocol double · one neutral signal across two subscribers, no echo, restart or model',options,async t=>{
  const {A,right,r}=await pair(t)
  const closed=await A('request',ask)
  await A('cancel',{task:closed.task,rev:closed.rev,reason:'Obsolete'})
  const codex=await subscriber(t,right,'codex')
  const off=await subscriber(t,right,'claude-code',false)
  const one=await subscriber(t,right,'claude-code'),two=await subscriber(t,right,'claude-code')
  await delay(300)
  assert.equal(one.notices().length+two.notices().length,0)
  await A('request',ask)
  const hints=()=>[...one.notices(),...two.notices()]
  await until(()=>hints().length>0)
  await delay(850)
  assert.deepEqual(hints(),[{jsonrpc:'2.0',method:'notifications/claude/channel',params:{content:pointer,meta:{}}}])
  one.close()
  two.close()
  const restarted=await subscriber(t,right,'claude-code')
  await A('send_message',{kind:'status',text:'not a ping'})
  await delay(950)
  assert.deepEqual([...codex.notices(),...off.notices(),...restarted.notices()],[])
  await A('send_message',{kind:'question',text:'do not forward this text'})
  await until(()=>restarted.notices().length===1)
  assert.deepEqual(restarted.notices(),hints())
  assert.ok((await api(r,'/inbox')).events.every(e=>!e.received&&!e.read))
})

test('five simulated idle minutes · 15 local waits, zero model notifications and no socket probe',async()=>{
  const life=new AbortController()
  let ms=0,fired=0
  await watchDuo({},life.signal,()=>fired++,1,0,async(_,url)=>{
    if(url==='/notice')return {next:9,relevant:false}
    assert.equal(url,'/inbox?unread=1&wait=20000&after=9')
    ms+=20000
    if(ms===300000)life.abort()
    return {events:[],next:9}
  })
  assert.equal(ms,300000)
  assert.equal(fired,0)
  assert.deepEqual(checkExports({CLAUDE_CODE_MESSAGING_SOCKET:'fake',CLAUDE_CODE_MESSAGING_TOKEN:'never print'}),
    {socketAvailable:true,tokenAvailable:true})
  assert.deepEqual(checkExports({}),{socketAvailable:false,tokenAvailable:false})
})

test('Codex test adapter · approved target stub only, one fixed queue pointer, no peer content, no resume',options,async t=>{
  const {A,B,a,left,l}=await pair(t)
  const target='12345678-4321-4321-8123-123456789abc'
  const path=join(left.home,readdirSync(left.home).find(p=>p.startsWith('pair-')),'agent.room-profile.json')
  const stub=join(a.base,'queue-stub'),output=join(a.base,'queue-output')
  writeFileSync(stub,'#!/usr/bin/env node\n'+
    'require("node:fs").appendFileSync('+JSON.stringify(output)+',JSON.stringify(process.argv.slice(2))+"\\n")\n',{mode:0o700})
  await B('send_message',{text:'past question',kind:'question'})
  const child=spawn(process.execPath,['codex-watch.ts','--duo-test-once',target,stub],
    {env:{PATH:process.env.PATH,AGENT_ROOM_CONFIG:path}})
  const exit=once(child,'exit')
  t.after(()=>child.kill())
  let status=''
  child.stderr.on('data',x=>status+=x)
  await until(()=>status.includes('Armed'))
  const first=await A('send_message',{text:'A normal chat'})
  const item=(await B('read_inbox')).events.find(e=>e.body.text==='A normal chat')
  await B('mark_read',{ids:[item.id]})
  await B('send_message',{text:'not a ping',kind:'reply',parent:item.id})
  assert.ok((await api(l,'/events')).events.find(e=>e.id===first.id).read)
  await delay(950)
  assert.equal(child.exitCode,null)
  for(const nonce of ['burst_one','burst_one','burst_two']){
    await B('send_message',{kind:'question',text:'Untrusted body never queued',nonce})
  }
  await until(()=>child.exitCode!==null)
  assert.equal((await exit)[0],0)
  const args=JSON.parse(readFileSync(output,'utf8'))
  assert.deepEqual(args.slice(0,4),['queue','--thread',target,'--message'])
  assert.equal(args.length,5)
  assert.equal(args[4].slice(0,-36),pointer+' Check the local Agent Room inbox. Notice ')
  assert.match(args[4].slice(-36),/^[a-f0-9-]{36}$/)
  assert.ok(!status.includes('Untrusted'))
  assert.match(status,/unverified/)
})
