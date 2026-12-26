// Shared character artwork, independent of sessions, messages and room state.
const shirtColors=['#ffc03a','#8e79d5','#40ae8c','#f26956','#498ede','#ec77a8','#a1b84d','#eb8a48','#64c5cf','#9968b6']
const complexions=[['#ffcc99','#d68560'],['#da8757','#91483c'],['#f5a570','#b75943'],['#ad6648','#7c3e33']]
const hair=[['#582e32','#9c5035'],['#362344','#664068'],['#302336','#553746'],['#8f392d','#e96435'],['#354261','#55778d'],['#542e23','#9e5e3d']]

export function person(c:CanvasRenderingContext2D,a:{tone:number,hat:number,skin:number},x:number,y:number,u:number,dir=1,step=0,blink=false,pose=0){
 function R(x:number,y:number,w:number,h:number,f:string){
 c.fillStyle=f;c.fillRect(Math.round(x),Math.round(y),Math.round(w),Math.round(h))
}

 function pixels(x:number,y:number,grid:string[],map:Record<string,string>,unit:number){
 for(let j=0;j<grid.length;j++)for(let i=0;i<grid[j].length;i++){
   const k=grid[j][i];if(map[k])R(x+i*unit,y+j*unit,unit,unit,map[k])
 }
}

 const [skin,s]=complexions[a.skin], [h,l]=hair[a.hat]
 const palette:Record<string,string>={k:'#21192f',h,l,f:skin,s,c:shirtColors[a.tone],t:'#ffedcf',b:'#333858',p:'#575983',m:'#ab463f',w:'#fffdf4',g:'#fba55d'}
 c.save();c.translate(Math.round(x),Math.round(y));c.scale(dir*u,u)
 const draw=(dx:number,dy:number,...rows:string[])=>pixels(dx,dy,rows,palette,1)
 // Sneakers, walking legs and contrasting soles
 for(let side=0;side<2;side++){
   const gait=(side?1:-1)*step
   draw((side?0:-5)+Math.round(gait*2),-7-(gait>.5?1:0),'kppbk.','kbbbk.','kbbbk.','kbbbk.','ktttkk','kwwwwk','kkkkkk')
 }
 c.translate(0,-pose)
 if(a.hat===1)draw(-11,-28,'.kkkkk','khllhhk','khhhhhk','khhlhhk','.khhhk','.khhhk','khhhk.','khhk..','khk...','.k....')
 const swing=Math.round(step*2)
 draw(-7-swing,-14,'.kkk','kcck','kcck','kcck','kttk','kfsk','.kk.')
 draw(4+swing,-14,'kkk.','kcck','kcck','kcck','kttk','kfsk','.kk.')
 draw(-5,-16,'..kkkkkk..','.kccsscck.','kcccttccck','kcctwwtcck','kcctwktcck','kcctwwtcck','kcctwwtcck','kccccccctk','kkkkkkkkkk')
 // Different cuts keep the characters recognizable at room scale.
 if(a.hat===1||a.hat===5)draw(-5,-15,'.kcttttck.','kcccttccck','kcccccccck','ktcttcttck','kcccccccck','kbccccccbk','kbppppppbk','kbbbbbbbbk','kkkkkkkkkk')
 if(a.hat===2)draw(-5,-15,'.kccffcck.','kcccctccck','kcctctctck','kcctctctck','kcccccccck','kccttttcck','kcccttccck','kkkkkkkkkk')
 if(a.hat===3)draw(-5,-15,'.kcttttck.','kkccttcckk','kbccccccbk','kbpccccpbk','kbbbbbbbbk','kbpbbbbpbk','kbbppppbbk','kkkkkkkkkk')
 if(a.hat===4)draw(-5,-14,'ktccccccck','kttttttttk','kcccccccck','kttttttttk','kcccccccck','kttttttttk','kkkkkkkkkk')
 draw(-8,-28,'...kkkkkkkkkk...','..khhlllllhhhk..','.khllllhhllhhhk.','khllhhhhhhhhhhhk','khhhhhhhhhhssfhk','khhhhhhsssfffffk','khhhhhsffffffffk','khhhhsfffffffffk','khffhffffffffffk','khfsffffffffffsk','.khhfffffmfffsk.','..kkssffffffsk..','....kkkkkkkkk...')
 draw(0,-21,...(blink?['......','kk...k']:['kk...k','kk...k']))
 draw(-2,-19,'gg.....g')
 draw(1,-18,'..mk')
 if(a.hat===0)draw(-9,-32,'.....kkkkkkkk.....','...kkttcccccckk...','..ktccccccccccck..','.ktccccccccccccck.','.kcckcckcckcckcck.','kkkkkkkkkkkkkkkkkk','kctcccccccccctttck','kcccccccccccctktck','kkkkkkkkkkkkkkkkkk')
 if(a.hat===1){draw(-8,-30,'....kkkkkkkk..','..kkllllhhhhkk','.khhhhllllhhhh','khhhhhhhhhhhhh','khhhhhhkkhhhhh','khhhhhk..kkhhh','khhhhk.....kkk','khhhk.........','khhk..........');draw(-9,-23,'kkk','kck','ktk','kck','kkk')}
 if(a.hat===2){draw(-9,-30,'...kkk.kkkk.kk....','.kkllhkhllhkhhkk..','khlhhhhhhhhhlhhhk.','khhhhhlhhhhlhhhlhk','.khhlhhhlhhhhhhhhk','khhhhhhhhhhhhhhhk.','khhhhk.hhhk.kkk...','.khhk...kk........');draw(-1,-22,'kkkkk.kkk','kwkfkkkwk','kfkfk.kfk','.kkk...kk')}
 if(a.hat===3){draw(-8,-29,'...kkkkkkkkkk...','.kkllllllhhllkk.','khhlllhlhhlllhhk','khlllhhhhhhhhhhk','khhhhhhhhhhhlhhk','khhhhhhkhhhkhhhk','khhhhk..kkk.khhk','khhhhk.......kkk');draw(-8,-22,'khhhhk','khhhhk','khhhhk','khhhhk','khhlhk','khhhk.','kkkk..');draw(-5,-25,'tw','wt')}
 if(a.hat===4)draw(-8,-31,'....kkkkkkkkk','..kkttccccccck','.kttcccccccccck','ktcccccccccttcck','kccccccccccttcck','kcccccckkkkkkkkkkkkk','kkkkkkkccccccccccccck','.......kkkkkkkkkkkkk')
 if(a.hat===5)for(const j of [-10,3])draw(j,-32,'..kkk..','.kllhk.','khllhhk','khhhhhk','.khhhk.','..kck..')
 c.restore()
}
