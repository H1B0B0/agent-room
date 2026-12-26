import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {runInNewContext} from 'node:vm'
import assert from 'node:assert/strict'
import test from 'node:test'
const {createCanvas,loadImage}=createRequire(import.meta.url)('@napi-rs/canvas')
const html=readFileSync('Agent-Room-Loft.html','utf8')
const art=await Promise.all([...html.matchAll(/data:image\/png;base64,([A-Za-z0-9+\/=]+)/g)].map((m,i)=>{
 const path=i?'src/loft.png':'src/wall.png'
 assert.ok(readFileSync(path).equals(Buffer.from(m[1],'base64')))
 return loadImage(path)
}))
function open(){
 const source=html.split('<script>')[1].split('</script>')[0]
 assert.equal(art.length,2)
 assert.ok(!/\b(fetch|XMLHttpRequest|WebSocket|localStorage|eval|sendBeacon|indexedDB|require|process)\b/.test(source))
 const surface=createCanvas(1500,960),listeners={},buttons={go:{},actions:{replaceChildren(){}},full:{}}
 surface.style={}
 surface.addEventListener=(id,f)=>listeners[id]=f
 surface.getBoundingClientRect=()=>({left:0,top:0,width:750,height:480})
 const window={addEventListener(){},prompt:()=>null,matchMedia:()=>({matches:false})}
 const document={querySelector:()=>surface,getElementById:key=>buttons[key]}
 // Run the two image onload handlers with decoded data from the standalone HTML.
 const context={window,document,Image:class {},Option:class{},requestAnimationFrame:fn=>context.next=fn,art}
 const app=runInNewContext(source.replace('studio(canvas,picture,walls)','studio(canvas,art[1],art[0])')+'\npicture.onload();walls.onload()',context)
 context.next(50)
 return {...app,tap:(x,y)=>listeners.click({clientX:x/2,clientY:y/2}),wait:s=>{for(let i=0;i<20*s;i++)app.advance(.05);app.render()}}
}
test('Offices, direct thread and simulated plugin',()=>{
 const d=open()
 d.tap(696,580);assert.equal(d.state().overlay,'agent')
 d.press('Visit desk');d.wait(5)
 const id=d.state().channel;assert.equal(d.state().place.owner,1)
 assert.equal(d.state().notes.at(-1).txt,'Same ID. Two avatars.')
 d.press('< Loft');d.press('Visit Nova');assert.equal(d.state().channel,id)
 d.press('Plugins');d.wait(6);assert.equal(d.state().plugin,2)
})
test('Room creation, furniture, guests, additional wings and history',()=>{
 const d=open()
 d.press('Rooms  +');d.setPrompt(()=> 'Garden');d.press('+ Create room')
 d.press('Invite');d.press('Invite June');d.press('Done')
 d.press('Furnish');d.press('Sofa');d.press('Done')
 d.press('Write message');d.press('Hey, boss!')
 const id=d.state().channel
 d.press('+ Add wing');d.press('Furnish');d.press('Library');d.press('Done')
 d.press('< West');assert.equal(d.state().place.wings[0].slots[0],1)
 d.press('East >');assert.equal(d.state().place.wings[1].slots[0],4)
 d.press('< Loft');d.press('Rooms  +');d.press('Enter Garden')
 assert.equal(d.state().channel,id);assert.equal(d.state().place.wing,1)
 assert.equal(d.state().place.members.length,2)
 assert.ok(d.state().notes.some(n=>n.channel===id&&n.txt==='Hey, boss!'))
 d.press('Invite');d.press('Send back June');d.press('Done')
 assert.equal(d.state().place.members.length,1)
})
test('Invalid room code refused, 29 fictional members, three floors, individual offices',()=>{
 const d=open()
 d.setPrompt(()=> 'wrong');d.press('Room code');d.press('Enter code');assert.equal(d.state().count,5)
 d.press('Add 12 agents');d.press('Room code');d.press('Add 12 agents');d.wait(4)
 assert.equal(d.state().count,29);assert.equal(d.state().page,2)
 d.press('Rooms  +');d.press('More rooms');d.press('More rooms');d.press('Enter Yuki3’s office')
 assert.equal(d.state().place.owner,28);d.press('Meet up');d.wait(5);assert.equal(d.state().channel,2)
})
test('Human avatar, literal user input and mock PR refusal',()=>{
 const d=open()
 d.press('Wardrobe');d.press('Buns');d.press('Skin 3');d.press('Forest');d.press('Save look')
 const a=d.state().agents[0]
 assert.equal(a.hat,5);assert.equal(a.skin,2);assert.equal(a.desk,1)
 d.setPrompt(()=>'<script>test');d.press('Write message');d.press('Write your own…')
 assert.equal(d.state().notes.at(-1).txt,'<script>test')
 d.press('Review proposed fix');d.press('Decline');assert.equal(d.state().pr,3)
})
test('Full tour, pause, simulated review, reset',()=>{
 const d=open()
 d.press('Play tour');d.wait(6);assert.equal(d.state().place.owner,1)
 d.press('Pause');d.wait(5);d.press('Resume');d.wait(20);assert.equal(d.state().overlay,'furnish')
 d.wait(5);assert.equal(d.state().place.wings.length,2)
 d.wait(22);assert.equal(d.state().overlay,'pr');d.press('Simulate draft PR')
 assert.equal(d.state().pr,2);d.close();d.press('Reset');assert.equal(d.state().places.length,5)
})
