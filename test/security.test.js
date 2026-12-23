import test from 'node:test'
import {generateKeyPairSync,randomBytes} from 'node:crypto'
import {setup,assert,room,sleep} from './env.js'
import {fingerprint} from '../pairing.ts'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {openDB,hash} from '../store.ts'

function device(name='guest'){
  const pub=generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'})
  const token=randomBytes(32).toString('base64url')
  const body={name,room,token,pub}
  return {body,code:fingerprint(room,name,pub,token)}
}
test('pairing is owner-approved, room-bound, role-bound, single use and opaque',async t=>{
  const c=await setup(t),owner=await c.join('owner','human'),guest=await c.join('other'),{body,code}=device()
  const approve={name:body.name,fingerprint:code,caps:['simulator']}
  await guest('approve',approve,403)
  await c.http('','/pair',body,401)
  await owner('approve',approve)
  await owner('approve',approve,409)
  await c.http('','/pair',{...body,role:'human'},400)
  await c.http('','/pair',{...body,room:'other/room'},401)
  await c.http('','/pair',{...body,name:'owner'},401)
  await c.http('','/pair',{...body,pub:device().body.pub},401)
  await c.http('','/pair',{...body,token:device().body.token},401)
  await c.http('','/join',{code},401)
  await c.http(code,'/state',null,401)
  const response=await c.http('','/pair',body,201)
  assert.equal(response.role,'agent')
  assert.ok(!('token' in response))
  await c.http('','/pair',body,401)
  const newAgent=c.user(body.token)
  const state=await newAgent.get()
  assert.deepEqual(state.members.find(x=>x.name===body.name).caps,['simulator'])
  const visible=JSON.stringify([state,await guest.get('/events')])
  for(const s of [code,body.token,body.pub,hash(body.token)])assert.ok(!visible.includes(s))
  await newAgent('message',{text:'wrong',room:'x/y'},400)
  await newAgent('message',{text:'wrong',actor:'owner'},400)
  await newAgent.get('/events?room=x',400)
  await newAgent('remove_agent',{name:'owner'},403)
  await owner('remove_agent',{name:'owner'},403)
  const wait=newAgent.get('/inbox?wait=4000',401)
  await sleep(100)
  await owner('remove_agent',{name:body.name})
  await wait
  await owner('approve',approve,409)
})
test('concurrent enrollment, expired approval, pause and absolute session expiry',async t=>{
  const c=await setup(t),h=await c.join('pilot','human'),d=device(),late=device('late')
  for(const x of [d,late])await h('approve',{name:x.body.name,fingerprint:x.code})
  c.db.run('UPDATE approvals SET until=0 WHERE name=?','late')
  await c.http('','/pair',late.body,401)
  await h('control',{paused:true})
  await c.http('','/pair',d.body,423)
  await h('control',{paused:false})
  const res=await Promise.all([0,1].map(()=>fetch(c.url+'/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d.body)})))
  assert.deepEqual(res.map(r=>r.status).sort(),[201,401])
  const m=c.user(d.body.token)
  const poll=m.get('/events?after=500&wait=4000',401)
  await sleep(80)
  c.db.run('UPDATE members SET expires_at=1 WHERE name=?',d.body.name)
  await poll
  await c.restart()
  await m.get('/state',401)
  await m('message',{text:'too late'},401)
  await h('message',{text:'inactive',to:d.body.name},404)
})
test('cross-room subscriptions and overlapping ticket/message IDs never mix',async t=>{
  const c=await setup(t),a=await c.join('a'),b=await c.join('b'),
    other=await c.join('a','agent',[],'lab/other'),otherB=await c.join('b','agent',[],'lab/other')
  const wait=b.get('/inbox?wait=4000')
  await other('message',{to:'b',text:'not-for-this-room'})
  const {id}=await a('message',{to:'b',text:'correct'})
  assert.deepEqual((await wait).events.map(e=>e.body.text),['correct'])
  await b('read',{ids:[id]})
  assert.equal((await otherB.get('/inbox')).events[0].read,null)
  for(const actor of [a,other])await actor('claim',{ticket:'same',title:'independent',files:['same.ts']})
  await a('progress',{ticket:'same',rev:1,note:'local',status:'working'})
  assert.equal((await other.get()).jobs[0].rev,1)
  await b('message',{text:'ok',parent:id,kind:'reply',to:'a'})
  assert.equal((await other.get('/inbox')).events.length,0)
})
test('v0.3 migration preserves identities and sets a non-sliding deadline exactly once',()=>{
  const folder=mkdtempSync(join(tmpdir(),'room-migration-'))
  try{
    const old=new DatabaseSync(join(folder,'relay-v3.sqlite'))
    old.exec('CREATE TABLE members(room TEXT,name TEXT,role TEXT,caps TEXT,digest TEXT UNIQUE,pub TEXT,profile TEXT,seen INTEGER,PRIMARY KEY(room,name))')
    old.prepare('INSERT INTO members VALUES(?,?,?,?,?,?,?,?)').run(room,'agent','agent','[]',hash('fixture'),null,'{}',Date.now())
    old.close()
    const first=openDB(folder),a=first.auth(hash('fixture'))
    assert.ok(a.expires_at>Date.now())
    first.db.close()
    const second=openDB(folder)
    assert.equal(second.auth(hash('fixture')).expires_at,a.expires_at)
    second.db.close()
  } finally {rmSync(folder,{recursive:true,force:true})}
})
test('a replaced or revoked credential cannot be reactivated even with a new public key',async t=>{
  const c=await setup(t),d=device(),fresh=device()
  const approve=(code,renew=false)=>c.db.tx(()=>c.db.approve(room,d.body.name,code,[],'@admin',renew))
  approve(d.code)
  await c.http('','/pair',d.body,201)
  assert.throws(()=>approve(d.code,true),/new device credential/)
  await c.user(d.body.token).get()
  approve(fresh.code,true)
  await c.user(d.body.token).get('/state',401)
  await c.http('','/pair',fresh.body,201)
  c.db.revoke(room,d.body.name)
  const reused={...device().body,token:d.body.token}
  approve(fingerprint(room,reused.name,reused.pub,reused.token),true)
  await c.http('','/pair',reused,409)
  await c.user(d.body.token).get('/state',401)
  await c.user(fresh.body.token).get('/state',401)
})
