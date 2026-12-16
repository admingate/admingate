# AdminGate 设计

> 本文讲方案和取舍。接口、数据格式、协议细节以 [`docs/spec.md`](../spec.md) 为准，两者不一致时以 spec 为准。

## 目标与原则

AdminGate 是一套开源的统一管理后台方案：一个门户地址、一个账号权限中心，多个业务后台各自开发、各自部署，最终在同一个后台里使用。

- **一个入口**：使用者只访问一个地址，登录一次，按权限看到自己能用的系统和菜单。
- **系统互不依赖**：每个业务后台（子应用）是独立仓库。前端只依赖壳库；后端只依赖一份声明文件和账号权限中心的 HTTP 接口。
- **前端不限框架**：子应用用 React、Vue、Svelte、Angular 或原生 JS 都可以，同一个门户里可以混用；门户只约定清单和 `mount` / `unmount`。
- **后端不限语言**：后端可以经网关零代码接入，也可以用官方 SDK 或直接调接口；校验规则只在账号权限中心实现一次。
- **一次登录，账号共用**：登录、账号、会话、系统注册由账号权限中心负责，它不承载任何业务接口。
- **每个系统自己管权限**：每个系统声明自己的权限码、定义自己的角色、决定给谁授权。系统从注册那一刻起就有一个超级管理员，上面这些都由他负责，不用找顶层；顶层超级管理员可以介入任何系统，并任命或撤换各系统的超级管理员。
- **相对路径和短码**：子应用只写相对路径和本系统的权限短码，路由前缀和权限前缀由门户补上。
- **新系统自动注册**：后端首次部署时自动在门户注册，并创建好该系统的超级管理员账号。不用发密钥，不改门户代码、不改反向代理、不需要 CDN。
- **本地独立开发**：子应用 `bun dev` 只运行自己，自带和线上相同的登录页与外框，连测试环境接口，热更新正常。
- **各自升级**：子应用自带框架，门户、壳库、各子应用都可以单独升级，不需要一起发布。

1.0 不做：运行时 JS 沙箱、同一页面同时运行多个子应用、第三方登录（OIDC）、多租户、Go 以外的官方 SDK。

## 核心概念

下表中标为「开源」的是 AdminGate 提供的部件；子应用和业务后端是使用方自己的代码。

| 名称 | 是什么 | 归属 |
| --- | --- | --- |
| 门户（portal） | 唯一的后台地址：登录页、汇集所有系统和页面的菜单面板、动态加载子应用，以及管理员、角色、系统的管理页。用 React + Chakra UI 3 编写，这只是门户自己的实现，不影响子应用选什么框架 | 开源 |
| 壳库（`admingate`） | 子应用依赖的前端库，与框架无关：清单定义、登录与 token、请求封装、权限判断、本地独立运行 | 开源 |
| 框架适配（`admingate/react`） | 生成 `mount` / `unmount`，提供 React 习惯的 hooks 和组件；1.0 只有 React，Vue 等按需增加，其他框架不用适配包也能接入 | 开源 |
| 主题（`admingate/chakra`） | 门户的 Chakra UI 主题；用 Chakra 的子应用引入后，外观和门户保持一致 | 开源 |
| 子应用模板（`create-admingate`） | `bun create admingate` 生成一个能直接运行、发布的子应用，默认是 React + Chakra UI 3 | 开源 |
| 命令行工具（`admingate`） | 单个 Go 二进制：子应用的发布与回滚、业务后端声明文件的推送；npm 包 `admingate` 会下载并校验它，前端项目可以 `bunx admingate` | 开源 |
| 账号权限中心（`admingate-server`） | 独立的 Go 服务：登录与 token、管理员、角色、权限码、路由表、系统注册表与版本、审计，并统一判断每个管理请求 | 开源 |
| 官方 SDK | 业务后端在代码里接入的薄库；1.0 只有 Go，以后各语言的 SDK 都须通过一致性测试 | 开源 |
| 子应用（app） | 一个业务后台的前端，任意框架，独立仓库、独立发布，用系统代号 `code` 标识，如 `orders` | 使用方 |
| 业务后端 | 各系统自己的后端；提供本系统的管理接口，仓库里有一份 `admingate.yaml` 声明文件 | 使用方 |

本文用两个示例系统说明：订单系统 `orders` 和账务系统 `billing`。

## 整体架构

浏览器只访问两类地址：门户所在的同一域名，以及各业务系统自己的接口。每个管理请求都由网关或 SDK 交给账号权限中心的内网端口判断；业务后端不持有签名密钥，也不读账号数据。

```mermaid
flowchart TB
  browser["浏览器"]

  subgraph domain["同一个域名（唯一入口）"]
    portal["/ 门户：登录、菜单、管理页"]
    files["/apps/ 各子应用的静态文件"]
    pub["/api/ 公网端口"]
  end

  subgraph hub["admingate-server"]
    server["账号、角色、权限码、路由表、系统注册、审计"]
    internal["内网端口 /internal/"]
  end
  db[("PostgreSQL")]

  subgraph backends["业务后端（各自部署）"]
    orders["orders 后端"]
    billing["billing 后端"]
  end

  browser --> portal
  portal -->|"进入系统时加载"| files
  portal -->|"登录、菜单、管理"| pub
  pub --> server
  internal --> server
  server --> db
  browser -->|"带访问 token 调接口"| orders
  browser --> billing
  orders -->|"每个管理请求都先询问"| internal
  billing --> internal
```

线上只有门户这一个入口，它是一层壳，所有业务后台都在壳里。账号也只有一套，由顶层创建后分配；业务系统没有自己的账号，也没有注册账号的入口。两级权限：

| | 顶层超级管理员 | 系统超级管理员 |
| --- | --- | --- |
| 怎么来 | `admingate-server init-admin`，或由其他顶层超级管理员指定 | 系统注册时自动创建 `<code>-admin`，由顶层设密码后交给负责人；之后由顶层任命或撤换 |
| 管什么 | 账号、会话、系统、密钥、发布、审计，以及所有系统的权限 | 本系统的角色、成员和权限码 |

### 关键流程

**登录与加载子应用。** 门户只在用户进入某个系统时才加载它的子应用；菜单和路由前缀都由门户按注册表和权限码生成。

