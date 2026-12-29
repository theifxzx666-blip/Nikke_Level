'use strict';
// Fixed Chinese badge and inventory digit samples, normalized to a 128 px cell.
self.inventoryGlyphs = function(data) {
  function template(encoded) {
    const a=Float32Array.from(atob(encoded),c=>c.charCodeAt(0));
    const mean=a.reduce((s,v)=>s+v,0)/a.length;
    const norm=Math.sqrt(a.reduce((s,v)=>s+(v-mean)**2,0));
    return a.map(v=>(v-mean)/norm);
  }
  const mark=template(data.mark),hours=data.hours.map(template);
  const canvas=new OffscreenCanvas(128,128),ctx=canvas.getContext('2d',{willReadFrequently:true});
  const gray=new Uint8Array(128*128);
  function score(t,x,y,width,step=1) {
    let sum=0,sq=0,dot=0,k=0;
    while(k<t.length){
      let p=y*128+x;
      for(let j=0;j<width;j++,p+=step){
        const v=gray[p];sum+=v;sq+=v*v;dot+=v*t[k++];
      }
      y+=step;
    }
    return dot/Math.sqrt(Math.max(1,sq-sum*sum/k));
  }
  function badge(src,b){
    ctx.drawImage(src,b.x,b.y,b.w,b.h,0,0,128,128);
    const rgb=ctx.getImageData(0,0,128,128).data;
    for(let i=0;i<gray.length;i++)gray[i]=Math.min(rgb[i*4],rgb[i*4+1],rgb[i*4+2]);
    let blue=0;
    for(let y=17;y<40;y++)for(let x=14;x<42;x++){const k=(y*128+x)*4;if(rgb[k+2]-rgb[k]>28&&rgb[k+2]>145)blue++;}
    if(blue<12)return {score:0};
    const ranks=hours.map((t,i)=>{
      let best=-1;
      for(let y=9;y<=24;y++)for(let x=41;x<=51;x++)best=Math.max(best,score(t,x,y,27,2));
      return {h:[1,2,4,8,12,24][i],score:best};
    }).sort((a,b)=>b.score-a.score);
    return {...ranks[0],fourGap:ranks[0].score-ranks.find(r=>r.h===4).score,gap:ranks[0].score-ranks[1].score};
  }
  // Locate the quantity prefix independently of the number of digits.
  function prefix(wide=false){
    let best={score:0};
    for(let y=91;y<=107;y++)for(let x=24;x<=(wide?110:102);x++){
      const v=score(mark,x,y,11);
      if(v>best.score)best={score:v,x,y};
    }
    return best;
  }

  const labels=data.labels.map(([h,s])=>[h,template(s)]);
  const leading=data.labels.filter(([h])=>h===1||h===2).map(([h,t])=>{
    const raw=atob(t);
    return [h,template(btoa(Array.from({length:17},(_,i)=>raw.slice(i*25+3,i*25+17)).join('')))];
  });
  const thin=data.thin.map(template);
  function hour(){
    const ranks=new Map();
    for(const [h,t] of labels){
      let best=ranks.get(h)||0;
      for(let x=39;x<=49;x++)for(let y=16;y<=29;y++)best=Math.max(best,score(t,x,y,25));
      ranks.set(h,best);
    }
    const [a,b]=[...ranks].sort((a,b)=>b[1]-a[1]);
    let result=a[0];
    if(a[1]-b[1]<.025 && a[0]*b[0]===2){
      let peak=0;
      for(const [h,t] of leading){
        for(let x=42;x<=52;x++)for(let y=16;y<=29;y++){
          const v=score(t,x,y,14);
          if(v>peak){peak=v;result=h;}
        }
      }
    }
    return {h:result,score:a[1],gap:a[1]-b[1]};
  }
  // Only accept a complete run of narrow strokes with a common baseline.
  function strokes(p){
    let best={score:0,text:''};
    if(p.x<68)return best;
    for(let y=p.y-11;y<=Math.min(103,p.y-7);y++){
      function visit(x,text,min){
        if(x>=(p.y>=101?119:116)&&x<=125&&text.length>=2&&min>best.score)best={score:min,text};
        if(x>118)return;
        for(let d=0;d<2;d++){
          const w=d?10:7;
          for(let dx=-1;dx<=2;dx++){
            if(x+dx+w>128)continue;
            const v=score(thin[d],x+dx,y,w);
            if(v>.44)visit(x+dx+w,text+(d?'7':'1'),Math.min(v,min));
          }
        }
      }
      visit(p.x+11,'',1);
    }
    return best;
  }
  function lastDigit(p){
    const [one,seven]=thin.map((t,i)=>{
      let best=0;
      const w=i?10:7;
      for(let y=p.y-12;y<=Math.min(103,p.y-6);y++){
        for(let end=116;end<=125;end++)best=Math.max(best,score(t,end-w,y,w));
      }
      return best;
    });
    return {one,seven};
  }
  return {badge,prefix,hour,strokes,lastDigit};
};