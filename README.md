<h1 align="center">Cloud Note</h1>

<p align="center">
  <b>Cloudflare Workers + R2 上的单用户云端代码记事本 / 文件分享</b><br>
  浏览器里写代码，自动存到 R2，按需生成带密码、有效期、访问次数限制的分享链接。
</p>

<p align="center">
  <img alt="Cloudflare Workers" src="https://img.shields.io/badge/Cloudflare-Workers-F38020?style=flat-square&logo=cloudflare&logoColor=white">
  <img alt="Storage R2" src="https://img.shields.io/badge/Storage-R2-7c5cff?style=flat-square">
  <img alt="Single User" src="https://img.shields.io/badge/Mode-Single%20User-34d399?style=flat-square">
  <img alt="No Build" src="https://img.shields.io/badge/Build-None-6b7280?style=flat-square">
  <img alt="Tests" src="https://img.shields.io/badge/Tests-195%20passed-22d3ee?style=flat-square">
</p>

<p align="center">
  <a href="#特性">特性</a> ·
  <a href="#界面">界面</a> ·
  <a href="#部署">部署</a> ·
  <a href="#turnstile-人机验证">Turnstile</a> ·
  <a href="#安全">安全</a> ·
  <a href="#本地开发">本地开发</a> ·
  <a href="#api-参考">API</a> ·
  <a href="#常见问题">FAQ</a>
</p>

<p align="center">
  <img src="docs/screenshots/preview.png" alt="Cloud Note 主界面：编辑器与 Markdown 实时预览" width="100%">
</p>

---

## 特性

| 模块 | 能力 |
| --- | --- |
| **编辑器** | CodeMirror 语法高亮 · 自动保存 · 查找 / 替换 · 字号与换行 · 深浅主题 |
| **实时预览** | Markdown / HTML 分栏预览 · 9 种模板新建 · 导入或拖拽本地文件 |
| **文件管理** | 网格 / 列表视图 · 排序与搜索 · 重命名 / 复制 / 下载 / 批量删除 · 右键菜单 |
| **分享** | 密码保护 · 有效期 · 阅后即焚 · 二维码 · 搜索筛选 · 访问次数进度 |
| **分享页** | 代码高亮与行号 · 元信息 · 剩余有效期提示 · 字号 / 换行 · Markdown 预览 · 沙箱 HTML 预览 |
| **设置中心** | Turnstile 人机验证 · 外观偏好 · 账号密码 · 用量统计 · 导出全部 / 清理过期 |
| **安全** | 加盐哈希 · 随机会话 · 登录限流 · 分享密码限流 · 恒定时间比较 · 注入防护 |

<details>
<summary><b>常用快捷键</b></summary>

| 操作 | 快捷键 |
| --- | --- |
| 保存 / 新建 / 文件管理 | `Ctrl/⌘ + S` · `Ctrl/⌘ + Alt + N` · `Ctrl/⌘ + K` |
| 查找 / 替换 | `Ctrl/⌘ + F` · `Ctrl/⌘ + Shift + F` |
| 切换实时预览 | `Ctrl/⌘ + Shift + P` |
| 快捷键面板 / 关闭弹窗 | `?` · `Esc` |

</details>

---

## 界面

| 文件管理 | 公开分享页 | 登录页 |
| :---: | :---: | :---: |
| ![文件管理](docs/screenshots/files.png) | ![公开分享页](docs/screenshots/share.png) | ![登录页](docs/screenshots/login.png) |

---

## 部署

**R2 存储桶会在部署时自动创建并自动绑定**，不需要手动建桶，也不需要复制 bucket id。

### 1. 推到 GitHub

```bash
git init
git add .
git commit -m "init"
git remote add origin <你的仓库地址>
git push -u origin main
```

### 2. 在 Dashboard 连接仓库

进入 **Workers & Pages → 创建 → Workers → 连接到 Git**，选中仓库后填写：

| 配置项 | 值 |
| --- | --- |
| **Project name** | `cloud-notepad`（必须与 `wrangler.jsonc` 的 `name` 一致） |
| Build command | `npm install` |
| Deploy command | `npx wrangler deploy` |
| Root directory | 仓库根目录（含 `wrangler.jsonc` 的那一层） |

