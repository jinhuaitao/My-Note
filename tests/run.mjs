/**
 * Cloud Note 回归测试
 * ------------------------------------------------------------------
 * 运行：npm test（即 node tests/run.mjs）
 * 用桩 R2 直接调用 Worker 的 fetch，不需要 Cloudflare 账号，也不需要网络。
 */

import './register.mjs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const { default: worker } = await import('../src/index.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ==================== 桩 R2 ==================== */

class StubR2 {
  constructor() {
    this.map = new Map();
    this.seq = 0;
  }
  async get(key) {
    if (!this.map.has(key)) return null;
    const rec = this.map.get(key);
    return {
      text: async () => rec.value,
      json: async () => JSON.parse(rec.value),
    };
  }
  async put(key, value) {
    const n = ++this.seq;
    this.map.set(key, { value: String(value), uploaded: new Date(1700000000000 + n * 1000) });
  }
  async delete(keys) {
    for (const k of (Array.isArray(keys) ? keys : [keys])) this.map.delete(k);
  }
  async list(opts = {}) {
    const prefix = opts.prefix || '';
    const limit = opts.limit || 1000;
    const start = opts.cursor ? Number(opts.cursor) : 0;
    const all = [...this.map.keys()].filter((k) => k.startsWith(prefix)).sort();
    const slice = all.slice(start, start + limit);
    return {
      objects: slice.map((k) => {
        const rec = this.map.get(k);
        return { key: k, size: rec.value.length, uploaded: rec.uploaded };
      }),
      truncated: start + limit < all.length,
      cursor: start + limit < all.length ? String(start + limit) : undefined,
    };
  }
}

/* ==================== 测试工具 ==================== */

let pass = 0;
let fail = 0;
const failures = [];

function section(title) {
  console.log('\n' + title);
}
function ok(cond, name, extra) {
  if (cond) {
    pass++;
    console.log('  ✓ ' + name);
  } else {
    fail++;
    failures.push(name);
    console.log('  ✗ ' + name + (extra ? ' — ' + extra : ''));
  }
}
function eq(actual, expected, name) {
  ok(actual === expected, name, actual === expected ? '' : 'got ' + JSON.stringify(actual) + ', want ' + JSON.stringify(expected));
}
function has(text, sub, name) {
  ok(String(text).includes(sub), name, 'missing: ' + sub);
}
function noPlaceholders(text, name) {
  const m = String(text).match(/\{\{[A-Z0-9_]+\}\}/);
  ok(!m, name + ' 无残留占位符', m ? 'found ' + m[0] : '');
}

const bucket = new StubR2();
const env = { MY_BUCKET: bucket };
let waits = [];
const ctx = { waitUntil(p) { waits.push(Promise.resolve(p)); } };
async function flush() {
  const list = waits;
  waits = [];
  await Promise.all(list);
  await new Promise((r) => setTimeout(r, 5));
}

async function call(pathname, opts = {}) {
  const headers = Object.assign({ 'CF-Connecting-IP': opts.ip || '127.0.0.1' }, opts.headers || {});
  if (opts.cookie) headers.Cookie = opts.cookie;
  let body;
  if (opts.form) {
    body = new URLSearchParams(opts.form);
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
  } else if (opts.raw !== undefined) {
    body = opts.raw;
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
  } else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
  }
  const req = new Request('https://note.example' + pathname, { method: opts.method || 'GET', headers, body });
  const res = await worker.fetch(req, env, ctx);
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { /* 非 JSON */ }
  return { status: res.status, headers: res.headers, text, json };
}
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];

/* ==================== A. 初始化 ==================== */

section('A. 初始化与首次进入');

let r = await call('/');
eq(r.status, 200, '未初始化时 GET / 返回 200');
has(r.text, '初始化', '初始化页包含「初始化」');
has(r.text, '云端代码记事本 · 文件分享', '初始化页显示默认副标题');
noPlaceholders(r.text, '初始化页');

r = await call('/api/list');
eq(r.status, 400, '未初始化时 API 返回 400');
eq(r.json && r.json.error, 'not_initialized', '错误码 not_initialized');

r = await call('/api/turnstile/config');
eq(r.status, 200, 'Turnstile 配置接口公开可访问');
eq(r.json && r.json.enabled, false, '默认未启用人机验证');
eq(r.json && r.json.source, 'none', '默认来源 none');

