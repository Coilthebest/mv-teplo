'use strict';
const fs = require('node:fs');
const path = require('node:path');
function install(source, mail) {
  function replaceOnce(before, after) {
    if (source.split(before).length !== 2) throw Error('Unexpected payments.js source near ' + before.slice(0,70));
    source = source.replace(before, () => after);
  }
  replaceOnce("    await write(id,'items',order);", "    if (!test) order.confirmationEmail = true;\n    await write(id,'items',order);");
  const notify = "      try {\n        await require('./telegram').notifyPaid(id,order,env,storageToken);\n      } catch (error) {\n        console.warn('Paid order Telegram delivery needs retry', { order: id.slice(0, 12), code: error.code || 'delivery_failed' });\n        if (webhook) throw error;\n      }";
  const send = [
    "      const notices = await Promise.allSettled([",
    "        require('./telegram').notifyPaid(id,order,env,storageToken),",
    "        sendOrderConfirmation(id,order,env,storageToken)",
    "      ]);",
    "      const failed = notices.flatMap((notice,i) => notice.status === 'rejected' ? [i === 0 ? 'telegram' : 'order_email'] : []);",
    "      if (failed.length) {",
    "        console.warn('Paid order notification needs retry', {order:id.slice(0,12), channels:failed});",
    "        if (webhook) throw Error('order_notification_retry');",
    "      }"
  ].join('\n');
  replaceOnce(notify, send);
  const start = mail.indexOf('async function sendOrderConfirmation('), end = mail.indexOf('\nmodule.exports = sendOrderConfirmation;');
  if (start < 0 || end < start) throw Error('Unexpected order confirmation module');
  return source.trimEnd() + '\n\n' + mail.slice(start,end).trimEnd() + '\n';
}
module.exports = install;
if (require.main === module) {
  const target = process.argv[2];
  const source = install(fs.readFileSync(target,'utf8').replace(/\r\n/g,'\n'), fs.readFileSync(path.join(__dirname,'order-confirmation.cjs'),'utf8').replace(/\r\n/g,'\n'));
  new (require('node:vm').Script)(source);
  fs.writeFileSync(target, source);
}