```mermaid
sequenceDiagram
  participant B as 门户（浏览器）
  participant S as admingate-server
  participant F as /apps/
  B->>S: 登录，或用续期 cookie 换 token
  S-->>B: 访问 token
  B->>S: GET /v1/auth/profile, GET /v1/apps
  S-->>B: 权限码、可见的系统和页面清单
  Note over B: 渲染菜单面板<br/>没有页面权限就到此为止
  B->>F: 进入 /orders/ 时加载入口文件
  F-->>B: 子应用的 ES 模块
  Note over B: mount(el, ctx)
```

**一次管理请求的鉴权。** 实线是请求，虚线是返回。网关、SDK、直接调接口三种接入方式，第 ② 到 ④ 步完全相同，判断只发生在账号权限中心。

```mermaid
sequenceDiagram
  participant B as 浏览器
  participant G as 网关 / SDK / 后端自己
  participant S as admingate-server
  participant H as 业务处理代码
  B->>G: ① 管理请求 + 访问 token
  G->>S: ② /internal/v1/authz (原始方法、路径、token、服务密钥)
  Note over S: ③ 校验会话和账号，查路由表，比对权限码
  S-->>G: ④ 200 + 管理员信息，或 401 / 403
  alt 200
    G->>H: ⑤ 请求 + 管理员信息
    H-->>B: ⑥ 业务响应
  else 其他结果（含超时）
    G-->>B: 拒绝
  end
```

**发布与部署。** 业务后端和子应用各走各的流水线，互不等待；唯一的约定是新接口先上线，再发布用到它的子应用。

```mermaid
flowchart LR
  subgraph be["业务后端部署"]
    push["admingate push"]
  end
  subgraph fe["子应用发布"]
    publish["admingate publish"]
  end
  push -->|"声明文件：权限码、路由表<br/>首次推送时注册系统并创建超管账号"| internal["内网端口"]
  publish -->|"上传新版本目录"| files["/apps/"]
  publish -->|"登记新版本"| pub["公网端口"]
```

## 仓库结构

开源部件放在一个 monorepo 里，统一发版；子应用和业务后端在使用方自己的仓库里。

```
admingate/
├── server/                     账号权限中心（Go）
├── cli/                        命令行工具 admingate（Go，单个二进制）
├── sdk/go/                     Go SDK（独立 go.mod，只依赖标准库）
├── apps/portal/                门户（React + Chakra UI 3）
├── packages/admingate/         npm 包：壳库、React 适配、Chakra 主题、本地门户外框、命令行入口
├── packages/create-admingate/   子应用模板：React + Chakra UI（默认）、原生 JS
├── api/openapi.yaml            账号权限中心的接口定义
├── schema/                     声明文件、子应用清单的格式定义
├── conformance/                与语言无关的 SDK 一致性测试
├── examples/                   示例子应用、示例后端、网关配置
├── deploy/docker-compose.yml   一条命令启动的体验环境
└── docs/                       中英文文档
```

- npm 上只有两个包：`admingate`（子应用需要的全部内容，按入口拆开，用到什么才打包什么）和 `create-admingate`（模板）。门户打包成静态文件和镜像，不发 npm。主入口不依赖任何前端框架；React 和 Chakra 只是各自入口的可选 peer 依赖。
- 账号权限中心和命令行工具发布各平台二进制和镜像。命令行工具不依赖 Node，任何语言后端的 CI 都能直接用；前端项目通过 npm 包装使用同一个二进制。
- Go SDK 用单独的 tag 发版（`sdk/go/vX.Y.Z`），业务后端只拉这个小模块，不会带进 server 的依赖。其他语言的 SDK 以后放在 `sdk/<语言>/` 下。

## 子应用开发

子应用可以用任何前端框架：React、Vue、Svelte、Angular、Solid 或原生 JS。门户和子应用之间只有一个约定：子应用导出一份清单（有哪些页面和菜单、每页需要什么权限），外加 `mount` 和 `unmount` 两个函数。门户不关心子应用内部用什么框架，路由前缀和登录也不用子应用管。

```ts
// src/app.ts —— 子应用入口，门户在运行时 import 它
import { defineApp } from 'admingate'

export default defineApp({
  code: 'orders',          // 系统代号：路由前缀 /orders，权限前缀 orders/
  name: '订单系统',
  pages: [                 // 纯数据：门户据此渲染菜单、拦截没有权限的页面
    { path: 'list',   title: '订单列表', perm: 'order:view',     menu: true },
    { path: 'refund', title: '退款审核', perm: 'refund:approve', menu: true },
  ],
  mount(el, ctx) { /* 用任意框架把页面渲染进 el */ },
  unmount(el)    { /* 销毁实例，清理定时器和全局监听 */ },
})
```

门户调用 `mount` 时传入 `ctx`，页面需要的东西都从这里拿，代码里不写环境相关的配置：

| `ctx` 提供 | 用途 |
| --- | --- |
| `basePath` | 本系统的路由前缀，如 `/orders`；子应用自己的路由用它做 basename |
| `user`、`can(perm)` | 当前用户；权限判断写短码 `refund:approve`，壳库按 code 补成 `orders/refund:approve` |
| `request()` | 请求封装：以 `apiBase` 为前缀，带访问 token，401 时自动续期并重试 |
| `apiBase`、`getToken()` | 自己发请求时用 |
| `navigate(path)` | 跳到其他系统，如 `/billing/invoices` |
| `on(event)` | 订阅退出、token 更新等事件 |

### 框架适配包

适配包生成 `mount` / `unmount`，并把 `ctx` 包装成各框架习惯的写法。1.0 只提供 React 适配包；Vue 适配 `admingate/vue` 计划在 1.x 提供，下面的 Vue 写法是预期形态，以发布时为准：

```tsx
// React：admingate/react，提供 useShell()、usePermission()、<Can>
import { defineApp } from 'admingate'
import { reactMount } from 'admingate/react'
import App from './App'   // App 里用 react-router，basename 取 useShell().basePath

export default defineApp({ code: 'orders', name: '订单系统', pages, ...reactMount(App) })
```

