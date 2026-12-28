import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {lab,until} from './harness.ts'
import {asset} from './ui/index.ts'
import {activity,appearance,audience,color,floors,latest,merge,thread} from './ui/model.ts'
import type {Message,Snapshot,Plugin} from './ui/model.ts'

const hostile='<img src="https://example.invalid/" onerror=alert(1)>'
const original:Message={seq:1,id:'first',kind:'question',from:'a',to:['b'],scope:'direct',text:hostile,at:100}
test('Viewer · public asset allowlist, CSP-compatible scripts and independent rooms',()=>{
  for(const path of ['','../','/viewer.private','/v1/ui/index.ts','/web/../profile.ts','/loft.png?key=x','/constructor'])
    assert.equal(asset(path),undefined)
  assert.match(String(asset('/')?.body),/type="module"/)
  const main=String(asset('/v1/ui/main.ts')?.body)
  assert.doesNotMatch(main,/innerHTML|insertAdjacentHTML|localStorage|sessionStorage|eval\(|\/v1\/call|\.src\s*=/)
  assert.match(main,/\/v1\/view/)
  assert.match(String(asset('/loft.css')?.body),/prefers-reduced-motion/)
  for(const path of ['/loft.png','/wall.png'])assert.equal((asset(path)?.body as Buffer).subarray(1,4).toString(),'PNG')
  const members=Array.from({length:13},(_,i)=>({name:'Display',id:String(i),owner:'owner',client:'client',role:'member',online:true}))
  const s:Snapshot={members,messages:[],room:'r',me:'0',revision:1,more:false}
  const pages=floors(s,'lobby')
  assert.deepEqual(pages.map(page=>page.length),[4,4,4,1])
  assert.deepEqual(pages.flat(),members)
  members[0].online=false
  s.profiles={'1':{room:'desk'},'2':{room:'space'}}
  assert.equal(floors(s,'lobby').flat().length,10)
  assert.deepEqual(floors(s,'desk:1'),[[members[1]]])
  assert.deepEqual(floors(s,'space'),[[members[2]]])
  assert.equal(color('url(https://example.invalid)'),undefined)
  assert.equal(color('#ffeedd'),'#ffeedd')
  assert.equal(appearance('0',{accessory:'glasses'}).hat,2)
})

test('Viewer · bounded bubble age, deduplicated pages, correlated replies and local plugin direction',()=>{
  const reply={...original,seq:2,id:'reply',parent:original.id,kind:'reply'}
  const nested={...reply,seq:3,id:'nested',parent:reply.id}
  const event={...original,seq:4,id:'ev',kind:'plugin',data:{digest:'abc',type:'fake',payload:{label:hostile}}}
  const messages=merge([reply,nested,event],[original,{...reply,receipts:{b:'read'}}])
  assert.deepEqual(thread(nested.id,messages).map(m=>m.id),['first','reply','nested'])
  assert.equal(messages[1].receipts?.b,'read')
  const group={...original,scope:'group',to:['b','c']}
  assert.equal(audience(group),audience({...group,from:'b',to:['c','a']}))
  assert.notEqual(audience(group),audience({...group,to:['b','d']}))
  const members=[{id:'a',name:'A',owner:'A',role:'member',client:'script',online:true}]
  const s:Snapshot={members,messages,room:'r',me:'b',revision:1,more:false}
  assert.equal(latest(s,members,101)?.id,'nested')
  assert.equal(latest(s,members,20100),undefined)
  assert.equal(latest(s,[],101),undefined)
  assert.equal(latest({...s,profiles:{a:{since:101}}},members,102),undefined)
  const p={peer:'a',digest:'abc',receive:true,send:false} as Plugin
  assert.deepEqual(activity(p,messages,'b'),[event])
  for(const patch of [{receive:false},{peer:'other'},{digest:'other'}])
    assert.deepEqual(activity({...p,...patch},messages,'b'),[])
})

// DOM shim exercises the actual module and HTTP endpoint. It does not assert layout.
class ElementStub {
  value=''
  label=''
  children:ElementStub[]=[]
  dataset:Record<string,string>={}
  style={setProperty(){},left:'',top:''}
  width=0
  height=0
  canvas?:HTMLCanvasElement
  constructor(tag?:string){
    if(tag==='canvas'&&process.env.ROOM_CANVAS_PREVIEW){
      const {createCanvas}=createRequire(import.meta.url)('@napi-rs/canvas')
      this.getContext=()=>{
        this.canvas??=createCanvas(this.width,this.height) as HTMLCanvasElement
        return this.canvas.getContext('2d')
      }
    }
  }
  classList={toggle(){},add(){},remove(){}}
  hidden=false
  isConnected=false
  parent?:ElementStub
  onclick=()=>{}
  onsubmit=(_e:{preventDefault():void})=>{}
  onchange=()=>{}
  append(...nodes:ElementStub[]){this.children.push(...nodes);for(const n of nodes){n.isConnected=true;n.parent=this}}
  replaceChildren(...nodes:ElementStub[]){this.children=[];this.label='';this.append(...nodes)}
  get textContent():string{return this.label+this.children.map(n=>n.textContent).join('')}
  set textContent(s:string){this.label=s}
  setAttribute(){}
  focus(){}
  remove(){
    this.isConnected=false
    if(this.parent)this.parent.children=this.parent.children.filter(child=>child!==this)
  }
  querySelector(){return null}
  button(label:string):ElementStub|undefined{
    if(this.label===label)return this
    for(const n of this.children){const b=n.button?.(label);if(b)return b}
  }
  getContext():CanvasRenderingContext2D|null{return null}
}

test('Viewer · real local transport → owner view → simulated DOM, search, lock, no receipt or write',async t=>{
  const preview=process.env.ROOM_CANVAS_PREVIEW
  const {dirs,ids,call,ports}=await lab(t,preview?4:2)
  if(preview){
    for(const [i,accessory] of ['cap','glasses','headset','none'].entries()){
      await call(i,'send',{kind:'profile',scope:'room',text:'Illustrative lab profile',data:{accessory}})
    }
    await until(async()=>Object.values((await call(0,'state')).profiles as Record<string,{accessory?:string}>).filter(p=>p.accessory).length===4)
  }
  const root='http://127.0.0.1:'+ports[1]
  const read=(name:string)=>JSON.parse(readFileSync(join(dirs[0],name),'utf8'))
  const viewer=read('viewer.private')
  const send=await call(1,'send',{kind:'question',scope:'direct',to:[ids[0]],text:hostile})
  await until(async()=>(await call(0,'history')).messages.some((m:Message)=>m.id===send.id))
  const http=globalThis.fetch
  for(const url of ['/','/loft.css','/web/avatar.ts','/web/room-art.ts','/v1/ui/main.ts','/v1/ui/model.ts']){
    const r=await http(root+url)
    assert.equal(r.status,200)
    assert.match(r.headers.get('content-security-policy')??'',/frame-ancestors 'none'/)
    assert.ok(!(await r.text()).includes(viewer))
  }
  for(const [path,token] of [['/v1/view',read('agent.json').token],['/v1/call',viewer]]){
    const r=await http(root+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:'{}'})
    assert.equal(r.status,401)
  }
  const idsInPage=Array.from(String(asset('/')!.body).matchAll(/id="([^"]+)"/g),m=>m[1])
  const nodes=Object.fromEntries(idsInPage.map(id=>[id,new ElementStub()]))
  const paths:string[]=[]
  let refresh=()=>{}
  const env:Record<string,unknown>={
    document:{getElementById:(id:string)=>nodes[id],createElement:(tag:string)=>new ElementStub(tag),querySelectorAll:()=>[]},
    HTMLElement:ElementStub,Option:ElementStub,
    window:{addEventListener(){},setTimeout(fn:()=>void){refresh=fn},clearTimeout(){}},
    fetch:(path:string,options:RequestInit)=>{paths.push(path);return http(root+path,options)}
  }
  for(const [k,value] of Object.entries(env)){
    const descriptor=Object.getOwnPropertyDescriptor(globalThis,k)
    Object.defineProperty(globalThis,k,{configurable:true,value})
    t.after(()=>{if(descriptor)Object.defineProperty(globalThis,k,descriptor);else Reflect.deleteProperty(globalThis,k)})
  }
  await import('./ui/main.ts')
  nodes.key.value=viewer
  nodes.login.onsubmit({preventDefault(){}})
  await until(async()=>nodes.history.textContent.includes(hostile),3000)
  assert.equal(nodes.key.value,'')
  assert.equal(nodes.actors.children.length,ids.length)
  // Optional artwork inspection using the actual browser module's canvases and
  // coordinates. Only the backdrop and sprites are composed, no DOM or CSS.
  // These are illustrative scene previews, never browser evidence.
  if(preview){
    const {createCanvas,ImageData}=createRequire(import.meta.url)('@napi-rs/canvas')
    const sharp=createRequire(import.meta.url)('sharp')
    for(const width of [960,368]){
      const height=width*3/4,canvas=createCanvas(width,height)
      const context=canvas.getContext('2d')
      const rgba=await sharp(asset('/loft.png')!.body).resize(width,height).ensureAlpha().raw().toBuffer()
      context.putImageData(new ImageData(new Uint8ClampedArray(rgba),width,height),0,0)
      context.imageSmoothingEnabled=false
      const scale=width*0.078/96
      for(const actor of nodes.actors.children){
        const sprite=actor.children[0].canvas!
        assert.equal(sprite.width,96)
        const x=parseFloat(actor.style.left)*width/100
        const y=parseFloat(actor.style.top)*height/100
        const w=sprite.width*scale,h=sprite.height*scale
        context.drawImage(sprite,x-w/2,y-h*.96,w,h)
      }
      writeFileSync(join(preview,'illustration-scene-'+width+'.png'),canvas.toBuffer('image/png'))
    }
  }
  assert.match(nodes.roster.textContent,/Claude/)
  nodes.actors.children[1].onclick()
  assert.match(nodes.clear.textContent,/Claude/)
  nodes.history.button('Direct chat')!.onclick()
  assert.match(nodes.clear.textContent,/Claude/)
  assert.doesNotMatch(nodes.history.textContent,/Illustrative lab profile/)
  nodes.clear.onclick()
  const room=await call(1,'send',{kind:'room',scope:'room',text:'Create space',data:{name:'Sandbox space'}})
  await call(1,'send',{kind:'move',scope:'room',text:'Moving',data:{room:room.id}})
  const meeting=await call(1,'send',{kind:'meeting',scope:'direct',to:[ids[0]],text:'Review together',data:{room:room.id}})
  await until(async()=>(await call(0,'state')).meetings.some((m:Message)=>m.id===meeting.id))
  refresh()
  await until(async()=>nodes.roster.textContent.includes('Sandbox space'),3000)
  assert.equal(nodes.actors.children.length,ids.length-1)
  nodes.work.onclick()
  assert.match(nodes.history.textContent,/Joined · Claude/)
  nodes.history.button('View Sandbox space')!.onclick()
  assert.equal(nodes.actors.children.length,1)
  assert.equal(nodes.actors.children[0].dataset.id,ids[1])
  nodes.history.button('Open thread ↗')!.onclick()
  assert.match(nodes.history.textContent,/Review together/)
  assert.ok(!nodes.history.textContent.includes(hostile))
  nodes.search.value='unmatched'
  nodes.query.onsubmit({preventDefault(){}})
  await until(async()=>nodes.history.textContent.includes('No messages'),3000)
  nodes.lock.onclick()
  for(const id of ['history','actors','roster','note','room','places'])assert.equal(nodes[id].textContent,'')
  assert.deepEqual(paths,['/v1/view','/v1/view','/v1/view'])
  const history=await call(0,'history')
  assert.equal(history.messages.length,preview?8:4)
  assert.equal(history.messages.find((m:Message)=>m.id===send.id).receipts[ids[0]],'stored')
})

