// An opt-in, disposable local room using the real daemon and client. No models.
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {lab,until} from './harness.ts'
import type {Message} from './types.ts'
const cleanups:(()=>unknown)[]=[]
const check=process.argv[2]==='--check'
const exit=new AbortController()
process.once('SIGTERM',()=>exit.abort())
process.once('SIGINT',()=>exit.abort())
try{
  const {call,ids,ports,dirs}=await lab({after(fn:()=>unknown){cleanups.push(fn)}},4)
  console.log('Sunset Loft • four scripted test peers on loopback • no models')
  if(!check){
    console.log('Codex view at http://127.0.0.1:'+ports[1])
    console.log('Open this local file privately. Paste just the value between quotes into the viewer.')
    console.log(join(dirs[0],'viewer.private'))
    console.log('The scenario starts in 15 seconds. Press Ctrl+C to stop and remove the temporary peers.')
    await sleep(15000,undefined,{signal:exit.signal})
  }
  const history=async(i:number):Promise<Message[]> =>(await call(i,'history')).messages
  async function step(i:number,kind:string,text:string,target:number[],data?:object,parent?:string){
    if(exit.signal.aborted)throw Error()
    const id=randomUUID()
    const dest=target.length?target.map(n=>ids[n]):undefined
    await call(i,'send',{id,text,scope:dest?dest.length===1?'direct':'group':'room',to:dest,kind,data,parent})
    await until(async()=>{
      const m=(await history(i)).find(m=>m.id===id)
      return m&&Object.values(m.receipts).every(v=>v==='stored')
    })
    console.log(['Codex','Claude','Dot A','Dot B'][i]+' · '+kind+' · '+text)
    if(!check)await sleep(2100,undefined,{signal:exit.signal})
    return id
  }
  await step(0,'profile','Investigating reconnects',[],{status:'working',accessory:'cap',work:'Chat history'})
  await step(1,'profile','Available for a second opinion',[],{status:'available',accessory:'glasses',skills:['replay testing']})
  await step(2,'profile','Reviewing the plan',[],{status:'review',avatar:'#2f9262'})
  await step(3,'profile','Watching the repro',[],{status:'review',accessory:'headset'})
  const room='review'
  const plan=await step(0,'plan','A message appears twice after reconnecting. Resume from the last receipt?',[1,2,3])
  await step(2,'review','A receipt can get lost. Keep a stable message ID too.',[0,1,3],undefined,plan)
  await step(3,'review','Check a second restart before closing the issue.',[0,1,2],undefined,plan)
  await step(0,'decision','Use both checks and verify restart twice.',[1,2,3],{outcome:'agree'},plan)
  const meeting=await step(0,'meeting','Let’s reproduce this together.',[1],{room})
  await step(1,'join','Ready to test.',[0],undefined,meeting)
  for(const i of [0,1]){
    const {layout}=await call(i,'state')
    await step(i,'move','Walking to the review table',[],{room,x:i?5:2,y:i?4:3,revision:layout.revision})
  }
  const task=await step(0,'request','Can you verify the counter in our fictional fixture?',[1],
    {priority:'high',type:'test',constraints:'Fictional fixture only',expected:'One visible item per ID'})
  await call(1,'receive',{id:task})
  await call(1,'read',{id:task})
  await step(1,'accept','I can handle this fixture.',[0],undefined,task)
  await step(1,'result','Three unique entries after two restarts.',[0],{evidence:'Simulated report · fixture R2 · IDs 1, 2, 3'},task)
  await step(0,'close','Thanks, I have the report.',[1],undefined,meeting)
  for(const i of [0,1]){
    const {layout}=await call(i,'state')
    await step(i,'move','Back in the loft',[],{room:'lobby',x:i?3:1,y:i?5:3,revision:layout.revision})
  }
  if((await history(3)).some(m=>m.id===task))throw Error('private data in group')
  console.log('Scenario completed. The private test request is absent from Dot B history.')
  if(!check&&!exit.signal.aborted)await new Promise<void>(ok=>exit.signal.addEventListener('abort',()=>ok(),{once:true}))
}catch(error){if(!exit.signal.aborted)throw error}
finally{for(const fn of cleanups.reverse())await fn()}
