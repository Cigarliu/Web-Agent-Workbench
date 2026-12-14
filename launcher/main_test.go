package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
)

func TestBoundary(t *testing.T) {
	const a = "127.0.0.1:8796"
	l := newLocal(a, t.TempDir())
	var hits int
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		if r.Header.Get("Authorization") != "Bearer test" || r.Header.Get("Cookie") != "" || r.Header.Get("X-Endpoint") != "" {
			t.Error("headers")
		}
		if r.URL.Path == "/redirect/models" {
			http.Redirect(w, r, "/wrong", 307)
			return
		}
		if r.URL.Path == "/v1/models" && r.Method == "GET" {
			io.WriteString(w, "{}")
			return
		}
		if r.URL.Path == "/v1/chat/completions" && r.Method == "POST" {
			io.WriteString(w, "data: [DONE]\n\n")
			return
		}
		t.Error("unknown path")
	}))
	defer upstream.Close()
	for _, test := range []struct {
		path, host, origin, key, address string
		code                             int
	}{
		{"models", a, "http://" + a, l.nonce, "/v1", 200}, {"chat", a, "http://" + a, l.nonce, "/v1", 200},
		{"models", a, "http://" + a, l.nonce, "/redirect", 502}, {"chat", a, "https://remote", "x", "/", 403}, {"chat", "other", "http://" + a, l.nonce, "/", 403}, {"chat", a, "http://" + a, "x", "/", 403}, {"other", a, "http://" + a, l.nonce, "/", 404}, {"models", a, "http://" + a, l.nonce, "/?a=b", 400},
	} {
		req := httptest.NewRequest("POST", "/_wb/"+test.path, strings.NewReader("{}"))
		req.Host = test.host
		req.Header.Set("Cookie", "private")
		req.Header.Set("X-Workbench", "client")
		req.Header.Set("Origin", test.origin)
		req.Header.Set("Authorization", "Bearer test")
		req.Header.Set("X-Session", test.key)
		req.Header.Set("X-Endpoint", upstream.URL+test.address)
		rec := httptest.NewRecorder()
		l.ServeHTTP(rec, req)
		if test.code != rec.Code {
			t.Error(rec.Code, test)
		}
	}
	if hits != 3 {
		t.Error(hits)
	}
}

func TestPolicy(t *testing.T) {
	self := "127.0.0.1:8796"
	for _, c := range []struct {
		host, ip, p, allow string
		yes                bool
	}{
		{"example.org", "93.184.216.34", "443", "", true},
		{"example.org", "10.0.0.1", "443", "", false},
		{"example.org", "127.0.0.1", "443", "example.org:443", false},
		{"169.254.169.254", "169.254.169.254", "80", "169.254.169.254:80", false},
		{"127.0.0.1", "127.0.0.1", "8796", "127.0.0.1:8796", false},
		{"127.0.0.1", "127.0.0.1", "8001", "127.0.0.1:8001", true},
		{"10.0.0.2", "10.0.0.2", "8001", "10.0.0.2:8001", true},
		{"10.0.0.2", "10.0.0.2", "8001", "10.0.0.2:8002", false},
		{"example.org", "93.184.216.34", "443", "other.org:443", false},
		{"example.org", "::1", "443", "example.org:443", false},
		{"bad", "100.100.100.200", "80", "bad:80", false},
	} {
		l := lease{targets: map[string]bool{}}
		if c.allow != "" {
			l.targets[c.allow] = true
		}
		if l.permitted(netip.MustParseAddr(c.ip), c.host, c.p, self) != c.yes {
			t.Errorf("wrong verdict for %v", c)
		}
	}
}
func TestLease(t *testing.T) {
	const addr = "127.0.0.1:8796"
	l := newLocal(addr, t.TempDir())
	post := func(key, origin, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "/_wb/network", strings.NewReader(body))
		r.Host = addr
		r.Header.Set("Origin", origin)
		r.Header.Set("X-Session", key)
		r.Header.Set("X-Workbench", "client")
		w := httptest.NewRecorder()
		l.ServeHTTP(w, r)
		return w
	}
	if post("", "http://"+addr, "{}").Code != 403 || post(l.nonce, "https://other.example", "{}").Code != 403 {
		t.Fatal("origin/nonce check")
	}
	if post(l.nonce, "http://"+addr, `{"targets":["127.0.0.1:bad"]}`).Code != 400 {
		t.Fatal("invalid port")
	}
	ticket := post(l.nonce, "http://"+addr, `{"targets":["127.0.0.1:80"]}`).Body.String()
	live := l.gateway.leases[ticket]
	if live == nil || len(ticket) != 43 {
		t.Fatal("missing lease")
	}
	r := httptest.NewRequest("GET", "/_wb/net/"+ticket+"/", nil)
	r.Host = addr
	r.Header.Set("Origin", "https://not-my-workbench.example")
	w := httptest.NewRecorder()
	l.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatal("wrong origin")
	}
	if post(l.nonce, "http://"+addr, `{"revoke":"`+ticket+`"}`).Code != 204 || live.ctx.Err() == nil || len(l.gateway.leases) > 0 {
		t.Fatal("failed to revoke")
	}
}

