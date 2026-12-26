import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {visual,gallery} from './gallery.js'
import {definePlugin} from '../plugin-sdk.ts'
import {sample,fixture} from './fixture-plugin.ts'
import {pair} from './pair.js'
import {until} from './duo-fixture.js'
import {api} from '../client.ts'

const options={skip:process.platform==='win32'}
const body=visual.presentation,first=body.views[0]
function inspect({l,left}){
  const secret=JSON.parse(readFileSync(left.reader,'utf8')).token
  return async(plugins='',extra={},status=200)=>{
    const res=await fetch(l.url+'/preview',{method:'POST',headers:{Connection:'close',Origin:l.url,'Content-Type':'application/json',
      Authorization:'Viewer '+secret,...extra},body:JSON.stringify({plugins})})
    assert.equal(res.status,status)
    const value=await res.json()
    assert.ok(!JSON.stringify(value).includes(secret))
    return value
  }
}

test('presentation contract · strict types, numeric scales, canonical digest and read-only views',()=>{
  assert.equal(fixture.digest,'04020f18d40f87279233fda93761795b5010b58b2a768327129972392ac568fe')
  const base=definePlugin(visual)
  assert.equal(base.digest,definePlugin(base.manifest).digest)
  assert.notEqual(base.digest,definePlugin({...visual,presentation:{...body,name:'Changed'}}).digest)
  for(const bad of [{version:2},{name:' '},{name:'<script>'},{name:'x\u202e y'},{description:'x'.repeat(181)},
    {href:'https://example.invalid'},{views:[]},{views:[...body.views,first]}]){
    assert.throws(()=>definePlugin({...visual,presentation:{...body,...bad}}))
  }
  for(const bad of [{fields:['detail']},{max:0},{max:Infinity},{type:'toString'},{source:'file'},{css:'x'},
    {kind:'script'},{kind:'list',fields:['level','level']},{title:'<img>'},{fields:['unknown']}]){
    assert.throws(()=>definePlugin({...visual,presentation:{...body,views:[{...first,...bad}]}}))
  }
  assert.throws(()=>definePlugin({...sample,presentation:body}))
  assert.throws(()=>definePlugin({...visual,presentation:undefined}))
})

test('owner projection · stored values, direction, withdrawal, no implied read or permission inheritance',options,async t=>{
  const g=await gallery(t)
  const {l,r,a,A,B,digest,list,legacy}=g
  const view=inspect(g)
  for(const headers of [{Authorization:''},{Authorization:'Viewer '+l.token},{Authorization:'Bearer '+l.token}]){
    assert.ok(!JSON.stringify(await view('',headers,401)).includes('atelier'))
  }
  await view('',{Origin:r.url},403)
  await view('',{'Sec-Fetch-Site':'cross-site'},403)
  await view('../wrong',{},400)
  await view({op:'plugin-approve'}, {},400)
  const panel=await view(digest)
  assert.equal(panel.entries.length,3)
  assert.equal(panel.entries.find(e=>e.digest===digest).peerMode,'both')
  assert.equal(panel.detail.activity.length,3)
  assert.ok(!JSON.stringify(panel).includes('hidden-by-schema'))
  assert.deepEqual(panel.detail.blocks.map(b=>b.records[0]?.values),[[76],[32],['Atlas',76,24],undefined])
  assert.equal((await view(list)).detail.blocks[0].records[0].values[0],'Essai de présentation')
  assert.equal((await view(legacy)).detail.blocks[0].records[0].values[0],42)
  assert.equal((await api(l,'/inbox')).events.length,0)
  assert.equal((await api(l,'/notice',{})).relevant,false)
  const change=await A('plugin_draft',{manifest:{...visual,presentation:{...body,name:'Autre nom'}}})
  assert.notEqual(change.digest,digest)
  const changed=await view(change.digest)
  assert.equal(changed.entries.find(e=>e.digest===change.digest).mode,'pending')
  assert.deepEqual(changed.detail.activity,[])
  await assert.rejects(a.go('plugin-approve',change.digest,'both'))
  await a.go('plugin-approve',digest,'send')
  const reduced=(await view(digest)).detail
  assert.ok(reduced.activity.every(e=>e.direction==='out'))
  assert.equal(reduced.blocks[0].allowed,false)
  assert.ok(!JSON.stringify(reduced).includes('Atlas'))
  await a.go('plugin-disable',digest)
  const removed=(await view(digest)).detail
  assert.ok(removed.blocks.every(b=>!b.allowed&&!b.records.length))
  assert.deepEqual(removed.activity,[])
  assert.equal((await B('history')).events.filter(e=>['receipt','message'].includes(e.kind)).length,0)
})

test('0.7.0 existing room · three unchanged digests, grants and histories after service upgrade, v2 stays local',
  {skip:options.skip||!process.env.AGENT_ROOM_V070},async t=>{
    const old=(await import(pathToFileURL(join(resolve(process.env.AGENT_ROOM_V070),'room.ts')).href)).run
    const {a,b,A,B,left}=await pair(t,old,old)
    const digests=[]
    for(const id of ['first','second','third']){
      const {digest}=await A('plugin_draft',{manifest:{...sample,id}})
      digests.push(digest)
      await A('plugin_offer',{digest,nonce:'offer-'+id})
      await a.go('plugin-approve',digest,'receive')
      await b.go('plugin-approve',digest,'send',left.host)
    }
    await until(async()=>(await B('plugin_list')).entries.every(e=>e.send)&&(await A('plugin_list')).entries.every(e=>e.receive))
    for(const [code,digest] of digests.entries()){
      assert.equal((await B('plugin_send',{type:'alpha',payload:{code},digest,nonce:'original-'+code})).state,'stored')
    }
    await left.close()
    await until(async()=>!(await B('room_state')).members[1].online)
    const {run}=await import('../room.ts')
    const {LocalStreams,config,client}=await import('./duo-fixture.js')
    const next=await run(['serve'],{base:a.base,DHT:LocalStreams,log:()=>{}})
    t.after(()=>next.close())
    const view=inspect({left:next,l:config(next)})
    await until(async()=>(await view()).entries.every(e=>e.receive)&&(await B('plugin_list')).entries.every(e=>e.send))
    for(const [code,digest] of digests.entries()){
      const {entries,detail}=await view(digest)
      assert.equal(entries.length,3)
      assert.ok(entries.every(e=>e.legacy&&e.mode==='receive'&&e.peerMode==='send'))
      assert.equal(detail.digest,digest)
      assert.deepEqual(detail.blocks[0].records[0].values,[code])
    }
    // The installed 0.7.0 MCP snapshot still works with the upgraded resident.
    const C=await client(t,next)
    const {digest}=await C('plugin_draft',{manifest:visual})
    await C('plugin_offer',{digest,nonce:'no-visual-peer'},true)
    assert.equal((await B('plugin_list')).entries.length,3)
    await B('plugin_send',{type:'alpha',payload:{code:42},digest:digests[0],nonce:'after-upgrade'})
    assert.deepEqual((await view(digests[0])).detail.blocks[0].records[0].values,[42])
    assert.ok((await C('send_message',{text:'base still working'})).delivered)
  })
