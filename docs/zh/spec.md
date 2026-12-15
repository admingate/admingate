# AdminGate 1.0 实现规格

> 本文是 [`docs/spec.md`](../spec.md) 的中文译本。两者不一致时以英文版为准。

本文是 AdminGate 各部件（服务端、命令行工具、SDK、壳库、门户、模板）之间所有约定的唯一依据。产品层面的设计见 `docs/zh/design.md`。代码与本文不一致时，在同一个 PR 里改掉其中一方。

下文用到的名称：

| 对象 | 取值 |
| --- | --- |
| Go 模块（服务端 + 命令行工具） | `github.com/admingate/admingate`（根目录 `go.mod`） |
| Go SDK 模块 | `github.com/admingate/admingate/sdk/go`（独立 `go.mod`，只用标准库），包名 `admingate` |
| npm 包 | `admingate`（壳库、`admingate/react`、`admingate/chakra`、`admingate/standalone`、命令行）、`create-admingate`（模板） |
| 二进制 | `admingate-server`、`admingate`（命令行工具） |
| 接入协议版本（子应用 ⇄ 门户） | `1` |
| 声明文件版本 | `1` |

## 1. 实现约束

- 服务端：Go 标准库 `net/http` + `log/slog`。第三方依赖只有 `github.com/jackc/pgx/v5` 和 `golang.org/x/crypto`（argon2id）。不用 Web 框架，不用 ORM，直接写 SQL。
- SDK：只用标准库。
- 命令行工具：标准库 + `gopkg.in/yaml.v3`。S3 上传 = 手写 SigV4 的 PUT/DELETE/LIST（不用 AWS SDK）。SSH 上传 = 调用系统的 `ssh` 二进制（`tar` 流），所以 `~/.ssh/config` 里的主机别名可用。
- 壳库：零运行时依赖。门户和模板：React 19、`@chakra-ui/react` 3（加上它的 peer 依赖 `@emotion/react`）、react-router 7（仅模板；门户不需要）。运行时不再有其他依赖。
- 只有一个实现的地方不加接口；没人会改的值不做配置项。每个新依赖都要在 PR 里说明理由。
- 门户和壳库里所有用户可见的文字都来自 `en` / `zh-CN` 文案表，可以通过配置覆盖。

## 2. 权限码

- 完整权限码：`<app>/<module>:<action>`，例如 `orders/refund:approve`。短码部分的正则：`^[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*$`。
- 系统代号正则：`^[a-z][a-z0-9-]{1,31}$`。保留：`admingate`、`api`、`apps`、`assets`、`login`，即系统代号可能撞上的所有门户顶层路径（`/api/`、`/apps/`、`/assets/`、`/login`；`/_admin` 和 `/_account` 本来就不可能匹配该正则）。服务端、命令行工具、壳库、门户、`create-admingate` 和 JSON Schema 都用同一份列表。
- 子应用、声明文件和 SDK 调用里写短码，按系统代号补上前缀。已经包含 `/` 的字符串视为完整权限码。
- 路由的 perm 取值 `public` = 不需要登录。
- AdminGate 自身的权限码（系统 `admingate`，内置，启动时写入，`type=api`）：
  `admingate/admins:read`、`admingate/admins:write`、`admingate/sessions:write`、
  `admingate/roles:read`、`admingate/roles:write`、`admingate/permissions:write`、
  `admingate/apps:read`、`admingate/apps:write`、`admingate/apps:publish`、
  `admingate/keys:write`、`admingate/audit:read`。
- 超级管理员（`admins.is_super`，即“顶层”超级管理员）通过所有检查。只有超级管理员能创建或修改另一个超级管理员，或授予 `is_super`。
- 顶层的非超级管理员委派规则（超级管理员不受限）；违反时返回 403 `forbidden`：
  - 只能创建、修改、删除权限集合（修改前和修改后）⊆ 自己有效权限的角色；
  - 只能分配（创建管理员 / `role_ids`）权限 ⊆ 自己权限的角色；
  - 只能修改、重置密码、停用、踢下线有效权限 ⊆ 自己权限的管理员。仅停用账号或踢下线时，不计各系统自己授予的角色：这两个操作不会让操作者得到任何权限，任何系统也不应该能让一个账号停用不了；
  - 不能通过 `PATCH /v1/admin/admins/{id}` 修改自己的（顶层）`role_ids`、`enabled`、`is_super` 或密码（改自己的密码用 `POST /v1/auth/password`）。
  - PATCH 里与当前值相同的字段（`role_ids` 按集合比较）不算修改，不做检查。
- `admingate/apps:write`、`admingate/keys:write` 和 `admingate/apps:publish` 实际上等同超级管理员（发布的 JavaScript 运行在门户源下；`api_base` 会收到用户的 token）。

### 2.1 每个系统自己管权限

账号和登录是共用的，权限不集中管理。分两层：

- **系统超级管理员**（`app_admins`）：通过本系统的所有检查，以后新声明的权限码也自动包含；对其他系统没有任何权限。每个系统创建时就有一个：创建它的管理员（或顶层超级管理员用 `owner_id` 指定的人），或注册它的那把注册密钥的归属人。只有顶层超级管理员能任命和撤换，随时可以。
- **系统角色**（`roles.app_code` = 该系统）：只能包含本系统的权限码；由本系统超级管理员通过 `/v1/admin/apps/{code}/…` 创建、修改、授予。名称在系统内唯一。
- **顶层角色**（`roles.app_code` = `''`）：可以包含任意系统和 AdminGate 自身的权限码；通过 `/v1/admin/roles` 和管理员的 `role_ids` 管理。管理员的有效权限是两类角色的并集；改一类不会动另一类。
- 系统超级管理员能看到所有账号（id、用户名、名称、是否启用），因为授权的对象是已有账号；但不能创建、修改、停用账号或踢下线，也不能管理密钥、版本和系统设置，这些操作的影响都会超出本系统（见上一条）。
- authz、introspect、`ctx.user.isSuper` 和 SDK 里的 `is_super` 表示“本系统的超级管理员”：本系统超级管理员和顶层超级管理员都为 true。
- 上面的委派规则把系统超级管理员视为持有本系统的全部权限码；非超级管理员如果自己不是某系统的超级管理员，就不能修改该系统的超级管理员或把其踢下线。

