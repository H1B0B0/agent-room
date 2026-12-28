// No native task/agent/unit is created. Only the plan and refusal tests spawn
// the actual CLI. Every manager operation has a non-executing in-memory stub.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync,chmodSync,mkdtempSync,readFileSync,realpathSync,readdirSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,win32} from 'node:path'
import test,{type TestContext} from 'node:test'
import {createPrivate} from './platform.ts'
import {init} from './profile.ts'
import {manage,service,type NativeHost} from './service.ts'

const id='a'.repeat(64),sid='S-1-5-21-123-456-789-1001'
const unixOnly={skip:process.platform==='win32'||process.getuid?.()===0}
function fixture(t:TestContext,os:string){
  const home=realpathSync.native(mkdtempSync(join(tmpdir(),'agent-room-service-')))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const dir=join(home,'Private Profile')
  createPrivate(dir)
  const card=(identity=id)=>writeFileSync(join(dir,'profile.json'),JSON.stringify({
    format:'agent-room/profile-beta.2',id:identity,role:'member',owner:'Example',name:'Fixture',
    host:'127.0.0.1',port:18001,client:'Test'}),{mode:0o600})
  card()
  writeFileSync(join(dir,'agent.json'),'never-emit-this-secret',{mode:0o600})
  const calls:string[][]=[]
  const windows=os==='win32'
  const homeWin='C:\\Windows',bin=win32.join(homeWin,'System32')
  let normalize=(xml:string)=>xml
  let scheduled='',loaded=false,dropIn='',fault=''
  const h:NativeHost={
    os,home,uid:process.getuid?.()??-1,systemRoot:homeWin,
    node:windows?'C:\\Program Files\\nodejs\\node.exe':'/opt/Node JS/bin/node',
    cli:windows?'C:\\Applications\\Agent Room\\v1\\cli.ts':'/opt/Agent Room/v1/cli.ts',
    call(cmd,args){
      calls.push([cmd,...args])
      if(fault&&args.includes(fault))return {code:9,out:''}
      if(windows){
        if(cmd===win32.join(bin,'whoami.exe'))return {code:0,out:'"Owner","'+sid+'"'}
        assert.equal(cmd,win32.join(bin,'schtasks.exe'))
        assert.equal(args[1],'/TN')
        assert.match(args[2],/^org\.agentroom\.v1\.[a-f0-9]{16}$/)
        if(args[0]==='/Query')return {code:scheduled?0:1,out:scheduled}
        if(args[0]==='/Create'){
          assert(!scheduled&&!args.includes('/F'))
          const file=args.at(-1)!
          assert(file.startsWith(dir))
          scheduled=normalize(readFileSync(file,'utf16le').trim())
        }
        if(args[0]==='/Delete')scheduled=''
      }else if(os==='linux'){
        assert.equal(cmd,'/usr/bin/systemctl')
        assert.equal(args[0],'--user')
        if(args[1]==='daemon-reload')loaded=existsSync(file)
        if(args[1]==='show')return {code:0,out:'FragmentPath='+(loaded?file:'')+'\nDropInPaths='+dropIn}
      }else{
        assert.equal(cmd,'/bin/launchctl')
        assert(args[1].startsWith('gui/'+h.uid))
        if(args[0]==='print')return {code:loaded?0:113,out:'\tpath = '+file}
        if(args[0]==='bootstrap')loaded=true
        if(args[0]==='bootout')loaded=false
      }
      return {code:0,out:''}
    }
  }
  const name=manage([dir,'--name'],h)
  const file=join(home,os==='linux'?'.config/systemd/user':'Library/LaunchAgents',name)
  const op=(s:string)=>manage([s,dir,...(s==='status'||s==='plan'?[]:['--approve'])],h)
  calls.length=0
  return {home,dir,file,h,op,calls,card,setDropIn:(x:string)=>{dropIn=x},
    readback:(f:typeof normalize)=>{scheduled='';normalize=f},
    tamper:()=>{scheduled+=' changed'},fail:(x:string)=>{fault=x}}
}

