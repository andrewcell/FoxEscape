CREATE TABLE IF NOT EXISTS server_admin (
      id INTEGER PRIMARY KEY, uid VARCHAR(32),
      FOREIGN KEY (uid) REFERENCES users(uid) ON DELETE SET NULL
    );
CREATE TABLE IF NOT EXISTS admin_sessions (
      hash VARCHAR(64) PRIMARY KEY, uid VARCHAR(32) NOT NULL, expires BIGINT NOT NULL,
      FOREIGN KEY (uid) REFERENCES users(uid) ON DELETE CASCADE
    );
INSERT INTO server_admin (id, uid)
    SELECT 1, (SELECT uid FROM users ORDER BY generation, uid LIMIT 1)
    WHERE NOT EXISTS (SELECT 1 FROM server_admin WHERE id = 1);