r = await call('/api/setup', { method: 'POST', body: { username: 'admin', password: '123' } });
eq(r.status, 400, '初始化拒绝短密码');

r = await call('/api/setup', { method: 'POST', body: { username: '', password: 'secret123' } });
eq(r.status, 400, '初始化拒绝空用户名');

r = await call('/api/setup', { method: 'POST', body: { username: 'admin', password: 'secret123' } });
eq(r.status, 200, '初始化成功');
ok(r.json && r.json.success, '初始化返回 success');
let cookie = cookieOf(r);
ok(/^np_sess=[a-f0-9]{64}$/.test(cookie), '初始化后直接下发会话 Cookie');
const setCookie = r.headers.get('set-cookie') || '';
ok(/HttpOnly/i.test(setCookie), '会话 Cookie 带 HttpOnly');
ok(/Secure/i.test(setCookie), '会话 Cookie 带 Secure');
ok(/SameSite=Lax/i.test(setCookie), '会话 Cookie 带 SameSite=Lax');

const cfg = JSON.parse(bucket.map.get('_sys_admin_config').value);
ok(cfg.salt && cfg.salt.length === 32, '口令盐为 32 位十六进制（16 字节）');
ok(cfg.passwordHash && cfg.passwordHash.length === 64, '口令以 64 位哈希存储');
ok(!('password' in cfg), '配置中不存明文密码');
eq(cfg.version, 2, '配置版本为 2');

r = await call('/api/setup', { method: 'POST', body: { username: 'x', password: 'secret123' } });
eq(r.status, 409, '已初始化后再次初始化返回 409');
eq(r.json && r.json.error, 'already_initialized', '错误码 already_initialized');

/* ==================== B. 登录、会话与守卫 ==================== */

section('B. 登录、会话与接口守卫');

r = await call('/');
eq(r.status, 200, '未登录访问首页返回登录页');
has(r.text, 'id="loginForm"', '登录页包含登录表单');
noPlaceholders(r.text, '登录页');

r = await call('/api/login', { method: 'POST', raw: '{bad', ip: '10.0.0.1' });
eq(r.status, 400, '登录接口拒绝非法 JSON');

r = await call('/api/login', { method: 'POST', ip: '10.0.0.1', body: { username: 'admin', password: 'wrongpass' } });
eq(r.status, 401, '错误密码返回 401');
eq(r.json && r.json.error, 'invalid_credentials', '错误码 invalid_credentials');

for (let i = 0; i < 4; i++) {
  await call('/api/login', { method: 'POST', ip: '10.0.0.1', body: { username: 'admin', password: 'wrongpass' } });
}
r = await call('/api/login', { method: 'POST', ip: '10.0.0.1', body: { username: 'admin', password: 'secret123' } });
eq(r.status, 429, '同一 IP 失败 5 次后锁定（正确口令也 429）');
eq(r.json && r.json.error, 'too_many_attempts', '错误码 too_many_attempts');
ok(Number(r.headers.get('retry-after')) > 0, '429 带 Retry-After');

r = await call('/api/login', { method: 'POST', ip: '10.0.0.2', body: { username: 'admin', password: 'secret123' } });
eq(r.status, 200, '其它 IP 正确口令可登录');
const cookieB = cookieOf(r);

r = await call('/api/list');
eq(r.status, 401, '未登录 API 返回 401 JSON');
eq(r.json && r.json.error, 'unauthorized', '错误码 unauthorized');

r = await call('/api/list', { cookie });
eq(r.status, 200, '登录后可访问受保护 API');
eq(r.json && r.json.user, 'admin', '返回当前用户名');

r = await call('/api/not-exist', { cookie });
eq(r.status, 404, '未知 API 返回 404');

r = await call('/', { cookie });
eq(r.status, 200, '登录后 GET / 返回主应用');
has(r.text, 'id="editorArea"', '主应用包含编辑器区域');
has(r.text, 'id="toolPreview"', '主应用包含实时预览按钮');
has(r.text, 'id="tplModal"', '主应用包含模板弹窗');
has(r.text, 'id="qrModal"', '主应用包含二维码弹窗');
has(r.text, 'id="shortcutsModal"', '主应用包含快捷键弹窗');
noPlaceholders(r.text, '主应用页');

