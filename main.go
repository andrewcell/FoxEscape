package main

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"
)

type server struct {
	db                     DB
	store                  objectStore
	root, base, host, port string
	mu                     sync.Mutex
	attempts               map[string]int
	minute                 int64
	active                 int
}

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func local(host string) bool { return host == "localhost" || host == "127.0.0.1" || host == "::1" }

func endpoint(input string, base bool) string {
	u, e := url.Parse(input)
	if e != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" ||
		(u.Scheme != "https" && !(u.Scheme == "http" && local(u.Hostname()))) ||
		(!base && u.Path != "" && u.Path != "/") || strings.HasSuffix(strings.TrimRight(u.Path, "/"), "/1.0/sync/1.5") {
		panic("Invalid service URL")
	}
	u.Host = strings.ToLower(u.Host)
	if u.Scheme == "https" && u.Port() == "443" || u.Scheme == "http" && u.Port() == "80" {
		u.Host = strings.TrimSuffix(u.Host, ":"+u.Port())
	}
	return strings.TrimRight(u.String(), "/")
}

func main() {
	defer func() {
		if v := recover(); v != nil {
			switch err := v.(type) {
			case failure:
				fmt.Fprintln(os.Stderr, err.message)
			case string:
				fmt.Fprintln(os.Stderr, err)
			default:
				fmt.Fprintf(os.Stderr, "FoxEscape operation failed (%T). Check database and storage configuration.\n", v)
			}
			os.Exit(1)
		}
	}()
	action := "serve"
	if len(os.Args) > 1 {
		action = os.Args[1]
	}
	host, port := env("HOST", "127.0.0.1"), env("PORT", "3030")
	if action == "healthcheck" {
		client := http.Client{Timeout: 4 * time.Second}
		res, e := client.Get("http://127.0.0.1:" + port + "/healthz")
		must(e)
		res.Body.Close()
		if res.StatusCode != 200 {
			os.Exit(1)
		}
		return
	}
	if action != "serve" && action != "prune" && action != "migrate" && action != "setup" && ((action != "approve" && action != "revoke") || len(os.Args) != 3) {
		panic("Usage: foxescape [serve|healthcheck|prune|migrate|setup|approve EMAIL|revoke EMAIL]")
	}
	s := &server{store: newStore()}
	if action == "serve" {
		s.root = endpoint(env("PUBLIC_URL", "http://127.0.0.1:"+port), false)
		s.base = endpoint(env("SYNC_TOKEN_BASE", s.root), true)
		u, _ := url.Parse(s.root)
		if u.Scheme == "http" && !local(host) || u.Scheme == "https" && !strings.HasPrefix(s.base, "https://") {
			panic("Use HTTPS for public hosting and token service")
		}
		s.host = u.Hostname()
		s.port = u.Port()
		if s.port == "" {
			s.port = "443"
			if u.Scheme == "http" {
				s.port = "80"
			}
		}
	}
	s.db = openDB(env("DATABASE_URL", "sqlite:data/foxescape.sqlite"))
	pool, e := s.db.DB()
	must(e)
	defer pool.Close()
	s.store.validate(s.db)
	if action == "migrate" {
		return
	}
	s.prune()
	switch action {
	case "setup":
		fmt.Println(setupCode(s.db))
		return
	case "prune":
		return
	case "approve":
		email := normalize(os.Args[2])
		approve(s.db, "email", email)
		fmt.Println("Approved account:", email)
		return
	case "revoke":
		email := normalize(os.Args[2])
		var count int64
		transaction(s.db, func(tx DB) {
			done(tx.Exec("DELETE FROM signup_requests WHERE email = ?", email))
			for _, table := range []string{"admin_sessions", "account_sessions", "sessions"} {
				count += done(tx.Exec("DELETE FROM "+table+" WHERE uid IN (SELECT uid FROM users WHERE email = ?)", email))
			}
		})
		fmt.Println("Revoked sessions:", count)
		return
	}
	s.serve(host, port)
}

func (s *server) serve(host, port string) {
	listener, e := net.Listen("tcp", net.JoinHostPort(host, port))
	must(e)
	srv := http.Server{Handler: s, ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	exited := make(chan error, 1)
	go func() { exited <- srv.Serve(listener) }()
	fmt.Println("FoxEscape", listener.Addr().(*net.TCPAddr).Port, s.db.Name())
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			timeout, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			must(srv.Shutdown(timeout))
			return
		case e := <-exited:
			must(e)
			return
		case <-ticker.C:
			func() {
				defer func() {
					if recover() != nil {
						fmt.Fprintln(os.Stderr, "Session cleanup failed")
					}
				}()
				s.prune()
			}()
		}
	}
}

func (s *server) prune() {
	t := now()
	for _, table := range []string{"setup_codes", "signup_requests", "sessions", "admin_sessions", "account_sessions", "tokens", "refresh_tokens", "codes", "nonces", "sync_grants", "sync_batches", "sync_records"} {
		done(s.db.Exec("DELETE FROM "+table+" WHERE expires <= ?", t))
	}
	s.store.collect(s.db)
}
