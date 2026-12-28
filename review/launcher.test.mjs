import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {copyFileSync,mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'

// Exercise the shipped launcher's real control flow. This fixture stops on a
// missing executable. It cannot run a browser or claim a browser pass.
test('node test.mjs browser checks private-export packages before starting Chromium',t=>{
 const base=mkdtempSync(join(tmpdir(),'room-launcher-'))
 t.after(()=>rmSync(base,{recursive:true,force:true}))
 const modules=join(base,'tools','node_modules')
 for(const p of ['test.mjs','probe.mjs'])copyFileSync(join(import.meta.dirname,p),join(base,p))
 function fixture(name,version){
   const folder=join(modules,name)
   mkdirSync(join(folder,'lib'),{recursive:true})
   writeFileSync(join(folder,'package.json'),JSON.stringify({name,version,exports:{'.':'./lib/index.cjs'}}))
   writeFileSync(join(folder,'lib/index.cjs'),'module.exports = {}')
 }
 function run(){
   const result=spawnSync(process.execPath,['test.mjs','browser'],{cwd:base,encoding:'utf8',
     env:{NODE_PATH:modules,ROOM_CHROMIUM:join(base,'absent')},timeout:10000})
   assert.equal(result.status,1)
   assert.doesNotMatch(result.stderr,/ERR_PACKAGE_PATH_NOT_EXPORTED/)
   return result
 }
 fixture('@axe-core/playwright','4.14.1')
 fixture('playwright','1.66.1')
 const ready=run()
 assert.match(ready.stdout,/Verified @axe-core\/playwright 4\.14\.1 and playwright 1\.66\.1/)
 assert.match(ready.stderr,/Choose a provisioned Chromium executable/)
 fixture('@axe-core/playwright','4.14.0')
 assert.match(run().stderr,/Expected @axe-core\/playwright 4\.14\.1, found 4\.14\.0/)
 fixture('@axe-core/playwright','4.14.1')
 fixture('playwright','1.62.1')
 assert.match(run().stderr,/Expected playwright 1\.66\.1, found 1\.62\.1/)
})