### 2.2 注册密钥

注册密钥（`agr_…`）让部署流水线自己注册系统，不用有人先打开门户。用它第一次执行 `admingate push` 或 `admingate publish` 时，如果系统代号不存在就创建系统，密钥的归属人成为该系统超级管理员。之后它可以推送、发布、回滚、查看版本、签发服务密钥，但**只限由它注册的系统**：在门户里创建的、或由别的密钥注册的系统 → 403 `forbidden`。它不能当作服务密钥用于 authz/introspect，也不能当作访问 token。换发会替换密钥、保留它的系统；吊销后永久失效（它的系统继续运行，之后要改用各自的密钥）。两者都不影响它签发过的服务密钥（名称 `auto`，创建者 `register-key:<名称>`）；如果是泄露，这些也要一并吊销。持有它等同超级管理员级别，和 `admingate/apps:publish` 一样；建议每个团队一把。

## 3. Token 与会话

- 访问 token：JWT HS256，header `{"alg":"HS256","typ":"JWT","kid":"<kid>"}`，claims `{"iss":"admingate","sub":"<admin id>","sid":"<session id>","iat":..,"exp":..}`。有效期 `ADMINGATE_ACCESS_TTL`（默认 `15m`）。
- 签名密钥：`ADMINGATE_JWT_KEYS="kid1:<base64 secret>,kid2:<base64 secret>"`。第一把用来签名，所有密钥都用来验签。base64 解码后不足 32 字节则启动失败。
- 续期凭证：32 字节随机数，base64url（无填充）。存 sha256 十六进制。Cookie `admingate_refresh`，`HttpOnly; SameSite=Strict; Path=$ADMINGATE_COOKIE_PATH（默认 /api/v1/auth/）`，除非 `ADMINGATE_COOKIE_SECURE=false`，否则带 `Secure`。Max-Age = 会话的绝对过期时间。
- 会话：绝对有效期 `ADMINGATE_SESSION_TTL`（默认 `168h`），闲置超时 `ADMINGATE_SESSION_IDLE`（默认 `24h`）。`last_active_at` 在续期时以及 authz/introspect 缓存未命中时更新，每个会话每分钟最多更新一次。
- 轮换：每次成功续期都签发新的续期凭证；上一个的哈希存进 `prev_refresh_hash`，同时记 `rotated_at`。在 `rotated_at` 之后 10 秒内出示上一个凭证，返回新的访问 token，且**不**设置 cookie（浏览器已经从并发的那次调用拿到了最新的凭证）。超过 10 秒再出示它，或出示任何与 `prev_refresh_hash` 匹配的更旧凭证，整条会话作废（`revoke_reason = 'refresh_reuse'`）并返回 401。
- 作废的触发条件：退出、停用管理员、修改密码（该管理员除发起修改的会话以外的所有会话）、在门户踢下线。每次 authz/introspect 都检查会话未作废、未过期、未闲置超时、管理员已启用。结果在每个服务端实例上按 token 缓存 20 秒，SDK 对放行结果默认缓存 10 秒（§11），所以作废和权限变更端到端在 30 秒内生效。
- Origin 检查：`ADMINGATE_PORTAL_ORIGINS`（逗号分隔，例如 `https://admin.example.com`）。`POST /v1/auth/refresh` 和 `/v1/auth/logout` 要求 `Origin` 头在 `PORTAL_ORIGINS ∪ DEV_LOGIN_ORIGINS` 之内，否则 403。`POST /v1/auth/login` 在 `Origin` 存在且不在该并集内时拒绝；没有 Origin（命令行工具）时允许。
- 开发登录：`ADMINGATE_DEV_LOGIN_ORIGINS`（逗号分隔，例如 `http://localhost:5173`）。对 Origin 在该列表中的请求：所有 `/v1/*` 接口允许跨域（`Access-Control-Allow-Origin: <origin>`、`Allow-Credentials: true`、`Allow-Headers: Authorization, Content-Type`，方法 GET POST PUT PATCH DELETE），登录和续期的 JSON 返回体里带 `refresh_token`，续期和退出接受请求体里的 `{"refresh_token": "..."}` 代替 cookie。壳库把开发登录的续期凭证存在 `sessionStorage`（按标签页，关闭浏览器即清除），绝不用 `localStorage`。如果 `ADMINGATE_ENV=production` 且 `ADMINGATE_DEV_LOGIN_ORIGINS` 非空，服务端拒绝启动。
- 登录保护：密码用 argon2id（`m=64MiB, t=3, p=2`，16 字节盐，32 字节密钥，PHC 字符串 `$argon2id$v=19$m=65536,t=3,p=2$<salt>$<hash>`）。每个实例内存限流：每 IP 每分钟 10 次、每用户名每分钟 5 次 → 429。连续失败 10 次锁定账号 15 分钟（`locked_until`）→ 423，`error=account_locked`。用户名不存在时也计算一次 argon2 哈希（时间大致恒定）。密码最短 10 位。
  顺序：用户名不匹配 `^[A-Za-z0-9._@-]{1,64}$` → 401（只计入 IP 计数）；IP 超限 → 429，不动用户名计数。停用的账号和密码错误返回同样的 401 `invalid username or password`；锁定的账号在返回 423 之前仍计算一次 argon2 哈希。每个实例同时最多运行 4 个 argon2 运算；等待超过 3 秒的请求返回 429。`POST /v1/auth/password` 限制为每个管理员每分钟 5 次，`old_password` 错误与登录失败计入同一个锁定计数（锁定后返回 423）。
