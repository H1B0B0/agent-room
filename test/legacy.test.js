import test from 'node:test'
import assert from 'node:assert/strict'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {pair} from './pair.js'
import {run} from '../room.ts'
import {config,until} from './duo-fixture.js'
import {api} from '../client.ts'

// Git blobs from 1f67fdf835ed618dc8dc6f092548336597f4f310. Use a clean archive
// of that revision, without dependencies, profiles or local settings.
const blobs={
  "actions.ts": "1688c7b6cc002237bac443eb5df8cb1af9a83a4f",
  "admin.ts": "f8f205afe6caa91cf4a64b1de054ce0ed66dcb0a",
  "assertion.ts": "085e93130af185b3e22c753dc19923793330c5e2",
  "attention.ts": "03d717b0f5ace24537f2cc74f1c00d6af4e49ded",
  "bench.ts": "80b1293537c4d0681d3cd6a9105492d099133547",
  "check-desktop.ts": "147a5afe39e3981f703bc4ebfc34b06cb20b88e8",
  "client.ts": "64e6d27739a83a0048be0e81bae6f09cb9267833",
  "codex-watch.ts": "709b21a43b06888f693522bfcd1b1e570539b53a",
  "connector.ts": "52f8ab79eb9df2c84e21e6ff135223bff0851e47",
  "demo.ts": "f4abfd7fefa0bb31aa144fa70bfb7ea6838aaac5",
  "duo/access.ts": "adf353e03fdc959070e7631985712f9be82f95f5",
  "duo/native.test.ts": "7653d07951b2d92888810b748c122f0b5de96747",
  "duo/package.json": "4b067739f95b3f62198f8a09d81f8db6833ff8dd",
  "duo/peer.ts": "c7144f2f23270fd5624188f32a1496e87a2149e6",
  "duo/wire.ts": "52a73d4d4bb2fa9fe9ac71ab350e885026a0267c",
  "handoff.ts": "104ada4b5feaf75ee1e9f87cbc18be858210c151",
  "install.ts": "555002a2bc300a3d792a2172065b78bf13f9f515",
  "join.ts": "8fd9b6a9394cb97561c99235720303e3c3807863",
  "lab.ts": "1e7df1e0ca5973835eba0713452de62e1dfea673",
  "notify.ts": "f7732b9baa86ac7e26123615f8794571af1edfcc",
  "package.json": "8ebf58fe286d75b5dddce65dbd48407593b701c6",
  "pairing.ts": "be9fb4704f9588aba9ccd02808f106e6dc8e889c",
  "room.ts": "a6e65fdbd97634809ab3ed8e9742065abf93f3d9",
  "server.ts": "083581ee969763d881255bb1fb9b7d8c35785c93",
  "store.ts": "915574031161636d2da3a0756457253f3b49ac1b",
  "tools.ts": "5c3b532eaaa83737c56eab66e711588b7c270d45",
  "types.ts": "18410ea497f610b4c1b5e328b71496df64a7dc03",
  "web/app.ts": "9691ed3c26140f54bdc42a91ad1917707780cfff",
  "web/assets.ts": "c5d07a421b208d1cf1010a383a9c970bbc16ed48",
  "web/duo.ts": "09e92a9f8e8bb7bcdac43841ea5ce879eea6288e",
  "web/style.css": "a77b29a8b0eba8fad3a8dc911ed410a7a909e594",
  "work.ts": "45f30a13f68e7b26cf5ff0590af09309cf4ebeb5"
}
async function legacy(){
  const base=resolve(process.env.AGENT_ROOM_V05)
  for(const [file,expected] of Object.entries(blobs)){
    const data=readFileSync(join(base,file))
    assert.equal(createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex'),expected,file)
  }
  return (await import(pathToFileURL(join(base,'room.ts')).href)).run
}
for(const oldFirst of [true,false]){
  test('0.5.0 actual source · '+(oldFirst?'legacy creator':'legacy joiner')+' and 0.8.0 · both directions plus read receipts',
    {skip:!process.env.AGENT_ROOM_V05||process.platform==='win32'},async t=>{
      const old=await legacy()
      const {A,B,a,b,left,right,l,r}=await pair(t,oldFirst?old:run,oldFirst?run:old)
      const modern=oldFirst?B:A
      assert.equal((await modern('room_state')).capabilities.tasks,false)
      assert.match(await modern('request',{objective:'a',scope:'b',deliverable:'c'},true),/does not support/)
      for(const [send,receive,marker] of [[A,B,'A to B'],[B,A,'B to A']]){
        const sent=await send('send_message',{text:marker,kind:'question'})
        const q=(await receive('read_inbox')).events.find(e=>e.body.text===marker)
        await receive('mark_read',{ids:[q.id]})
        await receive('send_message',{text:marker+' OK',kind:'reply',parent:q.id})
        const history=(await send('history')).events
        assert.ok(history.find(x=>x.id===sent.id).read)
        assert.equal(history.find(x=>x.body.text===marker+' OK').parent,sent.id)
      }
      // Exercise a planned update and rollback on a synthetic, stopped project only.
      if(oldFirst){
        const {base,project}=a
        const options={base,DHT:(await import('./duo-fixture.js')).LocalStreams,log:()=>{}}
        const before=config(left)
        await left.close()
        await a.go('remove')
        for(const target of [run,old]){
          const next=await target(['create','codex',project],options)
          try{
            assert.equal(config(next).token,before.token)
            await until(async()=>(await api(l,'/state')).members.every(x=>x.online))
            assert.equal((await api(l,'/events')).events.filter(x=>x.kind==='message').length,4)
            assert.equal((await api(r,'/state')).capabilities.tasks,target===run)
          }finally{await next.close()}
          await target(['remove'],options)
        }
      }
    })
}
