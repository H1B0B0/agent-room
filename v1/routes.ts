import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {endpoint,type Endpoint} from './endpoint.ts'
import {check,route,type Profile} from './profile.ts'

export type Path={id:string,direct?:Endpoint,accept?:true,relay?:Endpoint & {pin:string}}
export type Policy={
  identity:string,room:string,listen:Endpoint|null,advertise:Endpoint|null,peers:Path[]
}
export type Observation={at:number,peers:{id:string,path:'offline'|'direct'|'relay'|'ice',issue:string}[]}
type Approval={generation:string,policy:Policy}
const pin=(id:unknown)=>typeof id==='string'&&/^[0-9a-f]{64}$/.test(id)
function fields(v:unknown,keys:string[]){
  check(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k)))
}

// Only the local owner CLI accepts this document. Neither the invitation,
// the roster nor an address seen on a socket may supply a dial destination.
export function validateRoutes(p:Profile,input:Policy):Policy{
  fields(input,['identity','room','listen','advertise','peers'])
  const {identity,room,peers}=input
  check(route(p.me)==='routed'&&pin(room)&&identity===p.me.id&&room===p.list.members[0]?.id)
  const listen=input.listen===null?null:endpoint(input.listen)
  const advertise=input.advertise===null?null:endpoint(input.advertise)
  check(!advertise||listen)
  if(listen){
    const {port}=JSON.parse(readFileSync(join(p.dir,'agent.json'),'utf8'))
    check(port!==listen.port)
  }
  check(Array.isArray(peers)&&peers.length<=63)
  const ids=new Set([identity])
  const paths=peers.map(row=>{
    fields(row,['id','direct','accept','relay'])
    const {id}=row
    check(pin(id)&&!ids.has(id))
    ids.add(id)
    const result:Path={id}
    if(row.direct!==undefined)result.direct=endpoint(row.direct)
    if(row.accept!==undefined){check(row.accept===true&&listen);result.accept=true}
    if(row.relay!==undefined){
      fields(row.relay,['host','port','pin'])
      const {host,port,pin:relayPin}=row.relay
      check(pin(relayPin)&&relayPin!==identity&&relayPin!==id&&relayPin!==room)
      result.relay={...endpoint({host,port}),pin:relayPin}
    }
    check(result.accept||result.direct||result.relay)
    return result
  })
  check(paths.every(row=>!row.relay||!ids.has(row.relay.pin)))
  return {identity,room,listen,advertise,peers:paths}
}

export function configureRoutes(p:Profile,input:Policy|null){
  check(route(p.me)==='routed')
  const policy=input&&validateRoutes(p,input)
  if(policy)for(const peer of policy.peers)check(!p.get('retired:'+peer.id,false))
  const generation=randomUUID()
  p.set('route-approval',policy?{generation,policy}:null)
  p.set('route-generation',generation)
  p.set('route-observation',null)
  return policy?{approved:true,restartRequired:true,identity:policy.identity,advertise:policy.advertise}:
    {approved:false}
}
export function approved(p:Profile){
  const approval=p.get<Approval|null>('route-approval',null)
  check(approval&&typeof approval.generation==='string'&&approval.generation===p.get('route-generation',''))
  return {generation:approval.generation,policy:validateRoutes(p,approval.policy)}
}
export function inspectRoutes(p:Profile){
  check(route(p.me)==='routed')
  if(!p.get('route-approval',null))return {approved:false}
  const {generation,policy}=approved(p)
  const sample=p.get<(Observation & {generation:string})|null>('route-observation',null)
  const age=sample?Date.now()-sample.at:Infinity
  const status=sample?.generation===generation&&age>=0&&age<5000?sample:null
  return {approved:true,generation,...policy,status}
}
