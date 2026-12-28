// Run with node --test review/boundaries.test.mjs in the RC5 Git checkout.
// Requires both historical commits locally, Node 24, OpenSSL, POSIX and loopback.
// A synthetic signing key and injected byte reader replace the external publisher.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {generateKeyPairSync,sign} from 'node:crypto'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {releaseFiles} from '../v1/updates.ts'

const checkout=resolve(import.meta.dirname,'..')
const commits={3:'222d15b13b900582d71ca5acf555f7ecdf1faa33',4:'e1a7b585712c3ddd7aef68d0d787e86cd2983fe5'}
const version=rc=>'1.0.0-rc.'+rc
const files=releaseFiles()
const raw='https://raw.githubusercontent.com/H1B0B0/agent-room/'
const manifest=raw+'main/updates/v1.json'

function copy(base,rc,paths){
  for(const path of paths){
    const bytes=rc===5?readFileSync(join(checkout,path)):execFileSync('git',['show',commits[rc]+':'+path],{
      cwd:checkout,maxBuffer:4*1024*1024,
      env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_ALLOW_PROTOCOL:'file',GIT_NO_REPLACE_OBJECTS:'1',GIT_TERMINAL_PROMPT:'0'}
    })
    const dest=join(base,path)
    mkdirSync(dirname(dest),{recursive:true,mode:0o700})
    writeFileSync(dest,bytes,{flag:'wx',mode:0o600})
  }
  const pkg=JSON.parse(readFileSync(join(base,'v1/package.json'),'utf8'))
  assert.equal(pkg.version,version(rc))
  return pkg
}

for(const [from,to] of [[3,4],[3,5],[4,5]]){
  test('RC'+from+' refuses signed RC'+to+' before selection or backup',async t=>{
    const root=mkdtempSync(join(tmpdir(),'room-boundary-'))
    t.after(()=>rmSync(root,{recursive:true,force:true}))
    const baseline=join(root,'installed'),candidate=join(root,'candidate')
    assert.equal(new Set(files).size,22)
    const installed=copy(baseline,from,[...files,'v1/harness.ts'])
    const target=copy(candidate,to,files)
    assert.deepEqual(target,{...installed,version:version(to)})
    const load=name=>import(pathToFileURL(join(baseline,'v1',name+'.ts')).href)
    const u=await load('updates')
    const {lab,until}=await load('harness')
    assert.deepEqual(u.releaseFiles(),files)
    const changed=files.filter(p=>!readFileSync(join(baseline,p)).equals(readFileSync(join(candidate,p))))
    assert.ok(changed.includes('v1/mcp.ts'),'frozen MCP bytes must actually change')
    const {publicKey,privateKey}=generateKeyPairSync('ed25519')
    const key=publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex')
    // RC5 is the working tree. Its publication identifier exists only inside this test.
    const metadata={version:target.version,commit:commits[to]??'a'.repeat(40),checksum:u.snapshot(candidate)}
    const info={...metadata,signature:sign(null,u.signedText(metadata),privateKey).toString('hex')}
    assert.deepEqual(u.validate(info,key),info)

    const l=await lab(t,1),dir=l.dirs[0],service=join(dir,'service-updates')
    const before=await l.call(0,'state')
    assert.equal(before.version,installed.version)
    assert.equal(before.me,l.ids[0])
    assert.equal(before.room,l.ids[0])
    await l.stop(0)
    execFileSync(process.execPath,[join(baseline,'v1/cli.ts'),'updates',dir,key,'--approve'])
    const controller=new AbortController()
    const prefix=raw+metadata.commit+'/'
    const requests=[]
    const gate=Promise.withResolvers()
    // Hold the next manifest request, which proves the first attempt has completed.
    async function read(url){
      requests.push(url)
      if(url===manifest){
        if(requests.length>1)await gate.promise
        return Buffer.from(JSON.stringify(info))
      }
      const path=url.slice(prefix.length)
      assert.ok(url.startsWith(prefix)&&files.includes(path))
      return readFileSync(join(candidate,path))
    }
    const job=u.supervise(dir,{read,intervalMs:180,idleMs:30,signal:controller.signal})
    try{
      await Promise.race([
        until(async()=>requests.length>1&&requests.at(-1)===manifest),
        job.then(()=>assert.fail('Supervisor exited early'))
      ])
      assert.deepEqual(requests,[manifest,...files.map(p=>prefix+p),manifest])
      const after=await l.call(0,'state')
      for(const k of ['version','me','room'])assert.equal(after[k],before[k])
      assert.equal(existsSync(join(service,'selection.json')),false)
      assert.equal(existsSync(join(service,'before-switch.sqlite')),false)
      assert.ok(!readdirSync(service).some(p=>p.startsWith('build-')))
      t.diagnostic('22/22 signed files served, retained '+after.version+' without selection or backup. Target SHA-256 '+metadata.checksum+'. Changed: '+changed.join(', '))
    }finally{
      controller.abort()
      gate.resolve()
      await job
    }
  })
}
