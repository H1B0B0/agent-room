import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,rmSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {init,member,Profile,roster,encode,decode} from './profile.ts'
import {Events} from './events.ts'
import type {Body} from './events.ts'

test('grant continuity, immutable identity, local network boundary, paged backlog and independent retry', {skip:process.platform==='win32'},t=>{
  const base=mkdtempSync(join(tmpdir(),'loft-policy-'))
  const a=init(join(base,'a'),'A','Host','client',31001,31002)
  const b=init(join(base,'b'),'B','Guest','client',31003,31004)
  const p=new Profile(join(base,'a')),g=new Profile(join(base,'b'))
  t.after(()=>{p.close();g.close();rmSync(base,{recursive:true,force:true})})
  p.create()
  const card=encode(b)
  assert.throws(()=>p.invite(encode({...b,host:'10.3.4.5'}),'member'))
  const ticket=p.invite(card,'member')
  g.join(ticket,a.id)
  const replacement=p.invite(card,'member')
  g.join(replacement,a.id)
  p.admit(b.id,decode(replacement).code)
  const expected=p.list
  assert.throws(()=>g.acceptRoster({...expected,members:[expected.members[0],member({...b,role:'observer'})]}))
  g.acceptRoster(roster(expected,a.id))
  assert.throws(()=>g.acceptRoster({revision:3,members:[{...expected.members[0],port:31006},b]}))
  const c=member({...b,id:'f'.repeat(64),port:31005})
  g.acceptRoster({revision:3,members:[...expected.members,c]})
  g.acceptRoster({...expected,revision:4})
  assert.throws(()=>g.acceptRoster({revision:5,members:[...expected.members,c]}))
  const e=new Events(g)
  e.online=()=>true
  const incoming:Body={id:randomUUID(),from:a.id,to:[b.id],text:'One',scope:'direct',at:Date.now(),kind:'question'}
  assert.throws(()=>e.incoming(b.id,incoming))
  assert.equal(e.incoming(a.id,{...incoming,to:[c.id]}),'rejected')
  assert.equal(e.incoming(a.id,{...incoming,text:'x'.repeat(4097)}),'rejected')
  assert.equal(e.incoming(a.id,incoming),'stored')
  assert.throws(()=>e.incoming(a.id,{...incoming,text:'Changed'}))
  const first=e.send({kind:'reply',scope:'direct',to:[a.id],parent:incoming.id,text:'Reply'})
  e.defer(a.id,first.id)
  const next=e.send({kind:'message',scope:'direct',to:[a.id],text:'Independent'})
  assert.equal(e.next(a.id)?.m.id,next.id)
  for(let i=0;i<100;i++)e.incoming(a.id,{...incoming,id:randomUUID(),text:'Record '+i})
  const page=e.history()
  assert.equal(page.messages.length,100)
  assert(page.more)
  assert.equal(e.history(page.messages[0].seq).messages.length,3)
  assert.equal(e.history(undefined,'record 57').messages.length,1)
  assert.equal(e.inbox(e.inbox().cursor).messages.length,1)
})

test('user-service templates select the reviewed supervisor with no peer parameters or credentials',async()=>{
  const {service}=await import('./service.ts')
  const args=['/private/test','/bin/node','/src/v1/cli.ts'] as const
  assert.match(service('linux',...args).body,/ExecStart=\/bin\/node \/src\/v1\/cli.ts run \/private\/test\n/)
  assert.match(service('darwin',...args).body,/<string>run<\/string>\n<string>\/private\/test<\/string>/)
  assert.notEqual(service('linux',...args).file,service('linux','/private/test2').file)
  assert.throws(()=>service('linux','/test/%i'))
  assert.throws(()=>service('darwin','/private/<unsafe>'))
  assert.throws(()=>service('win32',...args))
})
