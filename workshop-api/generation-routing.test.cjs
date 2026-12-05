'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const route=require('./generation-routing.cjs');
const job='1b75cbad-42c6-40ea-a932-addc6e4ae99f';
const source='test-photo', start={action:'start',image:source}, poll={action:'poll'}, backup={action:'fallback',image:source};
const primaryUrl='https://anymodel.org/v1/tasks/first?version=1',reserveUrl='https://anymodel.org/v1/tasks/second';
const resp=(status,payload={},headers={})=>({status,payload,headers:new Headers(headers)});
function fixture(provider){
  let state=null,clock=1_800_000_000_000,credits=0;const discarded=[];
  const deps={store:{read:async()=>structuredClone(state),update:async(id,fn)=>{
    const updated=fn(structuredClone(state));if(updated)state=updated;return structuredClone(state);
  }}, provider, reserve:async()=>{credits++;return {key:'qa',nonce:'one'};},release:async()=>{credits=0;},
  validImage:()=>true,saveImage:async p=>p?.art,loadImage:async art=>({art}),discardImage:async a=>discarded.push(a),
  primaryModel:'gpt-image-2',primaryQuality:'high',primarySize:'1024x1536',prompt:'original prompt',
  references:async()=>['ref1','ref2','ref3'],now:()=>clock};
  return {call:input=>route(deps)(job,input),tick:s=>clock+=s*1000,credits:()=>credits,discarded};
}
test('Location, HTTP-date Retry-After, queued and in_progress on 200, reload and first result',async()=>{
  let checks=0,creates=0;
  const f=fixture(async(url,options)=>{
    if(options?.method==='POST'){creates++;return resp(202,{id:'different-id'},{Location:primaryUrl,'Retry-After':new Date(1_800_000_020_000).toUTCString()});}
    assert.equal(url,primaryUrl);checks++;
    return checks===3?resp(200,{art:'main'}):resp(200,{status:checks===1?'queued':'in_progress'},{'Retry-After':'19'});
  });
  assert.equal((await f.call(poll)).needsStart,true);
  assert.equal((await f.call(start)).retryAfter,20);
  await f.call(start);f.tick(19);await f.call(poll);assert.equal(checks,0);
  f.tick(1);await f.call(poll);f.tick(19);await f.call(poll);f.tick(19);
  assert.equal((await f.call(poll)).art,'main');
  assert.equal((await f.call(start)).art,'main');assert.equal(creates,1);assert.equal(f.credits(),1);
});
test('slow queue starts one backup after a minute without polling the primary early',async()=>{
  const posts=[];let primaryChecks=0;
  const f=fixture(async(url,options)=>{
    if(options?.method==='POST'){
      const body=JSON.parse(options.body);posts.push(body.model);
      return resp(202,{}, {Location:posts.length===1?primaryUrl:reserveUrl,'Retry-After':'5'});
    }
    if(url===primaryUrl){
      primaryChecks++;
      return resp(200,{status:'in_progress'},{'Retry-After':'180'});
    }
    return resp(200,{art:'fast-backup'});
  });
  await f.call(start);f.tick(5);
  assert.equal((await f.call(poll)).retryAfter,55);
  f.tick(54);assert.equal((await f.call(backup)).needsSource,undefined);
  assert.equal(posts.length,1);f.tick(1);
  assert.equal((await f.call(poll)).needsSource,true);
  await Promise.all([f.call(backup),f.call(backup)]);
  f.tick(5);assert.equal((await f.call(poll)).art,'fast-backup');
  assert.equal(primaryChecks,1);assert.deepEqual(posts,['gpt-image-2','cx/gpt-image-2']);
  assert.equal(f.credits(),1);
});
test('503 and 504 trigger one backup, identical inputs and GPT quality settings; winner survives simultaneous checks',async()=>{
  const calls=[];let checks=0;
  const f=fixture(async(url,options)=>{
    if(options?.method==='POST'){
      const body=JSON.parse(options.body);calls.push(body);
      return resp(202,{},{Location:body.model==='gpt-image-2'?primaryUrl:reserveUrl,'Retry-After':'5'});
    }
    if(url===primaryUrl && ++checks<=4) return resp(checks%2?503:504,{},{'Retry-After':'9'});
    if(url===primaryUrl)await new Promise(r=>setTimeout(r,12));
    return resp(200,{art:url===primaryUrl?'main':'backup'});
  });
  await f.call(start);f.tick(5);
  for(let i=0;i<3;i++){await f.call(poll);f.tick(9);}
  assert.ok((await f.call(poll)).needsSource);
  await assert.rejects(f.call({...backup,image:'different'}),/Фотография/);
  await Promise.all([f.call(backup),f.call(backup),f.call(poll)]);
  assert.deepEqual(calls.map(c=>c.model),['gpt-image-2','cx/gpt-image-2']);
  assert.deepEqual(calls[0].images,[source,'ref1','ref2','ref3']);assert.deepEqual(calls[0].images,calls[1].images);
  assert.equal(calls[1].prompt,calls[0].prompt);assert.equal(calls[1].quality,calls[0].quality);assert.equal(calls[1].size,calls[0].size);
  f.tick(10);const result=await f.call(poll);assert.equal(result.art,'backup');
  assert.equal((await f.call(backup)).art,'backup');assert.equal(f.credits(),1);
});
for (const winner of ['main','backup']) {
  test('returns '+winner+' while the other HTTP response is still pending', {timeout:2000}, async () => {
    let checks=0;
    const slow=Promise.withResolvers();
    let slowSignal;
    const f=fixture(async (url,options,signal)=>{
      if(options?.method==='POST') {
        const primary=JSON.parse(options.body).model==='gpt-image-2';
        return resp(202,{},{Location:primary?primaryUrl:reserveUrl,'Retry-After':'1'});
      }
      if(url===primaryUrl && ++checks<=4) return resp(503,{},{'Retry-After':'1'});
      const name=url===primaryUrl?'main':'backup';
      if(name!==winner) { slowSignal=signal; await slow.promise; }
      return resp(200,{art:name});
    });
    try {
      await f.call(start);
      for(let i=0;i<3;i++){f.tick(1);await f.call(poll);}
      f.tick(1);await f.call(backup);f.tick(1);
      assert.equal((await f.call(poll)).art,winner);
      assert.equal(slowSignal.aborted,true);
    } finally { slow.resolve(); }
    assert.equal((await f.call(poll)).art,winner);
    assert.equal(f.credits(),1);
  });
}
test('never POST a second backup after an ambiguous reply; primary can still complete',async()=>{
  let backupPosts=0,polls=0;
  const f=fixture(async(url,options)=>{
    if(options?.method==='POST'){
      if(JSON.parse(options.body).model!=='gpt-image-2'){backupPosts++;throw Error('response lost');}
      return resp(202,{id:'old-style'},{'retry-after':'3'});
    }
    assert.equal(url,'https://anymodel.org/v1/images/generations/old-style');
    return ++polls<5?resp(503,{}, {'retry-after':'3'}):resp(200,{art:'main'});
  });
  await f.call(start);for(let i=0;i<3;i++){f.tick(3);await f.call(poll);}
  f.tick(3);await f.call(backup);await f.call(backup);f.tick(3);
  assert.equal((await f.call(poll)).art,'main');assert.equal(backupPosts,1);
});
test('forbid forwarding credentials to a foreign Location',async()=>{
  const urls=[];const f=fixture(async(url)=>{urls.push(url);return resp(202,{},{Location:'https://example.org/v1/job'});});
  await f.call(start);f.tick(16);assert.ok((await f.call(poll)).needsSource);
  assert.deepEqual(urls,['https://anymodel.org/v1/images/generations']);
});