```ts
// Vue（1.x 计划）：admingate/vue，提供 useShell()、v-can 指令
import { defineApp } from 'admingate'
import { vueMount } from 'admingate/vue'
import { createRouter, createWebHistory } from 'vue-router'
import App from './App.vue'

export default defineApp({
  code: 'billing', name: '账务系统', pages,
  ...vueMount(App, { router: base => createRouter({ history: createWebHistory(base), routes }) }),
})
```

没有适配包的框架（1.0 里除 React 外的所有框架）手写 `mount` / `unmount`，大约十行。1.0 的 `examples/billing-vanilla` 和原生 JS 模板就是这种写法；Svelte、Angular、Solid 的示例在 1.x 补充。

### 本地独立运行

```ts
// src/main.ts —— 本地 bun dev 的入口
import { runStandalone } from 'admingate/standalone'
import app from './app'

runStandalone(app)   // 启动和线上相同的外框（登录页、菜单、顶栏），只挂载本应用
```

`runStandalone` 按需加载门户外框的构建产物，所以本地和线上看到的外框是同一份。外框运行在 Shadow DOM 里，和子应用用的框架、全局样式互不影响；壳库本身仍然没有第三方运行时依赖。门户只负责外框，内容区用什么组件库由子应用自选；用 Chakra UI 的子应用引入 `admingate/chakra`，即可和门户保持一致。

清单只引用权限码，不登记权限码；权限码以业务后端为准，见「账号权限中心」。

本地开发：在 `.env.development` 里配置账号权限中心和本系统后端的地址，通常指向测试环境。`bun dev` 打开本地页面，用测试账号登录即可，不需要启动门户或其他子应用。

构建要求只有两条：产出一个 ES 模块入口，分块文件按入口所在位置用相对路径加载。官方模板用 Vite：1.0 提供 React 和原生 JS 模板，Vue、Svelte 模板在 1.x 补充；用其他构建工具时，满足这两条即可。

### 子应用模板

新建一个子应用只需要一条命令：

```bash
bun create admingate orders
```

默认模板与门户使用同一套技术栈：Vite、React 19、Chakra UI 3、react-router 7。生成后直接 `bun dev` 就能跑，`bunx admingate publish` 就能发布，里面已经包含：

- `src/app.ts`：`defineApp` 和 `reactMount`，清单从 `admingate.config.ts` 的 `app` 读取。
- `src/main.tsx`：本地入口，调用 `runStandalone`。
- `src/theme.ts`：引入 `admingate/chakra`；`src/App.tsx` 用它包 Chakra Provider 并设置路由，basename 取 `basePath`。
- 一个示例列表页：表格、分页、搜索，用 `ctx.request()` 请求数据，用 `<Can>` 控制按钮显示。
- 一个示例表单页：带校验和提交，以及无权限时的处理。
- `admingate.config.ts`：清单（`code`、`name` 按命令参数填好，页面和权限）以及测试、正式环境的地址；凭据从环境变量读取。
- `.env.development`：本地开发连测试环境。
- 构建配置：已设好 ES 模块入口和相对路径分块。

另有一个原生 JS 模板（`bun create admingate orders --template vanilla`），给不用 React 的子应用参考手写 `mount` / `unmount`。

## 门户

门户是唯一的后台地址，在运行时按注册表动态加载子应用；部署好之后不再随子应用改动。

### 注册表

每个子应用在注册表里占一行，由发布工具自动写入：

| 字段 | 示例 | 说明 |
| --- | --- | --- |
| `code` | `orders` | 系统代号，唯一；也是路由前缀和权限前缀。`admingate`、`api`、`apps`、`assets`、`login` 与门户的顶层路径冲突，保留不用 |
| `name` | 订单系统 | 菜单面板里的名字 |
| `entry` | `/apps/orders/1.4.0-a1b2c3/index.js` | 当前生效版本的入口 |
| `version` | `1.4.0-a1b2c3` | 版本号加 git 短 SHA |
| `protocol` | `1` | 子应用接入协议版本，壳库自动写入 |
| `api_base` | `https://orders-api.example.com` | 本系统业务后端地址，`ctx.request()` 使用 |
| `pages` | 清单里的页面 | 门户据此渲染菜单、拦截无权限页面 |
| `group` | 交易 | 在菜单面板和管理列表里归到哪个标题下，留空则不分组 |
| `sort`、`enabled` | `20`、`true` | 菜单面板里的顺序；关闭后不再展示 |

### 加载过程

1. 打开门户，先用续期 cookie 换访问 token；换不到就进入登录页。
2. 调用 `GET /v1/apps` 拿当前用户可见的系统，调用 `GET /v1/auth/profile` 拿权限码，渲染菜单面板。
3. 进入 `/orders/...` 时，先按注册表里的页面清单判断：当前页面没有权限，就直接显示无权限页，不加载子应用。
4. 有权限则加载样式文件、`import` orders 的 entry，调用 `mount(内容区容器, ctx)`，子应用用自己的路由（basename 为 `/orders`）接管后面的路径。
5. 切换到 `/billing/...` 时，先调 orders 的 `unmount`，并停用（`disabled`）它挂载期间加到页面上的样式，再加载 billing。样式不移除，下次进入 orders 时重新启用，这样 CSS-in-JS 生成的规则也不会丢。同一时刻只挂载一个子应用。

某个子应用加载失败时，只有这个系统显示错误页和重试按钮，其他系统不受影响。

### 框架与隔离

门户不向子应用提供 React、Vue 或任何框架，每个子应用自带自己的框架和组件库。这样子应用可以用不同框架、不同版本，门户和壳库升级也不要求子应用重新发布。代价是每个系统第一次打开时要多下载一份框架代码；文件放在按版本区分的目录里，可以长期缓存。

- **样式**：门户外框在 Shadow DOM 里，不受子应用全局样式影响。子应用卸载时，门户停用它加到页面上的样式（不移除，重新进入时启用）；子应用内部建议用 CSS Modules 或带前缀的类名。
- **JS**：门户和子应用在同一个页面、同一个全局环境里，1.0 不做沙箱。子应用在 `unmount` 里清理定时器和全局监听，模板里已写好。
- **共享依赖**：同框架子应用之间共享一份框架代码（例如用 import map），留作以后的优化，不是接入前提。
- **老系统**：无法改造成 ES 模块入口的系统（服务端渲染页面、其他域名上的老后台），1.x 提供 iframe 模式：注册时声明 `type: iframe`，门户通过 `postMessage` 把访问 token 传给它，并校验消息来源。

