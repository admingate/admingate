// Command loadgen drives HTTP load against a running AdminGate server's internal authz endpoint
// and reports throughput and latency. Used by scripts/bench.sh.
//
// -mode hit:  every request carries the same access token (token cache hit after the first).
// -mode miss: every request carries a token never seen before (cache miss: HMAC verify + DB
// lookup). Distinct tokens are minted from -token by changing its iat and re-signing with
// -jwt-key (the server's signing key, "kid:base64"), so they all stay valid for the same session.
package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

func main() {
	url := flag.String("url", os.Getenv("ADMINGATE_INTERNAL_URL"), "AdminGate internal URL")
	key := flag.String("key", os.Getenv("ADMINGATE_SERVICE_KEY"), "service key of -app")
	token := flag.String("token", os.Getenv("ADMINGATE_TOKEN"), "access token with permission for -uri")
	jwtKey := flag.String("jwt-key", os.Getenv("ADMINGATE_JWT_KEY"), "miss mode: signing key kid:base64")
	mode := flag.String("mode", "hit", "hit or miss")
	app := flag.String("app", "orders", "app code")
	uri := flag.String("uri", "/admin/orders", "original URI checked by authz (GET)")
	conc := flag.Int("c", 32, "concurrent connections")
	dur := flag.Duration("d", 10*time.Second, "duration")
	flag.Parse()
	if *url == "" || *key == "" || *token == "" || (*mode == "miss" && *jwtKey == "") {
		log.Fatal("need -url, -key, -token (and -jwt-key for -mode miss), or the ADMINGATE_* variables")
	}

	nextToken := func() string { return *token }
	if *mode == "miss" {
		mint, err := minter(*token, *jwtKey)
		if err != nil {
			log.Fatal(err)
		}
		var n atomic.Int64
		nextToken = func() string { return mint(n.Add(1)) }
	}

	client := &http.Client{Transport: &http.Transport{MaxIdleConnsPerHost: *conc}, Timeout: 5 * time.Second}
	target := strings.TrimRight(*url, "/") + "/internal/v1/authz?app=" + *app
	call := func() (int, error) {
		req, _ := http.NewRequest("GET", target, nil)
		req.Header.Set("X-Admingate-Service-Key", *key)
		req.Header.Set("X-Original-Method", "GET")
		req.Header.Set("X-Original-URI", *uri)
		req.Header.Set("Authorization", "Bearer "+nextToken())
		resp, err := client.Do(req)
		if err != nil {
			return 0, err
		}
		io.Copy(io.Discard, resp.Body)
		resp.Body.Close()
		return resp.StatusCode, nil
	}
	if code, err := call(); err != nil || code != 200 { // warm-up, and fail fast on bad input
		log.Fatalf("authz check failed: status %d, %v", code, err)
	}

	var (
		mu    sync.Mutex
		lat   []time.Duration
		codes = map[int]int{}
		wg    sync.WaitGroup
	)
	start := time.Now()
	deadline := start.Add(*dur)
	for range *conc {
		wg.Add(1)
		go func() {
			defer wg.Done()
			var mine []time.Duration
			mc := map[int]int{}
			for time.Now().Before(deadline) {
				t0 := time.Now()
				code, err := call()
				if err != nil {
					code = -1
				}
				mine = append(mine, time.Since(t0))
				mc[code]++
			}
			mu.Lock()
			lat = append(lat, mine...)
			for c, n := range mc {
				codes[c] += n
			}
			mu.Unlock()
		}()
	}
	wg.Wait()
	elapsed := time.Since(start)
	slices.Sort(lat)
	q := func(p float64) string {
		return fmt.Sprintf("%.2fms", float64(lat[int(float64(len(lat)-1)*p)].Microseconds())/1000)
	}
	fmt.Printf("mode=%s c=%d requests=%d rps=%.0f p50=%s p90=%s p99=%s max=%s status=%v\n",
		*mode, *conc, len(lat), float64(len(lat))/elapsed.Seconds(), q(0.5), q(0.9), q(0.99), q(1), codes)
	if codes[200] != len(lat) {
		os.Exit(1)
	}
}

// minter returns a function giving token n: the claims of base with iat shifted by n, signed with key.
func minter(base, key string) (func(int64) string, error) {
	kid, secret, ok := strings.Cut(key, ":")
	sec, err := base64.StdEncoding.DecodeString(secret)
	parts := strings.Split(base, ".")
	if !ok || err != nil || len(parts) != 3 {
		return nil, fmt.Errorf("bad -jwt-key or -token")
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, err
	}
	var claims map[string]any
	if err := json.Unmarshal(payload, &claims); err != nil {
		return nil, err
	}
	iat, _ := claims["iat"].(float64)
	head, _ := json.Marshal(map[string]string{"alg": "HS256", "typ": "JWT", "kid": kid})
	h := base64.RawURLEncoding.EncodeToString(head)
	return func(n int64) string {
		c := make(map[string]any, len(claims))
		for k, v := range claims {
			c[k] = v
		}
		c["iat"] = int64(iat) - n
		body, _ := json.Marshal(c)
		unsigned := h + "." + base64.RawURLEncoding.EncodeToString(body)
		mac := hmac.New(sha256.New, sec)
		mac.Write([]byte(unsigned))
		return unsigned + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	}, nil
}
