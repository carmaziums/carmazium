// Synthetic bcrypt 5.1.1 hashes generated before the bcrypt 6 upgrade.
// No real account credentials or database access are used.
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const fixtures = [
  ['CarMazium-compatibility-2026!', '$2b$05$Mqqpr7ulqlbOLovxuzLfauuiFYCgr8bRZisHGvYZhTJnodCxCjtOG'],
  ['CarMazium-£-🔒-compatibility', '$2b$05$uwgbVS2fPsVDxLwRCqn.J.BQZ.yuwLwQRzmkQF7VL3MtzEO0g/k36'],
];
(async () => {
  assert.match(process.versions.node, /^24\./);
  for (const [password, legacyHash] of fixtures) {
    assert.equal(await bcrypt.compare(password, legacyHash), true);
    assert.equal(await bcrypt.compare(password + 'wrong', legacyHash), false);
    assert.equal(await bcrypt.compare(password, await bcrypt.hash(password, 5)), true);
  }
  const {PrismaClient, Prisma} = require('@prisma/client');
  assert.equal(Prisma.prismaVersion.client, '6.19.3');
  const db = new PrismaClient();
  assert.equal(typeof db.termsAcceptance.findUnique, 'function');
  assert.equal(typeof db.listing.findMany, 'function');
  await db.$disconnect();
  console.log('PASS: Node 24, legacy bcrypt hashes, new hashes and generated Prisma 6 client');
})().catch(error => { console.error(error); process.exitCode = 1; });