- 用户名不区分大小写：以小写存储，`lower(username)` 唯一，登录时按小写比较。
- 客户端 IP：`RemoteAddr`；`ADMINGATE_TRUST_PROXY=true` 时取 `X-Forwarded-For` 最右边一跳（受信代理追加的那一跳）。代理应覆盖该头（`proxy_set_header X-Forwarded-For $remote_addr;`）。

## 4. 服务端配置（环境变量）

| 变量 | 默认值 | 含义 |
| --- | --- | --- |
| `ADMINGATE_DATABASE_URL` | —（必填） | PostgreSQL DSN |
| `ADMINGATE_DB_SCHEMA` | `admingate` | 所有表所在的 schema（不存在则创建） |
| `ADMINGATE_LISTEN` | `:8080` | 公网端口：`/v1/*` |
| `ADMINGATE_INTERNAL_LISTEN` | `:8081` | 内网端口：`/internal/v1/*`、`/healthz`、`/readyz`、`/metrics` |
| `ADMINGATE_JWT_KEYS` | —（必填） | 见 §3 |
| `ADMINGATE_ACCESS_TTL` / `_SESSION_TTL` / `_SESSION_IDLE` | `15m` / `168h` / `24h` | Go duration 格式 |
| `ADMINGATE_COOKIE_PATH` / `_COOKIE_SECURE` | `/api/v1/auth/` / `true` | |
| `ADMINGATE_PORTAL_ORIGINS` | —（必填） | |
| `ADMINGATE_DEV_LOGIN_ORIGINS` | 空 | |
| `ADMINGATE_ENV` | `production` | 只能是 `production`、`staging`、`development` 或 `test`，其他值拒绝启动 |
| `ADMINGATE_TRUST_PROXY` | `false` | |
| `ADMINGATE_VERSION_KEEP` | `10` | 每个系统保留的版本数 |
| `ADMINGATE_LOG_LEVEL` | `info` | |

子命令：`admingate-server`（运行服务）、`admingate-server init-admin --username <u> [--name <n>]`（创建超级管理员，随机生成 20 位密码并只打印一次；用户名已存在则失败）、`admingate-server version`。运行服务和 init-admin 时在 PostgreSQL advisory lock 下自动执行迁移；迁移只向前、只做增量。

## 5. 数据模型（PostgreSQL，schema `$ADMINGATE_DB_SCHEMA`）

```
admins(id bigserial pk, username text unique, name text, password_hash text, enabled bool, is_super bool,
       failed_logins int default 0, locked_until timestamptz, created_at, updated_at)
sessions(id text pk /* 22-char random */, admin_id → admins, refresh_hash text unique, prev_refresh_hash text,
         rotated_at timestamptz, created_at, last_active_at, expires_at, ip text, user_agent text,
         revoked_at timestamptz, revoke_reason text)
roles(id bigserial pk, app_code text default '' /* '' = top-level role */, name text, description text, created_at, updated_at,
      unique(app_code, name))
role_permissions(role_id → roles on delete cascade, perm text, pk(role_id, perm))
admin_roles(admin_id → admins on delete cascade, role_id → roles on delete cascade, pk(admin_id, role_id))
apps(code text pk, name text, entry text null, styles jsonb default '[]', version text null, protocol int null,
     api_base text default '', pages jsonb default '[]', sort int default 0, enabled bool default true,
     published_by text, published_at timestamptz, created_at, updated_at,
     register_key_id → register_keys null /* the key that registered it; null = created by an admin */)
app_admins(app_code → apps on delete cascade, admin_id → admins on delete cascade, created_at,
           pk(app_code, admin_id)) /* super admins of one app */
register_keys(id bigserial pk, name text, owner_id → admins /* super admin of the apps it registers */,
              key_hash text unique, key_prefix text, created_by text, created_at, last_used_at, revoked_at)
app_versions(id bigserial pk, app_code → apps on delete cascade, version text, name text, entry text, styles jsonb,
             protocol int, api_base text, pages jsonb, published_by text, created_at, unique(app_code, version))
permissions(code text pk /* full */, app_code text, name text, type text /* 'menu'|'api' */, sort int,
            unused bool default false, created_at, updated_at)
routes(app_code text, idx int, method text /* '' = any */, path text, perm text /* full code or 'public' */,
       pk(app_code, idx))
app_keys(id bigserial pk, app_code → apps on delete cascade, kind text /* 'service'|'publish' */, name text,
         key_hash text unique, key_prefix text /* first 12 chars, for display */, created_by text,
         created_at, last_used_at, revoked_at)
audit_log(id bigserial pk, at timestamptz, actor_type text /* 'admin'|'key'|'system' */, actor_id text,
          actor_name text, action text, target_type text, target_id text, before jsonb, after jsonb, ip text)
```

密钥：服务密钥为 `ags_` + 32 字节随机数 base64url，发布密钥为 `agp_` + …，注册密钥为 `agr_` + …。只在创建时显示一次；存 sha256 十六进制。

