import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function verifySubmission({ run, evidence, bytes, expected }) {
  assert.match(expected.sourceSha, /^[a-f0-9]{40}$/);
  assert.match(expected.sha256, /^[a-f0-9]{64}$/);
  assert.match(expected.runId, /^[1-9]\d*$/);
  assert.match(expected.versionCode, /^[1-9]\d*$/);
  assert.equal(run.id.toString(), expected.runId);
  assert.equal(run.repository.full_name, 'carmaziums/carmazium');
  assert.equal(run.path, '.github/workflows/carmazium-android-play-candidate.yml');
  assert.equal(run.head_branch, 'main');
  assert.equal(run.event, 'workflow_dispatch');
  assert.equal(run.status, 'completed');
  assert.equal(run.conclusion, 'success');
  assert.equal(run.head_sha, expected.sourceSha);
  assert.equal(evidence.schemaVersion, 1);
  assert.equal(evidence.runId, expected.runId);
  assert.equal(evidence.sourceSha, expected.sourceSha);
  assert.equal(evidence.packageName, 'uk.carmazium.app');
  assert.equal(evidence.versionName, '1.0.2');
  assert.equal(evidence.versionCode, Number(expected.versionCode));
  assert.equal(evidence.file, 'CarMazium-Google-Play-REVIEW-ONLY.aab');
  assert.equal(evidence.distribution, 'INTERNAL_REVIEW_ONLY');
  assert.equal(evidence.sha256, expected.sha256);
  assert.equal(evidence.size, bytes.length);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.sha256);
  const apk = evidence.installationApkEvidence;
  assert.equal(apk.source_sha, expected.sourceSha);
  assert.equal(apk.package_name, evidence.packageName);
  assert.equal(apk.version_code, expected.versionCode);
  assert.equal(apk.version_name, evidence.versionName);
  assert.equal(apk.signing_certificate_sha256, 'ea9b8d6733ee68d6e36ce092e81c0e360330a56dde9ed0b4edb2c421c8600f24');
  return { packageName: evidence.packageName, versionCode: evidence.versionCode, sha256: expected.sha256, sourceSha: expected.sourceSha };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dir = process.argv[2];
  const result = verifySubmission({
    run: JSON.parse(readFileSync(resolve(dir, 'candidate-run.json'), 'utf8')),
    evidence: JSON.parse(readFileSync(resolve(dir, 'play-release-evidence.json'), 'utf8')),
    bytes: readFileSync(resolve(dir, 'CarMazium-Google-Play-REVIEW-ONLY.aab')),
    expected: { sourceSha: process.env.REVIEW_SOURCE_SHA, sha256: process.env.REVIEW_AAB_SHA256,
      runId: process.env.CANDIDATE_RUN_ID, versionCode: process.env.REVIEW_VERSION_CODE },
  });
  console.log(JSON.stringify({ verified: true, ...result }));
}
