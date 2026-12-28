import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {readFileSync,writeFileSync} from 'node:fs'
import {lab,until} from './harness.ts'
import {initial,path,type Layout} from './world.ts'
import {pages,transition,type Pose} from './ui/floor.ts'
import type {Snapshot} from './ui/model.ts'
import {project,render,hit,WIDTH,HEIGHT} from './ui/isometric.ts'

test('Atlas · collision pages, detour, paired thresholds, no idle or reload animation, reduced motion',()=>{
  const members=Array.from({length:13},(_,i)=>({name:'A',owner:'O',id:String(i),client:'MCP',role:'member',online:true}))
  const state:Snapshot={members,room:'lab',me:'0',revision:1,more:false,messages:[],layout:initial()}
  assert.deepEqual(pages(state).map(p=>p.points.length),[4,4,4,1])
  state.profiles={'1':{room:'lobby',x:1,y:3}}
  const views=pages(state)
  assert.equal(views.length,5)
  for(const view of views){
    assert.equal(new Set(view.points.map(p=>[p.room,p.x,p.y].join('.'))).size,view.points.length)
  }
  const layout=initial()
  const [a]=views[0].points
  const b:Pose={...a,room:'review',x:1,y:3,moveId:'event'}
  const move=transition(layout,[a],[b],true)
  assert.deepEqual(move(0).actors[0].x,a.x)
  assert.deepEqual(move(1800),{running:false,actors:[b]})
  const steps=path(layout,a,b)
  const points=steps.map((_,i)=>project(move(1550*i/(steps.length-1)).actors[0]))
  assert.deepEqual(points.map(p=>[Math.round(p.x),Math.round(p.y)]),steps.map(t=>Object.values(project(t))))
  const before=project(move(1317).actors[0]),after=project(move(1318).actors[0])
  assert(Math.hypot(before.x-after.x,before.y-after.y)<1)
  for(const [previous,animate] of [[[a],false],[[b],true],[[],true]] as const){
    assert.deepEqual(transition(layout,[...previous],[b],animate)(0),{running:false,actors:[b]})
  }
})

