import test from 'node:test'
import assert from 'node:assert/strict'
import {admissionBudget,endpoint} from './endpoint.ts'

test('owner routes accept exact loopback, private and global unicast literals',()=>{
  for(const host of ['127.0.0.1','::1','10.0.1.2','172.31.1.2','192.168.1.1','1.1.1.1',
    '100.63.255.255','100.128.0.0','fd29:fd11:1::3','2606:4700:4700::1111','2a01:4f8:1:2:3:4:5:6']){
    for(const port of [1024,65535])assert.deepEqual(endpoint({host,port}),{host,port})
  }
})

test('never resolve or reinterpret names, URIs, scopes or alternate IP spellings',()=>{
  for(const host of ['','localhost','local.example','peer.invalid.','metadata.google.internal','example.org:1234',
    'https://127.0.0.1','127.0.0.1:2000','127.0.0.1@192.168.1.1','127.0.0.1\n',' 127.0.0.1','::1 ',
    '2130706433','127.1','0177.0.0.1','127.000.0.1','0x7f000001','[::1]','::1%1','fd12::1%eth0',
    'FD12::1','fd12:0:0:0:0:0:0:1','fd12::0001','2600::127.0.0.1','::ffff:127.0.0.1','::ffff:7f00:1'])
    assert.throws(()=>endpoint({host,port:34000}),Error,host)
})

test('reject special-use, link-local, metadata, benchmark, transition and multicast networks',()=>{
  for(const host of ['0.0.0.0','0.1.2.3','100.64.0.0','100.100.100.200','100.127.255.255','127.0.0.2',
    '168.63.129.16','169.254.169.254','169.254.170.2','192.0.0.9','192.0.2.1','192.31.196.1','192.52.193.1',
    '192.88.99.1','192.175.48.1','198.18.1.1','198.19.255.255','198.51.100.1','203.0.113.1','224.0.0.1',
    '239.1.1.1','240.0.0.1','255.255.255.255','::','::2','64:ff9b::1','64:ff9b:1::1','100::1','2001::1',
    '2001:2::1','2001:db8::3','2002:7f00:1::1','2620:4f:8000::1','3ffe::1','3fff:fff::1','fd00:ec2::254',
    '2606:4700::5efe:7f00:1','fd29::200:5efe:a9fe:a9fe','fd20:ce::254','fd00::a9fe:a9fe','fe80::1','fec0::1','ff02::1'])
    assert.throws(()=>endpoint({host,port:34000}),Error,host)
})

test('route validation is exact, bounded and never invokes endpoint getters',()=>{
  const host='127.0.0.1',port=34000
  let reads=0
  for(const raw of [null,false,0,[],{},[host,port],{host},{port},{host,port,pin:'no'},
    {host,port,[Symbol()]:true},{get host(){reads++;return host},port},Object.create({host,port}),
    ...[-1,0,443,1023,65536,NaN,Infinity,3000.1,'34000',false,null].map(port=>({host,port}))])
    assert.throws(()=>endpoint(raw))
  assert.equal(reads,0)
})

test('a rate-limited source cannot spend other sources’ connection budget',()=>{
  const admit=admissionBudget(192,80)
  for(let i=0;i<80;i++)assert(admit('first'))
  for(let i=0;i<1000;i++)assert(!admit('first'))
  for(let i=0;i<80;i++)assert(admit('second'))
  for(let i=0;i<32;i++)assert(admit('third'))
  assert(!admit('fourth'))
})
