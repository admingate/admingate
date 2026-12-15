package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"text/tabwriter"
	"time"
)

func publish(c *config, env environment, skipBuild bool, outDir string) error {
	code := c.App.Code
	portal := strings.TrimRight(env.Portal, "/")
	if portal == "" {
		u, err := url.Parse(env.Server)
		if err != nil || u.Host == "" {
			return fmt.Errorf("server %q is not an absolute URL", env.Server)
		}
		portal = u.Scheme + "://" + u.Host
	}
	if err := secureURL("portal", portal); err != nil {
		return err
	}
	var info struct{ Protocols []int }
	if err := callJSON("GET", portal+"/adminhub-portal.json", nil, nil, &info); err != nil {
		return fmt.Errorf("checking the portal (set portal: in the environment if it is not at the server's origin): %w", err)
	}
	if !slices.Contains(info.Protocols, 1) {
		return fmt.Errorf("the portal at %s supports sub-app protocols %v, this app needs protocol 1; upgrade the portal", portal, info.Protocols)
	}
	up, err := newUploader(env.Upload, c.dir)
	if err != nil {
		return err
	}
	auth, err := credentials(env.Server)
	if err != nil {
		return err
	}

	if !skipBuild {
		fmt.Println("> " + c.Build)
		sh := exec.Command("sh", "-c", c.Build)
		if runtime.GOOS == "windows" {
			sh = exec.Command("cmd", "/C", c.Build)
		}
		sh.Dir, sh.Stdout, sh.Stderr = c.dir, os.Stdout, os.Stderr
		if err := sh.Run(); err != nil {
			return fmt.Errorf("build command %q failed: %w", c.Build, err)
		}
	}
	if outDir == "" {
		outDir = c.OutDir
	}
	if !filepath.IsAbs(outDir) {
		outDir = filepath.Join(c.dir, outDir)
	}
	entry, styles, err := viteEntry(outDir)
	if err != nil {
		return err
	}
	ver := appVersion(c.dir)
	if !versionRe.MatchString(ver) {
		return fmt.Errorf("version %q (from package.json + git) must match %s", ver, versionRe)
	}
	dst := code + "/" + ver
	base := "/apps/" + dst + "/"
	for i := range styles {
		styles[i] = base + styles[i]
	}

	fmt.Printf("Uploading %s to %s\n", outDir, dst)
	if err := up.put(outDir, dst); err != nil {
		return err
	}
	pages := c.App.Pages
	if pages == nil {
		pages = []page{}
	}
	reg := map[string]any{
		"code": code, "name": c.App.Name, "version": ver, "entry": base + entry, "styles": styles,
		"protocol": 1, "api_base": env.APIBase, "pages": pages,
	}
	var res struct {
		App    struct{ Entry string }
		Pruned []string
	}
	if err := callJSON("POST", env.Server+"/v1/apps/register", auth, reg, &res); err != nil {
		he := (*httpError)(nil)
		switch {
		case errors.As(err, &he) && he.status/100 == 4 && he.status != http.StatusConflict:
			// Explicitly rejected: nothing points at the files, remove them so a retry can upload again.
			if rerr := up.remove(dst); rerr != nil {
				fmt.Fprintf(os.Stderr, "warning: could not delete uploaded files of %s: %v\n", dst, rerr)
			}
			return fmt.Errorf("registering %s %s: %w", code, ver, err)
		case errors.As(err, &he) && he.status == http.StatusConflict:
			// That version is already registered, so the files belong to it; keep them.
			return fmt.Errorf("registering %s %s: %w", code, ver, err)
		}
		// Network error or 5xx: the register may have committed with the response lost.
		// Never delete files a live version may use; ask the server what it has.
		items, lerr := listVersions(c, env, auth)
		if lerr != nil || !slices.ContainsFunc(items, func(v versionItem) bool { return v.Version == ver }) {
			return fmt.Errorf("registering %s %s: %w\nThe uploaded files were left in place at %s. Run `adminhub versions --env <env>`: "+
				"if %s is listed, the publish succeeded; if not, delete %s from the upload target and publish again", code, ver, err, dst, ver, dst)
		}
		fmt.Fprintf(os.Stderr, "warning: the register response was lost (%v), but the server lists %s; files of pruned versions (if any) were not deleted\n", err, ver)
		fmt.Printf("Published %s %s\n", code, ver)
		return nil
	}
	for _, v := range res.Pruned {
		if !versionRe.MatchString(v) { // never build a delete path from an unexpected value
			fmt.Fprintf(os.Stderr, "warning: ignoring invalid pruned version %q\n", v)
			continue
		}
		if err := up.remove(code + "/" + v); err != nil {
			fmt.Fprintf(os.Stderr, "warning: could not delete files of pruned version %s: %v\n", v, err)
		} else {
			fmt.Printf("Deleted pruned version %s\n", v)
		}
	}
	fmt.Printf("Published %s %s\nEntry: %s\n", code, ver, res.App.Entry)
	return nil
}