type providerRoundTrip func(*http.Request) (*http.Response, error)

func (run providerRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return run(r) }

func TestOpenCodeRelay(t *testing.T) {
	const host = "127.0.0.1:8796"
	const sid = "a1234567891234567891234567891234"
	l := newLocal(host, t.TempDir())
	for _, c := range []struct {
		base, path, id string
		code           int
		official       bool
	}{
		{goEndpoint, "chat", sid, 200, true},
		{goEndpoint, "models", sid, 200, true},
		{goEndpoint, "chat", "", 400, true},
		{goEndpoint, "chat", strings.Repeat("X", 32), 400, true},
		{"https://opencode.ai.example/inference/go/openai/v1", "chat", sid, 200, false},
		{"https://example.org/v1", "chat", sid, 200, false},
		{"http://opencode.ai/inference/go/openai/v1", "chat", sid, 200, false},
	} {
		sent := false
		l.transport.Transport = providerRoundTrip(func(r *http.Request) (*http.Response, error) {
			sent = true
			if r.Header.Get("X-Session") != "" || r.Header.Get("Cookie") != "" {
				t.Fatal("private local header leaked")
			}
			if c.official != (r.Header.Get("User-Agent") == "Agent-Workbench/"+version) {
				t.Fatal("client identity")
			}
			expected := ""
			if c.official && c.path == "chat" {
				expected = sid
			}
			if r.Header.Get("X-OpenCode-Session") != expected {
				t.Fatal("unexpected routing id")
			}
			return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("ok"))}, nil
		})
		req := httptest.NewRequest("POST", "/_wb/"+c.path, strings.NewReader("{}"))
		req.Host = host
		req.Header.Set("Origin", "http://"+host)
		req.Header.Set("X-Workbench", "client")
		req.Header.Set("X-Session", l.nonce)
		req.Header.Set("X-Endpoint", c.base)
		req.Header.Set("X-OpenCode-Session", c.id)
		rec := httptest.NewRecorder()
		l.ServeHTTP(rec, req)
		if rec.Code != c.code || sent != (c.code == 200) {
			t.Error("unexpected dispatch", rec.Code, c)
		}
	}
}

func TestModelProxyOptIn(t *testing.T) {
	for _, c := range []struct{ optIn, url string }{{"", "https://example.com/v1"}, {"0", "https://example.com/v1"}, {"1", "http://example.com/v1"}} {
		t.Setenv("WB_MODEL_ENV_PROXY", c.optIn)
		r := httptest.NewRequest("POST", c.url, nil)
		if proxy, err := modelProxy(r); proxy != nil || err != nil {
			t.Fatal("unexpected proxy")
		}
	}
}
