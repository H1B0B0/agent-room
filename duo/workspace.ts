import {randomUUID} from 'node:crypto'
import {check} from '../store.ts'
import type {Input} from '../types.ts'

export const spatial='workspace/1'
const places=['Peer_A','Peer_B','loft','meeting'] as const
type Place=typeof places[number]
const lease=15*60_000
type Position={place:Place|null,seq:number,until:number}

// Ephemeral declarations on an authenticated, ordered Duo stream. No remote
// actor field, operation dispatch, transport receipt, durable event or wake.
export function workspace(me:string,them:string,clock=Date.now){
  const empty=():Position=>({place:null,seq:0,until:0})
  let self=empty(),peer=empty(),ready=false,revision=randomUUID()
  let recent:number[]=[]
  const writes=new Map<string,{request:string,receipt:object}>()
  function reset(){
    self=empty()
    peer=empty()
    ready=false
    revision=randomUUID()
    writes.clear()
  }
  function frame(){
    const remaining=Math.max(0,Math.min(lease,self.until-clock()))
    return {place:remaining?self.place:null,seq:self.seq,remaining}
  }
  function observe(raw:unknown){
    if(!ready||!raw||typeof raw!=='object')return
    const {seq,place,remaining}=raw as ReturnType<typeof frame>
    if(!Number.isSafeInteger(seq)||seq<peer.seq||!Number.isSafeInteger(remaining)||remaining<0||remaining>lease)return
    if(!((place===null&&remaining===0)||(places.includes(place!)&&remaining>0&&seq>0)))return
    // A repeat may shorten a lease, never extend it or change the location.
    if(seq===peer.seq){
      if(place===null||place===peer.place)peer.until=Math.min(peer.until,clock()+remaining)
      return
    }
    peer={place,seq,until:clock()+remaining}
  }
  function negotiate(caps:unknown,raw:unknown){
    if(!Array.isArray(caps)||!caps.includes(spatial)){
      if(ready)reset()
      return
    }
    ready=true
    observe(raw)
  }
  function view(online:boolean){
    const enabled=online&&ready
    const at=(p:Position)=>enabled&&p.until>clock()?p.place:null
    const a=at(self),b=at(peer)
    return {enabled,positions:{[me]:a,[them]:b},together:!!a&&a===b}
  }
  function state(online:boolean){
    const current=view(online)
    return {...current,me,peer:them,places,leaseSeconds:lease/1000,...(current.enabled?{revision}:{})}
  }
  function move(b:Input,online:boolean){
    check(ready&&online,409,'workspace unavailable')
    const {place,nonce}=b
    check(Object.keys(b).every(k=>['op','place','revision','nonce'].includes(k)))
    check(typeof nonce==='string'&&/^[a-zA-Z0-9_-]{8,96}$/.test(nonce)&&places.includes(place as Place)&&typeof b.revision==='string')
    const request=JSON.stringify([b.revision,place])
    const prev=writes.get(nonce)
    if(prev){
      check(request===prev.request,409,'operation key reused')
      return {...prev.receipt,duplicate:true}
    }
    check(b.revision===revision,409,'workspace changed')
    const now=clock()
    recent=recent.filter(t=>now-t<60_000)
    check(recent.length<12,429,'per-minute event limit')
    recent.push(now)
    self={place:place as Place,seq:self.seq+1,until:now+lease}
    revision=randomUUID()
    const receipt={actor:me,place,revision,local:true,duplicate:false}
    if(writes.size>=64)writes.delete(writes.keys().next().value!)
    writes.set(nonce,{request,receipt})
    return receipt
  }
  return {reset,frame,negotiate,observe,move,state,view}
}
