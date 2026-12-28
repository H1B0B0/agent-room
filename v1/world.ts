// Pure room geometry. All coordinates are local to a room. The renderer owns
// projection, sprite layers and drawing order. No user-defined artwork or code.
export type Space = 'lobby'|'review'
type Point = {x:number,y:number}
export type Tile = Point & {room:Space}
export type Layout = {revision:number,open:boolean,desk:Point}
export type Thing = Tile & {
  id:string,kind:'desk'|'table'|'plant'|'shelf'|'lamp'|'chair'|'door'|'sofa',w:number,h:number
}
type Change = {open:boolean}|{desk:Point}

const width=8,height=7
const thresholds:Record<Space,Tile>={
  lobby:{room:'lobby',x:7,y:3},
  review:{room:'review',x:0,y:3}
}
function prop(room:Space,id:string,kind:Thing['kind'],x:number,y:number,w=1):Thing {
  return {room,id,kind,x,y,w,h:1}
}
const fixed=[
  prop('lobby','door-lobby','door',thresholds.lobby.x,thresholds.lobby.y),
  prop('lobby','shelf-01','shelf',1,0,2),
  prop('lobby','plant-01','plant',0,1),
  prop('lobby','lamp-01','lamp',6,0),
  prop('lobby','chair-01','chair',6,5),
  prop('lobby','sofa-01','sofa',1,5,2),
  prop('review','door-review','door',thresholds.review.x,thresholds.review.y),
  prop('review','table-01','table',3,2,2),
  prop('review','chair-02','chair',4,1),
  prop('review','plant-02','plant',0,5),
  prop('review','shelf-02','shelf',5,0,2),
  prop('review','sofa-02','sofa',5,5,2),
  prop('review','lamp-02','lamp',7,1)
] as const

export function initial():Layout {
  return {revision:1,open:true,desk:{x:3,y:3}}
}

function same(a:Tile,b:Tile) { return a.room===b.room && a.x===b.x && a.y===b.y }
function interior(t:Tile) { return t.x>0 && t.x<width-1 && t.y>0 && t.y<height-1 }
function landing(t:Tile) { return t.y===3 && t.x===(t.room==='lobby'?6:1) }
function threshold(t:Tile) { return same(t,thresholds[t.room]) }
function contains(o:Thing,t:Tile) {
  return o.room===t.room && t.x>=o.x && t.x<o.x+o.w && t.y>=o.y && t.y<o.y+o.h
}
function occupiedByProp(t:Tile) {
  return fixed.some(o=>o.kind!=='door' && contains(o,t))
}
function desk(layout:Layout) {
  return prop('lobby','desk-01','desk',layout.desk.x,layout.desk.y,2)
}

function requireWorld(ok:unknown,message:string):asserts ok {
  if (!ok) throw Error('World: '+message)
}
function shape(v:unknown,keys:string[]):v is Record<string,unknown> {
  return !!v && typeof v==='object' && !Array.isArray(v) &&
    [null,Object.prototype].includes(Object.getPrototypeOf(v)) &&
    Object.keys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k))
}

export function validateLayout(value:unknown):Layout {
  requireWorld(shape(value,['revision','open','desk']),'unknown layout fields')
  const {revision,open,desk:point}=value
  requireWorld(typeof revision==='number' && Number.isSafeInteger(revision) && revision>0,'invalid revision')
  requireWorld(typeof open==='boolean','invalid door state')
  requireWorld(shape(point,['x','y']),'invalid anchor')
  const {x,y}=point
  requireWorld(typeof x==='number' && typeof y==='number' && Number.isInteger(x) && Number.isInteger(y),'invalid anchor')
  const result={revision,open,desk:{x,y}}
  const footprint=desk(result)
  for (let dx=0;dx<footprint.w;dx++) {
    const t:Tile={room:'lobby',x:x+dx,y}
    requireWorld(interior(t) && !landing(t) && !occupiedByProp(t),'desk obstructs wall, door or furniture')
  }
  return result
}

export function objects(layout:Layout):Thing[] {
  return [desk(layout),...fixed.map(o=>({...o}))]
}

