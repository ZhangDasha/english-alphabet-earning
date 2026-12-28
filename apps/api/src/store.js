const crypto = require('node:crypto');
const { topics } = require('../../../packages/content');

const parentFields = 'id, email_normalized AS email, consent_version AS "consentVersion"';
const childFields = 'id, nickname, age_band AS "ageBand", created_at AS "createdAt"';
const isUuid = (value) => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const normalizeEmail = (email) => String(email || '').trim().toLowerCase();
const tokenHash = (token) => crypto.createHash('sha256').update(token).digest('hex');
async function one(database, sql, params) { return (await database.query(sql, params)).rows[0]; }

function passwordHash(password, salt = crypto.randomBytes(16).toString('hex')) {
  const digest = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${digest}`;
}

function verifyPassword(password, stored) {
  const [method, salt, digest] = String(stored || '').split('$');
  if (typeof password !== 'string' || method !== 'scrypt' || !salt || !/^[a-f0-9]{128}$/.test(digest || '')) return false;
  const actual = passwordHash(password, salt).split('$')[2];
  return crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(digest, 'hex'));
}

function createQuestions(words) {
  return words.map((word, index) => {
    const choices = [word, words[(index + 1) % words.length], words[(index + 2) % words.length], words[(index + 3) % words.length]];
    for (let last = choices.length - 1; last > 0; last -= 1) {
      const selected = crypto.randomInt(last + 1);
      [choices[last], choices[selected]] = [choices[selected], choices[last]];
    }
    const options = choices.map((option) => ({ id: crypto.randomUUID(), label: option.wordEn }));
    return { id: crypto.randomUUID(), image: word.image, wordId: word.id, options, correctOptionId: options[choices.indexOf(word)].id };
  });
}

function publicQuestion(question) {
  return question ? { id: question.id, image: question.image, options: question.options } : null;
}

class Store {
  constructor(database) { this.database = database; }

  async register(email, password, consentVersion) {
    const digest = passwordHash(password);
    return this.database.transaction(async (client) => {
      const parent = await one(client, `INSERT INTO parents (id, email_normalized, password_hash, consent_at, consent_version)
        VALUES ($1,$2,$3,now(),$4) ON CONFLICT (email_normalized) DO NOTHING RETURNING ${parentFields}`,
      [crypto.randomUUID(), email, digest, consentVersion]);
      if (!parent) return null;
      return { parent, token: await this.createSession(parent.id, client) };
    });
  }

  findParent(email) {
    return one(this.database, `SELECT ${parentFields}, password_hash AS "passwordHash" FROM parents WHERE email_normalized = $1`, [email]);
  }

  async failedLogin(email) {
    return one(this.database, `INSERT INTO login_throttles (email_normalized, failed_count) VALUES ($1,1)
      ON CONFLICT (email_normalized) DO UPDATE SET
        failed_count = CASE WHEN login_throttles.locked_until > now() THEN login_throttles.failed_count
          WHEN login_throttles.locked_until <= now() THEN 1 ELSE login_throttles.failed_count + 1 END,
        locked_until = CASE WHEN login_throttles.locked_until > now() THEN login_throttles.locked_until
          WHEN login_throttles.locked_until IS NULL AND login_throttles.failed_count >= 4 THEN now() + interval '60 seconds' ELSE NULL END,
        updated_at = now() RETURNING locked_until AS "lockedUntil"`, [email]);
  }

  async isLocked(email) {
    return Boolean(await one(this.database, 'SELECT 1 FROM login_throttles WHERE email_normalized = $1 AND locked_until > now()', [email]));
  }

  async login(parentId, email) {
    return this.database.transaction(async (client) => {
      await client.query('DELETE FROM login_throttles WHERE email_normalized = $1', [email]);
      return this.createSession(parentId, client);
    });
  }

  async createSession(parentId, client) {
    const token = crypto.randomBytes(32).toString('base64url');
    await client.query(`INSERT INTO sessions (id, parent_id, token_hash, expires_at)
      VALUES ($1,$2,$3,now() + interval '24 hours')`, [crypto.randomUUID(), parentId, tokenHash(token)]);
    return token;
  }

  async sessionParent(token) {
    if (!token) return null;
    return one(this.database, `SELECT parents.id, email_normalized AS email, consent_version AS "consentVersion"
      FROM sessions JOIN parents ON parents.id = sessions.parent_id
      WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()`, [tokenHash(token)]);
  }

  async revokeSession(token) {
    if (token) await this.database.query('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [tokenHash(token)]);
  }

  async childrenFor(parentId) {
    return (await this.database.query(`SELECT ${childFields} FROM children WHERE parent_id = $1 ORDER BY created_at`, [parentId])).rows;
  }

  async childFor(parentId, childId) {
    if (!isUuid(childId)) return null;
    return one(this.database, `SELECT ${childFields} FROM children WHERE parent_id = $1 AND id = $2`, [parentId, childId]);
  }

  createChild(parentId, nickname, ageBand) {
    return one(this.database, `INSERT INTO children (id, parent_id, nickname, age_band) VALUES ($1,$2,$3,$4) RETURNING ${childFields}`,
      [crypto.randomUUID(), parentId, nickname, ageBand]);
  }

  async createPractice(parentId, childId, topicId) {
    const topic = topics.find((item) => item.id === topicId);
    if (!topic) return null;
    const questions = createQuestions(topic.words);
    const session = await one(this.database, `INSERT INTO practice_sessions (id, child_id, topic_id, question_count, status, questions)
      SELECT $1, id, $2, $3, 'active', $4 FROM children WHERE id = $5 AND parent_id = $6 RETURNING id`,
    [crypto.randomUUID(), topicId, questions.length, JSON.stringify(questions), childId, parentId]);
    return session && { id: session.id, topicId, questionCount: questions.length, question: publicQuestion(questions[0]) };
  }

  async answer(parentId, childId, sessionId, questionId, optionId, idempotencyKey) {
    if (!isUuid(sessionId) || !isUuid(questionId) || !isUuid(optionId)) return null;
    return this.database.transaction(async (client) => {
      const child = await one(client, 'SELECT id FROM children WHERE id = $1 AND parent_id = $2 FOR UPDATE', [childId, parentId]);
      if (!child) return null;
      const replay = await one(client, `SELECT session_id, question_id, option_id, response_json
        FROM practice_answers WHERE child_id = $1 AND idempotency_key = $2`, [childId, idempotencyKey]);
      if (replay) {
        return replay.session_id === sessionId && replay.question_id === questionId && replay.option_id === optionId
          ? replay.response_json : { conflict: true };
      }
      const alreadyAnswered = await one(client, `SELECT 1 FROM practice_answers
        WHERE child_id = $1 AND session_id = $2 AND question_id = $3`, [childId, sessionId, questionId]);
      if (alreadyAnswered) return { conflict: true };
      const session = await one(client, `SELECT questions, answered_count, correct_count, status FROM practice_sessions
        WHERE id = $1 AND child_id = $2`, [sessionId, childId]);
      const question = session?.questions[session.answered_count];
      if (!question || session.status !== 'active' || question.id !== questionId || !question.options.some((option) => option.id === optionId)) return null;
      const correct = question.correctOptionId === optionId;
      const next = session.questions[session.answered_count + 1];
      const response = {
        correct, correctOptionId: question.correctOptionId,
        feedback: correct ? '太棒了！你答对啦 ✨' : '没关系，再试试！你做得很棒 🌟',
        nextQuestion: publicQuestion(next), completed: !next, score: session.correct_count + Number(correct)
      };
      await client.query(`INSERT INTO practice_answers (id, child_id, session_id, question_id, option_id, is_correct, response_json, idempotency_key)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [crypto.randomUUID(), childId, sessionId, questionId, optionId, correct, JSON.stringify(response), idempotencyKey]);
      await client.query(`INSERT INTO word_progress (child_id, word_id, attempt_count, correct_count, state, last_learned_at)
        VALUES ($1,$2,1,$3,'learning',statement_timestamp()) ON CONFLICT (child_id, word_id) DO UPDATE SET
        attempt_count = word_progress.attempt_count + 1, correct_count = word_progress.correct_count + EXCLUDED.correct_count,
        state = CASE WHEN word_progress.correct_count + EXCLUDED.correct_count >= 3 THEN 'mastered' ELSE 'learning' END,
        last_learned_at = EXCLUDED.last_learned_at, updated_at = statement_timestamp()`, [childId, question.wordId, Number(correct)]);
      await client.query(`UPDATE practice_sessions SET answered_count = answered_count + 1, correct_count = $2,
        status = $3, completed_at = CASE WHEN $3 = 'completed' THEN statement_timestamp() ELSE NULL END WHERE id = $1`,
      [sessionId, response.score, next ? 'active' : 'completed']);
      return response;
    });
  }

  async progress(parentId, childId) {
    const summary = await one(this.database, `SELECT
      (SELECT jsonb_object_agg(word_id, to_jsonb(word_progress)) FROM word_progress WHERE child_id = children.id) AS words,
      (SELECT jsonb_object_agg(topic_id, total) FROM (SELECT topic_id, count(*) AS total FROM practice_sessions
        WHERE child_id = children.id AND status = 'completed' GROUP BY topic_id) AS completed) AS sessions
      FROM children WHERE id = $1 AND parent_id = $2`, [childId, parentId]);
    if (!summary) return null;
    const learned = Object.values(summary.words || {});
    return {
      childId,
      learnedTopicCount: topics.filter((topic) => topic.words.some((word) => summary.words?.[word.id])).length,
      learnedWordCount: learned.length,
      lastLearnedAt: learned.map((row) => new Date(row.last_learned_at).toISOString()).sort().at(-1) || null,
      topics: topics.map((topic) => ({
        topicId: topic.id, titleZh: topic.titleZh, completedSessions: summary.sessions?.[topic.id] || 0,
        words: topic.words.map((word) => {
          const row = summary.words?.[word.id];
          return { wordId: word.id, wordEn: word.wordEn, state: row?.state || 'unlearned', attemptCount: row?.attempt_count || 0,
            correctCount: row?.correct_count || 0, lastLearnedAt: row?.last_learned_at ? new Date(row.last_learned_at).toISOString() : null };
        })
      }))
    };
  }
}

module.exports = { Store, normalizeEmail, verifyPassword };
