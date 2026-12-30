window.Mission=(()=>{
  const el=(tag,text,cls)=>Object.assign(document.createElement(tag),{textContent:text,className:cls||''});
  const account=()=>window.__nikkeSync?.user()?.id||'guest';
  function confirm(title,body,ok='确认',cancel='暂不操作'){
    return new Promise(resolve=>{
      const d=el('dialog','','mission-dialog'),head=el('header',title),foot=el('footer','');
      const img=el('img','');img.src='ocr/hero-2.png';img.alt='';head.prepend(img);
      if(body.className==='supply'){
        d.classList.add('supply-dialog');
        const level=el('span','','supply-level');
        level.append(el('small','同步器升级 · 核对扣除'),el('span','Lv. '+body.dataset.from),el('i','▶▶'),el('strong','Lv. '+body.dataset.to));
        head.replaceChildren(img,level,el('mark','+'+(body.dataset.to-body.dataset.from)+' 级'));
        d.setAttribute('aria-label',title);
      }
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
      const [level,...items]=undo.changes;
      const summary=el('span','','supply-summary');
      summary.append(el('strong','同步器 Lv. '+level.before+' → '+level.after));
      for(const item of items.slice(3)){
        const cell=el('span','');
        const key=item.input.dataset.label||item.input.id.slice(2);
        cell.append(icon(boxIcons[key]));
        const label=item.input.dataset.h?key+' '+item.input.dataset.h+'h':{ark:'方舟Ⅰ',growth:'30天成长',challenger:'挑战者'}[key];
        cell.append(el('small',label));
        cell.append(el('span','−'+number(+item.before-item.after)));
        summary.append(cell);
      }
      row.prepend(summary);
      const b=el('button','撤销本次扣除');
      b.onclick=()=>{
        if(!undo?.session.valid())return row.textContent='库存、账号或方案已变化，已停止撤销，避免覆盖新数据。';
        undo.session.apply(undo.changes,true);
      };
      row.append(b);
    }
    document.getElementById('tabResult').prepend(row);row.scrollIntoView({block:'nearest'});
  }
  const number=n=>n.toLocaleString('en-US',{maximumFractionDigits:6});
  const boxIcons={'信用点盒':'box_credit','芯尘盒':'box_core_dust','战斗数据辑盒':'box_battle','成长套组':'box_growth',ark:'mbox_ark',growth:'mbox_30d',challenger:'mbox_challenger'};
  function icon(key,label=''){
    const img=el('img','');
    img.alt=label;
    img.src=window.__NK_ICONS__?.[key]||'assets/'+key+(key==='mbox_30d'?'.jpg':'.webp');
    return img;
  }
  function comparison(before,after){
    const line=el('span','','supply-values');
    line.append(el('span',number(before)),el('i','→'),el('strong',number(after)));
    return line;
  }
  function offer(host,snap,plan,goal){
    if(!plan?.feasible||goal<=snap.current_sync_level||!plan.balance)return;
    const ctx=session;
    const b=el('button','已升至 Lv. '+goal+' · 扣除所用资源','mission-spend');b.type='button';host.append(b);
    b.onclick=async()=>{
      const changes=[],body=el('section','','supply'),boxes=el('article','','supply-grid');
      body.dataset.from=snap.current_sync_level;
      body.dataset.to=goal;
      let total=0;
      const add=(input,after)=>{
        const before=input.value;
        if(!Number.isFinite(after)||after<0)throw Error();
        changes.push({input,before,after});
      };
      const field=k=>document.getElementById('f_'+k);
      const debit=(input,name,count,key,choices)=>{
        if(!Number.isSafeInteger(+input.value)||!Number.isSafeInteger(count)||count<0)throw Error();
        if(!count)return;
        const remaining=+input.value-count;
        add(input,remaining);
        total+=count;
        const card=el('article','','supply-box'),pic=el('span','','supply-pic');
        pic.append(icon(boxIcons[key]),el('b','−'+number(count)));
        const caption=el('strong',key==='ark'?'方舟补给Ⅰ':key==='growth'?'30天成长箱':name);
        caption.title=name;
        card.append(pic,caption,comparison(+input.value,remaining));
        if(choices){
          const split=el('span','','supply-split');
          for(const [label,n] of Object.entries(choices))if(n){
            const part=el('span','');
            part.append(icon({'信用点':'res_credit','战斗数据辑':'res_battle','芯尘':'res_dust'}[label],label),el('span','×'+number(n)));
            part.title=label+' '+n+' 箱';split.append(part);
          }
          card.append(split);
        }
        boxes.append(card);
      };
      const stale=()=>confirm('方案已变化','请按最新库存重新计算，未扣除资源。','知道了','返回');
      try{
        if(!ctx.valid()||ctx.snap!==snap)return stale();
        add(field('current'),goal);
        const heading=el('h3','升级物资');
        heading.append(el('small','现有 → 升级后'));
        body.append(heading);
        for(const [key,label,r] of [['credit','信用点','credit'],['battle','战斗数据辑','battle_data'],['dust','芯尘','core_dust']]){
          const before=snap.bare_resources[r],cost=plan.needed[r],after=plan.balance[r];
          const gain=Math.round(after+cost-before);
          add(field('bare_'+key),after);
          const row=el('article','','supply-resource'),flow=el('span','','supply-flow');
          flow.append(el('span',gain?'开箱 +'+number(gain):'仅用库存',gain?'':'supply-stock'),el('span','升级 −'+number(cost)));
          row.append(icon('res_'+key),el('strong',label),comparison(before,after),flow);
          body.append(row);
        }
        for(const [name,group] of Object.entries(plan.fixed_used||{}))
          for(const [h,n] of Object.entries(group))
            debit([...document.querySelectorAll('input.fixed')].find(x=>x.dataset.label===name&&x.dataset.h===h),name+' · '+h+'h',n,name);
        for(const row of plan.selectable||[])if(row.used){
          const key=ctx.defs.find(x=>x.name===row.name).id;
          debit(field(key),row.name,row.used,key,row.choices);
        }
        const title=el('h3',total?'开箱清单':'本次无需开箱');
        title.append(el('small',total?'共 '+number(total)+' 箱 · 现有 → 剩余':'现有物资足够'));
        body.append(title,boxes);
        body.append(el('p','已经在游戏里升级了吗？确认后扣除本机库存并刷新结果，不自动上传。编辑、重算或离开前可撤销。'));
        if(!await confirm('英雄补给 · 核对扣除',body,'确认扣除并重算','先不扣'))return;
        if(!ctx.valid()||!b.isConnected||changes.some(c=>c.input.value!==c.before))return stale();
        ctx.apply(changes,false);
      }catch{return stale()}
    };
  }
  return {confirm,prepare,saved,offer};
})();
