// Design-only metadata check. Not authentication, a runtime gate or permission to dispatch.
const assert = require('node:assert/strict');
const origin = 'http://127.0.0.1:54321';
const db = 'postgresql://127.0.0.1:5432/carmazium_trade_native_normal_app_qa_synthetic';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function checkBinding(plan) {
  assert.match(plan.candidate, /^[0-9a-f]{40}$/);
  assert.equal(plan.appOrigin, origin);
  assert.equal(plan.hostOrigin, origin);
  assert.equal(plan.tokenIssuer, origin + '/auth/v1');
  assert.equal(plan.marketplaceDbTarget, db);
  assert.equal(plan.authDbPort, 54322);
  assert.equal(plan.backendPort, 3110);
  assert.equal(plan.syntheticOnly, true);
  assert.equal(plan.productionSecretsPresent, false);
  assert.equal(plan.paymentEnabled, false);
  assert.equal(plan.publicIngress, false);
  assert.equal(plan.identities.length, 3);
  const kinds = new Set(), ids = new Set(), emails = new Set();
  for (const row of plan.identities) {
    assert.ok(['CUSTOMER','PROVIDER','STAFF'].includes(row.kind));
    assert.match(row.email, /^qa-[a-z0-9-]+@example\.invalid$/);
    assert.match(row.issuerId, uuid);
    assert.equal(row.issuerId, row.databaseId);
    assert.equal(row.email, row.databaseEmail);
    assert.equal(row.kind, row.projectedKind);
    assert.ok(!kinds.has(row.kind) && !ids.has(row.issuerId) && !emails.has(row.email));
    kinds.add(row.kind); ids.add(row.issuerId); emails.add(row.email);
  }
  return Object.freeze({metadataConsistent:true, authVerified:false, dispatchAuthorized:false});
}
module.exports = { checkBinding };
