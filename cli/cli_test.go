package main

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"
)

func writeFiles(t *testing.T, dir string, files map[string]string) {
	t.Helper()
	for name, body := range files {
		p := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// Vectors from the AWS Signature Version 4 documentation.
func TestSignV4AWSVectors(t *testing.T) {
	const emptySHA = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
	cases := []struct {
		name, method, url, secret, akid, region, service, date, want string
		headers                                                      map[string]string
	}{
		{"iam ListUsers", "GET", "https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08",
			"wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", "AKIDEXAMPLE", "us-east-1", "iam", "20150830T123600Z",
			"5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7",
			map[string]string{"Content-Type": "application/x-www-form-urlencoded; charset=utf-8"}},
		{"s3 GET object", "GET", "https://examplebucket.s3.amazonaws.com/test.txt",
			"wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "AKIAIOSFODNN7EXAMPLE", "us-east-1", "s3", "20130524T000000Z",
			"f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
			map[string]string{"Range": "bytes=0-9", "X-Amz-Content-Sha256": emptySHA}},
		{"s3 ListObjects", "GET", "https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J",
			"wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "AKIAIOSFODNN7EXAMPLE", "us-east-1", "s3", "20130524T000000Z",
			"34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7",
			map[string]string{"X-Amz-Content-Sha256": emptySHA}},
	}
	for _, c := range cases {
		req := httptest.NewRequest(c.method, c.url, nil)
		req.Host = "" // use URL host, as an outgoing client request does
		for k, v := range c.headers {
			req.Header.Set(k, v)
		}
		now, _ := time.Parse("20060102T150405Z", c.date)
		signV4(req, c.akid, c.secret, c.region, c.service, emptySHA, now)
		if got := req.Header.Get("Authorization"); !strings.HasSuffix(got, "Signature="+c.want) {
			t.Errorf("%s: got %s", c.name, got)
		}
	}
}

func TestLoadConfigWithBun(t *testing.T) {
	dir := t.TempDir()
	writeFiles(t, dir, map[string]string{"admingate.config.ts": `
const pages: { path: string; title: string; perm?: string; menu?: boolean }[] = [
  { path: 'list', title: 'Orders', perm: 'order:view', menu: true },
]
console.log('noise from the config')
export default {
  app: { code: 'orders', name: 'Orders', pages },
  environments: { staging: { server: 'https://a.example.com/api', apiBase: 'https://api.example.com', upload: { type: 'dir', dir: 'out' } } },
}
`})
	c, err := loadConfig(filepath.Join(dir, "admingate.config.ts"))
	if err != nil {
		t.Fatal(err)
	}
	env := c.Environments["staging"]
	if c.App.Code != "orders" || c.App.Pages[0].Perm != "order:view" || !c.App.Pages[0].Menu ||
		c.Build != "bun run build" || c.OutDir != "dist" || env.APIBase != "https://api.example.com" || env.Upload.Dir != "out" {
		t.Fatalf("config %+v", c)
	}

	writeFiles(t, dir, map[string]string{"bad.config.ts": `export default { app: { code: 'Bad Code', name: 'x' } }`})
	if _, err := loadConfig(filepath.Join(dir, "bad.config.ts")); err == nil || !strings.Contains(err.Error(), "app.code") {
		t.Fatalf("want app.code error, got %v", err)
	}
	if _, err := loadConfig(filepath.Join(dir, "missing.ts")); err == nil {
		t.Fatal("want missing file error")
	}
}

func TestViteEntry(t *testing.T) {
	t.Run("css on entry", func(t *testing.T) {
		dir := t.TempDir()
		writeFiles(t, dir, map[string]string{".vite/manifest.json": `{
			"src/main.ts": {"file": "index.js", "src": "src/main.ts", "isEntry": true, "css": ["assets/index-a1.css"]},
			"src/lazy.ts": {"file": "assets/lazy-b2.js", "isDynamicEntry": true, "css": ["assets/lazy-b2.css"]}
		}`})
		entry, styles, err := viteEntry(dir)
		if err != nil || entry != "index.js" || !slices.Equal(styles, []string{"assets/index-a1.css"}) {
			t.Fatalf("%q %q %v", entry, styles, err)
		}
	})
	t.Run("css on statically imported chunk", func(t *testing.T) {
		// preserveEntrySignatures 'exports-only' + lazy pages: the entry is a re-export
		// and the CSS hangs on the shared chunk; dynamic imports must not contribute.
		dir := t.TempDir()
		writeFiles(t, dir, map[string]string{".vite/manifest.json": `{
			"src/app.ts": {"file": "index.js", "isEntry": true, "imports": ["_app-x1.js"], "dynamicImports": ["src/pages/list.tsx"]},
			"_app-x1.js": {"file": "assets/app-x1.js", "css": ["assets/app-x1.css"], "imports": ["_vendor-y2.js"]},
			"_vendor-y2.js": {"file": "assets/vendor-y2.js", "css": ["assets/vendor-y2.css", "assets/app-x1.css"], "imports": ["_app-x1.js"]},
			"src/pages/list.tsx": {"file": "assets/list-z3.js", "isDynamicEntry": true, "css": ["assets/list-z3.css"]}
		}`})
		entry, styles, err := viteEntry(dir)
		if err != nil || entry != "index.js" || !slices.Equal(styles, []string{"assets/app-x1.css", "assets/vendor-y2.css"}) {
			t.Fatalf("%q %q %v", entry, styles, err)
		}
	})
	t.Run("errors", func(t *testing.T) {
		dir := t.TempDir()
		if _, _, err := viteEntry(dir); err == nil || !strings.Contains(err.Error(), "build.manifest") {
			t.Fatalf("missing manifest: %v", err)
		}
		writeFiles(t, dir, map[string]string{".vite/manifest.json": `{"a": {"file": "a.js", "isEntry": true}, "b": {"file": "b.js", "isEntry": true}}`})
		if _, _, err := viteEntry(dir); err == nil || !strings.Contains(err.Error(), "found 2") {
			t.Fatalf("two entries: %v", err)
		}
	})
}

func testUploader(t *testing.T, up uploader, root string) {
	t.Helper()
	src := t.TempDir()
	writeFiles(t, src, map[string]string{"index.js": "export default 1", "assets/a.css": "a{}", ".vite/manifest.json": "{}"})
	if err := up.put(src, "orders/1.0.0-abc"); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(filepath.Join(root, "orders/1.0.0-abc/assets/a.css"))
	if err != nil || string(got) != "a{}" {
		t.Fatalf("copied file: %q %v", got, err)
	}
	if _, err := os.Stat(filepath.Join(root, "orders/1.0.0-abc/.vite")); !os.IsNotExist(err) {
		t.Fatal(".vite must not be uploaded")
	}
	if err := up.put(src, "orders/1.0.0-abc"); err == nil || !strings.Contains(err.Error(), "orders/1.0.0-abc already exists; refusing to overwrite") {
		t.Fatal("second put must refuse to overwrite with a clear message, got", err)
	}
	if err := up.remove("orders/1.0.0-abc"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, "orders/1.0.0-abc")); !os.IsNotExist(err) {
		t.Fatal("remove left files behind")
	}
}

func TestDirUpload(t *testing.T) {
	root := t.TempDir()
	testUploader(t, dirUploader{root}, root)
}

// A fake ssh that runs the remote script locally exercises the whole ssh/tar path.
func TestSSHUpload(t *testing.T) {
	bin := t.TempDir()
	writeFiles(t, bin, map[string]string{"ssh": "#!/bin/sh\n[ \"$2\" = down-host ] && { echo 'ssh: connect to host down-host port 22: Connection refused' >&2; exit 255; }\n" +
		"[ \"$1\" = -- ] && [ \"$2\" = static-host ] || exit 255\nexec sh -c \"$3\"\n"})
	os.Chmod(filepath.Join(bin, "ssh"), 0o755)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	root := filepath.Join(t.TempDir(), "it's apps") // quoting
	testUploader(t, sshUploader{"static-host", root}, root)
	// Other failures carry the remote stderr.
	err := sshUploader{"down-host", root}.put(t.TempDir(), "orders/2")
	if err == nil || !strings.Contains(err.Error(), "exit status 255: ssh: connect to host down-host port 22: Connection refused") {
		t.Fatal("ssh failure must show stderr, got", err)
	}
}

// fakeS3 is a minimal path-style S3: PUT, DELETE, ListObjectsV2 (with pagination).
type fakeS3 struct {
	mu   sync.Mutex
	objs map[string]http.Header
}

func (f *fakeS3) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if !strings.HasPrefix(r.Header.Get("Authorization"), "AWS4-HMAC-SHA256 Credential=AK/") {
		w.WriteHeader(403)
		return
	}
	key := strings.TrimPrefix(r.URL.Path, "/bucket/")
	switch r.Method {
	case "PUT":
		io.Copy(io.Discard, r.Body)
		f.objs[key] = r.Header.Clone()
	case "DELETE":
		delete(f.objs, key)
		w.WriteHeader(204)
	case "GET":
		var keys []string
		for k := range f.objs {
			if strings.HasPrefix(k, r.URL.Query().Get("prefix")) && k > r.URL.Query().Get("continuation-token") {
				keys = append(keys, k)
			}
		}
		sort.Strings(keys)
		type obj struct{ Key string }
		res := struct {
			XMLName               xml.Name `xml:"ListBucketResult"`
			IsTruncated           bool
			NextContinuationToken string `xml:",omitempty"`
			Contents              []obj
		}{}
		for i, k := range keys {
			if i == 1 { // one key per page to exercise pagination
				res.IsTruncated, res.NextContinuationToken = true, keys[0]
				break
			}
			res.Contents = append(res.Contents, obj{k})
		}
		xml.NewEncoder(w).Encode(res)
	}
}

