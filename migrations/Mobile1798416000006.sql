ALTER TABLE codes ADD COLUMN client_id VARCHAR(16);
ALTER TABLE codes ADD COLUMN scope VARCHAR(255);
ALTER TABLE tokens ADD COLUMN client_id VARCHAR(16);
CREATE TABLE refresh_tokens (
    hash VARCHAR(64) PRIMARY KEY, sid VARCHAR(64) NOT NULL, client_id VARCHAR(16) NOT NULL,
    scope VARCHAR(255) NOT NULL, expires BIGINT NOT NULL,
    FOREIGN KEY (sid) REFERENCES sessions(sid) ON DELETE CASCADE
);
CREATE INDEX refresh_session ON refresh_tokens(sid);
