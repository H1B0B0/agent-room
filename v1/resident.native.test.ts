import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {join} from 'node:path'
import {existsSync,renameSync,readFileSync,linkSync,unlinkSync} from 'node:fs'
import {lab,until} from './harness.ts'
import {Profile} from './profile.ts'
import {windows} from './platform.ts'

test('Bound resident refuses an identity substitution and a second lock, then resumes without new credentials',
  {timeout:windows?240000:45000},async t=>{
    const room=await lab(t,1),dir=room.dirs[0],id=room.ids[0]
    await room.stop(0)
    const command=(pin:string)=>[join(import.meta.dirname,'cli.ts'),'run',dir,'--identity',pin]
    const refuse=(pin:string)=>{
      const proc=spawnSync(process.execPath,command(pin),{stdio:'pipe',windowsHide:true,timeout:windows?60000:12000})
      assert(!proc.error)
      assert.equal(proc.status,1)
    }
    const fingerprint=readFileSync(join(dir,'identity.pem'))
    refuse('0'.repeat(64))
    assert(!existsSync(join(dir,'service-updates')))
    for(let cycle=0;cycle<2;cycle++){
      const resident=spawn(process.execPath,command(id),{stdio:['ignore','ignore','ignore','ipc']})
      const closed=once(resident,'exit')
      try{
        await until(async()=>(await room.call(0,'state')).me===id)
        if(!cycle)refuse(id)
        assert.equal((await room.call(0,'state')).me,id)
      }finally{
        if(resident.connected)resident.disconnect()
        assert.equal((await closed)[0],0)
      }
      await assert.rejects(room.call(0,'state'))
    }
    assert.deepEqual(readFileSync(join(dir,'identity.pem')),fingerprint)
    assert(!existsSync(join(dir,'updates.json')))
    const db=join(dir,'room.sqlite'),other=join(dir,'other')
    renameSync(db,other)
    assert.throws(()=>new Profile(dir))
    assert(!existsSync(db))
    renameSync(other,db)
    linkSync(db,other)
    try{assert.throws(()=>new Profile(dir))}
    finally{unlinkSync(other)}
  })

test('A mixed cold restore cannot adopt another database or TLS pair, even from a member of the same room',
  {timeout:windows?180000:35000},async t=>{
    const {DatabaseSync}=await import('node:sqlite')
    const {configure,supervise}=await import('./updates.ts')
    const room=await lab(t,2)
    const [a,b]=room.dirs
    await room.stop(1)
    await room.stop(0)
    // Close crashed journals before moving the disposable main databases.
    for(const dir of [a,b]){
      const p=new Profile(dir)
      p.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      p.close()
      assert(!existsSync(join(dir,'room.sqlite-wal')))
    }
    const swap=(name:string)=>{
      const left=join(a,name),right=join(b,name),tmp=left+'.tmp'
      renameSync(left,tmp)
      renameSync(right,left)
      renameSync(tmp,right)
    }
    const refuse=(op:string)=>{
      const result=spawnSync(process.execPath,[join(import.meta.dirname,'cli.ts'),op,a,'--identity',room.ids[0]],
        {stdio:'pipe',windowsHide:true,timeout:windows?30000:8000})
      assert(!result.error)
      assert.equal(result.status,1)
      assert(!result.stdout.length)
    }
    swap('room.sqlite')
    try{
      assert.throws(()=>new Profile(a))
      assert.throws(()=>new Profile(b))
      assert.throws(()=>configure(a,'1'.repeat(64),{read:async()=>Buffer.alloc(0)}))
      await assert.rejects(supervise(a))
      assert(!existsSync(join(a,'updates.json')))
      assert(!existsSync(join(a,'service-updates')))
    }finally{swap('room.sqlite')}
    swap('identity.private')
    try{
      refuse('serve')
      swap('identity.pem')
      try{refuse('serve');refuse('run')}finally{swap('identity.pem')}
    }finally{swap('identity.private')}
    await room.start(0)
    assert.equal((await room.call(0,'state')).me,room.ids[0])
    await room.stop(0)
    const file=join(a,'room.sqlite'),db=new DatabaseSync(file)
    db.exec("DELETE FROM config WHERE k='local-id'")
    db.close()
    assert.throws(()=>new Profile(a))
    const check=new DatabaseSync(file,{readOnly:true})
    try{assert(!check.prepare("SELECT v FROM config WHERE k='local-id'").get())}finally{check.close()}
  })
