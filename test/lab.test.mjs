import test from 'node:test'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {spawn} from 'node:child_process'
import {join} from 'node:path'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {profile,api} from '../client.mjs'
import assert from 'node:assert/strict'
test('one-command local lab entry point and restart, three unique profiles and two snippets',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'room-lab-'))
  const reserve=createServer()
  reserve.listen(0,'127.0.0.1')
  await once(reserve,'listening')
  const port=String(reserve.address().port)
  reserve.close()
  await once(reserve,'close')
  const path=join(dir,'local-lab-'+port)
  try {
    let identity
    for(let i=0;i<2;i++){
      const child=spawn(process.execPath,['lab.mjs'],{env:{PATH:process.env.PATH,HOME:dir,ROOM_DIR:dir,PORT:port},
        stdio:['ignore','pipe','inherit']})
      try {
        const [output]=await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>['failed'])])
        assert.ok(String(output).includes('Local lab ready'))
        const people=['Pilot','Aster','Iris'].map(x=>profile(join(path,x+'.json')))
        assert.ok(people.every(p=>!String(output).includes(p.token)))
        assert.equal(new Set(people.map(p=>p.token)).size,3)
        const state=await api(people[0],'/state')
        assert.equal(state.members.length,3)
        for(const [type,agent] of [['codex','Aster'],['claude','Iris']])
          assert.ok(readFileSync(join(path,type+'.txt'),'utf8').includes(agent+'.json'))
        if(i)assert.ok(identity===people[0].token)
        identity=people[0].token
      } finally {
        if(child.exitCode===null){child.kill();await once(child,'exit')}
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true})}
})