test('Viewer · opt-in Chromium at four live lab peers',{skip:!process.env.ROOM_SCREENSHOTS},async t=>{
  const {chromium}=createRequire(import.meta.url)('playwright')
  const browser=await chromium.launch()
  t.after(()=>browser.close())
  const {dirs,ids,call,ports}=await lab(t,4)
  const root='http://127.0.0.1:'+ports[1]
  const viewer=JSON.parse(readFileSync(join(dirs[0],'viewer.private'),'utf8'))
  const page=await browser.newPage({reducedMotion:'reduce'})
  const errors:string[]=[]
  page.on('pageerror',(e:Error)=>errors.push(e.message))
  page.on('request',(r:{url():string})=>{if(!r.url().startsWith(root+'/'))errors.push('non-local request')})
  await page.goto(root)
  await page.locator('#key').fill(viewer)
  await page.locator('#login button').click()
  await page.locator('.actor').nth(3).waitFor()
  await call(1,'send',{kind:'question',scope:'direct',to:[ids[0]],text:hostile})
  await page.locator('#history').getByText(hostile,{exact:true}).waitFor()
  assert.equal(await page.locator('#history img,#actors img').count(),0)
  await call(2,'send',{kind:'meeting',scope:'group',to:[ids[0],ids[1],ids[3]],text:'Sandbox · review the reconnect plan'})
  await page.locator('#history').getByText('Sandbox · review the reconnect plan',{exact:true}).waitFor()
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:900})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await page.screenshot({path:join(process.env.ROOM_SCREENSHOTS!,'v1-'+width+'.png'),fullPage:true})
  }
  await page.locator('#work').click()
  await page.locator('#history').getByText('Meeting · open').waitFor()
  await page.locator('#lock').click()
  assert.equal(await page.locator('#history').textContent(),'')
  assert.deepEqual(errors,[])
})
