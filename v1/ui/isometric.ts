import {person} from '../../web/avatar.ts'
import {objects,type Layout,type Tile,type Thing} from '../world.ts'

export type Actor=Tile & {id:string,tone:number,skin:number,hat:number,step?:number,dir?:number}
export const WIDTH=1536,HEIGHT=976
const W=WIDTH/2,H=HEIGHT/2
const gx=(p:Tile)=>p.x+(p.room==='review'?8:0)
export function project(p:Tile){
  return {x:480+64*(gx(p)-p.y),y:212+32*(gx(p)+p.y)}
}

// Work in two-pixel units. Each opaque span paints its pick ID into the same
// buffer coordinates. Transparent gaps, hats and narrow door posts all count.
type XY=[number,number]
const map=(x:number,y:number,z=0):XY=>[240+32*(x-y),106+16*(x+y)-z]
const ink='#251931',trim='#553045',wood='#a24f39',oak='#db7950',sun='#ffbd71',paper='#ffe5aa'
const colors=new Map<string,number>()
function color(hex:string){
  let c=colors.get(hex)
  if(c===undefined){
    const n=parseInt(hex.slice(1),16)
    c=new Uint32Array(Uint8Array.of(n>>16,n>>8,n,255).buffer)[0]
    colors.set(hex,c)
  }
  return c
}
function mix(a:string,b:string,t:number){
  const channel=(i:number)=>Math.round(parseInt(a.slice(i,i+2),16)*(1-t)+parseInt(b.slice(i,i+2),16)*t)
  return '#'+[1,3,5].map(i=>channel(i).toString(16).padStart(2,'0')).join('')
}
class Pixels {
  data:Uint32Array
  picks:Uint16Array
  ids:string[]
  id=0
  constructor(base?:Pixels){
    this.data=base?base.data.slice():new Uint32Array(W*H)
    this.picks=base?base.picks.slice():new Uint16Array(W*H)
    this.ids=base?base.ids.slice():['']
  }
  restore(base:Pixels){
    this.data.set(base.data)
    this.picks.set(base.picks)
    this.ids=base.ids.slice()
    this.id=0
  }
  tag(id:string){this.id=this.ids.push(id)-1}
  rect(x:number,y:number,w:number,h:number,f:string){
    const l=Math.max(0,Math.round(x)),r=Math.min(W,Math.round(x+w)),b=Math.min(H,Math.round(y+h))
    if(l>=r)return
    const value=color(f)
    for(let j=Math.max(0,Math.round(y));j<b;j++){
      this.data.fill(value,j*W+l,j*W+r)
      this.picks.fill(this.id,j*W+l,j*W+r)
    }
  }
  oval(x:number,y:number,w:number,h:number,f:string){
    for(let j=-h;j<=h;j++){
      const dx=Math.round(w*Math.sqrt(1-(j/(h+.2))**2))
      this.rect(x-dx,y+j,dx*2+1,1,f)
    }
  }
  line(a:XY,b:XY,f:string,d=1){
    const dx=b[0]-a[0],dy=b[1]-a[1],n=Math.max(1,Math.ceil(Math.max(Math.abs(dx),Math.abs(dy))))
    for(let i=0;i<=n;i++)this.rect(a[0]+dx*i/n,a[1]+dy*i/n,d,d,f)
  }
  // Convex faces with a shared half-open edge rule.
  face(points:XY[],fill:string,stroke?:string){
    const ys=points.map(p=>p[1])
    const floor=Math.ceil(Math.max(...ys))
    for(let y=Math.floor(Math.min(...ys));y<floor;y++){
      let l=Infinity,r=-Infinity
      for(let i=0;i<points.length;i++){
        const [x1,y1]=points[i],[x2,y2]=points[(i+1)%points.length]
        if((y1>y+.5)===(y2>y+.5))continue
        const x=x1+(x2-x1)*(y+.5-y1)/(y2-y1)
        l=Math.min(l,x);r=Math.max(r,x)
      }
      if(l<r)this.rect(l,y,r-l,1,fill)
    }
    if(stroke)points.forEach((p,i)=>this.line(p,points[(i+1)%points.length],stroke))
  }
  top(x:number,y:number,w:number,h:number,z:number,fill:string,border?:string){
    this.face([map(x,y,z),map(x+w,y,z),map(x+w,y+h,z),map(x,y+h,z)],fill,border)
  }
  box(x:number,y:number,w:number,h:number,z:number,d:number,top:string,left:string,right:string,edge=ink){
    const a=map(x,y+h,z),b=map(x+w,y+h,z),c=map(x+w,y,z)
    const u=map(x,y+h,z+d),v=map(x+w,y+h,z+d),s=map(x+w,y,z+d)
    this.face([a,b,v,u],left,edge)
    this.face([b,c,s,v],right,edge)
    this.top(x,y,w,h,z+d,top,edge)
  }
}

