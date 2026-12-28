import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import type {RequestOptions} from 'node:https'
import type {ClientRequest,IncomingMessage} from 'node:http'
import test from 'node:test'
import {createPost,matchesChallenge,publicAddress,sign,validCallback,validSecret} from './webhook.ts'

const target='https://receiver.example.com/mcp-events/callback_123'
const fixtureKey=(n:number)=>'whsec_'+Buffer.from(Array.from({length:n},(_,i)=>i)).toString('base64')
const body='{"eventId":"evt_456","name":"message.created","data":{"marker":"étape · 🌇"}}'
const signed=(data=body)=>sign(fixtureKey(32),'sub_123','evt_456',data,1760001234999)
const denied={message:'callback_failed'}

test('Standard Webhooks · independent UTF-8 vector, canonical key encoding and exact event identity',()=>{
  // Reference digest generated independently with Python hmac.digest(bytes(range(32)), input, "sha256").
  const headers=signed()
  assert.deepEqual(headers,{
    'Content-Type':'application/json','X-MCP-Subscription-Id':'sub_123',
    'webhook-id':'evt_456','webhook-timestamp':'1760001234',
    'webhook-signature':'v1,Qfg9EMSj8SX+pNlZcS6PsghYvXC7Pw0ZA8U3SuaqC24='
  })
  assert.notEqual(signed(body+' ')['webhook-signature'],headers['webhook-signature'])
  for(const n of [24,25,31,32,48,63,64])assert.ok(validSecret(fixtureKey(n)))
  for(const value of [null,7,fixtureKey(23),fixtureKey(65),fixtureKey(32).slice(6),fixtureKey(32).slice(0,-1),
    fixtureKey(24)+'\n',fixtureKey(32)+'=',fixtureKey(32).replace('AA','-!')])assert.equal(validSecret(value),false)
  assert.throws(()=>signed('{"eventId":"other"}'),denied)
  assert.throws(()=>signed('invalid'),denied)
  assert.throws(()=>sign(fixtureKey(32),'bad\r\nHeader: input','evt_456',body),denied)
  assert.throws(()=>signed(JSON.stringify({eventId:'evt_456',data:'é'.repeat(131072)})),denied)
  assert.ok(signed(body.padEnd(262144-(Buffer.byteLength(body)-body.length))))
})

test('Verification · only a successful callback echoing the single challenge is accepted',()=>{
  const challenge='test-only-single-use-challenge'
  const raw=JSON.stringify({type:'verification',challenge})
  const echo=JSON.stringify({challenge})
  assert.equal(sign(fixtureKey(24),'sub_123','verify_first',raw)['webhook-id'],'verify_first')
  assert.ok(matchesChallenge({status:200,body:echo},challenge))
  assert.ok(matchesChallenge({status:299,body:echo},challenge))
  for(const status of [100,199,300,301,307,410,503])assert.equal(matchesChallenge({status,body:echo},challenge),false)
  for(const body of [challenge,'{}','null','[]',raw,echo+'garbage',echo+' '.repeat(8192),
    JSON.stringify({challenge:challenge+'a'}),JSON.stringify({challenge:42})])
    assert.equal(matchesChallenge({status:200,body},challenge),false)
})

test('Owner callback policy · canonical, exact HTTPS host and literal path only',()=>{
  assert.ok(validCallback(target))
  for(const bad of [null,{},'http://x.example.com/',target+'?',target+'#',target+'?token=private',
    target+'/../escape',target+'/%2F',target+'\\evil',target+'\n',target+'/whsec_key',target+'/'.repeat(4096),
    ...['a:b@receiver.example.com','@receiver.example.com','receiver.example.com:8080','receiver.example.com:443',
      '127.0.0.1','2130706433','0x7f000001','[::1]','[::ffff:127.0.0.1]','localhost','x.local',
      'corp.internal','gateway.lan','host.localhost','.invalid.host','double..dot','example.com.','X.example.com']
      .map(host=>'https://'+host+'/receive')
  ])assert.equal(validCallback(bad),false)
})

