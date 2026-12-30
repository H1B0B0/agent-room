// No host registration, terminal injection, external peers, passwords or production publisher.
import {execFileSync,spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {stripTypeScriptTypes} from 'node:module'
import {releaseFiles,snapshot} from '../v1/updates.ts'
import {tlsTool} from '../v1/platform.ts'

assert.equal(process.version,'v24.24.0','Use the same Node runtime for every native suite')
if(process.platform==='win32'&&process.argv[2]!=='build'){
  const groups=execFileSync(join(process.env.SystemRoot,'System32','whoami.exe'),['/groups','/fo','csv','/nh'],{encoding:'utf8'})
  assert(groups.length>0&&!groups.includes('"S-1-5-32-544"'),'Use a standard test account')
}
const suite=process.argv[2]
const root=dirname(import.meta.dirname)
process.chdir(root)
const temp=realpathSync.native(process.env.RUNNER_TEMP||tmpdir())
const env={...process.env,TMP:temp,TEMP:temp,TMPDIR:temp}
const run=(...args)=>execFileSync(process.execPath,args,{env,stdio:'inherit'})
const tests=(...names)=>run('--test','--test-concurrency=1',...names.map(n=>'v1/'+n+'.test.ts'))
console.log('Agent Room',suite,process.platform,process.arch,process.version)
switch(suite){
  case 'smoke':
    execFileSync(tlsTool(),['version'],{stdio:'inherit'})
    tests('windows.native','service.native','safety','resident.native')
    run('v1/demo.ts','--check')
    break
  case 'ice':
    assert(env.AGENT_ROOM_PYTHON&&env.AGENT_ROOM_NICE_PATH,'Select local ICE runtimes first')
    execFileSync(env.AGENT_ROOM_PYTHON,['-I','-B','review/ice-worker-test.py','-v'],{env,stdio:'inherit'})
    tests('ice-path','ice','meet','meet-security','guide-guard','guide')
    break
  case 'core':
    tests('endpoint','relay','wan','pending','pair','latency','mesh','rotation','client','actions.integration','world.integration','subscriptions','dot-read')
    // Only on a disposable hosted VM. Never request elevated privileges or
    // alter the host's network policy when unprivileged namespaces are denied.
    if(process.platform==='linux'&&env.GITHUB_ACTIONS==='true'&&env.RUNNER_ENVIRONMENT==='github-hosted'){
      const lab='review/routed-lab.sh'
      const probe=spawnSync('bash',[lab,'--check'],{stdio:'inherit'})
      if(probe.status===0)execFileSync('bash',[lab],{stdio:'inherit'})
      else console.log('ROUTED LAB BLOCKED: namespace prerequisites unavailable. No network result.')
    }
    break
  case 'signed':tests('updates');break
  case 'team':tests('team.native');break
  case 'transition':tests('transition.native');break
  case 'build':{
    run('review/beta.mjs','typecheck')
    const out=mkdtempSync(join(temp,'agent-room-build-'))
    try{
      // The runtime loads TypeScript directly. Validate the actual files and emitted modules.
      let i=0
      for(const file of releaseFiles()){
        const blob=execFileSync('git',['show','HEAD:'+file],{maxBuffer:4*1024*1024})
        assert(readFileSync(file).equals(blob),'Build must use exact tracked bytes for '+file)
        if(!file.endsWith('.ts'))continue
        const output=join(out,(i++)+'.mjs')
        writeFileSync(output,stripTypeScriptTypes(readFileSync(file,'utf8')),{flag:'wx',mode:0o600})
        run('--check',output)
      }
      assert(i>=20)
      console.log(i,'runtime modules checked',snapshot(root))
    }finally{rmSync(out,{recursive:true,force:true,maxRetries:5})}
    break
  }
  default:throw Error('Select ice, smoke, team, core, transition, signed or build.')
}
