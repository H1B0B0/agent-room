import {test} from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync,sign} from 'node:crypto'
import {join,resolve} from 'node:path'
import {writeFileSync,mkdirSync,readFileSync,existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {temporary} from './duo-fixture.js'
import {choose,signedText,snapshot,extract} from '../update.ts'

test('signed automatic patches · isolated Git, offline restart, rollback protection and tamper rejection',{skip:process.platform==='win32'},async t=>{
  const dir=temporary(t),repo=join(dir,'repo'),base=join(dir,'control')
  mkdirSync(repo)
  const git=(...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','-c','core.hooksPath=/dev/null',...args],{cwd:repo,env:{PATH:process.env.PATH,HOME:dir,GIT_CONFIG_NOSYSTEM:'1'}}).toString().trim()
  git('init','--quiet','--template=')
  for(const path of ['room.ts','server.ts','web/preview.ts','web/duo.ts','duo/wire.ts','studio/src/loft.png','studio/src/wall.png','web/room-art.ts','web/loft.ts']){
    mkdirSync(resolve(repo,path,'..'),{recursive:true})
    writeFileSync(join(repo,path),'// synthetic')
  }
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  const key=publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('hex')
  function make(version,change=false){
    for(const f of ['package.json','duo/package.json']){
      const manifest=JSON.parse(readFileSync(f))
      manifest.version=version
      if(change)manifest.dependencies={extra:'1.0.0'}
      writeFileSync(join(repo,f),JSON.stringify(manifest))
    }
    git('add','.');git('commit','--quiet','-m','synthetic')
    const r={version,commit:git('rev-parse','HEAD'),checksum:'0'.repeat(64)}
    if(!change){
      const path=join(dir,version)
      mkdirSync(path)
      extract(r.commit,path,repo)
      r.checksum=snapshot(path)
    }
    return {...r,signature:sign(null,signedText(r),privateKey).toString('hex')}
  }
  const attempt=release=>choose(key,{base,read:async()=>release,stage:(id,path)=>extract(id,path,repo)})
  const sample=make('0.8.4')
  await assert.rejects(choose('bad',{base}))
  assert.equal((await attempt({...sample,signature:'0'.repeat(128)})).version,'0.8.3')
  assert.equal((await attempt({...sample,commit:'a'.repeat(40)})).version,'0.8.3')
  assert.equal((await attempt(make('0.9.0'))).version,'0.8.3')
  const ok=await attempt(sample)
  assert.equal(ok.status,'updated')
  assert.equal((await attempt(sample)).status,'unchanged')
  assert.equal((await choose(key,{base,read:async()=>{throw Error()}})).current,ok.current)
  assert.equal((await attempt(make('0.8.5',true))).current,ok.current)
  const upgrade=await attempt(make('0.8.6'))
  assert.equal(upgrade.version,'0.8.6')
  assert.ok(existsSync(join(ok.current,'room.ts')))
  assert.equal((await attempt(sample)).version,'0.8.6')
  writeFileSync(join(upgrade.current,'room.ts'),'changed')
  await assert.rejects(attempt(sample))
})
