'use strict';
const fs=require('node:fs');
const path=require('node:path');
function cloudRouteStore(visitor,id,iam) {
  if(!iam)throw Error('missing storage identity');
  const key=require('node:crypto').createHash('sha256').update('teplo-image-v2:'+id).digest('hex');
  const url='https://storage.yandexcloud.net/mv-teplo-hd/generation-route-'+key+'.json';
  const auth={Authorization:'Bearer '+iam};
  async function get(){
    const r=await fetch(url,{headers:auth,redirect:'error',signal:AbortSignal.timeout(6000)});
    if(r.status===404){await r.body?.cancel();return {data:null,etag:null};}
    if(!r.ok||!r.headers.get('etag'))throw Error('generation storage read failed');
    const data=await r.json();
    if(data.owner!==visitor)throw Object.assign(Error('Откройте иллюстрацию с того же подключения.'),{status:403,code:'visitor_changed'});
    return {data,etag:r.headers.get('etag')};
  }
  return {read:async()=> (await get()).data,update:async(_id,change)=>{
    for(let i=0;i<8;i++){
      const {data,etag}=await get();const next=change(data);
      if(!next)return data;
      const saved=await fetch(url,{method:'PUT',redirect:'error',headers:{...auth,'Content-Type':'application/json',
        ...(etag?{'If-Match':etag}:{'If-None-Match':'*'})},body:JSON.stringify({...next,owner:visitor}),signal:AbortSignal.timeout(6000)});
      await saved.body?.cancel();
      if(saved.ok)return next;
      if(![409,412].includes(saved.status))throw Error('generation storage write failed');
    }
    throw Error('generation storage busy');
  }};
}
async function handleGenerationRoute(event,context,workshop) {
  const env=process.env, iam=context?.token?.access_token, ip=event.requestContext?.identity?.sourceIp;
  if(!ip || !env.ANYMODEL_API_KEY || !iam)throw Error('generation configuration');
  if((event.body||'').length>MAX_BODY*(event.isBase64Encoded?1.34:1))throw Object.assign(Error('Фото слишком большое.'),{status:413});
  let input;
  try {input=JSON.parse(Buffer.from(event.body||'',event.isBase64Encoded?'base64':'utf8').toString());}
  catch {throw Object.assign(Error('Некорректный запрос.'),{status:400});}
  if(!input || typeof input.job!=='string' || !['poll','start','fallback'].includes(input.action))
    throw Object.assign(Error('Некорректный запрос.'),{status:400});
  const visitor=require('node:crypto').createHmac('sha256',env.ANYMODEL_API_KEY).update(ip).digest('hex');
  let preparedPreview;
  const request = routedGeneration({
    store:cloudRouteStore(visitor,input.job,iam),
    reserve:data=>workshop.reserve(ip,env,iam,data.proof,data.packs),
    release:reservation=>workshop.release(reservation,iam),
    references:getReferences, validImage, prompt:site.generationPrompt,
    primaryModel:env.ANYMODEL_IMAGE_MODEL||'gpt-image-2',
    primarySize:env.ANYMODEL_IMAGE_SIZE||'1024x1536',primaryQuality:env.ANYMODEL_IMAGE_QUALITY||'high',
    provider:async(url,options={},stop)=>{
      const timeout=AbortSignal.timeout(45000);
      const signal=stop?AbortSignal.any([stop,timeout]):timeout;
      const r=await fetch(url,{...options,redirect:'error',headers:{Authorization:'Bearer '+env.ANYMODEL_API_KEY,'Content-Type':'application/json'},signal});
      const payload=await readBounded(r,r.ok?32*1024*1024:32768).catch(()=>null);
      return {status:r.status,headers:r.headers,payload};
    },
    saveImage:async payload=>{
      const result=await imageResult(payload,visitor,env.ANYMODEL_API_KEY);
      if(result) preparedPreview=result;
      return result?.sealedArtwork?.objectId;
    },
    discardImage:async objectId=>{await fs.unlink(mount+'/'+objectId+'.png').catch(()=>{});},
    loadImage:async objectId=>{
      if(preparedPreview?.sealedArtwork.objectId===objectId) return preparedPreview;
      const png=await fs.readFile(mount+'/'+objectId+'.png');
      return {image:'data:image/png;base64,'+encodeBytes(await previewPng(png)),sealedArtwork:{version:2,objectId,previewMark:true}};
    }
  });
  return request(input.job,input);
}
function install(source){
  if (/manualServers:[23]\b/.test(source)) {
    const start=source.indexOf('function routedGeneration(');
    const end=source.indexOf('\nfunction cloudRouteStore(',start);
    if(start<0 || end<0) throw Error('Manual generation router not found');
    const result = source.slice(0,start)+require('./manual-generation-routing.cjs').toString()+'\n'+source.slice(end);
    return result.replace('manualServers:3','manualServers:2')
      .replace('return request(input.job,input);', result.includes("const studio = event.queryStringParameters?.route === 'owner-nano';")
        ? 'return request(input.job,studio ? input : {...input,manual:true});'
        : 'return request(input.job,{...input,manual:true});')
      .replace('readParent:id=>cloudRouteStore(visitor,id,iam).read(),',result.includes("const studio = event.queryStringParameters?.route === 'owner-nano';")
        ? 'readParent:studio ? undefined : id=>cloudRouteStore(visitor,id,iam).read(),'
        : 'readParent:id=>cloudRouteStore(visitor,id,iam).read(),');
  }
  const route=require('./generation-routing.cjs');
  function replace(a,b){if(source.split(a).length!==2)throw Error('Unexpected function source: '+a.slice(0,70));source=source.replace(a,()=>b);}
  replace('    async fetch(request, env = {}) {','    generationPrompt:stylePrompt,\n    async fetch(request, env = {}) {');
  replace('test: localTest });','test: localTest, routingVersion:2, firstReady:true, backupAfterSeconds:60 });');
  replace("  const workshop=require('./workshop.cjs');",`  const workshop=require('./workshop.cjs');
  if(route==='generation-route'){
    if(method!=='POST')return reply(405,'{}');
    try {const result=await handleGenerationRoute(event,context,workshop);return reply(result.status==='processing'?202:200,JSON.stringify(result));}
    catch(e){const status=e.status||503;return reply(status,JSON.stringify({error:{code:e.code||'generation_route',message:e.status?e.message:'Связь прервалась. Проверьте эту же иллюстрацию ещё раз.',retryable:status>=500}}));}
  }`);
  return source.trimEnd()+'\n\n'+[route,cloudRouteStore,handleGenerationRoute].map(f=>f.toString()).join('\n\n')+'\n';
}
module.exports=install;
if(require.main===module){
  const [input,output]=process.argv.slice(2);
  const result=install(fs.readFileSync(input,'utf8').replace(/\r\n/g,'\n'));
  new (require('node:vm').Script)(result);
  fs.writeFileSync(path.resolve(output),result);
}
