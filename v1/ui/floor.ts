// Geometry and presence are separate. A page never moves someone to a free tile.
import {initial,path,spawn,walkable,type Tile,type Layout} from '../world.ts'
import {appearance,profile,locationOf,type Snapshot,type Member} from './model.ts'
import {WIDTH,HEIGHT,type Actor} from './isometric.ts'

export type Pose=Actor & {moveId?:string}
export const physical=(room:string)=>room==='lobby'||room==='review'
export function pose(s:Snapshot,m:Member):Pose|undefined{
  const room=locationOf(s,m)
  if(room!=='lobby'&&room!=='review')return
  const p=profile(s,m),layout=s.layout??initial()
  const position:Tile=typeof p.x==='number'&&typeof p.y==='number'?{room,x:p.x,y:p.y}:
    spawn(layout,room,s.members.findIndex(v=>v.id===m.id)%4)
  if(!walkable(layout,position))return
  return {...position,id:m.id,...appearance(m.id,p),moveId:p.moveId}
}

export function pages(s:Snapshot){
  const floors:{people:Member[],points:Pose[]}[]=[{people:[],points:[]}]
  for(const m of s.members){
    if(!m.online)continue
    const point=pose(s,m)
    if(!point)continue
    // Coincident final destinations must stay exact. Split them across views.
    let page=floors.find(f=>f.points.length<4&&!f.points.some(o=>
      point.room===o.room&&point.x===o.x&&point.y===o.y))
    if(!page){page={people:[],points:[]};floors.push(page)}
    page.people.push(m)
    page.points.push(point)
  }
  return floors
}
export type Frame={actors:Pose[],running:boolean}
type Route={point:Pose,steps:Tile[],duration:number}
export function transition(layout:Layout,previous:Pose[],next:Pose[],animate:boolean){
  const routes:Route[]=next.map(point=>{
    const prior=previous.find(p=>p.id===point.id)
    const steps=animate&&prior&&point.moveId&&point.moveId!==prior.moveId?
      path(layout,prior,point):[]
    return {point,steps,duration:steps.length>1?Math.min(1550,(steps.length-1)*165):0}
  })
  return (elapsed:number):Frame=>{
    let running=false
    const actors=routes.map(({steps,duration,point})=>{
      if(!duration||elapsed>=duration)return point
      running=true
      const t=Math.max(0,elapsed)/duration
      const d=(steps.length-1)*t
      const index=Math.min(steps.length-2,Math.floor(d)),u=d-index
      const a=steps[index],b=steps[index+1]
      const dx=b.x-a.x+(a.room===b.room?0:a.room==='lobby'?8:-8)
      const dy=b.y-a.y
      return {...point,room:a.room,x:a.x+u*dx,y:a.y+u*dy,
        dir:dx-dy>=0?1:-1,step:Math.sin(d*Math.PI*2)}
    })
    return {actors,running}
  }
}

// Coordinates in CSS pixels. The artwork scales with the canvas, but names
// have a readable minimum font size. Keep the projection anchor independent
// from the offset of its button so that a resize never moves an agent.
type Rect={left:number,top:number,width:number,height:number}
type Tag={id:string,x:number,y:number,width:number,height:number}
const clamp=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,v))
export function arrangeTags(width:number,height:number,tags:Tag[],speech?:{id:string,width:number,height:number}){
  const used:Rect[]=tags.map(({x,y})=>({
    // Largest hat, either facing direction, step, and pixel-rounding margin.
    left:x-40*width/WIDTH,top:y-100*height/HEIGHT,width:80*width/WIDTH,height:102*height/HEIGHT
  }))
  const clear=(r:Rect)=>used.every(b=>r.left>=b.left+b.width+2||r.left+r.width+2<=b.left||
    r.top>=b.top+b.height+2||r.top+r.height+2<=b.top)
  function fit(target:Tag,aboveFirst:boolean){
    const {x,y,width:w}=target,h=target.height+2 // include the bottom shadow
    const center=clamp(x-w/2,2,width-w-2)
    const foot=y+Math.max(3,8*height/HEIGHT)
    const head=y-100*height/HEIGHT-h-3
    const primary=aboveFirst?head:foot,alternate=aboveFirst?foot:head
    const make=(left:number,top:number):Rect=>({left,top,width:w,height:h})
    for(const top of [primary,alternate]){
      const r=make(center,top)
      if(top>=2&&top+h<=height-2&&clear(r))return r
    }
    // A free rectangle can touch the edge of another rectangle or the board.
    // Find the closest such placement for tight groups, with stable tie order.
    const xs=[center,2,width-w-2],ys=[primary,alternate,y-h/2,2,height-h-2]
    for(const b of used){
      xs.push(b.left-w-3,b.left+b.width+3)
      ys.push(b.top-h-3,b.top+b.height+3)
    }
    let best:Rect|undefined,score=Infinity
    for(const top of ys)for(const left of xs){
      if(top<2||left<2||top+h>height-2||left+w>width-2)continue
      const cost=(left-center)**2+Math.min((top-primary)**2,(top-alternate)**2+64)
      if(cost>=score)continue
      const r=make(left,top)
      if(clear(r)){best=r;score=cost}
    }
    return best
  }
  const names=new Map<string,Rect>()
  for(const t of tags){
    const box=fit(t,false)
    if(box){names.set(t.id,box);used.push(box)}
  }
  const speaker=speech&&tags.find(t=>t.id===speech.id)
  const bubble=speaker&&speech?fit({...speaker,...speech},true):undefined
  return {names,bubble}
}
