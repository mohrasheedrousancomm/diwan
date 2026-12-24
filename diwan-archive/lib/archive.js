'use strict';

// مصدر واحد للقوائم: الخادم يتحقق منها والواجهة تقرؤها من /api/config
const KINDS = ['IMG', 'VID'];
const TOPICS = ['التاريخ والذاكرة', 'المناسبات والاجتماعات', 'المجتمع والعمل العام', 'الطبيعة والبلدة'];
const ERAS = ['قبل 1990', 'التسعينات', 'الألفينات', 'حديث / معاصر'];

const COLUMNS = 'id, ref_code, kind, topic, era, title, item_date, description, image_urls, youtube_id, published_at';
// يجب أن يطابق تعبير فهرس idx_archive_search_trgm في db/schema.sql
const SEARCH_EXPR = "title || ' ' || coalesce(description, '') || ' ' || ref_code";

function toInt(v, def, min, max) {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function parseListParams(query = {}) {
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const kind = str(query.kind).toUpperCase();
  const topic = str(query.topic);
  const era = str(query.era);
  return {
    page: toInt(query.page, 1, 1, 100000),
    limit: toInt(query.limit, 12, 1, 50),
    kind: KINDS.includes(kind) ? kind : null,
    topic: TOPICS.includes(topic) ? topic : null,
    era: ERAS.includes(era) ? era : null,
    q: str(query.q).slice(0, 100)
  };
}

function escapeLike(s) {
  return s.replace(/[\\%_]/g, '\\$&');
}

// استعلام معلَّم بالمتغيرات ($1..) فقط، فلا يوجد دمج نصوص من المستخدم داخل SQL
function buildListQuery(p) {
  const where = [];
  const values = [];
  const add = (sql, v) => {
    values.push(v);
    where.push(sql.replace('?', '$' + values.length));
  };
  if (p.kind) add('kind = ?', p.kind);
  if (p.topic) add('topic = ?', p.topic);
  if (p.era) add('era = ?', p.era);
  if (p.q) add('(' + SEARCH_EXPR + ') ILIKE ?', '%' + escapeLike(p.q) + '%');

  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const countValues = values.slice();
  values.push(p.limit, (p.page - 1) * p.limit);
  const n = values.length;

  return {
    text: 'SELECT ' + COLUMNS + ', COUNT(*) OVER() AS total FROM archive_items ' + w +
          ' ORDER BY published_at DESC, id DESC LIMIT $' + (n - 1) + ' OFFSET $' + n,
    values,
    countText: 'SELECT COUNT(*)::int AS total FROM archive_items ' + w,
    countValues
  };
}

function parseYouTubeId(input) {
  if (typeof input !== 'string') return null;
  let u;
  try { u = new URL(input.trim()); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  let id = null;
  if (host === 'youtu.be') {
    id = u.pathname.slice(1).split('/')[0];
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') {
      id = u.searchParams.get('v');
    } else {
      const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/);
      if (m) id = m[1];
    }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

function validateRecord(body, cloudName) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'بيانات غير صالحة.' };
  const s = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

  const kind = s(body.kind, 3).toUpperCase();
  if (!KINDS.includes(kind)) return { error: 'نوع السجل يجب أن يكون IMG أو VID.' };
  const topic = s(body.topic, 100);
  if (!TOPICS.includes(topic)) return { error: 'الموضوع غير صالح.' };
  const era = s(body.era, 100);
  if (!ERAS.includes(era)) return { error: 'الفترة غير صالحة.' };
  const title = s(body.title, 300);
  if (!title) return { error: 'العنوان مطلوب.' };
  const item_date = s(body.item_date, 60);
  const description = s(body.description, 4000);

  let image_urls = [];
  let youtube_id = null;
  if (kind === 'IMG') {
    const list = Array.isArray(body.image_urls) ? body.image_urls : [];
    if (list.length < 1 || list.length > 20) return { error: 'أضف من صورة واحدة إلى 20 صورة.' };
    const prefix = 'https://res.cloudinary.com/' + cloudName + '/image/upload/';
    for (const u of list) {
      if (typeof u !== 'string' || u.length > 500 || !u.startsWith(prefix) || /[\s"'<>\\]/.test(u)) {
        return { error: 'رابط صورة غير مسموح: يجب أن يكون من Cloudinary الخاص بالمنصة.' };
      }
    }
    image_urls = list;
  } else {
    youtube_id = parseYouTubeId(body.youtube_url);
    if (!youtube_id) return { error: 'رابط يوتيوب غير صالح.' };
  }
  return { value: { kind, topic, era, title, item_date, description, image_urls, youtube_id } };
}

module.exports = {
  KINDS, TOPICS, ERAS, COLUMNS, SEARCH_EXPR,
  parseListParams, buildListQuery, parseYouTubeId, validateRecord
};
