import test from 'node:test'
import assert from 'node:assert/strict'
import {edit,initial,objects,path,spawn,spawnCapacity,validateLayout,walkable} from './world.ts'
import type {Layout,Space,Tile} from './world.ts'

const lobby=(x:number,y:number):Tile=>({room:'lobby',x,y})
const review=(x:number,y:number):Tile=>({room:'review',x,y})
const start=lobby(1,3),finish=review(1,3)
const doors=[lobby(7,3),review(0,3)]
const rooms:Space[]=['lobby','review']
const forward={desk:{x:3,y:4}}
const actors=(layout:Layout)=>Array.from({length:4},(_,i)=>spawn(layout,'lobby',i))

test('W01 · unique props, bounded footprints, boundary walls and paired thresholds',()=>{
  const floor=initial(),items=objects(floor)
  assert.deepEqual(floor,{revision:1,open:true,desk:{x:3,y:3}})
  assert.equal(new Set(items.map(t=>t.id)).size,items.length)
  assert.deepEqual(items.find(o=>o.id==='desk-01'),{...lobby(3,3),id:'desk-01',kind:'desk',w:2,h:1})
  assert.deepEqual(items.filter(o=>o.kind==='door').map(({room,x,y})=>({room,x,y})),doors)
  const occupied=new Set<string>()
  for(const obj of items) {
    assert.ok(obj.w>0 && obj.h>0)
    for(let x=obj.x;x<obj.x+obj.w;x++) for(let y=obj.y;y<obj.y+obj.h;y++) {
      const tile={room:obj.room,x,y},key=JSON.stringify(tile)
      assert.ok(x>=0 && x<8 && y>=0 && y<7 && !occupied.has(key))
      occupied.add(key)
      assert.equal(walkable(floor,tile),obj.kind==='door')
    }
  }
  for(const room of rooms) for(let x=0;x<8;x++) for(let y=0;y<7;y++) {
    if(x===0 || x===7 || y===0 || y===6) {
      assert.equal(walkable(floor,{room,x,y}),y===3 && x===(room==='lobby'?7:0))
    }
  }
  items[1].x=99
  assert.deepEqual(objects(floor).find(o=>o.id==='door-lobby')?.x,7)
})

test('W03 · deterministic shortest detour, ordered door crossing, both occlusion points and return',()=>{
  const floor=initial()
  const route=[start,lobby(2,3),...Array.from({length:5},(_,i)=>lobby(2+i,2)),lobby(6,3),...doors,finish]
  assert.deepEqual(path(floor,start,finish),route)
  assert.deepEqual(path(floor,start,finish),route)
  assert.deepEqual(path(floor,finish,start).filter(t=>t.x===0||t.x===7),[...doors].reverse())
  for(const target of [lobby(3,2),lobby(3,4)]) {
    assert.deepEqual(path(floor,start,target).at(-1),target)
    assert.deepEqual(path(floor,target,start).at(-1),start)
  }
  assert.deepEqual(path(floor,start,start),[start])
  const closed=edit(floor,1,{open:false},[start])
  assert.deepEqual(path(closed,start,finish),[])
  assert.deepEqual(path(closed,finish,start),[])
  assert.deepEqual(path(closed,doors[0],doors[1]),[])
  assert.deepEqual(path(closed,start,doors[0]).at(-1),doors[0])
  assert.deepEqual(path(edit(closed,2,{open:true},[]),start,finish),route)
  const copy=path(floor,start,finish)
  copy[0].x=99
  copy.at(-2)!.x=99
  assert.deepEqual(path(floor,start,finish),route)
})