审计动作（至少包括）：`auth.login`、`auth.login_failed`、`auth.logout`、`auth.password_changed`、`session.revoked`、`admin.created`、`admin.updated`、`role.created`、`role.updated`、`role.deleted`、`permission.deleted`、`app.created`、`app.updated`、`app.published`、`app.rolled_back`、`app.manifest_pushed`、`app.member_updated`、`app.super_granted`、`app.super_revoked`、`key.created`、`key.revoked`、`register_key.created`、`register_key.rotated`、`register_key.revoked`。`before`/`after` 里绝不包含密码哈希或密钥。

## 6. HTTP 接口

所有请求体和返回体都是 JSON（`Content-Type: application/json`）。错误：`{"error":"<code>","message":"<给人看的英文说明>"}`。通用错误码：`bad_request` 400、`unauthenticated` 401、`forbidden` 403、`not_found` 404、`conflict` 409、`account_locked` 423、`rate_limited` 429、`internal` 500。用户可以自行修正的问题有专门的错误码：`invalid_app_code` 400（创建系统、注册）、`invalid_username` 400 和 `username_taken` 409（创建管理员）、`permission_in_use` 409（在系统内删除权限码）、`password_too_short` 400（创建/修改管理员、修改密码）、`wrong_password` 400（修改密码：`old_password` 不正确）、`unsupported_protocol` 400（注册）；内网端口：`invalid_service_key` 500、`route_not_declared` 403。客户端按错误码显示自己的本地化文案（门户的 `en`/`zh-CN` 文案表包含所有错误码，未知错误码显示通用文案）；`message` 供日志和命令行使用。1.x 可能新增错误码，客户端必须对未知错误码做通用处理。时间戳为 RFC 3339 字符串。管理员、角色、密钥的 ID 是 JSON 数字。列表接口返回 `{"items":[...]}`。

`Authorization: Bearer <token>`，token 为访问 JWT，或（仅在注明处）`agp_` 发布密钥或 `agr_` 注册密钥。下文“`code` 的发布密钥”同时接受注册了 `code` 的那把注册密钥。

### 6.1 公网端口（`/v1`，反向代理挂在 `/api/` 下）

| 方法与路径 | 鉴权 | 请求 → 返回 |
| --- | --- | --- |
| `POST /v1/auth/login` | 无 | `{username,password}` → `{access_token, expires_at, refresh_token?}` + Set-Cookie |
| `POST /v1/auth/refresh` | cookie（开发模式可用请求体） | `{refresh_token?}` → `{access_token, expires_at, refresh_token?}`（轮换时 + Set-Cookie） |
| `POST /v1/auth/logout` | cookie（开发模式可用请求体） | → 204，清除 cookie，作废会话。即使已经无效也总是 204。 |
| `GET /v1/auth/profile` | JWT | → `Profile` |
| `POST /v1/auth/password` | JWT | `{old_password,new_password}` → 204；作废该管理员的其他会话 |
| `GET /v1/apps` | JWT | → `{"items":[App]}`：已启用、已发布、且用户在该系统至少有一个权限码、或是该系统超级管理员的系统（顶层超管：全部）。按 `sort, code` 排序。 |
| `GET /v1/admin/apps` | `apps:read` | → 所有系统，含停用和未发布的，`AppAdmin` |
| `POST /v1/admin/apps` | `apps:write` | `{code,name,sort?,api_base?,owner_id?}` → `AppAdmin` 201。`owner_id`：新系统的超级管理员，默认是调用者；指定别人需要顶层超级管理员 |
| `PATCH /v1/admin/apps/{code}` | `apps:write` | `{name?,sort?,enabled?,api_base?}` → `AppAdmin` |
| `GET /v1/admin/apps/{code}/versions` | `apps:read`，或 `code` 的发布密钥 | → `{"items":[AppVersion]}`，最新的在前（`admingate versions` 用 `ADMINGATE_PUBLISH_KEY` 调用它） |
| `POST /v1/apps/register` | `code` 的发布密钥，或 JWT + `apps:publish` | `RegisterRequest` → `{"app":AppAdmin,"pruned":["<version>",...]}`。系统不存在时创建（JWT：调用者成为其超级管理员；注册密钥：密钥归属人成为其超级管理员）。该版本已存在时 409。`protocol` 不为 1 时 400 `unsupported_protocol`。 |
| `POST /v1/apps/rollback` | `code` 的发布密钥，或 JWT + `apps:publish` | `{code,version}` → `AppAdmin` |
| `GET /v1/admin/apps/{code}/keys` | `apps:read` | → `{"items":[Key]}`（不含密钥明文） |
| `POST /v1/admin/apps/{code}/keys` | `keys:write` | `{kind:"service"|"publish",name}` → `Key` + `"secret":"ags_..."` 201 |
| `DELETE /v1/admin/apps/{code}/keys/{id}` | `keys:write` | → 204（设置 `revoked_at`） |
| `GET /v1/admin/apps/{code}/members` | `code` 的超级管理员 | → `{"items":[Member]}`：所有账号及其在本系统的权限 |
| `PUT /v1/admin/apps/{code}/members/{id}` | `code` 的超级管理员 | `{role_ids}`（本系统的角色，整体替换）→ `Member` |
| `PUT`、`DELETE /v1/admin/apps/{code}/super-admins/{id}` | 顶层超级管理员 | 任命 / 撤换 → `Member`；幂等 |
| `GET`、`POST /v1/admin/apps/{code}/roles`，`PATCH`、`DELETE …/roles/{id}` | `code` 的超级管理员 | 同下面的 `/v1/admin/roles`，对象是本系统的角色；包含其他系统的权限码 → 400 |
| `GET`、`DELETE /v1/admin/apps/{code}/permissions` | `code` 的超级管理员 | 同下面的 `/v1/admin/permissions`，只限本系统；顶层角色仍包含该权限码时 `DELETE` → 409 `permission_in_use` |
| `GET /v1/admin/register-keys` | `apps:read` | → `{"items":[RegisterKey]}`（不含密钥明文） |
| `POST /v1/admin/register-keys` | `keys:write` | `{name,owner_id?}`（`owner_id` 规则同创建系统）→ `RegisterKey` + `"secret":"agr_..."` 201 |
| `POST /v1/admin/register-keys/{id}/rotate` | `keys:write` | → `RegisterKey` + 新的 `secret`；旧密钥立即失效 |
| `DELETE /v1/admin/register-keys/{id}` | `keys:write` | → 204（设置 `revoked_at`） |
| `GET /v1/admin/admins` | `admins:read` | → `{"items":[AdminInfo]}` |
| `POST /v1/admin/admins` | `admins:write` | `{username,name,password,role_ids?,is_super?}` → `AdminInfo` 201 |
| `PATCH /v1/admin/admins/{id}` | `admins:write` | `{name?,enabled?,role_ids?,password?,is_super?}` → `AdminInfo`。停用或重置密码会作废该管理员的所有会话。 |
| `GET /v1/admin/admins/{id}/sessions` | `admins:read` | → `{"items":[Session]}` 有效会话 |
| `DELETE /v1/admin/admins/{id}/sessions/{sid}` | `sessions:write` | → 204 |
| `DELETE /v1/admin/admins/{id}/sessions` | `sessions:write` | → 204（全部） |
| `GET /v1/admin/roles` | `roles:read` | → `{"items":[Role]}`：顶层角色 |
| `POST /v1/admin/roles` | `roles:write` | `{name,description?,permissions:[fullcode]}` → `Role` 201 |
| `PATCH /v1/admin/roles/{id}` | `roles:write` | 同样的字段，均可选 → `Role` |
| `DELETE /v1/admin/roles/{id}` | `roles:write` | → 204 |
| `GET /v1/admin/permissions` | `roles:read` | `?app=` 可选 → `{"items":[Permission]}`，按 app、sort、code 排序 |
| `DELETE /v1/admin/permissions?code=<full>` | `permissions:write` | 仅当 `unused=true` 时（否则 409）；同时从角色中移除 → 204 |
| `GET /v1/admin/audit` | `audit:read` | `?before_id=&limit=(≤200, 默认 50)&action=&actor=&target_type=&target_id=` → `{"items":[AuditEntry],"next_before_id":n|null}` |

