package main

import (
	"archive/tar"
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// uploader stores a build under <root>/<dst> (dst = "<code>/<version>") and deletes it again.
type uploader interface {
	// put copies every file of src to dst; it fails if dst already exists.
	put(src, dst string) error
	remove(dst string) error
}

func newUploader(u uploadConfig, cfgDir string) (uploader, error) {
	switch u.Type {
	case "dir":
		if u.Dir == "" {
			return nil, errors.New(`upload type "dir" needs dir`)
		}
		if !filepath.IsAbs(u.Dir) {
			u.Dir = filepath.Join(cfgDir, u.Dir)
		}
		return dirUploader{u.Dir}, nil
	case "ssh":
		if u.Host == "" || u.Dir == "" {
			return nil, errors.New(`upload type "ssh" needs host and dir`)
		}
		if strings.HasPrefix(u.Host, "-") {
			return nil, fmt.Errorf("ssh host %q must not start with '-'", u.Host)
		}
		return sshUploader{u.Host, u.Dir}, nil
	case "s3":
		s := &s3Uploader{u: u, key: os.Getenv("AWS_ACCESS_KEY_ID"), secret: os.Getenv("AWS_SECRET_ACCESS_KEY"), token: os.Getenv("AWS_SESSION_TOKEN")}
		if u.Bucket == "" || u.Region == "" {
			return nil, errors.New(`upload type "s3" needs bucket and region`)
		}
		if s.key == "" || s.secret == "" {
			return nil, errors.New("s3 upload needs AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY")
		}
		return s, nil
	}
	return nil, fmt.Errorf(`unknown upload type %q (use "dir", "ssh" or "s3")`, u.Type)
}

const errExists = "%s already exists; refusing to overwrite a published version (commit or bump the version)"

// walkFiles calls fn for every regular file under src, skipping dot-files and dot-directories
// (such as .vite). rel uses forward slashes.
func walkFiles(src string, fn func(rel, file string) error) error {
	return filepath.WalkDir(src, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if p != src && strings.HasPrefix(d.Name(), ".") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() {
			return nil
		}
		rel, _ := filepath.Rel(src, p)
		return fn(filepath.ToSlash(rel), p)
	})
}

type dirUploader struct{ root string }

func (d dirUploader) put(src, dst string) error {
	target := filepath.Join(d.root, filepath.FromSlash(dst))
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return err
	}
	if err := os.Mkdir(target, 0o755); err != nil {
		if os.IsExist(err) {
			return fmt.Errorf(errExists, target)
		}
		return err
	}
	return walkFiles(src, func(rel, file string) error {
		b, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		t := filepath.Join(target, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(t), 0o755); err != nil {
			return err
		}
		return os.WriteFile(t, b, 0o644)
	})
}

func (d dirUploader) remove(dst string) error {
	return os.RemoveAll(filepath.Join(d.root, filepath.FromSlash(dst)))
}

// sshUploader runs the system ssh binary, so ~/.ssh/config host aliases and agents work.
type sshUploader struct{ host, root string }

