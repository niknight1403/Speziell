-- I03: bounded, same-machine, review-only service preparations. No remote execution.
ALTER TABLE control_work_items DROP CONSTRAINT control_work_items_result_kind_check;
ALTER TABLE control_work_items ADD CONSTRAINT control_work_items_result_kind_check CHECK(result_kind IN ('local_template','local_checklist','local_service_draft'));
ALTER TABLE control_work_items ADD CONSTRAINT control_work_service_no_source CHECK(result_kind IS DISTINCT FROM 'local_service_draft' OR source_id IS NULL);
CREATE TABLE control_service_runs (
 work_id uuid NOT NULL, owner_user_id uuid NOT NULL, work_revision int NOT NULL CHECK(work_revision BETWEEN 1 AND 49),
 outcome text NOT NULL CHECK(outcome IN ('draft_received','refused')),
 reason text CHECK(reason IN ('LOCAL_APPROVAL_REQUIRED','UNSUPPORTED_ENDPOINT','NOT_CONFIGURED','INVALID_CONTRACT','RESPONSE_LIMIT','TIMEOUT','UNAVAILABLE','PRIVATE_RESPONSE')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(work_id,work_revision), FOREIGN KEY(work_id,owner_user_id) REFERENCES control_work_items(id,owner_user_id) ON DELETE CASCADE,
 CHECK((outcome='refused')=(reason IS NOT NULL))
);
CREATE INDEX control_service_runs_owner ON control_service_runs(owner_user_id,work_id,work_revision DESC);