数据结构：

```
Profile     {id, username, name, is_super, super_apps:[{code,name}], roles:[{id,app_code,name}], permissions:[fullcode]}   // super: permissions = []
App         {code, name, entry, styles:[url], version, protocol, api_base, pages:[Page], sort}
AppAdmin    App + {enabled, published_by, published_at, created_at, updated_at}   // entry/version/protocol may be null
AppVersion  {version, name, entry, styles, protocol, api_base, pages, published_by, created_at, current:bool}
Page        {path, title, perm?, menu?, icon?}       // perm is a SHORT code, as written in the sub-app
RegisterRequest {code, name, version, entry, styles:[url], protocol, api_base, pages:[Page]}
Key         {id, app_code, kind, name, key_prefix, created_by, created_at, last_used_at, revoked_at}
AdminInfo   {id, username, name, enabled, is_super, role_ids:[id], super_apps:[code], app_roles:["<app>/<role>"], locked_until, created_at, updated_at}   // role_ids: top-level roles
Session     {id, created_at, last_active_at, expires_at, ip, user_agent}
Role        {id, app_code, name, description, permissions:[fullcode], created_at, updated_at}
Permission  {code, app_code, name, type, sort, unused}
Member      {id, username, name, enabled, is_super, is_app_super, role_ids:[id], via_top}   // role_ids: roles of this app; via_top: a top-level role also grants codes of it
RegisterKey {id, name, owner_id, owner, key_prefix, apps:[code], created_by, created_at, last_used_at, revoked_at}
AuditEntry  {id, at, actor_type, actor_id, actor_name, action, target_type, target_id, before, after, ip}
```

`version` 格式：匹配 `^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$` 的任意字符串（命令行工具用 `<package.json version>-<git 短 SHA>`，不在 git 里时用 `<timestamp>`）。`entry`/`styles` 必须匹配 `^/apps/<code>/<version>/[A-Za-z0-9._/-]+$`，且是规整路径（没有 `.`/`..` 段，没有 `//`）。

版本保留：注册后保留最新的 `ADMINGATE_VERSION_KEEP` 个版本加上当前版本；其余从 `app_versions` 删除，并在 `pruned` 里返回它们的版本号（命令行工具删除对应文件）。

### 6.2 内网端口

| 方法与路径 | 鉴权 | 行为 |
| --- | --- | --- |
| 任意方法 `/internal/v1/authz?app=<code>` | `X-Admingate-Service-Key: ags_...` | 见 §6.3 |
| `POST /internal/v1/introspect` | 服务密钥 | `{token}` → `{active:false}` 或 `{active:true, admin_id, username, name, is_super, permissions:[该密钥所属系统的短码]}` |
| `PUT /internal/v1/apps/{code}/manifest` | `{code}` 的服务密钥，或注册密钥（§2.2；系统不存在时创建，名称取 `name`） | 请求体 = JSON 格式的声明文件（§7）→ `{"permissions":n,"routes":n,"unused":["fullcode",...]}` |
| `POST /internal/v1/apps/{code}/service-keys` | 注册了 `{code}` 的那把注册密钥 | → `Key` + `"secret":"ags_..."` 201 |
| `GET /healthz` | 无 | 200 `ok`（进程存活） |
| `GET /readyz` | 无 | 数据库 ping < 1 秒时 200，否则 503 |
| `GET /metrics` | 无 | Prometheus 文本格式 |

