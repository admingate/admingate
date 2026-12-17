# 部署

[English](../deploy.md)

需要：一个 AdminGate 容器（或程序）、一个 PostgreSQL（14 以上）、一个带 HTTPS 的反向代理。

```bash
docker run -d --name admingate -p 127.0.0.1:8080:8080 \
  -e ADMINGATE_DATABASE_URL='postgres://admingate:密码@数据库:5432/admingate' \
  -e ADMINGATE_TRUST_PROXY=true \
  ghcr.io/admingate/admingate:<版本>

docker exec admingate admingate init-admin --username admin   # 建第一个顶层管理员，密码只显示一次
```

表会在第一次启动时自动创建。忘记顶层管理员的密码时，再运行一次 `init-admin` 就会重置。

## 配置

| 环境变量 | 默认 | 说明 |
| --- | --- | --- |
| `ADMINGATE_DATABASE_URL` | 必填 | PostgreSQL 地址 |
| `ADMINGATE_DB_SCHEMA` | `admingate` | 表所在的 schema，可以和别的程序共用一个库 |
| `ADMINGATE_LISTEN` | `:8080` | 监听地址 |
| `ADMINGATE_TITLE` | `AdminGate` | 登录页和顶栏上的名字 |
| `ADMINGATE_SESSION_TTL` | `168h` | 登录最长有效时间 |
| `ADMINGATE_SESSION_IDLE` | `24h` | 多久没有使用就要重新登录。只是开着外壳不算使用；系统的页面自己定时刷新数据算 |
| `ADMINGATE_TRUST_PROXY` | `false` | 前面有自己的反向代理时设为 `true`，用它写的 `X-Forwarded-For` 认出来访者。没有代理时不要开，否则来访者可以伪造地址绕过登录限速 |
| `ADMINGATE_COOKIE_SECURE` | `true` | 只有用 `http://` 在本机试用时才设为 `false` |

## 反向代理

浏览器只需要访问 AdminGate 一个地址，各系统的前后端放在内网。nginx：

```nginx
server {
  listen 443 ssl;
  server_name admin.example.com;
  # ssl_certificate …

  client_max_body_size 100m;          # 按各系统上传文件的大小来定

  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header Upgrade $http_upgrade;      # WebSocket
    proxy_set_header Connection $http_connection;
    proxy_buffering off;                         # 实时推送
    proxy_read_timeout 1h;
  }
}
```

- 后端会核对签名，别人直接访问到它也进不去。但**前端文件和没有核对身份的后端没有这层保护**，所以各系统仍然应该只对内网开放。
- AdminGate 本身不终止 HTTPS，不要直接暴露到公网。
- 登录时提示“浏览器没有保存登录状态”，是因为用 `http://` 打开了。

## 运行

- **多份**：可以同时运行任意多份，共用一个数据库，不需要会话保持。登录限速按每份分别计算。
- **检查**：`/healthz` 表示程序活着，`/readyz` 表示数据库也连得上。日志是 JSON，写到标准输出。
- **升级**：换成新版本重启即可，表结构自动更新，只能往前。升级前备份数据库。
- **备份**：只有数据库要备份。签名密钥也在里面，所以备份文件要当作机密保管。
- **AdminGate 停了**：所有系统都进不去，因为它是唯一入口。有要求就运行两份以上。