function skyline(p:Pixels){
  let seed=237
  const rand=(n:number)=>{seed=Math.imul(seed,1664525)+1013904223|0;return (seed>>>0)%n}
  for(let y=0;y<H;y++){
    const f=y<100?mix('#3a306b','#d96a9b',y/100):y<202?mix('#d96a9b','#ffc47c',(y-100)/102):
      y<325?mix('#ffc47c','#a56dad',(y-202)/123):mix('#a56dad','#363565',(y-325)/163)
    p.rect(0,y,W,1,f)
  }
  for(let i=0;i<240;i++){
    const x=rand(W),y=rand(123)
    const c=i%3?'#fba8ae':'#fff0b9'
    p.rect(x,y,1,1,c)
    if(i%12===0){p.rect(x-1,y,3,1,c);p.rect(x,y-2,1,5,c)}
  }
  ;[[54,'#f4888e'],[47,'#ff9e75'],[43,'#ffb870'],[38,'#ffe39d'],[35,'#fff4bf']].forEach(([r,f])=>
    p.oval(618,151,Number(r),Number(r),String(f)))
  for(let i=0;i<39;i++){
    const x=rand(W),y=60+rand(183),width=22+rand(96)
    const c=y>149?'#ffb17c':'#e67d9b'
    for(let j=0;j<12;j++)p.rect(x+rand(width),y-rand(8),10+rand(29),2+rand(4),c)
    p.rect(x+15,y+1,width,2,'#ffcf97')
  }
  for(const [x,y] of [[554,97],[563,103],[575,91],[48,142],[59,138]]){
    p.line([x-3,y],[x,y+2],trim);p.line([x,y+2],[x+3,y],trim)
  }
  for(let layer=0;layer<4;layer++){
    const fronts=['#bc6794','#885487','#493969','#282747']
    const sides=['#a55c94','#604577','#3b305f','#1d1b38']
    for(let x=-15;x<W;x+=11+layer*5+rand(13)){
      const h=195+layer*73+rand(55),w=11+rand(17)+layer*5
      const a=fronts[layer],b=sides[layer]
      p.rect(x,h,w,H-h,a);p.rect(x+w-6,h,6,H-h,b)
      p.rect(x+3,h-5,w-10,6,a)
      p.rect(x+4,h-14,1,11,b);p.rect(x+4,h-15,1,1,'#ffac94')
      p.rect(x,h,w-6,1,layer<2?'#ffad94':'#aa5b8c')
      for(let i=x+2;i<x+w-8;i+=5)for(let j=h+5;j<H;j+=7){
        const light=rand(14)
        p.rect(i,j,3,3,light<9?b:light===9?'#88cbdf':light<12?'#e88096':'#ffd088')
      }
    }
  }
  for(const x of [106,695]){
    const y=x<200?350:272
    p.rect(x,y,26,190,'#42355e');p.rect(x+4,y-10,17,14,trim)
    p.rect(x+9,y-24,7,15,trim);p.rect(x+12,y-50,1,38,ink)
    p.rect(x+11,y-50,3,2,'#ffafa1')
    for(let i=0;i<15;i++)p.rect(x+1,y+i*7,24,2,i%4?'#78609e':'#ffac81')
  }
}

