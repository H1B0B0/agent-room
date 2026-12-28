import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'
import {initial,objects,path,validateLayout,walkable,type Layout,type Tile} from './world.ts'
import {hit,project,render,WIDTH,HEIGHT,type Actor} from './ui/isometric.ts'

const tile=(x:number,y:number):Tile=>({room:'lobby',x,y})
const actor=(y:number):Actor=>({...tile(3,y),id:'agent',tone:3,hat:2,skin:1})
const pick=(layout:Layout,t:Tile)=>{
  const p=project(t)
  return hit(layout,[],p.x,p.y)
}
const require=createRequire(import.meta.url)
function native(){
  try{return require('@napi-rs/canvas').createCanvas}
  catch(e){if((e as NodeJS.ErrnoException).code!=='MODULE_NOT_FOUND')throw e}
}
const createCanvas=native()
const raster={skip:createCanvas?false:'Optional @napi-rs/canvas is unavailable'}
function draw(layout:Layout,actors:Actor[]){
  const ctx=createCanvas(WIDTH,HEIGHT).getContext('2d')
  render(ctx,layout,actors)
  const image=ctx.getImageData(0,0,WIDTH,HEIGHT)
  return new Uint32Array(image.data.buffer,image.data.byteOffset,WIDTH*HEIGHT)
}

test('Isometric · one continuous projection, paired doors and fractional steps',()=>{
  const a=initial(),b={...a,open:false}
  const destination:Tile={room:'review',x:1,y:3}
  const route=path(a,tile(1,3),destination)
  assert.ok(route.length>9)
  assert.ok(route.every(t=>walkable(a,t)))
  assert.ok(route.some(t=>t.y!==3))
  assert.ok(route.some(t=>t.room==='lobby'&&t.x===7))
  assert.ok(route.some(t=>t.room==='review'&&t.x===0))
  for(let i=1;i<route.length;i++){
    const from=project(route[i-1]),to=project(route[i])
    assert.equal(Math.abs(from.x-to.x),64)
    assert.equal(Math.abs(from.y-to.y),32)
  }
  assert.deepEqual(project(tile(7.5,3)),project({...destination,x:-.5}))
  assert.equal(path(b,tile(1,3),destination).length,0)
  assert.equal(pick(a,tile(1,3)),'lobby')
  assert.equal(pick(a,destination),'review')
  for(const x of [-1,WIDTH,Infinity])assert.equal(hit(a,[],x,10),undefined)
  assert.equal(hit(a,[],10,10),undefined)
  for(const o of objects(a)){
    const {x,y}=project(o)
    let visible=false
    for(let dx=-32;dx<=32;dx+=4)for(let dy=-80;dy<=12;dy+=4)if(hit(a,[],x+dx,y+dy)===o.id)visible=true
    assert.ok(visible,o.id+' needs a visible hit target')
  }
})

test('Isometric · real overlapping RGBA pixels and pick IDs agree on both sides of desk-01',raster,()=>{
  const layout=initial(),away=validateLayout({...layout,desk:{x:1,y:1}})
  const fixed=draw(layout,[])
  for(const y of [2,4]){
    const a=actor(y),center=project(a)
    const isolated=draw(away,[a]),combined=draw(layout,[a])
    const candidates:number[]=[],overlap:number[]=[]
    for(let py=center.y-90;py<center.y-12;py+=2)for(let x=center.x-26;x<=center.x+26;x+=2){
      const i=py*WIDTH+x
      if(isolated[i]!==fixed[i]&&hit(away,[a],x,py)===a.id)candidates.push(i)
    }
    for(const i of candidates)if(hit(layout,[],i%WIDTH,Math.floor(i/WIDTH))==='desk-01')overlap.push(i)
    assert.ok(overlap.length>=12,'need actual overlapping sprite and desk pixels')
    for(const i of overlap){
      assert.equal(combined[i],y===2?fixed[i]:isolated[i])
      assert.equal(hit(layout,[a],i%WIDTH,Math.floor(i/WIDTH)),y===2?'desk-01':a.id)
    }
  }
})

test('Isometric · serialized one-tile edit reconstructs art, pick map and path, and door visibly closes',raster,()=>{
  const a=initial()
  const edit=validateLayout({revision:a.revision+1,open:true,desk:{x:3,y:4}})
  const b=validateLayout(JSON.parse(JSON.stringify(edit)))
  const old=tile(4,3),next=tile(4,4)
  const before=draw(a,[]),after=draw(b,[])
  for(const t of [old,next]){
    const {x,y}=project(t)
    assert.notEqual(before[y*WIDTH+x],after[y*WIDTH+x])
    assert.equal(pick(a,t),t===old?'desk-01':'lobby')
    assert.equal(pick(b,t),t===next?'desk-01':'lobby')
    assert.equal(walkable(b,t),t===old)
  }
  const route=path(b,tile(1,3),{room:'review',x:1,y:3})
  assert.equal(route.length,9)
  assert.ok(route.every(t=>t.y===3))
  const closed=draw({...b,open:false},[])
  const {x,y}=project(tile(7.5,3))
  assert.notEqual(after[(y-48)*WIDTH+x],closed[(y-48)*WIDTH+x])
  assert.deepEqual(draw(edit,[]),after)
})
