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
</p>

<p align="center">
  <a href="#特性">特性</a> ·
  <a href="#部署">部署</a> ·
  <a href="#turnstile-人机验证">Turnstile</a> ·
  <a href="#安全">安全</a> ·
  <a href="#本地开发">本地开发</a> ·
  <a href="#目录结构">目录结构</a>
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
<summary><b>自检 · 环境变量 · 宽松模式</b></summary>

- **自检**：登录页底部「人机验证自检」无需登录，会返回结论、掩码密钥、错误码与修复建议。排查时先点它。
- **环境变量方式**：`npx wrangler secret put TURNSTILE_SECRET_KEY`，并在 `wrangler.jsonc` 的 `vars` 中写 `TURNSTILE_SITE_KEY`。
- **宽松模式**：放行所有验证失败，仅供临时排障，会明显降低防护强度。
- **常见错误码**：`110200` 域名未授权（去 Hostname Management 添加域名）；`400020` 把 Secret 填到了 Site Key。

</details>

---

## 安全

| 项 | 实现 |
| --- | --- |
| 口令存储 | 加盐 SHA-256（16 字节随机盐），不存明文；v9.x 明文配置首次登录时自动升级 |
| 会话 | 32 字节随机 token 存 R2，默认 30 天；`HttpOnly` + `Secure` + `SameSite=Lax`；登出即吊销 |
| 登录限流 | 同 IP 15 分钟内失败 5 次锁定 15 分钟；锁定期间正确口令也拒绝 |
| 分享密码限流 | 同 IP + 同分享 15 分钟内失败 5 次锁定 15 分钟 |
| 比较 | 恒定时间比较，避免时序侧信道 |
| 系统保留键 | `_sys*` 禁止读取 / 写入 / 删除 / 分享，避免泄露账号配置 |
| 接口守卫 | 未登录 API 返回 `401 JSON`；每个接口 try/catch，异常转 JSON |
| 注入与路径 | 渲染统一 HTML 转义；列表用 `createElement` + `textContent`；文件名清洗 `/` `\` |
| 缓存 | API 一律 `no-store`，HTML `no-cache` |

> [!NOTE]
> **一个取舍：** Turnstile 密钥存在 R2（无静态加密），换来部署后无需碰控制台、改完即生效。更看重加密时，按「清空密钥 → `wrangler secret put` → `vars` 写 Site Key」改回环境变量即可，代码会自动回退，无需改动。

---

## 数据布局

| 键 | 内容 |
| --- | --- |
| `<任意文件名>` | 文件正文（纯文本） |
| `_sys_admin_config` | 管理员账号：`{ username, salt, passwordHash, createdAt, version }` |
| `_sys_settings.json` | 应用设置：站点标题、Turnstile 密钥、容错模式 |
| `_sys_shares.json` | 分享记录：`{ token: { fileId, password, expire, maxVisits, views, created } }` |
| `_sys_sess/<token>` | 会话：`{ u, exp, createdAt }` |
| `_sys_throttle/<key>` | 登录 / 分享密码失败计数 |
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
npm test                         # 桩 R2 回归测试（需 tests/ 目录）
```

---

## 目录结构

```text
.
├── wrangler.jsonc          # r2_buckets 不写 bucket_name → 部署时自动创建
├── package.json
├── .dev.vars.example       # 本地开发密钥模板
├── src/
│   ├── index.js            # Worker 后端：路由 / 鉴权 / 设置 / 分享 / Turnstile
│   └── views/              # 整页 HTML，以文本模块导入
│       ├── app.html        # 编辑器 + 文件 + 分享 + 设置
│       ├── login.html      # 登录页（含人机验证自检）
│       ├── setup.html      # 初始化页
│       ├── password.html   # 分享密码页
│       ├── share.html      # 公开分享页（高亮 / 预览 / 二维码）
│       └── error.html      # 错误页
└── tests/                  # 回归测试（若存在）
```

> 页面以文本模块导入而非塞进 JS 模板字符串，从根上避开反引号 / 正则转义问题，也让 HTML / CSS 有正常的语法高亮。

---

## 从 v9.x 升级

直接推送新代码即可，**数据无需迁移**：

- `_sys_admin_config` 键名沿用，旧版明文口令首次登录自动升级为加盐哈希。
- `_sys_shares.json` 向后兼容，新增字段都有默认值。
- 唯一破坏性变化：绑定名统一为 `MY_BUCKET`；旧配置用了别的名字（如 `NOTEPAD_BUCKET`），把 `wrangler.jsonc` 的 `binding` 改回原名即可。

---

<p align="center"><sub>Cloudflare Workers · R2 · 单用户 · 零构建</sub></p>
