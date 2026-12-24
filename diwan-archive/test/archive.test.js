'use strict';
const assert = require('node:assert/strict');
const A = require('../lib/archive');

const CLOUD = 'ornizlzw';
const IMG = 'https://res.cloudinary.com/' + CLOUD + '/image/upload/v1/a.jpg';
const base = { topic: A.TOPICS[0], era: A.ERAS[0], title: 'عنوان', item_date: '1990', description: 'وصف' };
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok -', name); };

t('YouTube: الصيغ المقبولة', () => {
  const id = 'dQw4w9WgXcQ';
  for (const u of [
    'https://www.youtube.com/watch?v=' + id, 'https://youtu.be/' + id + '?t=5', 'https://m.youtube.com/watch?v=' + id + '&x=1',
    'https://www.youtube.com/shorts/' + id, 'https://www.youtube.com/embed/' + id, 'https://www.youtube-nocookie.com/embed/' + id,
    'https://youtube.com/live/' + id
  ]) assert.equal(A.parseYouTubeId(u), id, u);
});

t('YouTube: المرفوض', () => {
  for (const u of ['javascript:alert(1)', 'https://evil.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/watch?v=short', 'نص عادي', '', null, 42]) assert.equal(A.parseYouTubeId(u), null, String(u));
});

t('validate: سجل صور صالح', () => {
  const v = A.validateRecord({ ...base, kind: 'img', image_urls: [IMG] }, CLOUD);
  assert.ok(v.value); assert.equal(v.value.kind, 'IMG'); assert.equal(v.value.youtube_id, null);
});

t('validate: سجل فيديو صالح ويتجاهل الصور', () => {
  const v = A.validateRecord({ ...base, kind: 'VID', youtube_url: 'https://youtu.be/dQw4w9WgXcQ', image_urls: [IMG] }, CLOUD);
  assert.equal(v.value.youtube_id, 'dQw4w9WgXcQ'); assert.deepEqual(v.value.image_urls, []);
});

t('validate: رفض الروابط الخارجية والخطرة', () => {
  for (const bad of ['https://evil.com/a.jpg', 'https://res.cloudinary.com/other/image/upload/a.jpg',
    'https://res.cloudinary.com/' + CLOUD + '/video/upload/a.mp4', IMG + '"onerror="x', 'javascript:alert(1)']) {
    assert.ok(A.validateRecord({ ...base, kind: 'IMG', image_urls: [bad] }, CLOUD).error, bad);
  }
});

t('validate: حقول ناقصة وقيم غير مسموحة', () => {
  assert.ok(A.validateRecord(null, CLOUD).error);
  assert.ok(A.validateRecord({ ...base, kind: 'DOC' }, CLOUD).error);
  assert.ok(A.validateRecord({ ...base, kind: 'IMG', image_urls: [] }, CLOUD).error);
  assert.ok(A.validateRecord({ ...base, kind: 'IMG', image_urls: Array(21).fill(IMG) }, CLOUD).error);
  assert.ok(A.validateRecord({ ...base, kind: 'IMG', image_urls: [IMG], title: '  ' }, CLOUD).error);
  assert.ok(A.validateRecord({ ...base, kind: 'IMG', image_urls: [IMG], topic: 'x' }, CLOUD).error);
  assert.ok(A.validateRecord({ ...base, kind: 'IMG', image_urls: [IMG], era: 'x' }, CLOUD).error);
  assert.ok(A.validateRecord({ ...base, kind: 'VID', youtube_url: 'https://evil.com' }, CLOUD).error);
});

t('list: تنقية المعاملات', () => {
  const p = A.parseListParams({ page: '-5', limit: '9999', kind: 'vid', topic: 'مجهول', era: A.ERAS[1], q: '  بحث  ' });
  assert.deepEqual(p, { page: 1, limit: 50, kind: 'VID', topic: null, era: A.ERAS[1], q: 'بحث' });
  assert.equal(A.parseListParams({}).limit, 12);
  assert.equal(A.parseListParams({ q: 'x'.repeat(500) }).q.length, 100);
  assert.equal(A.parseListParams({ page: ['1', '2'], kind: { a: 1 } }).kind, null);
});

t('list: الاستعلام معلَّم والقيم مرتبة', () => {
  const p = A.parseListParams({ page: '3', limit: '10', kind: 'IMG', topic: A.TOPICS[1], q: '50%_\\' });
  const q = A.buildListQuery(p);
  const holders = [...new Set(q.text.match(/\$\d+/g))];
  assert.equal(holders.length, q.values.length);
  assert.deepEqual(q.values.slice(0, 3), ['IMG', A.TOPICS[1], '%50\\%\\_\\\\%']);
  assert.equal(q.values.at(-2), 10); assert.equal(q.values.at(-1), 20);
  assert.match(q.text, /LIMIT \$4 OFFSET \$5$/);
  assert.equal(q.countValues.length, 3);
  assert.ok(!q.text.includes('50%'), 'قيمة المستخدم لا تدخل نص SQL');
  assert.ok(!q.text.includes(A.TOPICS[1]));
});

t('list: بدون فلاتر', () => {
  const q = A.buildListQuery(A.parseListParams({}));
  assert.ok(!q.text.includes('WHERE'));
  assert.deepEqual(q.values, [12, 0]);
  assert.match(q.text, /LIMIT \$1 OFFSET \$2$/);
});

console.log('\n' + n + ' اختبارات نجحت');