func TestS3Upload(t *testing.T) {
	f := &fakeS3{objs: map[string]http.Header{}}
	srv := httptest.NewServer(f)
	defer srv.Close()
	t.Setenv("AWS_ACCESS_KEY_ID", "AK")
	t.Setenv("AWS_SECRET_ACCESS_KEY", "SK")
	up, err := newUploader(uploadConfig{Type: "s3", Bucket: "bucket", Region: "auto", Endpoint: srv.URL, Prefix: "/apps/"}, "")
	if err != nil {
		t.Fatal(err)
	}
	src := t.TempDir()
	writeFiles(t, src, map[string]string{"index.js": "x", "assets/a.css": "a{}", "assets/f.woff2": "f", ".vite/manifest.json": "{}"})
	if err := up.put(src, "orders/v1"); err != nil {
		t.Fatal(err)
	}
	if len(f.objs) != 3 {
		t.Fatalf("objects %v", f.objs)
	}
	for k, ct := range map[string]string{"apps/orders/v1/index.js": "text/javascript; charset=utf-8", "apps/orders/v1/assets/a.css": "text/css; charset=utf-8", "apps/orders/v1/assets/f.woff2": "font/woff2"} {
		if h := f.objs[k]; h == nil || h.Get("Content-Type") != ct || h.Get("Cache-Control") != "public, max-age=31536000, immutable" {
			t.Errorf("%s: %v", k, h)
		}
	}
	if err := up.put(src, "orders/v1"); err == nil || !strings.Contains(err.Error(), "already exists") {
		t.Fatalf("want exists error, got %v", err)
	}
	f.objs["apps/orders/v10/keep.js"] = http.Header{} // prefix must end with '/'
	if err := up.remove("orders/v1"); err != nil {
		t.Fatal(err)
	}
	if len(f.objs) != 1 {
		t.Fatalf("remove left %v", f.objs)
	}
	if _, err := newUploader(uploadConfig{Type: "s3", Bucket: "b"}, ""); err == nil {
		t.Fatal("missing region must fail")
	}
}

