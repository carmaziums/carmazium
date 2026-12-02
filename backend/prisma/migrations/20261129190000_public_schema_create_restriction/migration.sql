-- The runtime/migration roles retain schema creation. Customer API roles
-- require USAGE and object-specific grants, never schema CREATE privileges.
GRANT USAGE, CREATE ON SCHEMA public TO service_role;
REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated;
