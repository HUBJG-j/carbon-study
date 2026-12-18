//go:build cmlmesh && cmltest

package main

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"net/http/httptest"
	"strings"
	"tailscale.com/net/netns"
	"tailscale.com/tailcfg"
	"tailscale.com/tsnet"
	"tailscale.com/tstest/integration"
	"tailscale.com/tstest/integration/testcontrol"
	"tailscale.com/types/logger"
	"testing"
	"time"
)

// This test never joins the user's network. The control service, both nodes,
// discovery and relay are private test fixtures bound to this machine.
func TestTwoPrivateNodes(t *testing.T) {
	t.Setenv("TS_NO_LOGS_NO_SUPPORT", "true")
	netns.SetEnabled(false)
	defer netns.SetEnabled(true)
	ctrl := &testcontrol.Server{DERPMap: integration.RunDERPAndSTUN(t, logger.Discard, "127.0.0.1"), DNSConfig: &tailcfg.DNSConfig{Proxied: true}, MagicDNSDomain: "sample.ts.net", Logf: logger.Discard}
	ctrl.HTTPTestServer = httptest.NewUnstartedServer(ctrl)
	ctrl.HTTPTestServer.Start()
	defer ctrl.HTTPTestServer.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 55*time.Second)
	defer cancel()
	create := func(name string) *tsnet.Server {
		s := &tsnet.Server{Dir: t.TempDir(), ControlURL: ctrl.HTTPTestServer.URL, Hostname: name, UserLogf: logger.Discard, Logf: logger.Discard}
		if _, err := s.Up(ctx); err != nil {
			t.Fatal(err)
		}
		return s
	}
	computer := create("computer")
	defer computer.Close()
	listener, err := computer.Listen("tcp", ":8443")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	go func() {
		for {
			c, e := listener.Accept()
			if e != nil {
				return
			}
			go func() { defer c.Close(); io.Copy(c, c) }()
		}
	}()
	phone := create("phone")
	defer phone.Close()
	lc, e := phone.LocalClient()
	if e != nil {
		t.Fatal(e)
	}
	n := &appNode{client: lc, server: phone, target: "computer.sample.ts.net:8443"}
	for i := 0; i < 100; i++ {
		if _, _, e = n.peer(ctx); e == nil {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if e != nil {
		t.Fatal(e)
	}
	pr, e := openProxy(n.target, n.dial)
	if e != nil {
		t.Fatal(e)
	}
	defer pr.close()
	for i := 0; i < 2; i++ {
		c, e := net.DialTimeout("tcp", pr.ln.Addr().String(), time.Second)
		if e != nil {
			t.Fatal(e)
		}
		c.SetDeadline(time.Now().Add(time.Second * 22))
		payload := strings.Repeat("synthetic-page-", 7000)
		fmt.Fprintf(c, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", n.target, n.target)
		r := bufio.NewReader(c)
		status, _ := r.ReadString('\n')
		if !strings.Contains(status, " 200 ") {
			t.Fatalf("not connected: %s", status)
		}
		r.ReadString('\n')
		go io.WriteString(c, payload)
		out := make([]byte, len(payload))
		if _, e := io.ReadFull(r, out); e != nil || string(out) != payload {
			t.Fatal("payload mismatch", e)
		}
		c.Close()
		if i == 0 {
			_ = lc.DebugAction(ctx, "rebind")
		}
	}
	n.target = "other.sample.ts.net:8443"
	if _, _, e := n.peer(ctx); e == nil {
		t.Fatal("unlisted device matched")
	}
}
