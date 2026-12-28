const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInContext, createContext } = require('node:vm');

const source = readFileSync(require.resolve('../src/app'), 'utf8');
const initialQuestion = { id: 'question-1', image: '🐱', options: [{ id: 'choice-1', label: 'dog' }, { id: 'choice-2', label: 'cat' }] };

function h5(fetch) {
  const app = { innerHTML: '', replaceChildren() { this.innerHTML = ''; } };
  const elements = new Map([['#app', app]]);
  const events = new Map();
  const context = createContext({
    fetch,
    crypto: { randomUUID: () => 'generated-once' },
    window: { addEventListener: (name, listener) => events.set(name, listener) },
    document: {
      querySelector(selector) { if (!elements.has(selector)) elements.set(selector, {}); return elements.get(selector); },
      querySelectorAll: () => []
    },
    fixture: initialQuestion
  });
  runInContext(source, context);
  return { run: (script) => runInContext(script, context), app, elements, events };
}

test('AC-013/014/020: 双击只发一次，断网重试复用原键，错误项不算并标出正确项', async () => {
  const sent = [];
  let rejectFirst;
  const client = h5((route, request) => {
    sent.push({ route, headers: request.headers, body: request.body });
    if (sent.length === 1) return new Promise((_resolve, reject) => { rejectFirst = reject; });
    return new Response(JSON.stringify({ data: {
      correct: false, correctOptionId: 'choice-2', feedback: '没关系，继续加油！', nextQuestion: null, completed: true, score: 0
    } }));
  });
  client.run(`Object.assign(state, { view: 'practice', child: { id: 'child' }, practice: { id: 'practice', current: fixture } }); render();`);
  const first = client.run(`answer('choice-1')`);
  await client.run(`answer('choice-1')`);
  assert.equal(sent.length, 1);
  assert.doesNotMatch(client.app.innerHTML, /完成啦|已保存/);
  rejectFirst(new TypeError('offline'));
  await first;
  assert.match(client.app.innerHTML, /网络不可用，请重试/);
  assert.doesNotMatch(client.app.innerHTML, /完成啦|已保存/);
  await client.run(`answer('choice-1')`);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
  assert.match(client.app.innerHTML, /class="answer correct" data-option="choice-2" disabled>cat<br \/><small>✓ 正确答案/);
  assert.match(client.app.innerHTML, /没关系，继续加油/);
  assert.doesNotMatch(client.app.innerHTML, /完成啦/);
  client.elements.get('#advance').onclick();
  assert.match(client.app.innerHTML, /完成啦/);
  assert.match(client.app.innerHTML, /<strong>0<\/strong>/);
});

test('AC-005/006/008/015: 只展示当前儿童的进度、计数和时间，重新认证前不展示缓存', async () => {
  const recent = '2026-12-28T01:30:00.000Z';
  let resolveAuth;
  const client = h5((route) => route.endsWith('/auth/me') ? new Promise((resolve) => { resolveAuth = resolve; }) :
    new Response(JSON.stringify({ data: {
      childId: 'child', learnedTopicCount: 1, learnedWordCount: 2, lastLearnedAt: recent,
      topics: [{ titleZh: '动物', words: [{ state: 'learning', wordEn: 'carried-progress', lastLearnedAt: recent }] }]
    } })));
  client.run(`Object.assign(state, { view: 'progress', parent: { id: 'first' }, child: { id: 'child', nickname: '测试' } });`);
  await client.run('loadProgress()');
  assert.match(client.app.innerHTML, /已学 1 个主题 · 2 个单词/);
  assert.match(client.app.innerHTML, /最近学习：[^<]+/);
  assert.match(client.app.innerHTML, /学习中/);
  const resumed = client.events.get('pageshow')();
  assert.doesNotMatch(client.app.innerHTML, /carried-progress/);
  resolveAuth(new Response(JSON.stringify({ data: { parent: { id: 'second' }, children: [] } })));
  await resumed;
  assert.doesNotMatch(client.app.innerHTML, /carried-progress/);
  assert.equal(client.run('state.progress'), null);
});