服务密钥缺失、未知、已撤销，或所属系统不是 `app` / `{code}` → **500** `{"error":"invalid_service_key"}`（这是配置错误；对网关来说绝不能看起来像用户的 401/403）。注册密钥只由命令行使用，按普通规则返回：未知或已吊销 → 401，不是它注册的系统 → 403。

### 6.3 authz 判断（只在服务端实现一次）

输入：系统代号、原始方法、原始路径、`Authorization` 头。

1. 原始方法和 URI 取自 `X-Original-Method` + `X-Original-URI`（nginx）或 `X-Forwarded-Method` + `X-Forwarded-Uri`（Traefik、Caddy）；都没有时退回 authz 请求自身的方法和 `uri` 查询参数。去掉查询串。缺失 → 400。如果同时出现任一 `X-Original-*` 头和任一 `X-Forwarded-Method`/`X-Forwarded-Uri` 头 → 400 `bad_request`（Traefik/Caddy 会透传客户端的头，客户端可能注入 `X-Original-*`）。
2. `OPTIONS` → 200，不带管理员信息头（CORS 预检从不携带凭据）。
3. 用 `<METHOD> <path>` 匹配该系统的路由表。匹配用每个系统一个、由路由构建的 `net/http.ServeMux`（Go 1.22 模式语法：`{id}` 匹配一段，`{rest...}` 匹配余下部分，`GET` 同时匹配 `HEAD`，不带方法的模式匹配任意方法）。路由变化时构建；保存在内存中，最多每 5 秒从数据库刷新一次（所以推送在 5 秒内到达所有实例）。没有匹配，或 ServeMux 会重定向（路径不规整）→ 403 `route_not_declared`。以下情况在匹配前也返回 `route_not_declared`：转义后的路径包含 `%2f`、`%2e` 或 `%5c`（不区分大小写），路径包含 `;` 或 `\`，或 `path.Clean(path) != path`（保留末尾的 `/`）。
4. 路由 perm 为 `public` → 200，不带管理员信息头。
5. 校验 token（签名、exp、会话记录有效、管理员已启用）。无效或缺失 → 401 `unauthenticated`。token 校验结果按 token 缓存 20 秒（只缓存通过的结果；缓存键 = token 的 sha256；加上 SDK 10 秒的放行缓存，满足 §3 承诺的 30 秒撤销时限；公网端口的写请求不走这个缓存）。服务密钥缓存 30 秒，未知或已撤销的也缓存（负缓存）。
6. 超级管理员（顶层或本系统的），或所需的完整权限码在管理员的权限集合中 → 200，否则 403 `forbidden`。

200 返回头（冻结的网关约定）：

| 头 | 值 |
| --- | --- |
| `X-Admingate-Admin-Id` | 管理员 ID |
| `X-Admingate-Admin-Name` | 显示名称，经过 `url.QueryEscape` |
| `X-Admingate-Permissions` | 管理员在本系统的权限，短码，逗号分隔，已排序（超级管理员为空） |
| `X-Admingate-Super` | `true` 或 `false` |

每个 authz 返回的返回体：`{"allow":bool,"error"?:code,"admin"?:{id,name,username,is_super,permissions:[short]}}`。

### 6.4 指标（名称属于约定的一部分）

`admingate_authz_total{app,result}`（result：`allow`、`unauthenticated`、`forbidden`、`route_not_declared`、`invalid_service_key`、`error`）、`admingate_authz_duration_seconds` 直方图、`admingate_token_cache_total{result="hit"|"miss"}`、`admingate_login_total{result="ok"|"failed"|"locked"|"rate_limited"}`、`admingate_publish_total{app,action="publish"|"rollback"}`、`admingate_http_requests_total{port="public"|"internal",code}`。日志：通过 slog 输出 JSON，每个请求一行，带 `request_id`（取自 `X-Request-Id` 或自动生成）、方法、路径、状态码、耗时。

## 7. 声明文件 `admingate.yaml`

```yaml
version: 1
app: orders
name: Orders              # optional; display name when a registration key creates the app
permissions:
  - { code: "order:view",     name: "View orders" }              # type defaults to api
  - { code: "refund:approve", name: "Approve refunds", type: api, sort: 20 }
  - { code: "report:menu",    name: "Reports menu", type: menu }
routes:
  - { match: "GET /admin/orders",                perm: "order:view" }
  - { match: "POST /admin/refunds/{id}/approve", perm: "refund:approve" }
  - { match: "GET /admin/health",                perm: "public" }