r = await call('/api/list', { cookie: 'np_sess=' + '0'.repeat(64) });
eq(r.status, 401, '伪造会话 token 被拒绝');

r = await call('/api/logout', { cookie: cookieB });
eq(r.status, 302, '登出返回 302');
ok(/np_sess=;/.test(r.headers.get('set-cookie') || ''), '登出清除 Cookie');
r = await call('/api/list', { cookie: cookieB });
eq(r.status, 401, '登出后会话立即失效');

r = await call('/api/list', { method: 'OPTIONS' });
eq(r.status, 204, 'OPTIONS 预检返回 204');

/* ==================== C. 文件 CRUD ==================== */

section('C. 文件 CRUD 与路径安全');

r = await call('/api/save', { method: 'POST', cookie, body: { id: 'README.md', code: '# 标题\n\n正文\n' } });
eq(r.status, 200, '保存 Markdown 文件');
eq(r.json && r.json.id, 'README.md', '返回保存后的文件名');

r = await call('/api/save', { method: 'POST', cookie, body: { id: 'notes', code: 'const a = 1;\n' } });
eq(r.json && r.json.id, 'notes.js', '无扩展名自动补 .js');

r = await call('/api/save', { method: 'POST', cookie, body: { id: 'empty.js', code: '   ' } });
eq(r.status, 400, '拒绝保存空内容');

r = await call('/api/save', { method: 'POST', cookie, body: { id: 'big.txt', code: 'x'.repeat(2 * 1024 * 1024 + 1) } });
eq(r.status, 413, '拒绝超过 2MB 的文件');

r = await call('/api/save', { method: 'POST', cookie, body: { id: '_sys_admin_config', code: 'x' } });
eq(r.status, 400, '拒绝写入系统保留键');

r = await call('/api/save', { method: 'POST', cookie, body: { id: '../../etc/passwd', code: 'x' } });
eq(r.status, 200, '路径字符被清洗后保存');
ok(r.json && !/[\\/]/.test(r.json.id), '保存后的文件名不含路径分隔符');
if (r.json && r.json.id) await call('/api/delete?id=' + encodeURIComponent(r.json.id), { method: 'DELETE', cookie });

r = await call('/api/get?id=README.md', { cookie });
eq(r.status, 200, '读取已保存文件');
eq(r.json && r.json.code, '# 标题\n\n正文\n', '文件内容一致');

r = await call('/api/get?id=nope.js', { cookie });
eq(r.status, 404, '读取不存在文件返回 404');

r = await call('/api/get?id=_sys_admin_config', { cookie });
eq(r.status, 400, '拒绝读取系统保留键');
ok(!r.text.includes('passwordHash'), '系统配置不会泄露');

r = await call('/api/list', { cookie });
eq(r.status, 200, '文件列表接口正常');
const listedKeys = (r.json.files || []).map((f) => f.key);
ok(listedKeys.includes('README.md') && listedKeys.includes('notes.js'), '列表包含已保存文件');
ok(!listedKeys.some((k) => k.startsWith('_sys')), '列表过滤系统保留键');
ok(r.json.totalSize > 0, '返回总占用空间');

r = await call('/api/rename', { method: 'POST', cookie, body: { from: 'README.md', to: 'GUIDE.md' } });
eq(r.status, 200, '重命名成功');
eq(r.json && r.json.id, 'GUIDE.md', '返回新文件名');
r = await call('/api/get?id=README.md', { cookie });
eq(r.status, 404, '旧文件名已不存在');
r = await call('/api/get?id=GUIDE.md', { cookie });
eq(r.status, 200, '新文件名可读取');

await call('/api/save', { method: 'POST', cookie, body: { id: 'a.js', code: '1' } });
await call('/api/save', { method: 'POST', cookie, body: { id: 'b.js', code: '2' } });
r = await call('/api/rename', { method: 'POST', cookie, body: { from: 'a.js', to: 'b.js' } });
eq(r.status, 409, '重命名到已存在文件返回 409');
r = await call('/api/rename', { method: 'POST', cookie, body: { from: 'a.js', to: 'a.js' } });
eq(r.status, 200, '重命名为自身为无变化成功');
ok(r.json && r.json.unchanged === true, '返回 unchanged 标记');
r = await call('/api/rename', { method: 'POST', cookie, body: { from: '_sys_admin_config', to: 'x.js' } });
eq(r.status, 400, '拒绝重命名系统保留键');
await call('/api/delete?id=a.js', { method: 'DELETE', cookie });
await call('/api/delete?id=b.js', { method: 'DELETE', cookie });

