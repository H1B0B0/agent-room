// Negative cases use correctly signed files from fictitious identities.
// No worker or socket should be started during any review.
import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,existsSync,rmSync} from 'node:fs'
import {encode,Profile,initWan} from './profile.ts'
import {meet} from './meet.ts'
import {pair,signSignal} from './pair.ts'
import {configureRoutes} from './routes.ts'

const options={timeout:180000,skip:!(process.env.AGENT_ROOM_PYTHON&&process.env.AGENT_ROOM_NICE_PATH)}
const network='127.0.0.1 127.0.0.1 41000 42000 127.0.0.1 40000'
const candidate={host:'127.0.0.1',port:41001,ufrag:'abcd',password:'A'.repeat(22)}

function setup(t:TestContext){
  const dir=mkdtempSync(join(tmpdir(),'contact guard '))
  const profiles:Profile[]=[]
  const prior=process.env.AGENT_ROOM_ICE_LOOPBACK_TEST
  process.env.AGENT_ROOM_ICE_LOOPBACK_TEST='1'
  t.after(()=>{
    if(prior===undefined)delete process.env.AGENT_ROOM_ICE_LOOPBACK_TEST
    else process.env.AGENT_ROOM_ICE_LOOPBACK_TEST=prior
    for(const p of profiles)p.close()
    rmSync(dir,{recursive:true,force:true,maxRetries:8})
  })
  for(const i of [0,1]){
    const path=join(dir,String(i))
    initWan(path,'Lab'+i,'Owner'+i,'Review',35600+i)
    profiles.push(new Profile(path))
  }
  const [a,b]=profiles
  a.create()
  const invitation=a.invite(encode(b.me),'observer')
  const from=a.me.id,to=b.me.id,output=join(dir,'new')
  const issued=Date.now()
  const data={v:1,seq:1,nonce:'8'.repeat(64),room:from,from,to,reply:null,issued,
    expires:issued+120000,invitation,candidate}
  const offer=['offer',a.dir,to,output,'--start']
  const answer=['answer',b.dir,from,output,'--start']
  const signed=(changes:object={})=>network+'\r\n'+signSignal(a,{...data,...changes})
  return {a,b,from,to,offer,answer,signed,output,issued,invitation}
}

test('review rejects even signed stale, misdirected or overbroad ICE offers',options,async t=>{
  const {b,answer,signed,output,issued,invitation,from}=setup(t)
  t.mock.timers.enable({apis:['Date'],now:issued})
  const first=signed({issued:issued+5000})
  const review=await meet(answer,first)
  assert('approval' in review&&review.approval&&review.admission?.guest.role==='observer')
  const shown=JSON.stringify(review)
  assert(!shown.includes(invitation)&&!shown.includes(candidate.password)&&!shown.includes(candidate.ufrag))
  for(const change of [
    {expires:issued},{expires:issued+120001},{issued:issued+11000},
    {to:from},{room:'4'.repeat(64)},{reply:'5'.repeat(64)},{seq:0},{extra:true},
    {candidate:{...candidate,port:42001}},{candidate:{...candidate,host:'169.254.169.254'}},
    {candidate:{...candidate,url:'https://invalid.example/'}},{candidate:{...candidate,password:'bad\n'}}
  ])await assert.rejects(meet(answer,signed(change)))
  await assert.rejects(pair(['import',b.dir,from],first.split('\r\n')[1]))
  await assert.rejects(meet([...answer,'--approve',review.approval],signed({seq:2})))
  await meet(['off',b.dir,from,'--approve'],'')
  await assert.rejects(meet(answer,first))
  t.mock.timers.tick(120001)
  await assert.rejects(meet([...answer,'--approve',review.approval],first))
  assert(!b.ticket&&!b.list.revision&&!b.get('route-approval',null)&&!existsSync(output))
})

test('local approval cannot outlive its review, ticket, output choice or route policy',options,async t=>{
  const {a,to,offer,issued,output}=setup(t)
  t.mock.timers.enable({apis:['Date'],now:issued})
  delete process.env.AGENT_ROOM_ICE_LOOPBACK_TEST
  await assert.rejects(meet(offer,network))
  process.env.AGENT_ROOM_ICE_LOOPBACK_TEST='1'
  const first=await meet(offer,network)
  assert('approval' in first&&first.approval)
  await assert.rejects(meet([...offer.slice(0,3),output+'2','--start','--approve',first.approval],network))
  t.mock.timers.tick(120000)
  await assert.rejects(meet([...offer,'--approve',first.approval],network))
  const second=await meet(offer,network)
  assert('approval' in second&&second.approval)
  a.tx(()=>configureRoutes(a,{room:a.me.id,identity:a.me.id,listen:null,advertise:null,
    peers:[{id:to,direct:{host:'127.0.0.1',port:36000}}]}))
  await assert.rejects(meet([...offer,'--approve',second.approval],network))
  a.tx(()=>configureRoutes(a,null))
  const last=await meet(offer,network)
  assert('approval' in last&&last.approval)
  a.tx(()=>a.revoke(to))
  await assert.rejects(meet([...offer,'--approve',last.approval],network))
  assert(!existsSync(output)&&!a.get('meet-job',null)&&!a.get('route-approval',null))
})

test('lost first roster permits only a bounded, proven retry with a fresh authority offer',options,async t=>{
  const {a,b,from,to,invitation,signed,answer,issued}=setup(t)
  t.mock.timers.enable({apis:['Date'],now:issued})
  b.join(invitation,from)
  const offer=()=>signed({issued:Date.now(),expires:Date.now()+100000,invitation:undefined})
  t.mock.timers.tick(601000)
  await assert.rejects(meet(answer,offer()))
  assert.throws(()=>b.retryAdmission(from))
  const renewed=a.invite(encode(b.me),'observer')
  b.join(renewed,from)
  const presented=b.ticket!
  b.markPresentation(presented)
  a.admit(to,presented.code)
  t.mock.timers.tick(601000)
  const review=await meet(answer,offer())
  assert('approval' in review&&review.recoveryUntil===presented.expires+90000)
  assert(!JSON.stringify(review).includes(presented.code))
  t.mock.timers.tick(91000)
  await assert.rejects(meet(answer,offer()))
  b.retryAdmission(from)
  const confirmed=await meet(answer,offer())
  assert('approval' in confirmed&&confirmed.recoveryUntil===Date.now()+600000)
  t.mock.timers.tick(600000)
  await assert.rejects(meet(answer,offer()))
})
