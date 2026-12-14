package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// The web page requests a short-lived capability before starting the VM.
// Only same-origin WebSockets with that capability can use Wisp. No listen/bind.
type gateway struct {
	mu     sync.Mutex
	leases map[string]*lease
}
type lease struct {
	targets map[string]bool
	ctx     context.Context
	cancel  context.CancelFunc
	until   time.Time
}

func (g *gateway) checkin(w http.ResponseWriter, r *http.Request) {
	var opts struct {
		Targets []string
		Revoke  string
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32768)).Decode(&opts); err != nil || len(opts.Targets) > 128 {
		http.Error(w, "Invalid network options", 400)
		return
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.leases == nil {
		g.leases = map[string]*lease{}
	}
	for id, l := range g.leases {
		if time.Now().After(l.until) || id == opts.Revoke {
			l.cancel()
			delete(g.leases, id)
		}
	}
	if opts.Revoke != "" {
		w.WriteHeader(204)
		return
	}
	if len(g.leases) >= 64 {
		http.Error(w, "Network busy", 429)
		return
	}
	targets := map[string]bool{}
	for _, s := range opts.Targets {
		host, port, err := net.SplitHostPort(s)
		n, e := strconv.Atoi(port)
		if err != nil || e != nil || n < 1 || n > 65535 || !validName(host) {
			http.Error(w, "Invalid target", 400)
			return
		}
		targets[net.JoinHostPort(strings.ToLower(host), strconv.Itoa(n))] = true
	}
	token := make([]byte, 32)
	rand.Read(token)
	id := base64.RawURLEncoding.EncodeToString(token)
	until := time.Now().Add(24 * time.Hour)
	ctx, cancel := context.WithDeadline(context.Background(), until)
	g.leases[id] = &lease{targets, ctx, cancel, until}
	io.WriteString(w, id)
}
func validName(h string) bool {
	if len(h) == 0 || len(h) > 253 || strings.HasSuffix(h, ".") {
		return false
	}
	for _, c := range strings.ToLower(h) {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c == '.') {
			return false
		}
	}
	return true
}

var special = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("192.88.99.0/24"), netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"), netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"), netip.MustParsePrefix("168.63.129.16/32"),
}

