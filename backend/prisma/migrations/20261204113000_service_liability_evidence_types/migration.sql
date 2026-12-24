-- Permit the Public Liability documents required by the existing checklist.
-- Preserve every legacy evidence type and all evidence/approval/history rows.
ALTER TABLE public.service_case_entries
    DROP CONSTRAINT IF EXISTS service_case_entries_evidence_type_check,
    ADD CONSTRAINT service_case_entries_evidence_type_check CHECK (
        "evidenceType" IS NULL OR "evidenceType" IN (
            'BUSINESS_IDENTITY',
            'DELIVERY_BUSINESS_INSURANCE',
            'DELIVERY_PUBLIC_LIABILITY',
            'DELIVERY_GOODS_IN_TRANSIT',
            'INSPECTION_BUSINESS_INSURANCE',
            'INSPECTION_PUBLIC_LIABILITY',
            'INSPECTION_QUALIFICATION',
            'FINANCE_REGULATORY_AUTHORITY',
            'WARRANTY_REGULATORY_AUTHORITY',
            'WARRANTY_PRODUCT_AUTHORITY'
        )
    ) NOT VALID;
-- statement-break
ALTER TABLE public.service_case_entries
    VALIDATE CONSTRAINT service_case_entries_evidence_type_check;
