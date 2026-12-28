import type {Layout} from '../world.ts'
import type {Manifest} from '../../plugin-sdk.ts'
export type Member={id:string,name:string,owner:string,client:string,role:string,online:boolean,profile?:Profile}
export type Profile={x?:number,y?:number,revision?:number,moveId?:string,status?:string,work?:string,intent?:string,load?:number,skills?:string[],avatar?:string,accessory?:string,desk?:string,room?:string,since?:number,at?:number}
export type Message={seq:number,id:string,kind:string,from:string,to:string[],scope:string,text:string,at:number,parent?:string,
  data?:{digest?:string,type?:string,payload?:Record<string,string|number|boolean>,room?:string,name?:string},receipts?:Record<string,string>}
type Item={id:string,from:string,to:string[],text:string,at:number}
export type Plugin={peer:string,digest:string,manifest:Manifest,send:boolean,receive:boolean,compatible:boolean}
export type Snapshot={layout?:Layout,me:string,room:string,revision:number,members:Member[],messages:Message[],more:boolean,
  olderWork?:boolean,truncatedReviews?:boolean,olderRooms?:boolean,profiles?:Record<string,Profile>,rooms?:{id:string,name:string,from:string,at:number}[],
  meetings?:(Item&{room?:string,joined:string[],declined:string[],closed:boolean})[],
  plans?:(Item&{reviews:Record<string,string>,decision?:string})[],
  requests?:(Item&{priority:string,type:string,state:string,evidence?:string,branch?:string,commit?:string,expected?:string,constraints?:string})[],plugins?:Plugin[]}

export const profile=(s:Snapshot,m:Member):Profile=>s.profiles?.[m.id]??m.profile??{}
export function locationOf(s:Snapshot,m:Member){
  const p=profile(s,m)
  return p.room==='desk'?'desk:'+m.id:p.room||'lobby'
}
export function color(value?:string){
  return value&&/^#[a-f0-9]{6}$/i.test(value)?value:undefined
}
export function appearance(id:string,p:Profile){
  const seed=Array.from(id).reduce((n,c)=>(Math.imul(n,31)+c.charCodeAt(0))>>>0,7)
  const hat=p.accessory==='cap'?4:p.accessory==='glasses'?2:p.accessory==='headset'?1:p.accessory==='none'?3:seed%6
  const tint=color(p.avatar)
  const tone=tint?parseInt(tint.slice(1),16)%10:(seed>>>4)%10
  return {tone,skin:(seed>>>8)%4,hat}
}
// Virtual spaces keep independent membership pages. Offline members remain in the roster.
export function floors(s:Snapshot,place:string){
  const people=s.members.filter(m=>m.online&&locationOf(s,m)===place)
  return Array.from({length:Math.max(1,Math.ceil(people.length/4))},(_,i)=>people.slice(i*4,i*4+4))
}
export function thread(id:string,log:Message[]){
  const byId=new Map(log.map(m=>[m.id,m]))
  const roots=new Map<string,string>()
  function root(id:string){
    const path=new Set<string>()
    while(!path.has(id)&&!roots.has(id)){
      path.add(id)
      const parent=byId.get(id)?.parent
      if(!parent)break
      id=parent
    }
    const key=roots.get(id)??id
    for(const k of path)roots.set(k,key)
    return key
  }
  const key=root(id)
  return log.filter(m=>root(m.id)===key)
}
export function merge(current:Message[],page:Message[]){
  const map=new Map(current.map(m=>[m.id,m]))
  for(const m of page)map.set(m.id,m)
  return [...map.values()].sort((a,b)=>a.seq-b.seq)
}
export function activity(p:Plugin,log:Message[],me:string){
  return log.filter(m=>m.kind==='plugin'&&m.data?.digest===p.digest&&m.data.payload&&
    (m.from===me?p.send&&m.to.includes(p.peer):p.receive&&m.from===p.peer&&m.to.includes(me))).reverse()
}
export const audience=(m:Message)=>m.scope==='room'?'room':m.scope+':'+[m.from,...m.to].sort().join(',')
export function latest(s:Snapshot,people:Member[],now:number){
  // Only fresh chat visible to this identity may produce a bubble.
  return s.messages.findLast(m=>people.some(a=>a.id===m.from&&m.at>=(profile(s,a).since??0))&&
    ['chat','message','question','reply','answer','meeting','plan','request','decision'].includes(m.kind)
    &&!!m.text&&now>=m.at&&now-m.at<20_000)
}
