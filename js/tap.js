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
  #tapCard input{flex:1;min-width:100px;width:130px;padding:9px;border:1px solid #739aca;border-radius:8px;font-size:16px}
  #tapCard article{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:10px 0}
  #tapCard article div{padding:8px;background:white;border-radius:6px}
  #tapCard b{float:right;color:#145ac5}
  #tapCard button:disabled{opacity:.55}
  #tapCard button.alt{background:white}
  #tapCard p{margin:10px 0;overflow-wrap:anywhere}
  </style><header>TapID / 国服档案<button aria-label="关闭">×</button></header>
  <p id="tapWho"></p><section><input aria-label="TapID" inputmode="numeric" maxlength="18" placeholder="输入 TapID"><button id="tapRead">绑定并读取</button></section>
  <p role="status"></p><section><button id="tapApply">填入同步器与基地</button><button class="alt" id="tapDrop">解绑</button><button class="alt" id="tapLogin">登录账号</button></section>
  <article></article><small>读取公开档案需本机助手。打开时每 5 分钟刷新，数据以官方展示为准。绑定仅关联公开资料，无法证明角色归属。</small>`;
  const q=s=>dialog.querySelector(s), input=q('input'), status=q('[role=status]');
  let account, profile, epoch=0, busy=false, paused=false;
  const uid=()=>window.__nikkeSync?.user()?.id||'guest';
  const key=()=>feature+':'+account;
  function valid(p){
    return p && typeof p.id==='string' && /^[1-9]\d{0,17}$/.test(p.id) &&
      Number.isSafeInteger(p.time) && p.time>0 && p.time<=Date.now()+60000 &&
      Array.isArray(p.values) && p.values.length===17 && p.values[1]>0 &&
      p.values.every((n,i)=>Number.isFinite(n)&&n>=0&&(i===7?n<=100:Number.isInteger(n)&&n<=99999));
  }
  function render(msg){
    status.textContent=msg;
    q('#tapWho').textContent=(account==='guest'?'仅保存在此浏览器':window.__nikkeSync.user()?.email||'已登录')+
      (profile?' · '+new Date(profile.time).toLocaleString():'');
    input.disabled=busy||!!profile;
    q('#tapRead').textContent=profile?'立即刷新':'绑定并读取';
    q('#tapRead').disabled=busy;
    q('#tapLogin').hidden=account!=='guest';
    for(const b of [q('#tapApply'),q('#tapDrop')]){b.hidden=!profile;b.disabled=busy}
    q('article').replaceChildren();
    if(profile){
      input.value=profile.id;
      for(const i of [1,6,0,7,2,3,4,5,8,9,11,10,12,13,14,15,16]){
        const row=document.createElement('div'),b=document.createElement('b');
        b.textContent=profile.values[i]+(i===7?'%':'');
        row.append(labels[i],b);
        q('article').append(row);
      }
    }
  }
  const current=e=>epoch===e&&account===uid();
  async function restore(){
    const e=++epoch;
    paused=false;account=uid();profile=null;input.value='';
    try{const p=JSON.parse(localStorage.getItem(key()));if(valid(p))profile=p}catch{}
    busy=account!=='guest';
    render(busy?'正在核对云端绑定…':'');
    if(!busy)return;
    try{
      const row=await window.__nikkeSync.pull(feature);
      if(!current(e))return;
      if(row&&!row.data_json?.unbound&&!valid(row.data_json))throw Error();
      const cloud=valid(row?.data_json)?row.data_json:null;
      if(profile && cloud && (profile.id!==cloud.id || cloud.time>profile.time)){
        if(cloud.time<=profile.time || !confirm('云端 TapID '+cloud.id+' 的档案更新于 '+new Date(cloud.time).toLocaleString()+'，同步到本机？')){
          paused=true;busy=false;render('已保留本机档案');return;
        }
      }
      profile=cloud;
      localStorage.setItem(key(),JSON.stringify(profile));
      input.value='';
      busy=false;render(profile?'已从账号恢复':'尚未绑定');
    }catch{
      if(current(e)){busy=false;render('云端读取失败，仅显示本机缓存。请重新打开重试。')}
    }
  }
  async function update(drop=false){
    const e=epoch,id=input.value.trim();
    if(busy||!current(e))return;
    if(!/^[1-9]\d{0,17}$/.test(id))return render('请输入数字 TapID');
    busy=true;render(drop?'正在解绑…':'正在读取公开档案…');
    let p=null,msg='读取失败，请检查本机助手、浏览器本地网络权限及 TapID。';
    try{
      if(!drop){
        const r=await fetch('http://127.0.0.1:64094/profile',{headers:{'X-Planner-Tap':id},signal:AbortSignal.timeout(90000)});
        if(!r.ok)throw Error();
        p=await r.json();
        if(!valid(p)||p.id!==id)throw Error();
      }
      if(!current(e))return;
      if(account!=='guest'){
        msg='云端保存未确认，请重新打开核对。';
        const old=await window.__nikkeSync.pull(feature);
        if(!current(e))return;
        if((old?.data_json?.id||null)!==(profile?.id||null)){
          return restore();
        }
        const result=await window.__nikkeSync.push(feature,p||{unbound:true});
        if(!current(e))return;
        if(!result.ok)throw Error();
        const saved=(await window.__nikkeSync.pull(feature))?.data_json;
        if(!current(e))return;
        if(drop?!saved?.unbound:saved?.id!==id||saved.time!==p.time)throw Error();
      }
      profile=p;input.value='';
      msg='本机缓存写入失败';
      localStorage.setItem(key(),JSON.stringify(p));
      msg=drop?'已解绑':account==='guest'?'已保存到本机，登录后需重新绑定':'已保存并核对云端档案';
    }catch{if(profile)msg+=' 当前显示上次档案。'}
    finally{if(current(e)){busy=false;render(msg)}}
  }
  q('header button').onclick=()=>dialog.close();
  q('#tapLogin').onclick=()=>{if(window.__nikkeSync){dialog.close();window.__nikkeSync.open()}else render('账号服务尚未就绪')};
  q('#tapRead').onclick=()=>update();
  q('#tapDrop').onclick=()=>{if(confirm('解除当前 TapID 绑定？已填入的等级会保留。'))update(true)};
  q('#tapApply').onclick=()=>{
    if(!profile||busy||!current(epoch))return;
    if((document.querySelector('#v11Srv')?.value||localStorage.nikke_planner_server||'cn')!=='cn')return render('请先切换到国服');
    const [a,b]=['current','base'].map(k=>document.getElementById('f_'+k));
    const x=profile.values[1],y=profile.values[6];
    if(!a||!b||!window.NikkePlannerInventory)return render('计算器尚未就绪');
    const before=[a.value,b.value];
    try{
      a.value=x;b.value=y;
      const data=window.NikkePlannerInventory.commit();
      if(+data.current!==x||+data.base!==y)throw Error();
      render('已填入同步器 '+x+'、基地 '+y);
    }catch{[a.value,b.value]=before;try{window.NikkePlannerInventory.commit()}catch{}render('填入失败，请核对表单')}
  };
  entry.onclick=()=>{dialog.showModal();if(!busy)restore()};
  function init(){
    document.body.append(dialog);
    window.NikkeTapEntry=entry;
    document.querySelector('#nkFeaList')?.before(entry);
    setInterval(()=>{
      if(dialog.open&&uid()!==account)restore();
    },500);
    setInterval(()=>{
      if(dialog.open&&profile&&!paused&&!document.hidden&&!busy)update();
    },300000);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
