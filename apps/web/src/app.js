const app = document.querySelector('#app');
const state = { view: 'login', parent: null, children: [], child: null, topics: [], topic: null, wordIndex: 0, practice: null, message: '', messageKind: '' };

const api = async (path, options = {}) => {
  const response = await fetch(`/api/v1${path}`, { credentials: 'same-origin', cache: 'no-store', ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
  const payload = response.status === 204 ? { data: null, error: null } : await response.json();
  if (!response.ok) throw Object.assign(new Error(payload.error?.message || '请求失败'), { code: payload.error?.code, status: response.status });
  return payload.data;
};
const post = (path, data, headers) => api(path, { method: 'POST', body: JSON.stringify(data), headers });
const escapeHtml = (value) => String(value).replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);
function notice() { return state.message ? `<div class="notice ${state.messageKind}">${escapeHtml(state.message)}</div>` : ''; }
function setMessage(message, kind = 'error') { state.message = message; state.messageKind = kind; render(); }
function shell(content, actions = '') { return `<div class="shell"><header class="topbar"><div class="brand"><span class="brand-mark">🦉</span><span>小小单词家</span></div>${actions}</header>${content}</div>`; }

function renderLogin() {
  app.innerHTML = shell(`<section class="hero"><h1>一起发现英语单词</h1><p>大按钮、好声音，和孩子每天学一点点。</p></section>${notice()}<section class="card"><h2>家长登录</h2><form id="login-form" class="form"><label>邮箱<input name="email" type="email" autocomplete="email" required /></label><label>密码<input name="password" type="password" autocomplete="current-password" required /></label><button type="submit">登录开始</button></form><button class="footer-link" id="show-register">还没有账号？去注册</button></section>`);
  document.querySelector('#login-form').onsubmit = async (event) => { event.preventDefault(); const form = new FormData(event.currentTarget); try { const data = await post('/auth/login', Object.fromEntries(form)); state.parent = data.parent; state.children = data.children; state.view = state.children.length ? 'home' : 'new-child'; state.message = ''; render(); } catch (error) { setMessage(error.message); } };
  document.querySelector('#show-register').onclick = () => { state.message = ''; state.view = 'register'; render(); };
}
function renderRegister() {
  app.innerHTML = shell(`<section class="hero"><h1>创建家长账号</h1><p>先由家长同意隐私摘要，再为孩子开启学习旅程。</p></section>${notice()}<section class="card"><h2>注册</h2><div class="privacy">我们只收集家长邮箱、儿童昵称和年龄段，以及学习进度，用于登录、展示学习内容和记录学习结果。我们不收集儿童真实姓名、照片、证件、位置或联系方式，也不会把儿童资料发送给第三方。</div><form id="register-form" class="form"><label>家长邮箱<input name="email" type="email" autocomplete="email" required /></label><label>密码<input name="password" type="password" minlength="8" autocomplete="new-password" required /><span class="muted">至少 8 位，包含字母和数字</span></label><label class="check"><input name="guardianConsent" type="checkbox" value="true" />我已阅读并同意监护人隐私政策摘要</label><button id="register-submit" type="submit" disabled>同意并注册</button></form><button class="footer-link" id="show-login">已有账号？返回登录</button></section>`);
  const form = document.querySelector('#register-form'); const checkbox = form.elements.guardianConsent; const submit = document.querySelector('#register-submit'); checkbox.onchange = () => { submit.disabled = !checkbox.checked; };
  form.onsubmit = async (event) => { event.preventDefault(); const values = Object.fromEntries(new FormData(form)); values.guardianConsent = checkbox.checked; try { const data = await post('/auth/register', values); state.parent = data.parent; state.children = []; state.view = 'new-child'; state.message = ''; render(); } catch (error) { setMessage(error.message); } };
  document.querySelector('#show-login').onclick = () => { state.message = ''; state.view = 'login'; render(); };
}
function renderNewChild() {
  app.innerHTML = shell(`<section class="hero"><h1>为孩子创建学习档案 🌱</h1><p>只需要一个昵称和年龄段，不收集其他儿童个人资料。</p></section>${notice()}<section class="card"><form id="child-form" class="form"><label>孩子昵称<input name="nickname" maxlength="12" required /></label><label>年龄段<select name="ageBand" required><option value="">请选择</option><option value="3-4">3–4 岁</option><option value="4-5">4–5 岁</option><option value="5-6">5–6 岁</option></select></label><button type="submit">创建儿童档案</button></form></section>`);
  document.querySelector('#child-form').onsubmit = async (event) => { event.preventDefault(); try { const data = await post('/children', Object.fromEntries(new FormData(event.currentTarget))); state.children.push(data.child); state.child = data.child; state.view = 'home'; state.message = ''; render(); } catch (error) { setMessage(error.message); } };
}
function renderHome() {
  const cards = state.children.map((child) => `<button class="child" data-child="${child.id}">🧒<strong>${escapeHtml(child.nickname)}</strong><span class="muted">${escapeHtml(child.ageBand)} 岁</span></button>`).join('');
  app.innerHTML = shell(`<section class="hero"><h1>你好，${escapeHtml(state.parent.email.split('@')[0])} 👋</h1><p>选择一个小朋友，开始今天的单词探险。</p></section>${notice()}<section class="card"><h2>选择学习档案</h2><div class="child-grid">${cards}</div><div class="actions"><button id="add-child" class="secondary">＋ 添加孩子</button><button id="progress" class="secondary">查看学习进度</button></div></section>`, '<button id="logout" class="secondary">退出登录</button>');
  document.querySelectorAll('[data-child]').forEach((button) => { button.onclick = () => { state.child = state.children.find((child) => child.id === button.dataset.child); state.view = 'topics'; render(); }; });
  document.querySelector('#add-child').onclick = () => { state.view = 'new-child'; render(); };
  document.querySelector('#progress').onclick = () => { if (!state.children[0]) return; state.child ||= state.children[0]; state.view = 'progress'; loadProgress(); };
  document.querySelector('#logout').onclick = logout;
}
async function renderTopics() {
  if (!state.topics.length) { try { state.topics = (await api('/topics')).topics; } catch (error) { state.message = error.message; } }
  const cards = state.topics.map((topic) => `<button class="topic" data-topic="${topic.id}"><span>${topic.icon}</span><strong>${escapeHtml(topic.titleZh)}</strong><small>${topic.wordCount} 个单词</small></button>`).join('');
  app.innerHTML = shell(`<section class="hero"><h1>${escapeHtml(state.child.nickname)} 的单词地图 🗺️</h1><p>选一个主题，先看卡片，再挑战小练习。</p></section>${notice()}<section class="card"><h2>主题</h2><div class="topic-grid">${cards}</div><div class="actions"><button id="home" class="secondary">返回档案</button><button id="progress" class="secondary">学习进度</button></div></section>`, '<button id="logout" class="secondary">退出登录</button>');
  document.querySelectorAll('[data-topic]').forEach((button) => { button.onclick = async () => { try { state.topic = (await api(`/topics/${button.dataset.topic}`)).topic; state.wordIndex = 0; state.view = 'cards'; state.message = ''; render(); } catch (error) { setMessage(error.message); } }; });
  document.querySelector('#home').onclick = () => { state.view = 'home'; render(); }; document.querySelector('#progress').onclick = () => { state.view = 'progress'; loadProgress(); }; document.querySelector('#logout').onclick = logout;
}
function currentWord() { return state.topic.words[state.wordIndex]; }
function renderCards() {
  const word = currentWord();
  app.innerHTML = shell(`<section class="card word-card"><div class="muted">${escapeHtml(state.topic.titleZh)} · ${state.wordIndex + 1}/${state.topic.words.length}</div><div class="emoji" aria-hidden="true">${word.image}</div><div class="word">${escapeHtml(word.wordEn)}</div><div class="meaning">${escapeHtml(word.meaningZh)}</div><div class="example">${escapeHtml(word.exampleEn)}</div>${notice()}<div class="word-actions"><button class="icon" id="speak-word" aria-label="播放单词">🔊</button><button class="icon" id="speak-example" aria-label="播放例句">💬</button></div><div class="actions"><button id="prev" class="secondary">上一个</button><button id="next">${state.wordIndex === state.topic.words.length - 1 ? '开始练习' : '下一个'}</button></div></section>`, '<button id="back-topics" class="secondary">主题</button>');
  document.querySelector('#speak-word').onclick = () => speak(word, 'word'); document.querySelector('#speak-example').onclick = () => speak(word, 'example'); document.querySelector('#prev').onclick = () => { state.wordIndex = Math.max(0, state.wordIndex - 1); render(); }; document.querySelector('#next').onclick = () => { if (state.wordIndex === state.topic.words.length - 1) return startPractice(); state.wordIndex += 1; render(); }; document.querySelector('#back-topics').onclick = () => { state.view = 'topics'; render(); };
}
async function speak(word, kind) { try { const data = await post('/tts/speech', { wordId: word.id, kind }); const audio = new Audio(`data:${data.mimeType};base64,${data.audioBase64}`); await audio.play(); } catch (error) { setMessage(error.message.includes('语音') ? error.message : '网络不可用，请重试'); } }
async function startPractice() { try { const data = await post(`/children/${state.child.id}/practice-sessions`, { topicId: state.topic.id }); state.practice = { ...data.session, current: data.session.question }; state.view = 'practice'; state.message = ''; render(); } catch (error) { setMessage(error.message); } }
function renderPractice() {
  const { current: question, feedback, pending, submitting } = state.practice;
  if (!question) return renderComplete();
  const options = question.options.map((option) => {
    const correct = feedback?.correctOptionId === option.id;
    const wrong = feedback && !feedback.correct && pending.optionId === option.id;
    const retry = !submitting && !feedback && pending?.optionId === option.id;
    const disabled = submitting || feedback || (pending && !retry);
    return `<button class="answer${correct ? ' correct' : wrong ? ' wrong' : ''}" data-option="${escapeHtml(option.id)}"${disabled ? ' disabled' : ''}>${escapeHtml(option.label)}${correct ? '<br /><small>✓ 正确答案</small>' : retry ? '<br /><small>点击重试</small>' : ''}</button>`;
  }).join('');
  app.innerHTML = shell(`<section class="card"><h2>看图片，选单词</h2><div class="emoji">${escapeHtml(question.image)}</div><div role="status">${notice()}</div><div class="answer-grid">${options}</div>${feedback ? `<button id="advance">${feedback.completed ? '查看结果' : '下一题'}</button>` : ''}</section>`, '<button id="back-cards" class="secondary">返回卡片</button>');
  document.querySelectorAll('[data-option]').forEach((button) => { button.onclick = () => answer(button.dataset.option); }); document.querySelector('#back-cards').onclick = () => { state.view = 'cards'; render(); };
  if (feedback) document.querySelector('#advance').onclick = () => advancePractice(state.practice, feedback);
}
function advancePractice(practice, feedback) {
  if (state.view !== 'practice' || state.practice !== practice || practice.feedback !== feedback) return;
  state.message = '';
  Object.assign(practice, { feedback: null, pending: null, score: feedback.score, current: feedback.nextQuestion });
  if (feedback.completed) state.view = 'complete';
  render();
}
async function answer(optionId) {
  const practice = state.practice;
  if (state.view !== 'practice' || practice.submitting || practice.feedback || (practice.pending && practice.pending.optionId !== optionId)) return;
  const pending = practice.pending ??= { questionId: practice.current.id, optionId, key: crypto.randomUUID() };
  practice.submitting = true;
  state.message = '';
  render();
  try {
    const result = await post(`/children/${state.child.id}/practice-sessions/${practice.id}/answers`, { questionId: pending.questionId, optionId: pending.optionId }, { 'Idempotency-Key': pending.key });
    if (state.view !== 'practice' || state.practice !== practice) return;
    practice.feedback = result;
    state.message = result.feedback;
    state.messageKind = result.correct ? 'success' : 'info';
    if (result.correct) setTimeout(() => advancePractice(practice, result), 1000);
  } catch (error) {
    if (state.view !== 'practice' || state.practice !== practice) return;
    state.message = error.status ? error.message : '网络不可用，请重试';
    state.messageKind = 'error';
  } finally {
    practice.submitting = false;
    if (state.view === 'practice' && state.practice === practice) render();
  }
}
function renderComplete() { app.innerHTML = shell(`<section class="hero"><h1>完成啦！🎉</h1><p>这次答对了 <strong>${state.practice.score || 0}</strong> 题，继续保持好奇心！</p></section>${notice()}<section class="card"><h2>下一步</h2><div class="actions"><button id="again">再练一次</button><button id="topics" class="secondary">回到主题</button><button id="progress" class="secondary">查看进度</button></div></section>`); document.querySelector('#again').onclick = startPractice; document.querySelector('#topics').onclick = () => { state.view = 'topics'; render(); }; document.querySelector('#progress').onclick = () => { state.view = 'progress'; loadProgress(); }; }
async function loadProgress() {
  const child = state.child;
  state.progress = null;
  state.message = '';
  render();
  try {
    const progress = await api(`/children/${child.id}/progress`);
    if (state.view !== 'progress' || state.child !== child || progress.childId !== child.id) return;
    state.progress = progress;
  } catch (error) {
    if (state.view !== 'progress' || state.child !== child) return;
    state.message = error.status ? error.message : '网络不可用，请重试';
    state.messageKind = 'error';
  }
  render();
}
function learnedTime(value) { return value ? new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '暂无'; }
function renderProgress() {
  const progress = state.progress?.childId === state.child.id ? state.progress : null;
  const rows = (progress?.topics || []).flatMap((topic) => topic.words.map((word) => `<div class="progress-row"><span><strong>${escapeHtml(word.wordEn)}</strong><br /><small>${escapeHtml(topic.titleZh)} · 最近：${escapeHtml(learnedTime(word.lastLearnedAt))}</small></span><span class="pill ${escapeHtml(word.state)}">${word.state === 'mastered' ? '已掌握' : word.state === 'learning' ? '学习中' : '未学'}</span></div>`)).join('');
  const summary = progress ? `<p>已学 ${Number(progress.learnedTopicCount)} 个主题 · ${Number(progress.learnedWordCount)} 个单词</p><p>最近学习：${escapeHtml(learnedTime(progress.lastLearnedAt))}</p>` : '';
  const content = rows || `<p class="muted">${state.message ? '无法显示学习进度' : '正在读取学习进度…'}</p>`;
  app.innerHTML = shell(`<section class="hero"><h1>${escapeHtml(state.child.nickname)} 的进度</h1>${summary}</section>${notice()}<section class="card"><h2>单词进度</h2>${content}</section><button id="back" class="secondary">返回主题</button>`, '<button id="logout" class="secondary">退出登录</button>');
  document.querySelector('#back').onclick = () => { state.view = 'topics'; render(); };
  document.querySelector('#logout').onclick = logout;
}
async function logout() { try { await post('/auth/logout', {}); } finally { Object.assign(state, { view: 'login', parent: null, children: [], child: null, topic: null, practice: null, progress: null, message: '', topics: [] }); render(); } }
async function guard() { if (!state.parent && !['login', 'register'].includes(state.view)) { state.view = 'login'; } render(); }
function render() { if (state.view === 'login') return renderLogin(); if (state.view === 'register') return renderRegister(); if (state.view === 'new-child') return renderNewChild(); if (state.view === 'home') return renderHome(); if (state.view === 'topics') return renderTopics(); if (state.view === 'cards') return renderCards(); if (state.view === 'practice') return renderPractice(); if (state.view === 'complete') return renderComplete(); if (state.view === 'progress') return renderProgress(); return guard(); }
window.addEventListener('pageshow', async () => {
  if (!['login', 'register'].includes(state.view)) app.replaceChildren();
  try {
    const { parent, children } = await api('/auth/me');
    if (state.parent?.id !== parent.id || (state.child && !children.some((child) => child.id === state.child.id))) {
      Object.assign(state, { child: null, topic: null, practice: null, progress: null, message: '', view: 'home' });
    }
    Object.assign(state, { parent, children });
    if (!['cards', 'practice', 'complete', 'progress'].includes(state.view)) state.view = children.length ? 'home' : 'new-child';
  } catch {
    Object.assign(state, { parent: null, children: [], child: null, topic: null, practice: null, progress: null });
    if (!['login', 'register'].includes(state.view)) state.view = 'login';
  }
  render();
});
render();
