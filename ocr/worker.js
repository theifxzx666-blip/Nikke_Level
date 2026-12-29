'use strict';
/* One worker per batch, sequential images; terminate cancels the whole batch. */
importScripts('resources.js?v=20261229e','glyphs.js?v=20261229e', 'model.js?v=20261230c', 'layout.js?v=20261229e', 'icons.js?v=20261230a');
function canvas(w, h) { return new OffscreenCanvas(Math.max(1,Math.round(w)), Math.max(1,Math.round(h))); }
function crop(src, b, roi, scale, smooth) {
  const x=b.x+b.w*roi[0], y=b.y+b.h*roi[1], w=b.w*roi[2], h=b.h*roi[3];
  const c=canvas(w*scale,h*scale), g=c.getContext('2d');
  g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);
  g.imageSmoothingEnabled=!!smooth;g.drawImage(src,x,y,w,h,0,0,c.width,c.height);return c;
}

function rarity(pixels,b){
  const votes={blue:0,purple:0,gold:0};let n=0;
  for(let y=Math.floor(b.h*.89);y<b.h*.96;y++)for(let x=Math.ceil(b.w*.09);x<b.w*.39;x++){
    const i=((b.y+y)*pixels.width+b.x+x)*4,d=pixels.data;
    const r=d[i],g=d[i+1],v=d[i+2];n++;
    if(v-r>55&&g-r>30)votes.blue++;
    else if(v-g>50&&r-g>25)votes.purple++;
    else if(r-v>65&&g-v>35)votes.gold++;
  }
  return Object.keys(votes).find(k=>votes[k]>n*.32)||null;
}
let metrics,assetsPromise;
function assets(){
  if(!assetsPromise)assetsPromise=Promise.all(['resource-icons.json?v=20261229e','glyphs.json?v=20261229e','special-templates.json?v=20261230a','icon-templates.json?v=20261229e'].map(async path=>{
    const r=await fetch(new URL(path,self.location.href));if(!r.ok)throw Error('识别模板加载失败');return r.json();
  })).then(([resources,glyphs,special,ordinary])=>({resources,glyphs,special:NikkeNativeIcons.decode(special),ordinary:NikkeNativeIcons.decode(ordinary)})).catch(e=>{assetsPromise=null;throw e;});
  return assetsPromise;
}
async function read(c) {
  const start=performance.now();metrics.readCalls++;
  try { return await NikkeOCRWeb.recOne(c,{x:0,y:0,w:c.width,h:c.height}); }
  finally { metrics.readMs+=performance.now()-start;c.width=1;c.height=1; }
}
self.onmessage = async function (event) {
  const {file, id} = event.data;let bitmap;const started=performance.now();metrics={readCalls:0,readMs:0};
  const send=(type,payload)=>postMessage({type,id,...payload});
  try {
    if(typeof OffscreenCanvas!=='function'||typeof createImageBitmap!=='function')throw Error('当前浏览器缺少本地识别能力，请更新浏览器或手动填写');
    send('progress',{message:'正在读取图片…'});
    bitmap=await createImageBitmap(file);
    if(bitmap.width*bitmap.height>16000000||Math.max(bitmap.width,bitmap.height)>10000)throw Error('图片尺寸过大，请裁出背包区域后重试（最多1600万像素）');
    const pixels=NikkeLayout.imageDataOf(bitmap), grid=NikkeLayout.detectGridEx(pixels);
    const boxes=grid.boxes.filter(b=>b.x>=0&&b.y>=0&&b.x+b.w<=bitmap.width&&b.y+b.h<=bitmap.height&&b.w/b.h>.82&&b.w/b.h<1.22);
    const data=await assets(),res=inventoryResources(bitmap,pixels,data.resources);
    const held=[];
    function locate(b){
      const match=res.classify(b);
      if(!match||held.some(a=>Math.abs(a.b.x-b.x)<b.w*.4&&Math.abs(a.b.y-b.y)<b.h*.4))return;
      held.push({...match,b});
    }
    boxes.forEach(locate);
    if(boxes.length<16)res.loose().forEach(locate);
    if(boxes.length>300)throw Error('本图物品格过多，请裁出需要导入的区域后重试');
    const glyph=inventoryGlyphs(data.glyphs),specialTemplates=data.special;
    send('progress',{message:'正在定位小时箱和数量标记…'});
    const marks=boxes.map(b=>{
      const badge=glyph.badge(bitmap,b);
      const hour=badge.score>.52?glyph.hour():null;
      const validHour=hour&&hour.score>=.72&&(badge.score>.66||hour.score>=.86&&hour.gap>=.06);
      const colors=NikkeLayout.contentColors(pixels,[b.x,b.y,b.w,b.h]);
      const specialScores=NikkeNativeIcons.scores(bitmap,b,specialTemplates);
      let family=NikkeNativeIcons.special(specialScores,colors);
      const band=rarity(pixels,b),[first,next]=specialScores;
      const weakMonth=!family&&!validHour&&band==='gold'&&first.label==='monthly'&&first.score>=.74&&first.score-next.score>=.17&&colors.yellow>colors.red*2;
      if(weakMonth)family='monthly';
      if(!family&&!validHour)return {};
      // Quantity and stroke scans are expensive; skip all unrelated grid cells.
      const p=glyph.prefix(b.w<65),last=glyph.lastDigit(p),strokes=glyph.strokes(p);
      const evidence={band,weakMonth,p,last,strokes,family,specialScores};
      if(!validHour)return evidence;
      // A valid hour badge remains the ordinary-box path, except the suite family.
      return {...evidence,family:family==='suite'?family:null,badge,hour};
    });
    metrics.locateMs=Math.round(performance.now()-started);
    const scanProfile=(!held.length&&!marks.some(m=>m.p))||(held.length===3&&boxes.length<16);
    {
    send('progress',{message:self.NikkeOCRWeb?.state.ready?'正在复用已就绪的识别模型…':'正在准备识别模型（首次加载约49 MiB，已有浏览器缓存会复用）…'});
    if(!self.NikkeOCRWeb)importScripts('vendor/ort.min.js', 'vendor/dict_small.js', 'engine.js?v=20261230c');
    await NikkeOCRWeb.init({recognitionOnly:!scanProfile,base:new URL('./vendor/',self.location.href).href,rec:'PP-OCRv6_rec_small.onnx'});
    }
    const templates=data.ordinary;
    const candidates=[];
    if(scanProfile){
      send('progress',{message:'正在核对同步等级和战役进度…'});
      const result=await NikkeOCRWeb.recognize(bitmap,{detLimit:1152});
      candidates.push(...NikkeImportModel.profile(result.lines));
      if(!held.length&&!candidates.length&&boxes.length<3)throw Error('未找到同步等级、战役进度或资源，请保留栏目名称再试');
    }let done=0;
    for(const {key,b,score} of held){
      const raw=[],reads=[],readConfidence=[];
      const rect=[b.x,b.y,b.w,b.h];
      glyph.badge(bitmap,b);
      const p=glyph.prefix();
      const line=async(roi,stretch)=>{
        const c=crop(bitmap,b,roi,4,true),a=canvas(c.width*stretch,c.height);
        a.getContext('2d').drawImage(c,0,0,a.width,a.height);
        const result=await read(a),t=NikkeImportModel.normalize(result.text);
        c.width=c.height=1;
        readConfidence.push({value:NikkeImportModel.amount(t.replace(/^持有/,'').replace(/^[xX×￥¥]/,'')),score:result.charConf||0});
        raw.push(t);return t;
      };
      const sync=held.filter(r=>Math.abs(r.b.y-b.y)<b.h*.15&&Math.abs(r.b.w-b.w)<b.w*.15).length===3 &&
        b.y+1.65*b.h<bitmap.height && boxes.length<16;
      let holding=false;
      if(sync){
        for(const stretch of [1.15,1.55]){
          const t=await line([-.12,1.34,1.25,.26],stretch);
          if(t.startsWith('持有')){
            holding=true;
            reads.push(NikkeImportModel.amount(t.slice(2)));
          }
        }
      }
      if(holding)rect[3]=Math.round(b.h*1.62);
      else{
        for(const [dx,dy,end,stretch] of [[-3,-13,125,1.4],[9,-13,125,1.55],[8,-14,125,1.1],[0,-15,126,1.85]]){
          const t=await line([(p.x+dx)/128,(p.y+dy)/128,(end-p.x-dx)/128,32/128],stretch);
          reads.push(NikkeImportModel.amount(t.replace(/^[xX×￥¥]/,'')));
          if(reads.length===2&&reads[0]&&reads[0]===reads[1]&&b.w>=85&&p.score>=.85&&readConfidence.every(r=>r.score>=.97))break;
        }
      }
      if(!holding && (b.w<85 || p.score<.78 || !reads[0] || reads.some(t=>t!==reads[0]))){
        const anchored=[];
        for(const stretch of [1.25,1.65,2]){
          const t=await line([.19,.635,.805,.345],stretch);
          if(/^[xX×]/.test(t)){
            const n=NikkeImportModel.amount(t.slice(1));
            if(n)anchored.push(n);
          }
          if(anchored.length>=2&&anchored.at(-1)===anchored.at(-2))break;
        }
        if(anchored.length)reads.unshift(...anchored);
      }
      const votes=reads.filter(Boolean);
      const unique=[...new Set(votes)];
      unique.sort((a,b)=>votes.filter(v=>v===b).length-votes.filter(v=>v===a).length);
      const last=glyph.lastDigit(p);
      if(!holding && unique.length>1 && last.one>.75 && last.one>last.seven+.15 && /7$/.test(unique[0])){
        const alternative=unique[0].slice(0,-1)+'1';
        if(unique.includes(alternative))unique.unshift(...unique.splice(unique.indexOf(alternative),1));
      }
      const disputed=!holding&&raw.slice(4).some(t=>{
        const n=NikkeImportModel.amount(t);
        return n&&unique[0]&&n.length>unique[0].length+1;
      })&&!raw.some(t=>/^[xX×]/.test(t));
      const value=disputed?'':unique[0]||'';
      const issues=[holding?'同步器持有量，请核对下排数字':'材料持有量，请核对单位'];
      if(disputed)issues.push('位数可能不完整，请查看原图手动填写');
      else if(!value)issues.push('数量未读出');
      if(unique.length>1)issues.push('读数有分歧：'+unique.join(' / '));
      if(/[KMB万亿]/.test(value))issues.push('按截图显示量导入');
      const agreeing=readConfidence.filter(r=>r.value===value);
      candidates.push({id:'held-'+candidates.length,resource:key,label:NikkeImportModel.resources[key],value,rect,raw,issues,selected:false,likely:true,evidence:{score,p,holding,last,agreement:agreeing.length,textConfidence:agreeing.length?Math.min(...agreeing.map(r=>r.score)):0}});
    }
    for(const b of boxes) {
      if(held.some(r=>r.b===b)){done++;continue;}
      const mark=marks[done],p=mark.p;
      if(!p){
        candidates.push({id:'cell-'+done++,row:b.row,col:b.col,rect:[b.x,b.y,b.w,b.h],label:'',hours:null,value:'',selected:false,raw:[],issues:['未匹配小时标签，请手动核对'],likely:false});
        continue;
      }
      let h=mark.hour?.h??null;
      const special=mark.family==='monthly'?'growth':mark.family==='supply'?'pending':null;
      const raw=[h?h+'小时（字形匹配）':'特殊箱图标匹配'];
      let hourCheck;
      if(mark.hour?.gap<.015 && b.w>=70){
        const check=await read(crop(bitmap,b,[0,0,.88,.34],4,false));
        hourCheck=check.text;
        h=NikkeImportModel.hour(check.text)??h;
      }
      const counts=[],readConfidence=[];
      for(const [left,top,width,height,stretch] of [[9,-13,124,31,1.55],[-3,-13,125,31,1.35],[8,-14,125,32,1.1]]){
        const c=crop(bitmap,b,[(p.x+left)/128,(p.y+top)/128,(width-p.x-left)/128,height/128],5,true);
        const a=canvas(c.width*stretch,c.height);
        a.getContext('2d').drawImage(c,0,0,a.width,a.height);
        c.width=c.height=1;
        const result=await read(a),text=result.text;
        raw.push(text);
        // A bare number covering the × prefix can gain a spurious leading digit.
        const prefixRead=left<0&&!/^[xX×￥¥艾乂]/.test(NikkeImportModel.normalize(text));
        counts.push(prefixRead?null:NikkeImportModel.count(text));
        readConfidence.push({value:counts.at(-1),score:result.charConf||0});
        const disputedLast=/7$/.test(String(counts[0]))&&mark.last.one>.85&&mark.last.one-mark.last.seven>.2;
        if(counts.length===2&&counts[0]!==null&&counts[0]===counts[1]&&!disputedLast)break;
      }
      if(counts.every(n=>n===null)){
        const check=await read(crop(bitmap,b,[.5,.64,.495,.32],5,false));
        raw.push(check.text);
        counts.push(NikkeImportModel.count(check.text));
      }
      if(counts.every(n=>n===null)&&p.score<.7){
        const check=await read(crop(bitmap,b,[.815,.675,.165,.29],6,true));
        raw.push(check.text);
        counts.push(/^\d$/.test(check.text)?Number(check.text):null);
      }
      // A short contour can cut off the rightmost digit. Include the gutter
      // only if every in-cell read failed and the original image has room.
      let padded=false;
      if(counts.every(n=>n===null)&&b.x+b.w*1.075<=bitmap.width){
        const check=await read(crop(bitmap,b,[.825,.675,.25,.33],5,true));
        raw.push(check.text);
        counts.push(NikkeImportModel.count(check.text));
        if(counts.at(-1)===null){
          const wider={...b,w:b.w*1.075};
          glyph.badge(bitmap,wider);
          const prefix=glyph.prefix(),last=glyph.lastDigit(prefix);
          if(prefix.x>=97&&prefix.score>.75&&last.one>.75&&last.one-last.seven>.15){
            counts.push(1);
            raw.push('1（扩大边界笔画复核）');
          }
        }
        padded=counts.at(-1)!==null;
      }
      const stroke=mark.strokes;
      const thin=stroke.score>.60 && (counts.some(n=>n!==null)||stroke.score>.82) && counts.every(n=>n===null||/^[17]+$/.test(n));
      if(thin){counts.unshift(Number(stroke.text));raw.push(stroke.text+'（笔画复核）');}
      const st=NikkeLayout.stripStats(pixels,[b.x,b.y,b.w,b.h]);
      const colors=NikkeLayout.contentColors(pixels,[b.x,b.y,b.w,b.h]);
      const color=NikkeLayout.bandOfHue(st.hue);
      const top=['red','blue','yellow'].sort((a,z)=>(colors[z]||0)-(colors[a]||0))[0];
      let label=color===top ? NikkeImportModel.colorLabels[color]||'' : '';
      const secondary=Math.max(...Object.entries(colors).filter(([k])=>k!==top).map(([,v])=>v));
      const dominant=!label&&!color&&colors[top]>b.w*b.h*.015&&colors[top]>2*secondary;
      if(dominant)label=NikkeImportModel.colorLabels[top];
      const iconScores=NikkeNativeIcons.scores(bitmap,b,templates);
      const icon=iconScores[0], iconCertain=icon&&icon.score>.68&&icon.score-iconScores[1].score>.06;
      if(iconCertain&&!label)label=icon.label;
      if(mark.family==='suite')label='成长套组';
      if(special)label=NikkeImportModel.specials[special]||'同图标补给箱待确认';
      const singleRead=counts.every(n=>n===null)&&/^\d$/.test(raw[2]);
      if(singleRead)counts.push(Number(raw[2]));
      const votes=[...new Set(counts.filter(n=>n!==null))];
      const anchored=/^[xX×]/.test(raw[2])&&!thin?counts[1]:null;
      let value=String(anchored??votes[0]??'');
      const issues=[];
      if(special==='pending')issues.push('方舟各型号、挑战者和部分主机箱共用图标：请在游戏中确认名称，再选具体箱型；其他道具请勿勾选');
      if(mark.family==='suite'&&!h)issues.push('成长套组未显示时长，请在游戏中确认后选择小时档；不同格子不自动相加');
      if(padded)issues.push('已扩大右边界补读，请核对末位');
      let cyan=0;
      if(b.w<65&&h===8){
        const y=b.y+Math.floor(b.h*.94);
        for(let x=b.x+3;x<b.x+b.w*.5;x++){
          const k=4*(y*bitmap.width+x);
          if(pixels.data[k+2]>pixels.data[k]+75&&pixels.data[k+1]>pixels.data[k]+50)cyan++;
        }
      }
      if(b.w<65&&h===8&&mark.badge.score>.85&&
          ((mark.badge.h===4&&mark.badge.gap>.015)||(mark.badge.fourGap<.01&&cyan>b.w*.25))){
        h=4;
        issues.push('低清小时标记有分歧，请对照原图确认 4 或 8 小时');
      }
      if(hourCheck)raw.push(hourCheck);
      if(dominant&&!mark.family)issues.push('按箱内颜色分类，请核对箱型');
      const {one,seven}=mark.last;
      if(/7$/.test(value)&&one>.85&&one-seven>.2)issues.push('末位笔画与文字读数不一致，请核对 1 或 7');
      if(one>.70&&one>seven+.09&&(/7$/.test(value)||(!value&&p.x>=89))){
        if(value.length===1&&p.x>=97||!value&&p.x>=89||value.length>1&&(raw.includes(value.slice(0,-1)+'1')||(b.w<60&&one>.75&&one-seven>.15))){
          value=value.slice(0,-1)+'1';
          issues.push('末位疑似细笔画 1，请核对');
        }
      }
      if(value && one>.85 && one-seven>.2 && counts.includes(Number(value+'1'))){
        value+='1';
        issues.push('两次读数末位不同，请确认末尾的 1');
      }
      if(mark.family&&p.score<.72){
        value='';issues.push('数量标记不完整或被裁切，请查看原图手动填写完整数量');
      }
      if(singleRead)issues.push('仅一次读到单个数字，请核对数量和前缀');
      if(!label)issues.push('箱型待确认');
      if(mark.hour?.gap<.025)issues.push('小时字形相近，请核对');
      if(p.score<.55)issues.push('数量前缀不清，请核对首末位');
      if(!mark.family&&iconCertain&&label!==icon.label)issues.push('图标与颜色分类不一致，请核对箱型');
      if(!votes.length)issues.push('数量未读出');
      if(votes.length>1)issues.push('数量读法不一致：'+votes.join(' / '));
      if(raw.some(t=>/\d\s*[/]\s*\d/.test(t)))issues.push('疑似容量标记，请勿作为库存导入');
      const agreeing=readConfidence.filter(r=>r.value!==null&&String(r.value)===value);
      candidates.push({id:'cell-'+done,row:b.row,col:b.col,rect:[b.x,b.y,b.w,b.h],label,special,hours:h,value,selected:false,raw,issues,likely:true,evidence:{mark,color,colors,counts,iconScores,textConfidence:agreeing.length?Math.min(...agreeing.map(r=>r.score)):0,ruleVersion:'20261230c'}});
      done++;send('progress',{message:'已识别 '+done+' / '+boxes.length+' 格',done,total:boxes.length});
    }
    NikkeImportModel.orderHints(candidates);
    metrics.totalMs=Math.round(performance.now()-started);metrics.readMs=Math.round(metrics.readMs);
    send('result',{candidates,metrics,size:[bitmap.width,bitmap.height],grid:{locator:grid.locator,cells:boxes.length},message:candidates.some(c=>c.likely)?'识别完成，请逐项核对后勾选，未勾选字段保持原值':'识别完成，未找到持有量或中文小时标签。可显示全部格子手动补录'});
  } catch(error) {send('error',{message:error.message||String(error)});}
  finally {if(bitmap)bitmap.close();}
};
