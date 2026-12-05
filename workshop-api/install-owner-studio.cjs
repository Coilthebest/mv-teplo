'use strict';
const fs = require('node:fs');

// The owner's existing Telegram office issues a short-lived, studio-only pass.
function ownerStudioAccess(input, env, now = Date.now()) {
  const crypto = require('node:crypto');
  const deny = () => { throw Object.assign(Error('Откройте студию из личного кабинета мастерской.'), {status:403, code:'studio_access'}); };
  if (!env.TELEGRAM_BOT_TOKEN) deny();
  const sign = message => crypto.createHmac('sha256', env.TELEGRAM_BOT_TOKEN).update(message).digest('base64url');
  function matches(value, expected) {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) &&
      crypto.timingSafeEqual(Buffer.from(value), Buffer.from(expected));
  }
  if (input?.action === 'access') {
    if (!matches(input.token, sign('teplo-feedback-admin-v2'))) deny();
    const expires = now + 12 * 60 * 60 * 1000;
    return {pass:expires + '.' + sign('teplo-nano-studio-v1:' + expires)};
  }
  const match = typeof input?.pass === 'string' && /^(\d{13})\.([\w-]{43})$/.exec(input.pass);
  if (!match || Number(match[1]) <= now || !matches(match[2], sign('teplo-nano-studio-v1:' + match[1]))) deny();
  return input.action === 'check' ? {ready:true, model:'flow/nano-banana-2'} : null;
}

function install(source) {
  if (source.includes('function ownerStudioAccess(')) return source;
  function replace(from, to) {
    if (source.split(from).length !== 2) throw Error('Unexpected generation source: '+from.slice(0,80));
    source = source.replace(from, () => to);
  }
  replace("if(route==='generation-route'){","if(route==='generation-route' || route==='owner-nano'){");
  replace("  if(!input || typeof input.job", `  const studio = event.queryStringParameters?.route === 'owner-nano';
  if (studio) {
    const access = ownerStudioAccess(input, env);
    if (access) return access;
    if (!['start','poll'].includes(input.action)) throw Object.assign(Error('Неизвестная операция.'), {status:400});
    input = {action:input.action, job:input.job, image:input.action === 'start' ? input.image : undefined, manual:true};
  }
  if(!input || typeof input.job`);
  replace(".update(ip).digest('hex');\n  let preparedPreview;", ".update(studio ? 'teplo-owner-studio' : ip).digest('hex');\n  let preparedPreview;");
  replace('store:cloudRouteStore(visitor,input.job,iam)', "store:cloudRouteStore(visitor,studio ? 'owner-nano:'+input.job : input.job,iam)");
  replace('reserve:data=>workshop.reserve(ip,env,iam,data.proof,data.packs)', "reserve:studio ? async()=>({kind:'owner-studio'}) : data=>workshop.reserve(ip,env,iam,data.proof,data.packs)");
  replace('release:reservation=>workshop.release(reservation,iam)', 'release:studio ? async()=>{} : reservation=>workshop.release(reservation,iam)');
  replace('primaryModel:ACTIVE_IMAGE_MODEL,', "primaryModel:studio ? 'flow/nano-banana-2' : ACTIVE_IMAGE_MODEL,");
  if(source.includes('manualServers:2')) {
    replace('readParent:id=>cloudRouteStore(visitor,id,iam).read(),','readParent:studio ? undefined : id=>cloudRouteStore(visitor,id,iam).read(),');
    replace('return request(input.job,{...input,manual:true});','return request(input.job,studio ? input : {...input,manual:true});');
  }
  return source.trimEnd() + '\n\n' + ownerStudioAccess.toString() + '\n';
}
module.exports = {install,ownerStudioAccess};
if (require.main === module) {
  const [input,output] = process.argv.slice(2);
  const updated = install(fs.readFileSync(input,'utf8').replace(/\r\n/g,'\n'));
  new (require('node:vm').Script)(updated);
  fs.writeFileSync(output,updated);
}
