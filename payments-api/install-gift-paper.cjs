'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Update the private function export alongside the public checkout.
const dir = process.argv[2];
if (!dir) throw Error('Pass a directory with the exported Teplo function');
const edits = {
  'payments.js': [
    ['return {enabled,promoCodes:true,printLayout:true', 'return {enabled,giftPapers:true,promoCodes:true,printLayout:true'],
    ['if (!Object.hasOwn(pricing.packaging,pack))', "if (typeof pack !== 'string' || !Object.hasOwn(pricing.packaging,pack))"],
  ],
  'telegram.js': [
    ["(order.pack==='gift' ? 'подарочная VIP' : 'обычная')", 'P.packagingLabel(order.pack)'],
  ],
};
const files = Object.entries(edits).map(([name,replacements]) => {
  const file = path.join(dir,name);
  let source = fs.readFileSync(file,'utf8');
  for (const [before,after] of replacements) {
    if (source.includes(after)) continue;
    if (source.split(before).length !== 2) throw Error('Unexpected function source in '+name);
    source = source.replace(before,after);
  }
  new (require('node:vm').Script)(source);
  return {file,source};
});
fs.copyFileSync(path.join(__dirname,'..','cart-pricing.js'),path.join(dir,'cart-pricing.js'));
for (const {file,source} of files) fs.writeFileSync(file,source);
