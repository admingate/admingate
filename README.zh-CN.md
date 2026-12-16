# AdminGate

**把多个各自开发、各自部署的管理后台，统一到一个门户里使用。** 每个后台前端是独立仓库、独立发布；每个后端独立部署，语言不限。使用者只有一个地址、登录一次，按权限看到自己能用的系统和菜单。

[English](README.md) · [文档索引](docs/README.md) · [设计说明](docs/zh/design.md) · [实现规格](docs/zh/spec.md) · [安全说明](SECURITY.md)

- **微前端，不绑框架**：子应用就是一个导出 `defineApp({ code, name, pages, mount, unmount })` 的 ES 模块，React、Vue、Svelte、原生 JS 都行；每个子应用自带框架，可以各自升级。
- **一次登录，每个系统自己管权限**：账号和会话共用。每个系统声明自己的权限码、定义自己的角色、有自己的超级管理员；顶层超级管理员统管全部。每个管理请求都由一个很小的 Go 服务统一判断，未登记的接口一律拒绝。
- **新系统自动注册**：后端首次部署时自动注册，并创建好该系统的超级管理员账号；不用发密钥、不用重新部署门户、不改反向代理、不需要 CDN。
- **本地开发和线上一致**：`bun dev` 把单个子应用跑在真实的门户外框里，用测试环境的账号登录。
- **轻量**：服务端只依赖 PostgreSQL 驱动和 `x/crypto`；Go SDK 和壳库没有任何第三方依赖。

## 组成

| 部件 | 作用 |
| --- | --- |
| `server/`（`admingate-server`） | 账号、各系统和顶层的角色、权限码、路由表、系统注册与版本、审计；`/internal/v1/authz` 判断每个管理请求 |
| `apps/portal/` | 门户（React + Chakra UI 3），以静态文件和镜像发布：登录、系统切换、菜单、加载子应用、管理页 |
| `packages/admingate/`（npm 包 `admingate`） | 子应用只需要装这一个包：`defineApp` 和 `ctx`（与框架无关）、`admingate/react`（hooks、`<Can>`）、`admingate/chakra`（门户主题）、`admingate/standalone`（在门户外框里本地开发），以及命令行 |
| `packages/create-admingate/`（npm 包 `create-admingate`） | `bun create admingate`：React + Chakra（默认）或原生 JS 模板 |
| `cli/`（命令行 `admingate`，Go 二进制；`bunx admingate` 会自动下载并校验） | `publish`、`rollback`、`versions`、`push` |
| `sdk/go/` | 业务后端用的 Go 中间件（只用标准库） |
| `conformance/` | 与语言无关的 SDK 一致性测试 |
| `examples/` | React 和原生 JS 子应用、Go 后端、nginx 网关示例 |

## 本地快速体验（Docker）

