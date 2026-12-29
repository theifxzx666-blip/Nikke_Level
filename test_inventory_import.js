const assert=require('assert/strict'),fs=require('fs');
const M=require('./ocr/model.js');
for(const s of ['0','x0','０','×6,738'])assert.equal(M.count(s),s.includes('738')?6738:0);
for(const s of ['',null,'1.2','1.2M','-1','2/50','x65B','12,34','9007199254740992'])assert.equal(M.count(s),null,String(s));
for(const h of [1,2,4,8,12,24])assert.equal(M.hour(h+'小时'),h);
for(const s of ['3小时','24','240小时','x12','1小时9'])assert.equal(M.hour(s),null);
const labels=['芯尘盒','战斗数据辑盒','信用点盒','成长套组'];
const hours=[1,2,4,8,12,24];
const candidates=labels.flatMap((label,i)=>hours.map((hours,j)=>({label,hours,value:String(i*6+j),selected:true,id:i+':'+j})));
assert.equal(M.selection(candidates).length,24);
assert.equal(M.selection([{...candidates[0],value:'0'}])[0].value,'0');
assert.equal(M.selection([{...candidates[0],selected:false,value:''}]).length,0);
assert.throws(()=>M.selection([{...candidates[0],value:''}]),/非负整数/);
assert.throws(()=>M.selection([{...candidates[0],label:'方舟'}]),/不受支持/);
assert.throws(()=>M.selection([candidates[0],candidates[0]]),/多格/);
for(const file of ['index.html','mobile.html']){
 const html=fs.readFileSync(file,'utf8');
 // Read field attributes independently of the production adapter.
 const inputs=[...html.matchAll(/<input[^>]*class="fixed"[^>]*>/g)].map(m=>m[0]);
 assert.equal(inputs.length,24,file);
 for(const label of labels)for(const h of hours)assert.equal(inputs.filter(t=>t.includes('data-label="'+label+'"')&&t.includes('data-h="'+h+'"')).length,1,file+label+h);
 assert.ok(html.includes('ocr/import-ui.js'),file);
}
const changes=M.selection([candidates[0]]), key=changes[0].key;
assert.deepEqual(M.compare(changes,{[key]:'1'},{[key]:'1'}),[]);
assert.deepEqual(M.compare(changes,{[key]:'1'},{[key]:'2'}),[key]);
for(const [raw,expected] of [['0','0'],['49,475','49475'],['１７１２９Ｋ','17129K'],['1.2m','1.2M'],['0.001K','0.001K'],['3万','3万'],['2亿','2亿'],['1B','1B']])assert.equal(M.amount(raw),expected);
for(const raw of ['',null,'-4','1/2','1.5','12,34','1e3','K','325KK','0.0001K','0.00000001','9007199254741K','必要14000'])assert.equal(M.amount(raw),null,String(raw));
const held=['bare_credit','bare_battle','bare_dust'].map((resource,i)=>({resource,value:['11221K','10553K','49475'][i],selected:true,id:'r'+i}));
assert.equal(M.selection([...held,...candidates]).length,27);
assert.throws(()=>M.selection([held[0],held[0]]),/多个持有量/);
assert.throws(()=>M.selection([{...held[0],resource:'constructor'}]),/不支持/);
assert.throws(()=>M.selection([{...held[0],value:''}]),/持有量及单位/);
for(const file of ['index.html','mobile.html'])for(const {resource} of held)assert.equal(fs.readFileSync(file,'utf8').split('id="f_'+resource+'"').length,2);
console.log('inventory import: held resources,  strict quantities, 24 mappings, zero, partial updates, conflicts passed');

const line=(text,x,y)=>({text,box:{x,y,w:80,h:25}});
const results=M.profile([line('Lv636',0,0),line('同步等级',0,120),line('ILv550',210,120),line('NORMAL',0,190),line('HARD',110,190),line('42-44',0,235),line('36-37',110,235),line('768层',230,235)]);
assert.deepEqual(results.map(c=>[c.progress,c.value]),[['current','550'],['normal_stage','42-44'],['hard_stage','36-37']]);
assert.equal(M.selection(results).length,0);
assert.equal(M.profile([line('增强',0,0),line('550',110,0),line('551',220,0)])[0].value,'550');
assert.equal(M.profile([line('增强',0,0),line('551',220,0),line('Lv636',0,100)]).length,0);
for(const value of ['199','1402','550K'])assert.throws(()=>M.selection([{...results[0],selected:true,value}]));
// Multiple screenshots are observations of the same inventory, never additions.
const same=[{...candidates[0],id:'image-0-cell-0',value:'00120'},
 {...candidates[0],id:'image-1-cell-0',value:'120'}];
