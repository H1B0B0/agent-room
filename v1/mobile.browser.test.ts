import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {lab,until} from './harness.ts'
import {pages} from './ui/floor.ts'
import {hit,render,WIDTH,HEIGHT} from './ui/isometric.ts'
import type {Message} from './types.ts'

// Two avatars share a projected x coordinate. The lower face lies just under
// the other avatar's old mobile label. Test the painted spot, never label Y.
const face={x:544,y:436}
const work='Chat history',question='Which thread contains the result?',topic='Review the transcript'
async function fixture(t:TestContext) {
  const {call,ids,ports,dirs}=await lab(t,4)
  const positions=[[3,2],[3,5],[4,1],[5,4]]
  for(const [i,[x,y]] of positions.entries()){
    await call(i,'send',{kind:'profile',scope:'room',text:'Fixture profile',data:{
      status:'working',work,load:35,skills:['Review','Accessibility'],intent:'Compare both views',accessory:'none'}})
    await call(i,'send',{kind:'move',scope:'room',text:'Fixture location',data:{room:'lobby',x,y,revision:1}})
  }
  await call(1,'send',{kind:'meeting',scope:'group',to:[ids[0],ids[2],ids[3]],text:topic,data:{room:'review'}})
  const ask=await call(3,'send',{kind:'question',scope:'direct',to:[ids[0]],text:question})
  await until(async()=>{
    const s=await call(0,'state')
    return ids.every((id,i)=>{
      const p=s.profiles[id]
      return p.since && p.work===work && p.x===positions[i][0] && p.y===positions[i][1]
    }) && s.meetings.length && (await call(0,'history')).messages.some((m:Message)=>m.id===ask.id)
  })
  const state=await call(0,'state'),actors=pages(state)[0].points
  assert.equal(actors.length,4)
  assert.equal(hit(state.layout,actors,face.x,face.y),ids[3])
  // Capture one reference pixel from the renderer without any DOM overlays.
  const bytes=new Uint8ClampedArray(WIDTH*HEIGHT*4)
  render({createImageData:()=>({data:bytes}),putImageData(){}} as unknown as CanvasRenderingContext2D,state.layout,actors)
  const offset=(face.y*WIDTH+face.x)*4
  return {ids,call,ask,root:'http://127.0.0.1:'+ports[1],dir:dirs[0],rgba:Array.from(bytes.slice(offset,offset+4))}
}

