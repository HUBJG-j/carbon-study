package main

import (
	"bufio"
	"context"
	"crypto/tls"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestOriginAndLogin(t *testing.T) {
	for _, raw := range []string{"local:443", "pc.school.ts.net.example.com:443", "pc.school.ts.net:80", "pc.school.ts.net:08443", "pc.example.ts.net:443#", "pc..ts.net:443", "@" + "pc.example.ts.net:8443", "[::1]:443", "pc.example.ts.net:65536"} {
		if _, _, err := parseTarget(raw); err == nil {
			t.Fatalf("accepted %s", raw)
		}
	}
	for _, raw := range []string{"pc.school.ts.net:443", "other-pc.tail-test.ts.net:8443"} {
		if _, _, err := parseTarget(raw); err != nil {
			t.Fatal(err)
		}
	}
	for _, raw := range []string{"https://login.tailscale.com.bad.test/a/0", "http://login.tailscale.com/a/0", (&url.URL{Scheme: "https", Host: "login.tailscale.com", User: url.User("test"), Path: "/a/0"}).String(), "https://login.tailscale.com:444/a"} {
		if loginURL(raw) != "" {
			t.Fatal(raw)
		}
	}
	if loginURL("https://login.tailscale.com/a/example") == "" {
		t.Fatal("missing login")
	}
}
func TestScopedTunnel(t *testing.T) {
	const host = "cml.example.ts.net:8443"
	var calls atomic.Int32
	p, err := openProxy(host, func(ctx context.Context) (net.Conn, error) {
		calls.Add(1)
		a, b := net.Pipe()
		go func() { defer b.Close(); io.Copy(b, b) }()
		return a, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	defer p.close()
	for _, line := range []string{"GET / HTTP/1.1", "CONNECT bad.example.ts.net:8443 HTTP/1.1", "CONNECT cml.example.ts.net:8444 HTTP/1.1", "CONNECT localhost:8443 HTTP/1.1", "CONNECT cml.example.ts.net:8443/other HTTP/1.1", "CONNECT " + host + " HTTP/1.1"} {
		c, err := net.DialTimeout("tcp", p.ln.Addr().String(), time.Second)
		if err != nil {
			t.Fatal(err)
		}
		c.SetDeadline(time.Now().Add(2 * time.Second))
		io.WriteString(c, line+"\r\nHost: "+host+"\r\n\r\nfirst-payload")
		br := bufio.NewReader(c)
		status, _ := br.ReadString('\n')
		if line == "CONNECT "+host+" HTTP/1.1" {
			if !strings.Contains(status, "200") {
				t.Fatal(status)
			}
			br.ReadString('\n')
			b := make([]byte, 13)
			if _, err = io.ReadFull(br, b); err != nil || string(b) != "first-payload" {
				t.Fatal("tunnel lost data", err)
			}
		} else if !strings.Contains(status, "403") {
			t.Fatal(line, status)
		}
		c.Close()
	}
	if calls.Load() != 1 {
		t.Fatal("unexpected dial count")
	}
}
func TestPrivateTLSPassthrough(t *testing.T) {
	const dest = "pc.example.ts.net:8443"
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != dest || r.Method != "POST" {
			t.Error(r.Host, r.Method)
		}
		io.Copy(w, r.Body)
	}))
	defer srv.Close()
	p, e := openProxy(dest, func(ctx context.Context) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "tcp", srv.Listener.Addr().String())
	})
	if e != nil {
		t.Fatal(e)
	}
	defer p.close()
	u, _ := url.Parse("http://" + p.ln.Addr().String())
	// httptest's own root and certificate name, no disabled verification.
	tr := &http.Transport{Proxy: http.ProxyURL(u), TLSClientConfig: &tls.Config{RootCAs: srv.Client().Transport.(*http.Transport).TLSClientConfig.RootCAs, ServerName: "example.com"}}
	defer tr.CloseIdleConnections()
	body := strings.Repeat("classroom-page", 21845)
	r, e := (&http.Client{Transport: tr, Timeout: 3 * time.Second}).Post("https://"+dest+"/api/classroom/photo", "application/octet-stream", strings.NewReader(body))
	if e != nil {
		t.Fatal(e)
	}
	defer r.Body.Close()
	val, e := io.ReadAll(r.Body)
	if e != nil || string(val) != body {
		t.Fatal("payload mismatch", e)
	}
}
