package main

import (
	"fmt"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// metrics is a hand-written Prometheus text exposition of the §6.4 series.
type metrics struct {
	mu       sync.Mutex
	counters map[string]map[string]uint64 // name -> rendered labels -> value
	buckets  []float64
	hist     []uint64 // cumulative counts are computed at render time
	histSum  float64
	histN    uint64
}

var counterNames = []string{
	"admingate_authz_total", "admingate_token_cache_total", "admingate_login_total",
	"admingate_publish_total", "admingate_http_requests_total",
}

func newMetrics() *metrics {
	m := &metrics{counters: map[string]map[string]uint64{},
		buckets: []float64{.0005, .001, .0025, .005, .01, .025, .05, .1, .25, .5, 1}}
	m.hist = make([]uint64, len(m.buckets))
	for _, n := range counterNames {
		m.counters[n] = map[string]uint64{}
	}
	return m
}

// inc increments a counter; kv are label name/value pairs.
func (m *metrics) inc(name string, kv ...string) {
	var b strings.Builder
	for i := 0; i+1 < len(kv); i += 2 {
		if i > 0 {
			b.WriteByte(',')
		}
		b.WriteString(kv[i] + "=" + strconv.Quote(kv[i+1]))
	}
	m.mu.Lock()
	m.counters[name][b.String()]++
	m.mu.Unlock()
}

func (m *metrics) observeAuthz(d time.Duration) {
	s := d.Seconds()
	m.mu.Lock()
	for i, ub := range m.buckets {
		if s <= ub {
			m.hist[i]++
			break
		}
	}
	m.histSum += s
	m.histN++
	m.mu.Unlock()
}

func (m *metrics) write(w io.Writer) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, name := range counterNames {
		fmt.Fprintf(w, "# TYPE %s counter\n", name)
		labels := make([]string, 0, len(m.counters[name]))
		for l := range m.counters[name] {
			labels = append(labels, l)
		}
		sort.Strings(labels)
		for _, l := range labels {
			fmt.Fprintf(w, "%s{%s} %d\n", name, l, m.counters[name][l])
		}
	}
	const h = "admingate_authz_duration_seconds"
	fmt.Fprintf(w, "# TYPE %s histogram\n", h)
	var cum uint64
	for i, ub := range m.buckets {
		cum += m.hist[i]
		fmt.Fprintf(w, "%s_bucket{le=\"%g\"} %d\n", h, ub, cum)
	}
	fmt.Fprintf(w, "%s_bucket{le=\"+Inf\"} %d\n%s_sum %g\n%s_count %d\n", h, m.histN, h, m.histSum, h, m.histN)
}

func (m *metrics) handler(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	m.write(w)
}
