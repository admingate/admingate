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

浏览器只需要访问 AdminGate 一个地址，各系统的前后端只要 AdminGate 连得上就行，见[下文](#各系统放在哪)。nginx：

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

- AdminGate 本身不终止 HTTPS，不要直接暴露到公网。
- 登录时提示“浏览器没有保存登录状态”，是因为用 `http://` 打开了。

## 各系统放在哪

| | 系统的地址 | 要做的 |
| --- | --- | --- |
| 同一台机器或同一个内网 | `http://10.0.1.5:9000` | 只对内网开放 |
| 别的服务器，走公网 | `https://orders.example.com` | **必须用 `https`**：用 `http` 的话，用户身份和数据在路上都能被看到。后端的 `ADMINGATE_URL` 填 AdminGate 的公网地址 `https://admin.example.com` |

两种可以混用。放在公网上的系统，别人也能找到它：

- **接了 SDK 的后端**会回 401，因为身份只有 AdminGate 能签发。标成 `Public` 的接口和没有核对身份的后端不在此列。
- **前端文件**谁都能打开。里面没有数据，但能看到代码和页面名称。也想挡住的话，只放行 AdminGate 的 IP：nginx 写 `allow 203.0.113.10; deny all;`，或者用防火墙规则。

## 运行

- **多份**：可以同时运行任意多份，共用一个数据库，不需要会话保持。登录限速按每份分别计算。
- **检查**：`/healthz` 表示程序活着，`/readyz` 表示数据库也连得上。日志是 JSON，写到标准输出。
- **升级**：换成新版本重启即可，表结构自动更新，只能往前。升级前备份数据库。
- **备份**：只有数据库要备份。签名密钥也在里面，所以备份文件要当作机密保管。
- **AdminGate 停了**：所有系统都进不去，因为它是唯一入口。有要求就运行两份以上。
