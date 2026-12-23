import test from 'node:test'
import {createServer} from 'node:http'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import {action,api} from '../client.mjs'
test('lost response · one exact retry of a keyed operation, no retry of enrollment',async t=>{
  const writes=[], joins=[]
  const server=createServer(async(req,res)=>{
    const parts=[]
    for await(const part of req)parts.push(part)
    const list=req.url==='/join'?joins:writes
    list.push(Buffer.concat(parts).toString())
    if(list.length===1){req.socket.destroy();return}
    res.end(JSON.stringify({duplicate:true}))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const p={url:'http://127.0.0.1:'+server.address().port}
  const res=await action(p,'message',{text:'synthetic only'})
  assert.equal(writes.length,2)
  assert.equal(writes[0],writes[1])
  assert.ok(JSON.parse(writes[0]).nonce && res.duplicate)
  await assert.rejects(api(p,'/join',{code:'synthetic'}))
  assert.equal(joins.length,1)
})