func (l *lease) permitted(ip netip.Addr, host, port, self string) bool {
	ip = ip.Unmap()
	if !ip.Is4() || ip.IsLinkLocalUnicast() || ip.IsMulticast() || net.JoinHostPort(ip.String(), port) == self {
		return false
	}
	for _, block := range special {
		if block.Contains(ip) {
			return false
		}
	}
	exact := l.targets[net.JoinHostPort(host, port)]
	if len(l.targets) > 0 && !exact {
		return false
	}
	if ip.IsLoopback() || ip.IsPrivate() {
		return exact && ip.String() == host
	}
	return ip.IsGlobalUnicast()
}
func (l *lease) dial(ctx context.Context, proto, name string, port int, self string) (net.Conn, byte) {
	name = strings.ToLower(name)
	if name == "host.workbench" {
		name = "127.0.0.1"
	}
	p := strconv.Itoa(port)
	if port == 0 || !validName(name) || len(l.targets) > 0 && !l.targets[net.JoinHostPort(name, p)] {
		return nil, 72
	}
	ctx, stop := context.WithTimeout(ctx, 15*time.Second)
	defer stop()
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip4", name)
	if err != nil || len(ips) == 0 {
		return nil, 66
	}
	// Pin the checked IP for the actual connection, including after a DNS change.
	reason := byte(72)
	for _, ip := range ips {
		if !l.permitted(ip, name, p, self) {
			continue
		}
		d := net.Dialer{Timeout: 7 * time.Second}
		c, err := d.DialContext(ctx, proto, net.JoinHostPort(ip.Unmap().String(), p))
		if err == nil {
			return c, 0
		}
		reason = 68
	}
	return nil, reason
}
func (g *gateway) serve(w http.ResponseWriter, r *http.Request, self string) {
	if r.Method != "GET" || r.Header.Get("Origin") != "http://"+self || r.URL.RawQuery != "" {
		http.Error(w, "Invalid origin", 403)
		return
	}
	id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/_wb/net/"), "/")
	g.mu.Lock()
	l := g.leases[id]
	g.mu.Unlock()
	if l == nil || l.ctx.Err() != nil {
		http.Error(w, "Invalid lease", 403)
		return
	}
	ws, e := websocket.Accept(w, r, nil)
	if e != nil {
		return
	}
	defer ws.CloseNow()
	ctx, cancel := context.WithCancel(l.ctx)
	defer cancel()
	ws.SetReadLimit(65541)
	var mu sync.Mutex
	active := map[uint32]*pipe{}
	send := func(kind byte, id uint32, payload []byte) error {
		b := make([]byte, len(payload)+5)
		b[0] = kind
		binary.LittleEndian.PutUint32(b[1:], id)
		copy(b[5:], payload)
		c, done := context.WithTimeout(ctx, 15*time.Second)
		defer done()
		if e := ws.Write(c, websocket.MessageBinary, b); e != nil {
			cancel()
			return e
		}
		return nil
	}
	// Wisp v1: one outstanding write per TCP stream. UDP preserves message boundaries.
	credit := []byte{1, 0, 0, 0}
	if send(3, 0, credit) != nil {
		return
	}
	defer func() {
		mu.Lock()
		defer mu.Unlock()
		for _, s := range active {
			s.stop()
		}
	}()
	for {
		typ, b, err := ws.Read(ctx)
		if err != nil || typ != websocket.MessageBinary || len(b) < 5 {
			return
		}
		id := binary.LittleEndian.Uint32(b[1:])
		if id == 0 {
			return
		}
		mu.Lock()
		s := active[id]
		n := len(active)
		mu.Unlock()
		switch b[0] {
		case 1:
			if s != nil || len(b) < 9 || len(b) > 261 || b[5] < 1 || b[5] > 2 {
				return
			}
			if n >= 64 {
				send(4, id, []byte{73})
				continue
			}
			network := "tcp4"
			if b[5] == 2 {
				network = "udp4"
			}
			port := int(binary.LittleEndian.Uint16(b[6:]))
			name := string(b[8:])
			stream, stop := context.WithCancel(ctx)
			s = &pipe{make(chan []byte, 16), stop}
			mu.Lock()
			active[id] = s
			mu.Unlock()
			go func(s *pipe, id uint32) {
				defer stop()
				defer func() { mu.Lock(); delete(active, id); mu.Unlock() }()
				c, reason := l.dial(stream, network, name, port, self)
				if c == nil {
					send(4, id, []byte{reason})
					return
				}
				defer c.Close()
				halt := context.AfterFunc(stream, func() { c.Close() })
				defer halt()
				go func() {
					for {
						select {
						case <-stream.Done():
							return
						case data := <-s.writes:
							c.SetWriteDeadline(time.Now().Add(20 * time.Second))
							if nw, e := c.Write(data); e != nil || nw != len(data) {
								stop()
								return
							}
							if network == "tcp4" && send(3, id, credit) != nil {
								return
							}
						}
					}
				}()
				buf := make([]byte, 65536)
				for {
					c.SetReadDeadline(time.Now().Add(5 * time.Minute))
					count, e := c.Read(buf)
					if (count > 0 || e == nil) && send(2, id, buf[:count]) != nil {
						return
					}
					if e != nil {
						why := byte(2)
						if !errors.Is(e, io.EOF) {
							why = 3
						}
						send(4, id, []byte{why})
						return
					}
				}
			}(s, id)
		case 2:
			if s != nil {
				select {
				case s.writes <- b[5:]:
				default:
					s.stop()
				}
			}
		case 4:
			if s != nil {
				s.stop()
			}
		default:
			return
		}
	}
}

type pipe struct {
	writes chan []byte
	stop   context.CancelFunc
}

// This endpoint forwards only the headers used by Streamable HTTP.
func (s *local) mcp(w http.ResponseWriter, r *http.Request) {
	target := r.Header.Get("X-Endpoint")
	method := r.Header.Get("X-Mcp-Method")
	if method != "POST" && method != "GET" && method != "DELETE" {
		http.Error(w, "Invalid method", 400)
		return
	}
	req, e := http.NewRequestWithContext(r.Context(), method, target, nil)
	if e != nil || req.URL.Hostname() == "" || req.URL.User != nil || req.URL.Fragment != "" || req.URL.RawQuery != "" || req.URL.Scheme != "http" && req.URL.Scheme != "https" {
		http.Error(w, "Invalid endpoint", 400)
		return
	}
	if method == "POST" {
		req.Body = http.MaxBytesReader(w, r.Body, maxBody)
		req.ContentLength = r.ContentLength
		req.Header.Set("Content-Type", "application/json")
	}
	for _, k := range []string{"Authorization", "Mcp-Session-Id", "Mcp-Protocol-Version", "Last-Event-Id", "Accept"} {
		if v := r.Header.Get(k); v != "" {
			req.Header.Set(k, v)
		}
	}
	res, e := s.transport.Do(req)
	if e != nil {
		http.Error(w, "MCP connection failed", 502)
		return
	}
	defer res.Body.Close()
	if res.StatusCode/100 == 3 {
		http.Error(w, "Redirect refused", 502)
		return
	}
	for _, k := range []string{"Content-Type", "Mcp-Session-Id", "Mcp-Protocol-Version"} {
		if v := res.Header.Get(k); v != "" {
			w.Header().Set(k, v)
		}
	}
	w.WriteHeader(res.StatusCode)
	ctl := http.NewResponseController(w)
	ctl.Flush()
	buf := make([]byte, 16384)
	for {
		n, err := res.Body.Read(buf)
		if n > 0 {
			if _, e := w.Write(buf[:n]); e != nil {
				return
			}
			ctl.Flush()
		}
		if err != nil {
			return
		}
	}
}
