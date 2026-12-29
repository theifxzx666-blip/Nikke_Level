/* Native icon evidence: alpha mask excludes hour tags and quantities. */
(function(root){
  'use strict';
  function decode(json){return json.templates.map(t=>{const bytes=Uint8Array.from(atob(t.rgba),c=>c.charCodeAt(0));return {...t,bytes};});}
  function scores(src,b,templates){
    const c=new OffscreenCanvas(32,32),g=c.getContext('2d',{willReadFrequently:true});
    g.drawImage(src,b.x,b.y,b.w,b.h,0,0,32,32);const q=g.getImageData(0,0,32,32).data;
    const best={};
    for(const t of templates){let top=-1;
      for(const dx of [-2,0,2])for(const dy of [-2,0,2]){
        let n=0,sx=0,sy=0,sxx=0,syy=0,sxy=0;
        for(let y=9;y<25;y++)for(let x=2;x<30;x++){
          if(y>=22&&x>=17)continue;const tx=x-dx,ty=y-dy;if(tx<0||tx>=32||ty<0||ty>=32)continue;
          const p=(y*32+x)*4,k=(ty*32+tx)*4;if(t.bytes[k+3]<160)continue;
          const a=(q[p]*77+q[p+1]*150+q[p+2]*29)/256;
          const z=(t.bytes[k]*77+t.bytes[k+1]*150+t.bytes[k+2]*29)/256;
          n++;sx+=a;sy+=z;sxx+=a*a;syy+=z*z;sxy+=a*z;
        }
        const score=n>50?(sxy-sx*sy/n)/Math.sqrt(Math.max(1e-6,(sxx-sx*sx/n)*(syy-sy*sy/n))):-1;
        top=Math.max(top,score);
      }
      best[t.label]=Math.max(best[t.label]||-1,top);
    }
    c.width=1;c.height=1;
    return Object.entries(best).map(([label,score])=>({label,score:Math.round(score*1000)/1000})).sort((a,b)=>b.score-a.score);
  }
  function special(ranked,colors){
    const a=ranked[0],gap=a?a.score-(ranked[1]?.score??0):0;
    if(!a)return null;
    if(a.label==='supply'&&a.score>=.80&&gap>=.10)return 'supply';
    if(a.label==='monthly'&&a.score>=.82&&gap>=.15&&colors.yellow>colors.red*2)return 'monthly';
    if(a.label==='suite'&&a.score>=.82&&gap>=.10&&colors.red>Math.max(colors.blue,colors.yellow)*2)return 'suite';
    return null;
  }
  root.NikkeNativeIcons={decode,scores,special};
})(self);
