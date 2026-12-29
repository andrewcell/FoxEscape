CREATE TABLE sync_objects (object_key VARCHAR(64) PRIMARY KEY, bytes INTEGER NOT NULL, location VARCHAR(64) NOT NULL);
ALTER TABLE sync_records ADD COLUMN object_key VARCHAR(64);
CREATE INDEX sync_records_object ON sync_records(object_key);
ALTER TABLE sync_batches ADD COLUMN object_key VARCHAR(64);
CREATE INDEX sync_batches_object ON sync_batches(object_key);
