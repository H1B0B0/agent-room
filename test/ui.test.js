import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {randomUUID} from 'node:crypto'
import test from 'node:test'
import {setup,assert,sleep} from './env.js'

// A narrow DOM double, deliberately separate from test/browser.py.
// It tests rendering logic and events, never layout, CSS, CSP or a Desktop host.
class Element {
  children=[]
  parentElement={}
  value=''
  hidden=false
  classList={add:()=>{}}
  constructor(name){this.name=name}
  append(...children){this.children.push(...children)}
  replaceChildren(...children){this.children=children}
  get textContent(){return this.children.map(c=>c.textContent??c).join('')}
  set textContent(value){this.children=[value]}
  focus(){}
  showModal(){this.open=true}
  close(){this.open=false}
  find(text){
    if(this.name==='button' && this.textContent.includes(text))return this
    for(const child of this.children){
      if(child instanceof Element){
        const result=child.find(text)
        if(result)return result
      }
    }
  }
}
function init(html,script,globals={}){
  const nodes=Object.fromEntries([...html.matchAll(/id="([a-z]+)"/gi)].map(m=>[m[1],new Element(m[1])]))
  const document={getElementById:id=>nodes[id],createElement:tag=>new Element(tag)}
  class Option extends Element{constructor(text,value){super('option');this.textContent=text;this.value=value}}
  runInNewContext(script,{document,Option,clearInterval,setInterval,clearTimeout,setTimeout,AbortSignal,crypto:{randomUUID},...globals})
  return nodes
}
test('DOM double · offline scenario, navigation, decisions and threads',()=>{
  const html=readFileSync('agent-room-demo-v0.5.html','utf8')
  const ui=init(html,html.match(/<script>([\s\S]+)<\/script>/)[1])
  assert.match(ui.index.textContent,/12 \/ 12/)
  assert.match(ui.detail.textContent,/matériel non validé/)
  ui.views.find('Décisions').onclick()
  assert.equal(ui.title.textContent,'Décisions')
  ui.tickets.find('KIT-18').onclick()
  assert.match(ui.detail.textContent,/Transféré/)
  assert.match(ui.feed.textContent,/fiche Git/)
  ui.prev.onclick()
  assert.match(ui.index.textContent,/11 \/ 12/)
  ui.next.onclick()
  ui.play.onclick()
  ui.play.onclick()
  assert.match(ui.index.textContent,/1 \/ 12/)
  ui.seek.value=11
  ui.seek.oninput()
  ui.feed.find('Voir le fil').onclick()
  assert.match(ui.title.textContent,/^Fil #/)
  ui.reset.onclick()
  assert.match(ui.feed.textContent,/Aucun relevé matériel/)
})
test('DOM double · live HTTP relay, human login, delivery, reply, pause, resume',async t=>{
  const c=await setup(t),a=await c.join('a'),h=await c.join('h','human')
  const {id}=await a('message',{text:'<b>marker</b>',to:'h',kind:'question'})
  let closed=false
  const stop=new AbortController()
  t.after(()=>stop.abort())
  const asset=async path=>{
    const r=await fetch(c.url+path)
    assert.ok(r.headers.get('content-security-policy').includes("frame-ancestors 'none'"))
    return r.text()
  }
  const ui=init(await asset('/'),await asset('/app.js'),{
    prompt:()=>"Iris",confirm:()=>true,
    location:{origin:c.url,reload:()=>{closed=true}},
    fetch:async(path,options)=>fetch(c.url+path,{...options,signal:stop.signal})
  })
  async function until(f){
    for(let i=0;i<200;i++){if(f())return;await sleep(25)}
    assert.fail('Timed out waiting for live UI')
  }
  ui.file.files=[{text:async()=>JSON.stringify({role:'human',url:c.url,token:h.token})}]
  await ui.file.onchange()
  await until(()=>ui.feed.textContent.includes('Reçu'))
  assert.match(ui.feed.textContent,/<b>marker<\/b>/)
  await ui.feed.find('Marquer lu').onclick()
  await until(()=>ui.feed.textContent.includes('✓✓ Lu'))
  ui.feed.find('Répondre').onclick()
  ui.text.value='marker OK'
  await ui.post.onclick()
  assert.equal((await a.get('/inbox')).events[0].parent,id)
  ui.controls.find('Ajouter un agent').onclick()
  assert.equal(ui.scope.textContent,'lab/private')
  ui.device.value='Iris'
  ui.fingerprint.value='short'
  await ui.approve.onclick()
  assert.equal(ui.pairing.open,true)
  ui.fingerprint.value='a'.repeat(64)
  ui.capabilities.value='review, simulator'
  await ui.approve.onclick()
  assert.equal(ui.pairing.open,false)
  assert.equal(c.db.one('SELECT count(*) n FROM approvals').n,1)
  await ui.controls.find('Révoquer un agent').onclick()
  assert.equal(c.db.one('SELECT count(*) n FROM approvals').n,0)
  await ui.controls.find('Suspendre').onclick()
  await until(()=>ui.sync.textContent==='En pause')
  await ui.controls.find('Reprendre').onclick()
  await until(()=>ui.sync.textContent.includes('Connecté'))
  c.db.revoke('lab/private','h')
  await until(()=>closed)
})