func TestPushValidation(t *testing.T) {
	dir := t.TempDir()
	good := `version: 1
app: orders
permissions:
  - { code: "order:view", name: "View orders" }
  - { code: "refund:approve", name: "Approve refunds", type: api, sort: 20 }
  - { code: "report:menu", name: "Reports menu", type: menu }
routes:
  - { match: "GET /admin/orders", perm: "order:view" }
  - { match: "GET /admin/orders/{id}", perm: "order:view" }
  - { match: "POST /admin/refunds/{id}/approve", perm: "refund:approve" }
  - { match: "ANY /admin/reports/{rest...}", perm: "order:view" }
  - { match: "GET /admin/health", perm: "public" }
`
	writeFiles(t, dir, map[string]string{"good.yaml": good})
	d, err := readDeclaration(filepath.Join(dir, "good.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if d.Permissions[0].Type != "api" || len(d.Routes) != 5 {
		t.Fatalf("%+v", d)
	}

	bad := map[string]string{
		"version: 2\napp: orders\n":                                     "version must be 1",
		"version: 1\napp: Orders\n":                                     `app "Orders"`,
		"version: 1\napp: apps\n":                                       `app "apps"`,
		"version: 1\napp: login\n":                                      `app "login"`,
		"version: 1\napp: orders\nextra: 1\n":                           "field extra not found",
		"version: 1\napp: orders\npermissions: [{code: view, name: V}]": "short code",
		"version: 1\napp: orders\npermissions: [{code: 'a:b', name: A}, {code: 'a:b', name: B}]":              "duplicate code",
		"version: 1\napp: orders\npermissions: [{code: 'a:b'}]":                                               "name is required",
		"version: 1\napp: orders\npermissions: [{code: 'a:b', name: A, type: page}]":                          `type must be`,
		"version: 1\napp: orders\nroutes: [{match: 'FETCH /x', perm: public}]":                                "METHOD one of",
		"version: 1\napp: orders\nroutes: [{match: 'GET x', perm: public}]":                                   `path must start with "/"`,
		"version: 1\napp: orders\nroutes: [{match: 'GET /x', perm: 'a:b'}]":                                   `perm "a:b" is not declared`,
		"version: 1\napp: orders\nroutes: [{match: 'GET /x/{id', perm: public}]":                              "bad wildcard",
		"version: 1\napp: orders\nroutes: [{match: 'GET /x', perm: public}, {match: 'GET /x', perm: public}]": "conflicts with",
	}
	for y, want := range bad {
		writeFiles(t, dir, map[string]string{"bad.yaml": y})
		_, err := readDeclaration(filepath.Join(dir, "bad.yaml"))
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%q: want error containing %q, got %v", y, want, err)
		}
		if err != nil && strings.Contains(err.Error(), "registered at") {
			t.Errorf("error leaks CLI source location: %v", err)
		}
	}
}