### 资源地址

子应用构建成一个 ES 模块入口 `index.js` 加分块文件，分块按入口所在位置用相对路径加载（Vite 配置 `base: './'`），打包时不需要知道部署地址。文件默认放在门户同域的 `/apps/` 路径下，不涉及跨域，也不需要 CDN。

### 品牌与配置

门户名称、Logo、主题色（CSS 变量）、默认语言、账号权限中心地址，都通过配置文件或环境变量设置，不改代码。

## 账号权限中心

`admingate-server` 是独立的 Go 服务，只管账号和权限，不承载任何业务接口；签发 token 的密钥只在这里。

### 数据模型

- **管理员**：每人一个账号，所有系统共用：用户名、名称、密码哈希、启用状态。
- **会话**：每次登录一条，记录续期凭证哈希、创建与最后活跃时间、过期时间、来源 IP 和浏览器、是否作废，见「会话与 token」。
- **角色**：一组权限码，一个管理员可以有多个。系统的角色只包含本系统的权限码，由本系统超级管理员管理；顶层角色在顶层管理，可以跨系统。
- **超级管理员**：顶层超级管理员拥有所有系统的全部权限。系统超级管理员拥有本系统全部权限（以后新增的也自动包含），管理本系统的角色和成员，管不了其他系统、账号、密钥和发布。
- **权限码**：归属某个系统，带名称、类型（菜单或接口）、排序。
- **路由表**：每个系统的「方法 路径 → 权限码」，来自业务后端的声明文件，用于统一判断接口权限。
- **系统与版本**：注册表和每次发布的历史，回滚从版本历史里选。
- **服务密钥与发布密钥**：按系统发放，可以同时有多把以便轮换。服务密钥供业务后端和网关调用内部接口；发布密钥供 CI 发布子应用。都只能操作所属系统。
- **注册**：后端首次部署时自己生成服务密钥，随声明一起发来。系统随即创建，这把密钥成为它的服务密钥，同时创建账号 `<code>-admin` 担任它的超级管理员。由顶层给这个账号设密码，再交给负责人。账号只来自顶层，子系统没有自己的账号。
- **审计日志**：以上数据的每次变更，以及登录、发布、回滚、踢下线，记录操作人、时间和前后值。

存储：第一版只支持 PostgreSQL，表放在可配置的 schema 下。

### 权限码

- **格式**：`系统/模块:动作`，如 `orders/refund:approve`。账号权限中心自己的权限码用 `admingate/` 前缀，如 `admingate/roles:write`。
- **代码里写短码**：子应用、声明文件、SDK 都只写 `refund:approve`，前缀按系统代号自动补上。
- **以业务后端为准**：拦截接口的是后端，所以权限码目录和路由表写在业务后端的 `admingate.yaml` 里，部署时推送；前端清单只引用。
- **只能写本系统**：服务密钥只能推送本系统的权限码和路由表。
- **未登记即拒绝**：路由表里找不到的路由一律拒绝，这条规则只在账号权限中心实现一次，所有接入方式共用。
- **不自动删除**：声明里去掉的权限码只标记为未使用，在管理页手动下线，避免一次部署误删角色授权。

### 接口

接口以 `api/openapi.yaml` 为准，路径带版本号 `/v1`。

| 接口 | 调用方 | 鉴权 | 作用 |
| --- | --- | --- | --- |
| `POST /v1/auth/login` | 门户、子应用本地登录页 | 无 | 登录：返回访问 token，写入续期 cookie |
| `POST /v1/auth/refresh` | 壳库 | 续期 cookie | 换新的访问 token，并轮换续期凭证 |
| `POST /v1/auth/logout` | 壳库 | 续期 cookie | 作废当前会话 |
| `GET /v1/auth/profile` | 门户、壳库 | 访问 token | 当前用户、角色、权限码、是否超管 |
| `POST /v1/auth/password` | 门户 | 访问 token | 修改自己的密码，并作废自己的其他会话 |
| `GET /v1/apps` | 门户 | 访问 token | 当前用户至少有一个权限码、或担任超级管理员的系统 |
| `/v1/admin/admins`、`/v1/admin/admins/{id}/sessions`、`/v1/admin/roles`、`/v1/admin/permissions`、`/v1/admin/apps`（含 `/{code}/versions`、`/{code}/keys`）、`/v1/admin/audit` | 门户管理页 | 访问 token + `admingate/*` 权限 | 管理员、会话（踢下线）、角色、权限码、系统与版本、密钥、审计日志 |
| `/v1/admin/apps/{code}/members`、`/roles`、`/permissions` | 门户里各系统自己的管理页 | 该系统超级管理员的访问 token | 本系统的成员、角色、权限码 |
| `POST /v1/apps/register`、`POST /v1/apps/rollback` | 命令行工具 | 发布密钥，或访问 token + `admingate/apps:publish` | 注册子应用新版本、回滚 |
| `PUT /internal/v1/apps/{code}/manifest` | 命令行工具（`admingate push`） | 服务密钥 | 推送声明文件：权限码目录和路由表；首次推送时注册系统 |
| `/internal/v1/authz`（任意方法） | 网关、SDK、直接接入的后端 | 服务密钥 | 按原始方法和路径判断一次请求：通过返回 200 和管理员信息头，否则 401 或 403 |
| `POST /internal/v1/introspect` | 需要单独查管理员信息的后端 | 服务密钥 | 校验访问 token，返回管理员 ID、名称、权限码、是否超管 |
| `GET /healthz`、`GET /readyz`、`GET /metrics` | 负载均衡、监控 | 无，仅内网端口 | 存活、就绪、Prometheus 指标 |

`/internal/v1/authz` 同时识别两种网关约定的原始请求头：`X-Original-Method` / `X-Original-URI`（Nginx）和 `X-Forwarded-Method` / `X-Forwarded-Uri`（Traefik、Caddy）。

### 安全默认值

- 密码用 argon2id 哈希；登录失败按账号和 IP 限流。
- `/internal/` 接口监听单独的内网端口，不经过公网反向代理。
- 密钥在库里只存哈希。门户里新建的密钥只显示一次；后端首次部署时生成的服务密钥只保存在后端自己的文件里。
- 没有任何权限的管理员可以登录、读自己的 profile，但看不到任何系统。

