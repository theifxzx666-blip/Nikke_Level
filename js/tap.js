(() => {
  const labels='无限塔 同步器 极乐净土塔 米西利斯塔 泰特拉塔 朝圣者塔 前哨基地 保管箱 循环室 极乐净土研究 泰特拉研究 米西利斯研究 朝圣者研究 反常研究 火力研究 防御研究 辅助研究'.split(' ');
  const feature='tap_profile';
  const entry=document.createElement('button');
  entry.id='tapEntry';
  entry.type='button';
  entry.textContent='TapID · 游戏档案 ›';
  const dialog=document.createElement('dialog');
  dialog.id='tapCard';
  dialog.innerHTML=`<style>
  #tapEntry,#tapCard button{cursor:pointer;border:2px solid #112f5d;border-radius:8px;padding:9px 13px;background:#ffdc47;color:#102f68;font:bold 14px system-ui}
  #tapEntry{display:block;margin:0 0 12px auto;box-shadow:2px 2px #112f5d}
  #tapCard{width:min(480px,94vw);max-height:87dvh;box-sizing:border-box;padding:16px;border:3px solid #102f68;border-radius:16px;background:#eff6ff;color:#102f68;font:14px/1.5 system-ui}
  #tapCard::backdrop{background:#061731a6}
  #tapCard header,#tapCard section{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  #tapCard header{background:radial-gradient(#fff3 1px,transparent 1px) 0 0/6px 6px,#1559c6;color:white;margin:-16px -16px 12px;padding:10px 16px;border-bottom:4px solid #ffdc47;font:bold italic 21px system-ui}
  #tapCard header button{margin-left:auto}
  #tapCard input:not([type=checkbox]){flex:1;min-width:100px;width:130px;padding:9px;border:1px solid #739aca;border-radius:8px;font-size:16px}
  #tapCard article{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:10px 0}
  #tapCard article div{padding:8px;background:white;border-radius:6px}
  #tapCard b{float:right;color:#145ac5}
  #tapCard button:disabled{opacity:.55}
  #tapCard button.alt{background:white}
  #tapCard .tap-auto{display:flex;flex-direction:row;align-items:flex-start;gap:7px;margin:12px 0;font-size:12px}
  #tapCard #tapAuto{appearance:auto;accent-color:#1559c6;flex:none;width:18px;height:18px;min-height:0;min-width:0;padding:0;margin:1px 0 0;box-shadow:none}
  #tapCard p{margin:10px 0;overflow-wrap:anywhere}
  </style><header>TapID / 国服档案<button aria-label="关闭">×</button></header>
  <p id="tapWho"></p><section><input aria-label="TapID" inputmode="numeric" maxlength="18" placeholder="输入 TapID"><button id="tapRead">绑定并读取</button></section>
  <p role="status" aria-live="polite"></p><section><button class="alt" id="tapCloud">同步云端档案</button><button id="tapApply">填入同步器与基地</button><button class="alt" id="tapDrop">解绑</button><button class="alt" id="tapLogin">登录账号</button></section>
  <label class="tap-auto"><input type="checkbox" id="tapAuto">登录后自动获取并填入等级，前台每 5 分钟刷新</label><article></article><small>云端档案可跨设备查看；获取最新数据需本机助手在线。自动填入只更新国服同步器和基地，保留手动修改和更高等级。保管箱显示采集时的容量，绑定仅关联公开资料。</small>`;
  const q=s=>dialog.querySelector(s), input=q('input'), status=q('[role=status]');
  let account, profile, cloudRow=null, pending=false, epoch=0, busy=false, paused=false;
  let checked=false, checking=false, lastCheck=0, lastAuto=0, message='';
  const uid=()=>window.__nikkeSync?.user()?.id||'guest';
  const key=()=>feature+':'+account;
  const autoKey=()=>key()+':auto';
  const current=e=>epoch===e&&account===uid();
  const copy=x=>x==null?null:JSON.parse(JSON.stringify(x));
  // Downloads preserve collection time; compare content and the cloud revision.
  const signature=row=>JSON.stringify([row?.updated_at||null,row?.data_json?.id||null,
    row?.data_json?.time||null,!!row?.data_json?.unbound,row?.data_json?.values||null]);
  function valid(p){
    return p && typeof p.id==='string' && /^[1-9]\d{0,17}$/.test(p.id) &&
      Number.isSafeInteger(p.time) && p.time>0 && p.time<=Date.now()+60000 &&
      Array.isArray(p.values) && p.values.length===17 && p.values[1]>0 &&
      p.values.every((n,i)=>Number.isFinite(n)&&n>=0&&(i===7?n<=100:Number.isInteger(n)&&n<=99999));
  }
  function validateRow(row){
    if(row && !(valid(row.data_json)||row.data_json?.unbound===true))throw Error('invalid cloud');
    return copy(row);
  }
  function changedCloud(row){
    const p=row?.data_json;
    if(valid(p))return !profile||p.id!==profile.id||p.time>profile.time||
      (p.time===profile.time&&JSON.stringify(p.values)!==JSON.stringify(profile.values));
    return !!(p?.unbound&&profile);
  }
  function render(msg=message){
    message=msg;status.textContent=msg;
    entry.textContent='TapID · 游戏档案'+(pending?' · 云端有更新 ›':' ›');
    entry.dataset.cloudUpdate=String(pending);
    q('#tapWho').textContent=(account==='guest'?'仅保存在此浏览器':window.__nikkeSync?.user()?.email||'已登录')+
      (profile?' · 采集于 '+new Date(profile.time).toLocaleString():'');
    input.disabled=busy||!!profile;
    q('#tapRead').textContent=profile?'获取最新数据':'绑定并读取';
    q('#tapRead').disabled=busy||checking||pending;
    q('#tapCloud').hidden=account==='guest';q('#tapCloud').disabled=busy||checking;
    q('#tapCloud').textContent=pending?'同步云端更新':'检查云端档案';
    q('#tapLogin').hidden=account!=='guest';q('#tapAuto').disabled=busy||!profile;
    for(const b of [q('#tapApply'),q('#tapDrop')]){b.hidden=!profile;b.disabled=busy||checking||(b.id==='tapDrop'&&pending)}
    q('article').replaceChildren();
    if(profile){
      input.value=profile.id;
      for(const [title,items] of [['升级与基地',[1,6,7,8]],['无限之塔与企业塔',[0,2,3,4,5]],['企业研究',[9,11,10,12,13]],['职业研究',[14,15,16]]]){
        q('article').append(Object.assign(document.createElement('h3'),{textContent:title}));
        for(const i of items){
        const row=document.createElement('div'),b=document.createElement('b');
        b.textContent=profile.values[i]+(i===7?'%':'');row.append(labels[i],b);q('article').append(row);
        }
      }
    }
  }
  function switchAccount(){
    ++epoch;account=uid();profile=null;cloudRow=null;pending=false;
    busy=false;checking=false;checked=false;paused=false;lastCheck=0;lastAuto=0;input.value='';
    try{const p=JSON.parse(localStorage.getItem(key()));if(valid(p))profile=p}catch{}
    try{q('#tapAuto').checked=(localStorage.getItem(autoKey())??(account==='guest'?'no':'yes'))==='yes'}catch{q('#tapAuto').checked=false}
    render('');return refresh();
  }
  async function checkCloud(manual=false){
    if(account==='guest'||busy||checking)return false;
    const e=epoch;checking=true;render(manual?'正在检查云端档案…':message);
    try{
      const row=validateRow(await window.__nikkeSync.pull(feature));
      if(!current(e))return false;
      cloudRow=row;checked=true;lastCheck=Date.now();pending=changedCloud(row);
      render(pending?'云端档案有变化，请同步并确认。':manual?
        (profile&&valid(row?.data_json)&&row.data_json.time<profile.time?'本机档案较新，已保留本机数据。':'云端检查完成，暂无更新。'):message);
      return true;
    }catch{if(current(e))render('云端检查失败，已保留本机档案。请点击检查云端档案重试。');return false}
    finally{if(current(e)){checking=false;render()}}
  }
  async function download(){
    if(busy||checking)return;
    if(!await checkCloud(true)||!pending)return;
    const e=epoch,row=copy(cloudRow),before=localStorage.getItem(key());
    busy=true;render('云端档案等待确认…');
    try{
      const p=row.data_json;
      const prompt=p.unbound?'云端已解除 TapID 绑定，同步到此设备？':
        '云端 TapID '+p.id+' 的档案采集于 '+new Date(p.time).toLocaleString()+'，同步到此设备？已填入计算器的数值会保留。';
      const accept=await Mission.confirm("核对 Tap 档案",prompt,"同步档案","保留本机");
      if(!current(e))return;
      if(!accept){paused=true;render('已保留本机档案，本次暂停自动获取。');return}
      const latest=validateRow(await window.__nikkeSync.pull(feature));
      if(!current(e))return;
      if(signature(latest)!==signature(row)||localStorage.getItem(key())!==before){
        paused=true;checked=false;render('档案已变化，请重新检查云端后核对。');return;
      }
      const next=valid(p)?p:null;
      localStorage.setItem(key(),JSON.stringify(next));profile=next;pending=false;cloudRow=latest;paused=false;input.value='';
      render(next?'已同步云端档案。需要时可填入计算器。':'已同步云端解绑状态。');
    }catch{if(current(e))render('同步失败，已保留本机档案。请重试。')}
    finally{if(current(e)){busy=false;render()}}
  }
  async function update(drop=false,automatic=false){
    const e=epoch,id=input.value.trim();
    if(busy||checking||pending||!current(e))return;
    if(!/^[1-9]\d{0,17}$/.test(id))return render('请输入数字 TapID');
    const before=localStorage.getItem(key());busy=true;render(drop?'正在解绑…':'正在获取最新公开档案…');
    let p=null,msg='获取失败，请检查本机助手、浏览器本地网络权限及 TapID。';
    try{
      let baseline=null;
      if(account!=='guest'){
        baseline=validateRow(await window.__nikkeSync.pull(feature));if(!current(e))return;
        cloudRow=baseline;checked=true;pending=changedCloud(baseline);
        if(pending){paused=true;msg='云端档案有变化，请先同步并核对。';return}
      }
      if(!drop){
        lastAuto=Date.now();
        const request=()=>fetch('http://127.0.0.1:64094/profile',{cache:'no-store',headers:{'X-Planner-Tap':id},signal:AbortSignal.timeout(90000)});
        let r=await request();
        if(r.status>=500&&current(e)){await new Promise(resolve=>setTimeout(resolve,1000));if(!current(e))return;r=await request()}
        if(!current(e))return;
        if(!r.ok){msg='助手返回 '+r.status+'，请核对 TapID 与助手状态。';throw Error()}p=await r.json();if(!valid(p)||p.id!==id)throw Error();
        if(profile&&p.time<profile.time){msg='获取结果早于本机档案，已保留本机数据。';return}
      }
      if(!current(e))return;
      if(localStorage.getItem(key())!==before){paused=true;msg='本机档案已变化，请重新打开核对。';return}
      if(account!=='guest'){
        msg='云端保存未确认，已保留本机档案。请检查云端档案。';
        const latest=validateRow(await window.__nikkeSync.pull(feature));if(!current(e))return;
        if(signature(latest)!==signature(baseline)){
          cloudRow=latest;pending=changedCloud(latest);paused=true;msg='查询期间云端档案已变化，未覆盖。请重新检查云端。';return;
        }
        const next=p||{unbound:true,time:Date.now()};
        const result=await window.__nikkeSync.pushIfUnchanged(feature,next,baseline);if(!current(e))return;
        if(!result.ok){paused=true;throw Error()}
        const saved=validateRow(await window.__nikkeSync.pull(feature));if(!current(e))return;
        if(signature({data_json:saved?.data_json})!==signature({data_json:next}))throw Error();cloudRow=saved;pending=false;
      }
      localStorage.setItem(key(),JSON.stringify(p));profile=p;input.value='';paused=false;
      msg=drop?'已解绑':account==='guest'?'已保存到本机，登录后需重新绑定':'已获取最新数据并保存到账号云端。';
      if(!drop)return true;
      q('#tapAuto').checked=false;localStorage.setItem(autoKey(),'no')
    }catch{if(profile)msg+=' 当前显示上次档案。'}
    finally{if(current(e)){busy=false;render(msg)}}
  }
  async function autoUpdate(){
    if((account==='guest'&&!dialog.open)||!profile||!q('#tapAuto').checked||paused||document.hidden||Date.now()-lastAuto<300000)return;
    if(account!=='guest'&&(!checked||Date.now()-lastCheck>60000)&&!await checkCloud(false))return;
    if(!pending&&!checking&&!busy)return update(false,true);
  }
  let edits=0;
  document.addEventListener('input',ev=>{if(ev.isTrusted&&ev.target.closest('#formSection'))edits++},true);
  async function refresh(){
    const e=epoch,version=edits,raw=localStorage.nikke_planner_form_v1,before=localStorage.getItem(key());
    if(account==='guest')return autoUpdate();
    if(!await checkCloud(false)||!current(e)||paused||!q('#tapAuto').checked)return;
    const p=cloudRow?.data_json;
    if(pending&&valid(p)&&(!profile||profile.id===p.id&&p.time>profile.time)&&localStorage.getItem(key())===before){
      try{localStorage.setItem(key(),JSON.stringify(p))}catch{return render('本机存储失败，请检查可用空间。')}
      profile=p;pending=false;render('已读取账号云端的 Tap 档案。');
    }
    if(!profile||pending)return;
    const fresh=await autoUpdate();
    if(!current(e)||!profile||busy||checking||pending||paused||!q('#tapAuto').checked)return;
    for(let i=0;i<50&&current(e)&&(!window.NikkePlannerInventory||!window.__nikkeSync?.plannerReady?.());i++)await new Promise(resolve=>setTimeout(resolve,100));
    if(!current(e)||!profile||paused||!window.NikkePlannerInventory||!window.__nikkeSync?.plannerReady?.()||!q('#tapAuto').checked||pending||busy||edits!==version||raw!==localStorage.nikke_planner_form_v1)return;
    let saved;
    try{saved=raw?JSON.parse(raw):null}catch{return}
    if(saved&&(saved.server!=='cn'||+saved.current>profile.values[1]||+saved.base>profile.values[6]||
        (!fresh&&Date.parse(saved.saved_at+'T'+saved.capture_time)>=profile.time)))return;
    applyProfile(true);
  }
  q('header button').onclick=()=>dialog.close();
  q('#tapLogin').onclick=()=>{if(window.__nikkeSync){dialog.close();window.__nikkeSync.open()}else render('账号服务尚未就绪')};
  q('#tapRead').onclick=async()=>{
    const e=epoch,version=edits,bound=!!profile,raw=localStorage.nikke_planner_form_v1;
    if(await update()&&current(e)&&!bound&&raw===localStorage.nikke_planner_form_v1&&edits===version&&q('#tapAuto').checked&&window.__nikkeSync?.plannerReady?.())applyProfile(true);
  };
  q('#tapCloud').onclick=download;
  q('#tapAuto').onchange=()=>{try{localStorage.setItem(autoKey(),q('#tapAuto').checked?'yes':'no');paused=false;refresh()}catch{q('#tapAuto').checked=false;render('自动获取偏好保存失败')}};
  q('#tapDrop').onclick=async()=>{const e=epoch;if(await Mission.confirm('解除绑定','解除当前 TapID 绑定？已填入的等级会保留。','解除绑定')&&current(e))update(true)};
  q('#tapApply').onclick=()=>applyProfile(false);
  function applyProfile(automatic){
    if(!profile||busy||!current(epoch))return;
    if((document.querySelector('#v11Srv')?.value||localStorage.nikke_planner_server||'cn')!=='cn')return render('请先切换到国服');
    const [a,b]=['current','base'].map(k=>document.getElementById('f_'+k));
    const x=profile.values[1],y=profile.values[6];
    if(!a||!b||!window.NikkePlannerInventory)return render('计算器尚未就绪');
    if(x<200||x>1401||!y||!window.NikkeOutpost?.incomeForLevel(y,true))return render('档案等级超出计算表范围，请手动核对。');
    if(automatic&&Date.now()-profile.time>300000)return;
    if(automatic&&+a.value===x&&+b.value===y)return;
    if(automatic&&localStorage.nikke_planner_form_v1&&(+a.value>x||+b.value>y))return;
    if(automatic&&document.querySelector('.mission-receipt button'))return;
    const before=[a.value,b.value];
    try{
      a.value=x;b.value=y;b.dispatchEvent(new Event('change',{bubbles:true}));
      const data=window.NikkePlannerInventory.commit();
      if(+data.current!==x||+data.base!==y)throw Error();
      render('已填入同步器 '+x+'、基地 '+y);
    }catch{[a.value,b.value]=before;b.dispatchEvent(new Event("change",{bubbles:true}));try{window.NikkePlannerInventory.commit()}catch{}render('填入失败，请核对表单')}
  };
  entry.onclick=async()=>{
    dialog.showModal();
    if(uid()!==account)await switchAccount();else await checkCloud(false);
    autoUpdate();
  };
  function init(){
    document.body.append(dialog);window.NikkeTapEntry=entry;
    document.querySelector('#nkFeaList')?.before(entry);switchAccount();
    setInterval(()=>{if(uid()!==account)switchAccount()},500);
    setInterval(()=>{if(!document.hidden)refresh()},300000);
    window.addEventListener('online',()=>{lastAuto=0;refresh()});
    window.addEventListener('focus',()=>{if(Date.now()-lastCheck>60000)refresh()});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden&&Date.now()-lastCheck>60000)refresh()});
    window.addEventListener('storage',e=>{if(e.key===key()||e.key===autoKey()||e.key===null)switchAccount()});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
