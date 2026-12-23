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
