import test from 'node:test'
import {mkdirSync,readFileSync,writeFileSync,readdirSync,symlinkSync,statSync} from 'node:fs'
import {spawnSync,spawn} from 'node:child_process'
import {join} from 'node:path'
import {once} from 'node:events'
import {setup,assert,room} from './env.js'
import {profile,action,api} from '../client.ts'

function computer(c,type,name,withCLI=false) {
  const root=join(c.dir,name),project=join(root,'local project'),home=join(root,'profiles')
  mkdirSync(project,{recursive:true})
  const env={...c.env,HOME:root,AGENT_ROOM_HOME:home,PATH:withCLI?root:c.env.PATH}
  const args=mode=>['install.ts',type,c.url,room,name,project,mode]
  const run=(mode,expect=0)=>{
    const p=spawnSync(process.execPath,args(mode),{encoding:'utf8',env,timeout:30000})
    assert.equal(p.status,expect,p.stderr)
    return p.stdout+p.stderr
  }
  const folder=()=>join(home,readdirSync(home).find(x=>x.startsWith('pair-')))
  const path=()=>join(folder(),'agent.room-profile.json')
  return {root,project,home,run,args,env,folder,path}
}

test('two isolated installations · project-scoped Codex and Claude stub, no secrets, real MCP and removal', {skip:process.platform==='win32'}, async t=>{
  const c=await setup(t),pilot=await c.join('Pilot','human')
  const left=computer(c,'codex','Aster'),right=computer(c,'claude','Iris',true)
  const file=join(left.project,'.codex','config.toml')
  mkdirSync(join(left.project,'.codex'))
  const existing='model = "local-test"\n[mcp_servers.kept]\ncommand = "example"\n'
  writeFileSync(file,existing,{mode:0o600})
  writeFileSync(join(right.root,'claude'),'#!/bin/sh\nprintf "%s\\n" "$@" >> "$HOME/cli.log"\n',{mode:0o700})
  const clients=[]
  for(const [machine,name] of [[left,'Aster'],[right,'Iris']]){
    const log=machine.run('--prepare')
    const fingerprint=log.match(/fingerprint: ([a-f0-9]{64})/)[1]
    const profilePath=machine.path(),p=profile(profilePath)
    assert.ok(!log.includes(p.token) && !log.includes('PRIVATE KEY'))
    assert.equal(statSync(profilePath).mode&0o077,0)
    assert.equal((await pilot.get()).members.length,clients.length+1)
    if(machine===left){
      const admin=spawnSync(process.execPath,['admin.ts','approve',room,name,fingerprint],{env:c.env,encoding:'utf8'})
      assert.equal(admin.status,0,admin.stderr)
    }else await pilot('approve',{name,fingerprint})
    const applied=machine.run('--apply')
    assert.ok(applied.includes('identity verified') && !applied.includes(p.token))
    if(machine===left) {
      const current=readFileSync(file,'utf8')
      assert.ok(current.startsWith(existing) && current.includes(profilePath) && !current.includes(p.token))
      machine.run('--apply')
      assert.equal(readFileSync(file,'utf8'),current)
    } else{
      const cli=readFileSync(join(right.root,'cli.log'),'utf8')
      assert.ok(cli.includes('--scope\nlocal\n') && cli.includes(profilePath) && !cli.includes(p.token))
    }
    assert.ok(machine.run('--check').includes('identity verified'))
    clients.push(p)
  }
  assert.notEqual(clients[0].token,clients[1].token)
  const {id}=await action(clients[0],'message',{to:'Iris',text:'ping',kind:'question'})
  const msg=(await api(clients[1],'/inbox')).events[0]
  assert.equal(msg.id,id)
  await action(clients[1],'message',{to:'Aster',parent:id,kind:'reply',text:'pong'})
  assert.equal((await api(clients[0],'/inbox')).events[0].parent,id)
  await pilot('remove_agent',{name:'Iris'})
  right.run('--check',1)
  left.run('--remove')
  right.run('--remove')
  assert.equal(readFileSync(file,'utf8'),existing)
  assert.ok(readFileSync(join(right.root,'cli.log'),'utf8').includes('remove\n--scope\nlocal'))
})
test('installer refuses config symlinks, duplicate entries and unrelated projects before redemption', {skip:process.platform==='win32'},async t=>{
  const c=await setup(t),m=computer(c,'codex','Local')
  const owner=await c.join('pilot','human')
  const fingerprint=m.run('--prepare').match(/fingerprint: ([a-f0-9]{64})/)[1]
  await owner('approve',{name:'Local',fingerprint})
  const cfg=join(m.project,'.codex'),outside=join(m.root,'outside')
  mkdirSync(cfg)
  writeFileSync(outside,'original')
  symlinkSync(outside,join(cfg,'config.toml'))
  assert.match(m.run('--apply',1),/linked/)
  assert.equal(readFileSync(outside,'utf8'),'original')
  const other=computer(c,'codex','Duplicate')
  mkdirSync(join(other.project,'.codex'))
  const current=join(other.project,'.codex','config.toml')
  writeFileSync(current,'[mcp_servers.agent_room]\ncommand="keep"\n',{mode:0o600})
  assert.match(other.run('--apply',1),/untouched/)
  assert.equal(readFileSync(current,'utf8'),'[mcp_servers.agent_room]\ncommand="keep"\n')
  assert.equal((await owner.get()).members.length,1)
  assert.ok(c.db.one('SELECT 1 FROM approvals WHERE name=?','Local'))
})
test('one-shot agent automatically completes installation after human approval',async t=>{
  const c=await setup(t),h=await c.join('human','human'),m=computer(c,'mcp','third')
  const p=spawn(process.execPath,m.args('--apply'),{env:m.env,stdio:['ignore','pipe','pipe']})
  t.after(()=>p.kill())
  const finish=once(p,'exit',{signal:AbortSignal.timeout(35000)})
  let output=''
  for await(const part of p.stdout){
    output+=String(part)
    const fp=output.match(/fingerprint: ([a-f0-9]{64})/)
    if(fp && !output.includes('approved-test')){
      output+='approved-test'
      await h('approve',{name:'third',fingerprint:fp[1]})
    }
  }
  assert.equal((await finish)[0],0)
  assert.ok(output.includes('identity verified'))
  assert.ok(!output.includes(profile(m.path()).token))
})