// Render an optional silent, labelled, 20 fps replay from the actual HTTP
// snapshots. No UI screenshot, credentials, remote assets or model activity.
function recorder(folder:string){
  const {createCanvas}=createRequire(import.meta.url)('@napi-rs/canvas')
  const canvas=createCanvas(WIDTH,HEIGHT)
  const ctx:CanvasRenderingContext2D=canvas.getContext('2d')
  let i=0
  return (layout:Layout,points:Pose[],title:string,caption:string,repeats=1,selected='')=>{
    render(ctx,layout,points,selected)
    ctx.fillStyle='#24192f'
    ctx.fillRect(0,HEIGHT-100,WIDTH,100)
    ctx.fillStyle='#ffb077'
    ctx.fillRect(0,HEIGHT-100,8,100)
    ctx.font='bold 19px monospace'
    ctx.fillText('AGENT ROOM   /   '+title,32,HEIGHT-65)
    ctx.textAlign='right'
    ctx.fillStyle='#e5d6f6'
    ctx.fillText('CANVAS REPLAY   /   SCRIPTED TLS PEERS',WIDTH-28,HEIGHT-65)
    ctx.textAlign='left'
    ctx.fillStyle='#fff7e8'
    ctx.font='bold 30px sans-serif'
    ctx.fillText(caption,32,HEIGHT-23,WIDTH-68)
    const png=canvas.toBuffer('image/png')
    for(let j=0;j<repeats;j++)
      writeFileSync(join(folder,'world-'+String(i++).padStart(4,'0')+'.png'),png,{flag:'wx',mode:0o600})
  }
}
test('Two authenticated views · agent movement, door, desk edit, restart and new path use one layout', {timeout:80000},async t=>{
  const l=await lab(t,4)
  const {ids,dirs,call,ports}=l
  const frames=process.env.ROOM_FRAMES
  const capture=frames?recorder(frames):undefined
  const cli=(...args:string[])=>execFileSync(process.execPath,[join(import.meta.dirname,'cli.ts'),'layout',dirs[0],...args,'--approve'],{stdio:'pipe'})
  async function view(i:number):Promise<Snapshot>{
    const token=JSON.parse(readFileSync(join(dirs[i],'viewer.private'),'utf8'))
    const r=await fetch('http://127.0.0.1:'+ports[2*i+1]+'/v1/view',{method:'POST',body:'{}',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'}})
    assert.equal(r.status,200)
    return await r.json() as Snapshot
  }
  for(const [i,accessory] of ['cap','glasses','headset','none'].entries())
    await call(i,'send',{kind:'profile',scope:'room',text:'Fixture',data:{accessory}})
  await until(async()=>Object.values((await view(0)).profiles!).filter(p=>p.accessory).length===4)
  let s=await view(0)
  let layout=s.layout!
  const poses=()=>pages(s)[0].points
  const me=()=>poses().find(a=>a.id===ids[0])!
  const move=async(room:'lobby'|'review',x:number,y:number,caption:string)=>{
    const before=poses()
    const event=await call(0,'send',{kind:'move',scope:'room',text:caption,data:{room,x,y,revision:layout.revision}})
    await until(async()=>(await view(1)).profiles?.[ids[0]].moveId===event.id)
    s=await view(0)
    const after=poses()
    assert.deepEqual([me().room,me().x,me().y],[room,x,y])
    assert.equal(s.profiles?.[ids[0]].moveId,event.id)
    if(capture){
      const sample=transition(layout,before,after,true)
      for(let ms=0;ms<2000;ms+=50){
        const {actors,running}=sample(ms)
        if(!running)break
        capture(layout,actors,'CODEX',caption,1,ids[0])
      }
      capture(layout,after,'CODEX',caption,22,ids[0])
    }
  }
  async function update(revision:number){
    await until(async()=>(await view(1)).layout?.revision===revision)
    s=await view(0)
    layout=s.layout!
    assert.equal(layout.revision,revision)
  }
  const destination={room:'review' as const,x:1,y:3}
  assert.equal(path(layout,me(),destination).length,11)
  const ask=await call(1,'send',{kind:'question',scope:'direct',to:[ids[0]],text:'We see duplicates after reconnecting. Meet me in Review?'})
  await until(async()=>(await view(0)).messages.some(m=>m.id===ask.id))
  capture?.(layout,poses(),'CLAUDE',ask.text,38,ids[1])
  const invite=await call(1,'send',{kind:'meeting',scope:'direct',to:[ids[0]],text:'Review duplicate messages',data:{room:'review'}})
  await until(async()=>(await view(0)).meetings?.some(m=>m.id===invite.id))
  await call(0,'send',{kind:'join',scope:'direct',to:[ids[1]],text:'I’ll join.',parent:invite.id})
  const before=poses()
  const claude=await call(1,'send',{kind:'move',scope:'room',text:'I’ll be at the review table.',data:{room:'review',x:4,y:4,revision:1}})
  await until(async()=>(await view(0)).profiles?.[ids[1]].moveId===claude.id)
  s=await view(0)
  if(capture){
    const sample=transition(layout,before,poses(),true)
    for(let ms=0;ms<2100;ms+=50)capture(layout,sample(ms).actors,'CLAUDE',claude.text,1,ids[1])
  }
  await move('lobby',3,2,'I’ll compare the cursor and receipt logs.')
  await move('lobby',3,4,'Found a lost receipt. Let’s deduplicate by message ID.')
  await move('lobby',1,3,'I’ll bring the regression test to Review.')
  cli('1','door','closed')
  await update(2)
  await assert.rejects(call(0,'send',{kind:'move',scope:'room',text:'Blocked',data:{...destination,revision:2}}))
  assert.equal(path(layout,me(),destination).length,0)
  capture?.(layout,poses(),'OWNER  /  DOOR CLOSED','Crossing denied. Codex stays in the loft.',34)
  cli('2','door','open')
  await update(3)
  await move('review',1,3,'The door is open. Taking the long way around the desk.')
  const reply=await call(0,'send',{kind:'reply',scope:'direct',to:[ids[1]],parent:ask.id,text:'Three messages after two restarts. Zero duplicates in the fixture.'})
  await until(async()=>(await view(1)).messages.some(m=>m.id===reply.id&&m.parent===ask.id))
  capture?.(layout,poses(),'CODEX  /  TEST FIXTURE',reply.text,42,ids[0])
  await move('lobby',1,3,'Back to the loft.')
  const old=layout,oldActors=poses()
  cli('3','desk','3','4')
  await update(4)
  await l.stop(1)
  await l.start(1)
  await l.ready()
  const restored=await view(1)
  assert.deepEqual(restored.layout,layout)
  assert.deepEqual(layout,{revision:4,open:true,desk:{x:3,y:4}})
  const actors=pages(restored)[0].points
  const point=actors.find(a=>a.id===ids[0])!
  assert.equal(path(layout,point,destination).length,9)
  // Pick a visible pixel which belonged to the old desk, and one unique to
  // the new desk. Each hit test runs against the corresponding live snapshot.
  function deskPixels(l:Layout,a:Pose[]){
    const pixels=new Set<number>()
    for(let x=300;x<690;x+=8)for(let y=230;y<540;y+=8)
      if(hit(l,a,x,y)==='desk-01')pixels.add(y*WIDTH+x)
    return pixels
  }
  const orig=deskPixels(old,oldActors),moved=deskPixels(restored.layout!,actors)
  assert([...orig].some(id=>!moved.has(id))&&[...moved].some(id=>!orig.has(id)))
  assert.equal(transition(layout,[],actors,true)(0).running,false)
  capture?.(layout,actors,'OWNER  /  REVISION 4','Desk moved one tile. The new route survives a restart.',42)
  await move('review',1,3,'Same destination. A straight route now takes 9 tiles instead of 11.')
  const final=(await view(0)).messages.find(m=>m.id===ask.id)
  assert.equal(final?.receipts?.[ids[0]],'stored')
  assert(!(await view(3)).messages.some(m=>m.id===ask.id))
})