func shq(s string) string { return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'" }

// errSSHExists is the remote script's exit code when the version directory already exists.
const errSSHExists = 17

func (s sshUploader) put(src, dst string) error {
	t := path.Join(s.root, dst)
	script := fmt.Sprintf("set -e; if [ -e %[1]s ]; then exit %[2]d; fi; mkdir -p %[3]s; mkdir %[1]s; tar -xf - -C %[1]s",
		shq(t), errSSHExists, shq(path.Dir(t)))
	pr, pw := io.Pipe()
	go func() { pw.CloseWithError(writeTar(pw, src)) }()
	err := s.ssh(script, pr)
	pr.Close()
	var ee *exec.ExitError
	if errors.As(err, &ee) && ee.ExitCode() == errSSHExists {
		return fmt.Errorf(errExists, s.host+":"+t)
	}
	return err
}

func (s sshUploader) remove(dst string) error {
	return s.ssh("rm -rf -- "+shq(path.Join(s.root, dst)), nil)
}

// ssh runs script on the host; a failure carries the remote stderr (ssh's own errors included).
func (s sshUploader) ssh(script string, stdin io.Reader) error {
	var stderr bytes.Buffer
	cmd := exec.Command("ssh", "--", s.host, script)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = stdin, os.Stderr, &stderr
	if err := cmd.Run(); err != nil {
		if msg := strings.TrimSpace(stderr.String()); msg != "" {
			return fmt.Errorf("ssh %s: %w: %s", s.host, err, msg)
		}
		return fmt.Errorf("ssh %s: %w", s.host, err)
	}
	return nil
}

func writeTar(w io.Writer, src string) error {
	tw := tar.NewWriter(w)
	err := walkFiles(src, func(rel, file string) error {
		b, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		if err := tw.WriteHeader(&tar.Header{Name: rel, Mode: 0o644, Size: int64(len(b)), ModTime: time.Now(), Typeflag: tar.TypeReg}); err != nil {
			return err
		}
		_, err = tw.Write(b)
		return err
	})
	if err != nil {
		return err
	}
	return tw.Close()
}

// s3Uploader talks to S3 or an S3-compatible store with hand-written SigV4.
// Without endpoint: AWS virtual-hosted style. With endpoint: path style (<endpoint>/<bucket>/<key>).
type s3Uploader struct {
	u                  uploadConfig
	key, secret, token string
}

var extraTypes = map[string]string{".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8", ".map": "application/json", ".woff2": "font/woff2", ".woff": "font/woff",
	".ttf": "font/ttf", ".svg": "image/svg+xml", ".json": "application/json", ".html": "text/html; charset=utf-8"}

func contentType(name string) string {
	ext := strings.ToLower(path.Ext(name))
	if t, ok := extraTypes[ext]; ok {
		return t
	}
	if t := mime.TypeByExtension(ext); t != "" {
		return t
	}
	return "application/octet-stream"
}

func (s *s3Uploader) objectKey(dst string) string {
	if p := strings.Trim(s.u.Prefix, "/"); p != "" {
		return p + "/" + dst
	}
	return dst
}

func (s *s3Uploader) put(src, dst string) error {
	prefix := s.objectKey(dst) + "/"
	keys, err := s.list(prefix, 1)
	if err != nil {
		return err
	}
	if len(keys) > 0 {
		return fmt.Errorf(errExists, "s3://"+s.u.Bucket+"/"+prefix)
	}
	return walkFiles(src, func(rel, file string) error {
		b, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		h := http.Header{"Content-Type": {contentType(rel)}, "Cache-Control": {"public, max-age=31536000, immutable"}}
		_, err = s.do("PUT", prefix+rel, nil, h, b)
		return err
	})
}

func (s *s3Uploader) remove(dst string) error {
	keys, err := s.list(s.objectKey(dst)+"/", 0)
	if err != nil {
		return err
	}
	for _, k := range keys {
		if _, err := s.do("DELETE", k, nil, nil, nil); err != nil {
			return err
		}
	}
	return nil
}

// list returns keys under prefix (all of them when max is 0), following continuation tokens.
func (s *s3Uploader) list(prefix string, max int) ([]string, error) {
	var keys []string
	token := ""
	for {
		q := url.Values{"list-type": {"2"}, "prefix": {prefix}}
		if max > 0 {
			q.Set("max-keys", fmt.Sprint(max))
		}
		if token != "" {
			q.Set("continuation-token", token)
		}
		b, err := s.do("GET", "", q, nil, nil)
		if err != nil {
			return nil, err
		}
		var res struct {
			IsTruncated           bool
			NextContinuationToken string
			Contents              []struct{ Key string }
		}
		if err := xml.Unmarshal(b, &res); err != nil {
			return nil, fmt.Errorf("s3 list: %w", err)
		}
		for _, c := range res.Contents {
			keys = append(keys, c.Key)
		}
		if !res.IsTruncated || max > 0 || res.NextContinuationToken == "" {
			return keys, nil
		}
		token = res.NextContinuationToken
	}
}

func (s *s3Uploader) do(method, key string, q url.Values, h http.Header, body []byte) ([]byte, error) {
	base := "https://" + s.u.Bucket + ".s3." + s.u.Region + ".amazonaws.com"
	if s.u.Endpoint != "" {
		base = strings.TrimRight(s.u.Endpoint, "/") + "/" + s.u.Bucket
	}
	var p strings.Builder
	for _, seg := range strings.Split(key, "/") {
		p.WriteString("/" + uriEncode(seg))
	}
	req, err := http.NewRequest(method, base+p.String()+"?"+q.Encode(), bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	for k, v := range h {
		req.Header[k] = v
	}
	sum := sha256.Sum256(body)
	req.Header.Set("X-Amz-Content-Sha256", hex.EncodeToString(sum[:]))
	if s.token != "" {
		req.Header.Set("X-Amz-Security-Token", s.token)
	}
	signV4(req, s.key, s.secret, s.u.Region, "s3", hex.EncodeToString(sum[:]), time.Now())
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("s3 %s %s: HTTP %d: %s", method, key, resp.StatusCode, strings.TrimSpace(string(b[:min(len(b), 300)])))
	}
	return b, nil
}

// uriEncode is AWS's UriEncode: everything except A-Z a-z 0-9 - . _ ~ is percent-encoded.
func uriEncode(s string) string {
	return strings.ReplaceAll(url.QueryEscape(s), "+", "%20")
}

func hmacSHA256(key []byte, data string) []byte {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(data))
	return m.Sum(nil)
}

