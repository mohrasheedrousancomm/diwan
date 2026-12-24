'use strict';
require('dotenv').config();

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const { Pool } = require('pg');
const A = require('./lib/archive');

const {
  DATABASE_URL,
  ADMIN_TOKEN,
  CLOUDINARY_CLOUD_NAME = 'ornizlzw',
  CLOUDINARY_UPLOAD_PRESET = 'DIWAN-ARCHIVE',
  PORT = 3000,
  NODE_ENV
} = process.env;
const isProd = NODE_ENV === 'production';

if (!DATABASE_URL) {
  console.error('DATABASE_URL غير مضبوط.');
  process.exit(1);
}
const adminReady = Boolean(ADMIN_TOKEN) && ADMIN_TOKEN.length >= 12 && !ADMIN_TOKEN.startsWith('CHANGE_ME');
if (!adminReady) console.warn('تنبيه: ADMIN_TOKEN غير مضبوط أو ضعيف؛ الإضافة والحذف معطّلان.');

// Neon يتطلب SSL، ويأتي ذلك من ?sslmode=require داخل DATABASE_URL
const pool = new Pool({
  connectionString: DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 15000 // يتسع لبدء Neon بعد الخمول
});
pool.on('error', (e) => console.error('pg pool error:', e.message));

const app = express();
app.set('trust proxy', 1); // Render خلف بروكسي: لازم لعنوان IP الحقيقي في تحديد المعدّل
app.disable('x-powered-by');

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", 'https://fonts.googleapis.com'],
      fontSrc: ['https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com', 'https://i.ytimg.com'],
      frameSrc: ['https://www.youtube-nocookie.com'],
      connectSrc: ["'self'", 'https://api.cloudinary.com'],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: isProd ? [] : null
    }
  }
}));
app.use(compression());
app.use(express.json({ limit: '50kb' }));

const apiLimiter = rateLimit({ windowMs: 5 * 60 * 1000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false });
// محاولات الأدمن الفاشلة فقط تُحتسب (حماية من تخمين كلمة السر)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 20, skipSuccessfulRequests: true,
  standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.' }
});

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function requireAdmin(req, res, next) {
  if (!adminReady) return res.status(503).json({ error: 'لم يُضبط ADMIN_TOKEN على الخادم.' });
  const h = req.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token || !safeEqual(token, ADMIN_TOKEN)) return res.status(401).json({ error: 'غير مصرّح.' });
  next();
}

/* ---------------- API ---------------- */
app.get('/healthz', (req, res) => res.type('text/plain').send('ok'));

app.use('/api', apiLimiter);

// إعدادات عامة وليست سرية
app.get('/api/config', (req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.json({
    cloudName: CLOUDINARY_CLOUD_NAME,
    uploadPreset: CLOUDINARY_UPLOAD_PRESET,
    topics: A.TOPICS,
    eras: A.ERAS
  });
});

app.get('/api/admin/check', authLimiter, requireAdmin, (req, res) => res.json({ ok: true }));

// قائمة + بحث + فلترة + ترقيم صفحات
app.get('/api/archive', async (req, res, next) => {
  try {
    const p = A.parseListParams(req.query);
    const qy = A.buildListQuery(p);
    const { rows } = await pool.query(qy.text, qy.values);
    let total = rows.length ? Number(rows[0].total) : 0;
    if (!rows.length && p.page > 1) {
      total = (await pool.query(qy.countText, qy.countValues)).rows[0].total;
    }
    const items = rows.map(({ total: _t, ...r }) => r);
    res.set('Cache-Control', 'public, max-age=15');
    res.json({ items, page: p.page, limit: p.limit, total, totalPages: Math.max(1, Math.ceil(total / p.limit)) });
  } catch (e) { next(e); }
});

// سجل واحد بالرقم المرجعي (SR-IMG-001) أو بالمعرّف الرقمي
app.get('/api/archive/:ref', async (req, res, next) => {
  try {
    const ref = String(req.params.ref);
    let r;
    if (/^SR-(IMG|VID)-\d+$/i.test(ref)) {
      r = await pool.query('SELECT ' + A.COLUMNS + ' FROM archive_items WHERE ref_code = $1', [ref.toUpperCase()]);
    } else if (/^\d{1,15}$/.test(ref)) {
      r = await pool.query('SELECT ' + A.COLUMNS + ' FROM archive_items WHERE id = $1', [ref]);
    } else {
      return res.status(400).json({ error: 'مرجع غير صالح.' });
    }
    if (!r.rows.length) return res.status(404).json({ error: 'السجل غير موجود.' });
    res.json(r.rows[0]);
  } catch (e) { next(e); }
});

// إضافة سجل (أدمن). الرقم المرجعي وتاريخ النشر يولّدهما Postgres.
app.post('/api/archive', authLimiter, requireAdmin, async (req, res, next) => {
  try {
    const v = A.validateRecord(req.body, CLOUDINARY_CLOUD_NAME);
    if (v.error) return res.status(400).json({ error: v.error });
    const r = v.value;
    const { rows } = await pool.query(
      'INSERT INTO archive_items (kind, topic, era, title, item_date, description, image_urls, youtube_id) ' +
      'VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ' + A.COLUMNS,
      [r.kind, r.topic, r.era, r.title, r.item_date, r.description, r.image_urls, r.youtube_id]
    );
    res.status(201).json(rows[0]);
  } catch (e) { next(e); }
});

app.delete('/api/archive/:id', authLimiter, requireAdmin, async (req, res, next) => {
  try {
    if (!/^\d{1,15}$/.test(req.params.id)) return res.status(400).json({ error: 'معرّف غير صالح.' });
    const r = await pool.query('DELETE FROM archive_items WHERE id = $1 RETURNING id', [req.params.id]);
    if (!r.rowCount) return res.status(404).json({ error: 'السجل غير موجود.' });
    res.status(204).end();
  } catch (e) { next(e); }
});

app.use('/api', (req, res) => res.status(404).json({ error: 'غير موجود.' }));

/* ---------------- الواجهة الثابتة ---------------- */
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON غير صالح.' });
  console.error(err);
  res.status(500).json({ error: 'خطأ في الخادم.' });
});

const server = app.listen(PORT, '0.0.0.0', () => console.log('Diwan archive on :' + PORT));
function shutdown() {
  server.close(() => pool.end().finally(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
