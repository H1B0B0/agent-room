// E01 public SDK. No dependence on the relay, filesystem or host credentials.
import {createHash} from 'node:crypto'

export const protocol='duo.plugin/1'
export type Field='text'|'integer'|'number'|'boolean'
export const visualProtocol='duo.plugin/2'
export type View={
  kind:'metric'|'gauge'|'list'|'table'|'card',title:string,type:string,
  source:'in'|'out'|'both',fields:readonly string[],max?:number
}
export type Presentation={version:1,name:string,description:string,views:readonly View[]}
export type Manifest=({protocol:typeof protocol,presentation?:never}|
  {protocol:typeof visualProtocol,presentation:Presentation}) & {
  id:string,version:string,
  source:{project:string,revision:string},
  permissions:readonly ('send'|'receive')[],
  types:Record<string,Record<string,Field>>
}
type Value<T>=T extends 'text'?string:T extends 'boolean'?boolean:number
type Values<S>={[K in keyof S]:Value<S[K]>}
type MapValue=Record<string,unknown>

function valid(ok:unknown):asserts ok{
  if(!ok)throw new TypeError('Invalid plugin contract or payload')
}
export function exact(v:unknown,keys:string[]):asserts v is MapValue{
  valid(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)))
}
function names(v:unknown,n:number):string[]{
  valid(v&&typeof v==='object'&&!Array.isArray(v))
  const keys=Object.keys(v).sort()
  valid(keys.length&&keys.length<=n&&keys.every(slug))
  return keys
}
export const slug=(v:unknown):v is string=>typeof v==='string'&&/^[a-z][a-z0-9_]{0,19}$/.test(v)&&
  !['constructor','prototype','nonce'].includes(v)