### 3. 首次打开

访问 `https://<你的项目名>.<子域>.workers.dev`，在初始化页设置管理员用户名与密码即可。

> [!WARNING]
> **先开通 R2。** 新账号首次使用 R2 需在 Dashboard → R2 点一次「同意 / 开通」，否则自动创建存储桶会失败，部署报错。

> [!WARNING]
> **Dashboard 部署不会把桶名写回仓库。** 一直用 Dashboard 部署没问题；若之后改用本地 `wrangler deploy`，必须先把桶名写回 `wrangler.jsonc`，否则 wrangler 会再建一套空桶，看起来像「线上数据全丢了」（旧数据仍在旧桶）。

```jsonc
"r2_buckets": [
  { "binding": "MY_BUCKET", "bucket_name": "cloud-notepad-my-bucket" }
]
```

<details>
<summary><b>wrangler.jsonc 关键配置</b></summary>

| 配置 | 说明 |
| --- | --- |
| `name` | Worker 名称，需与 Dashboard 的 Project name 一致，自动创建的资源以它为前缀 |
| `main` | 入口文件 `src/index.js` |
| `r2_buckets[].binding` | 固定为 `MY_BUCKET`；省略 `bucket_name` 即自动创建并绑定 |
| `rules` | 把 `**/*.html` 作为 Text 模块导入，页面无需构建 |
| `vars`（可选） | `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY`；Secret 建议用 `wrangler secret put` |

</details>

---

## Turnstile 人机验证

登录后进入 **设置 → 安全**，填入 **Site Key** 与 **Secret Key**，保存后**下次打开登录页时生效**。

```text
生效优先级：应用内设置（R2） > 环境变量 > 关闭
```

- 留空表示不修改已保存的值；两项需要同时存在或同时清空。
- 只配了一半视为未配置并静默关闭，避免「验证框加载不出来、却次次提示失败」。
- 未配置时人机验证自动关闭，这是刻意设计，避免把自己锁在门外。

| 失败原因 | 严格模式（默认） |
| --- | --- |
| 密钥填错 / 失效 / 验证服务不可达 | 放行并告警，管理员不会被锁死 |
| 未完成验证 / token 无效或过期 | 拦截 |

> [!TIP]
> **彻底登不进去？** 到 Dashboard → R2 → 存储桶 → 添加对象：键名 `_sys_turnstile_off`，内容 `1`，人机验证立即关闭；修好后删除该对象即可恢复。

<details>
<summary><b>自检 · 环境变量 · 宽松模式 · 常见错误码</b></summary>

- **自检**：登录页底部「人机验证自检」无需登录，会返回结论、掩码密钥、错误码与修复建议。排查时先点它。
- **环境变量方式**：`npx wrangler secret put TURNSTILE_SECRET_KEY`，并在 `wrangler.jsonc` 的 `vars` 中写 `TURNSTILE_SITE_KEY`。
- **宽松模式**：放行所有验证失败，仅供临时排障，会明显降低防护强度。
- **常见错误码**：`110200` 域名未授权（去 Hostname Management 添加域名）；`400020` 把 Secret 填到了 Site Key。

</details>

---

## 架构

```mermaid
flowchart LR
  B[浏览器] -->|HTTPS| W[Cloudflare Worker]
  W -->|页面 / 会话 / 设置 / 分享记录| R[(R2 存储桶)]
  W -->|文件正文| R
  W -.->|校验 token| T[Cloudflare Turnstile]
  B -.->|公开分享链接 /share?k=…| W
```

单 Worker、零构建：`src/index.js` 负责路由、鉴权、分享、设置与 Turnstile 降级；`src/views/*.html` 以文本模块导入并服务端填充数据。

---

## 安全