// signV4 adds X-Amz-Date and Authorization (AWS Signature Version 4) to req, signing
// host and every header already set. It rewrites the query string into canonical form.
func signV4(req *http.Request, accessKey, secret, region, service, payloadHash string, now time.Time) {
	amzDate := now.UTC().Format("20060102T150405Z")
	day := amzDate[:8]
	req.Header.Set("X-Amz-Date", amzDate)

	q := req.URL.Query()
	var qs []string
	for k, vs := range q {
		for _, v := range vs {
			qs = append(qs, uriEncode(k)+"="+uriEncode(v))
		}
	}
	sort.Strings(qs)
	req.URL.RawQuery = strings.Join(qs, "&")

	host := req.Host
	if host == "" {
		host = req.URL.Host
	}
	hdr := map[string]string{"host": host}
	for k, vs := range req.Header {
		for i := range vs {
			vs[i] = strings.Join(strings.Fields(vs[i]), " ")
		}
		hdr[strings.ToLower(k)] = strings.Join(vs, ",")
	}
	names := make([]string, 0, len(hdr))
	for k := range hdr {
		names = append(names, k)
	}
	sort.Strings(names)
	var canon strings.Builder
	for _, n := range names {
		canon.WriteString(n + ":" + hdr[n] + "\n")
	}
	signed := strings.Join(names, ";")

	uri := req.URL.EscapedPath()
	if uri == "" {
		uri = "/"
	}
	creq := strings.Join([]string{req.Method, uri, req.URL.RawQuery, canon.String(), signed, payloadHash}, "\n")
	sum := sha256.Sum256([]byte(creq))
	scope := day + "/" + region + "/" + service + "/aws4_request"
	sts := "AWS4-HMAC-SHA256\n" + amzDate + "\n" + scope + "\n" + hex.EncodeToString(sum[:])
	k := hmacSHA256([]byte("AWS4"+secret), day)
	k = hmacSHA256(k, region)
	k = hmacSHA256(k, service)
	k = hmacSHA256(k, "aws4_request")
	req.Header.Set("Authorization", fmt.Sprintf("AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		accessKey, scope, signed, hex.EncodeToString(hmacSHA256(k, sts))))
}