// Brick walls, inset windows, transoms and hanging bulbs follow the same projection as the floor.
function wall(p:Pixels,count:number,left:boolean){
  const at=(u:number,z:number)=>left?map(-.5,u/32-.5,z):map(u/32-.5,-.5,z)
  const panel=(u:number,z:number,w:number,h:number,f:string,edge?:string)=>
    p.face([at(u,z),at(u+w,z),at(u+w,z+h),at(u,z+h)],f,edge)
  const width=count*32
  panel(0,0,width,77,trim,ink)
  for(let j=0;j<13;j++)for(let u=j%2?-8:0;u<width;u+=16){
    const cols=left?['#9e4d47','#be6049','#b45544','#91424a']:['#763d49','#954348','#8b4449','#a94e44']
    const l=Math.max(0,u)
    panel(l,j*6,Math.min(u+15,width)-l,5,cols[(j+Math.floor(u/16)+1)%4])
  }
  for(let i=0;i<count;i+=2){
    if((left&&i===6)||(!left&&[0,6,8,14].includes(i)))continue
    const u=i*32+5
    panel(u-2,12,58,58,wood,ink);panel(u,14,54,54,ink)
    for(let z=0;z<48;z++)panel(u+2,17+z,50,1,mix('#ffce7f','#e682ac',z/48))
    for(let x=3;x<50;x+=5){
      const height=(x*13+i*31)%14+3
      panel(u+x,17,5,height,'#8a5077')
      panel(u+x+2,17+height-3,1,2,'#ffd67e')
    }
    panel(u+2,44,50,2,trim)
    for(const x of [16,34])panel(u+x,16,2,50,ink)
    panel(u-3,10,60,3,oak,ink);panel(u-3,13,60,1,sun)
  }
  panel(0,0,width,6,wood,ink);panel(0,5,width,1,sun)
  panel(0,74,width,4,ink);panel(0,78,width,2,'#ce7553')
  for(let u=0;u<width;u+=4){
    const sag=(v:number)=>71-5*Math.sin(Math.PI*(v%64)/64)
    p.line(at(u,sag(u)),at(u+4,sag(u+4)),ink)
    if(u%12===4){
      const [x,y]=at(u,sag(u)-3)
      p.rect(x-1,y-4,2,4,ink);p.oval(x,y,2,2,'#ef8549');p.oval(x,y,1,1,'#fff6aa')
    }
  }
  if(!left){
    // A pair of individually framed geometric prints on the review wall.
    for(const u of [261,285]){
      panel(u,23,21,31,wood,ink)
      panel(u+1,24,19,29,paper)
      panel(u+3,26,15,25,u<280?'#835078':'#35647b')
      const [x,y]=at(u+11,43)
      p.oval(x,y,4,4,u<280?'#ffbd61':'#93ffda')
      p.face([at(u+3,27),at(u+9,37),at(u+17,27)],'#213754')
      p.face([at(u+8,27),at(u+14,34),at(u+18,27)],'#d67250')
    }
  }
  for(let u=0;u<=width;u+=32){
    const [x,y]=at(u,80)
    for(let j=0;j<4;j++){
      const len=4+(u*17+j*11)%17
      const dx=x-5+j*4,dy=y+(left?-1:1)*(j-2)*2
      p.rect(dx,dy,1,len,'#193534')
      for(let d=0;d<len;d+=4){
        const side=d%8===0?1:-1
        const tx=dx+side*2,ty=dy+d
        p.oval(tx,ty,3,3,'#1b3830')
        p.oval(tx,ty-1,2,2,d%8?'#336142':'#488145')
        p.rect(tx-1,ty-3,2,1,d<4?'#f3c960':'#9ebe51')
      }
    }
  }
}

