/* Pure candidate rules. Suggestions never write the calculator. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NikkeImportModel = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';
  const labels = ['芯尘盒', '战斗数据辑盒', '信用点盒', '成长套组'];
  const hours = [24, 12, 8, 4, 2, 1];
  const colorLabels = {red: labels[0], blue: labels[1], yellow: labels[2]};
  function normalize(text) {
    return String(text == null ? '' : text).replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\s/g, '');
  }
  function count(text) {
    const s = normalize(text).replace(/^[xX×￥¥艾乂]/, '');
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(s)) return null;
    const n = Number(s.replace(/,/g, ''));
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  function hour(text) {
    const m = /^(\d{1,2})(?:小时|[hH])$/.exec(normalize(text));
    return m && hours.includes(Number(m[1])) ? Number(m[1]) : null;
  }
  function key(label, h) {
    if (!labels.includes(label) || !hours.includes(Number(h))) throw Error('箱型或小时档不受支持');
    return label + ':' + Number(h);
  }
  const resources={bare_credit:'信用点',bare_battle:'战斗数据辑',bare_dust:'芯尘（红球）'};
  const specials={ark:'方舟官方补给物资Ⅰ',growth:'30天成长补给箱',challenger:'挑战者成长宝箱'};
  function amount(text){
    const s=normalize(text).toUpperCase();
    const match=/^(\d+|\d{1,3}(?:,\d{3})+)(\.\d+)?([KMB万亿]?)$/.exec(s);
    if(!match)return null;
    // Check the decimal places before conversion so a tiny fraction cannot round to zero.
    const places=({'':0,K:3,M:6,B:9,万:4,亿:8})[match[3]];
    const fraction=(match[2]||'').slice(1).replace(/0+$/,'');
    if(fraction.length>places)return null;
    const expanded=match[1].replace(/,/g,'')+fraction.padEnd(places,'0');
    if(!Number.isSafeInteger(Number(expanded)))return null;
    return s.replace(/,/g,'');
  }
  const progress={current:'同步器等级',normal_stage:'普通战役',hard_stage:'困难战役'};
  function profile(lines){
    const out=[],items=lines.map(l=>({...l.box,t:normalize(l.text).toUpperCase(),charConf:l.charConf,minCharConf:l.minCharConf}));
    const X=a=>a.x+a.w/2,Y=a=>a.y+a.h/2;
    function add(key,a,b,value){
      if(out.some(c=>c.progress===key))return;
      const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y);
      out.push({id:key,progress:key,label:progress[key],value,selected:false,likely:true,
        rect:[x,y,Math.max(a.x+a.w,b.x+b.w)-x,Math.max(a.y+a.h,b.y+b.h)-y],
        raw:[a.t,b.t],issues:[key==='current'?'请核对当前同步等级':'请核对难度和关卡'],
        evidence:{textConfidence:Math.min(a.charConf??0,b.charConf??0),minCharConfidence:Math.min(a.minCharConf??0,b.minCharConf??0)}});
    }
    for(const a of items){
      if(a.t.endsWith('同步等级')||a.t==='增强'){
        const right=items.filter(b=>X(b)>X(a)&&Math.abs(Y(b)-Y(a))<a.h*.65).sort((l,r)=>l.x-r.x);
        const nums=right.filter(b=>/^\d{3,4}$/.test(b.t));
        const b=a.t==='增强'?(nums.length===2&&+nums[1].t===+nums[0].t+1?nums[0]:null):right.find(b=>/^[I|]?LV\.?\d{3,4}$/.test(b.t));
        if(b)add('current',a,b,b.t.match(/\d+$/)[0]);
      }
      if(a.t==='NORMAL'||a.t==='HARD'){
        const below=items.filter(b=>Y(b)>Y(a)&&Y(b)-Y(a)<a.h*4&&Math.abs(X(b)-X(a))<Math.max(a.w,b.w)*.45&&/^\d{1,3}[-–—]\d{1,3}$/.test(b.t));
        if(below.length===1)add(a.t.toLowerCase()+'_stage',a,below[0],below[0].t.replace(/[–—]/,'-'));
      }
    }
    return out;
  }
  function target(c) {
    if(c.progress)return Object.hasOwn(progress,c.progress)?c.progress:null;
    if(c.resource)return Object.hasOwn(resources,c.resource)?c.resource:null;
    if(c.special)return Object.hasOwn(specials,c.special)?c.special:null;
    return labels.includes(c.label)&&hours.includes(Number(c.hours))?key(c.label,c.hours):null;
  }
  function observations(candidates) {
    const groups=new Map();
    for(const c of candidates){
      const k=target(c);if(!k)continue;
      if(!groups.has(k))groups.set(k,{items:[],values:new Set(),conflict:false});
      const group=groups.get(k);group.items.push(c);
      let value=c.resource?amount(c.value):c.progress?normalize(c.value):count(c.value);
      if(c.resource&&value!==null){
        const m=/^(\d+)(?:\.(\d+))?([KMB万亿]?)$/.exec(value);
        const places=({'':0,K:3,M:6,B:9,万:4,亿:8})[m[3]];
        value=Number(m[1]+(m[2]||'').slice(0,places).padEnd(places,'0'));
      }
      group.values.add(value===null||value===''?'未读出':String(value));
      group.conflict=group.values.size>1;
    }
    return groups;
  }
  function selection(candidates) {
    const changes = [], seen = new Set();
    for (const c of candidates.filter(c => c.selected)) {
      if(c.progress){
        const key=c.progress,value=normalize(c.value);
        if(!Object.hasOwn(progress,key)||seen.has(key))throw Error('进度字段无效或重复');
        if(key==='current'?!/^\d{3,4}$/.test(value)||+value<200||+value>1401:!/^\d{1,3}-\d{1,3}$/.test(value))throw Error('请核对同步等级（200–1401）或关卡（章-关）');
        seen.add(key);changes.push({key,label:progress[key],value,progress:true});continue;
      }
      if(c.resource){
        if(!Object.hasOwn(resources,c.resource))throw Error('不支持的持有量字段');
        const value=amount(c.value);
        if(value===null)throw Error('请核对'+resources[c.resource]+'持有量及单位');
        if(seen.has(c.resource))throw Error('同一资源有多个持有量，请只保留一个');
        seen.add(c.resource);
        changes.push({key:c.resource,label:resources[c.resource],value,candidateId:c.id});
        continue;
      }
      if(c.special&&!Object.hasOwn(specials,c.special))throw Error('同图标补给箱需先确认具体箱型；主机箱等其他道具请勿勾选');
      if(!c.special&&c.label==='成长套组'&&!hours.includes(Number(c.hours)))throw Error('成长套组未显示时长，请选择实际小时档后再填入');
      const field = c.special || key(c.label, c.hours);
      const value = count(c.value);
      if (value === null) throw Error('请填写完整的非负整数数量（R' + c.row + 'C' + c.col + '）');
      if (seen.has(field)) throw Error('同一库存字段选中了多格，请先核对并只保留一格：' + field);
      seen.add(field);
      changes.push({key:field, label:c.special?specials[c.special]:c.label, ...(c.special?{special:true}:{hours:Number(c.hours)}), value:String(value), candidateId:c.id});
    }
    return changes;
  }
  function compare(changes, before, current) {
    return changes.filter(c => !Object.prototype.hasOwnProperty.call(current,c.key) || before[c.key] !== current[c.key]).map(c => c.key);
  }
  // Use order only within one screenshot, never across sources.
  function orderHints(rows){
    const band=c=>c.evidence?.mark?.band;
    const boxes=rows.filter(c=>c.hours&&labels.slice(0,3).includes(c.label));
    const first=rows.indexOf(boxes[0]),last=rows.lastIndexOf(boxes.at(-1));
    const rank=c=>c.hours===24?3:c.hours>=8?2:1;
    const anchored=boxes.length>=2&&boxes.every((c,i)=>!i||rank(c)<=rank(boxes[i-1]));
    const supply=rows.slice(0,Math.max(first,0)).filter(c=>c.special==='pending');
    const suites=rows.filter(c=>c.label==='成长套组'&&!c.hours);
    for(const [i,c] of rows.entries()){
      if(c.special==='growth'&&anchored&&i<first&&band(c)==='gold'&&rows.filter(x=>x.special==='growth').length===1)c.evidence.orderedMonth=true;
      if(c.evidence?.mark?.weakMonth){
        if(!anchored||i>=first||!c.value){c.likely=false;c.label='';c.special=null;continue;}
        c.hint='金底月箱图案较模糊，位于小时箱之前，请复核';
      }else if(c.special==='pending'&&anchored&&i<first){
        if(band(c)==='blue'&&supply.at(-1)===c&&supply.filter(x=>band(x)==='blue').length===1){
          c.suggestion='ark';c.hint='蓝底，位于自选箱末尾，建议方舟官方补给物资Ⅰ';
        }else if(band(c)==='purple'&&supply[0]===c){
          c.suggestion='challenger';c.hint='紫底，可能是挑战者成长宝箱，也可能是主机箱';
        }else c.hint='可能为其他型号或主机箱，请核对';
      }else if(suites.includes(c)){
        const group=suites.filter(x=>band(x)===band(c));
        const choices={blue:[4,2,1],purple:[12,8]}[band(c)];
        if(band(c)==='gold'){
          c.unknownBundle=true;
          c.hint=suites.some(x=>rows.indexOf(x)<i&&['blue','purple'].includes(band(x)))?'金底 · 顺序异常，可能为活动箱':'金底 · 可能为24或48小时，也可能是活动箱';
          c.label='';
          c.issues=['红边箱可能为活动箱。仅确认是成长套组且时长受支持时才选择箱型和小时档'];
        }
        if(!choices)continue;
        const start=rows.indexOf(group[0]);
        if(anchored&&start>last&&group.length===choices.length&&group.every((x,j)=>rows[start+j]===x)){
          c.suggestHour=choices[group.indexOf(c)];
          c.hint='同色套组连续排满，按顺序建议 '+c.suggestHour+' 小时';
        }else c.hint='按底色可能为 '+choices.join(' / ')+' 小时，缺档时请核对';
      }
    }
  }
  function confidence(c){
    if(c.evidence?.mark?.weakMonth)return {level:'review',reason:'月箱图案需复核'};
    const review=reason=>({level:'review',reason});
    if(!c.likely||!target(c))return review(c.special==='pending'?'需确认具体箱型':'需补充箱型或时长');
    try{selection([{...c,selected:true}]);}catch(e){return review('需补充完整读数');}
    if(c.edited)return review('已手动修改，请核对后勾选');
    const e=c.evidence||{},m=e.mark||{};
    if(c.progress){
      return e.textConfidence>=.94&&e.minCharConfidence>=.85?{level:'high',reason:'栏目与进度文字清晰'}:review('进度文字需复核');
    }
    if(c.issues?.some(t=>/低清|分歧|不同|不一致|不清|疑似|不完整|相近|扩大|仅一次|未读出|裁切|按箱内颜色/.test(t)))return review('读数或分类需复核');
    if(c.resource){
      return e.score>=.88&&e.agreement>=2&&e.textConfidence>=.94&&(e.holding||e.p?.score>=.83)?{level:'high',reason:'资源图标与多次读数一致'}:review('资源数量或单位需复核');
    }
    if(c.special&&c.special!=='growth')return review('同图标箱型需人工确认');
    if(c.label==='成长套组'&&!m.hour)return review('成长套组时长需人工确认');
    const values=(e.counts||[]).filter(n=>n!==null),n=count(c.value);
    if(values.filter(v=>v===n).length<2||new Set(values).size!==1||!(m.p?.score>=.83)||!(e.textConfidence>=.94))return review('数量需复核');
    if(c.special==='growth'){
      const a=m.specialScores||[];
      return a[0]?.label==='monthly'&&(a[0].score>=.88&&a[0].score-a[1]?.score>=.18||e.orderedMonth&&a[0].score>=.82&&a[0].score-a[1]?.score>=.25)?{level:'high',reason:'独立箱型与多次读数一致'}:review('箱型需复核');
    }
    if(!(m.hour?.score>=.86&&m.hour.gap>=.025))return review('小时标签需复核');
    const color=colorLabels[e.color],a=e.iconScores||[],icon=a[0]?.label===c.label&&a[0].score>=.78&&a[0].score-a[1]?.score>=.08;
    return color===c.label||icon?{level:'high',reason:'箱型、小时和多次读数一致'}:review('箱型需复核');
  }
  function bulk(candidates,includeReview=false){
    const groups=observations(candidates),ids=[],selected=new Set(candidates.filter(c=>c.selected).map(target).filter(Boolean));
    for(const [key,group] of groups){
      if(selected.has(key)||group.conflict)continue;
      const c=group.items.find(c=>{
        if(!includeReview)return confidence(c).level==='high';
        try{return selection([{...c,selected:true}]).length===1}catch{return false}
      });if(c)ids.push(c.id);
    }
    return ids;
  }
  return {orderHints,profile,progress,resources,specials,amount,labels, hours, colorLabels, normalize, count, hour, key, target, observations, selection, compare,confidence,bulk};
});
