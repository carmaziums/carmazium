-- Additive candidate-search index; no data, grants, RLS or history changes.
-- Supports independent collection/destination postcode areas and vehicle membership.
-- Does not provide radius/region matching or store Google-derived coordinates.
CREATE INDEX "service_offering_revisions_coverage_gin_idx"
    ON "service_offering_revisions" USING GIN ("configuration" jsonb_path_ops);