function terrain(){
  const p=new Pixels()
  skyline(p)
  p.box(-.5,-.5,16,7,-19,18,trim,wood,'#60334a')
  for(const z of [-18,-15,-6]){
    p.line(map(-.5,6.5,z),map(15.5,6.5,z),z===-15?oak:ink,2)
    p.line(map(15.5,6.5,z),map(15.5,-.5,z),z===-15?'#9e5350':ink,2)
  }
  p.tag('lobby')
  wall(p,7,true)
  wall(p,16,false)
  for(let x=0;x<16;x++){
    p.tag(x<8?'lobby':'review')
    for(let y=0;y<7;y++){
      const a=x-.5,b=y-.5
      for(let j=0;j<4;j++){
        const warm=(x+y+j)%4
        const palette=x<8?['#d57d4b','#e48e56','#dc824e','#e69155']:['#bc6948','#cc754a','#d77e4f','#c57049']
        const tint=x<8&&x+y<6&&y>0&&j!==0?'#ffb862':palette[warm]
        const u=a,v=b+j/4
        p.top(u,v,1,.25,0,tint)
        p.line(map(u,v),map(u+1,v),'#aa543f')
        const start=((j*7+x*5+y*3)%11)/18
        p.line(map(u+start,v+.12),map(u+start+.24,v+.12),j%2?'#c86b46':'#eea362')
      }
      p.line(map(a,b),map(a,b+1),'#984736')
    }
  }
  for(const x of [0,8]){
    p.tag(x?'review':'lobby')
    const colors=x?['#1d5364','#34837f','#276570']:['#993749','#cc5742','#b94a43']
    for(const [i,k] of [0,.06,.14,.19].entries())p.top(x+1.4+k,1.4+k,4.7-2*k,3.35-2*k,1,
      i%2?colors[1]:colors[0],i%2?paper:trim)
    for(let i=0;i<8;i++)for(let j=0;j<5;j++){
      const a=x+1.88+i*.53,b=1.86+j*.56
      p.top(a,b,.09,.09,2,i%2?sun:colors[0])
    }
  }
  return p
}
function plant(p:Pixels,x:number,y:number,size=1){
  const pot='#a74243'
  p.oval(x,y-2*size,7*size,3*size,ink)
  p.rect(x-7*size,y-11*size,14*size,10*size,ink)
  p.rect(x-6*size,y-10*size,12*size,9*size,pot)
  p.rect(x-5*size,y-8*size,3*size,7*size,oak)
  p.oval(x,y-11*size,8*size,3*size,ink)
  p.oval(x,y-11*size,7*size,2*size,sun)
  p.oval(x,y-12*size,6*size,2*size,trim)
  for(let i=0;i<13;i++){
    const a=i*2.4,r=4+(i*19)%10
    const tip:XY=[x+Math.round(Math.cos(a)*r*size),y-size*(22+Math.round(Math.sin(a)*r))]
    p.line([x,y-12*size],tip,'#28644a',size)
    p.oval(...tip,size*4,size*5,'#193c39')
    p.oval(tip[0],tip[1]-1,size*3,size*4,i%2?'#4c9d4f':'#34774e')
    p.rect(tip[0]-size*2,tip[1]-size*3,size*2,size*2,'#b6c94b')
  }
}

