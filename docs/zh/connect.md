# 接入一个系统

[English](../connect.md)

一个系统由前端和后端组成，各在自己的仓库里开发、各自部署。接入 AdminGate 要做三件事：

1. 前端放在 `/app/<代号>/` 下，并带一个菜单文件 `admin.json`；
2. 后端核对请求里的身份，并声明自己有哪些权限；
3. 顶层管理员在 AdminGate 里“添加系统”，填上两个地址。

没有密钥要交换，也没有注册或发布命令。系统更新时照自己的流程部署，AdminGate 不用动。

可以直接照着改的例子：[orders-web](../../examples/orders-web)（React，菜单从路由生成）、[orders-api](../../examples/orders-api)（Go）、[billing-web](../../examples/billing-web)（普通 HTML）、[billing-api](../../examples/billing-api)（Node，没有用接入包）。

## 地址

以代号 `orders` 为例：

| 浏览器里看到的 | 实际请求 | 转发到 |
| --- | --- | --- |
| `/orders/list` | `/app/orders/list`（页面里的 iframe） | 前端地址 + `/app/orders/list`，路径不变 |
| | `/app/orders/api/refunds` | 后端地址 + `/refunds`，去掉 `/app/orders/api` |

## 前端

用什么框架都行，它就是一个普通网站，要求只有两条。

**一、所有文件和路由都在 `/app/<代号>/` 下。** Vite 设 `base: '/app/orders/'`，React Router 设 `basename={import.meta.env.BASE_URL}`；Vue Router、Next.js（`basePath`）等都有对应的设置。请求接口用 `/app/orders/api/…`，登录状态由浏览器自动带上，前端不用处理登录。

**二、提供 `/app/<代号>/admin.json`**，列出这个系统的页面（Vite 放在 `public/` 里）。外壳把所有系统的页面放在一个大面板里，一个系统一栏；顶栏显示当前在哪个系统的哪一页：

```json
{
  "pages": [
    { "path": "list", "title": "订单列表", "perm": "order:view" },
    { "path": "refunds", "title": "退款审核", "perm": "refund:view" },
    {
      "title": "设置",
      "children": [
        { "path": "settings/shop", "title": "店铺设置" },
        { "title": "打印", "children": [
          { "path": "settings/print", "title": "打印模板" },
          { "path": "settings/printers", "title": "打印机" }
        ] }
      ]
    }
  ]
}
```

| 字段 | 说明 |
| --- | --- |
| `path` | 页面地址，`/app/<代号>/` 后面的部分。`list` 也包括 `list/12`。用 hash 路由的写 `#/list`，靠参数区分页面的写 `index.php?page=list` |
| `title` | 显示的名字 |
| `perm` | 需要的权限；不写就是能进这个系统的人都能看到 |
| `children` | 不写 `path` 而写它，就是一个目录，在面板里显示成页面上方的小标题。最多三层。某人一页都打不开的目录不显示给他 |

前端不是单页应用（每个页面是一个独立的 HTML）时，在最外层加 `"reload": true`，切换页面就会重新加载。

**用 Vite 可以不手写这个文件，从路由生成。** 把 [sdk/vite/admingate.ts](../../sdk/vite/admingate.ts) 复制到项目里（一个文件，只依赖 Vite），在 `vite.config.ts` 里加上 `admingate({ routes: './src/routes.tsx' })`。标题和权限写在路由上：React Router 写在 `handle`，Vue Router 写在 `meta`：

```tsx
export const routes: RouteObject[] = [
  { path: 'list', element: <List />, handle: { title: '订单列表', perm: 'order:view' } },
  { path: 'list/:id', element: <Detail /> }, // 没有 title：不进菜单
]
```

带 title 的路由就是一页；它下面还有带 title 的路由时，它就是目录。没有 title 的路由（比如布局）不出现，它下面的页面提到上一层。路径带参数的页面（`list/:id`）写了 title 也不进菜单。开发时 `bun dev` 每次请求都按当前路由生成，`vite build` 把文件放进构建结果。路由文件会在浏览器之外加载，所以 `window`、`document` 只在组件里用。完整例子见 [orders-web](../../examples/orders-web)。