// Each doorway is a threshold that can be approached from its own side.
// Closing the passage removes only the crossing, so nobody is displaced.
export function walkable(layout:Layout,t:Tile):boolean {
  if (!t || (t.room!=='lobby' && t.room!=='review') || !Number.isInteger(t.x) || !Number.isInteger(t.y)) return false
  return threshold(t) || (interior(t) && !occupiedByProp(t) && !contains(desk(layout),t))
}

function index(t:Tile) { return (t.room==='lobby'?0:width*height)+t.y*width+t.x }
const steps=[[1,0],[-1,0],[0,-1],[0,1]] as const

/** Shortest path, including both endpoints. Stable tie order on every client.
 * Actors do not move other actors and are not static furniture. */
export function path(layout:Layout,from:Tile,to:Tile):Tile[] {
  if (!walkable(layout,from) || !walkable(layout,to)) return []
  const queue:Tile[]=[{room:from.room,x:from.x,y:from.y}]
  const previous=new Map<number,Tile|null>([[index(from),null]])
  for (let i=0;i<queue.length;i++) {
    const here=queue[i]
    if (same(here,to)) {
      const route:Tile[]=[]
      for (let at:Tile|null=here;at!==null;at=previous.get(index(at))!) route.push(at)
      return route.reverse()
    }
    const candidates:Tile[]=steps.map(([dx,dy])=>({room:here.room,x:here.x+dx,y:here.y+dy}))
    if (layout.open && threshold(here)) {
      candidates.push({...thresholds[here.room==='lobby'?'review':'lobby']})
    }
    for (const next of candidates) {
      if (!walkable(layout,next) || previous.has(index(next))) continue
      previous.set(index(next),here)
      queue.push(next)
    }
  }
  return []
}

// Keep normal seats stable. The original two desk tiles fill vacancies if
// the desk moves, without shifting every later roster member by one slot.
const preferred:Record<Space,number[][]>={
  lobby:[[1,3],[3,5],[4,1],[5,4]],
  review:[[5,3],[4,4],[2,2],[3,3]]
}
function seats(room:Space) {
  const result:Tile[]=preferred[room].map(([x,y])=>({room,x,y}))
  const original=initial()
  for(let y=1;y<height-1;y++) for(let x=1;x<width-1;x++) {
    const t={room,x,y}
    if (walkable(original,t) && !landing(t) && !result.some(slot=>same(slot,t))) result.push(t)
  }
  return result
}
const slots={lobby:seats('lobby'),review:seats('review')}

export function spawnCapacity(_layout:Layout,room:Space) {
  requireWorld(room==='lobby' || room==='review','unknown room')
  return slots[room].length
}

/** The index is zero-based within a room. Additional floors reuse coordinates. */
export function spawn(layout:Layout,room:Space,index:number):Tile {
  requireWorld(Number.isSafeInteger(index) && index>=0 && index<64,'invalid roster index')
  const i=index%spawnCapacity(layout,room)
  const tile=slots[room][i]
  if (walkable(layout,tile)) return {...tile}
  const vacancies=slots[room].slice(0,i).filter(t=>!walkable(layout,t)).length
  const original=desk(initial())
  const reserve:Tile[]=[]
  for (let dx=0;dx<original.w;dx++) {
    const t={room,x:original.x+dx,y:original.y}
    if (walkable(layout,t)) reserve.push(t)
  }
  requireWorld(reserve[vacancies],'inconsistent seating')
  return reserve[vacancies]
}

/** Pure compare-and-swap. Authentication and persistence are the owner's responsibility. */
export function edit(layout:Layout,revision:number,change:Change,occupied:Tile[]):Layout {
  const base=validateLayout(layout)
  requireWorld(revision===base.revision,'stale revision')
  requireWorld(shape(change,['open']) || shape(change,['desk']),'send one change')
  const next=validateLayout({...base,...change,revision:revision+1})
  requireWorld(next.open!==base.open || next.desk.x!==base.desk.x || next.desk.y!==base.desk.y,'unchanged layout')
  requireWorld(Array.isArray(occupied) && occupied.every(t=>walkable(next,t)),'occupied tile')
  return next
}