test('W04 · desk edit reflows geometry after serialization without touching the input or other props',()=>{
  const before=initial(),change=structuredClone(forward)
  const occupied=actors(before)
  const moved=edit(before,1,change,occupied)
  change.desk.x=2
  const after=validateLayout(JSON.parse(JSON.stringify(moved)))
  assert.deepEqual(before,initial())
  assert.deepEqual(after,{revision:2,open:true,...forward})
  assert.deepEqual(objects(before).slice(1),objects(after).slice(1))
  assert.deepEqual(actors(after),occupied)
  for(const x of [3,4]) {
    assert.equal(walkable(after,lobby(x,3)),true)
    assert.equal(walkable(after,lobby(x,4)),false)
  }
  const straight=[...Array.from({length:6},(_,i)=>lobby(i+1,3)),...doors,finish]
  assert.deepEqual(path(after,start,finish),straight)
  for (const layout of [before,after]) {
    const route=path(layout,start,finish)
    for(const tile of occupied.slice(1)) assert.ok(!route.some(t=>t.x===tile.x && t.y===tile.y && t.room===tile.room))
  }
  assert.throws(()=>edit(after,1,{open:false},[]),/stale/)
  assert.throws(()=>edit(before,1,forward,[lobby(4,4)]),/occupied/)
  assert.doesNotThrow(()=>edit(before,1,forward,[review(4,4)]))
})

test('W01/W04 · invalid data, walls, both desk cells, landing and collisions fail closed',()=>{
  const layout=initial()
  for(const value of [null,[],{}, {...layout,open:1},{...layout,revision:0},{...layout,revision:1.1},
    {...layout,revision:Number.MAX_SAFE_INTEGER+1},{...layout,html:'bad'},{...layout,desk:{x:3,y:3,w:5}}]) {
    assert.throws(()=>validateLayout(value))
  }
  for(const [x,y] of [[-1,2],[0,3],[1,0],[6,3],[5,3],[6,4],[7,3],[2,6],[5,5],[2,5],
    [1,5],[Infinity,3],[NaN,1],[1.25,3]]) {
    assert.throws(()=>edit(layout,1,{desk:{x,y}},[]))
  }
  for(const bad of [{open:true},{desk:layout.desk},{open:false,...forward},{x:5,y:4},{revision:9,...forward},
    {desk:{x:'4',y:2}},JSON.parse('{"__proto__":{},"open":false}')]) {
    assert.throws(()=>edit(layout,1,bad as typeof forward,[]))
  }
  const max=Number.MAX_SAFE_INTEGER
  assert.throws(()=>edit({...layout,revision:max},max,forward,[]))
  for(const bad of [null,{},lobby(1,NaN),review(-1,3),lobby(8,3),lobby(1.1,2),lobby(4,3),
    {room:'elsewhere',x:1,y:2}]) {
    assert.equal(walkable(layout,bad as Tile),false)
    assert.deepEqual(path(layout,bad as Tile,finish),[])
    assert.deepEqual(path(layout,start,bad as Tile),[])
  }
  assert.deepEqual(layout,initial())
})

test('W01/W03 · all legal anchors keep both rooms connected and support distinct seats for each floor',()=>{
  let layouts=0
  for(let x=0;x<8;x++) for(let y=0;y<7;y++) {
    let layout:Layout
    try { layout=validateLayout({...initial(),desk:{x,y}}) } catch { continue }
    layouts++
    for(const room of rooms) {
      const n=spawnCapacity(layout,room)
      assert.equal(n,24)
      const seats=Array.from({length:n},(_,i)=>spawn(layout,room,i))
      assert.equal(new Set(seats.map(t=>JSON.stringify(t))).size,n)
      assert.ok(seats.every(t=>t.room===room && walkable(layout,t) && t.x>0 && t.x<7))
      for(let i=0;i<64;i++) assert.deepEqual(spawn(layout,room,i),seats[i%n])
      for(let x=0;x<8;x++) for(let y=0;y<7;y++) {
        const target={room,x,y}
        if (walkable(layout,target)) assert.deepEqual(path(layout,finish,target).at(-1),target)
      }
    }
  }
  assert.equal(layouts,21)
  for(const i of [-1,1.1,64,Infinity]) assert.throws(()=>spawn(initial(),'lobby',i))
  const copy=spawn(initial(),'lobby',0)
  copy.x=99
  assert.deepEqual(spawn(initial(),'lobby',0),start)
})