func TestDeclarationLines(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "admingate.yaml")
	writeFiles(t, dir, map[string]string{"admingate.yaml": `version: 1
app: orders
permissions:
  - { code: "order:view", name: "View" }
  - { code: "bad", name: "Bad" }
routes:
  - { match: "GET /a/{id}", perm: "order:view" }
  - { match: "GET /a/{name}", perm: "order:view" }
`})
	_, err := readDeclaration(file)
	if err == nil || !strings.Contains(err.Error(), file+`:5: permissions[1] "bad": code must be`) ||
		!strings.Contains(err.Error(), file+`:8: routes[1] "GET /a/{name}"`) {
		t.Fatalf("local errors without line numbers: %v", err)
	}

	// Errors the server reports by index are printed with the line too.
	writeFiles(t, dir, map[string]string{"admingate.yaml": "version: 1\napp: orders\npermissions:\n  - { code: 'order:view', name: V }\nroutes:\n" +
		"  - { match: 'GET /a', perm: 'order:view' }\n  - { match: 'GET /b', perm: 'order:view' }\n"})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(400)
		w.Write([]byte(`{"error":"bad_request","message":"routes[1] \"GET /b\" conflicts with routes[0] \"GET /a\""}`))
	}))
	defer srv.Close()
	err = push(file, srv.URL, "ags_k", "")
	if err == nil || !strings.HasPrefix(err.Error(), file+`:7: routes[1] "GET /b" conflicts with routes[0] (line 6) "GET /a" (rejected by PUT `) {
		t.Fatalf("server error not mapped to a line: %v", err)
	}
}

