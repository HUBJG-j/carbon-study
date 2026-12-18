//go:build android || ios || cmltest

package main

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"tailscale.com/client/local"
	"tailscale.com/envknob"
	"tailscale.com/tsnet"
)

type view struct {
	State string `json:"state"`
	Port  int    `json:"port,omitempty"`
	Login string `json:"login,omitempty"`
	Path  string `json:"path,omitempty"`
}

func (v view) string() string { b, _ := json.Marshal(v); return string(b) }

type appNode struct {
	dir    string
	server *tsnet.Server
	client *local.Client
	proxy  *proxy
	target string
}

var network struct {
	sync.Mutex
	node *appNode
}

func (n *appNode) peer(ctx context.Context) (string, string, error) {
	status, e := n.client.Status(ctx)
	if e != nil || status.BackendState != "Running" {
		return "", "", errors.New("private network not ready")
	}
	host, port, err := parseTarget(n.target)
	if err != nil {
		return "", "", err
	}
	for _, p := range status.Peer {
		if p != nil && strings.EqualFold(strings.TrimSuffix(p.DNSName, "."), host) && len(p.TailscaleIPs) > 0 {
			route := "private"
			if p.CurAddr != "" {
				route = "direct"
			} else if p.Relay != "" && p.Active {
				route = "relay"
			}
			return net.JoinHostPort(p.TailscaleIPs[0].String(), strconv.Itoa(port)), route, nil
		}
	}
	return "", "", errors.New("selected computer unavailable")
}
func (n *appNode) dial(ctx context.Context) (net.Conn, error) {
	// An approved, active peer is required. Do not fall back to system DNS,
	// a public IP or a different host when the private name is not visible.
	addr, _, e := n.peer(ctx)
	if e != nil {
		return nil, e
	}
	return n.server.Dial(ctx, "tcp", addr)
}

func mobile(action, dir, target string) string {
	network.Lock()
	defer network.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	n := network.node
	switch action {
	case "stop", "logout":
		if n != nil {
			if action == "logout" {
				if e := n.client.Logout(ctx); e != nil {
					return view{State: "logout-failed"}.string()
				}
			}
			n.proxy.close()
			n.server.Close()
			network.node = nil
		}
		return view{State: "stopped"}.string()
	case "start":
		if _, _, e := parseTarget(target); e != nil || !filepath.IsAbs(dir) || filepath.Base(dir) != "private-network" {
			return view{State: "invalid"}.string()
		}
		if n != nil && (n.dir != dir || n.target != target) {
			n.proxy.close()
			n.server.Close()
			network.node = nil
			n = nil
		}
		if n == nil {
			if os.MkdirAll(dir, 0700) != nil {
				return view{State: "storage"}.string()
			}
			envknob.SetNoLogsNoSupport()
			s := &tsnet.Server{Dir: dir, Hostname: "cml-" + runtime.GOOS, Logf: func(string, ...any) {}, UserLogf: func(string, ...any) {}}
			if e := s.Start(); e != nil {
				return view{State: "failed"}.string()
			}
			lc, e := s.LocalClient()
			if e != nil {
				s.Close()
				return view{State: "failed"}.string()
			}
			n = &appNode{dir: dir, target: target, server: s, client: lc}
			n.proxy, e = openProxy(target, n.dial)
			if e != nil {
				s.Close()
				return view{State: "failed"}.string()
			}
			network.node = n
		}
	case "check", "wake", "reauth":
	default:
		return view{State: "invalid"}.string()
	}
	if n == nil {
		return view{State: "stopped"}.string()
	}
	if action == "wake" {
		_ = n.client.DebugAction(ctx, "rebind")
	}
	status, e := n.client.StatusWithoutPeers(ctx)
	if e != nil {
		return view{State: "connecting"}.string()
	}
	if action == "reauth" && status.BackendState == "NeedsLogin" {
		_ = n.client.StartLoginInteractive(ctx)
	}
	switch status.BackendState {
	case "Running":
		_, route, e := n.peer(ctx)
		if e != nil {
			return view{State: "no-peer"}.string()
		}
		return view{State: "ready", Port: n.proxy.ln.Addr().(*net.TCPAddr).Port, Path: route}.string()
	case "NeedsMachineAuth":
		return view{State: "approval"}.string()
	case "NeedsLogin":
		if u := loginURL(status.AuthURL); u != "" {
			return view{State: "authorize", Login: u}.string()
		}
	case "Stopped":
		if action == "reauth" || action == "start" {
			_ = n.client.StartLoginInteractive(ctx)
		}
	}
	return view{State: "connecting"}.string()
}
