'use strict';
// Compare the upper icon independently of the count and unit printed below it.
self.inventoryResources = function(bitmap,pixels,templates){
  const refs=Object.entries(templates).map(([key,s])=>{
    const a=Float32Array.from(atob(s),c=>c.charCodeAt(0));
    const mean=a.reduce((v,w)=>v+w)/a.length;
    const norm=Math.sqrt(a.reduce((v,w)=>v+(w-mean)**2,0));
    return [key,a.map(v=>(v-mean)/norm)];
  });
  const ctx=new OffscreenCanvas(32,32).getContext('2d',{willReadFrequently:true});
  ctx.imageSmoothingQuality='high';
  function classify(b){
    ctx.drawImage(bitmap,b.x,b.y,b.w,b.h,0,0,32,32);
    const rgba=ctx.getImageData(0,0,32,32).data;
    const gray=Float32Array.from({length:1024},(_,i)=>rgba[4*i]*.299+rgba[4*i+1]*.587+rgba[4*i+2]*.114);
    const ranks=refs.map(([key,t])=>{
      let best=0;
      for(let y=2;y<=6;y++)for(let x=2;x<=6;x++){
        let k=0,sum=0,sq=0,dot=0;
        for(let dy=0;dy<17;dy++)for(let dx=0;dx<24;dx++){
          const v=gray[(y+dy)*32+x+dx];sum+=v;sq+=v*v;dot+=v*t[k++];
        }
        best=Math.max(best,dot/Math.sqrt(Math.max(1,sq-sum*sum/k)));
      }
      return {key,score:best};
    }).sort((a,b)=>b.score-a.score);
    const key=ranks[0].key;
    let color=0;
    for(let y=5;y<21;y++)for(let x=5;x<27;x++){
      const i=4*(32*y+x),r=rgba[i],g=rgba[i+1],b=rgba[i+2];
      if(key==='bare_credit'?r>b+35&&g>b+13:key==='bare_battle'?b>r+45&&g>r+25:r>g+45&&r>b+45)color++;
    }
    return color>=5&&ranks[0].score>.82&&ranks[0].score-ranks[1].score>.09?ranks[0]:null;
  }
  // Standalone crops and the three enhancement cards have no repeated grid.
  function loose(){
    const mask=NikkeLayout.grayOf(pixels);
    for(let i=0;i<mask.length;i++)mask[i]=mask[i]<183?1:0;
    return NikkeLayout.components(mask,pixels.width,pixels.height,80)
      .filter(b=>b.w>=32&&b.w/b.h>.85&&b.w/b.h<1.13)
      .sort((a,b)=>b.w-a.w).slice(0,40);
  }
  return {classify,loose};
};
