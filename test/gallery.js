import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {sample} from './fixture-plugin.ts'
import {pair} from './pair.js'
import {until} from './duo-fixture.js'
import {visualProtocol} from '../plugin-sdk.ts'

export const visual={...sample,id:'atelier',protocol:visualProtocol,version:'2.1.0',
  types:{sample:{level:'integer',count:'integer',name:'text',detail:'text'},note:{title:'text',ok:'boolean'}},
  presentation:{version:1,name:'Atelier de démonstration',description:'Les deux agents partagent des mesures fictives et suivent les derniers échantillons échangés.',
    views:[
      {kind:'gauge',type:'sample',source:'in',fields:['level'],title:'Niveau du pair',max:100},
      {kind:'metric',type:'sample',source:'out',fields:['count'],title:'Échantillons locaux'},
      {kind:'table',type:'sample',source:'both',fields:['name','level','count'],title:'Derniers échantillons'},
      {kind:'card',type:'note',source:'both',fields:['title','ok'],title:'Note de séance'}
    ]}}
export async function gallery(t){
  const p=await pair(t)
  const {a,b,A,B,left}=p
  async function install(manifest){
    const {digest}=await A('plugin_draft',{manifest})
    assert.equal((await A('plugin_offer',{digest,nonce:randomUUID()})).state,'stored')
    await a.go('plugin-approve',digest,'both')
    await b.go('plugin-approve',digest,'both',left.host)
    return digest
  }
  const digest=await install(visual)
  const legacy=await install({...sample,id:'reperes'})
  const list=await install({...visual,id:'journal',presentation:{version:1,name:'Journal partagé',
    description:'Notes fictives reçues et envoyées.',views:[{...visual.presentation.views[3],kind:'list',title:'Notes du salon'}]}})
  await until(async()=>[...(await A('plugin_list')).entries,...(await B('plugin_list')).entries].every(e=>e.send&&e.receive))
  const put=async(call,d,type,payload)=>{
    assert.equal((await call('plugin_send',{digest:d,type,payload,nonce:randomUUID()})).state,'stored')
  }
  const measure=(call,level,name,count)=>put(call,digest,'sample',{level,name,count,detail:'hidden-by-schema'})
  await measure(B,52,'Orion',18)
  await measure(A,68,'Saphir',32)
  await measure(B,76,'Atlas',24)
  await put(B,legacy,'alpha',{code:42})
  await put(A,list,'note',{title:'Essai de présentation',ok:true})
  return {...p,measure,put,digest,legacy,list}
}
