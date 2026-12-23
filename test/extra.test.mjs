import test from 'node:test'
import {setup,assert,room} from './env.mjs'
import {attention} from '../attention.mjs'
import {pointer} from '../notify.mjs'
import {enroll} from './enroll.mjs'
import {join} from 'node:path'
import {writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
test('pagination, no cross-project ticket, task cancellation, role checks and proactive hints',async t=>{
  const c=await setup(t),a=await c.join('a'),b=await c.join('b','agent',['camera']),h=await c.join('h','human')
  const x=await c.join('a','agent',[],'foreign/private')
  const ticket='A'
  await a('claim',{ticket,title:'sample',files:['app.js']})
  await a('progress',{ticket,rev:1,note:'blocked',status:'blocked'})
  await b('profile',{status:'available',model:'other',caps:['admin']})
  assert.deepEqual(attention(await b.get()).items[0].declaredCapabilities,['camera'])
  assert.deepEqual((await x.get()).jobs,[])
  await x('progress',{ticket,rev:2,note:'wrong',status:'working'},404)
  await b('drop',{ticket,rev:2,reason:'other'},403)
  await h('control',{paused:true,burst:120})
  assert.equal(attention(await b.get()).items.length,0)
  await h('drop',{ticket,rev:2,reason:'abandoned'})
  await h('control',{paused:false})
  await b('claim',{ticket:'another',title:'released path',files:['app.js']})
  for(let n=0;n<104;n++)await a('message',{to:'b',text:'batch-'+n})
  await c.restart()
  const first=await b.get('/inbox')
  const second=await b.get('/inbox?after='+first.next)
  assert.equal(first.events.length,100)
  assert.equal(second.events.length,4)
  assert.equal(new Set([...first.events,...second.events].map(e=>e.id)).size,104)
  assert.equal(second.events.at(-1).body.text,'batch-103')
  await b('received',{ids:[first.events[0].id,999999]},404)
  assert.equal((await b.get('/inbox')).events[0].received,null)
})
test('opt-in queue simulator sees one constant notice, never peer content, profile or resume',{skip:process.platform==='win32'},async t=>{
  const c=await setup(t),a=await c.join('a'),device=enroll(c,'codex','b')
  const {id}=await a('message',{to:'b',text:'DO NOT FORWARD',kind:'question'})
  const thread='00000000-0000-0000-0000-000000000001'
  // PATH contains only this stub. No real CLI, user session or model can be reached.
  writeFileSync(join(c.dir,'codex'),'#!/bin/sh\n[ "$#" = 5 ] && [ "$1" = queue ] && [ "$2" = --thread ] && [ "$3" = "'+thread+'" ] && [ "$4" = --message ] && [ "$5" = "'+pointer+'" ] && [ -z "$AGENT_ROOM_CONFIG" ] || exit 3\n',{mode:0o700})
  const run=args=>spawnSync(process.execPath,['codex-watch.mjs',...args],{env:{...c.env,PATH:c.dir,AGENT_ROOM_CONFIG:device.path},timeout:18000,encoding:'utf8'})
  assert.equal(run([thread]).status,2)
  const queued=run(['--one-neutral-notice',thread])
  assert.equal(queued.status,0)
  assert.match(queued.stderr,/unverified/)
  const e=c.db.page({room,name:'b'},0,true).events.find(e=>e.id===id)
  assert.ok(!e.received && !e.read)
})
