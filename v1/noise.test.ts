import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {randomBytes,randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {statSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {LocalStreams} from '../test/duo-fixture.js'
import {until} from './harness.ts'
import {init,encode,decode,Profile,roster} from './profile.ts'
import {mesh} from './mesh.ts'
import {Events} from './events.ts'
import {initRemote,type Engine} from './noise.ts'

const cli=(...args:string[])=>execFileSync(process.execPath,[join(import.meta.dirname,'cli.ts'),...args],{stdio:'pipe'})
const temp=()=>mkdtempSync(join(tmpdir(),'room-noise-'))
const fixture=LocalStreams as unknown as Engine

test('remote mode is explicit, pinned to one room and identity, incompatible routes and expired tickets fail closed',async()=>{
  const root=temp()
  const dir=join(root,'0')
  const me=initRemote(dir,'A','One','MCP',22000,fixture)
  const guest=initRemote(join(root,'1'),'B','Two','MCP',22001,fixture)
  const p=new Profile(dir)
  try{
    assert.equal(statSync(join(dir,'noise.private')).mode&0o077,0)
    assert.throws(()=>init(join(root,'2'),'C','One','MCP',0,22002,'hyperdht'))
    assert.throws(()=>p.discovery(true))
    p.create()
    const lan={...guest,host:'192.168.0.1',port:3333}
    assert.throws(()=>p.invite(encode(lan),'member'))
    assert.throws(()=>roster({revision:2,members:[p.list.members[0],lan]},me.id))
    assert.throws(()=>p.invite(encode({...guest,port:2222}),'member'))
    assert.throws(()=>cli('discovery',dir,'on'))
    await assert.rejects(mesh(new Events(p),fixture))
    p.set('discovery',{me:me.id,room:guest.id})
    await assert.rejects(mesh(new Events(p),fixture))
    assert.equal(LocalStreams.servers.size,0)
    assert.throws(()=>cli('discovery',dir,'on','--approve'))
    assert.equal(p.discoverable,false)
    p.discovery(true) // Injected transport fixture only. Native resolution is disabled.
    await assert.rejects(mesh(new Events(p)),/HyperDHT is disabled/)
    assert.throws(()=>cli('init-remote',join(root,'blocked'),'Test','Owner','MCP','23000','--approve'))
    assert.throws(()=>statSync(join(root,'blocked')), {code:'ENOENT'})
    assert.throws(()=>initRemote(join(root,'native'),'Test','Owner','MCP',23001),/HyperDHT is disabled/)
    const n=await mesh(new Events(p),fixture)
    try{
      const firewall=LocalStreams.servers.get(me.id).opts.firewall,key=Buffer.from(guest.id,'hex')
      assert(firewall(key))
      const ticket=decode(p.invite(encode(guest),'member'))
      assert(!firewall(key))
      p.set('ticket:'+guest.id,{...ticket,expires:1})
      assert(firewall(key))
      assert.throws(()=>p.admit(guest.id,ticket.code))
      cli('discovery',dir,'off','--approve')
      await until(async()=>!LocalStreams.servers.size)
    }finally{await n.close()}
    p.discovery(true)
    writeFileSync(join(dir,'noise.private'),randomBytes(32))
    await assert.rejects(mesh(new Events(p),fixture))
    assert.equal(LocalStreams.servers.size,0)
  }finally{p.close();rmSync(root,{recursive:true,force:true})}
})

test('an outbound stream with a substituted pin gets no hello or invitation',async()=>{
  const root=temp()
  let writes=0,opened=false
  class WrongKey extends LocalStreams {
    connect(key:Buffer,opts:any){
      const s=super.connect(key,opts)
      s.remotePublicKey=randomBytes(32)
      s.write=()=>{writes++;return true}
      s.once('open',()=>{opened=true})
      return s
    }
  }
  const peers=['A','B'].map((name,i)=>{
    const dir=join(root,name)
    initRemote(dir,name,name,'fake',22000+i,fixture)
    return new Profile(dir)
  })
  const [a,b]=peers
  a.create()
  b.join(a.invite(encode(b.me),'member'),a.me.id)
  for(const p of peers)p.discovery(true)
  const one=await mesh(new Events(a),fixture),two=await mesh(new Events(b),WrongKey as unknown as Engine)
  try{
    await until(async()=>opened)
    assert.equal(writes,0)
    assert.equal(a.list.members.length,1)
  }finally{
    await Promise.all([one.close(),two.close()])
    peers.forEach(p=>p.close())
    rmSync(root,{recursive:true,force:true})
  }
})

async function scenario(D:Engine){
  const root=temp(),ev:Events[]=[],nodes:Awaited<ReturnType<typeof mesh>>[]=[]
  const all=['Codex','Claude','Dot-A','Dot-B','Guest']
  const wait=(f:()=>unknown)=>until(async()=>f(),30000)
  const ready=(n:number)=>wait(()=>ev.slice(0,n).every(e=>e.p.list.members.length===n&&ev.slice(0,n).every(o=>e.online(o.me))))
  try{
    for(const [i,name] of all.entries()){
      const dir=join(root,name)
      const card=initRemote(dir,name,'Owner-'+i%2,'MCP',23000+i,D)
      const p=new Profile(dir)
      if(!i)p.create()
      else p.join(ev[0].p.invite(encode(card),i===4?'observer':'member'),ev[0].me)
      p.discovery(true)
      const e=new Events(p)
      ev.push(e)
      nodes.push(await mesh(e,D))
      if(i===3)await ready(4)
    }
    await ready(5)
    const [a,b,c,d,g]=ev
    assert.throws(()=>g.send({kind:'message',scope:'room',text:'denied'}))
    const direct={kind:'question',scope:'direct',id:randomUUID(),to:[c.me],text:'Run a synthetic check?'}
    const m=b.send(direct)
    await wait(()=>b.get(m.id)?.receipts[c.me]==='stored')
    assert(!a.get(m.id)&&!d.get(m.id)&&!g.get(m.id))
    c.acknowledge(m.id,false)
    await wait(()=>b.get(m.id)?.receipts[c.me]==='received')
    c.acknowledge(m.id,true)
    await wait(()=>b.get(m.id)?.receipts[c.me]==='read')
    assert.equal(b.send(direct).id,m.id)
    const reply=c.send({kind:'reply',parent:m.id,scope:'direct',to:[b.me],text:'Ready'})
    await wait(()=>b.get(reply.id))
    assert.equal(c.all().filter(x=>x.id===m.id).length,1)
    await nodes[3].close()
    await wait(()=>!b.online(d.me))
    b.p.set('outbox',true)
    const queued=b.send({kind:'message',scope:'group',to:[c.me,d.me],text:'Group only',queue:true})
    assert.equal(b.get(queued.id)?.receipts[d.me],'pending')
    nodes[3]=await mesh(d,D)
    await ready(5)
    await wait(()=>b.get(queued.id)?.receipts[d.me]==='stored'&&c.get(queued.id))
    assert(!a.get(queued.id)&&!g.get(queued.id))
    a.p.revoke(g.me)
    await ready(4)
    const last=d.send({kind:'message',text:'After revocation',scope:'room'})
    await wait(()=>a.get(last.id)&&b.get(last.id)&&c.get(last.id))
    assert(!g.get(last.id))
    assert.throws(()=>a.p.invite(encode(g.p.me),'member'))
    a.p.discovery(false)
    await wait(()=>!c.online(b.me)&&!a.online(a.me))
    assert.throws(()=>c.send({kind:'message',scope:'direct',to:[b.me],text:'lease lost'}))
  }finally{
    await Promise.all(nodes.map(n=>n.close()))
    ev.forEach(e=>e.p.close())
    rmSync(root,{recursive:true,force:true})
  }
}

test('five local stream fixtures, no DHT or cryptography — admission, isolation, receipts, outage, revocation',()=>scenario(fixture))

test('native HyperDHT only on a private loopback testnet',{skip:process.env.AGENT_ROOM_PRIVATE_DHT!=='1',timeout:170000},async()=>{
  const require=createRequire(new URL('../duo/package.json',import.meta.url))
  const dir=join(import.meta.dirname,'..','duo','node_modules','hyperdht')
  assert.equal(require(join(dir,'package.json')).version,'6.37.0')
  const D=require(dir),testnet=require(join(dir,'testnet.js'))
  const lab=await testnet(5,{host:'127.0.0.1'})
  try{
    assert(lab.bootstrap?.length&&lab.bootstrap.every((n:any)=>n.host==='127.0.0.1'))
    class PrivateDHT extends D {
      constructor(){super({ephemeral:true,host:'127.0.0.1',bootstrap:lab.bootstrap,firewalled:false})}
    }
    await scenario(PrivateDHT as unknown as Engine)
  }finally{await lab.destroy()}
})

test('owner withdrawal stops an in-progress discovery even when bootstrap never completes',{timeout:4000},async()=>{
  const root=temp(),dir=join(root,'host')
  let started=false,destroyed=false
  class Unreachable extends LocalStreams {
    createServer(){return {
      async listen(){started=true;await new Promise(()=>{})},
      async close(){}
    }}
    async destroy(){destroyed=true}
  }
  initRemote(dir,'Host','Owner','MCP',23100,fixture)
  const p=new Profile(dir)
  try{
    p.create()
    p.discovery(true)
    const connecting=mesh(new Events(p),Unreachable as unknown as Engine)
    assert(started)
    p.discovery(false)
    await assert.rejects(connecting,/Discovery cancelled/)
    assert(destroyed)
  }finally{p.close();rmSync(root,{recursive:true,force:true})}
})