r = await call('/api/duplicate', { method: 'POST', cookie, body: { from: 'GUIDE.md' } });
eq(r.status, 200, '复制文件成功');
eq(r.json && r.json.id, 'GUIDE-copy.md', '副本命名 GUIDE-copy.md');
r = await call('/api/duplicate', { method: 'POST', cookie, body: { from: 'GUIDE.md' } });
eq(r.json && r.json.id, 'GUIDE-copy2.md', '再次复制命名 GUIDE-copy2.md');

r = await call('/api/delete?id=GUIDE-copy2.md', { method: 'DELETE', cookie });
eq(r.status, 200, '删除文件成功');

r = await call('/api/batch_delete', { method: 'POST', cookie, body: { ids: ['GUIDE-copy.md', '_sys_admin_config'] } });
eq(r.status, 200, '批量删除成功');
eq(r.json && r.json.deleted, 1, '批量删除忽略系统保留键');
ok(bucket.map.has('_sys_admin_config'), '系统配置未被删除');

r = await call('/api/delete?id=_sys_admin_config', { method: 'DELETE', cookie });
eq(r.status, 400, '拒绝删除系统保留键');

/* ==================== D. 分享 ==================== */

section('D. 分享创建、访问与联动清理');

r = await call('/api/share/create', { method: 'POST', cookie, body: { fileId: 'GUIDE.md', expire: 3600, maxVisits: 0 } });
eq(r.status, 200, '创建分享成功');
const token = r.json.token;
ok(/^[a-f0-9]{32}$/.test(token), '分享 token 为 32 位十六进制');

r = await call('/share?k=' + token);
eq(r.status, 200, '公开分享页可访问');
has(r.text, 'GUIDE.md', '分享页显示文件名');
has(r.text, 'id="codeBlock"', '分享页包含代码区域');
has(r.text, '有效期剩余', '分享页显示有效期状态');
noPlaceholders(r.text, '分享页');

await flush();
r = await call('/api/share/list', { cookie });
eq(r.status, 200, '分享列表可读取');
const firstShare = r.json.shares.find((s) => s.token === token);
ok(firstShare && firstShare.views >= 1, '访问后分享计数增加');
ok(firstShare && firstShare.hasPassword === false, '分享列表只返回 hasPassword 标记');
ok(!JSON.stringify(r.json).includes('"password"'), '分享列表不回传密码明文');

r = await call('/share?k=' + token + '&raw=true');
eq(r.status, 200, 'raw=true 返回纯文本');
eq(r.text, '# 标题\n\n正文\n', 'raw 内容与文件一致');

r = await call('/share?k=' + 'f'.repeat(32));
eq(r.status, 404, '不存在的分享返回 404');

r = await call('/api/share/create', { method: 'POST', cookie, body: { fileId: 'nope.js' } });
eq(r.status, 404, '为不存在文件创建分享返回 404');
r = await call('/api/share/create', { method: 'POST', cookie, body: { fileId: '_sys_admin_config' } });
eq(r.status, 400, '拒绝为系统保留键创建分享');

// 阅后即焚
r = await call('/api/share/create', { method: 'POST', cookie, body: { fileId: 'GUIDE.md', maxVisits: 1 } });
const burnToken = r.json.token;
r = await call('/share?k=' + burnToken);
eq(r.status, 200, '阅后即焚第 1 次访问成功');
has(r.text, '阅后即焚', '分享页提示阅后即焚');
await flush();
r = await call('/share?k=' + burnToken);
eq(r.status, 410, '达到最大访问次数后返回 410');

// 密码分享 + 限流
r = await call('/api/share/create', { method: 'POST', cookie, body: { fileId: 'GUIDE.md', password: 'pw123' } });
const pwToken = r.json.token;
r = await call('/share?k=' + pwToken);
eq(r.status, 200, '密码分享先返回密码页');
has(r.text, '需要访问密码', '密码页包含提示');
has(r.text, 'GUIDE.md', '密码页显示受保护文件名');
noPlaceholders(r.text, '密码页');

