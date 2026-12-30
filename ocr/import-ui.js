(function () {
  'use strict';
  const base = new URL('./', document.currentScript.src);
  let worker=null, job=0, pending=null, candidates=[], images=[], preview=null, undo=null, dialog, status, list, count, filter, source, sourcePicker, batchList, applyButton, previewButton, fileInput, undoButton, notice, noticeText, noticeUndo,selectAllButton,clearButton;
  const make=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
  const button=(text,fn)=>{const e=make('button',text);e.type='button';e.addEventListener('click',fn);return e;};
  function hero(i){
    const img=make('img',null,'ocr-hero');img.alt='';img.src=new URL('hero-'+i+'.png',base);return img;
  }
  function step(n){
    dialog.dataset.step=n;dialog.querySelector('.ocr-files').open=n===1;dialog.scrollTop=0;
    dialog.querySelector('h2').textContent=['截图导入','道具核对','确认填入'][n-1];
    dialog.querySelector('header small').textContent=['鸟宝宝，亮出你的物资！','英雄检查！黄标也要看仔细哦！','确认数量，出击前再检查一次！'][n-1];
    dialog.querySelector('header img').src=new URL('hero-'+[0,2,13][n-1]+'.png',base);
    dialog.querySelectorAll('.ocr-steps span').forEach((el,i)=>el.classList.toggle('active',i===n-1));
  }
  function message(text,error) {status.textContent=text;status.classList.toggle('ocr-error',!!error);if(error)status.scrollIntoView({block:'center'});}
  function notify(text,error) {
    notice.hidden=false;noticeText.textContent=text;notice.classList.toggle('ocr-error',!!error);
    noticeUndo.hidden=!undo;
  }
  function fields() {
    const map=new Map();
    for(const input of document.querySelectorAll('#formSection input.fixed')) {
      const key=NikkeImportModel.key(input.dataset.label,input.dataset.h);
      if(map.has(key))throw Error('计算器存在重复字段：'+key);map.set(key,input);
    }
    if(map.size!==24)throw Error('计算器小时箱字段尚未就绪，请稍后重试');
    for(const key of Object.keys(NikkeImportModel.resources)){
      const input=document.getElementById('f_'+key);
      if(!input)throw Error('持有量字段尚未就绪');
      map.set(key,input);
    }
    for(const key of Object.keys(NikkeImportModel.progress))map.set(key,document.getElementById('f_'+key));
    for(const key of Object.keys(NikkeImportModel.specials)){
      const input=document.getElementById('f_'+key);
      if(!input)throw Error('自选箱字段尚未就绪');map.set(key,input);
    }
    return map;
  }
  function snapshot(map) {return Object.fromEntries([...map].map(([k,e])=>[k,e.value]));}
  function chapter(k){return document.getElementById('f_'+k.split('_')[0]+'_chapter')?.value;}
  function put(map,c,v){
    if(c.key.endsWith('_stage'))window.NikkePlannerInventory.setStage(c.key,v,c.chapter);
    else map.get(c.key).value=v;
  }
  function commit(map) {
    if(!window.NikkePlannerInventory)throw Error('计算器尚未准备完成，请稍后重试');
    const stored=window.NikkePlannerInventory.commit();
    for(const [k,e] of map) {
      if(Object.hasOwn(NikkeImportModel.progress,k)){
        if(String(stored[k]??'')!==e.value)throw Error('进度保存核对失败');
        continue;
      }
      if(Object.hasOwn(NikkeImportModel.resources,k)||Object.hasOwn(NikkeImportModel.specials,k)){
        if(String(stored[k]??'').trim()!==e.value.trim())throw Error('持有量保存核对失败：'+k);
        continue;
      }
      const n=stored && stored.fixed && stored.fixed[e.dataset.label] && stored.fixed[e.dataset.label][e.dataset.h];
      if(Number(n)!==Number(e.value))throw Error('保存后核对失败：'+k);
      e.classList.toggle('has-val',Number(e.value)>0);
    }
    document.dispatchEvent(new CustomEvent('nikke:inventory-imported'));
  }
  function stop(reuseIdle=false) {job++;if(worker&&(!reuseIdle||pending)){worker.terminate();worker=null;}if(pending){pending(null);pending=null;}fileInput.disabled=false;dialog.querySelector('[data-cancel]').disabled=true;}
  function releaseImages() {for(const img of images){if(img.canvas)img.canvas.width=img.canvas.height=1;}images=[];sourcePicker.replaceChildren();batchList.replaceChildren();source.width=1;source.height=1;}
  function locateError(error) {
    const selected=[];
    for(const c of candidates){
      if(!c.selected)continue;
      selected.push(c);
      try{NikkeImportModel.selection(selected);continue;}catch{}
      const row=list.querySelector('[data-candidate="'+c.id+'"]');
      if(!row)break;
      const field=c.special==='pending'||(!c.label&&!c.resource&&!c.progress)?'select[aria-label="箱型"]':
        !c.resource&&!c.progress&&!c.special&&!c.hours?'select[aria-label="小时档"]':'input[type=text]';
      const control=row.querySelector(field);
      if(!control)break;
      message('');
      if(!row.classList.contains('editing'))row.querySelector('.ocr-summary button').click();
      const note=make('div',error.message,'ocr-inline-error');
      note.setAttribute('role','alert');
      note.style.cssText='color:#a71b28;background:#fff0ed;border-left:4px solid #d93338;padding:6px 10px;font-weight:bold';
      row.querySelector('.ocr-values').after(note);
      control.setAttribute('aria-invalid','true');
      control.style.outline='2px solid #d93338';
      control.focus({preventScroll:true});
      row.scrollIntoView({block:'center'});
      return;
    }
    message(error.message,true);
  }
  function clearErrors(){
    for(const note of list.querySelectorAll('.ocr-inline-error'))note.remove();
    for(const el of list.querySelectorAll('[aria-invalid=true]')){el.removeAttribute('aria-invalid');el.style.outline='';}
  }
  function invalidate() {clearErrors();preview=null;applyButton.disabled=true;dialog.querySelector('[data-diff]').replaceChildren();updateCount();}
  function updateCount() {
    const selected=candidates.filter(c=>c.selected).length;
    const groups=[...NikkeImportModel.observations(candidates).values()];
    const conflicts=groups.filter(g=>g.conflict).length;
    count.textContent='已选 '+selected+' 项 / 共 '+candidates.filter(c=>filter.checked||c.likely||c.selected).length+' 条'+(conflicts?' · '+conflicts+' 个字段冲突':'');
    previewButton.textContent=selected?'预览所选变化（'+selected+'）':'预览所选变化';
    previewButton.disabled=selected===0;
    selectAllButton.disabled=NikkeImportModel.bulk(candidates).length===0;
    clearButton.disabled=selected===0;
  }
  function focusSource(id,rect) {
    const img=images.find(i=>i.id===id);if(!img?.canvas)return;sourcePicker.value=id;
    const scale=Math.min(1,1100/img.canvas.width,1100/img.canvas.height);
    source.width=Math.round(img.canvas.width*scale);source.height=Math.round(img.canvas.height*scale);
    const g=source.getContext('2d');g.drawImage(img.canvas,0,0,source.width,source.height);
    if(rect){g.strokeStyle='#e43f32';g.lineWidth=3;g.strokeRect(rect[0]*img.sx*scale,rect[1]*img.sy*scale,rect[2]*img.sx*scale,rect[3]*img.sy*scale);}
  }
  function refreshDuplicates() {
    const groups=NikkeImportModel.observations(candidates);
    for(const c of candidates){
      const row=list.querySelector('[data-candidate="'+c.id+'"]');if(!row)continue;
      const group=groups.get(NikkeImportModel.target(c)),note=row.querySelector('.ocr-duplicate');
      note.hidden=!group||group.items.length<2;
      note.textContent=group?.conflict?'读数冲突':'重复';
      row.querySelector('input[type=checkbox]').checked=c.selected;
      const quality=NikkeImportModel.confidence(c),badge=row.querySelector('.ocr-confidence');
      badge.textContent=quality.level==='high'?'可信结果':'待复核';
      badge.title=quality.reason;
      row.querySelector('.ocr-reason').textContent=quality.reason;
      badge.classList.toggle('ocr-warning',quality.level!=='high');
    }
    updateCount();
  }
  function render() {
    list.replaceChildren();
    const prior=snapshot(fields());
    for(const c of candidates.filter(c=>filter.checked||c.likely||c.selected)) {
      const row=make('article',null,'ocr-row');row.dataset.candidate=c.id;
      const where=c.progress?c.label:c.resource?'持有量 '+c.label:'R'+c.row+'C'+c.col;
      const crop=make('canvas',null,'ocr-crop');crop.width=180;crop.height=Math.round(180*c.rect[3]/c.rect[2]);
      const img=images.find(i=>i.id===c.sourceId);
      crop.getContext('2d').drawImage(img.canvas,c.rect[0]*img.sx,c.rect[1]*img.sy,c.rect[2]*img.sx,c.rect[3]*img.sy,0,0,180,crop.height);
      const focus=button('',()=>{focusSource(c.sourceId,c.rect);source.closest('details').open=true;source.scrollIntoView({block:'nearest',behavior:'smooth'});});focus.className='ocr-crop-button';focus.setAttribute('aria-label','定位原图 '+img.name+' '+where);focus.append(crop);
      const controls=make('div',null,'ocr-controls');
      const checkLabel=make('label',null,'ocr-check');const check=make('input');check.type='checkbox';check.checked=c.selected;
      check.setAttribute('aria-label','确认 '+where);
      function choose(){
        if(c.selected){const key=NikkeImportModel.target(c);if(key)for(const other of candidates)if(other!==c&&NikkeImportModel.target(other)===key)other.selected=false;}
        invalidate();refreshDuplicates();
      }
      check.addEventListener('change',()=>{c.selected=check.checked;choose();});
      checkLabel.append(check,document.createTextNode('核对无误，选用 '+where));
      const label=make('select');label.setAttribute('aria-label','箱型');
      for(const t of ['',...NikkeImportModel.labels]) {const o=make('option',t||'请选择箱型');o.value=t;label.append(o);}label.value=c.label;
      for(const [k,t] of Object.entries({pending:'同图标补给箱（请选择具体箱型）',...NikkeImportModel.specials})){const o=make('option',t);o.value='@'+k;label.append(o);}
      if(c.special)label.value='@'+c.special;
      const hour=make('select');hour.setAttribute('aria-label','小时档');
      for(const h of ['',...NikkeImportModel.hours]) {const o=make('option',h===''?'请选择小时档':h+' 小时');o.value=String(h);hour.append(o);}hour.value=c.hours==null?'':String(c.hours);
      const qty=make('input');qty.type='text';qty.inputMode='numeric';qty.value=c.value;qty.placeholder='未读出，请核对';qty.setAttribute('aria-label','数量');qty.autocomplete='off';
      function boxType(){hour.hidden=!!c.special;inputs.style.gridTemplateColumns=c.special?'1fr 1fr':'';}
      label.addEventListener('change',()=>{
        if(c.resource||c.progress)return;c.edited=true;
        c.special=label.value.startsWith('@')?label.value.slice(1):null;
        c.label=c.special?(NikkeImportModel.specials[c.special]||'同图标补给箱待确认'):label.value;
        if(c.special)c.hours=null;boxType();choose();
      });
      hour.addEventListener('change',()=>{c.edited=true;c.hours=hour.value===''?null:Number(hour.value);choose();});
      qty.addEventListener('input',()=>{c.edited=true;c.value=qty.value;invalidate();refreshDuplicates();});
      const inputs=make('div',null,'ocr-values');inputs.append(label,hour,qty);
      boxType();
      if(c.progress){
        label.remove();hour.remove();inputs.style.gridTemplateColumns='1fr';
        qty.setAttribute('aria-label',c.label);qty.inputMode=c.progress==='current'?'numeric':'text';
      }else if(c.resource){
        label.replaceChildren();
        for(const [key,name] of Object.entries(NikkeImportModel.resources)){
          const opt=make('option',name);opt.value=key;label.append(opt);
        }
        label.value=c.resource;label.setAttribute('aria-label','资源种类');
        label.onchange=()=>{c.edited=true;c.resource=label.value;c.label=NikkeImportModel.resources[c.resource];check.setAttribute('aria-label','核对无误，选用持有量 '+c.label);choose();};
        hour.remove();inputs.style.gridTemplateColumns='1fr 1fr';
        qty.inputMode='text';qty.placeholder='例如 1.2M 或 3500';
      }
      controls.append(checkLabel,inputs,make('p',c.issues.length?c.issues.join('；'):'请对照裁片确认箱型、时长和数量','ocr-note'));
      const details=make('details');details.append(make('summary','识别原文'),make('p',c.raw.filter(Boolean).join(' / ')||'未读出文字'));controls.append(make('p','','ocr-reason'),details);
      const summary=make('div',null,'ocr-summary');
      const name=make('strong'),amount=make('b'),previous=make('small');
      function refresh(){
        const key=NikkeImportModel.target(c);
        name.textContent=(c.unknownBundle&&!c.label?'红边箱待确认':c.special==='pending'?'自选补给箱':c.label||'待核对')+(c.hours?' · '+c.hours+'小时':'');
        previous.textContent='原值 '+(prior[key]||'—');
        amount.textContent=c.value||'待补充';
      }
      const edit=button('修改',()=>{
        const editing=row.classList.toggle('editing');edit.textContent=editing?'收起':'修改';
        if(editing)(c.special==='pending'||!c.label?label:c.label==='成长套组'&&!c.hours?hour:qty).focus();refresh();
      });
      if(row.classList.contains('editing'))edit.textContent='收起';
      summary.append(name,edit);
      const figure=make('div',null,'ocr-figure');
      figure.append(focus,amount);
      if(c.hint){
        const hint=make('small','','ocr-order');
        details.append(make('p',c.hint));
        if(!c.suggestion&&!c.suggestHour)hint.textContent=c.special==='pending'?'待确认箱型':c.special==='growth'?'核对月箱':c.hint.includes('金底')?'金底 · 排除活动箱':c.hint.includes('可能为 ')?c.hint.split('可能为 ')[1].split('，')[0]:'核对时长';
        summary.append(hint);
        if(c.suggestion||c.suggestHour){
          const adopt=button(c.suggestion?'确认 '+(c.suggestion==='ark'?'方舟Ⅰ':'挑战者'):'确认 '+c.suggestHour+' 小时',()=>{
            const field=c.suggestion?label:hour;
            field.value=c.suggestion?'@'+c.suggestion:String(c.suggestHour);
            field.dispatchEvent(new Event('change',{bubbles:true}));
          });
          hint.append(adopt);if(c.suggestion==='challenger')hint.append(make('span','排除主机箱'));
        }
        for(const field of [label,hour])field.addEventListener('change',()=>{hint.hidden=true;c.hint='';});
      }
      const origin=make('small','图 '+(images.indexOf(img)+1),'ocr-provenance');origin.title=img.name;
      details.append(make('p','来源：'+img.name));
      const tags=make('div',null,'ocr-tags');
      tags.append(make('small','','ocr-confidence'),previous,origin,make('small','','ocr-duplicate ocr-warning'));
      summary.append(tags);
      controls.prepend(summary);
      inputs.addEventListener('input',refresh);inputs.addEventListener('change',refresh);refresh();
      checkLabel.replaceChildren(check);row.addEventListener('click',e=>{
        if(!e.target.closest('label,button,input,select,details,textarea,a')&&!window.getSelection()?.toString())check.click();
      });
      row.append(checkLabel,figure,controls);list.append(row);
    }
    refreshDuplicates();
  }
  function showResults(text,error) {
    if(candidates.length){render();step(2);dialog.querySelector('.ocr-filter').hidden=!candidates.some(c=>!c.likely);}
    message(text,error);
  }
  async function run(files) {
    files=Array.from(files||[]);if(!files.length)return;
    if(files.length>10||files.reduce((n,f)=>n+f.size,0)>60*1024*1024){message('每次最多选择10张截图，总大小不超过60 MiB，请分批识别',true);return;}
    stop(true);candidates=[];list.replaceChildren();invalidate();releaseImages();filter.checked=false;
    const token=++job;
    const recognized=new Map();
    step(1);dialog.querySelector('.ocr-original').open=false;
    fileInput.disabled=true;dialog.querySelector('[data-cancel]').disabled=false;
    images=files.map((file,i)=>({id:'image-'+i,name:(i+1)+'. '+file.name,state:'等待识别',canvas:null}));
    function progress(){
      batchList.replaceChildren();
      for(const img of images)batchList.append(make('p',img.name+' · '+img.state));
    }
    progress();
    for(let i=0;i<files.length;i++){
      if(token!==job)return;
      const file=files[i],img=images[i],prefix='第 '+(i+1)+' / '+files.length+' 张 · '+file.name+'：';
      let bitmap;
      try{
        img.state='正在识别';progress();message(prefix+'正在读取截图…');
        if(!/\.(?:png|jpe?g|webp|bmp)$/i.test(file.name)&&!/^image\/(?:png|jpeg|webp|bmp)$/.test(file.type))throw Error('请选择PNG、JPG、WebP或BMP截图');
        if(file.size>12*1024*1024)throw Error('文件超过12 MiB，请裁图或压缩');
        if(!window.Worker||!window.OffscreenCanvas||!window.createImageBitmap)throw Error('浏览器暂不支持本地识别，请更新浏览器或手动填写');
        bitmap=await createImageBitmap(file);
        if(token!==job)return;
        if(bitmap.width*bitmap.height>16000000||Math.max(bitmap.width,bitmap.height)>10000)throw Error('图片超过1600万像素或单边10000像素，请裁图');
        // Keep bounded previews; release full-size decoded images before inference.
        const scale=Math.min(1,2000/bitmap.width,2000/bitmap.height);
        img.canvas=make('canvas');img.canvas.width=Math.round(bitmap.width*scale);img.canvas.height=Math.round(bitmap.height*scale);
        img.sx=img.canvas.width/bitmap.width;img.sy=img.canvas.height/bitmap.height;
        img.canvas.getContext('2d').drawImage(bitmap,0,0,img.canvas.width,img.canvas.height);
        bitmap.close();bitmap=null;
        const opt=make('option',img.name);opt.value=img.id;sourcePicker.append(opt);
        // Reuse exact image bytes within this batch; every source still has its own preview.
        const fingerprint=globalThis.crypto?.subtle?[...new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))].map(n=>n.toString(16).padStart(2,'0')).join(''):null;
        if(token!==job)return;
        const cached=fingerprint&&recognized.get(fingerprint);
        if(!worker&&!cached)worker=new Worker(new URL('worker.js?v=20261230f',base));
        const result=cached||await new Promise(resolve=>{
          pending=resolve;
          worker.onmessage=event=>{
            if(token!==job||event.data.id!==i)return;
            if(event.data.type==='progress')message(prefix+event.data.message);
            else{pending=null;resolve(event.data);}
          };
          worker.onerror=event=>{if(token===job){pending=null;resolve({type:'error',message:'识别引擎加载失败：'+(event.message||'请重试')});}};
          worker.postMessage({file,id:i});
        });
        if(token!==job)return;
        if(result.type==='error')throw Error(result.message);
        if(fingerprint&&!cached)recognized.set(fingerprint,result);
        candidates.push(...result.candidates.map(c=>({...c,id:img.id+'-'+c.id,sourceId:img.id})));
        img.state=(cached?'重复图片，复用结果':'识别完成')+'（'+result.candidates.filter(c=>c.likely).length+' 项）';
      }catch(error){
        if(token!==job)return;
        img.state='失败：'+error.message+'；可重新选图重试';
        if(worker){worker.terminate();worker=null;}
      }finally{if(bitmap)bitmap.close();}
      progress();
    }
    if(token!==job)return;
    const failed=images.filter(i=>i.state.startsWith('失败')).length;
    stop(true);focusSource(images.find(i=>i.canvas)?.id);
    showResults('识别完成：'+(files.length-failed)+' / '+files.length+' 张成功'+(failed?'，'+failed+' 张失败，请查看各图提示，可重新选图重试':'')+'',failed>0);
  }
  function showPreview() {
    try {
      clearErrors();
      const changes=NikkeImportModel.selection(candidates), map=fields();
      if(!changes.length)throw Error('请先核对并勾选需要导入的项目');
      for(const c of changes)if(c.key.endsWith('_stage')){
        c.chapter=chapter(c.key);c.value=window.NikkePlannerInventory.stage(c.key,c.value);
      }
      const before=snapshot(map), diff=dialog.querySelector('[data-diff]');diff.replaceChildren();
      diff.append(make('strong','确认后填入 '+changes.length+' 项，其余 '+(map.size-changes.length)+' 项保持原值'));
      const icons={bare_credit:'res_credit',bare_battle:'res_battle',bare_dust:'res_dust',ark:'mbox_ark',growth:'mbox_30d',challenger:'mbox_challenger','芯尘盒':'box_core_dust','信用点盒':'box_credit','成长套组':'box_growth','战斗数据辑盒':'box_battle'};
      const sections=new Map();
      for(const c of changes){
        const group=c.progress?'战役与同步器':c.special?'自选箱':c.hours?'小时箱':'持有资源';
        if(!sections.has(group)){
          const section=make('section');section.append(make('h3',group));sections.set(group,section);diff.append(section);
        }
        const row=make('p'),img=make('img'),src=window.__NK_ICONS__?.[icons[c.key]||icons[c.label]||'nav_planner'];
        img.alt='';img.src=src||new URL('hero-1.png',base);
        row.append(img,make('span',c.label+(c.hours?' · '+c.hours+'h':'')),make('del',before[c.key]||'空'),make('b','→ '+c.value));
        sections.get(group).append(row);
      }
      step(3);preview={changes,before};applyButton.disabled=false;message('请检查下方变化，再确认填入');

    }catch(error){locateError(error);}
  }
  function apply() {
    if(!preview)return;let map,before;
    try {
      map=fields();before=snapshot(map);
      if(preview.changes.some(c=>c.chapter&&chapter(c.key)!==c.chapter)||NikkeImportModel.compare(preview.changes,preview.before,before).length){showPreview();throw Error('表单在预览后发生变化，已更新差异，请再次核对后确认');}
      for(const c of preview.changes)put(map,c,c.value);
      try{commit(map);}catch(error){for(const c of preview.changes)put(map,c,before[c.key]);try{commit(map);}catch(rollbackError){throw Error(error.message+'；本地保存恢复失败，请检查存储空间并重新保存表单');}throw error;}
      undo=preview.changes.map(c=>({...c,old:before[c.key]}));undoButton.disabled=false;
      const summary=[...dialog.querySelectorAll('[data-diff] section')].map(section=>{
        const chip=make('b',section.querySelector('h3').textContent+' × '+section.querySelectorAll('p').length);
        chip.prepend(section.querySelector('img').cloneNode());return chip;
      });
      const changed=undo.length;invalidate();dialog.close();notify('✓ 导入成功，已填入并保存 '+changed+' 项。');
      noticeText.append(make('br'),...summary);
    }catch(error){message(error.message,true);}
  }
  function undoImport() {
    if(!undo)return;
    try{
      const map=fields();
      if(undo.some(c=>map.get(c.key).value!==c.value))throw Error('导入后有字段已被修改，保留你的新值；请手动核对后恢复');
      for(const c of undo)put(map,c,c.old);
      try{commit(map);}catch(error){for(const c of undo)put(map,c,c.value);try{commit(map);}catch(ignored){}throw error;}
      undo=null;undoButton.disabled=true;invalidate();
      if(dialog.open){step(candidates.length?2:1);if(candidates.length)render();message('已撤销并保存本次填入');}
      notify('已撤销并保存本次填入');
    }catch(error){if(dialog.open)message(error.message,true);else notify(error.message,true);}
  }
  let rulesPromise;
  function rules() {
    if(window.NikkeImportModel)return Promise.resolve();
    if(!rulesPromise)rulesPromise=new Promise((resolve,reject)=>{const s=make('script');s.src=new URL('model.js?v=139',base);s.onload=resolve;s.onerror=()=>{rulesPromise=null;s.remove();reject(Error('识图组件加载失败，请重试'));};document.head.append(s);});
    return rulesPromise;
  }
  async function open() {
    try {await rules();if(!dialog)buildDialog();step(1);dialog.showModal();dialog.scrollTop=0;message('截图仅在本机识别');}
    catch(error){window.alert(error.message);}
  }
  function buildDialog() {
    dialog=make('dialog');dialog.id='ocrDialog';dialog.setAttribute('aria-labelledby','ocrTitle');
    const head=make('header');const title=make('h2','截图导入 · 测试版');title.id='ocrTitle';const banner=make('div');banner.append(title,make('small'));head.append(hero(0),banner,button('关闭',()=>dialog.close()));
    const steps=make('div',null,'ocr-steps');
    ['01  选图','02  核对','03  填入'].forEach(t=>steps.append(make('span',t)));
    const intro=make('div',null,'ocr-intro');
    intro.append(make('strong','截图攻略'));
    for(const [name,path] of [['同步器等级','个人资料 › 前哨基地 › 同步等级'],['普通 / 困难战役','个人资料 › 基本信息 › 进度'],['资源持有量','物品栏 › 材料，或同步器 › 增强'],['箱子库存','物品栏 › 消耗，保留时长和数量']]){
      const item=make('div');item.append(make('b',name),make('span',path));intro.append(item);
    }
    fileInput=make('input');fileInput.type='file';fileInput.multiple=true;fileInput.accept='image/png,image/jpeg,image/webp,image/bmp';fileInput.id='ocrFile';
    fileInput.addEventListener('change',()=>{const files=Array.from(fileInput.files);fileInput.value='';run(files);});
    const fileLabel=make('label');fileLabel.htmlFor='ocrFile';
    const cancel=button('取消识别',()=>{
      stop();for(const img of images)if(img.state==='等待识别'||img.state==='正在识别')img.state='已取消';
      batchList.replaceChildren(...images.map(img=>make('p',img.name+' · '+img.state)));
      focusSource(images.find(i=>i.canvas)?.id);showResults('已取消后续识别'+(candidates.length?'，已完成结果已保留，可继续核对':'，可重新选图'));
    });cancel.dataset.cancel='';cancel.disabled=true;
    const tools=make('div',null,'ocr-tools');fileLabel.textContent='拖入或粘贴 · 最多 10 张 · 单张 12 MiB · 共 60 MiB';
    const choose=button('＋ 选择截图',()=>fileInput.click());
    tools.append(choose,fileLabel,fileInput,cancel);
    status=make('p','等待选择截图','ocr-status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    count=make('p','');filter=make('input');filter.type='checkbox';filter.addEventListener('change',render);
    const filterLabel=make('label',null,'ocr-check');filterLabel.append(filter,document.createTextNode('显示全部格子'));
    source=make('canvas');source.width=1;source.height=1;source.setAttribute('aria-label','原图定位预览');
    sourcePicker=make('select');sourcePicker.setAttribute('aria-label','选择查看的来源截图');sourcePicker.addEventListener('change',()=>focusSource(sourcePicker.value));
    const original=make('details',null,'ocr-original');original.append(make('summary','查看原图'),sourcePicker,source);
    batchList=make('section',null,'ocr-batch-list');batchList.setAttribute('aria-label','各截图识别状态');
    list=make('div',null,'ocr-list');
    const diff=make('section',null,'ocr-diff');diff.dataset.diff='';diff.setAttribute('aria-label','导入前后变化');
    previewButton=button('预览所选变化',showPreview);previewButton.disabled=true;
    applyButton=button('确认填入并保存',apply);applyButton.disabled=true;
    undoButton=button('撤销本次填入',undoImport);undoButton.disabled=!undo;
    const footer=make('footer');footer.append(previewButton,applyButton,undoButton,button('返回修改',()=>{invalidate();step(2);message('请核对后勾选要填入的项目');}));
    count.className='ocr-count';filterLabel.classList.add('ocr-filter');
    const bar=make('div',null,'ocr-bar');
    selectAllButton=button('全选可信结果',()=>{
      const ids=new Set(NikkeImportModel.bulk(candidates));
      for(const c of candidates)if(ids.has(c.id))c.selected=true;
      invalidate();refreshDuplicates();
      message('已新增勾选 '+ids.size+' 项，低置信度和冲突项请手动核对。');
    });selectAllButton.dataset.selectTrusted='';selectAllButton.disabled=true;
    clearButton=button('取消全选',()=>{for(const c of candidates)c.selected=false;invalidate();refreshDuplicates();message('已取消全部勾选');});clearButton.dataset.clearSelection='';clearButton.disabled=true;
    const review=button('选中可填项',()=>{
      const visible=candidates.filter(c=>filter.checked||c.likely||c.selected);
      const conflicts=NikkeImportModel.observations(candidates);
      const ids=new Set(NikkeImportModel.bulk(visible,true).filter(id=>{
        const c=visible.find(item=>item.id===id);
        return !conflicts.get(NikkeImportModel.target(c))?.conflict;
      }));
      let added=0;
      for(const c of visible)if(ids.has(c.id)){c.selected=true;added++}
      invalidate();refreshDuplicates();
      message('新增 '+added+' 项，含待核对读数。冲突、缺值和未定箱型已跳过，请对照原图。');
    });
    bar.append(review,selectAllButton,clearButton,button('重新选图',()=>fileInput.click()));
    const batch=make('details',null,'ocr-files');batch.append(make('summary','截图详情'),batchList);
    const options=make('div',null,'ocr-options');options.append(filterLabel,original,batch);
    dialog.append(head,steps,tools,intro,status,bar,count,options,list,diff,footer);document.body.append(dialog);
    dialog.addEventListener('close',()=>{stop();releaseImages();candidates=[];list.replaceChildren();invalidate();});
    dialog.addEventListener('dragover',e=>{e.preventDefault();});
    dialog.addEventListener('drop',e=>{e.preventDefault();run(e.dataTransfer.files);});
    dialog.addEventListener('paste',e=>{if(e.target.matches('input[type=text],textarea'))return;const files=[...e.clipboardData.items].filter(i=>i.kind==='file'&&i.type.startsWith('image/')).map(i=>i.getAsFile()).filter(Boolean);if(files.length){e.preventDefault();run(files);}});
  }
  function init(){
    const form=document.getElementById('formSection');if(!form)return;
    notice=make('aside',null,'ocr-notice');notice.id='ocrNotice';notice.hidden=true;
    noticeText=make('span');noticeText.setAttribute('role','status');noticeText.setAttribute('aria-live','polite');
    noticeUndo=button('撤销本次填入',undoImport);noticeUndo.dataset.noticeUndo='';
    const dismiss=button('关闭提示',()=>{notice.hidden=true;});dismiss.setAttribute('aria-label','关闭导入提示');
    notice.append(noticeText,noticeUndo,dismiss);document.body.append(notice);
    const entry=make('div',null,'ocr-entry');const openButton=button('开始识别 ›',open);openButton.id='btnInventoryImport';
    const copy=make('div');copy.append(make('strong','截图导入'),make('span','等级、关卡、资源与箱子'));
    entry.append(hero(1),copy,openButton);
    const pair=document.querySelector('#appPlanner .identity');
    if(pair)pair.before(entry);else form.prepend(entry);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
