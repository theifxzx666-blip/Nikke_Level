window.Mission=(()=>{
  const el=(tag,text,cls)=>Object.assign(document.createElement(tag),{textContent:text,className:cls||''});
  const account=()=>window.__nikkeSync?.user()?.id||'guest';
  function confirm(title,body,ok='确认',cancel='暂不操作'){
    return new Promise(resolve=>{
      const d=el('dialog','','mission-dialog'),head=el('header',title),foot=el('footer','');
      const img=el('img','');img.src='ocr/hero-2.png';img.alt='';head.prepend(img);
      for(const [label,value] of [[cancel,'no'],[ok,'yes']]){
        const b=el('button',label);b.type='button';b.onclick=()=>d.close(value);foot.append(b);
      }
      d.append(head,typeof body==='string'?el('p',body):body,foot);
      d.onclose=()=>{d.remove();resolve(d.returnValue==='yes')};
      document.body.append(d);d.showModal();
    });
  }
  let session,undo;
  function prepare(snap,defs){session={snap,defs,owner:account()}}
  function saved(key,calculate,collect,manual){
    const current=session;
    undo=null;
    const fingerprint=()=>JSON.stringify([collect(),[...manual],document.getElementById('v11Srv')?.value,localStorage.getItem(key)]);
    const stamp=fingerprint();
    current.valid=()=>current===session&&current.owner===account()&&stamp===fingerprint();
    current.apply=(changes,back)=>{
      const raw=localStorage.getItem(key),oldManual=[...manual].map(k=>[k,document.getElementById('f_'+k).value]);
      const set=reverse=>changes.forEach(c=>{c.input.value=reverse?c.before:c.after});
      const restoreCosts=keys=>{
        collect();
        manual.clear();
        for(const [k,v] of keys){document.getElementById('f_'+k).value=v;manual.add(k)}
      };
      try{
        set(back);
        restoreCosts(back?undo.manual:[]);
        calculate(true);
        if(changes.some(c=>c.input.value!==String(back?c.before:c.after)))throw Error();
        undo=back?null:{changes,manual:oldManual,session};
        receipt(back?'已撤销，库存和等级已恢复。':'已扣除并重算。仅更新本机，下次编辑、重算或离开前可撤销。');
      }catch{
        undo=null;
        set(!back);restoreCosts(oldManual);
        try{calculate(true)}catch{}
        if(raw!==null&&localStorage.getItem(key)!==raw)localStorage.setItem(key,raw);
        receipt('保存或重算失败，请检查存储空间并核对库存。');
      }
    };
  }
  function receipt(message){
    const row=el('div',message,'mission-receipt');row.setAttribute('role','status');
    if(undo){
      const b=el('button','撤销本次扣除');
      b.onclick=()=>{
        if(!undo?.session.valid())return row.textContent='库存、账号或方案已变化，已停止撤销，避免覆盖新数据。';
        undo.session.apply(undo.changes,true);
      };
      row.append(b);
    }
    document.getElementById('tabResult').prepend(row);row.scrollIntoView({block:'nearest'});
  }
  function offer(host,snap,plan,goal){
    if(!plan?.feasible||goal<=snap.current_sync_level||!plan.balance)return;
    const ctx=session;
    const b=el('button','已升至 Lv. '+goal+' · 扣除所用资源','mission-spend');b.type='button';host.append(b);
    b.onclick=async()=>{
      const changes=[],body=el('section','');
      const add=(input,label,after)=>{
        const before=input.value;
        if(!Number.isFinite(after)||after<0)throw Error();
        changes.push({input,before,after});
        const r=el('div',label);r.append(el('b',(before||'0')+' → '+after));body.append(r);
      };
      const field=k=>document.getElementById('f_'+k);
      const debit=(input,name,count)=>{
        if(!Number.isSafeInteger(+input.value)||!Number.isSafeInteger(count)||count<0)throw Error();
        if(count)add(input,name,+input.value-count);
      };
      const stale=()=>confirm('方案已变化','请按最新库存重新计算，未扣除资源。','知道了','返回');
      try{
        if(!ctx.valid()||ctx.snap!==snap)return stale();
        add(field('current'),'同步器',goal);
        for(const [key,label,r] of [['credit','信用点','credit'],['battle','战斗数据辑','battle_data'],['dust','芯尘','core_dust']])
          add(field('bare_'+key),label,plan.balance[r]);
        for(const [name,group] of Object.entries(plan.fixed_used||{}))
          for(const [h,n] of Object.entries(group))
            debit([...document.querySelectorAll('input.fixed')].find(x=>x.dataset.label===name&&x.dataset.h===h),name+' · '+h+'h',n);
        for(const row of plan.selectable||[])if(row.used)debit(field(ctx.defs.find(x=>x.name===row.name).id),row.name,row.used);
        body.append(el('p','请确认游戏内已按方案升级。将保存开箱后的余额，更新本机等级并立即刷新结果，不自动上传。下次编辑、重算或离开前可撤销本次扣除。'));
        if(!await confirm('英雄补给 · 核对扣除',body,'确认扣除并重算','先不扣'))return;
        if(!ctx.valid()||!b.isConnected||changes.some(c=>c.input.value!==c.before))return stale();
        ctx.apply(changes,false);
      }catch{return stale()}
    };
  }
  return {confirm,prepare,saved,offer};
})();