for (let i = 0; i < 5; i++) {
  r = await call('/share?k=' + pwToken, { method: 'POST', ip: '10.9.9.9', form: { password: 'wrong' } });
}
has(r.text, '密码尝试次数过多', '连续错误 5 次后提示锁定');
r = await call('/share?k=' + pwToken, { method: 'POST', ip: '10.9.9.9', form: { password: 'pw123' } });
has(r.text, '密码尝试次数过多', '锁定期间正确密码也被拒绝');
r = await call('/share?k=' + pwToken, { method: 'POST', ip: '10.9.9.10', form: { password: 'pw123' } });
eq(r.status, 200, '其它 IP 正确密码可解锁');
has(r.text, 'id="codeBlock"', '解锁后返回文件页');
await flush();

// 过期分享与清理
r = await call('/api/share/create', { method: 'POST', cookie, body: { fileId: 'GUIDE.md', expire: 3600 } });
const expToken = r.json.token;
const shareDB = JSON.parse(bucket.map.get('_sys_shares.json').value);
shareDB[expToken].expire = Date.now() - 1000;
await bucket.put('_sys_shares.json', JSON.stringify(shareDB));
r = await call('/share?k=' + expToken);
eq(r.status, 410, '过期分享返回 410');
r = await call('/api/share/list', { cookie });
ok(!r.json.shares.some((s) => s.token === expToken), '分享列表自动清理过期记录');

// 重命名联动
r = await call('/api/share/create', { method: 'POST', cookie, body: { fileId: 'notes.js' } });
const renameToken = r.json.token;
await call('/api/rename', { method: 'POST', cookie, body: { from: 'notes.js', to: 'notes-renamed.js' } });
r = await call('/share?k=' + renameToken);
eq(r.status, 200, '重命名文件后分享仍可访问');
has(r.text, 'notes-renamed.js', '分享页显示重命名后的文件名');
await flush();

// 删除文件联动
await call('/api/share/create', { method: 'POST', cookie, body: { fileId: 'notes-renamed.js' } });
const beforeDelete = (await call('/api/share/list', { cookie })).json.shares.length;
await call('/api/delete?id=notes-renamed.js', { method: 'DELETE', cookie });
r = await call('/api/share/list', { cookie });
ok(r.json.shares.length < beforeDelete, '删除文件后相关分享一并清理');

// 取消单条 / 批量
r = await call('/api/share/create', { method: 'POST', cookie, body: { fileId: 'GUIDE.md' } });
const delToken = r.json.token;
r = await call('/api/share/delete?token=' + delToken, { method: 'DELETE', cookie });
eq(r.status, 200, '取消单条分享成功');
r = await call('/share?k=' + delToken);
eq(r.status, 404, '取消后的分享链接失效');

r = await call('/api/share/create', { method: 'POST', cookie, body: { fileId: 'GUIDE.md' } });
const b1 = r.json.token;
r = await call('/api/share/create', { method: 'POST', cookie, body: { fileId: 'GUIDE.md' } });
const b2 = r.json.token;
r = await call('/api/share/batch_delete', { method: 'POST', cookie, body: { tokens: [b1, b2] } });
eq(r.status, 200, '批量取消分享成功');
const afterBatch = await call('/api/share/list', { cookie });
ok(!afterBatch.json.shares.some((s) => s.token === b1 || s.token === b2), '批量取消后链接失效');

// 管理员预览
r = await call('/share?id=GUIDE.md', { cookie });
eq(r.status, 200, '管理员可预览原始文件');
has(r.text, '管理员预览', '预览页显示管理员标记');
r = await call('/share?id=GUIDE.md');
eq(r.status, 403, '未登录不能预览原始文件');
r = await call('/share?id=_sys_admin_config', { cookie });
eq(r.status, 404, '管理员预览拒绝系统保留键');
r = await call('/share?id=GUIDE.md&raw=true', { cookie });
eq(r.text, '# 标题\n\n正文\n', '管理员 raw 预览返回原文');

/* ==================== E. 设置与 Turnstile ==================== */

section('E. 设置中心与 Turnstile 降级');