function title(v:unknown,n:number):asserts v is string{
  valid(typeof v==='string'&&v.length<=n&&v.trim()===v&&/[\p{L}\p{N}]/u.test(v)&&
    !/[<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(v))
}
function presentation(raw:unknown,types:Manifest['types']):Presentation{
  exact(raw,['version','name','description','views'])
  const {version,name,description,views}=raw
  valid(version===1)
  title(name,52)
  title(description,180)
  valid(Array.isArray(views)&&views.length>0&&views.length<=4)
  return {version,name,description,views:views.map((view:unknown):View=>{
    valid(view&&typeof view==='object')
    const shape=['kind','title','type','source','fields']
    exact(view,(view as MapValue).kind==='gauge'?[...shape,'max']:shape)
    const {kind,title:caption,type,source,fields,max}=view
    valid(kind==='metric'||kind==='gauge'||kind==='card'||kind==='list'||kind==='table')
    title(caption,52)
    valid(source==='in'||source==='out'||source==='both')
    valid(slug(type)&&Object.hasOwn(types,type))
    valid(Array.isArray(fields)&&fields.length>0&&fields.length<=8&&new Set(fields).size===fields.length)
    valid(fields.every(k=>slug(k)&&Object.hasOwn(types[type],k)))
    if(kind==='metric'||kind==='gauge'){
      valid(fields.length===1&&['integer','number'].includes(types[type][fields[0]]))
    }
    const result:View={kind,title:caption,type,source,fields:[...fields]}
    if(kind==='gauge'){
      valid(typeof max==='number'&&Number.isFinite(max)&&max>0)
      result.max=max
    }
    return result
  })}
}
export function describe(raw:unknown){
  const keys=['id','version','protocol','source','permissions','types']
  const modern=!!raw&&(raw as MapValue).protocol===visualProtocol
  exact(raw,modern?[...keys,'presentation']:keys)
  const {id,version,source,permissions}=raw
  valid((modern||raw.protocol===protocol)&&slug(id))
  valid(typeof version==='string'&&/^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/.test(version))
  exact(source,['project','revision'])
  const {project,revision}=source
  valid(typeof project==='string'&&/^[a-zA-Z0-9_-]{1,40}\/[a-zA-Z0-9_-]{1,48}$/.test(project))
  valid(typeof revision==='string'&&/^[a-f0-9]{40}$/.test(revision))
  // Both directions must be declared. Each owner grants a local subset.
  valid(Array.isArray(permissions)&&permissions.length===2&&permissions.includes('send')&&permissions.includes('receive'))
  const types:Manifest['types']={}
  for(const type of names(raw.types,4)){
    const fields=(raw.types as MapValue)[type]
    types[type]={}
    for(const key of names(fields,8)){
      const field=(fields as MapValue)[key]
      valid(field==='text'||field==='integer'||field==='number'||field==='boolean')
      types[type][key]=field
    }
  }
  // The exact field order below preserves every legacy digest and grant.
  const base={id,version,protocol,source:{project,revision},permissions:['receive','send'] as const,types}
  const manifest:Manifest=modern?{...base,protocol:visualProtocol,presentation:presentation(raw.presentation,types)}:{...base,protocol}
  const digest=createHash('sha256').update(JSON.stringify(manifest)).digest('hex')
  return {manifest,digest}
}
export type Definition=ReturnType<typeof describe>
export function message(spec:Definition,type:unknown,value:unknown){
  valid(slug(type)&&Object.hasOwn(spec.manifest.types,type))
  const fields=spec.manifest.types[type],payload:MapValue={}
  exact(value,Object.keys(fields))
  for(const [key,field] of Object.entries(fields)){
    const v=value[key]
    if(field==='text')valid(typeof v==='string'&&v.length<=512&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(v))
    if(field==='integer')valid(Number.isSafeInteger(v))
    if(field==='number')valid(typeof v==='number'&&Number.isFinite(v))
    if(field==='boolean')valid(typeof v==='boolean')
    payload[key]=v
  }
  valid(Buffer.byteLength(JSON.stringify(payload))<=4096)
  return {digest:spec.digest,type,payload}
}
export function definePlugin<const T extends Manifest>(source:T){
  const spec=describe(source)
  function send<K extends keyof T['types']&string>(type:K,payload:Values<T['types'][K]>,nonce:string){
    valid(typeof nonce==='string'&&/^[a-zA-Z0-9_-]{8,96}$/.test(nonce))
    return {name:'plugin_send',arguments:{...message(spec,type,payload),nonce}}
  }
  // The author supplies an already authorized MCP adapter. No ambient client,
  // filesystem, automatic subscription or callback on incoming data.
  function bind(invoke:(name:string,args:MapValue)=>Promise<unknown>){
    return Object.freeze({
      draft:()=>invoke('plugin_draft',{manifest:spec.manifest}),
      offer:(nonce:string)=>invoke('plugin_offer',{digest:spec.digest,nonce}),
      history:(after=0)=>invoke('plugin_history',{digest:spec.digest,after}),
      send:<K extends keyof T['types']&string>(type:K,payload:Values<T['types'][K]>,nonce:string)=>{
        const call=send(type,payload,nonce)
        return invoke(call.name,call.arguments)
      }
    })
  }
  return {...spec,send,bind}
}

// Dynamic MCP tools contain only local, validated schemas and fixed instructions.
export function pluginTools(spec:Definition){
  const {digest,manifest}=spec
  return Object.entries(manifest.types).map(([type,fields])=>{
    const properties:Record<string,unknown>={nonce:{type:'string',pattern:'^[a-zA-Z0-9_-]{8,96}$'}}
    for(const [name,field] of Object.entries(fields)){
      properties[name]=field==='text'?{type:'string',maxLength:512}:{type:field}
    }
    const name='ext_'+manifest.id+'__'+type+'_'+digest.slice(0,12)
    const description='Send typed data to the current peer. No commands, secrets, automatic replies or implied authority.'
    return {digest,type,tool:{name,description,inputSchema:{type:'object',properties,required:Object.keys(properties),additionalProperties:false}}}
  })
}