| 项 | 实现 |
| --- | --- |
| 口令存储 | 加盐 SHA-256（16 字节随机盐），不存明文；v9.x 明文配置首次登录时自动升级 |
| 会话 | 32 字节随机 token 存 R2，默认 30 天；`HttpOnly` + `Secure` + `SameSite=Lax`；登出即吊销 |
| 登录限流 | 同 IP 15 分钟内失败 5 次锁定 15 分钟；锁定期间正确口令也拒绝 |
| 分享密码 | 同 IP + 同分享 15 分钟内失败 5 次锁定 15 分钟；列表接口只返回 `hasPassword`，不回传明文 |
| 比较 | 恒定时间比较，避免时序侧信道 |
| 系统保留键 | `_sys*` 禁止读取 / 写入 / 删除 / 分享，避免泄露账号配置 |
| 接口守卫 | 未登录 API 返回 `401 JSON`；每个接口 try/catch，异常转 JSON |
| 注入与路径 | 渲染统一 HTML 转义；列表用 `createElement` + `textContent`；文件名清洗 `/` `\` |
| 缓存 | API 一律 `no-store`，HTML `no-cache` |

> [!NOTE]
> **一个取舍：** Turnstile 密钥存在 R2（无静态加密），换来部署后无需碰控制台、改完即生效。更看重加密时，按「清空密钥 → `wrangler secret put` → `vars` 写 Site Key」改回环境变量即可，代码会自动回退，无需改动。

---

## API 参考

<details>
<summary><b>接口列表</b></summary>

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| `GET` | `/api/turnstile/config` | 公开 | 当前 Turnstile 运行时配置 |
| `GET` | `/api/turnstile/diagnose` | 公开 | 人机验证自检 |
| `POST` | `/api/setup` | 仅未初始化 | 创建管理员并建立会话 |
| `POST` | `/api/login` | 公开 | 登录，返回会话 Cookie |
| `GET` | `/api/logout` | 公开 | 吊销当前会话并跳转 |
| `GET` / `POST` | `/share` | 公开 | 公开分享页 / 提交访问密码 |
| `GET` | `/share?id=` | 管理员 | 管理员预览原始文件（`&raw=true` 返回纯文本） |
| `GET` | `/api/list` | 管理员 | 文件列表与总占用 |
| `GET` | `/api/get?id=` | 管理员 | 读取文件正文 |
| `POST` | `/api/save` | 管理员 | 保存文件 `{ id, code }` |
| `DELETE` | `/api/delete?id=` | 管理员 | 删除文件并联动清理分享 |
| `POST` | `/api/batch_delete` | 管理员 | 批量删除 `{ ids }` |
| `POST` | `/api/rename` | 管理员 | 重命名 `{ from, to }`，联动更新分享 |
| `POST` | `/api/duplicate` | 管理员 | 复制文件 `{ from }` |
| `GET` | `/api/share/list` | 管理员 | 活跃分享列表（不含密码） |
| `POST` | `/api/share/create` | 管理员 | 创建分享 `{ fileId, password, expire, maxVisits }` |
| `DELETE` | `/api/share/delete?token=` | 管理员 | 取消单条分享 |
| `POST` | `/api/share/batch_delete` | 管理员 | 批量取消 `{ tokens }` |
| `GET` | `/api/stats` | 管理员 | 文件数 / 占用 / 活跃分享 / 累计访问 |
| `GET` / `POST` | `/api/settings` | 管理员 | 读取 / 保存站点与 Turnstile 设置 |
| `POST` | `/api/password` | 管理员 | 改用户名 / 密码，吊销其它会话 |

未登录的受保护 API 返回 `401 {"error":"unauthorized","message":"…"}`；错误响应统一为 `{ error, message }`，成功响应包含 `success: true`。

</details>

---

## 数据布局

| 键 | 内容 |
| --- | --- |
| `<任意文件名>` | 文件正文（纯文本） |
| `_sys_admin_config` | 管理员账号：`{ username, salt, passwordHash, createdAt, version }` |
| `_sys_settings.json` | 应用设置：站点标题、Turnstile 密钥、容错模式 |
| `_sys_shares.json` | 分享记录：`{ token: { fileId, password, expire, maxVisits, views, created } }` |
| `_sys_sess/<token>` | 会话：`{ u, exp, createdAt }` |
| `_sys_throttle/<key>` | 登录 / 分享密码 / 自检失败计数 |
| `_sys_turnstile_off` | 破窗开关（内容为 `1` 时强制关闭人机验证） |

所有 `_sys` 开头的键都会从文件列表中过滤，且无法被读取或删除。

---

## 本地开发

```bash
npm install
cp .dev.vars.example .dev.vars   # 可选：填 Turnstile 密钥
npm run dev                      # 本地 R2 持久化在 .wrangler/，不碰线上
npm run check                    # 干跑校验配置，不部署
npm run deploy                   # 本地部署（需先 wrangler login）
npm test                         # 195 项回归测试
```

<details>
<summary><b>测试覆盖</b></summary>

`npm test` 用桩 R2 直接调用 Worker 的 `fetch`，不需要 Cloudflare 账号，也不需要网络：

- 初始化 / 登录 / 登录限流 / 会话吊销 / 改密与改名
- 文件 CRUD / 重命名 / 复制 / 批量删除 / 路径清洗 / 2MB 上限
- 分享创建 / 密码 / 过期 / 阅后即焚 / 重命名与删除联动
- 分享密码限流、系统保留键保护、管理员预览
- 设置成对校验 / 掩码 / 清空 / 容错模式 / 破窗开关 / 自检限流
- 响应缓存头、6 个页面模板的占位符与内联脚本语法

</details>

---

## 目录结构

```text
.
├── wrangler.jsonc          # r2_buckets 不写 bucket_name → 部署时自动创建
├── package.json
├── .dev.vars.example       # 本地开发密钥模板
├── .gitignore
├── docs/screenshots/       # README 展示截图
├── src/
│   ├── index.js            # Worker 后端：路由 / 鉴权 / 设置 / 分享 / Turnstile
│   └── views/              # 整页 HTML，以文本模块导入
│       ├── app.html        # 编辑器 + 文件 + 分享 + 设置
│       ├── login.html      # 登录页（含人机验证自检）
│       ├── setup.html      # 初始化页
│       ├── password.html   # 分享密码页
│       ├── share.html      # 公开分享页（高亮 / 预览 / 二维码）
│       └── error.html      # 错误页
└── tests/
    ├── run.mjs             # 195 项回归测试
    ├── register.mjs        # 注册 .html 文本模块加载器
    └── html-loader.mjs
