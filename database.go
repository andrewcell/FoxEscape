package main

import (
	"embed"
	"errors"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	driver "github.com/go-sql-driver/mysql"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"gorm.io/gorm/logger"
)

//go:embed migrations/*.sql
var schema embed.FS

type DB = *gorm.DB

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func done(q DB) int64 { must(q.Error); return q.RowsAffected }

func one(q DB, row any) bool {
	r := q.Take(row)
	if errors.Is(r.Error, gorm.ErrRecordNotFound) {
		return false
	}
	return done(r) > 0
}

func exists(q DB) bool { var n int64; done(q.Limit(1).Select("1").Scan(&n)); return n == 1 }

func insert(db DB, table string, values M) { done(db.Table(table).Create(map[string]any(values))) }

func transaction(db DB, f func(DB)) { must(db.Transaction(func(tx DB) error { f(tx); return nil })) }

func lock(db DB) DB {
	if db.Name() == "sqlite" {
		return db
	}
	return db.Clauses(clause.Locking{Strength: "UPDATE"})
}

func openDB(uri string) DB {
	var dialect gorm.Dialector
	poolSize := 8
	switch {
	case strings.HasPrefix(uri, "sqlite:"):
		path := uri[7:]
		if path == "" {
			panic("Missing SQLite path")
		}
		if path == "data/foxescape.sqlite" || path == "/app/data/foxescape.sqlite" {
			legacy := strings.Replace(path, "foxescape.sqlite", "fxa.sqlite", 1)
			if _, err := os.Stat(path); os.IsNotExist(err) {
				if _, err = os.Stat(legacy); err == nil {
					path = legacy
				}
			}
		}
		if path != ":memory:" {
			must(os.MkdirAll(filepath.Dir(path), 0700))
			file, e := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
			must(e)
			must(file.Close())
		}
		dialect = sqlite.Open(path + "?_foreign_keys=on&_busy_timeout=5000&_journal_mode=WAL&_txlock=immediate")
		poolSize = 1
	case strings.HasPrefix(uri, "postgresql://"), strings.HasPrefix(uri, "postgres://"):
		dialect = postgres.Open(uri)
	case strings.HasPrefix(uri, "mysql://"):
		u, e := url.Parse(uri)
		must(e)
		c := driver.NewConfig()
		c.Net = "tcp"
		c.User = u.User.Username()
		c.Passwd, _ = u.User.Password()
		c.DBName = strings.TrimPrefix(u.Path, "/")
		port := u.Port()
		if port == "" {
			port = "3306"
		}
		c.Addr = net.JoinHostPort(u.Hostname(), port)
		c.Params = map[string]string{"charset": "utf8mb4"}
		c.TLSConfig = u.Query().Get("tls")
		dialect = mysql.Open(c.FormatDSN())
	default:
		panic("Unsupported database")
	}
	db, e := gorm.Open(dialect, &gorm.Config{Logger: logger.Default.LogMode(logger.Silent), SkipDefaultTransaction: true})
	must(e)
	pool, e := db.DB()
	must(e)
	pool.SetMaxOpenConns(poolSize)
	transaction(db, migrate)
	return db
}

// Persist the exact names recorded by earlier TypeORM and Drizzle versions.
// Only embedded migration files supply identifiers and DDL.
func migrate(db DB) {
	serial, textType, fk, accountFK, engine := "INTEGER", "TEXT", "", "", ""
	switch db.Name() {
	case "postgres":
		serial = "SERIAL"
	case "mysql":
		serial = "INTEGER AUTO_INCREMENT"
		textType = "LONGTEXT"
		fk = ", ADD FOREIGN KEY (sid) "
		accountFK = ", ADD FOREIGN KEY (account_hash) "
		engine = " ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin"
	}
	if db.Migrator().HasTable("fxa_migrations") {
		if db.Migrator().HasTable("foxescape_migrations") {
			panic("Conflicting database migration histories")
		}
		done(db.Exec("ALTER TABLE fxa_migrations RENAME TO foxescape_migrations"))
	}
	done(db.Exec("CREATE TABLE IF NOT EXISTS foxescape_migrations (id " + serial + " PRIMARY KEY, timestamp BIGINT NOT NULL, name VARCHAR(255) NOT NULL)"))
	replace := strings.NewReplacer("{serial}", serial, "{text}", textType, "{foreign}", fk, "{accountForeign}", accountFK)
	for _, name := range []string{"Initial1798416000000", "SyncStorage1798416000001", "Admin1798416000002", "Devices1798416000003", "Browser1798416000004", "Objects1798416000005", "Mobile1798416000006", "Setup1798416000007", "LinkedAdmin1798416000008", "Approvals1798416000009"} {
		if exists(db.Table("foxescape_migrations").Where("name = ?", name)) {
			continue
		}
		script, e := schema.ReadFile("migrations/" + name + ".sql")
		must(e)
		for part := range strings.SplitSeq(string(script), ";") {
			sql := replace.Replace(strings.TrimSpace(part))
			if sql == "" {
				continue
			}
			if strings.HasPrefix(sql, "ALTER TABLE sessions ADD COLUMN label") && db.Migrator().HasColumn("sessions", "label") {
				continue
			}
			if strings.HasPrefix(sql, "CREATE TABLE") {
				sql += engine
			}
			done(db.Exec(sql))
		}
		ts, e := strconv.ParseInt(name[len(name)-13:], 10, 64)
		must(e)
		insert(db, "foxescape_migrations", M{"timestamp": ts, "name": name})
	}
}
