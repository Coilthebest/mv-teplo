'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createHmac} = require('node:crypto');
const {ownerStudioAccess} = require('./install-owner-studio.cjs');
const now = 1800000000000;
const env = {TELEGRAM_BOT_TOKEN:'test-only'};
const owner = createHmac('sha256',env.TELEGRAM_BOT_TOKEN).update('teplo-feedback-admin-v2').digest('base64url');

test('only the workshop owner can issue a studio pass, and the pass cannot issue another', () => {
  const {pass} = ownerStudioAccess({action:'access',token:owner},env,now);
  assert.throws(()=>ownerStudioAccess({action:'access',token:pass},env,now),{status:403});
  for (const action of ['check','start','poll']) {
    assert.throws(()=>ownerStudioAccess({action,pass:owner},env,now),{status:403});
    assert.throws(()=>ownerStudioAccess({action,pass},env,now+12*3600*1000),{status:403});
    assert.throws(()=>ownerStudioAccess({action,pass:pass.replace(/^\d/,'3')},env,now),{status:403});
  }
  assert.equal(ownerStudioAccess({action:'check',pass},env,now).model,'flow/nano-banana-2');
  assert.equal(ownerStudioAccess({action:'start',pass},env,now),null);
});
