-- The inline CHECK in 202610120001_free_hosting.sql is named by PostgreSQL.
ALTER TABLE share_links DROP CONSTRAINT IF EXISTS share_links_target_type_check;
ALTER TABLE share_links ADD CONSTRAINT share_links_target_type_check
  CHECK(target_type IN ('board','post','section','submission','group'));