## 业务后端接入

任何语言的业务后端都能接入，按情况三选一。三种方式都由账号权限中心统一判断，规则只实现一次，行为完全一致；业务后端不持有 JWT 密钥，也不读账号权限中心的数据库。

| 方式 | 业务后端要写的代码 | 适合 |
| --- | --- | --- |
| 网关转发鉴权（默认推荐） | 0 行，只读请求头 | 任何语言，前面有 Nginx、Traefik、Caddy、Envoy 或 K8s Ingress |
| 官方 SDK | 几行 | 需要在代码里做细粒度判断，或前面没有网关 |
| 直接调 HTTP 接口 | 约 50 行 | 没有官方 SDK 的语言 |

### 声明文件 admingate.yaml

每个业务后端仓库放一份声明文件，写本系统的权限码目录和路由表。部署时执行 `admingate push`，用服务密钥推送给账号权限中心。三种接入方式共用这一份。

```yaml
version: 1
app: orders
permissions:
  - { code: "order:view",     name: "查看订单" }
  - { code: "refund:approve", name: "审核退款" }
routes:
  - { match: "GET /admin/orders",                perm: "order:view" }
  - { match: "POST /admin/refunds/{id}/approve", perm: "refund:approve" }
  - { match: "GET /admin/health",                perm: "public" }
```

- 路由按「方法 路径」匹配，支持 `{id}` 这样的路径参数。
- 没登记的路由一律拒绝；明确不需要权限的路由写 `public`。
- 权限码写短码，推送时自动补上系统前缀。

### 方式一：网关转发鉴权

1. 请求到达业务系统的网关，网关把原始方法、路径和 `Authorization` 转给账号权限中心的 `/internal/v1/authz?app=orders`。
2. 账号权限中心校验 token，按路由表找出需要的权限码并判断。同一 token 的校验结果在账号权限中心缓存 20 秒。
3. 通过返回 200 和管理员信息头；未登录返回 401，无权限返回 403，网关把拒绝结果直接返回给浏览器。
4. 网关把管理员信息头加到请求上，转给业务后端。

业务后端从请求头里拿管理员信息：

| 请求头 | 内容 |
| --- | --- |
| `X-Admingate-Admin-Id` | 管理员 ID |
| `X-Admingate-Admin-Name` | 管理员名称（URL 编码） |
| `X-Admingate-Permissions` | 该管理员在本系统的权限码，短码，逗号分隔 |
| `X-Admingate-Super` | 是否超级管理员 |

Nginx 示例：

```nginx
location /admin/ {
    auth_request /_admingate_authz;
    auth_request_set $hub_admin $upstream_http_x_admingate_admin_id;
    auth_request_set $hub_perms $upstream_http_x_admingate_permissions;
    proxy_set_header X-Admingate-Admin-Id    $hub_admin;   # 覆盖客户端自带的同名头
    proxy_set_header X-Admingate-Permissions $hub_perms;
    proxy_pass http://orders_backend;
}

location = /_admingate_authz {
    internal;
    proxy_pass http://admingate_internal/internal/v1/authz?app=orders;
    proxy_pass_request_body off;
    proxy_set_header Content-Length "";
    proxy_set_header X-Original-Method $request_method;
    proxy_set_header X-Original-URI    $request_uri;
    proxy_set_header X-Admingate-Service-Key $admingate_service_key;
}
```

Traefik `forwardAuth`、Caddy `forward_auth`、Envoy `ext_authz`、ingress-nginx 的 `auth-url` 注解都是同一个模式。1.0 的 `examples/nginx/` 提供完整的 Nginx 配置，并在说明里写明 Traefik 和 Caddy 的配置要点；Traefik、Caddy、Envoy、ingress-nginx 的完整示例配置在 1.x 补充。

安全前提，必须满足：

- 业务后端只接受来自网关的流量，不能被直接访问。
- 网关必须用账号权限中心返回的值覆盖 `X-Admingate-*` 请求头，不能透传客户端自带的同名头。
- 浏览器的 `OPTIONS` 预检请求不走鉴权，由网关或业务后端按门户域名放行跨域。

### 方式二：官方 SDK

SDK 很薄：中间件调用同一个 `/internal/v1/authz` 接口，按 token、方法、路径缓存 10 秒，只缓存通过的结果；路由表用声明文件，不在代码里再写一份。

```go
hub := admingate.New(admingate.Config{
	BaseURL:    os.Getenv("ADMINGATE_URL"),         // 账号权限中心的内网地址
	AppCode:    "orders",
	ServiceKey: os.Getenv("ADMINGATE_SERVICE_KEY"),
})
mux.Handle("/admin/", hub.Middleware(adminHandler)) // 按 admingate.yaml 的路由表判断

// handler 里
me := admingate.FromContext(ctx)              // 管理员 ID、名称、权限码、是否超管
if !admingate.Can(ctx, "refund:approve") { /* 细粒度判断 */ }
```

- 账号权限中心超时、不可用或返回错误时一律拒绝，不放行。
- 前面已经有网关转发鉴权时，改用 `admingate.FromHeaders` 中间件，只解析请求头，不重复校验。
- 第一版官方 SDK 只有 Go；Node/TS、Java、Python 按需求增加。

### 一致性测试

仓库的 `conformance/` 目录提供一套与语言无关的测试：一个模拟的账号权限中心，加一组 JSON 测试用例，覆盖未登记路由、无权限、账号停用、账号权限中心不可用、超级管理员、缓存过期。每种语言的 SDK 都必须通过这套测试才能发布，社区贡献的 SDK 也按这个标准验收。

### 方式三：直接调 HTTP 接口

1. 部署时用 `admingate push` 推送声明文件，这一步与语言无关。
2. 每个管理接口请求，把原始方法、路径和 `Authorization` 发给 `/internal/v1/authz?app=<code>`，带上服务密钥。
3. 返回 200 才放行，并从返回头读取管理员信息；其他情况一律拒绝，包括超时和网络错误。结果可以缓存，只缓存 200，时间不超过 10 秒（账号权限中心本身缓存 20 秒，合计仍在 30 秒内）。

### 没有采用的方式