r = await call('/api/settings', { cookie });
eq(r.status, 200, '读取设置成功');
eq(r.json.account && r.json.account.username, 'admin', '返回当前账号名');
ok(r.json.turnstile && r.json.turnstile.enabled === false, '默认未启用人机验证');
ok(!JSON.stringify(r.json).includes('secretKey"'), '设置接口不返回 Secret Key 明文');

r = await call('/api/settings', { method: 'POST', cookie, body: { site: { title: '我的笔记', subtitle: '私有云端记事本' } } });
eq(r.status, 200, '保存站点信息成功');
r = await call('/', { cookie });
has(r.text, '<title>我的笔记</title>', '主应用标题更新');
r = await call('/');
has(r.text, '我的笔记', '登录页标题更新');
has(r.text, '私有云端记事本', '登录页副标题更新');

r = await call('/api/settings', { method: 'POST', cookie, body: { turnstileSiteKey: 'only-site-key' } });
eq(r.status, 400, '只填 Site Key 被拒绝');
eq(r.json && r.json.error, 'pair_required', '错误码 pair_required');

r = await call('/api/settings', { method: 'POST', cookie, body: { turnstileSiteKey: 'same-key', turnstileSecretKey: 'same-key' } });
eq(r.status, 400, 'Site Key 与 Secret Key 相同被拒绝');

r = await call('/api/settings', {
  method: 'POST', cookie,
  body: { turnstileSiteKey: '0x4AAAAAAA_site_key', turnstileSecretKey: '0x4AAAAAAA_secret_key' },
});
eq(r.status, 200, '成对保存 Turnstile 密钥成功');
eq(r.json.turnstile && r.json.turnstile.enabled, true, '保存后启用 Turnstile');
eq(r.json.turnstile && r.json.turnstile.effectiveSource, 'settings', '配置来源为 settings');
ok(!JSON.stringify(r.json).includes('0x4AAAAAAA_secret_key'), '响应不回显 Secret Key 明文');
ok(r.json.turnstile.secretKeyMasked.includes('•'), 'Secret Key 以掩码回显');

r = await call('/api/settings', { method: 'POST', cookie, body: { turnstileMode: 'lenient' } });
eq(r.status, 200, '单独切换容错模式成功');
eq(r.json.settings && r.json.settings.turnstileMode, 'lenient', '模式已保存为 lenient');
eq(r.json.turnstile && r.json.turnstile.enabled, true, '切换模式不会丢失已有密钥');

r = await call('/api/settings', { method: 'POST', cookie, body: { turnstileSiteKey: '', turnstileSecretKey: '' } });
eq(r.status, 200, '清空全部密钥成功');
eq(r.json.turnstile && r.json.turnstile.enabled, false, '清空后关闭 Turnstile');
eq(r.json.turnstile && r.json.turnstile.effectiveSource, 'none', '清空后来源为 none');

r = await call('/api/turnstile/diagnose');
eq(r.status, 200, '自检接口无需登录可访问');
eq(r.json && r.json.conclusion, 'not-configured', '未配置时自检结论 not-configured');
ok(r.json.host === 'note.example', '自检返回当前域名');
ok(Array.isArray(r.json.advice) && r.json.advice.length > 0, '自检返回修复建议');

await bucket.put('_sys_turnstile_off', '1');
r = await call('/api/turnstile/config');
eq(r.json && r.json.source, 'off', '破窗开关生效后来源为 off');
eq(r.json && r.json.enabled, false, '破窗开关强制关闭人机验证');
r = await call('/api/turnstile/diagnose');
eq(r.json && r.json.conclusion, 'emergency-off', '自检结论 emergency-off');
await bucket.delete('_sys_turnstile_off');

for (let i = 0; i < 10; i++) await call('/api/turnstile/diagnose', { ip: '10.8.8.8' });
r = await call('/api/turnstile/diagnose', { ip: '10.8.8.8' });
eq(r.status, 429, '自检过于频繁返回 429');

/* ==================== F. 账号与会话吊销 ==================== */

section('F. 账号安全与改密/改名');

r = await call('/api/login', { method: 'POST', ip: '10.0.1.2', body: { username: 'admin', password: 'secret123' } });
eq(r.status, 200, '创建第二个会话');
const sessionB = cookieOf(r);