function desk(p:Pixels,x:number,y:number,meeting:boolean){
  const a=x-.46,b=y-.46
  for(const i of [.04,1.72])for(const j of [.04,.7])
    p.box(a+i,b+j,.13,.14,0,17,oak,wood,trim)
  p.box(a+.24,b+.08,1.44,.45,3,14,wood,'#9c4538','#743149')
  p.box(a,b,1.92,.92,17,4,'#fab464',wood,trim)
  for(let j=1;j<6;j++)p.line(map(a,b+j*.15,21),map(a+1.92,b+j*.15,21),'#e29053')
  p.line(map(a,b+.9,21),map(a+1.9,b+.9,21),paper)
  if(meeting){
    for(const dx of [0,.77]){
      p.top(a+.38+dx,b+.26,.46,.45,22,paper,trim)
      for(let j=0;j<3;j++)p.line(map(a+.46+dx,b+.34+j*.11,22),map(a+.74+dx,b+.34+j*.11,22),'#b45750')
    }
    p.box(a+.1,b+.2,.19,.19,21,6,'#80cace','#36869a','#315978')
    p.box(a+1.6,b+.55,.17,.17,21,7,paper,oak,wood)
    return
  }
  const tx=a+.23,ty=b+.16
  p.box(tx+.35,ty,.32,.21,21,9,trim,trim,ink)
  const screen=(u:number,v:number,w:number,h:number,f:string,border?:string)=>{
    const point=(dx:number,dz:number):XY=>map(tx+dx/32,ty,29+dz)
    p.face([point(u,v),point(u+w,v),point(u+w,v+h),point(u,v+h)],f,border)
  }
  screen(0,0,34,21,'#4c3e61',ink)
  screen(2,2,30,17,'#252843',ink)
  for(let i=0;i<5;i++){
    screen(5+i%2*4,5+i*2.55,8+(i*7)%10,1.25,['#95ecd6','#f28667',paper][i%3])
  }
  p.box(a+.43,b+.52,.87,.24,21,1,'#e0c6a4',trim,ink)
  for(let i=0;i<7;i++)p.top(a+.48+i*.11,b+.58,.06,.10,22,trim)
  const [px,py]=map(a+1.52,b+.29,22)
  plant(p,px,py,.65)
}

function furniture(p:Pixels,o:Thing){
  const x=gx(o),y=o.y,a=x-.45,b=y-.45,r=o.room==='review'
  const [px,py]=map(x,y)
  switch(o.kind){
    case 'desk':case 'table':desk(p,x,y,o.kind==='table');break
    case 'plant':plant(p,px,py,1.55);break
    case 'lamp':
      p.oval(px,py,10,4,ink);p.oval(px,py-1,7,3,wood)
      p.rect(px-2,py-38,5,38,ink);p.rect(px-1,py-38,2,38,sun)
      p.face([[px-12,py-32],[px-8,py-49],[px+8,py-49],[px+12,py-32]],'#ffcd68',ink)
      p.oval(px,py-32,12,4,ink);p.oval(px,py-33,11,3,'#fff5b8')
      p.oval(px,py-49,8,2,wood);p.oval(px,py-49,6,1,paper)
      for(let i=-7;i<=7;i+=3)p.line([px+i,py-47],[px+1.24*i,py-36],i<0?'#ffeba2':'#dfa856')
      p.rect(px-6,py-47,3,11,'#ffec8a')
      p.rect(px+7,py-31,1,11,trim);p.rect(px+6,py-20,3,3,sun)
      p.oval(px,py-31,3,2,'#fff9cc')
      p.oval(px,py-3,5,1,'#ffd784')
      break
    case 'chair':
      for(const u of [.12,.64])for(const v of [.12,.64])p.box(a+u,b+v,.08,.08,0,9,trim,wood,trim)
      p.box(a+.08,b+.08,.7,.7,9,5,'#8ecbb3','#428479','#364c60')
      p.box(a+.08,b+.06,.7,.13,13,19,'#74c5a0','#477b73','#314054')
      p.line(map(a+.2,b+.2,29),map(a+.6,b+.2,29),'#7dd3ac')
      break
    case 'sofa':{
      const light=r?'#c396cd':'#ff965b',mid=r?'#865292':'#d75e43',dark=r?'#5d346c':'#873741'
      p.box(a,b,1.93,.94,1,11,mid,dark,trim)
      p.box(a,b,1.93,.22,11,17,light,mid,dark)
      for(const dx of [.16,.96]){
        p.box(a+dx,b+.26,.8,.69,11,3,light,mid,dark)
        p.line(map(a+dx+.04,b+.24,23),map(a+dx+.71,b+.24,23),light)
        p.line(map(a+dx+.04,b+.93,14),map(a+dx+.71,b+.93,14),r?'#edc8db':'#ffc681')
        p.line(map(a+dx+.04,b+.24,15),map(a+dx+.04,b+.24,26),dark)
        for(const dz of [17,21])p.oval(...map(a+dx+.4,b+.24,dz),1,1,dark)
      }
      for(const dx of [0,1.76])p.box(a+dx,b,.17,.96,10,10,light,mid,dark)
      p.box(a+.26,b+.25,.39,.15,14,11,paper,'#ffc46c',wood)
      p.line(map(a+.32,b+.4,17),map(a+.55,b+.4,17),wood)
      p.line(map(a+.32,b+.4,21),map(a+.55,b+.4,21),wood)
      p.top(a+1.28,b+.25,.38,.73,15,'#4ea095',ink)
      for(let j=0;j<3;j++)p.line(map(a+1.32+j*.11,b+.41,15),map(a+1.32+j*.11,b+.94,15),'#b5e8bc')
      break
    }
    case 'shelf':{
      p.box(a,b,1.92,.59,0,49,oak,'#623345',trim)
      for(let row=0;row<3;row++){
        const z=4+15*row
        p.box(a,b+.43,1.9,.38,z-3,2,oak,wood,trim)
        for(let j=0;j<13;j++){
          const u=a+.06+j*.14,h=8+(row*13+j*7)%6
          const col=[sun,'#bb4861','#468786','#5573ae','#a55649',paper][(row+j)%6]
          const bottom=map(u,b+.73,z),far=map(u+.12,b+.73,z)
          p.face([bottom,far,map(u+.12,b+.73,z+h),map(u,b+.73,z+h)],col,ink)
          p.line(map(u+.02,b+.74,z+3),map(u+.08,b+.74,z+3),paper)
          p.line(map(u+.03,b+.74,z+h-2),map(u+.08,b+.74,z+h-2),sun)
        }
      }
      const [xx,yy]=map(a+1.5,b+.2,49)
      plant(p,xx,yy,.7)
      break
    }
  }
}

