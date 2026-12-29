ALTER TABLE admin_sessions ADD COLUMN account_hash VARCHAR(64) {accountForeign}REFERENCES account_sessions(hash) ON DELETE CASCADE;
