import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {delimiter,dirname,join} from 'node:path'
import {packageInfo} from './probe.mjs'

const axe='@axe-core/playwright',pw='playwright'
const pins={[axe]:'4.14.1',[pw]:'1.66.1'}

// Keep each installation separate. The extracted QA runner has neither
// installation in its parent directories and must receive both module roots.
function fixture(t,name,metadata={},target='dist/index.js'){
  const base=realpathSync(mkdtempSync(join(tmpdir(),'agent-room-probe-')))
  t.after(()=>rmSync(base,{recursive:true,force:true}))
  const kit=join(base,'review kit'),modules=join(kit,'node_modules')
  const root=join(modules,name),entry=join(root,target)
  mkdirSync(dirname(entry),{recursive:true})
  const manifest={name,version:pins[name],...metadata,type:'commonjs',exports:{'.':{require:'./'+target}}}
  writeFileSync(join(root,'package.json'),JSON.stringify(manifest))
  writeFileSync(entry,'module.exports = '+JSON.stringify('fixture '+name))
  return {base,modules,entry,req:createRequire(join(kit,'test.mjs'))}
}

test('The old metadata subpath is private. The public package entry identifies the exact installation',t=>{
  for(const [name,target] of [[axe,'dist/index.js'],[axe,'dist/cjs/index.cjs'],[pw,'index.js']]){
    const {req,modules,entry}=fixture(t,name,{},target)
    assert.equal(req.resolve(name),entry)
    assert.throws(()=>req.resolve(name+'/package.json'),{code:'ERR_PACKAGE_PATH_NOT_EXPORTED'})
    const info=packageInfo(req,name,pins[name])
    assert.deepEqual(info,{modules,version:pins[name],entry})
    assert.equal(req.cache[entry],undefined,'metadata lookup must not run package code')
  }
})

test('An extracted child resolves both public entries using only the returned NODE_PATH roots',t=>{
  const scoped=fixture(t,axe),plain=fixture(t,pw,{},'index.js')
  const roots=[packageInfo(scoped.req,axe,pins[axe]),packageInfo(plain.req,pw,pins[pw])]
  const cwd=join(scoped.base,'unpacked','trial','v1')
  mkdirSync(cwd,{recursive:true})
  const entries={[pw]:plain.entry,[axe]:scoped.entry}
  const child=String.raw`
    const req=require('node:module').createRequire(require('node:path').resolve('mobile.mjs'))
    const assert=require('node:assert/strict')
    for(const [name,entry] of Object.entries(JSON.parse(process.argv[1]))){
      assert.equal(req.resolve(name),entry)
      assert.equal(req(name),'fixture '+name)
    }
  `
  execFileSync(process.execPath,['--input-type=commonjs','-e',child,JSON.stringify(entries)],{
    cwd,env:{NODE_PATH:roots.map(r=>r.modules).join(delimiter)},stdio:'pipe'
  })
})

test('A resolvable public entry cannot bypass the version pin or package identity check',t=>{
  for(const name of [axe,pw]){
    for(const metadata of [{version:'1.0.0'},{version:undefined},{name:name===axe?pw:axe}]){
      const {req,entry}=fixture(t,name,metadata)
      assert.equal(req.resolve(name),entry)
      assert.throws(()=>packageInfo(req,name,pins[name]),err=>err.code!=='ERR_PACKAGE_PATH_NOT_EXPORTED')
    }
  }
})
