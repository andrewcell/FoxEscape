ALTER TABLE account_sessions ADD COLUMN sid VARCHAR(64) {foreign}REFERENCES sessions(sid) ON DELETE CASCADE;