let group=M.observations(same).get(M.target(same[0]));
assert.equal(group.items.length,2);assert.equal(group.conflict,false);
assert.throws(()=>M.selection(same),/多格/);
assert.equal(M.selection([same[0],{...same[1],selected:false}])[0].value,'120');
group=M.observations([same[0],{...same[1],value:'171'}]).get(M.target(same[0]));
assert.equal(group.conflict,true);
assert.equal(M.observations([{...held[0],value:'1.2M'},{...held[0],value:'1200K'}]).get('bare_credit').conflict,false);
assert.equal(M.observations([{...held[0],value:'1.001K'},{...held[0],value:'1001'}]).get('bare_credit').conflict,false);
assert.equal(M.observations([{...held[0],value:'1.2M'},{...held[0],value:''}]).get('bare_credit').conflict,true);
assert.equal(M.observations([{...results[0],value:'550'},{...results[0],value:'551'}]).get('current').conflict,true);
assert.equal(M.observations([{label:'',hours:null,value:''}]).size,0);
console.log('batch observations: equivalent values, conflicting values, unknown fields and duplicate-write protection passed');
const special=Object.keys(M.specials).map((special,i)=>({special,value:String(i),selected:true,id:'s'+i}));
assert.deepEqual(M.selection(special).map(c=>[c.key,c.value]),[['ark','0'],['growth','1'],['challenger','2']]);
for(const special of ['pending','constructor','host'])assert.throws(()=>M.selection([{special,value:'1',selected:true}]),/确认具体箱型/);
assert.throws(()=>M.selection([{label:'成长套组',hours:null,value:'386',selected:true}]),/选择实际小时档/);
assert.throws(()=>M.selection([special[0],special[0]]),/多格/);
assert.throws(()=>M.selection([{...special[0],value:''}]),/非负整数/);
assert.equal(M.target({special:'pending',label:'信用点盒',hours:1}),null);
assert.equal(M.observations([{...special[0],value:'120'},{...special[0],value:'121'}]).get('ark').conflict,true);
for(const file of ['index.html','mobile.html'])for(const {special:k} of special)assert.equal(fs.readFileSync(file,'utf8').split('id="f_'+k+'"').length,2);
// Confusable lookalikes must fail the family score gap, even with a high score.
const vm=require('vm'),context={self:{}};vm.runInNewContext(fs.readFileSync('ocr/icons.js','utf8'),context);
const classify=context.self.NikkeNativeIcons.special;
assert.equal(classify([{label:'supply',score:.824},{label:'suite',score:.657}],{red:0,blue:0,yellow:0}),'supply');
assert.equal(classify([{label:'supply',score:.8},{label:'suite',score:.78}],{red:0,blue:0,yellow:440}),null);
assert.equal(classify([{label:'suite',score:.88},{label:'supply',score:.72}],{red:170,blue:2,yellow:4}),'suite');
assert.equal(classify([{label:'suite',score:.88},{label:'supply',score:.72}],{red:4,blue:2,yellow:170}),null);
console.log('special boxes: field whitelist, ambiguity, missing hours, zero, duplicate observations and lookalike rejection passed');
// Bulk selection requires independent type/hour/quantity evidence and never adds snapshots.
const trusted={id:'trusted',label:'芯尘盒',hours:2,value:'61',likely:true,selected:false,issues:[],
 evidence:{color:'red',counts:[61,61],textConfidence:.98,mark:{p:{score:.92},hour:{h:2,score:.96,gap:.05}}}};
