const { Pool } = require('pg');

function openDatabase(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('必须配置 DATABASE_URL（PostgreSQL）');
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 3000 });
  pool.on('error', () => console.error('PostgreSQL 空闲连接异常'));
  return {
    query: (sql, params) => pool.query(sql, params),
    close: () => pool.end(),
    async transaction(work) {
      const client = await pool.connect();
      let rollbackError;
      try {
        await client.query('BEGIN');
        const result = await work({ query: client.query.bind(client), exec: (sql) => client.query(sql) });
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch (failure) { rollbackError = failure; }
        throw error;
      } finally {
        client.release(rollbackError);
      }
    }
  };
}

module.exports = { openDatabase };