页面里需要知道当前是谁、有什么权限时（比如决定显示哪个按钮），请求 `/app/<代号>/api/_admingate/me`：

```json
{ "id": "12", "username": "ann", "name": "Ann", "admin": false, "perms": ["order:view"] }
```

`admin` 为 true 表示拥有全部权限。这只用来决定显示什么，真正的检查在后端。

不要自己画登录页、系统切换和退出按钮，外壳已经有了。页面弹窗要铺满整个窗口时注意：它只能覆盖顶栏以下的部分。

## 后端：Go

```bash
go get github.com/admingate/admingate/sdk/go
```

```go
gate := admingate.New("orders") // 和 AdminGate 里的代号一致

gate.Perm("order:view", "查看订单")
gate.Perm("refund:approve", "审批退款")

gate.HandleFunc("GET /orders", "order:view", listOrders)
gate.HandleFunc("POST /refunds/{id}/approve", "refund:approve", approveRefund)

log.Fatal(http.ListenAndServe(":9000", gate))
```

启动时设 `ADMINGATE_URL`，填后端访问得到的 AdminGate 地址，例如 `http://admingate:8080`。

- 权限就写在代码里。系统管理员在“角色”页面里看到的正是这些名字。用了没有声明的权限，程序启动时直接报错。
- 在处理函数里用 `admingate.UserOf(r.Context())` 拿到当前用户，用 `admingate.Can(r.Context(), "refund:approve")` 判断权限。
- 不需要具体权限、只要能进系统就行的接口，权限位置写 `admingate.SignedIn`；健康检查这类谁都能访问的写 `admingate.Public`。
- 已经有自己的路由（gin、echo、chi……）时，用 `gate.Middleware(next)` 包在最外层，再给每个接口写明权限，例如 chi：`r.With(gate.Require("order:view")).Get("/orders", listOrders)`。只有 `Middleware` 时，能进这个系统的人都能访问，所以漏写 `Require` 的接口对他们全部开放。

## 后端：Rust

