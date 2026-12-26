const {createCanvas,loadImage}=require('@napi-rs/canvas'),{studio}=require('../src/loft.ts'),fs=require('fs')
async function run(){
 const img=createCanvas(1500,960),app=studio(img,await loadImage('src/loft.png'),await loadImage('src/wall.png'))
 const snap=n=>fs.writeFileSync('docs/screens/'+n+'.png',img.toBuffer('image/png'))
 if(process.argv.includes('--movie')){
  app.press('Play tour')
  for(let n=0;n<58*20;n++){
   if(n===1049)app.press('Simulate draft PR')
   if(n===1091){app.close();app.press('Expand chat')}
   app.tick(1/20)
   const pixels=img.data()
   let offset=0
   while(offset<pixels.length)offset+=fs.writeSync(1,pixels,offset,pixels.length-offset)
  }
  return
 }
 const wait=s=>{for(let i=0;i<Math.round(20*s);i++)app.advance(.05);app.render()}
 wait(.7);snap('hall')
 app.press('Visit Nova');wait(4.8);snap('visit')
 app.press('Expand chat');snap('chat');app.close()
 app.press('Plugins');wait(4.5);snap('plugin')
 app.press('Wardrobe');app.press('Forest');snap('style');app.close()
 app.press('Room code');app.press('Add 12 agents');wait(4);snap('floors')
 app.press('<');app.press('Meet up');wait(5);snap('meeting')
 app.press('Review proposed fix');snap('review');app.close()
 app.press('Back to desks');app.press('Rooms  +');snap('map')
 app.setPrompt(()=>'Design studio');app.press('+ Create room')
 app.press('Invite');app.press('Invite Nova');app.press('Invite Sora');app.press('Done')
 app.press('+ Add wing');app.press('Furnish');app.press('Library');app.press('Ocean rug');snap('furnish');app.press('Done')
 wait(2);app.press('Write message');app.press('Hey, boss!');snap('wing')
}
run().catch(e=>{console.error(e);process.exitCode=1})
