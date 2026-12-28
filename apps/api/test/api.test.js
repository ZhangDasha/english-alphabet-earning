const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const { createApp } = require('../src/server');
const { Store } = require('../src/store');
const { migrate } = require('../src/migrate');
const { PGlite } = require('@electric-sql/pglite');

let server;
let base;
let cookie = '';
let childId = '';
let secondCookie = '';
let database;

async function request(path, options = {}, useCookie = cookie) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (useCookie) headers.Cookie = useCookie;
  const response = await fetch(`${base}${path}`, { ...options, headers, body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body });
  const payload = response.status === 204 ? { data: null, error: null } : await response.json();
  const setCookie = response.headers.get('set-cookie');
  return { response, payload, setCookie };
}
async function post(path, body, headers, useCookie) { return request(path, { method: 'POST', body, headers }, useCookie); }

test.before(async () => {
  database = new PGlite();
  await migrate(database);
  server = createApp({ store: new Store(database), ttsApiKey: '' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await database?.close();
});

test('AC-001/002/003/024: 注册同意、重复邮箱和登录态', async () => {
  let result = await post('/api/v1/auth/register', { email: 'Parent@Example.com', password: 'abc12345', guardianConsent: true, consentVersion: 'v1' });
  assert.equal(result.response.status, 201); assert.match(result.payload.data.next, /children/); assert.ok(result.setCookie);
  cookie = result.setCookie.split(';')[0];
  assert.equal(result.payload.data.parent.email, 'parent@example.com');
  assert.equal(result.payload.data.parent.password, undefined);
  result = await post('/api/v1/auth/register', { email: 'parent@example.com', password: 'abc12345', guardianConsent: true });
  assert.equal(result.response.status, 409); assert.equal(result.payload.error.code, 'AUTH_EMAIL_EXISTS');
  result = await request('/api/v1/auth/me'); assert.equal(result.response.status, 200); assert.equal(result.payload.data.children.length, 0);
  result = await post('/api/v1/auth/register', { email: 'no-consent@example.com', password: 'abc12345', guardianConsent: false });
  assert.equal(result.response.status, 400); assert.equal(result.payload.error.code, 'AUTH_CONSENT_REQUIRED');
});

test('AC-004: 错误密码五次后锁定 60 秒', async () => {
  const registered = await post('/api/v1/auth/register', { email: 'throttle@example.com', password: 'abc12345', guardianConsent: true });
  assert.equal(registered.response.status, 201);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const result = await post('/api/v1/auth/login', { email: 'throttle@example.com', password: 'wrong123' });
    assert.equal(result.response.status, 401); assert.equal(result.payload.error.message, '邮箱或密码错误');
  }
  const locked = await post('/api/v1/auth/login', { email: 'throttle@example.com', password: 'wrong123' });
  assert.equal(locked.response.status, 429); assert.equal(locked.payload.error.code, 'AUTH_LOGIN_LOCKED');
});

test('AC-003/007/008: 登录、创建档案和横向归属拒绝', async () => {
  let result = await post('/api/v1/auth/login', { email: 'parent@example.com', password: 'abc12345' });
  assert.equal(result.response.status, 200); cookie = result.setCookie.split(';')[0];
  result = await post('/api/v1/children', { nickname: '小米', ageBand: '3-4' });
  assert.equal(result.response.status, 201); childId = result.payload.data.child.id; assert.deepEqual(Object.keys(result.payload.data.child).sort(), ['ageBand', 'createdAt', 'id', 'nickname']);
  result = await post('/api/v1/auth/register', { email: 'other@example.com', password: 'xyz12345', guardianConsent: true });
  secondCookie = result.setCookie.split(';')[0];
  result = await request(`/api/v1/children/${childId}`, {}, secondCookie);
  assert.equal(result.response.status, 404); assert.equal(result.payload.data, null); assert.doesNotMatch(JSON.stringify(result.payload), /小米/);
  result = await request(`/api/v1/children/${childId}/progress`, {}, secondCookie);
  assert.equal(result.response.status, 404); assert.equal(result.payload.data, null);
});

test('AC-009/012/014/015/016/020: 词库、答题幂等、完成和掌握状态', async () => {
  let result = await request('/api/v1/topics');
  assert.equal(result.response.status, 200); assert.ok(result.payload.data.topics.length >= 4); assert.ok(result.payload.data.topics.every((topic) => topic.wordCount >= 8));
  result = await request('/api/v1/topics/animals');
  assert.equal(result.payload.data.topic.words.length, 8); assert.ok(result.payload.data.topic.words.every((word) => word.wordEn && word.meaningZh && word.image && word.exampleEn));
  const words = result.payload.data.topic.words;
  for (let round = 0; round < 3; round += 1) {
    result = await post(`/api/v1/children/${childId}/practice-sessions`, { topicId: 'animals' });
    const session = result.payload.data.session;
    let current = session.question;
    for (let index = 0; index < session.questionCount; index += 1) {
      const key = `round-${round}-question-${index}`;
      assert.deepEqual(Object.keys(current).sort(), ['id', 'image', 'options']);
      assert.equal(current.image, words[index].image);
      assert.equal(current.options.length, 4);
      const selected = current.options.find((option) => option.label === words[index].wordEn);
      const answer = await post(`/api/v1/children/${childId}/practice-sessions/${session.id}/answers`, { questionId: current.id, optionId: selected.id }, { 'Idempotency-Key': key });
      assert.equal(answer.response.status, 200); assert.equal(answer.payload.data.correct, true);
      const replay = await post(`/api/v1/children/${childId}/practice-sessions/${session.id}/answers`, { questionId: current.id, optionId: selected.id }, { 'Idempotency-Key': key });
      assert.deepEqual(replay.payload.data, answer.payload.data);
      current = answer.payload.data.nextQuestion;
      if (index === session.questionCount - 1) assert.equal(answer.payload.data.completed, true);
    }
    const snapshot = await request(`/api/v1/children/${childId}/progress`);
    assert.equal(snapshot.payload.data.topics[0].words[0].state, round < 2 ? 'learning' : 'mastered');
  }
  result = await request(`/api/v1/children/${childId}/progress`);
  const firstWord = result.payload.data.topics.find((topic) => topic.topicId === 'animals').words[0];
  assert.equal(firstWord.correctCount, 3); assert.equal(firstWord.attemptCount, 3); assert.equal(firstWord.state, 'mastered');
  assert.ok(result.payload.data.lastLearnedAt); assert.ok(firstWord.lastLearnedAt);
  assert.equal(result.payload.data.learnedTopicCount, 1); assert.equal(result.payload.data.learnedWordCount, 8);
  assert.equal(result.payload.data.topics[0].completedSessions, 3);
});

test('AC-017/023: 缺少数据库配置时不以易失模式启动', () => {
  const result = spawnSync(process.execPath, [require.resolve('../src/server')], {
    env: { ...process.env, DATABASE_URL: '', DATA_FILE: '', PORT: '0' }, encoding: 'utf8', timeout: 1500
  });
  assert.equal(result.status, 1, 'API 未在监听前拒绝缺少配置');
  assert.match(result.stderr, /DATABASE_URL/);
});

test('AC-012/013/015/020: 选项乱序且不同幂等键并发重复提交只保存一次', async (context) => {
  const random = context.mock.method(crypto, 'randomInt', () => 0);
  let created;
  try { created = await post(`/api/v1/children/${childId}/practice-sessions`, { topicId: 'animals' }); }
  finally { random.mock.restore(); }
  assert.equal(created.response.status, 201);
  const session = created.payload.data.session;
  const path = `/api/v1/children/${childId}/practice-sessions/${session.id}/answers`;
  const correctOption = session.question.options.find((option) => option.label === 'cat');
  assert.notEqual(correctOption, session.question.options[0]);
  const wrongOption = session.question.options.find((option) => option !== correctOption);
  const answer = { questionId: session.question.id, optionId: wrongOption.id };
  const invalid = await post(path, { ...answer, questionId: 'not-a-question' }, { 'Idempotency-Key': 'invalid-question' });
  assert.equal(invalid.response.status, 422);
  const keys = ['double-click', 'another-device'];
  const results = await Promise.all(keys.map((key) => post(path, answer, { 'Idempotency-Key': key })));
  assert.deepEqual(results.map(({ response }) => response.status).sort(), [200, 409]);
  const accepted = results.findIndex(({ response }) => response.status === 200);
  const response = results[accepted].payload.data;
  const replay = await post(path, answer, { 'Idempotency-Key': keys[accepted] });
  assert.equal(replay.response.status, 200);
  assert.deepEqual(replay.payload.data, response);
  assert.equal(response.correct, false);
  assert.equal(response.correctOptionId, correctOption.id);
  assert.match(response.feedback, /没关系/);
  assert.equal(response.nextQuestion.image, '🐶');
  assert.deepEqual(Object.keys(response.nextQuestion).sort(), ['id', 'image', 'options']);
  const conflict = await post(path, { ...answer, optionId: correctOption.id }, { 'Idempotency-Key': 'new-choice' });
  assert.equal(conflict.response.status, 409);
  const nextAnswer = { questionId: response.nextQuestion.id, optionId: response.nextQuestion.options[0].id };
  const reused = await post(path, nextAnswer, { 'Idempotency-Key': keys[accepted] });
  assert.equal(reused.response.status, 409);
  const progress = await request(`/api/v1/children/${childId}/progress`);
  assert.equal(progress.payload.data.topics[0].words[0].attemptCount, 4);
  assert.equal(progress.payload.data.topics[0].words[0].correctCount, 3);
  assert.deepEqual((await database.query('SELECT answered_count, correct_count FROM practice_sessions WHERE id = $1', [session.id])).rows,
    [{ answered_count: 1, correct_count: 0 }]);
});

test('AC-014/015/017/020: 进度写入失败时回滚答案，恢复后原键可重试', async () => {
  const practice = await post(`/api/v1/children/${childId}/practice-sessions`, { topicId: 'animals' });
  assert.equal(practice.response.status, 201);
  const { id, question } = practice.payload.data.session;
  const path = `/api/v1/children/${childId}/practice-sessions/${id}/answers`;
  const payload = { questionId: question.id, optionId: question.options.find((option) => option.label === 'cat').id };
  const header = { 'Idempotency-Key': 'rollback-then-retry' };
  await database.exec(`CREATE FUNCTION reject_progress_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'fixture write failure'; END $$;
    CREATE TRIGGER reject_progress_fixture BEFORE INSERT OR UPDATE ON word_progress
    FOR EACH ROW EXECUTE FUNCTION reject_progress_fixture();`);
  try {
    const failed = await post(path, payload, header);
    assert.equal(failed.response.status, 503);
    assert.equal(failed.payload.data, null);
    assert.doesNotMatch(JSON.stringify(failed.payload), /fixture write failure/);
    assert.equal((await database.query('SELECT count(*)::int AS total FROM practice_answers WHERE session_id = $1', [id])).rows[0].total, 0);
    assert.equal((await database.query('SELECT answered_count FROM practice_sessions WHERE id = $1', [id])).rows[0].answered_count, 0);
  } finally {
    await database.exec('DROP TRIGGER reject_progress_fixture ON word_progress; DROP FUNCTION reject_progress_fixture();');
  }
  const retry = await post(path, payload, header);
  assert.equal(retry.response.status, 200);
  assert.equal(retry.payload.data.score, 1);
  assert.equal((await database.query('SELECT count(*)::int AS total FROM practice_answers WHERE session_id = $1', [id])).rows[0].total, 1);
});

test('AC-018/019: TTS 缺少服务端密钥返回 503，不暴露上游信息', async () => {
  const result = await post('/api/v1/tts/speech', { wordId: 'animals-cat', kind: 'word' });
  assert.equal(result.response.status, 503); assert.equal(result.payload.error.code, 'TTS_UNAVAILABLE'); assert.doesNotMatch(JSON.stringify(result.payload), /GLM_TTS_API_KEY|open\.bigmodel/);
});

test('AC-010/011/018: TTS 代理只发送词库文本并为例句固定慢速', async () => {
  const calls = [];
  const ttsServer = createApp({ store: new Store(database), ttsApiKey: 'test-only-key', ttsTimeoutMs: 500, fetchImpl: async (_url, options) => {
    calls.push({ url: _url, body: JSON.parse(options.body), authorization: options.headers.Authorization });
    if (calls.length === 3) return new Response('test-only-key', { status: 401 });
    if (calls.length === 4) return new Response('data: {"error":{"message":"test-only-key"}}\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    if (calls.length === 5) return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
    const samples = ['AQACAA==', 'AwAEAA=='];
    const events = samples.map((content) => `data: ${JSON.stringify({ choices: [{ delta: { return_sample_rate: 24000, content } }] })}\r\n\r\n`);
    const stream = Buffer.from(`${events.join('')}data: {"choices":[{"finish_reason":"stop"}]}\r\n\r\n`);
    return new Response(new ReadableStream({ start(controller) {
      for (let index = 0; index < stream.length; index += 13) controller.enqueue(stream.subarray(index, index + 13));
      controller.close();
    } }), { headers: { 'Content-Type': 'text/event-stream' } });
  }});
  await new Promise((resolve) => ttsServer.listen(0, '127.0.0.1', resolve));
  const oldBase = base; base = `http://127.0.0.1:${ttsServer.address().port}`;
  try {
    const registered = await post('/api/v1/auth/register', { email: 'tts@example.com', password: 'abc12345', guardianConsent: true });
    const ttsCookie = registered.setCookie.split(';')[0];
    const result = await post('/api/v1/tts/speech', { wordId: 'animals-cat', kind: 'example' }, {}, ttsCookie);
    assert.equal(result.response.status, 200); assert.equal(result.payload.data.mimeType, 'audio/wav'); assert.equal(calls[0].body.input, 'The cat is soft.'); assert.equal(calls[0].body.speed, 0.8); assert.match(calls[0].authorization, /^Bearer /);
    assert.deepEqual([calls[0].body.response_format, calls[0].body.encode_format, calls[0].body.stream], ['pcm', 'base64', true]);
    const wav = Buffer.from(result.payload.data.audioBase64, 'base64');
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.readUInt32LE(24), 24000);
    assert.deepEqual(wav.subarray(44), Buffer.from([1, 0, 2, 0, 3, 0, 4, 0]));
    const word = await post('/api/v1/tts/speech', { wordId: 'animals-cat', kind: 'word' }, {}, ttsCookie);
    assert.equal(word.response.status, 200);
    assert.equal(calls[1].body.input, 'cat');
    for (const failure of ['HTTP', 'SSE', 'timeout']) {
      const failed = await post('/api/v1/tts/speech', { wordId: 'animals-cat', kind: 'word' }, {}, ttsCookie);
      assert.equal(failed.response.status, 503, failure);
      assert.equal(failed.payload.error.code, 'TTS_UNAVAILABLE');
      assert.doesNotMatch(JSON.stringify(failed.payload), /test-only-key/);
    }
  } finally {
    base = oldBase; await new Promise((resolve) => ttsServer.close(resolve));
  }
});

test('AC-005/006: 未登录受保护接口拒绝，登出清 cookie', async () => {
  let result = await request('/api/v1/children', {}, ''); assert.equal(result.response.status, 401); assert.equal(result.payload.data, null);
  result = await post('/api/v1/auth/logout', {}, {}, cookie); assert.equal(result.response.status, 204); assert.match(result.setCookie, /Max-Age=0/);
  result = await request('/api/v1/auth/me', {}, cookie); assert.equal(result.response.status, 401);
});
