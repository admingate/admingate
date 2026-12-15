# authz load test results

Targets (design, "before 1.0"): cache hit p99 < 2 ms, cache miss p99 < 20 ms, ≥ 3000 authz/s per instance.

Measured 2026-12-15 on an Apple M1 Max laptop (10 cores, 32 GB). Docker Desktop VM limited to
3 CPUs / 8 GB, shared by PostgreSQL, the server and (in-network runs) the load generator.
One server instance, the try-out stack of `deploy/docker-compose.yml` (started by `E2E_KEEP=1 scripts/e2e.sh`).
Request: `GET /internal/v1/authz?app=orders` for `GET /admin/orders`, viewer admin, 200 every time.
Miss = a token never seen before on every request (HMAC verify + session/permission query).
10 s per case, no errors in any run.

## Over the network (`scripts/bench.sh`)

| Where the load generator runs | Conns | Case | req/s | p50 | p90 | p99 |
| --- | --- | --- | --- | --- | --- | --- |
| container on the compose network (`BENCH_NETWORK`) | 4 | hit | 24 404 | 0.12 ms | 0.25 ms | 0.86 ms |
| container on the compose network | 4 | miss | 9 190 | 0.38 ms | 0.65 ms | 1.45 ms |
| container on the compose network | 32 | hit | 34 523 | 0.63 ms | 1.98 ms | 5.01 ms |
| container on the compose network | 32 | miss | 9 708 | 3.10 ms | 4.33 ms | 7.69 ms |
| macOS host, through Docker Desktop port forwarding | 4 | hit | 8 099 | 0.47 ms | 0.59 ms | 1.05 ms |
| macOS host, through Docker Desktop port forwarding | 4 | miss | 5 304 | 0.71 ms | 0.94 ms | 1.73 ms |
| macOS host, through Docker Desktop port forwarding | 32 | hit | 20 008 | 1.36 ms | 2.73 ms | 5.02 ms |
| macOS host, through Docker Desktop port forwarding | 32 | miss | 7 146 | 4.30 ms | 5.67 ms | 8.52 ms |

At 4 connections (well below saturation, the realistic gateway case) every p99 is under the
2 ms target, misses included; throughput is above 3000/s in every row. At 32 connections the
3 CPUs are saturated (load generator + server + PostgreSQL on the same VM), so p99 there
measures queueing, not the added latency per request.

## In-process (`go test -run x -bench BenchmarkAuthz -benchtime 2s ./server`)

Same machine, PostgreSQL in Docker, handler called without network:

| Case | authz/s | p99 |
| --- | --- | --- |
| cache-hit | 251 197 | 0.29 ms |
| cache-miss | 13 670 | 1.95 ms |
