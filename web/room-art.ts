// Shared by the offline tour and the authenticated Duo viewer. Coordinates are 1088 × 816.
export function drawRoom(c:CanvasRenderingContext2D,wing:{rug:number,slots:number[]},t:number){
const ink='#292037',paper='#fff8e9',white='#fffdf5',hot='#fa784d'
const palettes=['#b74e41','#368575','#8e5b9e','#496cb1']
function R(x:number,y:number,w:number,h:number,f:string){
 c.fillStyle=f;c.fillRect(Math.round(x),Math.round(y),Math.round(w),Math.round(h))
}
function oval(x:number,y:number,rx:number,ry:number,f:string){
 c.fillStyle=f;c.beginPath();c.ellipse(x,y,rx,ry,0,0,Math.PI*2);c.fill()
}
function cut(x:number,y:number,w:number,h:number,f:string,d=4){
 R(x+d,y,w-d*2,h,f);R(x,y+d,d,h-d*2,f);R(x+w-d,y+d,d,h-d*2,f)
}
function frame(x:number,y:number,w:number,h:number,f=paper,shadow=3){
 if(shadow)cut(x,y+shadow,w,h,ink)
 cut(x,y,w,h,ink);cut(x+2,y+2,w-4,h-4,f,3)
}
function pixels(x:number,y:number,grid:string[],map:Record<string,string>,unit:number){
 for(let j=0;j<grid.length;j++)for(let i=0;i<grid[j].length;i++){
   const k=grid[j][i];if(map[k])R(x+i*unit,y+j*unit,unit,unit,map[k])
 }
}
function prop(x:number,k:number,col:string,t:number){
 if(k===5)return
 c.save();c.translate(x,414)
 oval(0,3,118,18,'#371f374f')
 function pot(px:number,py:number,u=4){
  pixels(px,py,['.....kk.....','..kk.kdk.kk.','.klgkkgkkglk','..kggkgkggk.','kk.kdgkgdk..','klgkkgkgkkk.','.kdggkggglk.','..kkkgkkkk..','..kkkkkkkk..','..kttttttk..','..kgrrrrrk..','...krrrrk...','...kkkkkk...'],{k:ink,d:'#226555',l:'#a6cb5d',g:'#51994f',t:'#fff6c4',r:'#bd513c'},u)
 }
 if(k===0){
  for(const z of [-114,88]){frame(z,-52,26,68,'#864734',0);R(z+4,-44,4,50,'#bf6243')}
  frame(-131,-72,262,36,'#a9593a');R(-126,-68,252,15,'#f9b86a');R(-126,-66,252,4,'#ffe0a2')
  frame(-44,-100,24,36,'#4e445b');frame(-100,-165,140,93,'#443551')
  R(-92,-157,124,70,'#192740');R(-87,-152,113,6,'#675980')
  for(let i=0;i<5;i++)R(-82+i%2*16,-138+i*10,22+(i*29)%50,4,[hot,'#89e9c4',white][i%3])
  if(t%1<.5)R(-54,-98,6,6,paper)
  frame(-76,-63,96,12,'#ccb8a7',0)
  for(let i=0;i<11;i++)R(-72+i*8,-60,5,4,ink)
  pot(53,-113)
 }else if(k===1){
  frame(-120,-95,240,99,col)
  for(let i=0;i<3;i++){frame(-104+i*69,-86,68,57,col,0);R(-99+i*69,-81,54,4,'#fff0c45e')}
  frame(-106,-40,212,37,col);R(-103,-37,206,6,'#fff0c44f')
  for(const n of [-127,97])frame(n,-56,30,63,col)
  frame(-87,-66,42,38,'#ffe2ac');R(-77,-51,20,6,col)
 }else if(k===2){
  pot(-79,-180,14);pot(-116,-81,7);pot(36,-114,10)
 }else if(k===3){
  for(let j=0;j<2;j++){
    const dx=j*96-94
    frame(dx,-179,92,190,'#414057');R(dx+6,-171,80,24,col)
    for(let i=0;i<6;i++){frame(dx+8,-140+i*23,76,19,ink,0);R(dx+13,-135+i*23,30,6,'#5d5872');R(dx+63,-135+i*23,8,7,(i+t*3)%4<2?'#75f4bc':hot)}
  }
 }else{
   frame(-105,-155,210,164,'#854235')
   for(let j=0;j<3;j++){
    R(-97,-146+j*50,194,44,ink)
    for(let i=0;i<13;i++){
      const h=21+((i*19+j*7)%21)
      R(-94+i*14,-102+j*50-h,12,h,[col,'#d58c45','#508279',paper,'#bf5340'][(i+j)%5])
      R(-93+i*14,-96+j*50-h,10,3,'#ffecb3')
    }
   }
   pot(30,-203)
 }
 c.restore()
}

 const col=palettes[wing.rug]

 frame(94,486,900,250,col,6)
 for(const j of [9,20,28]){
  R(94+j,486+j,900-j*2,3,'#ffe4ac');R(94+j,736-j,900-j*2,3,'#ffe4ac')
  R(94+j,486+j,3,250-j*2,'#ffe4ac');R(994-j,486+j,3,250-j*2,'#ffe4ac')
 }
 for(let i=0;i<18;i++)for(let j=0;j<7;j++){
   const x=145+i*46,y=518+j*30
   R(x,y,6,15,'#ffebc146');R(x-5,y+5,16,5,'#ffebc146')
 }
 wing.slots.forEach((k,i)=>prop(170+i*374,k,col,t))
}
