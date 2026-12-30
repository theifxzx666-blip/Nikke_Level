const assert = require('node:assert/strict');
const model = require('./ocr/model');
const item = {id:1,label:'芯尘盒',hours:1,value:'2',likely:true,issues:['核对'],raw:[]};
const batch = [item,{...item,id:2},{...item,id:3,hours:2,value:''},{...item,id:4,hours:4},{...item,id:5,hours:4,value:'3'}];
assert.deepEqual(model.bulk(batch,true),[1]);
assert.deepEqual(model.bulk([{...item,selected:true},...batch],true),[]);
assert.deepEqual(model.bulk([{...item,special:'pending'}],true),[]);
