// No host registration, terminal injection, external peers, passwords or production publisher.
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {stripTypeScriptTypes} from 'node:module'
import {releaseFiles,snapshot} from '../v1/updates.ts'
import {tlsTool} from '../v1/platform.ts'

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
  case 'core':tests('mesh','rotation','client','actions.integration','world.integration');break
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
  default:throw Error('Select smoke, team, core, transition, signed or build.')
}
