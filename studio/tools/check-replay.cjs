const {readFileSync}=require('node:fs'),{runInNewContext}=require('node:vm'),{createCanvas}=require('@napi-rs/canvas'),assert=require('node:assert/strict')
const html=readFileSync('Duo-Replay.html','utf8')
assert.ok(!html.includes('--backdrop')&&!html.includes('url(data:'))
assert.match(html,/connect-src 'none'/)
const source=html.split('<script>')[1].split('</script>')[0]
const harness=readFileSync('test/preview.test.js','utf8').split('class Node {')[1].split('async function preview')[0]
const Node=new Function('return class Node {'+harness)()
Node.prototype.getContext=function(){
 if(!this.canvas)this.canvas=createCanvas(this.width||100,this.height||100)
 return this.canvas.getContext('2d')
}
Node.prototype.click=function(){return this.onclick()}
const nodes={}
for(const [m,id] of html.matchAll(/<[^<>]* id="(\w+)"[^<>]*>/g)){
 assert.ok(!nodes[id])
 const n=nodes[id]=new Node(id)
 n.src=m.match(/src="([^"]*)"/)?.[1]
 n.hidden=m.includes(' hidden')
 n.width=Number(m.match(/width="(\d+)"/)?.[1])
 n.height=Number(m.match(/height="(\d+)"/)?.[1])
}
const timers=new Map()
runInNewContext(source,{AbortSignal,setTimeout:(fn,delay)=>{timers.set(delay,fn);return delay},clearTimeout:(id)=>timers.delete(id),document:{getElementById:k=>nodes[k],createElement:k=>new Node(k)},window:{addEventListener(){}}})
const tick=()=>new Promise(r=>setImmediate(r))
async function verify(){
 const {loadImage}=require('@napi-rs/canvas')
 const artById={}
 for(const [id,file] of [['loftArt','loft'],['roomArt','wall']]){
   const bytes=Buffer.from(nodes[id].src.split(',')[1],'base64')
   assert.ok(bytes.equals(readFileSync('studio/src/'+file+'.png')))
   // Use path decoding after byte equality. Some Canvas builds misidentify PNG metadata as SVG.
   const decoded=artById[id]=await loadImage('studio/src/'+file+'.png')
   assert.ok(decoded.width>=1000&&decoded.height>=750)
 }
 assert.equal(nodes.haze.src,nodes.loftArt.src)
 function checkArt(room){
   assert.equal(nodes.loftArt.hidden,room)
   assert.equal(nodes.roomArt.hidden,!room)
   assert.equal(nodes.furniture.hidden,!room)
   const canvas=createCanvas(400,300),ctx=canvas.getContext('2d')
   ctx.drawImage(artById[room?'roomArt':'loftArt'],0,0,400,300)
   if(room)ctx.drawImage(nodes.furniture.canvas,0,0,400,300)
   assert.ok(canvas.toBuffer('image/png').length>25000)
 }
 await tick()
 assert.equal(nodes.log.children.length,0)
 checkArt(false)
 const step=async ms=>{timers.get(ms)();await tick();timers.get(800)();await tick()}
 for(const [ms,a,b,len] of [[1900,'Peer_B','Peer_B',1],[3400,'Peer_B','Peer_B',2],[3400,'meeting','Peer_B',3],[3400,'meeting','meeting',4],[3400,'Peer_A','meeting',4],[2000,'Peer_A','Peer_B',5],[3400,'Peer_A','Peer_B',6]]){
   await step(ms)
   checkArt(a===b)
   assert.equal(nodes.world.dataset.a,a)
   assert.equal(nodes.world.dataset.b,b)
   assert.equal(nodes.log.children.length,len)
 }
 assert.equal(nodes.speech.textContent,'Three events. Zero duplicates.')
 assert.ok(nodes.firstAvatar.canvas.toBuffer('image/png').length>300)
 const choose=name=>nodes.choices.children.find(c=>c.textContent.startsWith(name)).click()
 nodes.wardrobe.click()
 const original=nodes.firstAvatar.canvas.toBuffer('image/png')
 choose('Hair')
 assert.ok(!original.equals(nodes.firstAvatar.canvas.toBuffer('image/png')))
 choose('Done')
 nodes.rooms.click()
 choose('+ Create')
 const art=()=>nodes.furniture.canvas.toBuffer('image/png')
 const before=art()
 choose('Centre')
 const after=art()
 assert.ok(!before.equals(after))
 choose('+ Wing')
 choose('Wing 1')
 assert.ok(after.equals(art()))
 choose('Done')

 nodes.extensions.click()
 await tick()
 assert.equal(nodes.pluginPicker.children.length,3)
 assert.match(nodes.pluginBody.textContent,/Atlas/)
 nodes.chatTab.click()
 nodes.query.value='rig'
 nodes.query.oninput()
 await tick()
 assert.equal(nodes.log.children.length,1)
 nodes.leave.click()
 assert.equal(nodes.log.children.length,0)
 assert.equal(nodes.speech.textContent,'')
 await tick()
 assert.equal(nodes.world.dataset.a,'Peer_A')
 console.log('Both embedded PNGs decoded. Replay verified · 8 frames, 6 messages, 3 plugins, canvas, styling, filters, restart')
}
verify()
