# Paid model evaluation control

Owner instruction for growth corrections: no additional expenditure.

The backend release workflow may require live model evaluation when model-relevant source changes. That evaluation uses the existing API account and is billable. The first step now fails closed unless the repository variable `MAZIUM_PAID_EVALUATION_APPROVED` is exactly `true`. Missing, empty or false values prohibit paid calls. The guard runs before dependencies, compilation, Fly credentials or the evaluation runner are used.

Do not enable this variable without explicit owner spending authorisation. An approved evaluation window must end by removing the variable or returning it to false. This is an approval flag, not a spending cap. It controls this workflow's evaluation runner; ordinary customer-facing AI use is unchanged.

A blocked required evaluation continues to block deployment. Unit tests, PostgreSQL authorization tests, runtime-security checks and all other release requirements remain intact. Exact reviewed non-AI changes can still follow the existing fingerprint-based evaluation relevance rules; unknown model-relevant changes are not exempted.

Reason: the initial growth-correction deployment unexpectedly started an unrelated paid model evaluation. That workflow was cancelled; previous usage/charge remains unconfirmed. Do not rerun it. See issue #1034 and the private operational evidence record.
