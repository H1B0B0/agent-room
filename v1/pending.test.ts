import {test} from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,rmSync} from 'node:fs'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {encode,initWan,Profile} from './profile.ts'
import {configureRoutes,inspectRoutes} from './routes.ts'
import {mesh} from './mesh.ts'
import {Events} from './events.ts'
import {ports} from './harness.ts'

test('unused expired invitation never dials, proven first attempt has bounded recovery and no expired code', {timeout:90000},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'room-pending-'))
  const [a,b,c]=await ports(3)
  const address={host:'127.0.0.1',port:c}
  const host=initWan(join(dir,'a'),'A','A','Test',a)
  const guest=initWan(join(dir,'b'),'B','B','Test',b)
  const owner=new Profile(join(dir,'a')),member=new Profile(join(dir,'b'))
  let dials=0
  const trap=createServer(s=>{dials++;s.destroy()})
  const sessions:Awaited<ReturnType<typeof mesh>>[]=[]
  t.after(async()=>{
    await Promise.all(sessions.map(s=>s.close()))
    if(trap.listening)trap.close()
    owner.close();member.close()
    rmSync(dir,{recursive:true,force:true,maxRetries:5})
  })
  owner.create()
  member.join(owner.invite(encode(guest),'member'),host.id)
  const ticket=member.ticket!
  configureRoutes(member,{identity:guest.id,room:host.id,listen:null,advertise:null,peers:[{id:host.id,direct:address}]})
  trap.listen(address);await once(trap,'listening')
  const start=Date.now()
  t.mock.timers.enable({apis:['Date'],now:start})
  t.mock.timers.tick(620000)
  assert(!member.authorityContact())
  assert.throws(()=>member.retryAdmission(host.id))
  const blocked=await mesh(new Events(member))
  sessions.push(blocked)
  await wait(500)
  assert.equal(inspectRoutes(member).status?.peers[0]?.issue,'not-admitted-or-lease-expired')
  assert.equal(dials,0)
  await blocked.close()
  const closed=once(trap,'close');trap.close();await closed
  // Renew before presentation, then emulate a crash immediately after admission.
  assert.throws(()=>member.markPresentation(ticket))
  member.join(owner.invite(encode(guest),'member'),host.id)
  const renewed=member.ticket!
  member.markPresentation(renewed)
  owner.admit(guest.id,renewed.code)
  t.mock.timers.tick(601000)
  assert(member.authorityContact())
  t.mock.timers.tick(91000)
  assert(!member.authorityContact())
  assert.throws(()=>member.retryAdmission(guest.id))
  member.retryAdmission(host.id)
  assert(member.authorityContact())
  t.mock.timers.tick(600000)
  assert(!member.authorityContact())
  member.retryAdmission(host.id)
  configureRoutes(owner,{identity:host.id,room:host.id,listen:address,advertise:null,peers:[{id:guest.id,accept:true}]})
  sessions.push(await mesh(new Events(owner)))
  const events=new Events(member)
  sessions.push(await mesh(events))
  for(let i=0;i<45&&!events.online(host.id);i++){await wait(100);t.mock.timers.tick(100)}
  assert(events.online(host.id))
  assert.equal(member.ticket,null)
  assert.equal(member.get('pending-proof',null),null)
  assert.equal(owner.list.members.length,2)
})
