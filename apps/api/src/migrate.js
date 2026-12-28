const { readdir, readFile } = require('node:fs/promises');
const path = require('node:path');
const { topics } = require('../../../packages/content');
const { openDatabase } = require('./database');

const directory = path.join(__dirname, '../../../db/migrations');
async function versions() {
  return (await readdir(directory)).filter((name) => /^\d{3}_[a-z_]+\.sql$/.test(name)).sort();
}

async function migrate(database) {
  const files = await versions();
  await database.transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(16254001)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY)');
    const installed = new Set((await client.query('SELECT version FROM schema_migrations')).rows.map((row) => row.version));
    for (const file of files) {
      if (installed.has(file)) continue;
      const sql = await readFile(path.join(directory, file), 'utf8');
      await client.exec(sql);
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
    }
    for (const [topicIndex, topic] of topics.entries()) {
      await client.query(`INSERT INTO topics (id, slug, title_zh, sort_order) VALUES ($1,$2,$3,$4)
        ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, title_zh = EXCLUDED.title_zh, sort_order = EXCLUDED.sort_order`,
      [topic.id, topic.slug, topic.titleZh, topicIndex]);
      for (const [wordIndex, word] of topic.words.entries()) {
        await client.query(`INSERT INTO words (id, topic_id, word_en, meaning_zh, image_path, example_en, sort_order)
          VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO UPDATE SET topic_id = EXCLUDED.topic_id,
          word_en = EXCLUDED.word_en, meaning_zh = EXCLUDED.meaning_zh, image_path = EXCLUDED.image_path,
          example_en = EXCLUDED.example_en, sort_order = EXCLUDED.sort_order`,
        [word.id, topic.id, word.wordEn, word.meaningZh, word.image, word.exampleEn, wordIndex]);
      }
    }
  });
}

async function requireSchema(database) {
  const installed = new Set((await database.query('SELECT version FROM schema_migrations')).rows.map((row) => row.version));
  if ((await versions()).some((file) => !installed.has(file))) throw new Error('PostgreSQL 迁移未完成');
}

async function run() {
  const database = openDatabase();
  try {
    await migrate(database);
    console.log('PostgreSQL 迁移完成');
  } finally {
    await database.close();
  }
}

if (require.main === module) run().catch(() => {
  console.error('PostgreSQL 迁移失败，请检查 DATABASE_URL、数据库连接与迁移权限');
  process.exitCode = 1;
});

module.exports = { migrate, requireSchema };