用于 [axum](https://github.com/tokio-rs/axum) 0.8，Rust 1.85 以上。行为和 Go 版一致，同样要设 `ADMINGATE_URL`。

```bash
cargo add admingate --git https://github.com/admingate/admingate
```

```rust
let app = Gate::new("orders") // 和 AdminGate 里的代号一致
    .perm("order:view", "查看订单")
    .perm("refund:approve", "审批退款")
    .route("/orders", "order:view", get(list_orders))
    .route("/refunds/{id}/approve", "refund:approve", post(approve_refund))
    .into_router()
    .with_state(state);

axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await
```

- 处理函数的参数里写 `user: User` 就能拿到当前用户，用 `user.can("refund:approve")` 判断权限。`PUBLIC` 接口写 `Option<User>`。
- 只要能进系统就行的接口，权限位置写 `SIGNED_IN`；谁都能访问的写 `PUBLIC`。同一路径的 `GET` 和 `POST` 权限不同时，分两次 `route`。
- 已经有自己的 `Router` 时：用 `.layer(gate.require("order:view"))` 写明权限，再用 `gate.wrap(router)` 包在最外层。漏写 `require` 的接口，能进这个系统的人都能访问。加在单个接口上时用 `layer`，不要用 `route_layer`，后者管不到用 `any` 写的接口。
- `ADMINGATE_DEV` 只回应本机的请求，要靠 `into_make_service_with_connect_info` 才知道请求从哪来。
- 要固定版本，加 `--tag`，选 1.0.0-rc.5 之后的[发布版本](https://github.com/admingate/admingate/releases)。`ADMINGATE_URL` 用 `https` 时，证书要由公共机构签发。

完整例子见 [sdk/rust/examples/orders.rs](../../sdk/rust/examples/orders.rs)。

## 后端：其他语言

AdminGate 转发给后端的每个请求都带一个 `X-Admingate-User` 头，内容是标准的 JWT，用任何 JWT 库都能核对：

| 要核对的 | 值 |
| --- | --- |
| 签名算法 | 只接受 `EdDSA`（Ed25519），公钥在 `<ADMINGATE_URL>/api/jwks.json` |
| `iss` | `admingate` |
| `aud` | 本系统的代号。**必须核对**，否则发给别的系统的身份也能用 |
| `exp` | 60 秒后过期，建议允许 30 秒时钟误差 |

核对通过后可用的字段：`sub`（用户编号，不会变）、`username`、`name`、`admin`、`perms`。`admin` 为 true 就是拥有全部权限。没有这个头、或者核对不过，返回 401。

用户的权限都写在这个头里。一个人有几百项权限时，它可能超过服务器默认的请求头上限（nginx 和 Node 都有），把上限调大即可。

另外要提供两个接口，同样要先核对身份：

- `GET /_admingate/manifest` 返回代号和权限：`{"app": "orders", "perms": [{"code": "order:view", "name": "查看订单"}]}`
- `GET /_admingate/me` 返回上面前端一节里的那段 JSON

[billing-api/server.mjs](../../examples/billing-api/server.mjs) 是完整的例子，核对部分约 30 行，没有依赖。

## 网关会做的事

- **缓存**：接口响应没有写 `Cache-Control` 时，补上 `private, no-store`，避免被 CDN 或下一个登录的人看到。需要缓存就自己写明。
- **重定向**：后端重定向到自己的地址（如 `/orders/`）时，改成浏览器里对应的地址。
- **原样通过**：文件上传下载、WebSocket、实时推送，以及系统自己的 cookie。

## 本地开发

前端和后端可以分开在各自的电脑上开发，不需要在本机装 AdminGate。把 [orders-web/vite.config.ts](../../examples/orders-web/vite.config.ts) 里的 `server` 一段复制到前端项目，改掉代号即可。

| 我在做 | 怎么启动 | 打开 |
| --- | --- | --- |
| 前端，用测试环境的后端 | `ADMINGATE=https://admin.staging.example.com bun dev` | `http://localhost:5173/orders/list` |
| 前端和后端都在本机 | 后端 `ADMINGATE_DEV=all go run .`，前端再加 `API=http://localhost:9000` | 同上 |
| 完全不连 AdminGate | 同上一行 | `http://localhost:5173/app/orders/` |
| 只做后端 | `ADMINGATE_DEV=order:view,refund:view go run .` | `curl localhost:9000/orders` |

- 第一种方式里，外壳、登录和接口都来自测试环境，只有这个系统的页面来自本机，改代码即时生效。别人用测试环境不受影响。
- `ADMINGATE_DEV` 让后端不核对身份，直接当你是开发者：`all` 是管理员，列出权限则是只有这些权限的普通用户，可以用来试权限不足的情况。它只应答本机发来的请求，也不能和 `ADMINGATE_URL` 同时设。
- 想让测试环境直接打开你电脑上的前端：先用 `bun dev --host` 启动，再把系统的“前端地址”临时改成你电脑的地址。改完对所有人生效，所以最好单独添加一个系统来试。

## 添加系统

顶层管理员在“系统”页面点“添加系统”。地址填 AdminGate 所在机器访问得到的：内网地址，或者[走公网](deploy.md#各系统放在哪)的 `https` 地址。添加后会自动创建 `<代号>-admin` 账号，把它交给系统的负责人，之后的用户和角色由对方自己管理。

列表上会显示连接是否正常；点开能看到具体原因：

| 提示 | 通常是 |
| --- | --- |
| 连不上 | 地址写错，或者网络不通、服务没启动 |
| 没有菜单文件 admin.json | 前端没有放在 `/app/<代号>/` 下，或者漏了这个文件，单页应用返回了 `index.html` |
| admin.json 的内容不对 | 提示里写明了哪里不对：缺 `pages`，某一项缺 `title` 或 `path`，路径以 `/` 开头，超过三层 |
| 后端不认 AdminGate 的签名 | 后端的 `ADMINGATE_URL` 指向了另一套 AdminGate，代号不一致，或者两边时间相差太多 |
| 菜单用到了后端没有声明的权限 | 前后端的权限代码写得不一样 |
