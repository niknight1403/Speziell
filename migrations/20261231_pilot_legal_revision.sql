-- Existing manual attestations are not assumed to cover new public notice versions.
-- Preserve prior evidence and candidate/inquiry history; require renewed verification.
ALTER TABLE speziell_pilot ADD COLUMN legal_notice_revision text
  CHECK (legal_notice_revision IS NULL OR legal_notice_revision ~ '^[0-9a-f]{64}$');
