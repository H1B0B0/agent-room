import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {lab,until} from './harness.ts'
import {pages} from './ui/floor.ts'
import {hit,project,WIDTH,HEIGHT} from './ui/isometric.ts'
import type {Tile} from './world.ts'
import type {Message} from './types.ts'

// Opt in with a private output directory and an existing Playwright/Chromium install.
const output=process.env.ROOM_SCREENSHOTS
test('W06 · four TLS peers, two authenticated views, canvas picks, keyboard, gates and reload',
  {skip:!output,timeout:120000},async t=>{
  const {chromium}=createRequire(import.meta.url)('playwright')
  const browser=await chromium.launch({executablePath:process.env.ROOM_CHROMIUM||undefined})
  t.after(()=>browser.close())
  const {call,ids,dirs,ports}=await lab(t,4)
  const topic='Reconnect plan',privateNote='Synthetic question'
  const question=await call(1,'send',{kind:'question',scope:'direct',to:[ids[0]],text:privateNote})
  await call(2,'send',{kind:'meeting',scope:'group',to:[ids[0],ids[1],ids[3]],text:topic,data:{room:'review'}})
  const errors:string[]=[]
  const views=await Promise.all([1440,390].map(async(width,i)=>{
    const root='http://127.0.0.1:'+ports[i*2+1]
    const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
    page.setDefaultTimeout(15000)
    page.on('pageerror',()=>errors.push('page error'))
    await page.route('**/*',(route:any)=>{
      const req=route.request(),url=new URL(req.url())
      if(url.origin===root&&(req.method()==='GET'||(req.method()==='POST'&&url.pathname==='/v1/view')))return route.continue()
      errors.push('unexpected network request')
      return route.abort()
    })
    async function unlock(){
      const key=page.locator('#key')
      await key.fill(JSON.parse(readFileSync(join(dirs[i],'viewer.private'),'utf8')))
      await key.press('Enter')
      await page.locator('.actor').nth(3).waitFor()
      await page.locator('#history').getByText(topic,{exact:true}).waitFor()
      assert.equal(await key.inputValue(),'')
      assert.match(await page.locator('#note').textContent(),/Read only/)
    }
    const snap=async(stage:string)=>{
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      await page.screenshot({path:join(output!,'world-'+width+'-'+stage+'.png'),fullPage:true})
    }
    // Deliberately click the painted surface, including the old desk point after an edit.
    const pick=async(id:string,x:number,y:number,title:RegExp)=>{
      const state=await call(i,'state'),poses=pages(state)[0].points
      for(const dx of [-5,0,5])for(const dy of [-5,0,5])assert.equal(hit(state.layout,poses,x+dx,y+dy),id)
      const canvas=page.locator('#decor'),box=await canvas.boundingBox()
      assert.ok(box)
      await canvas.click({position:{x:x*box.width/WIDTH,y:y*box.height/HEIGHT}})
      assert.equal(await page.locator('#inspect').inputValue(),id)
      assert.match(await page.locator('#details strong').innerText(),title)
    }
    await page.goto(root)
    await unlock()
    await page.locator('#toggle').press('Enter')
    assert.ok(await page.locator('#stage').isHidden())
    await page.keyboard.press('Tab')
    assert.ok(await page.locator('#inspect:focus-visible').count())
    for(const key of ['Home','ArrowDown','ArrowDown'])await page.keyboard.press(key)
    assert.equal(await page.locator('#inspect').inputValue(),'review')
    await page.keyboard.press('Tab') // dismiss
    await page.keyboard.press('Tab') // meeting
    assert.match(await page.locator('#details button:focus-visible').innerText(),/Reconnect plan/)
    await page.keyboard.press('Enter')
    assert.equal(await page.locator('#history article').count(),1)
    assert.match(await page.locator('#history').innerText(),/Reconnect plan/)
    await page.locator('#clear').press('Enter')
    await page.locator('#toggle').press('Enter')
    await pick('desk-01',552,396,/Work desk.*\(3, 3\)/)
    await pick('table-01',1056,628,/Meeting table.*Review room/)
    assert.match(await page.locator('#details').innerText(),/Joined Dot-A/)
    await snap('discussion')
    return {i,page,snap,pick,unlock}
  }))
  const each=(fn:(view:typeof views[number])=>Promise<void>)=>Promise.all(views.map(fn))
  const owner=views[0].page
  const move=async(tile:Tile,revision:number,label:string)=>{
    const m=await call(0,'send',{kind:'move',scope:'room',text:'Fixture move',data:{...tile,revision}})
    const point=project(tile)
    if(label==='crossed'){
      // Codex has the first (unshifted) nameplate. On the detour its ground
      // contact leaves the direct row by 64 raster pixels in this projection.
      await owner.waitForFunction(({id,w,h}:{id:string,w:number,h:number})=>{
        const el=document.querySelector<HTMLElement>('.actor[data-id="'+id+'"]')!
        const x=parseFloat(el.style.left)*w/100,y=parseFloat(el.style.top)*h/100-8
        return y<164+x/2-40
      },{id:ids[0],w:WIDTH,h:HEIGHT})
      await views[0].snap('detour')
    }
    await each(async({page,snap})=>{
      // A matching received message alone does not establish the rendered position.
      await page.locator('[data-focus="thread:'+m.id+'"]').waitFor()
      await page.waitForFunction(({id,left,top}:{id:string,left:number,top:number})=>{
        const el=document.querySelector<HTMLElement>('.actor[data-id="'+id+'"]')
        return el && Math.abs(parseFloat(el.style.left)-left)<.01 && Math.abs(parseFloat(el.style.top)-top)<.01
      },{id:ids[0],left:100*point.x/WIDTH,top:100*(point.y+8)/HEIGHT})
      await snap(label)
    })
  }
  const edit=async(revision:number,...args:string[])=>{
    const next=JSON.parse(execFileSync(process.execPath,[join(import.meta.dirname,'cli.ts'),'layout',dirs[0],
      String(revision),...args,'--approve'],{encoding:'utf8'}))
    assert.equal(next.revision,revision+1)
    await until(async()=>(await Promise.all(ids.map((_,i)=>call(i,'state')))).every(s=>s.layout.revision===next.revision))
    await each(async({page})=>{await page.getByText('Door '+(next.open?'open':'closed')+' · r'+next.revision,{exact:true}).waitFor()})
  }
  const target:Tile={room:'review',x:1,y:3}
  await move({room:'lobby',x:3,y:2},1,'behind')
  await move({room:'lobby',x:3,y:4},1,'front')
  await move({room:'lobby',x:1,y:3},1,'start')
  await owner.bringToFront()
  await owner.emulateMedia({reducedMotion:'no-preference'})
  await move(target,1,'crossed')
  await edit(1,'door','closed')
  await each(async({pick,page,snap})=>{
    await pick('door-lobby',768,532,/Door.*Sunset Loft/)
    assert.match(await page.locator('#details').innerText(),/Closed to through traffic/)
    await snap('closed')
  })
  await assert.rejects(call(0,'send',{kind:'move',scope:'room',text:'Blocked',data:{room:'lobby',x:1,y:3,revision:2}}),/HTTP 400/)
  assert.equal((await call(0,'state')).profiles[ids[0]].room,'review')
  await edit(2,'door','open')
  await move({room:'lobby',x:1,y:3},3,'returned')
  await edit(3,'desk','3','4')
  await each(async({page,pick,unlock,snap})=>{
    await page.reload()
    await unlock()
    assert.equal(await page.locator('#door').innerText(),'Door open · r4')
    await pick('lobby',552,396,/Sunset Loft/)
    await pick('desk-01',416,436,/Work desk.*\(3, 4\)/)
    await snap('edited')
  })
  await move(target,4,'straight')
  await each(async({page})=>{
    await page.locator('#lock').press('Enter')
    assert.equal(await page.locator('#details').textContent(),'')
  })
  const history:Message[]=(await call(0,'history')).messages
  assert.equal(history.find(m=>m.id===question.id)?.receipts[ids[0]],'stored')
  assert.deepEqual(errors,[])
})
