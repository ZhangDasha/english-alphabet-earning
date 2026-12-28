const topics = [
  {
    id: 'animals', slug: 'animals', titleZh: '可爱动物', icon: '🐾',
    words: [
      ['cat', '猫', '🐱', 'The cat is soft.'], ['dog', '狗', '🐶', 'The dog can run.'],
      ['bird', '小鸟', '🐦', 'The bird can fly.'], ['fish', '鱼', '🐟', 'The fish can swim.'],
      ['lion', '狮子', '🦁', 'The lion is strong.'], ['panda', '熊猫', '🐼', 'The panda likes bamboo.'],
      ['rabbit', '兔子', '🐰', 'The rabbit can hop.'], ['monkey', '猴子', '🐵', 'The monkey likes bananas.']
    ]
  },
  {
    id: 'food', slug: 'food', titleZh: '美味食物', icon: '🍎',
    words: [
      ['apple', '苹果', '🍎', 'The apple is red.'], ['banana', '香蕉', '🍌', 'The banana is yellow.'],
      ['bread', '面包', '🍞', 'The bread is warm.'], ['cake', '蛋糕', '🍰', 'The cake is sweet.'],
      ['milk', '牛奶', '🥛', 'The milk is white.'], ['rice', '米饭', '🍚', 'The rice is yummy.'],
      ['egg', '鸡蛋', '🥚', 'The egg is round.'], ['carrot', '胡萝卜', '🥕', 'The carrot is crunchy.']
    ]
  },
  {
    id: 'nature', slug: 'nature', titleZh: '自然世界', icon: '🌈',
    words: [
      ['sun', '太阳', '☀️', 'The sun is bright.'], ['moon', '月亮', '🌙', 'The moon is round.'],
      ['star', '星星', '⭐', 'The star shines at night.'], ['tree', '树', '🌳', 'The tree is tall.'],
      ['flower', '花', '🌸', 'The flower is pretty.'], ['rain', '雨', '🌧️', 'The rain is falling.'],
      ['cloud', '云', '☁️', 'The cloud is white.'], ['rainbow', '彩虹', '🌈', 'The rainbow has colors.']
    ]
  },
  {
    id: 'things', slug: 'things', titleZh: '身边物品', icon: '🎒',
    words: [
      ['book', '书', '📖', 'I read a book.'], ['ball', '球', '⚽', 'The ball can roll.'],
      ['chair', '椅子', '🪑', 'The chair is small.'], ['house', '房子', '🏠', 'The house is cozy.'],
      ['car', '汽车', '🚗', 'The car can go.'], ['toy', '玩具', '🧸', 'The toy is fun.'],
      ['shoe', '鞋子', '👟', 'My shoe is blue.'], ['clock', '时钟', '🕘', 'The clock tells time.']
    ]
  }
].map((topic) => ({
  ...topic,
  words: topic.words.map(([wordEn, meaningZh, image, exampleEn], index) => ({
    id: `${topic.id}-${wordEn}`, wordEn, meaningZh, image, exampleEn, sortOrder: index + 1
  }))
}));

function validateContent() {
  if (topics.length < 4) throw new Error('content requires at least four topics');
  for (const topic of topics) {
    if (topic.words.length < 8) throw new Error(`topic ${topic.id} requires eight words`);
    for (const word of topic.words) {
      for (const field of ['wordEn', 'meaningZh', 'image', 'exampleEn']) {
        if (!word[field]) throw new Error(`${topic.id}/${word.wordEn} missing ${field}`);
      }
    }
  }
  return true;
}

validateContent();
const wordIndex = new Map(topics.flatMap((topic) => topic.words.map((word) => [word.id, { ...word, topicId: topic.id }])));

module.exports = { topics, wordIndex, validateContent };