业务后端用公钥本地验签、把权限码放进 token：停用账号和修改权限要等 token 过期才生效，权限多了 token 也会很大。第一版不做，留作以后的可选项。

## 会话与 token

登录后拿到两样东西：短期的访问 token 和长期的续期凭证。访问 token 用来调用账号权限中心和各业务后端；续期凭证只用来换新的访问 token。

|  | 访问 token | 续期凭证 |
| --- | --- | --- |
| 形式 | JWT，带会话 ID `sid` | 随机串，库里只存哈希 |
| 有效期 | 默认 15 分钟 | 默认 7 天，闲置 24 小时失效，均可配置 |
| 存放位置 | 只在页面内存里，由壳库持有 | httpOnly、Secure、SameSite=Strict 的 cookie，路径限定为 `/api/v1/auth/` |
| 怎么带 | `Authorization: Bearer`，跨域调用业务后端也能用 | 浏览器只在续期和退出时自动带上 |

### 生命周期

1. **登录**：`POST /v1/auth/login` 校验密码，新建一条会话记录，返回访问 token，同时写入续期 cookie。
2. **刷新页面**：内存里的 token 丢失，壳库先调 `POST /v1/auth/refresh`，cookie 有效就拿到新 token，用户无感。
3. **续期**：访问 token 快过期，或业务后端返回 401 时，壳库续期一次再重试原请求；同一时刻多个请求只触发一次续期。续期失败才跳登录页，登录后回到原页面。
4. **轮换**：每次续期都换一个新的续期凭证。旧凭证在 10 秒内再次使用，返回同一组新凭证（兼容多个标签页同时续期）；超过 10 秒还在用旧凭证，视为被盗，整条会话作废。
5. **退出**：`POST /v1/auth/logout` 作废会话并清 cookie。

### 立即失效

- 每次 `authz` 和 `introspect` 都检查会话是否作废、账号是否停用，而不只是验签。
- 退出、停用账号、修改密码、管理员在管理页踢下线，都会作废对应会话。所有系统最晚 30 秒后拒绝：账号权限中心对 token 校验结果最多缓存 20 秒，SDK 对放行结果最多再缓存 10 秒。网关模式每个请求都调 `authz`，网关不缓存时最晚 20 秒；网关如果自己缓存鉴权结果，时间不要超过 10 秒。
- 修改角色或权限同样最晚 30 秒在所有系统生效（网关模式和 SDK 模式相同），不需要重新登录。

### 本地开发

子应用本地跑在 `localhost`，拿不到测试环境域名下的续期 cookie。账号权限中心提供开关 `DEV_LOGIN_ORIGINS`：只对列出的本地来源，在登录和续期的返回体里给出续期凭证，壳库在独立运行模式下把它存进 `sessionStorage`。这个开关只用于测试环境，生产配置了会拒绝启动。

## 信任边界与安全

系统里有四层信任级别，每一层只信任它下面的一层：

1. **浏览器**：完全不可信。它发来的请求头、参数、token 都要在服务端核验。
2. **门户和子应用的前端代码**：它们运行在同一个页面、同一个 JS 环境里，能拿到同一个访问 token，所以**任何一个子应用都等同于门户本身**。能不能上线子应用由发布权限把关。
3. **网关和业务后端**：持有本系统的服务密钥，只能代表本系统询问鉴权结果、推送本系统的声明文件。
4. **账号权限中心**：唯一的判断方，也是唯一持有签名密钥和账号数据的地方。

| 风险 | 对策 |
| --- | --- |
| 恶意或有漏洞的子应用读走 token、调用别的系统 | 子应用的上线等同改门户代码：发布要用本系统的发布密钥或 `admingate/apps:publish` 权限，每次发布记审计并在门户显示发布人。门户的 CSP 只允许加载本域名 `/apps/` 下的脚本。第一版不做 JS 沙箱，文档首页写明这一点 |
| 静态文件被篡改 | `/apps/` 的存储只有发布通道能写，Web 服务器只读；每次发布是新目录，不覆盖旧文件 |
| 访问 token 被盗 | 只放内存、15 分钟过期；续期凭证是 httpOnly cookie，页面脚本读不到；被盗用的续期凭证会因轮换检测作废整条会话 |
| 续期接口被跨站请求利用 | cookie 用 SameSite=Strict，续期和退出接口同时校验 `Origin` 必须是门户域名 |
| 伪造 `X-Admingate-*` 请求头 | 网关必须覆盖这些头，业务后端只接受网关流量，见「方式一：网关转发鉴权」 |
| 服务密钥泄露 | 一把密钥只能查询本系统的鉴权结果、推送本系统的声明文件，拿不到其他系统的权限码。支持多把同时有效，轮换不停机；库里只存哈希 |
| 系统代号被别人抢先注册 | 只有内网能注册，而且只能注册还没有服务密钥的代号；真正的后端部署时会明确报错。抢注者得不到该代号以外的任何权限，也不能往门户发布代码。在门户吊销那把密钥、新建一把即可 |
| 系统超级管理员越出本系统 | 他的角色只能包含本系统的权限码；账号、密钥、发布、系统设置都留在顶层，因为发布的代码运行在门户里，能以任何用户的身份操作 |
| 一个系统越权访问另一个系统 | `authz` 的 `app` 参数必须和服务密钥所属系统一致；返回的权限码只包含本系统的 |
| 业务后端漏写声明，接口裸奔 | 未登记的路由一律拒绝，不存在默认放行 |
| 暴力登录 | argon2id 哈希；按账号和 IP 限流；连续失败临时锁定账号 |
| 内部接口暴露到公网 | `/internal/`、`/metrics` 只监听内网端口，与公网端口分开 |
| 事后追查 | 账号、角色、权限、密钥、发布、回滚、会话的每次变更都记审计日志，可在门户查询 |

## 发布与回滚

子应用发布只有一条命令，由命令行工具 `admingate` 提供；前端项目通过 npm 包装直接用 `bunx admingate`，各项目不自己写部署脚本。

```bash
bunx admingate publish --env staging
```

这条命令依次完成：

