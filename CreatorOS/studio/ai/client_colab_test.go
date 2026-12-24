package ai

import "testing"

func TestIsNgrokURL(t *testing.T) {
	cases := []struct {
		url  string
		want bool
	}{
		{"https://abc-123.ngrok-free.app", true},
		{"https://abc-123.ngrok-free.app/v1", true},
		{"https://abc-123.ngrok-free.dev/v1", true},
		{"https://abc-123.ngrok.io", true},
		{"https://abc-123.ngrok.app/v1", true},
		{"https://demo.trycloudflare.com/v1", false},
		{"http://host.docker.internal:11434", false},
		{"https://api.openai.com/v1", false},
		{"", false},
	}

	for _, tc := range cases {
		if got := isNgrokURL(tc.url); got != tc.want {
			t.Errorf("isNgrokURL(%q) = %v, want %v", tc.url, got, tc.want)
		}
	}
}
