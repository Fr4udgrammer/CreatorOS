package security

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"strings"

	"go.laravel.com/web"
)

func HashAPIKey(rawKey, pepper string) string {
	mac := hmac.New(sha256.New, []byte(pepper))
	mac.Write([]byte(rawKey))
	return hex.EncodeToString(mac.Sum(nil))
}

func GenerateAPIKey(pepper string) (rawKey string, prefix string, keyHash string, err error) {
	prefixBytes := make([]byte, 4)
	if _, err = rand.Read(prefixBytes); err != nil {
		return "", "", "", err
	}
	secretBytes := make([]byte, 32)
	if _, err = rand.Read(secretBytes); err != nil {
		return "", "", "", err
	}

	prefix = "cos_live_" + hex.EncodeToString(prefixBytes)
	secret := base64.RawURLEncoding.EncodeToString(secretBytes)
	rawKey = prefix + "." + secret
	keyHash = HashAPIKey(rawKey, pepper)
	return rawKey, prefix, keyHash, nil
}

func MaskAPIKey(rawKey string) string {
	cleaned := strings.TrimSpace(rawKey)
	if cleaned == "" {
		return ""
	}
	if len(cleaned) <= 8 {
		return "****"
	}
	return cleaned[:4] + "…" + cleaned[len(cleaned)-4:]
}

func SecurityHeaders() web.Middleware {
	return web.MiddlewareFunc(func(r *web.Request, next web.Next) *web.Response {
		res := next(r)
		res.Header.Set("X-Content-Type-Options", "nosniff")
		res.Header.Set("X-Frame-Options", "DENY")
		res.Header.Set("Referrer-Policy", "strict-origin-when-cross-origin")
		res.Header.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		return res
	})
}