const clone=c=>JSON.parse(JSON.stringify(c));
assert.equal(M.confidence(trusted).level,'high');
assert.deepEqual(M.bulk([trusted]),['trusted']);
for(const change of [c=>{delete c.evidence.mark.p;},c=>{c.evidence.textConfidence=.8;},c=>{c.evidence.counts=[61,67];},c=>{c.evidence.mark.hour.gap=.01;},c=>{c.evidence.color='yellow';},c=>{c.edited=true;},c=>{c.value='';},c=>{c.hours=null;},c=>{c.likely=false;},c=>{c.issues=['末位笔画与文字读数不一致，请核对 1 或 7'];}]){
 const c=clone(trusted);change(c);assert.equal(M.confidence(c).level,'review');assert.deepEqual(M.bulk([c]),[]);
}
assert.equal(M.confidence({...trusted,value:'0',evidence:{...trusted.evidence,counts:[0,0]}}).level,'high');
const duplicate={...clone(trusted),id:'duplicate',value:'061'};
assert.deepEqual(M.bulk([trusted,duplicate]),['trusted']);
assert.deepEqual(M.bulk([trusted,{...duplicate,value:'62'}]),[]);
assert.deepEqual(M.bulk([trusted,{...duplicate,value:''}]),[]);
const explicit={...duplicate,selected:true,edited:true};
assert.deepEqual(M.bulk([trusted,explicit]),[]);assert.equal(explicit.selected,true);
const resource={id:'resource',resource:'bare_credit',likely:true,value:'1.2M',evidence:{score:.95,agreement:2,textConfidence:.98,p:{score:.91}}};
assert.equal(M.confidence(resource).level,'high');
assert.deepEqual(M.bulk([resource,{...resource,id:'equivalent',value:'1200K'}]),['resource']);
assert.equal(M.confidence({...resource,evidence:{...resource.evidence,agreement:1}}).level,'review');
for(const special of ['ark','challenger','pending'])assert.equal(M.confidence({...trusted,special}).level,'review');
assert.equal(M.confidence({...trusted,label:'成长套组'}).level,'review');
const monthly={...clone(trusted),special:'growth'};monthly.evidence.mark.specialScores=[{label:'monthly',score:.95},{label:'supply',score:.6}];
assert.equal(M.confidence(monthly).level,'high');
monthly.evidence.mark.specialScores[1].score=.94;assert.equal(M.confidence(monthly).level,'review');
const progressLines=[{...line('同步等级',0,120),charConf:.99,minCharConf:.98},{...line('Lv550',210,120),charConf:.98,minCharConf:.97}];
assert.equal(M.confidence(M.profile(progressLines)[0]).level,'high');
assert.equal(M.confidence(results[0]).level,'review');
console.log('trusted bulk: fail-closed evidence, manual edits, conflicts, equivalent units, explicit choices, ambiguity and progress confidence passed');

const stack=(band,special)=>({label:special?'同图标补给箱待确认':'成长套组',special,evidence:{mark:{band}},likely:true,value:'3'});
const order=[stack('purple','pending'),stack('purple','pending'),stack('blue','pending'),trusted,duplicate,stack('gold'),stack('purple'),stack('purple'),stack('blue')];
M.orderHints(order);
assert.deepEqual(order.slice(0,3).map(c=>c.suggestion),['challenger',undefined,'ark']);
assert.deepEqual(order.slice(5).map(c=>c.suggestHour),[undefined,12,8,undefined]);
assert.deepEqual(M.bulk(order),['trusted']);
const partial=[stack('blue','pending'),stack('purple')];
M.orderHints(partial);
assert.ok(!partial[0].suggestion&&!partial[1].suggestHour);

const monthCase=()=>({...clone(trusted),label:M.specials.growth,hours:null,special:'growth',evidence:{...clone(trusted.evidence),mark:{band:'gold',p:{score:.94},specialScores:[{label:'monthly',score:.85},{label:'suite',score:.45}]}}});
const monthA=monthCase(),monthB=monthCase();
M.orderHints([monthA,trusted,{...trusted,hours:1}]);
assert.equal(M.confidence(monthA).level,'high');
M.orderHints([trusted,duplicate,monthB]);
assert.equal(M.confidence(monthB).level,'review');
const ambiguousMonth=monthCase();ambiguousMonth.evidence.mark.weakMonth=true;
M.orderHints([ambiguousMonth,trusted,duplicate]);
assert.equal(M.confidence(ambiguousMonth).level,'review');
assert.equal(M.confidence({...resource,issues:['低清持有量，请核对位数与单位']}).level,'review');

assert.equal(order[5].unknownBundle,true);
assert.equal(M.target(order[5]),null);
assert.throws(()=>M.selection([{...order[5],hours:24,selected:true}]));
