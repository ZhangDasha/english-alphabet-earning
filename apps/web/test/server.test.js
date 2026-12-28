const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createApp } = require('../server');

function request(server, pathname) {
  const address = server.address();
  return new Promise((resolve, reject) => {
    const req = http.get({ hostname: '127.0.0.1', port: address.port, path: pathname }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
  });
}

async function withServer(options, callback) {
  const server = createApp(options);
  await new Promise((resolve) => server.listen(0, resolve));
  try {
    return await callback(server);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('P0 回归：根路径查询串、双斜杠和 API 故障不会打挂 Web 服务', async () => {
  await withServer({ upstreamOrigin: 'http://127.0.0.1:1' }, async (server) => {
    const rootWithQuery = await request(server, '/?x=1');
    assert.equal(rootWithQuery.status, 200);
    assert.match(rootWithQuery.body, /<title>小小单词家<\/title>/);

    const doubleSlash = await request(server, '//');
    assert.equal(doubleSlash.status, 200);
    assert.match(doubleSlash.body, /<title>小小单词家<\/title>/);

    const apiUnavailable = await request(server, '/api/v1/topics');
    assert.equal(apiUnavailable.status, 502);
    assert.deepEqual(JSON.parse(apiUnavailable.body).error.code, 'UPSTREAM_UNAVAILABLE');

    const afterFailure = await request(server, '/index.html');
    assert.equal(afterFailure.status, 200);
  });
});
