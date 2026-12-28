// Run from this kit after verification. No installer and no remote service.
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {packageInfo} from './probe.mjs'
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,cpSync,existsSync,realpathSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
const root=import.meta.dirname
const source=join(root,'trial')
const cmd=process.argv[2]
const env={...process.env}
const req=createRequire(import.meta.url)
const run=(args,cwd=source)=>execFileSync(process.execPath,args,{cwd,env,stdio:'inherit'})
const read=p=>JSON.parse(readFileSync(p,'utf8'))
function typecheck(){
 const ts=req.resolve('typescript/package.json')
 const types=req.resolve('@types/node/package.json')
 assert.equal(read(ts).version,'5.9.3')
 assert.equal(read(types).version,'24.19.5')
 const flags=['--project','v1/tsconfig.json','--pretty','false','--typeRoots',dirname(dirname(types))]
 const compiler=join(dirname(ts),'bin/tsc')
 const config=JSON.parse(execFileSync(process.execPath,[compiler,...flags,'--showConfig'],{cwd:source,encoding:'utf8'}))
 assert.ok(config.compilerOptions.strict&&config.compilerOptions.noEmit&&!config.compilerOptions.skipLibCheck)
 for(const name of ['updates.ts','world.integration.test.ts','mobile.browser.test.ts','ui/main.ts','labels.test.ts']){
   assert(config.files.some(f=>f.endsWith('/'+name)||f===name))
 }
 run([compiler,...flags])
 console.log('Strict TypeScript 5.9.3 with Node declarations 24.19.5 passed for',config.files.length,'roots')
}
function browser(){
 const axe=packageInfo(req,'@axe-core/playwright','4.14.1')
 const pw=packageInfo(req,'playwright','1.66.1')
 console.log('Verified @axe-core/playwright',axe.version,'and playwright',pw.version)
 const {chromium}=req('playwright')
 const exe=env.ROOM_CHROMIUM||chromium.executablePath()
 assert.ok(existsSync(exe),'Choose a provisioned Chromium executable with ROOM_CHROMIUM')
 env.ROOM_CHROMIUM=realpathSync(exe)
 const dir=mkdtempSync(join(tmpdir(),'agent-room-rc5-check-'))
 console.log('Private synthetic evidence directory',dir)
 for(const part of ['results','tmp','unpack'])mkdirSync(join(dir,part),{mode:0o700})
 env.TMPDIR=join(dir,'tmp')
 env.ROOM_SCREENSHOTS=join(dir,'results')
 env.NODE_PATH=[pw.modules,axe.modules,env.NODE_PATH].filter(Boolean).join(':')
 cpSync(source,join(dir,'unpack/trial'),{recursive:true})
 // Preserve the independent RC3 measurements. Only change the executable path.
 for(const f of ['entry','check','mobile','walk']){
   const body=readFileSync(join(root,'qa',f+'.mjs'),'utf8')
   assert.equal(body.split("executablePath:'/usr/bin/chromium'").length,2)
   writeFileSync(join(dir,f+'.mjs'),body.replace("executablePath:'/usr/bin/chromium'","executablePath:process.env.ROOM_CHROMIUM"),{flag:'wx'})
 }
 run(['mobile.mjs'],dir)
 const results=name=>read(join(dir,'results',name+'.json'))
 const taps=results('mobile')
 assert.deepEqual(taps.map(t=>t.zoom),[false,true])
 for(const t of taps){
   assert.equal(t.pickedName,'Dot-B')
   assert.equal(t.receivingElement,'decor')
   assert(t.overflow<=0&&t.rosterScroll<=1&&!t.lines.length)
 }
 run(['--test','--test-concurrency=1','v1/mobile.browser.test.ts','v1/world.browser.test.ts','v1/ui.test.ts'])
 run(['check.mjs'],dir)
 const check=results('acceptance')
 assert(check.complete&&check.outbound===0&&check.consoleErrors.length===0)
 for(const row of check.occlusion)assert(!row.conflicts.length&&row.visibleMatches===row.overlap&&row.hitMatches===row.overlap)
 run(['walk.mjs'],dir)
 const walk=results('walk')
 assert(walk.complete)
 for(const frame of walk.layouts){
   assert(!frame.conflicts.length&&frame.codeBottomBeyondCard<=0)
   if(frame.width===390)assert(frame.rosterScrollHeight<=frame.rosterClientHeight+1)
 }
 run(['entry.mjs'],dir)
 const entry=results('entry')
 assert(entry.completed&&!entry.remoteRequests&&!entry.errors.length&&entry.views.every(v=>v.lock))
 console.log('Browser regressions passed. Inspect screenshots, keyboard and axe results before sign-off.')
}
if(cmd==='typecheck')typecheck()
else if(cmd==='browser')browser()
else if(cmd==='local'){
 run(['v1/demo.ts','--check'])
 run(['--test','--test-concurrency=1',...['labels','isometric','scene','ui','world','world.integration'].map(n=>'v1/'+n+'.test.ts')])
}else throw Error('Expected local, typecheck or browser')
