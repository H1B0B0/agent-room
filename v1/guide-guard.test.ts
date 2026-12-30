import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {chmodSync,linkSync,mkdtempSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {deadline,readPrivate,verifyCard} from './guide.ts'
import {signCard,signSignal,verifySignal} from './pair.ts'
import {createPrivate,windows} from './platform.ts'
import {initWan,Profile} from './profile.ts'

const loop='127.0.0.1'
test('guide · hard expiry including sleep or clock rollback',t=>{
  t.mock.timers.enable({apis:['Date'],now:200000})
  const left=deadline(120000)
  t.mock.timers.tick(119000)
  assert(left()<=1000)
  t.mock.timers.tick(1000)
  assert.throws(left)
  const fresh=deadline(65000)
  t.mock.timers.setTime(300000)
  assert.throws(fresh)
  assert.throws(deadline(0))
})

test('guide · refuses pipe automation outside the confined lab and accepts no path or approval flag',()=>{
  const env={...process.env}
  delete env.AGENT_ROOM_GUIDE_TEST_ROOT
  delete env.AGENT_ROOM_ICE_LOOPBACK_TEST
  for(const args of [[],['--fr'],['--approve'],['./existing']]){
    const {status,stdout}=spawnSync(process.execPath,[join(import.meta.dirname,'cli.ts'),'guide',...args],
      {env,encoding:'utf8',windowsHide:true,timeout:10000,input:'host\nCHECK\n'})
    assert(status!==null&&status!==0)
    assert(!stdout.includes('[MODE]'))
  }
})

test('guide · peer card binds signer, role, network and time. No admission via a card',t=>{
  const dir=mkdtempSync(join(realpathSync.native(tmpdir()),'guide-guard '))
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5}))
  const profile=join(dir,'member')
  const identity=initWan(profile,'Guest','Owner B','Trial',51001)
  const p=new Profile(profile)
  try{
    const id='f'.repeat(64)
    const data={v:1,mode:'join',address:loop,identity,issued:Date.now()}
    const wire=signCard(p,data)
    const accept=(s:string)=>verifyCard(s,'host',loop,id)
    assert.deepEqual(accept(wire),data)
    const [cert,body,sig]=wire.split('.')
    assert.throws(()=>accept(cert+'.'+body+'.'+(sig.startsWith('A')?'B':'A')+sig.slice(1)))
    assert.throws(()=>verifySignal(wire,identity.id))
    assert.throws(()=>accept(signSignal(p,data)))
    assert.throws(()=>verifyCard(wire,'join',loop,id))
    assert.throws(()=>verifyCard(wire,'host',loop,identity.id))
    for(const change of [
      {address:'169.254.169.254'},{address:'localhost'},{address:'192.168.0.1'},
      {address:'127.0.0.1\n'},{issued:Date.now()+60000},{issued:Date.now()-600000},
      {v:2},{extra:true},{identity:{...identity,id}},{identity:{...identity,role:'owner'}},
      {identity:{...identity,client:'bad\n'}},{identity:{...identity,host:loop,port:51002}}
    ])assert.throws(()=>accept(signCard(p,{...data,...change})))
    assert(!p.list.revision&&!p.ticket&&!p.get('route-approval',null))
  }finally{p.close()}
})

test('guide · private drop folder refuses hard links, aliases, extra lines and oversized files',t=>{
  const dir=mkdtempSync(join(realpathSync.native(tmpdir()),'guide files '))
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5}))
  const inbox=join(dir,'Receive')
  createPrivate(inbox)
  const file=join(inbox,'card.txt')
  const write=(s:string)=>writeFileSync(file,s,{mode:0o600})
  write('AA.BB.CC\r\n')
  assert.equal(readPrivate(file),'AA.BB.CC')
  for(const s of ['','AA.BB.CC\nANSWER','AA.BB.CC\u0000','AA.BB.'+'X'.repeat(16400)]){
    write(s)
    assert.throws(()=>readPrivate(file))
  }
  write('AA.BB.CC')
  if(!windows){
    chmodSync(file,0o644)
    assert.throws(()=>readPrivate(file))
    chmodSync(file,0o600)
    const alias=join(inbox,'signal.txt')
    symlinkSync(file,alias)
    assert.throws(()=>readPrivate(alias))
  }
  linkSync(file,join(inbox,'other'))
  assert.throws(()=>readPrivate(file))
})
