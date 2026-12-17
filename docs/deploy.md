# Deploy

[中文](zh/deploy.md)

You need one AdminGate container (or binary), a PostgreSQL (14 or later) and a reverse proxy with HTTPS.

```bash
docker run -d --name admingate -p 127.0.0.1:8080:8080 \
  -e ADMINGATE_DATABASE_URL='postgres://admingate:password@db:5432/admingate' \
  -e ADMINGATE_TRUST_PROXY=true \
  ghcr.io/admingate/admingate:<version>

docker exec admingate admingate init-admin --username admin   # the first top-level admin; the password is shown once
```

The tables are created on the first start. Run `init-admin` again to reset the forgotten password of a top-level admin.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `ADMINGATE_DATABASE_URL` | required | The PostgreSQL to use |
| `ADMINGATE_DB_SCHEMA` | `admingate` | The schema of the tables, so a database can be shared |
| `ADMINGATE_LISTEN` | `:8080` | Where to listen |
| `ADMINGATE_TITLE` | `AdminGate` | The name on the sign-in page and in the top bar |
| `ADMINGATE_SESSION_TTL` | `168h` | How long a sign-in lasts at most |
| `ADMINGATE_SESSION_IDLE` | `24h` | How long it lasts without being used. The shell left open does not count as use; pages that refresh their data by themselves do |
| `ADMINGATE_TRUST_PROXY` | `false` | `true` behind a reverse proxy of your own: visitors are told apart by the `X-Forwarded-For` it writes. Leave it off without one, or visitors can make up an address and evade the sign-in limits |
| `ADMINGATE_COOKIE_SECURE` | `true` | `false` only to try it on your machine over `http://` |

## Reverse proxy

Browsers need only the address of AdminGate. The frontends and backends of the systems stay on the internal network. For nginx:

```nginx
server {
  listen 443 ssl;
  server_name admin.example.com;
  # ssl_certificate …

  client_max_body_size 100m;          # as large as the uploads of your systems

  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header Upgrade $http_upgrade;      # WebSocket
    proxy_set_header Connection $http_connection;
    proxy_buffering off;                         # event streams
    proxy_read_timeout 1h;
  }
}
```

- Backends check the signature, so reaching one directly leads nowhere. **The files of a frontend, and a backend that does not check, have no such protection**: keep the systems on the internal network.
- AdminGate does not speak HTTPS itself. Do not expose it to the internet directly.
- If signing in says that the browser did not keep it, the page was opened over `http://`.

## Running it

- **Several copies** may share one database; no sticky sessions needed. The sign-in limits count per copy.
- **Checks**: `/healthz` says the process is alive, `/readyz` that the database answers too. Logs are JSON on standard output.
- **Upgrade** by starting the new version. The tables are migrated, forward only, so back up the database first.
- **Back up** the database and nothing else. The signing key is in it: treat the backup as a secret.
- **When AdminGate is down** no system can be entered, as it is the only way in. Run two copies if that matters.