```

规则：`match` 为 `"<METHOD> <path>"` 或 `"ANY <path>"`；METHOD ∈ GET HEAD POST PUT PATCH DELETE；path 以 `/` 开头，且是合法的 ServeMux 路径。`perm` 是已声明的短码或 `public`。重复或冲突的模式 → 400；服务端按下标指出有问题的条目（`routes[2] "GET /a/{name}" conflicts with routes[0] ...`、`permissions[1] ...`），命令行工具把每个下标映射回 YAML 行号，输出 `admingate.yaml:<line>: <message>`（本地校验错误也用同样的格式）。命令行工具把 YAML 转成 JSON（字段名相同，`perm` 和 `code` 仍是短码）后 PUT；服务端补上权限码前缀，upsert 权限码（更新 name/type/sort，`unused=false`），把该系统未出现的权限码标记为 `unused=true`（从不删除），并在一个事务里替换路由表。JSON Schema：`schema/admingate.schema.json`。

## 8. 子应用接入协议 1（冻结）

TypeScript 类型在 `packages/admingate/src/types.ts`（以它为准）。概要：

```ts
defineApp({ code, name, pages, mount(el, ctx), unmount(el) }) // returns the same object + protocol: 1
```

- 构建产物：一个 ES 模块入口（`index.js`），默认导出是 `defineApp(...)` 的结果；分块按相对路径加载（Vite `base: './'`）；CSS 输出为文件。命令行工具读取 `dist/.vite/manifest.json` 找到入口文件及其 CSS（`styles`）。
- `code`、`name`、`pages` 同时写在 `admingate.config.ts` 的 `app` 下（纯数据，命令行工具在发布时求值）。模板从那里导入，所以只写一次。
- 门户加载 `/orders/...` 的顺序：注册表条目 → 当前页面有 `perm` 且用户没有该权限 → 无权限页，什么都不加载。否则为 `styles` 添加 `<link rel=stylesheet>`（只加一次）→ `import(entry)` → `mod.default` → `mount(container, ctx)`。离开该系统：`unmount(container)`，然后把该系统挂载期间加到 `document.head` 的每个 `<link>`/`<style>` 设为 `disabled = true`（下次挂载时重新启用；从不移除，所以 CSS-in-JS 规则得以保留）。
- 页面匹配：页面 `path` 为 `list` 时匹配 `/orders/list` 和 `/orders/list/...`。根路径 `/orders` 重定向到用户能看到的第一个菜单页。
- `ctx.request(path, init)` = 带 `Authorization: Bearer` 的 `fetch(apiBase + path)`；遇到 401 续期一次并重试一次；续期失败时门户显示登录页，登录后回到同一个 URL。返回 `Response`。
- `ctx.navigate(path)`：先 `history.pushState`，再派发 `popstate`，让任何路由库（react-router、vue-router）重新读取 URL。门户会给 `pushState`/`replaceState` 打补丁以观察子应用的导航。
- 事件：`logout`、`token`（新的访问 token）、`profile`（刷新 profile 后权限有变化；门户每 60 秒以及窗口获得焦点时重新获取 profile）。
- `ctx.getToken()` 在 token 将于 60 秒内或其有效期（`exp − iat`）的四分之一内过期时续期，取两者中较短的；并发调用共享同一次续期。
- 缺少的能力：当子应用读取的 `AppContext` 成员是它的壳库认识、但门户的 `ctx` 没有提供的（子应用用较新的壳库构建，跑在较旧的门户上），`defineApp` 交给 `mount` 的 `ctx` 会抛出 `admingate: ctx.<name> is not provided by this portal (protocol <n>); upgrade the portal`。其他未知属性读出来是 `undefined`。
- 门户认识的 `Page.icon` 名称：`home`、`list`、`form`、`file`、`users`、`shield`、`key`、`box`、`chart`、`clock`、`settings`、`menu`、`down`。未知名称不显示图标；名称只增不减。

`/admingate-portal.json`（与门户的 index.html 放在一起）：`{"name":"admingate-portal","version":"<portal version>","protocols":[1]}`。

## 9. 门户

- React + Chakra UI 3，渲染在 Shadow DOM 内（宿主为 `#admingate`）。Chakra 配置：`cssVarsRoot: ":host"`，preflight 限定在 shadow root 内，emotion cache 的 `container` = shadow root，portal 和 toast 都渲染在 shadow root 内。
- 子应用容器是宿主的 light DOM 子节点，通过 `<slot>` 投影；子应用的样式留在 light DOM 里。
- 运行时配置 `GET /config.json`：`{ "title": "AdminGate", "logo": "/logo.svg", "primaryColor": "#2563eb", "locale": "zh-CN"|"en", "server": "/api", "messages": { "<locale>": { key: text } } }`，全部可选。`primaryColor` 同时以 CSS 变量 `--admingate-primary` 挂在 `document.documentElement` 上供子应用使用。
- 保留路由（永远不会是系统代号，§2）：`/login`、`/_admin/*`（管理员、顶层角色、系统（成员、角色、权限码、设置、版本、回滚、密钥）、注册密钥、权限码、审计）、`/_account`（修改密码）。管理页只显示用户有权限的部分；系统超级管理员能看到自己的系统及其成员、角色、权限码。
- 库构建 `admingate/portal` 导出 `start({ container, config, localApp? })`（预构建，内含 React/Chakra）。`admingate/standalone` 里的 `runStandalone(app, opts?)`（单独的入口，所以生产构建从不引用门户）执行 `import('admingate/portal')`，并以 `localApp = app` 调用 `start`：外框只显示这一个系统，使用 `opts.server`（默认 `import.meta.env.VITE_ADMINGATE_SERVER`）和 `opts.apiBase`（默认 `import.meta.env.VITE_API_BASE`），通过开发登录流程（§3）登录。
- CSP（由 Web 服务器设置，见 `deploy/nginx.conf`）：`script-src https://$host/assets/ https://$host/apps/; object-src 'none'; base-uri 'self'`。

## 10. 命令行工具

```
admingate publish  --env <name> [--config admingate.config.ts] [--skip-build] [--dir dist]
admingate rollback --env <name> <version>
admingate versions --env <name>
admingate push     [--file admingate.yaml] [--server $ADMINGATE_URL] [--service-key-file <file>]
admingate version
```

