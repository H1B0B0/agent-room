import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {pair} from '../test/pair.js'
import {LocalStreams,until,run} from '../test/duo-fixture.js'
import {sample} from '../test/fixture-plugin.ts'
import {lab} from './harness.ts'
import {init} from './profile.ts'

test('Duo 0.8.3 → separate V1 trial → Duo restart keeps identity, history and exact plugin rights', {skip:process.platform==='win32'},async t=>{
  const {a,left,A,B}=await pair(t)
  const text='Duo only · synthetic history'
  assert.equal((await A('send_message',{text})).delivered,true)
  const {digest}=await A('plugin_draft',{manifest:sample})
  await A('plugin_offer',{digest,nonce:'trial-offer'})
  await a.go('plugin-approve',digest,'receive')
  const fingerprint=readFileSync(join(left.home,'device.json'))
  await left.close()
  await until(async()=>!(await B('room_state')).members[1].online)
  assert.throws(()=>init(left.home,'A','Owner','test',29050,29051))
  const trial=await lab(t,2)
  assert.deepEqual((await trial.call(0,'history')).messages,[])
  assert.deepEqual(await trial.call(0,'plugins'),[])
  await trial.call(0,'send',{kind:'message',scope:'room',text:'V1 only'})
  await Promise.all([trial.stop(0),trial.stop(1)])
  const back=await run(['serve'],{base:a.base,DHT:LocalStreams,log:()=>{}})
  try{
    assert.deepEqual(readFileSync(join(left.home,'device.json')),fingerprint)
    await until(async()=> (await B('room_state')).members[1].online)
    const log=await A('history')
    assert(JSON.stringify(log.events).includes(text))
    assert(!JSON.stringify(log.events).includes('V1 only'))
    const g=(await A('plugin_list')).entries.find((e:any)=>e.digest===digest)
    assert.equal(g.mode,'receive')
    assert.equal((await A('send_message',{text:'Back on Duo'})).delivered,true)
  }finally{await back.close()}
})