r = await call('/api/password', { method: 'POST', cookie, body: { oldPassword: 'wrong', newPassword: 'newpass123' } });
eq(r.status, 401, '当前密码错误时拒绝改密');

r = await call('/api/password', { method: 'POST', cookie, body: { oldPassword: 'secret123', newPassword: '123' } });
eq(r.status, 400, '新密码过短时拒绝');

r = await call('/api/password', { method: 'POST', cookie, body: { oldPassword: 'secret123', newPassword: 'newpass123' } });
eq(r.status, 200, '修改密码成功');

r = await call('/api/list', { cookie: sessionB });
eq(r.status, 401, '改密后其它设备会话立即失效');
r = await call('/api/list', { cookie });
eq(r.status, 200, '改密后当前设备保持登录');

r = await call('/api/login', { method: 'POST', ip: '10.0.1.3', body: { username: 'admin', password: 'secret123' } });
eq(r.status, 401, '旧密码不再可用');
r = await call('/api/login', { method: 'POST', ip: '10.0.1.4', body: { username: 'admin', password: 'newpass123' } });
eq(r.status, 200, '新密码可登录');
const sessionC = cookieOf(r);

r = await call('/api/password', { method: 'POST', cookie: sessionC, body: { username: 'root', oldPassword: 'newpass123', newPassword: 'newpass456' } });
eq(r.status, 200, '修改用户名与密码成功');
r = await call('/api/list', { cookie: sessionC });
eq(r.status, 200, '改用户名后当前会话仍保持登录');
eq(r.json && r.json.user, 'root', '当前会话用户名同步为 root');
r = await call('/api/list', { cookie });
eq(r.status, 401, '改密后其它会话被吊销');
r = await call('/api/login', { method: 'POST', ip: '10.0.1.5', body: { username: 'root', password: 'newpass456' } });
eq(r.status, 200, '新用户名 + 新密码可登录');
r = await call('/api/login', { method: 'POST', ip: '10.0.1.6', body: { username: 'admin', password: 'newpass456' } });
eq(r.status, 401, '旧用户名不再可用');
const authCookie = sessionC;

/* ==================== G. 统计、响应头与页面语法 ==================== */

section('G. 统计、响应头与页面静态检查');

r = await call('/api/stats', { cookie: authCookie });
eq(r.status, 200, '统计接口正常');
ok(r.json.files >= 1, '统计包含文件数');
ok(r.json.bytes > 0, '统计包含占用字节数');
ok(typeof r.json.activeShares === 'number' && typeof r.json.totalViews === 'number', '统计包含分享数与访问数');
ok(r.json.newest, '统计包含最新文件名');

r = await call('/api/list', { cookie: authCookie });
eq(r.headers.get('cache-control'), 'no-store', 'API 响应 Cache-Control: no-store');
r = await call('/', { cookie: authCookie });
ok(/no-cache/.test(r.headers.get('cache-control') || ''), 'HTML 响应 Cache-Control: no-cache');

r = await call('/share?k=' + pwToken);
ok(/no-cache/.test(r.headers.get('cache-control') || ''), '分享页响应 Cache-Control: no-cache');

const viewsDir = path.join(ROOT, 'src', 'views');
const viewFiles = (await readdir(viewsDir)).filter((f) => f.endsWith('.html'));
eq(viewFiles.length, 6, '共 6 个页面模板');
for (const f of viewFiles) {
  const html = await readFile(path.join(viewsDir, f), 'utf8');
  ok(html.startsWith('<!DOCTYPE html>'), f + ' 以 DOCTYPE 开头');
  const re = /<script(?![^>]*type="application\/json")[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  let idx = 0;
  let syntaxOk = true;
  let err = '';
  while ((m = re.exec(html))) {
    idx++;
    try { new vm.Script(m[1], { filename: f + '#script' + idx }); }
    catch (e) { syntaxOk = false; err = e.message; break; }
  }
  ok(idx > 0, f + ' 包含内联脚本');
  ok(syntaxOk, f + ' 内联脚本语法正确', err);
}

/* ==================== 汇总 ==================== */

console.log('\n' + '─'.repeat(48));
console.log(`结果：${pass} 项通过，${fail} 项失败`);
if (fail) {
  console.log('失败项：\n  - ' + failures.join('\n  - '));
  process.exit(1);
}