- 配置 `admingate.config.ts`（默认导出），用 `bun` 求值（退回 `node --experimental-strip-types`）：
  ```ts
  export default {
    app: { code: 'orders', name: 'Orders', pages: [...] },
    build: 'bun run build',            // optional, default
    outDir: 'dist',                    // optional, default
    environments: {
      staging: {
        server: 'https://admin-staging.example.com/api',
        portal: 'https://admin-staging.example.com',   // optional, default = origin of server
        apiBase: 'https://orders-api-staging.example.com',
        insecure: false,                 // optional; true allows plain http to non-loopback hosts (CI in a docker network)
        upload: { type: 'ssh', host: 'static-staging', dir: '/srv/admin/apps' },
        // or { type: 's3', bucket, prefix?, region, endpoint? }  creds: AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY
        // or { type: 'dir', dir: '/srv/admin/apps' }               local filesystem (quick start, CI)
      },
    },
  }
  ```
- publish：GET `<portal>/admingate-portal.json`，不支持协议 1 则中止 → 运行构建 → 读取 Vite manifest → 把 `outDir/*` 上传到 `<root>/<code>/<version>/`（从不覆盖：目标已存在则中止）→ `POST /v1/apps/register` → 删除被清理版本的目录 → 打印新的 entry。
- `server` 和 `portal` 必须是 `https://`；只有 `localhost`、`127.0.0.1`、`::1`，或该环境设置了 `insecure: true` 时的任意主机，才接受明文 `http://`（此时命令行工具打印一行警告）。否则命令行工具在发送凭据之前中止。
- push：`--service-key-file`（仅限注册密钥）在推送后申请一把服务密钥写入该文件；文件里已有内容则不动，所以每次部署都可以执行同一条命令。先打开文件并设为 0600，再申请密钥。后端从这个文件读服务密钥；注册密钥本身不进入运行中的后端。用明文 http 把注册密钥发往其他主机时，push 会打印警告。
- 构建命令和配置文件在运行时拿不到 `ADMINGATE_*_KEY` 环境变量。
- 凭据：先看 `ADMINGATE_REGISTER_KEY`（publish 和 push），再看 `ADMINGATE_PUBLISH_KEY`（publish）或 `ADMINGATE_SERVICE_KEY`（push）。publish 两个都没有时在 TTY 上提示输入用户名和密码（通过 `stty` 关闭回显），并只在本次运行中使用新拿到的访问 token。不往磁盘写任何东西。
- npm 分发：`bunx admingate` 是 `admingate` 包里的包装脚本。首次运行从 GitHub Release 下载与自身版本和平台对应的二进制（darwin/linux/windows × amd64/arm64）到用户缓存目录；每次运行都用包内附带的 SHA-256 表校验，不一致就绝不执行。`ADMINGATE_CLI_BASE_URL` 指向镜像（仍然校验），`ADMINGATE_CLI_BINARY` 指向本地二进制（不下载、不校验）。

## 11. Go SDK

```go
hub := admingate.New(admingate.Config{
    BaseURL:    os.Getenv("ADMINGATE_URL"),          // internal port
    AppCode:    "orders",
    ServiceKey: os.Getenv("ADMINGATE_SERVICE_KEY"),
    // Timeout (default 2s), CacheTTL (default 10s), HTTPClient optional
})
mux.Handle("/admin/", hub.Middleware(adminHandler))
admingate.FromHeaders(next)        // behind a gateway that already called authz
me := admingate.FromContext(ctx)   // *admingate.Admin{ID, Username, Name, IsSuper, Permissions []string}
admingate.Can(ctx, "refund:approve")
hub.Introspect(ctx, token) (*Admin, error)
```

- 中间件带上 `X-Original-Method`、`X-Original-URI`、请求的 `Authorization` 和服务密钥调用 `/internal/v1/authz?app=`。200 → 把管理员（取自 JSON 返回体）放进 context，交给下一个 handler。401/403 → 以同样的状态码和 JSON 返回体回给客户端。其他情况（5xx、超时、网络错误）→ 503 `{"error":"authz_unavailable"}`；绝不放行。
- 只缓存放行结果，键为 sha256(token)+method+path，时长 CacheTTL。服务端 token 缓存（20 秒）+ CacheTTL 必须 ≤ 30 秒（§3 的撤销承诺）；其他语言的 SDK 使用同样的 10 秒默认值。有界 map（10 000 条；满了就清空）。OPTIONS 直接放过，不调用。
- `FromHeaders` 不剥离任何头，直接信任 `X-Admingate-*`，文档注明只能在网关后面使用。
- 必须通过 `conformance/`（§12）。

## 12. 一致性测试

`conformance/cases.json`：`{"groups": {"<version>": [case, ...]}}`。用例按约定版本分组（组 `"1"` = AdminGate 1.x）；后续版本新增一组，已有分组的含义永不改变。每个 SDK 声明它通过哪些组（Go：`sdk/go/conformance_test.go` 里的 `confGroups`），它的运行器只跑这些组，声明的组不存在时失败。

一个用例：`{name, route:{method,path}, token, hub:{status, body} | "down" | "slow", expect:{status, error?, admin_id?, can?:{"<short>":bool}}, repeat?:{after_ms, path?, expect_hub_calls}}`。`expect.error` 是客户端收到的 JSON 返回体里的 `error` 字段（没有时为 `""`）。`repeat` 在 `after_ms` 之后再发一次请求，给了 `repeat.path` 时发往它而不是 `route.path`（模拟的账号权限中心此时期望 `X-Original-URI` 里是这个路径），执行同样的检查，然后比较对账号权限中心的调用次数。每个 SDK 的运行器启动一个模拟的账号权限中心，用用例里的 `hub` 应答 authz 并统计调用次数。覆盖：放行、forbidden、route_not_declared、unauthenticated（账号停用）、账号权限中心不可用、账号权限中心响应慢（超时）、超级管理员 `Can` 任何权限、public 路由、TTL 内命中缓存、缓存过期、缓存按转义后的路径区分、拒绝结果不缓存、OPTIONS 直接放过。运行器细节：`conformance/README.md`。