for(const os of ['linux','darwin','win32']){
  const opts=os==='win32'?{}:unixOnly
  test(os+' user registration • opt-in, stop, resume, remove, identity binding',opts,t=>{
    const {dir,h,op,calls,card}=fixture(t,os)
    for(const change of ['install','start','stop','remove']){
      for(const flags of [[],['--force'],['--approve','extra']])assert.throws(()=>manage([change,dir,...flags],h))
    }
    assert.equal(calls.length,0)
    const plan=op('plan')
    assert(!plan.includes('never-emit')&&!plan.includes('agent.json'))
    assert(plan.includes(id)&&plan.includes('--identity'))
    if(os==='linux')assert.match(plan,/ExecStart="\/opt\/Node JS\/bin\/node" "\/opt\/Agent Room\/v1\/cli.ts" run ".*Private Profile" --identity/)
    if(os==='darwin')assert.match(plan,/<string>run<\/string>\n<string>.*Private Profile<\/string>/)
    if(os==='win32'){
      assert(plan.includes('InteractiveToken')&&plan.includes('LeastPrivilege')&&plan.includes('<Hidden>false'))
      assert(!plan.includes('HighestAvailable')&&!plan.includes('Password'))
      assert.equal(plan.split(sid).length,3)
    }
    assert.match(op('status'),/No managed/)
    assert.match(op('install'),/Registered/)
    assert.throws(()=>op('install'))
    assert.match(op('status'),/Definition/)
    card('b'.repeat(64))
    assert.throws(()=>op('start'))
    assert.throws(()=>op('remove'))
    card()
    assert.match(op('stop'),/Stop/)
    assert.match(op('start'),/Start/)
    assert.match(op('remove'),/removed/)
    assert.match(op('status'),/No managed/)
    assert.deepEqual(readdirSync(dir).sort(),['agent.json','profile.json'])
    assert(calls.some(c=>c.includes(os==='linux'?'enable':os==='darwin'?'bootstrap':'/Create')))
    assert(calls.some(c=>c.includes(os==='linux'?'disable':os==='darwin'?'bootout':'/Delete')))
  })
  test(os+' • foreign or changed definitions never authorize stop or removal',opts,t=>{
    const {op,calls,file,tamper}=fixture(t,os)
    op('install')
    if(os==='win32')tamper()
    else writeFileSync(file,'not this registration')
    calls.length=0
    for(const action of ['stop','start','remove','install'])assert.throws(()=>op(action))
    assert(!calls.some(c=>c.some(v=>['stop','bootout','/End','/Run','/Delete','/Create'].includes(v))))
    if(os!=='win32')assert.equal(readFileSync(file,'utf8'),'not this registration')
  })
  test(os+' • manager refusal keeps owned files for reviewed recovery',opts,t=>{
    const {op,fail}=fixture(t,os)
    op('install')
    fail(os==='linux'?'stop':os==='darwin'?'bootout':'/End')
    assert.throws(()=>op('remove'))
    fail('')
    assert.match(op('remove'),/removed/)
  })
}

test('Windows registration requires an exact local non-elevated logon and one unchanged action',t=>{
  const {op,dir,calls,readback}=fixture(t,'win32')
  const xml=op('plan')
  const planned=(tag:string)=>xml.slice(xml.indexOf('<'+tag+'>'),xml.indexOf('</'+tag+'>')+tag.length+3)
  const foreign='S-1-5-21-123-456-789-9999'
  const altered=[
    xml.replace('</RegistrationInfo>','<URI>\\foreign</URI></RegistrationInfo>'),
    xml.replace('</Settings>','<Enabled>false</Enabled></Settings>'),
    xml.replace(sid,foreign),
    xml.replace('Principal id="Owner"><UserId>'+sid,'Principal id="Owner"><UserId>DOMAIN\\Owner'),
    xml.replace('Principal id="Owner"><UserId>'+sid,'Principal id="Owner"><UserId>'+foreign),
    xml.replace('InteractiveToken','Password'),
    xml.replace('LeastPrivilege','HighestAvailable'),
    xml.replace('</Principals>','<Principal id="Owner"><UserId>'+sid+'</UserId></Principal></Principals>'),
    xml.replace('</Principal>','<RunLevel>HighestAvailable</RunLevel></Principal>'),
    xml.replace('Context="Owner"','Context="Other"'),
    xml.replace('<Enabled>true','<Enabled>false'),
    xml.replaceAll('LogonTrigger','BootTrigger'),
    xml.replace('</Triggers>',planned('LogonTrigger')+'</Triggers>'),
    xml.replace('<UserId>'+sid+'</UserId>',''),
    xml.replace('node.exe','other.exe'),
    xml.replace('--identity','--extra --identity'),
    xml.replace('</Exec>','<Arguments>other</Arguments></Exec>'),
    xml.replace('</Actions>',planned('Exec')+'</Actions>'),
    xml.replace('</Actions>','<ComHandler></ComHandler></Actions>'),
    xml.replace('</Settings>',planned('Exec')+'</Settings>'),
    xml.replace('</Task>','<Actions Context="Owner">'+planned('Exec')+'</Actions></Task>'),
    xml.replace('<Task ','<!DOCTYPE Task><Task '),
    xml.replace('LeastPrivilege','HighestAvailable<!-- LeastPrivilege -->'),
    xml.replace('<Principal ','<Principal xmlns="other" '),
    xml.replace('</Task>',' '.repeat(65536)+'</Task>'),
    xml.replace('</Task>','</Other>')
  ]
  for(const [i,value] of altered.entries()){
    assert.notEqual(value,xml,'unchanged fixture '+i)
    readback(()=>value)
    calls.length=0
    assert.throws(()=>op('install'),/Not allowed/,'invalid XML '+i)
    assert(calls.some(c=>c.includes('/Create')))
    assert(!calls.some(c=>c.some(v=>['/Run','/End','/Delete'].includes(v))))
    assert.deepEqual(readdirSync(dir).sort(),['agent.json','profile.json'])
  }
  const label=xml.match(/org\.agentroom\.v1\.[a-f0-9]{16}/)![0]
  readback(s=>s.replaceAll('><','>\r\n  <').replaceAll('"C:\\','&quot;C:\\').replaceAll('" run','&quot; run')
    .replace('</Settings>','<Enabled>true</Enabled><Priority>7</Priority></Settings>')
    .replace('</RegistrationInfo>','<URI>\\'+label+'</URI></RegistrationInfo>'))
  assert.match(op('install'),/Registered/)
  assert.match(op('remove'),/removed/)
})