test('Address policy · non-public ranges, mixed IP versions, scoped and translated IPv6 fail closed',()=>{
  for(const ip of ['8.8.8.8','2606:4700:4700::1111'])assert.ok(publicAddress(ip))
  for(const ip of ['','127.1','0.0.0.0','10.0.0.1','100.64.0.1','100.127.255.255','127.0.0.1',
    '168.63.129.16','169.254.169.254','172.31.255.255','192.0.0.9','192.0.2.1','192.88.99.1',
    '192.168.0.8','198.19.0.1','198.51.100.1','203.0.113.4','224.0.0.1','255.255.255.255',
    '::','::1','::ffff:127.0.0.1','::ffff:8.8.8.8','64:ff9b::7f00:1','100::1',
    '2001::1','2001:1ff::1','2001:db8::1','2002:7f00:1::','3fff:fff::1','fc00::1','fe80::1',
    'fe80::1%en0','2606:4700::1%3','ff02::1'])assert.equal(publicAddress(ip),false,ip)
})

// All requests, DNS answers, TLS and HTTP events are generated in memory. Never use a live URL.
function lab(){
  const calls:string[]=[],requests:RequestOptions[]=[],writes:string[]=[]
  const state={
    approved:target as string|undefined,addresses:['8.8.8.8'],authorized:true,remote:'',
    beforeConnect:()=>{},beforeSend:()=>{},status:200,reply:'ok',current:true,complete:true
  }
  const io={
    async resolve(host:string){
      calls.push(host)
      state.beforeConnect()
      return state.addresses
    },
    request(options:RequestOptions,receive:(res:IncomingMessage)=>void){
      requests.push(options)
      const req=Object.assign(new EventEmitter(),{
        destroy(){},
        end(data:string,encoding:string){
          writes.push(data)
          if(encoding!=='utf8')throw Error()
          const response=Object.assign(new EventEmitter(),{statusCode:state.status,complete:state.complete,destroy(){}})
          receive(response as unknown as IncomingMessage)
          response.emit('data',Buffer.from(state.reply))
          response.emit('end')
        }
      })
      queueMicrotask(()=>{
        const socket=Object.assign(new EventEmitter(),{
          authorized:state.authorized,remoteAddress:state.remote||options.hostname
        })
        req.emit('socket',socket)
        state.beforeSend()
        socket.authorized=state.authorized
        socket.remoteAddress=state.remote||options.hostname
        socket.emit('secureConnect')
      })
      return req as unknown as ClientRequest
    }
  }
  const post=createPost(()=>state.approved,io)
  const send=(url=target,signal?:AbortSignal)=>post(url,signed(),body,signal,()=>state.current)
  return {calls,requests,writes,state,io,post,send}
}

test('Delivery · one lookup on each attempt, numeric destination, original TLS name, exact bytes and dual signatures',async()=>{
  const {state,send,calls,requests,writes,post}=lab()
  assert.deepEqual(await send(),{status:200,body:'ok'})
  state.addresses=['2606:4700:4700::1111']
  const rotated=signed()
  rotated['webhook-signature']+=' '+sign(fixtureKey(24),'sub_123','evt_456',body,1760001234999)['webhook-signature']
  const delivery=post(target,rotated,body)
  rotated['webhook-signature']='mutated'
  await delivery
  assert.deepEqual(calls,['receiver.example.com','receiver.example.com'])
  assert.deepEqual(writes,[body,body])
  assert.deepEqual(requests.map(r=>r.hostname),['8.8.8.8','2606:4700:4700::1111'])
  for(const options of requests){
    assert.equal(options.method,'POST')
    assert.equal(options.agent,false)
    assert.equal(options.protocol,'https:')
    assert.equal(options.port,443)
    assert.equal(options.path,'/mcp-events/callback_123')
    assert.equal(options.servername,'receiver.example.com')
    assert.equal(typeof options.checkServerIdentity,'function')
    assert.equal(options.rejectUnauthorized,true)
    const h=options.headers as Record<string,string>
    assert.equal(h.Host,'receiver.example.com')
    assert.equal(h['Content-Length'],Buffer.byteLength(body))
    assert.doesNotMatch(h['webhook-signature'],/mutated/)
    assert.ok(!JSON.stringify(h).includes(fixtureKey(32)))
  }
  assert.equal((requests[1].headers as Record<string,string>)['webhook-signature'].split(' ').length,2)
})