function divider(p:Pixels,open:boolean){
  p.tag('door-lobby')
  // A taller rear screen and a cut-away front rail meet at the threshold.
  p.box(7.42,-.5,.16,3,0,48,oak,wood,trim)
  for(let y=0;y<3;y++){
    p.box(7.4,y-.5,.2,.12,0,50,sun,wood,trim)
    const [x1,y1]=map(7.41,y-.24,12),[x2,y2]=map(7.41,y+.24,39)
    p.face([[x1,y1],[x2,y2+27],[x2,y2],[x1,y1-27]],'#45717d',ink)
    p.line([x1,y1-19],[x2,y2+8],paper)
  }
  p.box(7.4,2.45,.2,.12,0,58,sun,wood,trim)
  if(!open){
    p.box(7.42,2.56,.14,.9,0,54,wood,'#923448',trim)
    const [x,y]=map(7.42,3.15,25)
    p.oval(x,y,3,3,ink);p.oval(x,y,2,2,sun)
  }
  p.box(7.41,2.4,.18,1.2,54,5,sun,wood,trim)
  const [x,y]=map(7.4,3,57)
  p.rect(x-5,y-3,11,7,ink)
  p.rect(x-4,y-2,9,5,open?'#9fffb3':'#ff705d')
}

function rail(p:Pixels){
  p.tag('door-review')
  p.box(7.4,3.43,.2,.13,0,58,sun,wood,trim)
  p.box(7.42,3.56,.16,2.93,0,11,oak,wood,trim)
  for(const j of [4,5,6]){
    const [x,y]=map(7.5,j,11)
    p.oval(x,y-1,9,3,'#234b3d')
    for(let i=0;i<6;i++)p.oval(x-8+i*3,y-(i*37)%7,3,4,i%2?'#4e8650':'#99ac4b')
  }
}