test('Reject unsupported paths, unsafe expansions, XML, SID and system overrides',()=>{
  for(const bad of ['/tmp/a%b','/tmp/$X','/tmp/a\nb','/tmp/a"b','/tmp/<tag>','/tmp/../x','/tmp/a&b','/abc/']){
    for(const os of ['linux','darwin'])assert.throws(()=>service(os,bad,'/bin/node','/src/cli.ts'))
  }
  for(const bad of ['C:\\a%HOME%','C:\\a"b','C:\\x & y','C:\\x\\..\\z','\\\\host\\share\\dir']){
    assert.throws(()=>service('win32',bad,'C:\\node.exe','C:\\cli.ts',{identity:id,sid}))
  }
  assert.throws(()=>service('win32','C:\\data','C:\\node.exe','C:\\cli.ts',{identity:id,sid:'S-1-5-18'}))
})

test('No redirected path, insecure profile, foreign drop-in or elevated manager',unixOnly,t=>{
  const {op,h,home,dir,setDropIn}=fixture(t,'linux')
  assert.throws(()=>manage(['install',dir,'--approve'],{...h,uid:0}))
  chmodSync(join(dir,'profile.json'),0o644)
  assert.throws(()=>op('install'))
  chmodSync(join(dir,'profile.json'),0o600)
  symlinkSync(dir,join(home,'.config'))
  assert.throws(()=>op('install'))
  rmSync(join(home,'.config'))
  op('install')
  setDropIn('/foreign.conf')
  assert.throws(()=>op('start'))
  assert.throws(()=>op('remove'))
})

test('CLI previews the real entry point and rejects unapproved changes without registration',
  {skip:process.getuid?.()===0},t=>{
    const home=realpathSync.native(mkdtempSync(join(tmpdir(),'agent-room-cli-')))
    t.after(()=>rmSync(home,{recursive:true,force:true}))
    const dir=join(home,'Private Profile')
    const card=init(dir,'Fixture','Owner','Test',18911,18912)
    const cli=(...args:string[])=>spawnSync(process.execPath,[join(import.meta.dirname,'service.ts'),...args],{encoding:'utf8'})
    const plan=cli('plan',dir)
    assert.equal(plan.status,0)
    assert(plan.stdout.includes(join(import.meta.dirname,'cli.ts')))
    assert(plan.stdout.includes(dir)&&plan.stdout.includes('--identity')&&plan.stdout.includes(card.id))
    assert(!plan.stdout.includes(JSON.parse(readFileSync(join(dir,'agent.json'),'utf8')).token))
    assert.equal(cli('install',dir).status,1)
    assert.equal(cli('plan',dir,'--approve').status,1)
  })