const output=process.env.ROOM_SCREENSHOTS
test('Mobile · real touch picks Dot-B at both scales, keyboard reaches full People cards and history',
  {skip:!output,timeout:90000},async t=>{
  const {chromium}=createRequire(import.meta.url)('playwright')
  const browser=await chromium.launch({executablePath:process.env.ROOM_CHROMIUM||undefined})
  t.after(()=>browser.close())
  const {ids,call,ask,root,dir,rgba}=await fixture(t)
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,
    hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block'})
  page.setDefaultTimeout(12000)
  const failures:string[]=[]
  page.on('pageerror',()=>failures.push('page error'))
  await page.route('**/*',(route:any)=>{
    const req=route.request(),url=new URL(req.url())
    if(url.origin===root&&(req.method()==='GET'||(req.method()==='POST'&&url.pathname==='/v1/view')))return route.continue()
    failures.push('unexpected request')
    return route.abort()
  })
  const snap=async(name:string)=>{
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await page.screenshot({path:join(output!,'mobile-'+name+'.png'),fullPage:true})
  }
  await page.goto(root)
  await page.locator('#key').fill(JSON.parse(readFileSync(join(dir,'viewer.private'),'utf8')))
  await page.locator('#login button').tap()
  await page.locator('#actors .actor').nth(3).waitFor()
  assert.equal(await page.locator('#key').inputValue(),'')
  assert.deepEqual(await page.evaluate(()=>[innerWidth,innerHeight,navigator.maxTouchPoints>0]),[390,844,true])
  const history=page.locator('#history')
  let baseWidth=0
  for(const zoom of [false,true]){
    if(zoom)await page.locator('#zoom').tap()
    assert.equal(await page.locator('#zoom').getAttribute('aria-pressed'),String(zoom))
    // Check both pointer interception and visible covers with pointer-events:none.
    const pixel=await page.locator('#decor').evaluate(async(c:HTMLCanvasElement,p:typeof face)=>{
      await new Promise<void>(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok())))
      const b=c.getBoundingClientRect()
      const x=b.left+(p.x+.5)*b.width/c.width,y=b.top+(p.y+.5)*b.height/c.height
      const covers=Array.from(document.querySelectorAll<HTMLElement>('#actors .actor, #bubble')).filter(el=>{
        const r=el.getBoundingClientRect(),s=getComputedStyle(el)
        return s.visibility==='visible'&&s.opacity!=='0'&&x>=r.left&&x<r.right&&y>=r.top&&y<r.bottom
      }).map(el=>el.id||el.innerText)
      return {x,y,width:b.width,canvas:document.elementFromPoint(x,y)===c,covers,
        rgba:Array.from(c.getContext('2d')!.getImageData(p.x,p.y,1,1).data)}
    },face)
    if(zoom)assert.ok(pixel.width>baseWidth)
    else baseWidth=pixel.width
    assert.deepEqual(pixel.rgba,rgba)
    assert.deepEqual(pixel.covers,[])
    assert.equal(pixel.canvas,true)
    await page.touchscreen.tap(pixel.x,pixel.y)
    await page.locator('#details strong').waitFor()
    assert.equal(await page.locator('#inspect').inputValue(),ids[3])
    assert.equal(await page.locator('#details strong').innerText(),'Dot-B · Human-1')
    assert.match(await page.locator('#clear').innerText(),/With Dot-B/)
    await history.getByText(question,{exact:true}).waitFor()
    await snap(zoom?'zoom':'fit')
    await page.locator('#details .dismiss').tap()
    await page.locator('#everyone').tap()
  }
  const roster=page.locator('#roster')
  const cards=await roster.evaluate((r:HTMLElement)=>{
    const box=r.getBoundingClientRect()
    return [r,...r.querySelectorAll<HTMLElement>('.member')].map(el=>{
      const b=el.getBoundingClientRect()
      return {text:el.innerText,overflow:el.scrollHeight-el.clientHeight,style:getComputedStyle(el).overflowY,
        inRow:b.top>=box.top-1 && b.bottom<=box.bottom+1,offscreen:b.left>=box.right}
    })
  })
  assert.equal(cards.length,5)
  for(const [i,card] of cards.entries()){
    assert.ok(card.overflow<=1 && card.inRow,'Vertical overflow in People '+i)
    assert.ok(!['hidden','clip'].includes(card.style),'Clipped People content')
    if(!i)continue
    assert.match(card.text,/Activity .+/)
    assert.match(card.text,/Since .+/)
    assert.ok(card.text.includes('ID '+ids[i-1].slice(0,10)) && card.text.includes(work))
  }
  assert.ok(cards[4].offscreen)
  await roster.focus()
  const last=page.locator('#roster .member').last().locator('.identity')
  for(let n=0;n<10 && !await last.evaluate((b:HTMLElement)=>b.matches(':focus-visible'));n++)await page.keyboard.press('Tab')
  await page.waitForFunction(()=>{
    const list=document.querySelector('#roster')!,card=list.querySelector('.member:last-child')!
    const b=card.getBoundingClientRect(),r=list.getBoundingClientRect()
    return !!card.querySelector('.identity:focus-visible') && b.left>=r.left-1 && b.right<=r.right+1
  })
  await snap('people')
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('#inspect').inputValue(),ids[3])
  await page.locator('#chat').focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('#work').getAttribute('aria-pressed'),'true')
  await history.getByText(topic,{exact:true}).waitFor()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('#chat').getAttribute('aria-pressed'),'true')
  await history.getByText(question,{exact:true}).waitFor()
  await snap('history')
  const messages:Message[]=(await call(0,'history')).messages
  assert.equal(messages.find(m=>m.id===ask.id)?.receipts[ids[0]],'stored')
  assert.deepEqual(failures,[])
})
