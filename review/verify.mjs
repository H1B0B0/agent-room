// Run from a freshly extracted, private review kit. No network or hooks.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,existsSync,rmSync,mkdtempSync,readdirSync,lstatSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
const root=import.meta.dirname
const load=p=>readFileSync(join(root,p))
const meta=JSON.parse(load('review.json').toString())
const expected=process.argv[2]
assert.match(expected??'',/^[0-9a-f]{40}$/, 'Pass the full RC5 commit from the review message')
assert.equal(expected,meta.commit)
const hash=(bytes)=>createHash('sha256').update(bytes).digest('hex')
const files=new Set()
for(const line of load('SHA256SUMS').toString().trimEnd().split('\n')){
  const [,digest,path]=line.match(/^([0-9a-f]{64})  (.+)$/)??[]
  assert.ok(path&&path.split('/').every(p=>p&&p!=='.'&&p!=='..')&&!files.has(path))
  assert.ok(lstatSync(join(root,path)).isFile())
  assert.equal(hash(load(path)),digest,path)
  files.add(path)
}
const base=mkdtempSync(join(tmpdir(),'rc5-verification-'))
const git=(...args)=>execFileSync('git',['-c','core.hooksPath=/dev/null',...args],{cwd:base,
  env:{PATH:process.env.PATH,HOME:base,GIT_CONFIG_NOSYSTEM:'1',GIT_ALLOW_PROTOCOL:'file'},encoding:'utf8'}).trimEnd()
try{
 const bundle=join(root,'agent-room.bundle')
 git('init','--bare','--quiet')
 git('bundle','verify',bundle)
 git('fetch','--quiet','--no-tags',bundle,'refs/heads/feat/v1-rc5-probe:refs/heads/review')
 git('symbolic-ref','HEAD','refs/heads/review')
 git('fsck','--full','--strict')
 assert.equal(git('rev-parse','HEAD'),expected)
 assert.equal(git('rev-parse','HEAD^{tree}'),meta.tree)
 assert.equal(git('rev-parse','HEAD^'),'e1a7b585712c3ddd7aef68d0d787e86cd2983fe5')
 assert.equal(git('rev-parse','HEAD^'+'^{tree}'),'760a82619a0a85dc6c083977fd91427427ccb0c0')
 const tree=git('ls-tree','-rz','HEAD').split('\0').filter(Boolean)
 const paths=new Set()
 for(const row of tree){
   const [attributes,p]=row.split('\t'),[mode,kind,oid]=attributes.split(' ')
   assert.equal(mode,'100644')
   assert.equal(kind,'blob')
   assert.ok(files.has('trial/'+p))
   const bytes=load('trial/'+p)
   assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),oid,p)
   paths.add(p)
 }
 for(const path of readdirSync(join(root,'trial'),{recursive:true})){
   const stat=lstatSync(join(root,'trial',path))
   assert.ok(stat.isDirectory()||(stat.isFile()&&paths.has(path)),path)
 }
 assert.equal(tree.length,meta.trackedFiles)
 assert.ok(!existsSync(resolve(root,'trial/.git')))
 for(const p of ['test.mjs','probe.mjs','verify.mjs']){
   assert.ok(files.has(p)&&load(p).equals(load('trial/review/'+p)),p)
 }
 for(const line of load('trial/review/qa.sha256').toString().trimEnd().split('\n')){
   const [digest,p]=line.split('  ')
   assert.ok(files.has(p)&&hash(load(p))===digest,p)
 }
 console.log('Verified',expected,meta.tree,tree.length,'source files and',files.size,'kit hashes')
}finally{
 rmSync(base,{recursive:true,force:true})
}