1. **检查**：读取门户的 `/admingate-portal.json`，门户不支持本应用的接入协议版本就停止发布。
2. **打包**：执行项目的构建命令（默认 `bun run build`），生成入口 `index.js` 和分块文件。
3. **上传**：上传到 `<根目录>/<code>/<version>/`，每次发布是新目录，不覆盖旧文件。上传方式可插拔：第一版支持 SSH 目录、S3 兼容存储和本机目录（体验环境、CI 用）。
4. **注册**：调用 `POST /v1/apps/register`，提交 `code`、`name`、`entry`、`version`、`protocol`、`api_base` 和页面清单。门户随即切换到新版本，用户刷新即生效。

业务后端部署时用同一个工具执行 `admingate push`，推送声明文件，见「业务后端接入」。

各环境的差异写在子应用仓库的 `admingate.config.ts` 里：

```ts
export default {
  app: { code: 'orders', name: '订单系统', pages: [ /* 同清单 */ ] },   // 清单只写一次，子应用和发布命令共用
  environments: {
    staging: {
      server: 'https://admin-staging.example.com/api',
      apiBase: 'https://orders-api-staging.example.com',
      upload: { type: 'ssh', host: 'static-staging', dir: '/srv/admin/apps' },
    },
    production: {
      server: 'https://admin.example.com/api',
      apiBase: 'https://orders-api.example.com',
      upload: { type: 's3', bucket: 'admin-apps', prefix: 'apps', region: 'us-east-1' },   // endpoint 可选，用于 S3 兼容存储
    },
  },
}
```

### 版本与回滚

- 每次注册都记一条版本历史，存储里默认保留最近 10 个版本的文件。
- 回滚不重新打包：在门户管理页选历史版本，或执行 `bunx admingate rollback --env production <version>`，把 `entry` 指回旧地址。

### 发布鉴权

CI 里每个系统用自己的发布密钥（在门户的系统管理页生成，只能发布这一个系统）。人工发布和回滚用自己的账号，需要 `admingate/apps:publish` 权限。后端的 `admingate push --service-key-file` 不用事先准备凭据：它自己生成服务密钥并保存在后端旁边，见“账号权限中心”。其余凭据由命令行工具从环境变量读取，不写进仓库。

## 部署形态

推荐门户、账号权限中心、子应用静态文件放在同一个域名下的三条路径。这三条只配一次，以后新增系统不动反向代理。

| 路径 | 指向 |
| --- | --- |
| `/` | 门户静态文件 |
| `/api/` | `admingate-server` 的公网端口 |
| `/apps/` | 子应用静态文件的存储（目录或对象存储） |

同域部署时，门户、子应用、账号权限中心之间不涉及跨域，续期 cookie 只发给本域名的 `/api/v1/auth/`，一次登录全部系统可用。只有业务后端在各自的域名上，由它们放行门户域名的跨域请求；访问 token 走请求头，不依赖 cookie。

### 快速体验

`docker compose up` 启动 PostgreSQL、`admingate-server` 和门户（同一个 nginx 还托管 `/apps/` 下的子应用文件）；示例 Go 业务后端用 `--profile example` 按需启动。超级管理员由 `admingate-server init-admin` 命令创建，密码只在命令输出里显示一次。

README 的快速上手据此分几步：用 `admingate push` 推送声明文件（同时注册这两个系统），用 `admingate publish --env local` 发布两个示例子应用，再启动示例后端。之后可以用模板新建自己的子应用，加一个指向体验环境的 `local` 环境，发布到同一个门户。

### 生产部署

- `admingate-server` 是单个二进制或镜像，配置全部走环境变量：数据库地址、JWT 密钥、token 有效期、公网和内网两个监听地址。
- 启动时自动执行数据库迁移；版本升级只做向前兼容的迁移。
- 门户是静态文件，可以放任意 Web 服务器或对象存储；门户配置在启动时读取，改配置不用重新打包。
- 业务后端通过内网地址访问 `admingate-server` 的内部接口。

### 可用性与运维

账号权限中心在每个管理请求的路径上，它的可用性就是整个后台的可用性。

- **多实例**：`admingate-server` 不在本机保存状态，生产至少部署两个实例。会话和数据在 PostgreSQL；token 校验结果在各实例内存里缓存 20 秒，加上 SDK 最多 10 秒的放行缓存，撤销最晚 30 秒生效，不依赖 Redis。
- **签名密钥轮换**：支持多把签名密钥同时存在，按 `kid` 区分。新 token 用新密钥签，旧密钥保留到旧 token 全部过期后删除。
- **数据库升级**：迁移只做向前兼容的变更，滚动升级期间新旧实例可以同时运行。

出故障时的表现：

| 故障 | 表现 |
| --- | --- |
| 账号权限中心全部不可用 | 新登录失败；缓存未命中的管理请求一律拒绝（不放行）；已打开的页面显示错误提示。业务系统面向用户的前台不受影响 |
| 数据库不可用 | 同上；缓存还有效的请求（账号权限中心 20 秒内、SDK 10 秒内）仍可用 |
| 某个子应用的文件丢失或报错 | 只有这个系统显示错误页，其他系统正常；在门户回滚到上一版本即可 |
| 某个业务后端不可用 | 只影响这个系统的页面 |

性能目标，1.0 发布前压测验证：

- `authz` 缓存命中时，网关侧增加的延迟 p99 小于 2 毫秒；未命中时小于 20 毫秒。
- 单实例每秒处理 3000 次 `authz`。

监控：内网端口提供 `/healthz`、`/readyz` 和 Prometheus 格式的 `/metrics`，包括各系统的 `authz` 次数与结果（通过、401、403、未登记路由）、延迟、缓存命中率、登录失败次数、发布与回滚次数。日志为 JSON 格式，带请求 ID。建议对以下情况告警：`authz` 出错率升高；某个系统「未登记路由」的拒绝次数突增，这通常是忘了更新声明文件。

## 版本兼容

各部件独立发版，下面这些约定保证一边升级不会弄坏另一边。

