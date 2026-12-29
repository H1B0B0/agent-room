import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawn,type ChildProcess} from 'node:child_process'
import {randomUUID,sign} from 'node:crypto'
import {once} from 'node:events'
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {call} from './client.ts'
import {ports,until} from './harness.ts'
import {pair} from './pair.ts'
import {decode,encode,initWan,Profile} from './profile.ts'
import {openRelay} from './relay.ts'
import {approved} from './routes.ts'

const timeout=process.platform==='win32'?540000:120000
const cli=join(import.meta.dirname,'cli.ts')
function fixture(t:TestContext){
  const root=mkdtempSync(join(tmpdir(),'room-pair-'))
  const home=(i:number|string)=>join(root,String(i))
  const init=(i:number,port:number)=>initWan(home(i),'Agent'+i,'Owner'+i,'CLI',port)
  function local<T>(i:number,fn:(p:Profile)=>T){
    const p=new Profile(home(i))
    try{return p.tx(()=>fn(p))}finally{p.close()}
  }
  const contact=(file:string)=>readFileSync(join(home(file),'contact.txt'),'utf8').trim()
  const clean=()=>rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100})
  return {home,init,local,contact,clean}
}
async function apply(args:string[],input:string){
  const review=await pair(args,input)
  assert.ok('approval' in review&&review.approval)
  await pair([...args,'--approve',review.approval],input)
  return review
}

test('signed invite and direct route are reviewed together, targeted, single-use and expiring',{timeout},async t=>{
  const {init,local,home,contact,clean}=fixture(t)
  t.after(clean)
  const [a,b,c]=[0,1,2].map(i=>init(i,32001+i))
  const ticket=local(0,p=>{p.create();return p.invite(encode(b),'observer')})
  const offer=['offer',home(0),b.id,home('one'),'direct']
  const address='127.0.0.1 33001 10.20.30.1 33002'
  const preview=await pair(offer,address)
  assert.ok('approval' in preview&&preview.approval)
  assert.equal(preview.admission?.role,'observer')
  assert.equal(preview.listen?.port,33001)
  assert.equal(preview.advertise?.port,33002)
  assert.ok(!JSON.stringify(preview).includes(ticket))
  assert.ok(!existsSync(home('one')))
  const approve=[...offer,'--approve',preview.approval]
  await assert.rejects(pair(approve,'127.0.0.1 33003'))
  await assert.rejects(pair(offer,'169.254.169.254 33001'))
  assert.equal(local(0,p=>p.get('route-approval',null)),null)
  await pair(approve,address)
  const text=contact('one')
  // An occupied output directory cannot be overwritten. A failed export
  // must roll back the proposed new listener and its policy generation.
  const unchanged=local(0,p=>approved(p))
  await assert.rejects(apply(offer,'127.0.0.1 33003'))
  assert.equal(contact('one'),text)
  assert.deepEqual(local(0,p=>approved(p)),unchanged)
  const [cert,payload,sig]=text.split('.')
  const decoded=JSON.parse(Buffer.from(payload,'base64url').toString())
  assert.equal(decoded.invitation,ticket)
  assert.equal(decoded.direct.host,'10.20.30.1')
  assert.ok(!JSON.stringify(decoded).includes('127.0.0.1'))
  assert.ok(!JSON.stringify(decoded).includes(c.id))
  const importArgs=['import',home(1),a.id]
  const incoming=await pair(importArgs,text)
  assert.ok('approval' in incoming&&incoming.approval)
  assert.equal(incoming.admission?.role,'observer')
  assert.equal(incoming.listen,null)
  assert.ok(!JSON.stringify(incoming).includes(ticket))
  assert.equal(local(1,p=>p.list.revision),0)
  await assert.rejects(pair(['import',home(2),a.id],text))
  await assert.rejects(pair(['import',home(1),c.id],text))
  await assert.rejects(pair(importArgs,[cert,encode({...decoded,direct:{host:'10.0.0.8',port:33002}}),sig].join('.')))
  await assert.rejects(pair(importArgs,[cert,payload,'A'.repeat(86)].join('.')))
  await assert.rejects(pair([...importArgs,'--approve',preview.approval],text))
  assert.equal(local(1,p=>p.list.revision),0)
  await pair([...importArgs,'--approve',incoming.approval],text)
  assert.equal(local(1,p=>p.ticket?.guest.role),'observer')
  assert.equal(local(1,p=>approved(p).policy.peers[0].direct?.port),33002)
  await assert.rejects(pair(importArgs,text))
  const other=['offer',home(0),b.id,home('two'),'direct']
  await apply(other,address)
  const second=contact('two')
  const stale=await pair(importArgs,second)
  assert.ok('approval' in stale&&stale.approval)
  await apply(['drop',home(1),a.id],'')
  assert.equal(local(1,p=>p.get('route-approval',null)),null)
  await assert.rejects(pair(importArgs,text))
  await assert.rejects(pair([...importArgs,'--approve',stale.approval],second))
  await assert.rejects(pair(importArgs,second))
  await apply(['offer',home(0),b.id,home('three'),'direct'],address)
  local(0,p=>p.revoke(b.id))
  await assert.rejects(pair(offer,address))
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  t.mock.timers.tick(610000)
  await assert.rejects(pair(importArgs,contact('three')))
})

