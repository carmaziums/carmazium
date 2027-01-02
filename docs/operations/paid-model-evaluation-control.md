# Paid model evaluation control

Owner instruction for growth corrections: no additional expenditure.

A live MaziuM evaluation uses the existing API account and incurs charges. Obtain explicit owner authorisation before approving each evaluation. Keep the repository variable `MAZIUM_PAID_EVALUATION_APPROVED` set to `false` or absent between attempts. Never set it to `true`. The current workflow rejects that value, but older workflow revisions could still accept it.

## One approved main push

1. Leave approval disabled for the initial push. Verify the reviewed commit tree, the current main SHA and the Backend CI and Fly Deploy run. Inspect the classifier, build, PostgreSQL and runtime security results. Confirm that the failed approval step made no paid calls.
2. For an authorised retry, set `MAZIUM_PAID_EVALUATION_APPROVED` in GitHub Actions repository variables to `push:<sha>:<run_id>:<run_attempt>`. Use the full lowercase 40-character main commit SHA and the decimal Actions run ID and **next** attempt number. Confirm the source and run again immediately before rerunning only the failed jobs.
3. Remove the value or restore `false` once the guard has accepted the attempt. Revoke it on cancellation or failure too. The approval cannot authorise a different commit, run or retry. Do not repeat a started evaluation without a separate spending decision. This control scopes a workflow attempt and imposes no monetary cap.
4. Verify the evaluation summary and review the JSONL evidence. Inspect deployment and its health checks separately.

A same-repository PR uses its own `MAZIUM_APPROVED_EVALUATION_SHA` approval for the exact PR head. PR checks cannot deploy or replace the main push evaluation. Leave PR approval unset when spending is limited to main releases. The guard runs before evaluation setup, Fly credentials and billable execution. Ordinary customer-facing AI use is unchanged.

A blocked required evaluation continues to block deployment. Unit tests, PostgreSQL authorization tests, runtime-security checks and all other release requirements remain intact. Exact reviewed non-AI changes can still follow the existing fingerprint-based evaluation relevance rules; unknown model-relevant changes are not exempted.

Reason: the initial growth-correction deployment unexpectedly started an unrelated paid model evaluation. That workflow was cancelled; previous usage/charge remains unconfirmed. Do not rerun it. See issue #1034 and the private operational evidence record.