func TestPush(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "PUT" || r.URL.Path != "/internal/v1/apps/orders/manifest" || r.Header.Get("X-Admingate-Service-Key") != "ags_k" {
			w.WriteHeader(500)
			w.Write([]byte(`{"error":"invalid_service_key"}`))
			return
		}
		json.NewDecoder(r.Body).Decode(&got)
		w.Write([]byte(`{"permissions":1,"routes":1,"unused":["orders/old:thing"]}`))
	}))
	defer srv.Close()
	dir := t.TempDir()
	writeFiles(t, dir, map[string]string{"admingate.yaml": "version: 1\napp: orders\npermissions: [{code: 'order:view', name: V}]\nroutes: [{match: 'GET /admin/orders', perm: 'order:view'}]\n"})
	file := filepath.Join(dir, "admingate.yaml")
	if err := push(file, srv.URL+"/", "ags_k", ""); err != nil {
		t.Fatal(err)
	}
	perms := got["permissions"].([]any)[0].(map[string]any)
	if got["version"] != 1.0 || got["app"] != "orders" || perms["code"] != "order:view" || perms["type"] != "api" {
		t.Fatalf("body %v", got)
	}
	err := push(file, srv.URL, "ags_wrong", "")
	if err == nil || !strings.Contains(err.Error(), "HTTP 500 invalid_service_key") {
		t.Fatalf("got %v", err)
	}
	if err := push(file, "", "ags_k", ""); err == nil {
		t.Fatal("missing server must fail")
	}
}

func TestEnvWithoutKeys(t *testing.T) {
	t.Setenv("ADMINGATE_SERVICE_KEY", "ags_x")
	t.Setenv("ADMINGATE_PUBLISH_KEY", "agp_x")
	t.Setenv("ADMINGATE_URL", "http://x")
	env := strings.Join(envWithoutKeys(), "\n")
	if strings.Contains(env, "ags_x") || strings.Contains(env, "agp_x") || !strings.Contains(env, "ADMINGATE_URL=http://x") {
		t.Fatal("keys must not reach build commands; everything else must")
	}
}

func TestPushRegisters(t *testing.T) {
	var keys []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		keys = append(keys, r.URL.RawQuery+" "+r.Header.Get("X-Admingate-Service-Key"))
		w.Write([]byte(`{"permissions":0,"routes":0,"unused":[]}`))
	}))
	defer srv.Close()
	dir := t.TempDir()
	writeFiles(t, dir, map[string]string{"admingate.yaml": "version: 1\napp: orders\nname: Orders\n", "empty": "", "other": "ags_half"})
	file, keyFile := filepath.Join(dir, "admingate.yaml"), filepath.Join(dir, "service.key")
	for range 3 { // always the same command and key
		if err := push(file, srv.URL, "", keyFile); err != nil {
			t.Fatal(err)
		}
	}
	b, _ := os.ReadFile(keyFile)
	st, err := os.Stat(keyFile)
	if err != nil || !regexp.MustCompile(`^ags_[A-Za-z0-9_-]{43}$`).Match(b) || runtime.GOOS != "windows" && st.Mode().Perm() != 0o600 {
		t.Fatalf("key file: %v %v", st, err)
	}
	if want := "register=1 " + string(b); len(keys) != 3 || keys[0] != want || keys[1] != want || keys[2] != want {
		t.Fatalf("%d requests with differing keys", len(keys))
	}
	// First pushes at once agree on one key.
	shared := filepath.Join(dir, "shared.key")
	got := make([]string, 8)
	var wg sync.WaitGroup
	for i := range got {
		wg.Add(1)
		go func() { defer wg.Done(); got[i], _ = serviceKeyFrom(shared) }()
	}
	wg.Wait()
	if slices.Sort(got); got[0] == "" || got[0] != got[7] {
		t.Fatal("concurrent pushes use different keys")
	}
	// Nothing is sent if the key cannot be stored or the file holds something else.
	for _, f := range []string{filepath.Join(dir, "missing", "k"), filepath.Join(dir, "other"), filepath.Join(dir, "empty")} {
		if err := push(file, srv.URL, "ags_env", f); err == nil || len(keys) != 3 {
			t.Fatalf("%s: %v", f, err)
		}
	}
	// A key from the environment never registers: a typo must fail.
	if err := push(file, srv.URL, "ags_env", ""); err != nil || keys[3] != " ags_env" {
		t.Fatal(err, keys[3])
	}
	if err := push(file, srv.URL, "", ""); err == nil || !strings.Contains(err.Error(), "--service-key-file") {
		t.Fatal(err)
	}
}

