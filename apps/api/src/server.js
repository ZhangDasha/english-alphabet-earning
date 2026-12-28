const http = require('node:http');
const crypto = require('node:crypto');
const { Store, normalizeEmail, verifyPassword } = require('./store');
const { openDatabase } = require('./database');
const { requireSchema } = require('./migrate');
const { speechWav } = require('./tts');
const { topics, wordIndex } = require('../../../packages/content');
const { ERROR_CODES, envelope } = require('../../../packages/contracts');

const jsonHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
function requestId() { return crypto.randomUUID(); }
function parseCookies(value = '') { return Object.fromEntries(value.split(';').map((part) => part.trim().split('=').map(decodeURIComponent)).filter(([key]) => key)); }
function cookieHeader(token, secure = process.env.NODE_ENV === 'production') {
  return `session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400${secure ? '; Secure' : ''}`;
}
function clearCookie() { return 'session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'; }
function safeParent(parent) { return { id: parent.id, email: parent.email, consentVersion: parent.consentVersion }; }
function publicChild(child) { return { id: child.id, nickname: child.nickname, ageBand: child.ageBand, createdAt: child.createdAt }; }
function validPassword(password) { return typeof password === 'string' && password.length >= 8 && /[A-Za-z]/.test(password) && /\d/.test(password); }
function errorBody(code, message, extra = {}) { return { code, message, ...extra }; }

class RequestError extends Error {}

