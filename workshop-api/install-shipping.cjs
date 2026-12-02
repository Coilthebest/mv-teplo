'use strict';
const fs=require('node:fs'), path=require('node:path');
function replace(source, old, updated) {
  if (source.split(old).length!==2) throw Error('Версия кода изменилась: '+old.slice(0,55));
  return source.replace(old,()=>updated);
}
function service(source) {
  if (source.includes("require('./yandex-shipping.cjs')")) return source;
  source=replace(source,"const stages =", "const shipping = require('./yandex-shipping.cjs');\nconst stages =");
  source=replace(source,"const [order,progress,handover]","const [order,progress,handover,carrier]");
  source=replace(source,"['items','progress','handover']","['items','progress','handover','shipping']");
  source=replace(source,"return {order,method,handover,number:","return {order,method,handover,shipping:carrier,number:");
  source=replace(source,"method:r.method,test:r.order.test};","method:r.method,test:r.order.test,carrier:r.shipping?.status};");
  source=replace(source,"function manage(body,env)", "function manage(body,env,iam)");
  source=replace(source,"  if(body.action==='list')", "  if(body.action==='shipping-origin') return shipping.origin(env);\n  if(body.action==='list')");
  source=replace(source,"notified:Boolean(notice?.messageId),method:", "shippingEnabled:Boolean(env.YANDEX_DELIVERY_TOKEN),shipment:r.shipping?{requestId:r.shipping.requestId,pending:Boolean(r.shipping.pending),notified:Boolean(r.shipping.notified),status:r.shipping.status}:null,\n        notified:Boolean(notice?.messageId),method:");
  source=replace(source,"['update','handover','receipt-status']", "['update','handover','receipt-status','shipping-quote','shipping-book','shipping-label','shipping-status','shipping-notified']");
  source=replace(source,"return {rows:rows.sort","return {shippingEnabled:Boolean(env.YANDEX_DELIVERY_TOKEN),rows:rows.sort");
  source=replace(source,"  if(body.action!=='update')return handover", "  if(body.action.startsWith('shipping-')) return shipping.handle({body,env,r,productName:require('./cart-pricing').productName,\n    change:fn=>mutate('test-order-'+body.id+'-shipping',iam,fn)});\n  if(body.action!=='update')return handover");
  return source;
}
function entry(source) {
  if (source.includes('workshop.manage(data,process.env,context?.token?.access_token)')) return source;
  return replace(source,'workshop.manage(data,process.env)','workshop.manage(data,process.env,context?.token?.access_token)');
}
module.exports={service,entry};
if(require.main===module) {
  const dir=process.argv[2], vm=require('node:vm');
  const output=['workshop.cjs','index.js'].map((file,i)=>{
    const dest=path.join(dir,file), code=[service,entry][i](fs.readFileSync(dest,'utf8'));
    new vm.Script(code); return {dest,code};
  });
  fs.copyFileSync(path.join(__dirname,'yandex-shipping.cjs'),path.join(dir,'yandex-shipping.cjs'));
  for(const {dest,code} of output) fs.writeFileSync(dest,code);
}