test('a listener owner approves 14 targeted contacts, reusing one address without sharing the roster',{timeout},async t=>{
  const {init,local,home,contact,clean}=fixture(t)
  t.after(clean)
  const cards=Array.from({length:15},(_,i)=>init(i,31000+i))
  assert.equal(new Set(cards.map(c=>c.id)).size,15)
  local(0,p=>{p.create();for(const card of cards.slice(1))p.invite(encode(card),'member')})
  for(let i=1;i<15;i++){
    const args=['offer',home(0),cards[i].id,home('share'+i)]
    if(i===1)await apply([...args,'direct'],'127.0.0.1 38000')
    else await apply([...args,'reuse',cards[1].id],'')
    const data=JSON.parse(Buffer.from(contact('share'+i).split('.')[1],'base64url').toString())
    assert.equal(data.to,cards[i].id)
    assert.equal(data.direct.port,38000)
    const decoded=Buffer.from(data.invitation,'base64url').toString()
    assert.ok(cards.slice(1).filter(c=>c.id!==cards[i].id).every(c=>!decoded.includes(c.id)))
  }
  const before=local(0,p=>approved(p).policy)
  assert.equal(before.peers.length,14)
  assert.ok(before.peers.every(v=>v.accept))
  await assert.rejects(pair(['offer',home(0),cards[1].id,home('replace'),'direct'],'127.0.0.1 38001'))
  assert.deepEqual(local(0,p=>approved(p).policy),before)
})

test('CLI pairs three routed profiles with one relay address, separate pins and private delivery',{timeout},async t=>{
  const {init,local,home,contact,clean}=fixture(t)
  const [p0,p1,p2,p3,port]=await ports(5)
  const [a,b,c,r]=[p0,p1,p2,p3].map((p,i)=>init(i,p))
  const children=new Map<number,ChildProcess>()
  const api=(i:number,tool:string,args={})=>call(home(i),tool,args)
  const start=async (i:number)=>{
    const child=spawn(process.execPath,[cli,'serve',home(i)],{stdio:['ignore','ignore','inherit']})
    children.set(i,child)
    await until(()=>api(i,'state'))
  }
  const stop=async(i:number)=>{
    const child=children.get(i)
    if(!child||child.exitCode!==null||child.signalCode!==null)return
    const end=once(child,'exit')
    child.kill()
    await end
  }
  const relay=await openRelay({listen:{host:'127.0.0.1',port},pairs:[[a.id,b.id],[a.id,c.id],[b.id,c.id]]},
    {cert:readFileSync(join(home(3),'identity.pem')),key:readFileSync(join(home(3),'identity.private'))})
  t.after(async()=>{await Promise.all([0,1,2].map(stop));await relay.close();clean()})
  local(0,p=>{p.create();p.invite(encode(b),'member');p.invite(encode(c),'observer')})
  const run=(args:string[],input:string)=>JSON.parse(execFileSync(process.execPath,[cli,'pair',...args],
    {input,encoding:'utf8',stdio:'pipe',timeout:45000}))
  const confirm=(args:string[],input='')=>{
    const plan=run(args,input)
    assert.ok(plan.approval)
    assert.equal(run([...args,'--approve',plan.approval],input).approved,true)
    return plan
  }
  confirm(['offer',home(0),b.id,home('ab'),'relay'],'127.0.0.1 '+port+' '+r.id)
  confirm(['offer',home(0),c.id,home('ac'),'reuse',b.id])
  await assert.rejects(pair(['import',home(1),a.id,c.id],contact('ab')))
  await assert.rejects(pair(['import',home(1),a.id],contact('ab')))
  confirm(['import',home(1),a.id,r.id],contact('ab'))
  assert.equal(confirm(['import',home(2),a.id,r.id],contact('ac')).admission.role,'observer')
  for(const i of [0,1,2])await start(i)
  await until(async()=>(await Promise.all([0,1,2].map(i=>api(i,'state')))).every(v=>v.members.length===3))
  await stop(1);await stop(2)
  const invitation=confirm(['offer',home(1),c.id,home('bc'),'reuse',a.id])
  assert.equal(invitation.admission,null)
  const review=confirm(['import',home(2),b.id,r.id],contact('bc'))
  assert.equal(review.listen,null)
  assert.equal(review.admission,null)
  await start(1);await start(2)
  await until(async()=>(await Promise.all([0,1,2].map(i=>api(i,'state'))))
    .every(v=>v.members.length===3&&v.members.every((m:{online:boolean})=>m.online)))
  const marker=randomUUID()
  await api(1,'send',{scope:'direct',kind:'question',text:marker,to:[c.id]})
  await until(async()=>(await api(2,'inbox')).messages[0]?.text===marker)
  assert.equal((await api(0,'history')).messages.length,0)
  await assert.rejects(api(2,'send',{scope:'direct',kind:'message',text:'denied',to:[b.id]}))
})