function createApp({ store, fetchImpl = fetch, ttsApiKey = process.env.GLM_TTS_API_KEY, ttsTimeoutMs = 3500 }) {
  async function bodyOf(req) {
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 1024 * 1024) throw new RequestError('请求过大'); }
    if (!body) return {};
    try {
      const value = JSON.parse(body);
      if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('invalid object');
      return value;
    } catch { throw new RequestError('请求格式无效'); }
  }
  function send(res, status, data, rid, extraHeaders = {}) {
    res.writeHead(status, { ...jsonHeaders, 'X-Request-Id': rid, ...extraHeaders });
    if (status === 204) return res.end();
    res.end(JSON.stringify(envelope(data, null, rid)));
  }
  function fail(res, status, code, message, rid, extra = {}) {
    res.writeHead(status, { ...jsonHeaders, 'X-Request-Id': rid });
    res.end(JSON.stringify({ ...envelope(null, errorBody(code, message, extra), rid) }));
  }
  function auth(req) { return store.sessionParent(parseCookies(req.headers.cookie).session); }
  async function requireAuth(req, res, rid) { const parent = await auth(req); if (!parent) fail(res, 401, ERROR_CODES.AUTH_UNAUTHENTICATED, '请先登录', rid); return parent; }
  async function childOrFail(parent, childId, res, rid) { const child = await store.childFor(parent.id, childId); if (!child) fail(res, 404, ERROR_CODES.CHILD_FORBIDDEN, '儿童档案不存在', rid); return child; }

  const server = http.createServer(async (req, res) => {
    const rid = requestId();
    try {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      if (req.method === 'OPTIONS') { res.writeHead(204, { ...jsonHeaders, Allow: 'GET,POST,OPTIONS' }); return res.end(); }
      if (!path.startsWith('/api/v1/')) return fail(res, 404, 'NOT_FOUND', '接口不存在', rid);
      const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await bodyOf(req) : {};

      if (req.method === 'POST' && path === '/api/v1/auth/register') {
        const email = normalizeEmail(body.email);
        if (!/^\S+@\S+\.\S+$/.test(email) || !validPassword(body.password)) return fail(res, 400, ERROR_CODES.AUTH_INVALID_INPUT, '请输入合法邮箱和至少 8 位且含字母和数字的密码', rid);
        if (body.guardianConsent !== true) return fail(res, 400, ERROR_CODES.AUTH_CONSENT_REQUIRED, '请先同意监护人隐私政策', rid);
        const registration = await store.register(email, body.password, 'v1');
        if (!registration) return fail(res, 409, ERROR_CODES.AUTH_EMAIL_EXISTS, '该邮箱已注册', rid);
        const { parent, token } = registration;
        return send(res, 201, { parent: safeParent(parent), next: '/children/new' }, rid, { 'Set-Cookie': cookieHeader(token) });
      }
      if (req.method === 'POST' && path === '/api/v1/auth/login') {
        const email = normalizeEmail(body.email);
        if (await store.isLocked(email)) return fail(res, 429, ERROR_CODES.AUTH_LOGIN_LOCKED, '登录尝试过多，请 60 秒后再试', rid, { retryAfterSeconds: 60 });
        const parent = await store.findParent(email);
        if (!parent || !verifyPassword(body.password, parent.passwordHash)) {
          const throttle = await store.failedLogin(email);
          if (throttle.lockedUntil) return fail(res, 429, ERROR_CODES.AUTH_LOGIN_LOCKED, '登录尝试过多，请 60 秒后再试', rid, { retryAfterSeconds: 60 });
          return fail(res, 401, ERROR_CODES.AUTH_INVALID_CREDENTIALS, '邮箱或密码错误', rid);
        }
        const token = await store.login(parent.id, email);
        return send(res, 200, { parent: safeParent(parent), children: (await store.childrenFor(parent.id)).map(publicChild) }, rid, { 'Set-Cookie': cookieHeader(token) });
      }
      if (req.method === 'GET' && path === '/api/v1/auth/me') {
        const parent = await requireAuth(req, res, rid); if (!parent) return;
        return send(res, 200, { parent: safeParent(parent), children: (await store.childrenFor(parent.id)).map(publicChild) }, rid);
      }
      if (req.method === 'POST' && path === '/api/v1/auth/logout') {
        await store.revokeSession(parseCookies(req.headers.cookie).session); return send(res, 204, null, rid, { 'Set-Cookie': clearCookie() });
      }

      if (req.method === 'GET' && path === '/api/v1/children') {
        const parent = await requireAuth(req, res, rid); if (!parent) return; return send(res, 200, { children: (await store.childrenFor(parent.id)).map(publicChild) }, rid);
      }
      if (req.method === 'POST' && path === '/api/v1/children') {
        const parent = await requireAuth(req, res, rid); if (!parent) return;
        const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
        if (!nickname || [...nickname].length > 12 || !['3-4', '4-5', '5-6'].includes(body.ageBand)) return fail(res, 400, ERROR_CODES.CHILD_INVALID_INPUT, '请输入 1–12 个字符昵称和有效年龄段', rid);
        return send(res, 201, { child: publicChild(await store.createChild(parent.id, nickname, body.ageBand)) }, rid);
      }
      const childMatch = path.match(/^\/api\/v1\/children\/([^/]+)$/);
      if (req.method === 'GET' && childMatch) {
        const parent = await requireAuth(req, res, rid); if (!parent) return; const child = await childOrFail(parent, childMatch[1], res, rid); if (!child) return; return send(res, 200, { child: publicChild(child) }, rid);
      }

      if (req.method === 'GET' && path === '/api/v1/topics') return send(res, 200, { topics: topics.map((topic) => ({ id: topic.id, slug: topic.slug, titleZh: topic.titleZh, icon: topic.icon, wordCount: topic.words.length })) }, rid);
      const topicMatch = path.match(/^\/api\/v1\/topics\/([^/]+)$/);
      if (req.method === 'GET' && topicMatch) {
        const topic = topics.find((item) => item.id === topicMatch[1]); if (!topic) return fail(res, 404, ERROR_CODES.CONTENT_NOT_FOUND, '主题不存在', rid);
        return send(res, 200, { topic }, rid);
      }

      const practiceMatch = path.match(/^\/api\/v1\/children\/([^/]+)\/practice-sessions$/);
      if (req.method === 'POST' && practiceMatch) {
        const parent = await requireAuth(req, res, rid); if (!parent) return; const child = await childOrFail(parent, practiceMatch[1], res, rid); if (!child) return;
        const session = await store.createPractice(parent.id, child.id, body.topicId); if (!session) return fail(res, 404, ERROR_CODES.CONTENT_NOT_FOUND, '主题不存在', rid);
        return send(res, 201, { session }, rid);
      }
      const answerMatch = path.match(/^\/api\/v1\/children\/([^/]+)\/practice-sessions\/([^/]+)\/answers$/);
      if (req.method === 'POST' && answerMatch) {
        const parent = await requireAuth(req, res, rid); if (!parent) return; const child = await childOrFail(parent, answerMatch[1], res, rid); if (!child) return;
        const idempotencyKey = req.headers['idempotency-key'];
        if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim() || idempotencyKey.length > 128) return fail(res, 400, ERROR_CODES.PRACTICE_INVALID_ANSWER, '幂等键无效', rid);
        const result = await store.answer(parent.id, child.id, answerMatch[2], body.questionId, body.optionId, idempotencyKey);
        if (!result) return fail(res, 422, ERROR_CODES.PRACTICE_INVALID_ANSWER, '题目或选项无效', rid);
        if (result.conflict) return fail(res, 409, ERROR_CODES.PRACTICE_CONFLICT, '该题已提交或幂等键已使用', rid);
        return send(res, 200, result, rid);
      }
      const progressMatch = path.match(/^\/api\/v1\/children\/([^/]+)\/progress$/);
      if (req.method === 'GET' && progressMatch) {
        const parent = await requireAuth(req, res, rid); if (!parent) return; const child = await childOrFail(parent, progressMatch[1], res, rid); if (!child) return;
        return send(res, 200, await store.progress(parent.id, child.id), rid);
      }
      if (req.method === 'POST' && path === '/api/v1/tts/speech') {
        const parent = await requireAuth(req, res, rid); if (!parent) return;
        const word = wordIndex.get(String(body.wordId || '')); if (!word || !['word', 'example'].includes(body.kind)) return fail(res, 400, ERROR_CODES.TTS_INVALID_INPUT, '语音请求无效', rid);
        if (!ttsApiKey) return fail(res, 503, ERROR_CODES.TTS_UNAVAILABLE, '语音暂时不可用，请稍后再试', rid);
        const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), ttsTimeoutMs);
        try {
          const upstream = await fetchImpl(process.env.GLM_TTS_URL || 'https://open.bigmodel.cn/api/paas/v4/audio/speech', {
            method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${ttsApiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: 'glm-tts', input: body.kind === 'example' ? word.exampleEn : word.wordEn,
              voice: process.env.GLM_TTS_VOICE || 'female', response_format: 'pcm', encode_format: 'base64',
              stream: true, speed: body.kind === 'example' ? 0.8 : 1 }), signal: controller.signal
          });
          const audio = await speechWav(upstream);
          return send(res, 200, { audioBase64: audio.toString('base64'), mimeType: 'audio/wav' }, rid);
        } catch { return fail(res, 503, ERROR_CODES.TTS_UNAVAILABLE, '语音暂时不可用，请稍后再试', rid); } finally { controller.abort(); clearTimeout(timeout); }
      }
      return fail(res, 404, 'NOT_FOUND', '接口不存在', rid);
    } catch (error) {
      if (error instanceof RequestError || error instanceof URIError) return fail(res, 400, 'REQUEST_INVALID', error instanceof RequestError ? error.message : '请求格式无效', rid);
      return fail(res, 503, 'SERVICE_UNAVAILABLE', '服务暂时不可用，请稍后再试', rid);
    }
  });
  return server;
}

async function start() {
  const database = openDatabase();
  try {
    await requireSchema(database);
    const server = createApp({ store: new Store(database) });
    server.on('close', () => database.close());
    const port = Number(process.env.PORT || 3000);
    server.listen(port, () => console.log(`api listening on http://localhost:${server.address().port}`));
  } catch {
    await database.close();
    throw new Error('PostgreSQL 不可用或迁移未完成，请检查 DATABASE_URL 并运行 npm run db:migrate');
  }
}

if (require.main === module) start().catch((error) => { console.error(error.message); process.exitCode = 1; });

module.exports = { createApp };
