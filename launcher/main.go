// Local static host and optional same-origin OpenAI transport. No agents or file API.
package main

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"flag"
	"fmt"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const maxBody = 32 << 20
const version = "0.12.5"
const goEndpoint = "https://opencode.ai/inference/go/openai/v1"

func modelProxy(req *http.Request) (*url.URL, error) {
	if req.URL.Scheme == "https" && os.Getenv("WB_MODEL_ENV_PROXY") == "1" {
		return http.ProxyFromEnvironment(req)
	}
	return nil, nil
}

type local struct {
	gateway     gateway
	host, nonce string
	files       http.Handler
	transport   *http.Client
}

func newLocal(host, dir string) *local {
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		panic(err)
	}
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.Proxy = modelProxy
	t.ResponseHeaderTimeout = 5 * time.Minute
	return &local{gateway{}, host, base64.RawURLEncoding.EncodeToString(key), http.FileServer(http.Dir(dir)), &http.Client{Transport: t, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}
func (s *local) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cross-Origin-Opener-Policy", "same-origin")
	h.Set("Cross-Origin-Embedder-Policy", "require-corp")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; frame-src 'self' blob:; worker-src 'self' blob:; img-src 'self' data: blob:; connect-src 'self' http: https: wss: ws://127.0.0.1:* ws://localhost:* blob: data:; font-src 'self' data:; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'")
	h.Set("Cache-Control", "no-store")
	if r.Host != s.host || (r.Header.Get("Origin") != "" && r.Header.Get("Origin") != "http://"+s.host) {
		http.Error(w, "Only the local workbench is allowed.", 403)
		return
	}
	p := r.URL.Path
	if !strings.HasPrefix(p, "/_wb/") {
		if r.Method != "GET" && r.Method != "HEAD" {
			http.Error(w, "GET only", 405)
			return
		}
		if p != "/" && (strings.HasSuffix(p, "/") || strings.Contains(p, "..")) {
			http.NotFound(w, r)
			return
		}
		if strings.HasPrefix(p, "/assets/") || strings.HasPrefix(p, "/sdk/assets/") || strings.HasPrefix(p, "/sdk/chunks/") {
			h.Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		if strings.HasPrefix(p, "/runtime/") {
			h.Set("Cache-Control", "no-cache")
		}
		if p == "/runtime/agentc" && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
			r.URL.Path += ".gz"
			h.Set("Content-Encoding", "gzip")
			h.Set("Vary", "Accept-Encoding")
			h.Set("Content-Type", "application/octet-stream")
		}
		s.files.ServeHTTP(w, r)
		return
	}
	if strings.HasPrefix(p, "/_wb/net/") {
		s.gateway.serve(w, r, s.host)
		return
	}
	if r.Header.Get("X-Workbench") != "client" || (r.Header.Get("Sec-Fetch-Site") != "" && r.Header.Get("Sec-Fetch-Site") != "same-origin") {
		http.Error(w, "Blocked", 403)
		return
	}
	if p == "/_wb/health" && r.Method == "GET" {
		h.Set("Content-Type", "text/plain")
		io.WriteString(w, s.nonce)
		return
	}
	if r.Method != "POST" || r.Header.Get("Origin") != "http://"+s.host || r.Header.Get("X-Session") != s.nonce {
		http.Error(w, "Reopen Workbench", 403)
		return
	}
	if p == "/_wb/network" {
		s.gateway.checkin(w, r)
		return
	}
	if p == "/_wb/mcp" {
		s.mcp(w, r)
		return
	}
	method, path := "POST", "/chat/completions"
	if p == "/_wb/models" {
		method, path = "GET", "/models"
	} else if p != "/_wb/chat" {
		http.NotFound(w, r)
		return
	}
	u, e := url.Parse(r.Header.Get("X-Endpoint"))
	if e != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" || u.User != nil || u.Fragment != "" || u.RawQuery != "" || u.ForceQuery {
		http.Error(w, "Invalid endpoint", 400)
		return
	}
	u.Path = strings.TrimRight(u.Path, "/") + path
	u.RawPath = ""
	if r.ContentLength > maxBody {
		http.Error(w, "Request exceeds 32 MiB", 413)
		return
	}
	var reader io.Reader
	if method == "POST" {
		reader = http.MaxBytesReader(w, r.Body, maxBody)
	}
	req, e := http.NewRequestWithContext(r.Context(), method, u.String(), reader)
	if e != nil {
		http.Error(w, "Invalid endpoint", 400)
		return
	}
	if method == "POST" {
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "text/event-stream")
		req.ContentLength = r.ContentLength
	}
	if auth := r.Header.Get("Authorization"); strings.HasPrefix(auth, "Bearer ") {
		req.Header.Set("Authorization", auth)
	}
	if target := u.String(); target == goEndpoint+"/chat/completions" || target == goEndpoint+"/models" {
		req.Header.Set("User-Agent", "Agent-Workbench/"+version)
		if method == "POST" {
			session := r.Header.Get("X-OpenCode-Session")
			if _, err := hex.DecodeString(session); len(session) != 32 || err != nil {
				http.Error(w, "Missing conversation identifier", http.StatusBadRequest)
				return
			}
			req.Header.Set("X-OpenCode-Session", session)
		}
	}
	resp, e := s.transport.Do(req)
	if e != nil {
		http.Error(w, "连接模型服务失败，请检查服务地址、网络及证书。", 502)
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		http.Error(w, "模型服务返回了重定向，请填写最终 API 地址。", 502)
		return
	}
	h.Set("Content-Type", resp.Header.Get("Content-Type"))
	w.WriteHeader(resp.StatusCode)
	buf := make([]byte, 16384)
	for {
		n, err := resp.Body.Read(buf)
		if n > 0 {
			if _, e = w.Write(buf[:n]); e != nil {
				return
			}
			http.NewResponseController(w).Flush()
		}
		if err != nil {
			return
		}
	}
}
func main() {
	dir := flag.String("dir", "", "Static site folder")
	port := flag.Int("port", 8796, "Loopback port")
	open := flag.Bool("open", false, "Open a browser")
	flag.Parse()
	if *dir == "" {
		exe, e := os.Executable()
		if e != nil {
			log.Fatal(e)
		}
		*dir = filepath.Join(filepath.Dir(exe), "site")
	}
	if _, e := os.Stat(filepath.Join(*dir, "index.html")); e != nil {
		log.Fatal("Extract the entire ZIP first. Missing site/index.html")
	}
	_ = mime.AddExtensionType(".wasm", "application/wasm")
	_ = mime.AddExtensionType(".mjs", "text/javascript")
	_ = mime.AddExtensionType(".js", "text/javascript")
	_ = mime.AddExtensionType(".css", "text/css")
	addr := "127.0.0.1:" + strconv.Itoa(*port)
	ln, e := net.Listen("tcp4", addr)
	if e != nil {
		log.Fatal("Port unavailable. Check for an existing Workbench, or change -port. ", e)
	}
	addr = ln.Addr().String()
	home := "http://" + addr + "/"
	fmt.Printf("Agent Workbench %s   %s\nKeep this window open. Ctrl+C to close.\n", version, home)
	if *open {
		var cmd *exec.Cmd
		switch runtime.GOOS {
		case "windows":
			cmd = exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", home)
		case "darwin":
			cmd = exec.Command("open", home)
		default:
			cmd = exec.Command("xdg-open", home)
		}
		_ = cmd.Start()
	}
	server := http.Server{Handler: newLocal(addr, *dir), ReadHeaderTimeout: 7 * time.Second, IdleTimeout: 90 * time.Second, MaxHeaderBytes: 32768}
	log.Fatal(server.Serve(ln))
}
