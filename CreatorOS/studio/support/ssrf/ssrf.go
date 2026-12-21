package ssrf

import (
	"errors"
	"net/netip"
	"net/url"
	"strings"
)

var forbiddenHostnames = map[string]bool{
	"localhost":             true,
	"localhost.localdomain": true,
	"ip6-localhost":         true,
}

var forbiddenSuffixes = []string{".localhost", ".local", ".internal", ".arpa"}

func ValidatePublicHTTPURL(raw string) (string, error) {
	cleaned := strings.TrimSpace(raw)
	parsed, err := url.Parse(cleaned)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", errors.New("Source URL must use http:// or https:// with a valid hostname")
	}

	hostname := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(parsed.Hostname())), ".")
	if hostname == "" {
		return "", errors.New("Source URL is missing a hostname")
	}
	if forbiddenHostnames[hostname] {
		return "", errors.New("Source URL cannot target localhost or internal network hostnames")
	}
	for _, suffix := range forbiddenSuffixes {
		if strings.HasSuffix(hostname, suffix) {
			return "", errors.New("Source URL cannot target localhost or internal network hostnames")
		}
	}

	if addr, err := netip.ParseAddr(hostname); err == nil {
		if addr.IsPrivate() ||
			addr.IsLoopback() ||
			addr.IsLinkLocalUnicast() ||
			addr.IsLinkLocalMulticast() ||
			addr.IsMulticast() ||
			addr.IsUnspecified() ||
			isReservedIPv4(addr) {
			return "", errors.New("Source URL cannot target private, loopback, or reserved IP addresses")
		}
	}

	return cleaned, nil
}

func ValidateProviderBaseURL(raw string) (string, error) {
	cleaned := strings.TrimRight(strings.TrimSpace(raw), "/")
	if cleaned == "" {
		return "", nil
	}

	parsed, err := url.Parse(cleaned)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", errors.New("Provider Base URL must start with http:// or https://")
	}

	hostname := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(parsed.Hostname())), ".")
	if hostname == "" || hostname == "metadata.google.internal" {
		return "", errors.New("Provider Base URL hostname is not permitted")
	}

	if addr, err := netip.ParseAddr(hostname); err == nil {
		if addr.IsLinkLocalUnicast() ||
			addr.IsLinkLocalMulticast() ||
			addr.IsMulticast() ||
			addr.IsUnspecified() {
			return "", errors.New("Provider Base URL cannot target link-local metadata or multicast IPs")
		}
	}

	return cleaned, nil
}

func isReservedIPv4(addr netip.Addr) bool {
	if !addr.Is4() {
		return false
	}
	b := addr.As4()
	// 100.64.0.0/10 (CGNAT) and 240.0.0.0/4 (reserved) and 0.0.0.0/8
	return b[0] == 0 || (b[0] == 100 && b[1] >= 64 && b[1] <= 127) || b[0] >= 240
}
