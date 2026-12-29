CREATE TABLE sync_owners (
      owner {serial} PRIMARY KEY, uid VARCHAR(32) UNIQUE NOT NULL,
      kid VARCHAR(64) NOT NULL, modified BIGINT NOT NULL,
      FOREIGN KEY (uid) REFERENCES users(uid) ON DELETE CASCADE);
CREATE TABLE sync_grants (
      hash VARCHAR(64) PRIMARY KEY, secret VARCHAR(64) NOT NULL,
      token_hash VARCHAR(64) NOT NULL, expires BIGINT NOT NULL,
      FOREIGN KEY (token_hash) REFERENCES tokens(hash) ON DELETE CASCADE);
CREATE TABLE sync_collections (
      owner INTEGER NOT NULL, bucket VARCHAR(32) NOT NULL, modified BIGINT NOT NULL,
      PRIMARY KEY(owner,bucket), FOREIGN KEY(owner) REFERENCES sync_owners(owner) ON DELETE CASCADE);
CREATE TABLE sync_records (
      owner INTEGER NOT NULL, bucket VARCHAR(32) NOT NULL, rid VARCHAR(64) NOT NULL,
      payload {text} NOT NULL, sortindex INTEGER, modified BIGINT NOT NULL, expires BIGINT NOT NULL,
      PRIMARY KEY(owner,bucket,rid),
      FOREIGN KEY(owner,bucket) REFERENCES sync_collections(owner,bucket) ON DELETE CASCADE);
CREATE TABLE sync_batches (
      hash VARCHAR(64) PRIMARY KEY, owner INTEGER NOT NULL, bucket VARCHAR(32) NOT NULL,
      expires BIGINT NOT NULL, items {text} NOT NULL,
      FOREIGN KEY(owner) REFERENCES sync_owners(owner) ON DELETE CASCADE);
CREATE INDEX sync_changes ON sync_records(owner,bucket,modified);
CREATE INDEX sync_expiry ON sync_records(expires);
