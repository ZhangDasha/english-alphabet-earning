const test = require('node:test');
const assert = require('node:assert/strict');
const { topics, validateContent } = require('./data');

test('内置词库满足主题和卡片字段基线', () => {
  assert.equal(validateContent(), true);
  assert.ok(topics.length >= 4);
  assert.ok(topics.every((topic) => topic.words.length >= 8));
  assert.ok(topics.every((topic) => topic.words.every((word) => word.wordEn && word.meaningZh && word.image && word.exampleEn)));
});