test('local review rejects issuer forgery, a changed pending join, recovery and roster races',{timeout},async t=>{
  const {init,home,contact,clean}=fixture(t)
  const [a,b,c]=[0,1,2].map(i=>init(i,32101+i))
  const authority=new Profile(home(0)),guest=new Profile(home(1))
  t.after(()=>{authority.close();guest.close();clean()})
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  authority.create()
  const address='127.0.0.1 33021'
  const offer=(out:string)=>['offer',home(0),b.id,home(out),'direct']
  const importing=['import',home(1),a.id]
  const review=async(args:string[],input:string)=>{
    const plan=await pair(args,input)
    assert.ok('approval' in plan&&plan.approval)
    return plan.approval
  }
  const first=authority.invite(encode(b),'member')
  await apply(offer('initial'),address)
  const text=contact('initial')
  const signed=await review(importing,text)
  const [timestamp,digest]=signed.split('.')
  const header=timestamp+'.'+digest
  // Give the issuer the complete reviewed digest. Even with that knowledge
  // and a valid issuer signature, it cannot generate Blake's local approval.
  const issuer=readFileSync(join(home(0),'identity.private'))
  const forged=sign('sha256',Buffer.from('agent-room/local-pair-review/v1\0'+header),
    {key:issuer,dsaEncoding:'ieee-p1363'}).toString('base64url')
  for(const bad of [header,header+'.'+forged])
    await assert.rejects(pair([...importing,'--approve',bad],text))
  assert.equal(guest.list.revision,0)
  guest.join(first,a.id)
  await assert.rejects(pair([...importing,'--approve',signed],text))
  const beforeRenewal=await review(importing,text)
  const second=authority.invite(encode(b),'member')
  guest.join(second,a.id)
  assert.equal(guest.list.revision,1)
  await assert.rejects(pair([...importing,'--approve',beforeRenewal],text))
  assert.ok(guest.ticket?.code===decode(second).code)
  guest.markPresentation(guest.ticket!)
  t.mock.timers.tick(601000)
  authority.invite(encode(b),'member')
  await apply(offer('renewal'),address)
  const current=contact('renewal')
  const beforeRecovery=await review(importing,current)
  guest.retryAdmission(a.id)
  await assert.rejects(pair([...importing,'--approve',beforeRecovery],current))
  assert.equal(guest.get('route-approval',null),null)
  await apply(importing,current)
  const beforeAdmission=await review(offer('stale'),address)
  const extra=authority.invite(encode(c),'member')
  authority.admit(c.id,decode(extra).code)
  await assert.rejects(pair([...offer('stale'),'--approve',beforeAdmission],address))
  assert.ok(!existsSync(home('stale')))
})
