import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifySubmission } from './verify-google-play-submission.mjs';
function fixture() {
  const bytes = Buffer.from('synthetic reviewed bundle'), sourceSha = 'a'.repeat(40);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return { bytes, expected: { sourceSha, sha256, runId: '123', versionCode: '141' },
    run: { id: 123, repository: { full_name: 'carmaziums/carmazium' },
      path: '.github/workflows/carmazium-android-play-candidate.yml', head_branch: 'main',
      event: 'workflow_dispatch', status: 'completed', conclusion: 'success', head_sha: sourceSha },
    evidence: { schemaVersion: 1, runId: '123', sourceSha, packageName: 'uk.carmazium.app',
      versionName: '1.0.2', versionCode: 141, file: 'CarMazium-Google-Play-REVIEW-ONLY.aab',
      distribution: 'INTERNAL_REVIEW_ONLY', sha256, size: bytes.length,
      installationApkEvidence: { source_sha: sourceSha, package_name: 'uk.carmazium.app',
        version_code: '141', version_name: '1.0.2',
        signing_certificate_sha256: 'ea9b8d6733ee68d6e36ce092e81c0e360330a56dde9ed0b4edb2c421c8600f24' } } };
}
test('accepts the exact reviewed successful main candidate', () => {
  const f = fixture(); assert.equal(verifySubmission(f).sha256, f.expected.sha256);
});
for (const [name, change] of [
  ['different bytes', f => { f.bytes = Buffer.from('tampered bundle'); }],
  ['different expected hash', f => { f.expected.sha256 = '0'.repeat(64); }],
  ['different source', f => { f.run.head_sha = 'b'.repeat(40); }],
  ['different run', f => { f.evidence.runId = '456'; }],
  ['wrong package', f => { f.evidence.packageName = 'uk.carmazium.qa'; }],
  ['wrong version', f => { f.evidence.versionCode = 140; }],
  ['failed candidate', f => { f.run.conclusion = 'failure'; }],
  ['wrong workflow', f => { f.run.path = '.github/workflows/carmazium-android-release-candidate.yml'; }],
  ['fork repository', f => { f.run.repository.full_name = 'other/carmazium'; }],
  ['branch candidate', f => { f.run.head_branch = 'unreviewed'; }],
  ['pull request event', f => { f.run.event = 'pull_request'; }],
  ['wrong signer evidence', f => { f.evidence.installationApkEvidence.signing_certificate_sha256 = '0'.repeat(64); }],
  ['invalid input', f => { f.expected.runId = '../123'; }],
]) test('rejects ' + name, () => { const f = fixture(); change(f); assert.throws(() => verifySubmission(f)); });
