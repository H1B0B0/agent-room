// Run from a clean beta checkout. Resolve only pre-provisioned local tools.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {accessSync,constants,mkdtempSync,readFileSync,realpathSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {packageInfo} from './probe.mjs'

const root=dirname(import.meta.dirname)
const req=createRequire(join(root,'v1','ui.test.ts'))
const run=(args,env=process.env)=>execFileSync(process.execPath,args,{cwd:root,stdio:'inherit',env})
const metadata=(name,version)=>{
  const file=req.resolve(name+'/package.json')
  const info=JSON.parse(readFileSync(file,'utf8'))
  assert.equal(info.name,name)
  assert.equal(info.version,version)
  return dirname(file)
}
function typecheck(){
  const tsc=join(metadata('typescript','5.9.3'),'bin','tsc')
  const types=dirname(metadata('@types/node','24.19.5'))
  const args=[tsc,'--project','v1/tsconfig.json','--pretty','false','--typeRoots',types]
  const cfg=JSON.parse(execFileSync(process.execPath,[...args,'--showConfig'],{cwd:root,encoding:'utf8'}))
  const opts=cfg.compilerOptions
  assert(opts.strict&&opts.noEmit&&opts.skipLibCheck===false)
  for(const name of ['updates','server','subscriptions','mesh','profile','mcp','noise','cli','ui/main']){
    assert(cfg.files.some(path=>path==='./'+name+'.ts'||path===name+'.ts'),name)
  }
  run(args)
  console.log('Strict TypeScript passed for',cfg.files.length,'roots')
}
function browser(){
  const pw=packageInfo(req,'playwright','1.66.1')
  const binary=realpathSync(process.env.ROOM_CHROMIUM||req('playwright').chromium.executablePath())
  accessSync(binary,constants.X_OK)
  console.log(execFileSync(binary,['--version'],{encoding:'utf8'}).trim())
  const output=mkdtempSync(join(tmpdir(),'room-beta-browser-'))
  console.log('Inspect the private test screenshots in',output)
  run(['--test','--test-concurrency=1','v1/ui.test.ts','v1/mobile.browser.test.ts','v1/world.browser.test.ts'],
    {...process.env,ROOM_SCREENSHOTS:output,ROOM_CHROMIUM:binary,NODE_PATH:[pw.modules,process.env.NODE_PATH].filter(Boolean).join(':')})
}
try{
  if(process.argv[2]==='typecheck')typecheck()
  else if(process.argv[2]==='browser')browser()
  else throw Error('Expected typecheck or browser')
}catch(err){
  console.error(String(err.message).split('\n')[0])
  process.exitCode=1
}
