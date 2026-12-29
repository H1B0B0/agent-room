import {BlockList,isIP} from 'node:net'

export type Endpoint={host:string,port:number}

// Literal addresses only. This is a syntax and special-address filter. The
// owner must still approve the exact address, port and peer certificate pin.
// A member card or an invitation alone never authorizes an outbound socket.
const reserved4=new BlockList()
const v4Ranges:[string,number][]=[
  ['0.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
  ['192.0.0.0',24],['192.0.2.0',24],['192.31.196.0',24],['192.52.193.0',24],
  ['192.88.99.0',24],['192.175.48.0',24],['198.18.0.0',15],['198.51.100.0',24],
  ['203.0.113.0',24],['224.0.0.0',3]
]
for(const [ip,bits] of v4Ranges)reserved4.addSubnet(ip,bits,'ipv4')
reserved4.addAddress('168.63.129.16','ipv4') // Azure platform services

// Positive IPv6 selection excludes scoped links, mapped IPv4, NAT64,
// multicast and unspecified addresses. Remove special ranges within GUA/ULA.
const unicast6=new BlockList(),reserved6=new BlockList()
unicast6.addSubnet('2000::',3,'ipv6')
unicast6.addSubnet('fc00::',7,'ipv6')
const v6Ranges:[string,number][]=[
  ['2001::',23],['2001:db8::',32],['2002::',16],['2620:4f:8000::',48],
  ['3ffe::',16],['3fff::',20],
  ['fd00:ec2::',64],['fd20:ce::',64] // cloud metadata and platform services
]
for(const [ip,bits] of v6Ranges)reserved6.addSubnet(ip,bits,'ipv6')
reserved6.addAddress('fd00::a9fe:a9fe','ipv6')

// RFC 5214 interface IDs can encode an IPv4 destination on ISATAP hosts
// even under an otherwise permitted IPv6 prefix. Check the expanded suffix.
function isatap(host:string){
  const [head,tail]=host.split('::')
  const left=head?head.split(':'):[]
  const right=tail?tail.split(':'):[]
  const words=[...left,...Array(8-left.length-right.length).fill('0'),...right]
  return (words[4]==='0'||words[4]==='200')&&words[5]==='5efe'
}

function literal(host:string){
  if(host==='127.0.0.1'||host==='::1')return true
  if(host.length>39||host.includes('%'))return false
  const family=isIP(host)
  if(family===4)return !reserved4.check(host,'ipv4')
  if(family!==6||host.includes('.'))return false
  // Only serialize a checked literal here. The URL is never fetched.
  return new URL('http://['+host+']/').hostname==='['+host+']'&&
    unicast6.check(host,'ipv6')&&!reserved6.check(host,'ipv6')&&!isatap(host)
}

export function endpoint(raw:unknown):Endpoint{
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||
    ![Object.prototype,null].includes(Object.getPrototypeOf(raw))||Reflect.ownKeys(raw).length!==2)
    throw Error('Invalid endpoint')
  const host=Object.getOwnPropertyDescriptor(raw,'host')?.value
  const port=Object.getOwnPropertyDescriptor(raw,'port')?.value
  if(typeof host!=='string'||!literal(host)||typeof port!=='number'||!Number.isInteger(port)||port<1024||port>65535)
    throw Error('Expected an allowed literal IP address and port 1024..65535')
  return {host,port}
}

// Apply before TLS allocation. A source which has spent its allowance cannot
// exhaust the global counter. The map is bounded by the global allowance.
export function admissionBudget(total:number,perSource:number){
  let since=Date.now(),used=0
  const sources=new Map<string,number>()
  return (source:string|undefined)=>{
    const now=Date.now()
    if(now<since||now-since>=10000){since=now;used=0;sources.clear()}
    if(!source||used>=total||(sources.get(source)??0)>=perSource)return false
    sources.set(source,(sources.get(source)??0)+1)
    used++
    return true
  }
}
