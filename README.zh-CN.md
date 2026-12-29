# AdminGate

**所有后台系统共用一个登录、一条顶栏。** 每个系统仍然有自己的仓库、框架、后端和部署方式，AdminGate 是挡在它们前面的一个程序。

[English](README.md) · [接入一个系统](docs/zh/connect.md) · [部署](docs/zh/deploy.md) · [设计](docs/zh/design.md) · [安全](SECURITY.md)

![所有系统和页面在一个面板里](docs/images/switch.zh.jpg)

- **一个入口**：登录一次，自己能进的所有系统和页面都在一个面板里，左边选系统，右边列出它的全部页面，可以搜索，Ctrl/⌘ K 随时打开。每个系统有自己的颜色、图标和多层菜单。
- **接入简单**：前端就是普通网站，加一个菜单文件；Go 或 Rust 后端加几行代码，其他语言核对一个标准 JWT。没有密钥，不用注册，也没有发布命令。
- **各管各的**：权限由各系统写在自己的代码里，用户和角色由各系统的管理员管理。顶层管有哪些系统、谁来管理它们，也能进入每个系统。
- **分开开发**：前端、后端可以单独在本机跑，也可以一起跑，或者连测试环境；改代码即时生效，本机不用装 AdminGate。
- **部署简单**：一个容器加一个 PostgreSQL，必填配置只有一项。

## 试一试

需要 Docker：

```bash
git clone https://github.com/admingate/admingate && cd admingate
docker compose -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml exec admingate admingate init-admin --username admin
```

打开 <http://localhost:8000>，用显示出来的密码登录，添加两个示例系统：

| 名称 | 代号 | 前端地址 | 后端地址 |
| --- | --- | --- | --- |
| 订单 | `orders` | `http://orders-web` | `http://orders-api:9000` |
| 财务 | `billing` | `http://billing-web` | `http://billing-api:9100` |

它们各自带一个管理员：`orders-admin` 和 `billing-admin`。用其中一个登录，就能看到系统本身，再试着建角色、加用户。不想要了，用 `docker compose -f deploy/docker-compose.yml down -v` 全部删除。

## 接入一个系统

前端用什么框架都行，放在 `/app/orders/` 下，带一个 `admin.json`：

```json
{ "pages": [{ "path": "list", "title": "订单列表", "perm": "order:view" }] }
```

后端以 Go 为例：

```go
gate := admingate.New("orders")
gate.Perm("order:view", "查看订单")
gate.HandleFunc("GET /orders", "order:view", listOrders)
http.ListenAndServe(":9000", gate)
```

然后由顶层管理员填上两个地址，添加这个系统，就接好了。细节、其他语言和本地开发见[接入一个系统](docs/zh/connect.md)。

![系统里的页面](docs/images/orders.zh.jpg)

## 状态

1.0 还在预发布阶段。1.0.0-rc.4 整体替换了之前几个候选版的设计，不能升级它们的数据库，见[更新记录](CHANGELOG.md)。

[参与开发](CONTRIBUTING.md) · [Apache-2.0](LICENSE)
