-- Preserve every historical message. Assign exact existing order including timestamp ties.
ALTER TABLE inquiry_messages ADD COLUMN message_seq bigint;
CREATE SEQUENCE inquiry_messages_seq AS bigint OWNED BY inquiry_messages.message_seq;
WITH ordered AS (SELECT id,row_number() OVER (ORDER BY created_at,id) AS seq FROM inquiry_messages)
UPDATE inquiry_messages m SET message_seq=ordered.seq FROM ordered WHERE m.id=ordered.id;
SELECT setval('inquiry_messages_seq',COALESCE(max(message_seq),1),count(*)>0) FROM inquiry_messages;
ALTER TABLE inquiry_messages ALTER COLUMN message_seq SET DEFAULT nextval('inquiry_messages_seq'),
 ALTER COLUMN message_seq SET NOT NULL;
CREATE UNIQUE INDEX inquiry_messages_seq_unique ON inquiry_messages(message_seq);
CREATE UNIQUE INDEX inquiry_messages_thread_seq_idx ON inquiry_messages(inquiry_id,specialist_id,message_seq);
CREATE TABLE inquiry_message_read_markers (
 inquiry_id uuid NOT NULL,specialist_id uuid NOT NULL,
 reader_role text NOT NULL CHECK(reader_role IN ('CUSTOMER','SPECIALIST')),
 last_read_seq bigint NOT NULL,updated_at timestamptz NOT NULL DEFAULT NOW(),
 PRIMARY KEY(inquiry_id,specialist_id,reader_role),
 FOREIGN KEY(inquiry_id,specialist_id) REFERENCES inquiry_matches(inquiry_id,specialist_id) ON DELETE CASCADE,
 FOREIGN KEY(inquiry_id,specialist_id,last_read_seq) REFERENCES inquiry_messages(inquiry_id,specialist_id,message_seq) ON DELETE CASCADE
);