```

> 页面以文本模块导入而非塞进 JS 模板字符串，从根上避开反引号 / 正则转义问题，也让 HTML / CSS 有正常的语法高亮。

---

## 常见问题

<details>
<summary><b>部署与使用</b></summary>

**部署失败，提示 R2 / bucket 相关错误？**
先到 Dashboard → R2 点一次「同意 / 开通」，再重新部署。

**本地 `wrangler deploy` 后线上数据像是丢了？**
Dashboard 自动创建的桶名没有写回 `wrangler.jsonc`，本地部署又建了新桶。把原桶名填到 `r2_buckets[].bucket_name` 即可。

**改了 Turnstile 设置但登录页没变化？**
登录页是服务端渲染的，保存后下次打开登录页生效。

**登录一直提示人机验证失败？**
先在登录页点「人机验证自检」：`110200` 是域名未授权，`400020` 多半是把 Secret 填到了 Site Key。完全登不进去时用 `_sys_turnstile_off` 破窗。

**分享链接打不开？**
`404` 表示链接不存在或被取消；`410` 表示已过期或达到最大访问次数；源文件被删除时相关分享会一并清理。

**文件有大小限制吗？**
单个文件上限 2MB，按纯文本存储；二进制文件请用对象存储。

**支持多用户吗？**
不支持，这是单用户设计：一个管理员账号、一个 R2 命名空间。忘记密码时可直接删除 R2 中的 `_sys_admin_config` 后重新初始化（会清空账号，但文件仍在）。

</details>

---

## 从 v9.x 升级

直接推送新代码即可，**数据无需迁移**：

- `_sys_admin_config` 键名沿用，旧版明文口令首次登录自动升级为加盐哈希。
- `_sys_shares.json` 向后兼容，新增字段都有默认值。
- 唯一破坏性变化：绑定名统一为 `MY_BUCKET`；旧配置用了别的名字（如 `NOTEPAD_BUCKET`），把 `wrangler.jsonc` 的 `binding` 改回原名即可。

---

<p align="center"><sub>Cloudflare Workers · R2 · 单用户 · 零构建</sub></p>
