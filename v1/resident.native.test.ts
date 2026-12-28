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
