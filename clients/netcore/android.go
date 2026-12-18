//go:build android

package main

// Provides the supported interface discovery fallback for unprivileged Android apps.
// It does not create a VPN, request a TUN interface or change the device's routes.
import _ "tailscale.com/feature/androidbin"
