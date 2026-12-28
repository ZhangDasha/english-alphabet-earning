const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFile } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, rm } = require('node:fs/promises');
const { promisify } = require('node:util');
const { PGlite } = require('@electric-sql/pglite');
const { PGLiteSocketServer } = require('@electric-sql/pglite-socket');

const run = promisify(execFile);

async function startApi(env) {
  const proc = spawn(process.execPath, [require.resolve('../src/server')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const stop = async () => {
    if (proc.exitCode !== null || proc.signalCode !== null) return;
    const exited = once(proc, 'exit');
    proc.kill('SIGKILL');
    await exited;
  };
  let timer;
  try {
    const port = await new Promise((resolve, reject) => {
      let stdout = '';
      proc.stdout.on('data', (chunk) => {
        stdout += chunk;
        const match = stdout.match(/api listening on http:\/\/localhost:(\d+)/);
        if (match) resolve(match[1]);
      });
      proc.once('exit', (status) => reject(new Error(`API exited: ${status}`)));
      proc.once('error', reject);
      timer = setTimeout(() => reject(new Error('API startup timed out')), 5000);
    });
    return {
      stop,
      async request(endpoint, { body, cookie, key } = {}) {
        const response = await fetch(`http://127.0.0.1:${port}/api/v1${endpoint}`, {
          method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
          headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
          signal: AbortSignal.timeout(5000)
        });
        const { data } = await response.json();
        return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
      }
    };
  } catch (error) {
    await stop();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

test('AC-001/003/007/014/015/017/020/023/025: PostgreSQL 协议启动、重复迁移、进程重启与重新登录', { timeout: 30000 }, async () => {
  const directory = await mkdtemp('.test-db-');
  let database;
  let socket;
  let api;
  async function startDatabase() {
    database = new PGlite(directory);
    socket = new PGLiteSocketServer({ db: database, host: '127.0.0.1', port: 0 });
    await socket.start();
    return { ...process.env, PORT: '0', NODE_ENV: 'test', DATABASE_URL: `postgresql://postgres@${socket.getServerConn()}/postgres`, GLM_TTS_API_KEY: '' };
  }
  async function stopDatabase() {
    await api?.stop();
    await socket?.stop();
    await database?.close();
    api = socket = database = undefined;
  }

  try {
    const env = await startDatabase();
    const node = (file) => run(process.execPath, [file], { env, timeout: 10000 });
    await assert.rejects(node(require.resolve('../src/server')), (error) => error.code === 1 && /迁移未完成/.test(error.stderr));
    await node(require.resolve('../src/migrate'));
    await node(require.resolve('../src/migrate'));
    api = await startApi(env);
    const credentials = { email: 'restart-fixture@example.invalid', password: 'fixture1234' };
    const registration = await api.request('/auth/register', { body: { ...credentials, guardianConsent: true } });
    assert.equal(registration.status, 201);
    assert.ok(registration.cookie);
    assert.equal(registration.data.parent.passwordHash, undefined);
    const cookie = registration.cookie;
    const created = await api.request('/children', { cookie, body: { nickname: '测试昵称', ageBand: '4-5' } });
    assert.equal(created.status, 201);
    const childPath = `/children/${created.data.child.id}`;
    const practice = await api.request(`${childPath}/practice-sessions`, { cookie, body: { topicId: 'animals' } });
    assert.equal(practice.status, 201);
    const answerPath = `${childPath}/practice-sessions/${practice.data.session.id}/answers`;
    const question = practice.data.session.question;
    const answer = { cookie, key: 'persisted-answer', body: { questionId: question.id, optionId: question.options.find((option) => option.label === 'cat').id } };
    const saved = await api.request(answerPath, answer);
    assert.equal(saved.status, 200);
    assert.equal(saved.data.correct, true);
    const before = await api.request(`${childPath}/progress`, { cookie });
    assert.equal(before.status, 200);
    assert.equal(before.data.topics[0].words[0].attemptCount, 1);
    assert.ok(before.data.lastLearnedAt);

    await stopDatabase();
    api = await startApi(await startDatabase());
    const restored = await api.request('/auth/me', { cookie });
    assert.equal(restored.status, 200);
    assert.deepEqual(restored.data.children, [created.data.child]);
    const login = await api.request('/auth/login', { body: credentials });
    assert.equal(login.status, 200);
    assert.ok(login.cookie);
    assert.notEqual(login.cookie, cookie);
    assert.deepEqual(await api.request(`${childPath}/progress`, { cookie: login.cookie }), before);
    assert.deepEqual(await api.request(answerPath, { ...answer, cookie: login.cookie }), saved);
    assert.deepEqual(await api.request(`${childPath}/progress`, { cookie }), before);
  } finally {
    await stopDatabase();
    await rm(directory, { force: true, recursive: true });
  }
});
