import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {readFileSync,statSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {connect} from 'node:tls'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {lab,ports,until} from './harness.ts'
import {decode,encode,Profile,privateHost} from './profile.ts'
import {storage} from './platform.ts'
import {Events} from './events.ts'
import type {Message} from './types.ts'

const cli=(...args:string[])=>execFileSync(process.execPath,[join(import.meta.dirname,'cli.ts'),...args],
  {encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
const options={timeout:process.platform==='win32'?180000:70000}
const read=(dir:string,path:string)=>JSON.parse(readFileSync(join(dir,path),'utf8'))
const find=(items:Message[],id:string)=>items.find(m=>m.id===id)
const direct=(to:string,text:string)=>({kind:'question',scope:'direct',to:[to],text,id:randomUUID()})

test('owner CLI pins both identities, expires, renews, admits once and retires a key',options,async t=>{
  const root=mkdtempSync(join(tmpdir(),'room-invites-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const [p,q,r,s]=await ports(4)
  const a=join(root,'one'),b=join(root,'two')
  const me=JSON.parse(cli('init',a,'Coder','Ann','MCP',String(p),String(q)))
  const other=JSON.parse(cli('init',b,'Peer','Tom','Dot',String(r),String(s)))
  assert.throws(()=>cli('init',a,'Coder','Ann','MCP',String(p),String(q)))
  storage(a,[join(a,'identity.private')])
  if(process.platform!=='win32'){
    assert.equal(statSync(a).mode&0o077,0)
    assert.equal(statSync(join(a,'identity.private')).mode&0o077,0)
  }
  for(const bad of ['0.0.0.0','localhost','8.8.8.8','127.7.7.7','169.254.169.254','10.0.0.1/path'])assert(!privateHost(bad))
  const card=cli('card',b)
  assert.equal(cli('create',a,'--approve'),me.id)
  assert.throws(()=>cli('invite',a,card,'member'))
  const old=cli('invite',a,card,'member','--approve')
  const admin=new Profile(a)
  admin.set('ticket:'+other.id,{...decode(old),expires:1})
  assert.throws(()=>admin.admit(other.id,decode(old).code))
  const expired=encode({...decode(old),expires:1})
  assert.throws(()=>cli('join',b,expired,me.id,'--approve'))
  const fresh=cli('invite',a,card,'member','--approve')
  assert.throws(()=>admin.admit(other.id,decode(old).code))
  assert.throws(()=>cli('join',b,fresh,other.id,'--approve'))
  cli('join',b,fresh,me.id,'--approve')
  admin.admit(other.id,decode(fresh).code)
  assert.equal(admin.get('ticket:'+other.id,null),null)
  assert.equal(admin.list.members.length,2)
  cli('revoke',a,other.id,'--approve')
  assert.throws(()=>admin.admit(other.id,decode(fresh).code))
  assert.throws(()=>cli('invite',a,card,'member','--approve'))
  admin.close()
})

test('four independent peers, lost ACK and restart, exact recipients, fifth joins then leaves, authority outage and revocation',options,async t=>{
  const {dirs,ids,children,call,add,ready,stop,start,ports}=await lab(t,4)
  const [codex,claude,dotA,dotB]=ids
  assert.equal(new Set(ids).size,4)
  assert.equal(new Set(children.map(c=>c.pid)).size,4)
  const inbox=async(i:number)=>(await call(i,'inbox')).messages as Message[]
  const hist=async(i:number)=>(await call(i,'history')).messages as Message[]
  const member=async(i:number,id:string)=>(await call(i,'state')).members.find((m:any)=>m.id===id)
  const status=async(i:number,id:string,peer:string)=>find(await hist(i),id)?.receipts[peer]
  const marker=randomUUID()
  const q=direct(dotA,marker)
  cli('alerts',dirs[2],'on','--approve')
  const waiting=call(2,'inbox',{after:0,waitMs:10000})
  const m=await call(0,'send',q)
  assert.equal((await waiting).messages[0].id,m.id)
  await until(async()=>await status(0,m.id,dotA)==='stored')
  assert.equal((await call(0,'send',q)).id,m.id)
  await assert.rejects(call(0,'send',{...q,text:'collision'}))
  await assert.rejects(call(0,'send',{...q,from:claude}))
  await assert.rejects(call(2,'read',{id:m.id}))
  // Restore exactly the durable state before a storage ACK on the sender.
  // The recipient keeps the committed frame. Retry runs on the real TLS path.
  await stop(0)
  const store=new Profile(dirs[0]),events=new Events(store)
  const pending=events.get(m.id)!
  pending.receipts[dotA]='pending'
  events.save(pending)
  events.put(dotA,pending,'send')
  store.close()
  await until(async()=>!(await member(1,dotB)).online)
  await assert.rejects(call(1,'send',direct(dotB,'no stale lease')))
  await start(0)
  await ready()
  await until(async()=>await status(0,m.id,dotA)==='stored')
  assert.equal((await inbox(2)).length,1)
  const recipient=new Profile(dirs[2])
  assert.equal(recipient.db.prepare('SELECT count(*) AS n FROM signals').get()?.n,1)
  recipient.close()
  await call(2,'receive',{id:m.id})
  await until(async()=>await status(0,m.id,dotA)==='received')
  await call(2,'read',{id:m.id})
  await until(async()=>await status(0,m.id,dotA)==='read')
  const reply={...direct(codex,marker),kind:'reply',parent:m.id}
  await assert.rejects(call(2,'send',{...reply,to:[dotB]}))
  await call(2,'send',reply)
  await until(async()=>find(await inbox(0),reply.id)?.from===dotA)
  assert.deepEqual([await inbox(1),await inbox(3)],[[],[]])
  const group=await call(2,'send',{kind:'message',scope:'group',to:[dotB,claude],text:'Two reviewers'})
  await until(async()=>find(await inbox(3),group.id)&&find(await inbox(1),group.id))
  assert(!find(await hist(0),group.id))
  const broadcast=await call(1,'send',{kind:'message',scope:'room',text:'Round one'})
  await until(async()=>Object.values(find(await hist(1),broadcast.id)!.receipts).every(v=>v==='stored'))
  await add()
  await ready()
  assert.equal(new Set(children.map(c=>c.pid)).size,5)
  assert.equal(new Set(ports.slice(0,10)).size,10)
  assert.deepEqual(await hist(4),[])
  const fifth=await call(4,'send',{kind:'message',scope:'room',text:'I joined'})
  await until(async()=>Object.values(find(await hist(4),fifth.id)!.receipts).every(v=>v==='stored'))
  await stop(4)
  cli('revoke',dirs[0],ids[4],'--approve')
  await ready(4)
  await stop(1)
  await until(async()=>!(await member(3,claude)).online)
  const later=direct(claude,'Please check again')
  await assert.rejects(call(3,'send',later))
  await assert.rejects(call(3,'send',{...later,queue:true}))
  for(const i of [1,3])cli('outbox',dirs[i],'on','--approve')
  await call(3,'send',{...later,queue:true})
  assert.equal(await status(3,later.id,claude),'pending')
  await stop(3)
  await start(1)
  await start(3)
  await ready(4)
  await until(async()=>await status(3,later.id,claude)==='stored')
  assert.equal((await inbox(1)).filter(m=>m.id===later.id).length,1)
  await stop(2)
  await until(async()=>!(await member(1,dotA)).online)
  const blocked=await call(1,'send',{...direct(dotA,'Revoked during outage'),queue:true})
  cli('revoke',dirs[0],dotA,'--approve')
  await until(async()=>await status(1,blocked.id,dotA)==='revoked')
  await start(2)
  await until(async()=>!(await member(3,dotA))&&(await member(3,claude)).online&&(await member(1,dotB)).online)
  const secret=await call(3,'send',direct(claude,'After revocation'))
  await until(async()=>find(await inbox(1),secret.id))
  await sleep(1400)
  assert(!find(await hist(2),secret.id)&&!find(await hist(2),blocked.id))
  assert(!(await member(2,dotA)).online)
  assert.equal((await call(0,'state')).members.length,3)
  // Even a retired member with a valid TLS private key gets zero application bytes.
  const socket=connect({host:'127.0.0.1',port:ports[1*2],rejectUnauthorized:false,
    cert:readFileSync(join(dirs[2],'identity.pem')),key:readFileSync(join(dirs[2],'identity.private'))})
  let n=0
  socket.on('data',b=>n+=b.length)
  socket.on('secureConnect',()=>socket.write(JSON.stringify({op:'hello',protocol:1,room:codex})+'\n'))
  await once(socket,'close')
  assert.equal(n,0)
})

test('viewer authentication, origin, token isolation, no reads or leakage into shell',options,async t=>{
  const {call,ids,dirs}=await lab(t,2)
  const auth=read(dirs[1],'agent.json')
  const key=read(dirs[1],'viewer.private')
  const origin='http://127.0.0.1:'+auth.port
  const marker='<img src=x onerror=alert(1)> '+randomUUID()
  const msg=await call(0,'send',direct(ids[1],marker))
  const view=(token:string,site=origin,path='/v1/view')=>fetch(origin+path,{method:'POST',
    headers:{Authorization:'Bearer '+token,Origin:site,'Content-Type':'application/json'},body:'{}'})
  await until(async()=>find((await call(1,'inbox')).messages,msg.id))
  const shell=await fetch(origin)
  assert.equal(shell.status,200)
  assert.match(shell.headers.get('content-security-policy')!,/frame-ancestors 'none'/)
  const html=await shell.text()
  for(const s of [marker,key,auth.token])assert(!html.includes(s))
  assert.equal((await view('')).status,401)
  assert.equal((await view(auth.token)).status,401)
  assert.equal((await view(key,'https://invalid.example')).status,403)
  assert.equal((await view(key,origin,'/v1/call')).status,403)
  const data=await (await view(key)).json() as {messages:Message[]}
  assert.equal(data.messages[0].text,marker)
  assert.equal(data.messages[0].receipts[ids[1]],'stored')
  assert(!JSON.stringify(data).includes(auth.token))
  cli('rotate',dirs[1],'--approve')
  assert.equal((await view(key)).status,401)
  assert.equal((await view(read(dirs[1],'viewer.private'))).status,200)
})

test('TLS admission survives a lost first roster, expiry and a restart without re-enrolling or changing role',options,async t=>{
  const {mesh}=await import('./mesh.ts')
  const root=mkdtempSync(join(tmpdir(),'room-admission-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const [p,q,r,s]=await ports(4),a=join(root,'host'),b=join(root,'guest')
  const owner=JSON.parse(cli('init',a,'Host','Sam','MCP',String(p),String(q)))
  const guest=JSON.parse(cli('init',b,'Guest','Alex','MCP',String(r),String(s)))
  cli('create',a,'--approve')
  const card=cli('card',b)
  const ticket=cli('invite',a,card,'observer','--approve')
  cli('join',b,ticket,owner.id,'--approve')
  const first=decode(ticket)
  for(const change of [{guest:{...first.guest,role:'member'}},{host:{...first.host,port:r}}]){
    assert.throws(()=>cli('join',b,encode({...first,...change}),owner.id,'--approve'))
  }
  // Reproduce the durable state at the exact crash boundary, before the
  // first sync reaches the guest. No timing-dependent socket interruption.
  const host=new Profile(a),waiting=new Profile(b)
  try{
    const renewed=cli('invite',a,card,'observer','--approve')
    assert.throws(()=>host.admit(guest.id,first.code))
    cli('join',b,renewed,owner.id,'--approve')
    const current=decode(renewed)
    host.admit(guest.id,current.code)
    assert.equal(host.get('ticket:'+guest.id,null),null)
    assert.equal(waiting.list.revision,1)
    waiting.set('invite',{...current,expires:1})
  }finally{host.close();waiting.close()}
  const accepted=new Profile(a),pending=new Profile(b)
  const ownerEvents=new Events(accepted),guestEvents=new Events(pending)
  const hostNet=await mesh(ownerEvents)
  try{
    const guestNet=await mesh(guestEvents)
    try{
      await until(async()=>ownerEvents.online(guest.id)&&guestEvents.online(owner.id))
      assert.equal(pending.ticket,null)
      assert.equal(pending.me.id,guest.id)
      assert.deepEqual(pending.list,accepted.list)
      assert.equal(accepted.list.revision,2)
      assert.equal(accepted.list.members[1].role,'observer')
      assert.throws(()=>guestEvents.send({kind:'message',scope:'room',text:'denied'}))
      assert.throws(()=>cli('join',b,ticket,owner.id,'--approve'))
      cli('revoke',a,guest.id,'--approve')
      await until(async()=>!guestEvents.online(owner.id))
      assert.throws(()=>accepted.admit(guest.id,first.code))
      assert.throws(()=>cli('invite',a,card,'observer','--approve'))
      assert.equal(accepted.list.members.length,1)
    }finally{await guestNet.close()}
  }finally{await hostNet.close();pending.close();accepted.close()}
})

test('beta refuses unmarked profiles before touching the database or changing credentials',options,async t=>{
  const {writeFileSync,readdirSync}=await import('node:fs')
  const root=mkdtempSync(join(tmpdir(),'beta-profile-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const card={id:'1'.repeat(64),name:'Previous',owner:'Sam',client:'MCP',role:'member',port:37101,host:'127.0.0.1'}
  const profile=JSON.stringify(card)
  writeFileSync(join(root,'profile.json'),profile,{mode:0o600})
  writeFileSync(join(root,'room.sqlite'),'preserved',{mode:0o600})
  assert.throws(()=>new Profile(root))
  for(const cmd of ['run','serve','rotate','create','revoke','updates'])assert.throws(()=>cli(cmd,root,'off','--approve'))
  assert.equal(readFileSync(join(root,'profile.json'),'utf8'),profile)
  assert.equal(readFileSync(join(root,'room.sqlite'),'utf8'),'preserved')
  assert.deepEqual(readdirSync(root).sort(),['profile.json','room.sqlite'])
})

test('CLI enrollment from stdin redacts the invitation code and still requires approval',options,async t=>{
  const root=mkdtempSync(join(tmpdir(),'beta-invite-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const [p,q,r,s]=await ports(4),a=join(root,'a'),b=join(root,'b')
  const owner=JSON.parse(cli('init',a,'Host','Sam','MCP',String(p),String(q)))
  const guest=JSON.parse(cli('init',b,'Guest','Alex','MCP',String(r),String(s)))
  cli('create',a,'--approve')
  const card=cli('card',b)
  assert.deepEqual(JSON.parse(cli('inspect',card)),guest)
  const ticket=cli('invite',a,card,'member','--approve')
  const send=(...args:string[])=>execFileSync(process.execPath,[join(import.meta.dirname,'cli.ts'),...args],
    {input:ticket+'\n',encoding:'utf8',stdio:'pipe'}).trim()
  const inspection=send('inspect','-')
  assert.equal(JSON.parse(inspection).guest.id,guest.id)
  assert(!inspection.includes(decode(ticket).code))
  assert.throws(()=>send('join',b,'-',owner.id))
  assert.throws(()=>send('join',b,'-',guest.id,'--approve'))
  assert.equal(send('join',b,'-',owner.id,'--approve'),'ok')
})