需要 Docker、[bun](https://bun.sh) 和 Go 1.24+。

```bash
bun install && bun run build
docker compose -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml exec server /admingate-server init-admin --username admin
```

打开 <http://localhost:8000>，用命令输出的密码登录。

发布两个示例系统：

1. 推送权限码和路由表（正常情况下由后端部署时执行），两个系统会自动注册：
   ```bash
   go build -o bin/admingate ./cli
   ./bin/admingate push --file examples/orders-backend-go/admingate.yaml --server http://localhost:8081 --service-key-file bin/orders.key
   ./bin/admingate push --file examples/billing-vanilla/admingate.yaml --server http://localhost:8081 --service-key-file bin/billing.key
   ```
2. 每个系统都有了自己的超级管理员账号：`orders-admin` 和 `billing-admin`。在门户「管理 → 管理员」里给它们重置密码，再交给负责人。（现在可以先跳过：你是顶层超级管理员，所有系统都能管。）
3. 发布前端（构建、上传到 `deploy/data/apps/`、注册；按提示用 `admin` 登录）：
   ```bash
   (cd examples/orders-react && ../../bin/admingate publish --env local)
   (cd examples/billing-vanilla && ../../bin/admingate publish --env local)
   ```
4. 启动受 Go SDK 保护的示例订单后端：
   ```bash
   echo "ORDERS_SERVICE_KEY=$(cat bin/orders.key)" > deploy/.env
   docker compose -f deploy/docker-compose.yml --profile example up -d orders-api
   ```
   第一次启动要先编译 Go 后端，等 `docker compose -f deploy/docker-compose.yml logs orders-api` 里出现 `orders backend on :9000` 再刷新。

刷新门户，点标题右边的按钮展开菜单面板，里面就有 **Orders** 和 **Billing**。在「管理 → 管理员」再建一个账号，然后进入 Orders 的「成员与角色」，建一个只有“View orders”的角色并分给他，可以看到菜单、按钮和接口都按权限受限。

## 开发子应用

```bash
bun create admingate@next my-app --code inventory --name "Inventory"
cd my-app && bun install
bun dev            # 跑在门户外框里，连 VITE_ADMINGATE_SERVER 指向的测试环境
bunx admingate publish --env staging
```

1.0.0 正式发布前必须带 `@next`，否则 npm 给的是过时的 1.0.0-rc.1。

页面里通过 `useShell()`（或 `mount` 收到的 `ctx`）拿到 `basePath`、`user`、`can('refund:approve')`、带登录 token 的 `request('/admin/orders')` 和 `navigate()`。

想在本地快速体验环境里试，就照 `examples/orders-react/admingate.config.ts` 加一个 `local` 环境（`server: 'http://localhost:8000/api'`，`upload: { type: 'dir', dir: '<admingate 仓库目录>/deploy/data/apps' }`），再执行 `bunx admingate publish --env local`。环境变量里没有密钥时，命令行会要求用有 `admingate/apps:publish` 权限的管理员账号登录；这样创建的系统由该管理员担任超级管理员。

## 保护业务后端

在 `admingate.yaml` 里声明权限码和路由（未登记的路由一律拒绝）：

```yaml
version: 1
app: orders
name: 订单系统
permissions:
  - { code: "order:view", name: "查看订单" }
  - { code: "refund:approve", name: "审核退款" }
routes:
  - { match: "GET /admin/orders", perm: "order:view" }
  - { match: "POST /admin/refunds/{id}/approve", perm: "refund:approve" }
```

部署时用 `admingate push --service-key-file <文件>` 推送。首次部署会在这个文件里生成后端的服务密钥，并自动注册系统。然后在 Go 后端里挂 SDK 中间件：

```go
hub := admingate.New(admingate.Config{BaseURL: os.Getenv("ADMINGATE_URL"), AppCode: "orders",
    ServiceKey: os.Getenv("ADMINGATE_SERVICE_KEY")})
mux.Handle("/admin/", hub.Middleware(adminHandler))
```

或者由网关调用 `/internal/v1/authz`（见 `examples/nginx/`）。其他语言直接调同一个 HTTP 接口即可，行为以 `conformance/` 为准。

## 安全模型

- **子应用之间没有 JS 沙箱**：子应用和门户在同一个页面、同一个 JS 环境里运行，能读到用户的访问 token。子应用是受信任的代码，发布子应用等同于修改门户；用发布密钥和 `admingate/apps:publish` 权限把关。系统超级管理员不能发布，也不能发密钥，所以管一个系统的权限不等于能控制门户。
- **默认安全**：`admingate.yaml` 里没登记的路由一律拒绝；AdminGate 不可用时 SDK 和网关一律拒绝；访问 token 只放内存，续期凭证是 `HttpOnly`、`SameSite=Strict` 的 cookie；密码用 argon2id，登录限流并在连续失败后锁定；密钥只存哈希；撤销在 30 秒内到达所有系统。
- **网关模式的前提**：业务后端只能经网关访问（或在代码里用 SDK 保护）。网关必须用 AdminGate 返回的值覆盖所有 `X-Admingate-*` 请求头，不能透传客户端自带的同名头。
- **三个权限等同超级管理员**：`admingate/apps:write`、`admingate/keys:write`、`admingate/apps:publish` 的持有人能在门户里运行 JS，或把用户的 token 引到别的服务器。只授予完全可信的人。

详细说明和漏洞报告方式见 [SECURITY.md](SECURITY.md)。

## 生产部署

- `admingate-server`（GitHub 发布里的二进制，或镜像 `ghcr.io/admingate/admingate-server:<版本>`）至少部署两个实例，连 PostgreSQL；配置全部走环境变量，见 `docs/spec.md` §4。
- 门户（镜像 `ghcr.io/admingate/admingate-portal:<版本>`，或静态文件 `apps/portal/dist/site`）、`/apps/`（子应用文件）和 `/api/`（服务端公网端口）放在同一个域名下，完整示例见 `deploy/nginx.conf`。
- 内部端口（`/internal/*`、`/metrics`）不要暴露到公网。
- 部署前先读 [SECURITY.md](SECURITY.md)。

## 许可证

Apache-2.0
