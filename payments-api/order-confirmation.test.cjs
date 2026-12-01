const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const script=fs.readFileSync(__dirname+'/order-confirmation.cjs','utf8');
const env={FEEDBACK_EMAIL_FROM:'store@example.test'},id='1234567890ab'+'c'.repeat(36);
let state=null,version=0,sendCount=0,failSend=false;
function response(status,data,etag) {return {ok:status<300,status,json:async()=>data,headers:{get:()=>etag}};}
const moduleStub={};
const mockFetch=async(url,options)=>{
 if(url.includes('postbox.cloud')) {
   const payload=JSON.parse(options.body); sendCount++;
   assert.deepEqual(payload.Destination.ToAddresses,['buyer@example.test']);
   const body=payload.Content.Simple.Body.Text.Data;
   assert.ok(body.includes('https://mv-teplo.ru/orders.html#1234567890AB'));
   assert.ok(!body.includes(id)); assert.ok(payload.Content.Simple.Subject.Data.includes('1234567890AB'));
   return response(failSend?503:200,{MessageId:'message-1'});
 }
 assert.ok(url.includes('storage.yandexcloud.net/mv-teplo-hd/'));
 if(options.method==='GET')return response(state?200:404,state,String(version));
 if(options.headers['If-None-Match']==='*'?state!==null:options.headers['If-Match']!==String(version))return response(412,{});
 state=JSON.parse(options.body);return response(200,{},String(++version));
};
vm.runInNewContext(script,{module:moduleStub,fetch:mockFetch,require,AbortSignal});
const send=moduleStub.exports,order={test:false,confirmationEmail:true,recipient:{email:'buyer@example.test'}};
(async()=>{
 await send(id,{...order,test:true},env,'token');await send(id,{...order,confirmationEmail:undefined},env,'token');assert.equal(sendCount,0);
 await Promise.allSettled([send(id,order,env,'token'),send(id,order,env,'token')]);assert.equal(sendCount,1);assert.equal(state.messageId,'message-1');
 await send(id,order,env,'token');assert.equal(sendCount,1);
 state=null;failSend=true;await assert.rejects(send(id,order,env,'token'));assert.ok(!state.messageId);
 failSend=false;state.leaseUntil=0;await send(id,order,env,'token');assert.equal(state.messageId,'message-1');
 console.log('PASS order email: recipient, tracking number/link, test and legacy orders, concurrent callbacks, repeat callback, service retry.');
})().catch(e=>{console.error(e);process.exitCode=1;});