// The original avatar painter uses only integer fills and affine scale/translation.
// Capture its exact silhouette in the same raster as the room and pick map.
function avatar(p:Pixels,a:Actor){
  p.tag(a.id)
  const at=project(a)
  let tx=0,ty=0,sx=1,sy=1
  const ctx={
    fillStyle:ink,
    save(){},restore(){},
    translate(x:number,y:number){tx+=x*sx;ty+=y*sy},
    scale(x:number,y:number){sx*=x;sy*=y},
    fillRect(x:number,y:number,w:number,h:number){
      p.rect((tx+(sx<0?x+w:x)*sx)/2,(ty+y*sy)/2,w*Math.abs(sx)/2,h*sy/2,this.fillStyle)
    }
  }
  person(ctx as unknown as CanvasRenderingContext2D,a,at.x,at.y,3,a.dir===-1?-1:1,a.step??0)
}

let base:Pixels|undefined
// Reuse the large image buffers during a walk. Once the view drops its layout
// the old frame and identity list are eligible for collection.
const frames=new WeakMap<Layout,{key:string,frame:Pixels}>()
const buffers=new WeakMap<CanvasRenderingContext2D,ImageData>()
function compose(layout:Layout,actors:Actor[],selected?:string){
  const key=JSON.stringify([layout,actors,selected])
  const recent=frames.get(layout)
  if(recent?.key===key)return recent.frame
  base??=terrain()
  const p=recent?.frame??new Pixels(base)
  if(recent)p.restore(base)
  const layers:{depth:number,paint:()=>void}[]=[]
  for(const o of objects(layout)){
    const u=gx(o),v=o.y
    p.tag(o.id)
    if(o.kind==='door'){
      p.top(u-.5,v-.5,1,1,0,layout.open?'#70bca0':'#bd4940',trim)
      p.top(u-.25,v-.25,.5,.5,0,layout.open?'#c7e592':'#ff8b63')
      continue
    }
    if(o.kind==='lamp'){
      const [x,y]=map(u,v)
      for(const [i,t] of ['#de8753','#ee9d57','#ffb660'].entries()){
        p.oval(x,y,22-i*6,10-i*3,t)
      }
    }else{
      p.top(u-.36,v-.31,o.w-.03,o.h-.01,0,'#9f4e3b')
      p.top(u-.34,v-.32,o.w-.14,o.h-.1,0,'#76394a')
    }
    layers.push({depth:u+v+(o.w+o.h-2)/2,paint:()=>{p.tag(o.id);furniture(p,o)}})
  }
  layers.push({depth:layout.open?9.96:10.5,paint:()=>divider(p,layout.open)},{depth:11.05,paint:()=>rail(p)})
  for(const a of actors){
    p.tag(a.id)
    const [u,v]=map(gx(a),a.y)
    p.oval(u,v,15,5,'#73394a')
    if(selected===a.id){p.oval(u,v,16,6,'#fff8ad');p.oval(u,v,13,4,'#744556')}
    layers.push({depth:gx(a)+a.y,paint:()=>avatar(p,a)})
  }
  layers.sort((a,b)=>a.depth-b.depth)
  for(const layer of layers)layer.paint()
  frames.set(layout,{key,frame:p})
  return p
}

export function render(ctx:CanvasRenderingContext2D,layout:Layout,actors:Actor[],selected?:string){
  const p=compose(layout,actors,selected)
  let image=buffers.get(ctx)
  if(!image){
    image=ctx.createImageData(WIDTH,HEIGHT)
    buffers.set(ctx,image)
  }
  const out=new Uint32Array(image.data.buffer,image.data.byteOffset,WIDTH*HEIGHT)
  for(let y=0;y<H;y++){
    const i=y*WIDTH*2
    for(let x=0;x<W;x++)out[i+x*2]=out[i+x*2+1]=p.data[y*W+x]
    out.copyWithin(i+WIDTH,i,i+WIDTH)
  }
  ctx.putImageData(image,0,0)
}

export function hit(layout:Layout,actors:Actor[],x:number,y:number):string|undefined{
  if(x<0||y<0||x>=WIDTH||y>=HEIGHT)return
  const p=compose(layout,actors)
  return p.ids[p.picks[Math.floor(y/2)*W+Math.floor(x/2)]]||undefined
}
