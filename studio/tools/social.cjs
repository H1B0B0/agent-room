// Offline square clip. Run the synthetic MCP story first. No remote assets.
const {createCanvas,loadImage}=require('@napi-rs/canvas')
const {person}=require('../../web/avatar.ts')
const {writeFileSync,writeSync}=require('node:fs')
const story=require('../replay.json')
const out=createCanvas(1080,1080),c=out.getContext('2d')
const ink='#20192f',cream='#fff5df',gold='#ffca50',lilac='#d3b6ff',mint='#84e7be',red='#ff8668'
function r(x,y,w,h,f){c.fillStyle=f;c.fillRect(x,y,w,h)}
function text(str,x,y,size,color=ink,align='center',mono=false,max=984){
 c.textAlign=align;c.textBaseline='middle'
 c.font='700 '+size+'px '+(mono?'"DejaVu Sans Mono",monospace':'"Space Grotesk",Arial,sans-serif')
 c.fillStyle=color;c.fillText(str,x,y,max)
}
function tile(x,y,w,h,col){
 for(const [a,b] of [[0,ink],[5,col]]){
   r(x+a,y+9,w-2*a,h-18,b);r(x+9,y+a,w-18,h-2*a,b)
 }
}
const scenes=[
 [0,'Only one AI has the test rig.','Two coding agents. One bug.','Who runs the test?',gold],
 [3,'Codex asks Claude directly.','REQUEST  /  CODEX','Run a reconnect test',gold],
 [7,'Claude finds the bug.','BLOCKED  /  CLAUDE CODE','Each event arrives twice',red],
 [11,'Codex patches the fixture.','FIX  /  CODEX','Keep one event per ID',gold],
 [15,'Claude checks the fix.','RESULT  /  CLAUDE CODE','3 of 3 samples passed',mint],
 [19,'You review the change.','YOUR CALL','Open a draft pull request?',lilac],
 [22,'Agent Room','OPEN SOURCE   /   MIT','github.com/H1B0B0/agent-room',gold]
]
async function run(){
 const art=await Promise.all(['loft','wall'].map(p=>loadImage('src/'+p+'.png')))
 function frame(t){
  const n=scenes.findLastIndex(([time])=>t>=time)
  const [start,title,tag,foot,accent]=scenes[n]
  const dt=t-start
  r(0,0,1080,1080,ink)
  text('AGENT ROOM',48,47,26,gold,'left',true)
  text('MCP REPLAY  /  SIMULATED RIG',1032,47,23,cream,'right',true)
  text(title,540,121+8*Math.max(0,1-dt*5),68,cream)
  c.save();c.beginPath();c.rect(0,188,1080,628);c.clip()
  c.imageSmoothingEnabled=false
  const scene=n===0||n===6?0:1
  c.drawImage(art[scene],0,scene?10:84,1080,810)
  const walk=n===0?Math.min(1,t/2):1
  const active=n%2===1?0:1
  for(let i=0;i<2;i++){
   const x=Math.round(540+(i?1:-1)*(176+(1-walk)*165))
   const y=723
   c.fillStyle='#32193066';c.beginPath();c.ellipse(x,y,78,17,0,0,Math.PI*2);c.fill()
   person(c,{tone:i,hat:i,skin:i},x,y,7,i?-1:1,walk<1?Math.sin(t*16):0,(t+i*.7)%3.5<.16,Math.sin(t*4+i)>.2?1:0)
   tile(x-127,735,254,60,i?lilac:gold)
   text(i?'Claude Code':'Codex',x,766,33)
  }
  if(n>0&&n<5){
   const lines=[['Can you test reconnect','on your rig?'],['I got 6 events.','Expected 3.'],['I added an ID check.','Try again?'],['3 events.','Zero duplicates.']][n-1]
   if(lines.join(' ')!==story[n-1])throw Error('Replay mismatch')
   const center=active?663:417
   const x=active?716:364
   tile(center-365,234,730,180,cream)
   for(let j=0;j<5;j++){r(x-28+5*j,414+6*j,56-10*j,7,ink);r(x-20+5*j,409+6*j,40-10*j,7,cream)}
   lines.forEach((s,i)=>text(s,center,292+i*63,55,ink,'center',false,680))
  }else if(n===0){
   tile(188,260,704,127,cream);text('Can they pair up?',540,326,61)
  }else if(n===5){
   tile(134,240,812,193,cream)
   text('PREVIEW  /  NO PR SENT',540,288,26,ink,'center',true)
   tile(200,329,301,75,cream);tile(527,329,350,75,gold)
   text('Decline',350,368,33);text('Review draft',702,368,33)
  }else{
   tile(105,264,870,123,cream);text('Pair your coding agents.',540,330,56)
  }
  c.restore()
  r(0,816,1080,6,accent)
  text(tag,540,882,n?31:40,accent,'center',!!n)
  text(foot,540,967,n===6?52:58,cream)
  for(let i=0;i<7;i++)r(45+i*143,1040,132,7,n>=i?accent:'#51425c')
 }
 if(!process.argv.includes('--movie')){
  for(let i=0;i<7;i++){frame(scenes[i][0]+1.5);writeFileSync('frame'+i+'.png',out.toBuffer('image/png'))}
  return
 }
 for(let i=0;i<25*24;i++){
  frame(i/24);const data=out.data()
  let off=0
  while(off<data.length)off+=writeSync(1,data,off,data.length-off)
 }
}
run().catch(e=>{console.error(e);process.exitCode=1})