func rollback(c *config, env environment, ver string) error {
	auth, err := credentials(env.Server)
	if err != nil {
		return err
	}
	var app struct{ Version, Entry string }
	if err := callJSON("POST", env.Server+"/v1/apps/rollback", auth, map[string]string{"code": c.App.Code, "version": ver}, &app); err != nil {
		return err
	}
	fmt.Printf("%s is now at %s\nEntry: %s\n", c.App.Code, app.Version, app.Entry)
	return nil
}

type versionItem struct {
	Version     string `json:"version"`
	PublishedBy string `json:"published_by"`
	CreatedAt   string `json:"created_at"`
	Current     bool   `json:"current"`
}

func listVersions(c *config, env environment, auth http.Header) ([]versionItem, error) {
	var res struct{ Items []versionItem }
	err := callJSON("GET", env.Server+"/v1/admin/apps/"+c.App.Code+"/versions", auth, nil, &res)
	return res.Items, err
}

func versions(c *config, env environment) error {
	auth, err := credentials(env.Server)
	if err != nil {
		return err
	}
	items, err := listVersions(c, env, auth)
	if err != nil {
		return err
	}
	w := tabwriter.NewWriter(os.Stdout, 0, 0, 2, ' ', 0)
	fmt.Fprintln(w, "VERSION\tCURRENT\tPUBLISHED BY\tCREATED AT")
	for _, v := range items {
		cur := ""
		if v.Current {
			cur = "*"
		}
		fmt.Fprintf(w, "%s\t%s\t%s\t%s\n", v.Version, cur, v.PublishedBy, v.CreatedAt)
	}
	return w.Flush()
}

// credentials returns the Authorization header: $ADMINHUB_PUBLISH_KEY, or a fresh access
// token from a username/password typed on the terminal. Nothing is written to disk.
func credentials(server string) (http.Header, error) {
	if k := os.Getenv("ADMINHUB_PUBLISH_KEY"); k != "" {
		return http.Header{"Authorization": {"Bearer " + k}}, nil
	}
	tty, err := os.OpenFile("/dev/tty", os.O_RDWR, 0)
	if err != nil {
		return nil, errors.New("ADMINHUB_PUBLISH_KEY is not set and there is no terminal to ask for a username and password")
	}
	defer tty.Close()
	in := bufio.NewReader(tty)
	fmt.Fprint(tty, "AdminHub username: ")
	user, _ := in.ReadString('\n')
	fmt.Fprint(tty, "Password: ")
	stty := func(arg string) {
		cmd := exec.Command("stty", arg)
		cmd.Stdin = tty
		cmd.Run()
	}
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt)
	go func() {
		if _, ok := <-sig; ok { // restore echo if interrupted while typing the password
			stty("echo")
			os.Exit(130)
		}
	}()
	stty("-echo")
	pass, _ := in.ReadString('\n')
	stty("echo")
	signal.Stop(sig)
	close(sig)
	fmt.Fprintln(tty)

	var res struct {
		AccessToken string `json:"access_token"`
	}
	err = callJSON("POST", server+"/v1/auth/login", nil,
		map[string]string{"username": strings.TrimSpace(user), "password": strings.TrimRight(pass, "\r\n")}, &res)
	if err != nil {
		return nil, fmt.Errorf("login failed: %w", err)
	}
	return http.Header{"Authorization": {"Bearer " + res.AccessToken}}, nil
}

// viteEntry reads <dir>/.vite/manifest.json and returns the entry file and every CSS
// file it needs (its own and that of statically imported chunks), relative to dir.
func viteEntry(dir string) (string, []string, error) {
	file := filepath.Join(dir, ".vite", "manifest.json")
	b, err := os.ReadFile(file)
	if err != nil {
		return "", nil, fmt.Errorf("reading the Vite manifest: %w (set build.manifest: true in vite.config)", err)
	}
	var m map[string]struct {
		File    string
		IsEntry bool
		CSS     []string
		Imports []string
	}
	if err := json.Unmarshal(b, &m); err != nil {
		return "", nil, fmt.Errorf("%s: %w", file, err)
	}
	var entries []string
	for k, c := range m {
		if c.IsEntry {
			entries = append(entries, k)
		}
	}
	if len(entries) != 1 {
		return "", nil, fmt.Errorf("%s: expected exactly one entry (isEntry: true), found %d", file, len(entries))
	}
	styles := []string{}
	seen := map[string]bool{}
	var visit func(string)
	visit = func(k string) {
		if seen[k] {
			return
		}
		seen[k] = true
		for _, css := range m[k].CSS {
			if !slices.Contains(styles, css) {
				styles = append(styles, css)
			}
		}
		for _, imp := range m[k].Imports {
			visit(imp)
		}
	}
	visit(entries[0])
	return m[entries[0]].File, styles, nil
}

// appVersion is "<package.json version>-<git short sha>", or a UTC timestamp outside git.
func appVersion(dir string) string {
	sha, err := exec.Command("git", "-C", dir, "rev-parse", "--short", "HEAD").Output()
	if err != nil {
		return time.Now().UTC().Format("20060102150405")
	}
	var pkg struct{ Version string }
	if b, err := os.ReadFile(filepath.Join(dir, "package.json")); err == nil {
		json.Unmarshal(b, &pkg)
	}
	if pkg.Version == "" {
		pkg.Version = "0.0.0"
	}
	return pkg.Version + "-" + strings.TrimSpace(string(sha))
}
