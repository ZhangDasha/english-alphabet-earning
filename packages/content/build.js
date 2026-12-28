const fs = require('node:fs');
const path = require('node:path');
const { topics, validateContent } = require('./data');

validateContent();
const dist = path.join(__dirname, 'dist');
fs.mkdirSync(dist, { recursive: true });
fs.writeFileSync(path.join(dist, 'content.json'), JSON.stringify(topics, null, 2));
console.log(`content build: ${topics.length} topics, ${topics.reduce((n, topic) => n + topic.words.length, 0)} words`);
