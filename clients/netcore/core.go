// Package main embeds a user-space tailnet node for one CML HTTPS origin.
package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

var tailHost = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.ts\.net$`)

func parseTarget(authority string) (string, int, error) {
	host, raw, err := net.SplitHostPort(authority)
	port, e := strconv.Atoi(raw)
	if err != nil || e != nil || strconv.Itoa(port) != raw || !tailHost.MatchString(host) || port > 65535 || (port != 443 && port < 1024) {
		return "", 0, errors.New("invalid CML private endpoint")
	}
	return host, port, nil
}

func loginURL(raw string) string {
	u, e := url.Parse(raw)
	if e != nil || u.Scheme != "https" || u.User != nil || u.Host != "login.tailscale.com" || !strings.HasPrefix(u.Path, "/") || u.Fragment != "" || len(raw) > 4096 {
		return ""
	}
	return u.String()
}

// A private CONNECT listener, never a general-purpose outbound proxy. Browser TLS
// and device pairing remain end-to-end with the original Serve hostname.
type proxy struct {
	authority string
	dial      func(context.Context) (net.Conn, error)
	ln        net.Listener
	ctx       context.Context
	cancel    context.CancelFunc
	wg        sync.WaitGroup
	slots     chan struct{}
}

func openProxy(target string, dial func(context.Context) (net.Conn, error)) (*proxy, error) {
	if _, _, e := parseTarget(target); e != nil {
		return nil, e
	}
	ln, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		return nil, e
	}
	ctx, cancel := context.WithCancel(context.Background())
	p := &proxy{target, dial, ln, ctx, cancel, sync.WaitGroup{}, make(chan struct{}, 48)}
	p.wg.Add(1)
	go func() {
		defer p.wg.Done()
		for {
			c, e := ln.Accept()
			if e != nil {
				return
			}
			select {
			case p.slots <- struct{}{}:
				p.wg.Add(1)
				go func() { defer p.wg.Done(); defer func() { <-p.slots }(); p.handle(c) }()
			default:
				c.Close()
			}
		}
	}()
	return p, nil
}
func (p *proxy) close() { p.cancel(); p.ln.Close(); p.wg.Wait() }
func (p *proxy) handle(c net.Conn) {
	defer c.Close()
	stop := context.AfterFunc(p.ctx, func() { c.Close() })
	defer stop()
	c.SetDeadline(time.Now().Add(10 * time.Second))
	lr := &io.LimitedReader{R: c, N: 16384}
	br := bufio.NewReader(lr)
	req, e := http.ReadRequest(br)
	if e != nil || req.Method != "CONNECT" || !strings.EqualFold(req.RequestURI, p.authority) || !strings.EqualFold(req.Host, p.authority) || req.ContentLength != 0 || len(req.TransferEncoding) > 0 || lr.N <= 0 {
		io.WriteString(c, "HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
		return
	}
	ctx, cancel := context.WithTimeout(p.ctx, 18*time.Second)
	c.SetDeadline(time.Now().Add(20 * time.Second))
	peer, e := p.dial(ctx)
	cancel()
	if e != nil {
		io.WriteString(c, "HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
		return
	}
	defer peer.Close()
	if _, err := fmt.Fprint(c, "HTTP/1.1 200 Connection Established\r\n\r\n"); err != nil {
		return
	}
	c.SetDeadline(time.Time{})
	lr.N = 1 << 62
	done := make(chan struct{}, 2)
	go func() { io.Copy(peer, br); done <- struct{}{} }()
	go func() { io.Copy(c, peer); done <- struct{}{} }()
	select {
	case <-done:
	case <-p.ctx.Done():
	}
	c.Close()
	peer.Close()
}

func main() {}