| 对象 | 约定 |
| --- | --- |
| 子应用接入协议 | 清单里的 `protocol` 由壳库自动写入。门户构建时生成 `/admingate-portal.json`，写明支持哪些协议版本；`admingate publish` 先读这个文件，不支持就拒绝发布，避免发布后白屏 |
| 门户与壳库升级 | 子应用自带框架，门户和壳库升级不要求子应用重新发布；门户至少同时支持当前和上一个协议版本 |
| 子应用清单与 `ctx` | 字段只增不改；门户遇到不认识的字段直接忽略，子应用用到门户还没提供的 `ctx` 能力时由壳库给出明确报错 |
| 账号权限中心接口 | `/v1` 只增加字段、接口和错误码，不改含义、不删除，客户端对不认识的错误码按通用错误处理；破坏性改动走 `/v2`，旧版本至少保留一个大版本周期 |
| 声明文件 | 顶层带 `version: 1`；账号权限中心同时接受当前和上一个格式版本 |
| 网关请求头 | `X-Admingate-*` 在 1.0 冻结；之后只增加新头，不改、不删已有的头 |
| 各语言 SDK | 写明支持的账号权限中心最低版本；一致性测试按版本分组，SDK 声明通过哪一组 |

## 开源规范

开源仓库只放通用能力；任何具体公司的业务、品牌、域名、密钥和部署细节都不进仓库，使用方通过配置接入。

| 方面 | 要求 |
| --- | --- |
| 许可证 | Apache-2.0（带专利授权，企业使用更放心） |
| 去业务化 | 代码、默认配置、示例里只用 `example.com` 和通用示例系统；名称、Logo、主题色、默认语言都可配置 |
| 可插拔 | 存储 1.0 只做 PostgreSQL；文件上传支持 SSH 目录、S3 兼容存储和本机目录；登录 1.0 只做账号密码，留 OIDC 扩展点 |
| 前端不限框架 | 壳库不依赖任何前端框架；门户用 React + Chakra UI 3，只是门户自己的实现，子应用不受限制。1.0 的 `examples/` 提供 React 和原生 JS 子应用，CI 里把它们挂进同一个门户一起跑通 |
| 后端接入 | 1.0 提供 Go SDK 和 Nginx 网关转发鉴权示例，并在 CI 里跑通；`authz` 是普通 HTTP 接口，其他语言照接口文档也能接入 |
| 多语言文案 | 门户和壳库自带英文和中文，文案可覆盖；文档中英文各一份 |
| 接口约定 | 账号权限中心接口用 OpenAPI 描述，声明文件和子应用清单用 JSON Schema 描述；路径带 `/v1`，破坏性改动只在大版本出现 |
| 版本发布 | npm 包、服务端、命令行工具和 SDK 都按语义化版本发布，CHANGELOG 记录每个版本 |
| 上手 | README 里的快速上手：`docker compose up` 后发布两个示例子应用、启动示例后端；再用模板新建一个子应用并发布到同一个门户 |
| 安全 | 提供 SECURITY.md 和漏洞报告渠道；README 的「安全模型」一节写明子应用之间没有 JS 沙箱、安全默认值、网关转发鉴权的安全前提和三个等同超管的权限 |
| 质量 | GitHub Actions 跑测试和构建；官方 SDK 必须通过 `conformance/` 一致性测试；账号权限中心的每条拒绝规则都有测试 |
| 社区 | CONTRIBUTING.md、issue 和 PR 模板、行为准则；社区贡献新语言 SDK 按一致性测试验收，新框架适配包按示例子应用跑通验收 |

### 实现约束：功能不省，代码要轻

本文写到的能力都要做全；轻量体现在实现方式上，用下面几条约束代码体积和依赖：

- **服务端**：只用 Go 标准库的 `net/http`，不引入 Web 框架和 ORM。第三方依赖只有 PostgreSQL 驱动和 `golang.org/x/crypto`（argon2id）。
- **Go SDK**：只依赖标准库，业务后端引入后不会多出任何间接依赖。
- **命令行工具**：单个 Go 二进制，只额外依赖一个 YAML 解析库，负责把声明文件转成 JSON 再推送，所以服务端只需要处理 JSON。S3 兼容上传只实现需要用到的签名请求，不引入整套云厂商 SDK。
- **壳库**：没有第三方运行时依赖；React、Chakra 只是可选的 peer 依赖。
- **门户和模板**：只用 React、Chakra UI 3、react-router 三样，不再引入其他 UI 库或状态管理库；首屏只加载外框，子应用用到时才加载。
- **不做投机抽象**：只有一种实现的地方不加接口层；配置项只开放确实需要修改的值；不为还没提的需求预留扩展结构。
- **依赖要说明理由**：新增任何依赖，都要在 PR 里写明为什么标准库或现有代码做不到。

## 路线图

直接做到 1.0 稳定版：接口和接入协议一次定型，之后只做兼容改动。后端官方 SDK 先只有 Go。

1. **1.0 稳定版（一次到位）**
    - 账号权限中心：登录、会话与续期、管理员、角色、权限码、路由表、各系统自己的角色和超级管理员、系统注册与版本、服务密钥与发布密钥、`authz` 与 `introspect` 内部接口、审计、健康检查与指标。
    - 前端：壳库（与框架无关）、React 适配包、Chakra 主题包、门户（React + Chakra UI 3）、子应用模板（React + Chakra UI 3，另有原生 JS 模板，用来证明接入协议不依赖框架）。
    - 后端：Go SDK、一致性测试（先只跑 Go）、Nginx 网关转发鉴权示例（附 Traefik、Caddy 配置要点）。
    - 命令行工具：`publish`、`rollback`、`versions`、`push`；上传支持 SSH 目录、S3 兼容存储和本机目录。
    - 部署：docker compose 体验环境、生产部署文档。
    - 冻结：账号权限中心接口 `/v1`、声明文件格式、网关请求头、子应用接入协议（清单与 `ctx`）。
    - 验收：一个真实的管理后台前端作为子应用、一个真实的 Go 后端用 Go SDK 接入，在测试环境跑通登录、菜单、接口权限拦截、发布与回滚；用模板新建的子应用和原生 JS 子应用在同一个门户里切换使用；Go SDK 通过一致性测试；达到「可用性与运维」里的性能目标。
2. **1.x 按需增加（都是兼容改动，不影响已接入的系统）**
    - Vue 等框架的适配包，Vue、Svelte 等模板，Svelte、Angular、Solid 示例子应用；Node/TS、Java、Python 官方 SDK；Traefik、Caddy、Envoy、ingress-nginx 完整示例配置；老系统 iframe 接入；OIDC 登录；同框架子应用共享依赖。
