package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"strings"
	"testing"
)

func TestMinter(t *testing.T) {
	key := "k1:" + base64.StdEncoding.EncodeToString([]byte("0123456789abcdef0123456789abcdef"))
	base := "x." + base64.RawURLEncoding.EncodeToString([]byte(`{"iss":"admingate","sub":"7","sid":"s","iat":1000,"exp":2000}`)) + ".y"
	mint, err := minter(base, key)
	if err != nil {
		t.Fatal(err)
	}
	a, b := mint(1), mint(2)
	if a == b {
		t.Fatal("tokens not distinct")
	}
	p := strings.Split(a, ".")
	mac := hmac.New(sha256.New, []byte("0123456789abcdef0123456789abcdef"))
	mac.Write([]byte(p[0] + "." + p[1]))
	if base64.RawURLEncoding.EncodeToString(mac.Sum(nil)) != p[2] {
		t.Fatal("bad signature")
	}
	body, _ := base64.RawURLEncoding.DecodeString(p[1])
	if !strings.Contains(string(body), `"iat":999`) || !strings.Contains(string(body), `"sid":"s"`) {
		t.Fatal(string(body))
	}
}
