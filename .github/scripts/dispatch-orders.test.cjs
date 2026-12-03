'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {matches,pointId,readyAt,physicalItems}=require('./dispatch-orders.cjs');
const rule={weightGrams:150,assortments:[{maxUnits:2,products:['magnet']}],packaging:['ordinary']};
test('Только подтверждённая упаковка и вместимость',()=>{
 const row={pack:'ordinary',items:[{name:'Магнит акриловый (Premium)',qty:2,amount:119999},{name:'Электронная версия в HD-качестве',qty:1,amount:0}]};
 const items=physicalItems(row);
 assert.equal(items.length,1);assert.equal(items[0].unit*2-items[0].discount,119999);
 assert.ok(matches(row,items,rule));assert.ok(!matches({...row,pack:'gift'},items,rule));
 assert.ok(!matches(row,[{...items[0],qty:3}],rule));assert.ok(!matches(row,items,{...rule,weightGrams:null}));
 assert.ok(!matches(row,[],rule));
});
test('Точный ПВЗ и день сдачи по Москве через смену года',()=>{
 const id='019f46fa88c57301bc0086cb90388ac2';
 assert.equal(pointId('Москва · ПВЗ '+id),id);assert.equal(pointId('Москва'),undefined);
 assert.equal(readyAt(Date.parse('2026-12-31T23:00:00+03:00'),1,12),'2027-01-01T09:00:00.000Z');
});
test('Профиль мастерской: магниты с брелоками или одна футболка',()=>{
 const policy=require('./dispatch-policy.json'), row={pack:'ordinary'};
 const eligible=(...pairs)=>matches(row,pairs.map(([product,qty])=>({product,qty})),policy);
 assert.ok(eligible(['magnet',12],['keychain',8]));assert.ok(!eligible(['magnet',21]));
 assert.ok(eligible(['tshirt',1]));assert.ok(!eligible(['tshirt',2]));assert.ok(!eligible(['tshirt',1],['keychain',1]));
 assert.ok(!eligible(['frame',1]));assert.deepEqual([policy.lengthCm,policy.widthCm,policy.heightCm,policy.weightGrams,policy.days],[18,13,4,2000,1]);
});
