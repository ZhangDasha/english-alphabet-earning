const test = require('node:test');
const assert = require('node:assert/strict');
const { ERROR_CODES, envelope } = require('./index');

test('契约错误码和响应 envelope 稳定', () => {
  assert.equal(ERROR_CODES.AUTH_EMAIL_EXISTS, 'AUTH_EMAIL_EXISTS');
  assert.deepEqual(envelope({ ok: true }, null, 'r1'), { data: { ok: true }, error: null, requestId: 'r1' });
});