func TestPublishEndToEnd(t *testing.T) {
	var reg map[string]any
	registerStatus, protocols, listed := 200, "[1]", false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/admingate-portal.json":
			w.Write([]byte(`{"name":"admingate-portal","version":"1.0.0","protocols":` + protocols + `}`))
		case "/api/v1/apps/register":
			if r.Header.Get("Authorization") != "Bearer agp_test" {
				w.WriteHeader(401)
				return
			}
			json.NewDecoder(r.Body).Decode(&reg)
			if registerStatus == 0 { // response lost: drop the connection
				conn, _, _ := w.(http.Hijacker).Hijack()
				conn.Close()
				return
			}
			w.WriteHeader(registerStatus)
			if registerStatus != 200 {
				w.Write([]byte(`{"error":"bad_request","message":"nope"}`))
				return
			}
			json.NewEncoder(w).Encode(map[string]any{"app": map[string]any{"entry": reg["entry"]}, "pruned": []string{"0.9.0", "../../etc"}})
		case "/api/v1/admin/apps/orders/versions":
			items := []map[string]any{{"version": "0.9.0"}}
			if listed {
				items = append(items, map[string]any{"version": reg["version"], "current": true})
			}
			json.NewEncoder(w).Encode(map[string]any{"items": items})
		default:
			w.WriteHeader(404)
		}
	}))
	defer srv.Close()

	dir := t.TempDir()
	root := filepath.Join(dir, "srv")
	writeFiles(t, dir, map[string]string{
		"admingate.config.ts": `export default {
  app: { code: 'orders', name: 'Orders', pages: [{ path: 'list', title: 'List', perm: 'order:view', menu: true }] },
  environments: { staging: { server: '` + srv.URL + `/api', apiBase: 'https://orders-api.example.com', upload: { type: 'dir', dir: 'srv' } } },
}`,
		"package.json":              `{"version":"1.2.3"}`,
		"dist/index.js":             "export default {}",
		"dist/assets/app.css":       "a{}",
		"dist/.vite/manifest.json":  `{"src/main.ts":{"file":"index.js","isEntry":true,"css":["assets/app.css"]}}`,
		"srv/orders/0.9.0/index.js": "old",
	})
	t.Setenv("ADMINGATE_PUBLISH_KEY", "agp_test")
	cfg := filepath.Join(dir, "admingate.config.ts")
	if err := run([]string{"publish", "--env", "staging", "--config", cfg, "--skip-build"}); err != nil {
		t.Fatal(err)
	}
	ver, _ := reg["version"].(string)
	if !versionRe.MatchString(ver) || reg["entry"] != "/apps/orders/"+ver+"/index.js" ||
		reg["styles"].([]any)[0] != "/apps/orders/"+ver+"/assets/app.css" || reg["protocol"] != 1.0 ||
		reg["api_base"] != "https://orders-api.example.com" || reg["pages"].([]any)[0].(map[string]any)["perm"] != "order:view" {
		t.Fatalf("register body %v", reg)
	}
	if _, err := os.Stat(filepath.Join(root, "orders", ver, "index.js")); err != nil {
		t.Fatal("new version not uploaded")
	}
	if _, err := os.Stat(filepath.Join(root, "orders/0.9.0")); !os.IsNotExist(err) {
		t.Fatal("pruned version not deleted")
	}

	// Failed register removes the upload so the next run can retry.
	os.RemoveAll(filepath.Join(root, "orders"))
	registerStatus = 400
	err := run([]string{"publish", "--env", "staging", "--config", cfg, "--skip-build"})
	if err == nil || !strings.Contains(err.Error(), "HTTP 400 bad_request: nope") {
		t.Fatalf("got %v", err)
	}
	if entries, _ := os.ReadDir(filepath.Join(root, "orders")); len(entries) != 0 {
		t.Fatalf("upload not cleaned after failed register: %v", entries)
	}

	// 5xx / lost response: never delete (the register may have committed); ask the server.
	uploaded := func() bool {
		v, _ := reg["version"].(string)
		_, err := os.Stat(filepath.Join(root, "orders", v, "index.js"))
		return err == nil
	}
	for _, tc := range []struct {
		status  int
		listed  bool
		wantErr string
	}{
		{502, false, "left in place"},
		{0, false, "left in place"},
		{502, true, ""},
		{0, true, ""},
	} {
		os.RemoveAll(filepath.Join(root, "orders"))
		registerStatus, listed = tc.status, tc.listed
		err := run([]string{"publish", "--env", "staging", "--config", cfg, "--skip-build"})
		if (tc.wantErr == "" && err != nil) || (tc.wantErr != "" && (err == nil || !strings.Contains(err.Error(), tc.wantErr))) {
			t.Fatalf("register %d listed=%v: got %v", tc.status, tc.listed, err)
		}
		if !uploaded() {
			t.Fatalf("register %d listed=%v: uploaded files were deleted", tc.status, tc.listed)
		}
	}
	registerStatus = 200

	protocols = "[2]"
	if err := run([]string{"publish", "--env", "staging", "--config", cfg, "--skip-build"}); err == nil || !strings.Contains(err.Error(), "needs protocol 1") {
		t.Fatalf("unsupported portal: %v", err)
	}
	if err := run([]string{"publish", "--env", "prod", "--config", cfg, "--skip-build"}); err == nil || !strings.Contains(err.Error(), "available: staging") {
		t.Fatalf("unknown env: %v", err)
	}
	if err := run([]string{"rollback", "--env", "staging", "--config", cfg}); err == nil || !strings.Contains(err.Error(), "wrong number of arguments") {
		t.Fatalf("rollback without version: %v", err)
	}
}