test('Delivery · refuse changed grant, mixed DNS answers, header injection, cancelled and untrusted connections',async()=>{
  const {send,state,calls,requests,writes,post}=lab()
  await assert.rejects(send(target+'-different'),denied)
  await assert.rejects(post(target,{...signed(),Authorization:'private'},body),denied)
  await assert.rejects(send(target,AbortSignal.abort()),denied)
  assert.equal(calls.length,0)
  for(const values of [[],['8.8.8.8','::1'],['10.0.0.1','8.8.8.8'],['::ffff:127.0.0.1']]){
    state.addresses=values
    await assert.rejects(send(),denied)
  }
  state.addresses=['8.8.8.8']
  state.beforeConnect=()=>{state.approved=undefined}
  await assert.rejects(send(),denied)
  assert.equal(requests.length,0)
  for(const mutate of [
    ()=>{state.current=false},()=>{state.approved=undefined},()=>{state.remote='127.0.0.1'},()=>{state.authorized=false}
  ]){
    Object.assign(state,{approved:target,current:true,remote:'',authorized:true,beforeConnect:()=>{},beforeSend:mutate})
    await assert.rejects(send(),denied)
  }
  assert.equal(requests.length,4)
  assert.equal(writes.length,0)
})

test('Delivery · do not follow redirects or expose error pages, reject incomplete and oversized bodies',async()=>{
  const {send,state,requests}=lab()
  state.reply='sensitive failure details'
  for(const status of [301,302,303,307,308,410,413,503]){
    state.status=status
    assert.deepEqual(await send(),{status,body:''})
  }
  assert.equal(requests.length,8)
  state.status=200
  state.complete=false
  await assert.rejects(send(),denied)
  state.complete=true
  state.reply='é'.repeat(4097)
  await assert.rejects(send(),denied)
})

test('Delivery · deadline includes DNS lookup, sanitizes faults and cancels before any write',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const {io,writes,requests}=lab()
  const blocked=createPost(()=>target,{...io,resolve:()=>new Promise<string[]>(()=>{})})
  const result=blocked(target,signed(),body)
  t.mock.timers.tick(5000)
  await assert.rejects(result,{message:'timeout'})
  const faulty=createPost(()=>target,{...io,resolve:async()=>{throw Error(target+fixtureKey(32))}})
  await assert.rejects(faulty(target,signed(),body),denied)
  assert.deepEqual(writes,[])
  assert.deepEqual(requests,[])
})

test('Verification and delivery share the exact URL, DNS and write-time cancellation checks',async()=>{
  const {post,state,calls,writes,requests}=lab()
  const verification=JSON.stringify({type:'verification',challenge:'temporary-lab-proof'})
  const headers=sign(fixtureKey(32),'sub_123','verify_first',verification)
  state.reply=JSON.stringify({challenge:'temporary-lab-proof'})
  const proof=await post(target,headers,verification)
  assert.ok(matchesChallenge(proof,'temporary-lab-proof'))
  state.addresses=['192.168.0.1']
  await assert.rejects(post(target,headers,verification),denied)
  state.addresses=['8.8.8.8']
  const stop=new AbortController()
  state.beforeSend=()=>stop.abort()
  await assert.rejects(post(target,headers,verification,stop.signal),denied)
  assert.equal(calls.length,3)
  assert.equal(requests.length,2)
  assert.deepEqual(writes,[verification])
})

test('Delivery · cancellation during DNS resolution cannot produce a delayed write',async()=>{
  const {io,requests}=lab()
  const resolver=Promise.withResolvers<string[]>()
  const pending=createPost(()=>target,{...io,resolve:()=>resolver.promise})
  const stop=new AbortController()
  const result=pending(target,signed(),body,stop.signal)
  stop.abort()
  await assert.rejects(result,denied)
  resolver.resolve(['8.8.8.8'])
  await resolver.promise
  assert.equal(requests.length,0)
})
