'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const route = require('./manual-generation-routing.cjs');
const job = '1b75cbad-42c6-40ea-a932-addc6e4ae99f';
const start = {action:'start', image:'photo', manual:true};
const poll = {action:'poll'};
const primary = 'cx/gpt-image-2.5', nano = 'flow/nano-banana-2', gpt2 = 'cx/gpt-image-2';
const location = 'https://anymodel.org/v1/images/generations/accepted';
function response(status, payload, headers={}) {
  return {status,payload,headers:new Headers(headers)};
}
function fixture(replies) {
  const states = new Map(), posts = [], gets = [], refunds = [];
  let time = Date.now();
  function call(id, input) {
    return route({
      store:{
        read:async()=>states.get(id),
        update:async(key, change)=>{
          const next = change(states.get(key));
          if(next) states.set(key,next);
          return states.get(key);
        }
      },
      readParent:async key=>states.get(key),
      provider:async(url, options)=>{
        if(options?.method==='POST') posts.push(JSON.parse(options.body));
        else gets.push(url);
        assert.ok(replies.length,'unexpected provider request');
        return replies.shift();
      },
      now:()=>time, reserve:async()=>id, release:async token=>refunds.push(token),
      saveImage:async p=>p?.art, loadImage:async art=>({art}), validImage:()=>true,
      references:async()=>['a','b','c'], prompt:'portrait',primaryModel:primary,
      primaryQuality:'high',primarySize:'1024x1536'
    })(id,input);
  }
  return {call, posts, gets, states, refunds, tick:seconds=>time+=seconds*1000};
}
const queued=()=>response(202,{status:'queued'},{location,'retry-after':'1'});
const transient=status=>response(status,{error:{code:'gateway_timeout'}},{'retry-after':'12'});
const failed=()=>response(503,{status:'failed',error:{code:'gateway_timeout'}});

test('two failed status reads respect Retry-After and return the original image with one POST',async()=>{
  const f=fixture([queued(),transient(503),transient(504),response(200,{art:'saved'})]);
  await f.call(job,start);
  f.tick(1);
  assert.equal((await f.call(job,poll)).status,'processing');
  f.tick(11);
  await f.call(job,poll);
  assert.equal(f.gets.length,1);
  f.tick(1);
  assert.equal((await f.call(job,poll)).status,'processing');
  f.tick(12);
  for(let i=0;i<2;i++) assert.equal((await f.call(job,poll)).art,'saved');
  assert.equal(f.posts.length,1);
  assert.deepEqual(f.gets,[location,location,location]);
  assert.deepEqual(f.refunds,[]);
});

test('three transient polls offer a manual retry; Nano Banana then GPT Image 2 use the correct parameters',async()=>{
  const f=fixture([queued(),transient(503),transient(504),transient(503),failed(),response(200,{art:'saved'})]);
  await f.call(job,start);
  for(const seconds of [1,12]) {f.tick(seconds);await f.call(job,poll);}
  f.tick(12);
  const two=(await f.call(job,poll)).next;
  assert.equal(two.server,2);
  assert.equal(f.posts.length,1);
  assert.deepEqual(f.refunds,[job]);
  assert.deepEqual((await f.call(job,poll)).next,two);
  const three=(await f.call(two.id,{...start,parent:job})).next;
  assert.equal(three.server,3);
  assert.equal((await f.call(three.id,{...start,parent:two.id})).art,'saved');
  assert.deepEqual(f.posts.map(p=>p.model),[primary,nano,gpt2]);
  assert.deepEqual(f.posts.map(p=>p.quality),['high',undefined,'high']);
  assert.deepEqual(f.posts.map(p=>p.size),['1024x1536',undefined,'1024x1536']);
  for(const body of f.posts) assert.deepEqual(body.images,['photo','a','b','c']);
});

test('provider terminal state takes precedence; an old server-two retry still gets Nano Banana',async()=>{
  const f=fixture([queued(),failed(),failed(),response(200,{art:'saved'})]);
  await f.call(job,start);
  f.tick(1);
  const two=(await f.call(job,poll)).next;
  const three=(await f.call(two.id,{...start,parent:job})).next;
  delete f.states.get(two.id).primary.model;
  assert.equal((await f.call(three.id,{...start,parent:two.id})).art,'saved');
  assert.equal(f.posts.at(-1).model,nano);
});

test('a known job reaching its deadline offers a manual retry without creating one',async()=>{
  const f=fixture([queued()]);
  await f.call(job,start);
  f.tick(480);
  assert.equal((await f.call(job,poll)).next.server,2);
  assert.equal(f.posts.length,1);
});
