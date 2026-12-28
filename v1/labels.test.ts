import test from 'node:test'
import assert from 'node:assert/strict'
import {arrangeTags} from './ui/floor.ts'
import {project,hit,WIDTH,HEIGHT,type Actor} from './ui/isometric.ts'
import {initial,walkable,type Tile} from './world.ts'

const actors:Actor[]=['Codex','Claude','Dot-A','Dot-B'].map((id,i)=>({
  room:'lobby',x:[3,3,4,5][i],y:[2,5,1,4][i],id,tone:i,skin:i,hat:i===0?4:i
}))
type Box={left:number,top:number,width:number,height:number}
const overlaps=(a:Box,b:Box)=>a.left<b.left+b.width&&b.left<a.left+a.width&&
  a.top<b.top+b.height&&b.top<a.top+a.height
const inside=(b:Box,x:number,y:number)=>x>=b.left&&y>=b.top&&x<b.left+b.width&&y<b.top+b.height

function checkLayout(group:Actor[],width:number,long=false){
  const scale=width/WIDTH,height=HEIGHT*scale
  const tags=group.map((a,i)=>{
    const {x,y}=project(a)
    return {id:a.id,x:x*scale,y:y*scale,width:long?Math.ceil(width*.20):[43,49,43,43][i],height:long?24:19}
  })
  const {names,bubble}=arrangeTags(width,height,tags,{id:'Dot-B',width:Math.ceil(width*.37),height:46})
  assert.equal(names.size,group.length)
  assert.ok(bubble)
  const boxes=[...names.values(),bubble]
  for(const [i,b] of boxes.entries()){
    assert.ok(b.left>=0&&b.top>=0&&b.left+b.width<=width&&b.top+b.height<=height)
    for(const other of boxes.slice(i+1))assert.ok(!overlaps(b,other))
    for(const a of tags){
      const sprite={left:a.x-36*scale,top:a.y-96*scale,width:72*scale,height:96*scale}
      assert.ok(!overlaps(b,sprite),'hidden avatar '+a.id+' at '+width+'px')
    }
  }
  return boxes
}

test('RC3 overlap at the Dot-B face is reproduced, then avoided in fit, zoom and fit again',()=>{
  const p=project(actors[0])
  assert.equal(hit(initial(),actors,544,436),'Dot-B')
  const old={left:p.x*390/WIDTH-21.5,top:(p.y+8)*390/WIDTH,width:43,height:19}
  assert.ok(inside(old,544*390/WIDTH,436*390/WIDTH))
  for(const width of [390,780,390]){
    const boxes=checkLayout(actors,width)
    for(let x=541;x<=547;x++)for(let y=433;y<=439;y++){
      assert.equal(hit(initial(),actors,x,y),'Dot-B')
      assert.ok(!boxes.some(b=>inside(b,x*width/WIDTH,y*width/WIDTH)))
    }
  }
})

test('Four long labels and a bubble stay clear of every legal destination and of each other',()=>{
  for(const room of ['lobby','review'] as const)for(let y=0;y<7;y++)for(let x=0;x<8;x++){
    const tile:Tile={room,x,y}
    if(!walkable(initial(),tile))continue
    const group=[{...actors[0],...tile},...actors.slice(1)]
    for(const w of [320,390,780,1040])checkLayout(group,w,true)
  }
})