func TestSecureURLAndSSHHost(t *testing.T) {
	for u, ok := range map[string]bool{
		"https://admin.example.com/api": true,
		"http://localhost:8080/api":     true,
		"http://127.0.0.1:8080":         true,
		"http://[::1]:8080":             true,
		"http://admin.example.com/api":  false,
		"http://localhost.evil.com":     false,
		"ftp://localhost":               false,
		"admin.example.com":             false,
	} {
		if _, err := secureURL("server", u, false); (err == nil) != ok {
			t.Errorf("%s: %v", u, err)
		}
	}
	err := run([]string{"versions", "--env", "staging", "--config", writeConfig(t, "http://admin.example.com/api", "")})
	if err == nil || !strings.Contains(err.Error(), "must use https") {
		t.Fatalf("plain http server: %v", err)
	}
	err = run([]string{"versions", "--env", "staging", "--config", writeConfig(t, "https://admin.example.com/api", "portal: 'http://admin.example.com',")})
	if err == nil || !strings.Contains(err.Error(), `portal "http://admin.example.com" must use https`) {
		t.Fatalf("plain http portal: %v", err)
	}
	if ok, err := secureURL("server", "http://admingate-web/api", true); ok || err != nil {
		t.Fatalf("insecure http: %v %v", ok, err)
	}
	if _, err := secureURL("server", "ftp://admingate-web", true); err == nil {
		t.Fatal("insecure must still require http(s)")
	}

	// insecure: true lets a docker-network URL through (with a warning) and reaches the server.
	var hit bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hit = true
		w.Write([]byte(`{"items":[]}`))
	}))
	defer srv.Close()
	t.Setenv("ADMINGATE_PUBLISH_KEY", "agp_test")
	nonLoopback := strings.Replace(srv.URL, "127.0.0.1", "admingate-web.localtest", 1)
	client.Transport = &http.Transport{DialContext: func(ctx context.Context, n, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, n, srv.Listener.Addr().String())
	}}
	defer func() { client.Transport = nil }()
	if err := run([]string{"versions", "--env", "staging", "--config", writeConfig(t, nonLoopback+"/api", "insecure: true,")}); err != nil || !hit {
		t.Fatalf("insecure environment: %v (hit=%v)", err, hit)
	}
	if _, err := newUploader(uploadConfig{Type: "ssh", Host: "-oProxyCommand=touch /tmp/x", Dir: "/srv"}, ""); err == nil {
		t.Fatal("ssh host starting with '-' must be rejected")
	}
}

func writeConfig(t *testing.T, server, extra string) string {
	dir := t.TempDir()
	writeFiles(t, dir, map[string]string{"admingate.config.ts": `export default { app: { code: 'orders', name: 'Orders', pages: [] },
  environments: { staging: { server: '` + server + `', ` + extra + ` upload: { type: 'dir', dir: 'srv' } } } }`})
	return filepath.Join(dir, "admingate.config.ts")
}
