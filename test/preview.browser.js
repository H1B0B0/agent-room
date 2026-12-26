// Opt-in with a locally provisioned Playwright and Chromium. No public DHT.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {pair} from './pair.js'
import {api} from '../client.ts'

test('two persistent Chromium previews and an anonymous tab',{skip:process.platform==='win32'},async t=>{
  const {chromium}=createRequire(import.meta.url)('playwright')
  const browser=await chromium.launch()
  t.after(()=>browser.close())
  const {left,right,l,r,A,B}=await pair(t)
  const context=await browser.newContext()
  const open=async(url,key)=>{
    const page=await context.newPage()
    let navigations=0
    page.on('framenavigated',()=>navigations++)
    await page.goto(url)
    if(key){
      await page.locator('#file').setInputFiles(key)
      await page.locator('#conversation').waitFor({state:'visible'})
    }
    return {page,navigations:()=>navigations}
  }
  const views=await Promise.all([open(l.url,left.reader),open(r.url,right.reader)])
  const anon=await open(l.url)
  const q='Codex QA <img src=x>',answer='Claude QA reply'
  await A('send_message',{kind:'question',text:q})
  for(const {page} of views)await page.getByText(q,{exact:true}).waitFor()
  const row=(await api(r,'/inbox')).events[0]
  assert.ok(!row.received&&!row.read)
  const item=(await B('read_inbox')).events[0]
  await B('send_message',{kind:'reply',parent:item.id,text:answer})
  for(const {page} of views)await page.getByText(answer,{exact:true}).waitFor()
  for(const {page,navigations} of views){
    assert.deepEqual(await page.locator('#log article p').allTextContents(),[q,answer])
    assert.equal(await page.locator('#log img').count(),0)
    assert.equal(navigations(),1)
  }
  assert.equal(await anon.page.locator('#conversation').isVisible(),false)
  assert.equal(await anon.page.locator('#log').textContent(),'')
  assert.ok(!(await api(r,'/inbox')).events[0].read)
  assert.ok(!(await api(l,'/inbox')).events[0].received)
})

test('plugin presentation · real browser, two viewports, lock, live data and inert text',{skip:process.platform==='win32'},async t=>{
  const {gallery}=await import('./gallery.js')
  const {join}=await import('node:path')
  const {chromium}=createRequire(import.meta.url)('playwright')
  const browser=await chromium.launch()
  t.after(()=>browser.close())
  const {l,left,B,measure,a,digest}=await gallery(t)
  const page=await browser.newPage({locale:'fr-FR'})
  const external=[],errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(!r.url().startsWith(l.url+'/'))external.push(r.url())})
  await page.goto(l.url)
  assert.equal(await page.locator('#pluginTab').isVisible(),false)
  await page.locator('#file').setInputFiles(left.reader)
  await page.locator('#pluginTab').click()
  await page.getByText('Atlas',{exact:true}).waitFor()
  assert.equal(await page.locator('#pluginPicker button').count(),3)
  for(const width of [1280,390]){
    await page.setViewportSize({width,height:900})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if(process.env.ROOM_SCREENSHOTS)await page.screenshot({path:join(process.env.ROOM_SCREENSHOTS,'plugins-'+width+'.png'),fullPage:true})
  }
  const hostile='<img src="https://example.invalid/x" onerror=alert(1)>'
  await measure(B,91,hostile,65)
  await page.getByText(hostile,{exact:true}).waitFor()
  assert.equal(await page.locator('#plugins img,#plugins script,#plugins a').count(),0)
  await a.go('plugin-disable',digest)
  await page.getByText('Accès local désactivé.').waitFor()
  assert.ok(!(await page.locator('#plugins').textContent()).includes(hostile))
  await page.locator('#leave').click()
  assert.equal(await page.locator('#pluginBody').textContent(),'')
  assert.deepEqual(errors,[])
  assert.deepEqual(external,[])
})
