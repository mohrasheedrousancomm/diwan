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

const pool = new Pool({
  connectionString: DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 15000
});
pool.on('error', (e) => console.error('pg pool error:', e.message));

const app = express();
app.set('trust proxy', 1);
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

function cleanText(v, max = 500) {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, max);
}

function cleanUrl(v) {
  const s = cleanText(v, 1000);
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    return null;
  } catch {
    return null;
  }
}

function makeRefCode(prefix) {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${Date.now().toString().slice(-4)}-${rand}`;
}

/* ---------------- API ---------------- */
app.get('/healthz', (req, res) => res.type('text/plain').send('ok'));

app.use('/api', apiLimiter);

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

// نبض المنصة (عدادات الأقسام)
app.get('/api/stats', async (req, res, next) => {
  try {
    const [archiveRes, devicesRes, prosRes, youthRes] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS count FROM archive_items'),
      pool.query("SELECT COUNT(*)::int AS count FROM medical_devices WHERE availability = 'available'"),
      pool.query('SELECT COUNT(*)::int AS count FROM professionals'),
      pool.query('SELECT COUNT(*)::int AS count FROM youth_initiatives')
    ]);
    res.json({
      archive: archiveRes.rows[0].count,
      availableDevices: devicesRes.rows[0].count,
      professionals: prosRes.rows[0].count,
      youthInitiatives: youthRes.rows[0].count
    });
  } catch (e) { next(e); }
});

/* ---- الأرشيف ---- */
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

/* ---- بنك الأجهزة الطبية ---- */
app.get('/api/devices', async (req, res, next) => {
  try {
    const availability = cleanText(req.query.availability, 30);
    const category = cleanText(req.query.category, 80);
    const q = cleanText(req.query.q, 120);
    const where = [];
    const values = [];
    if (availability && ['available', 'loaned', 'reserved'].includes(availability)) {
      values.push(availability);
      where.push(`availability = $${values.length}`);
    }
    if (category) {
      values.push(category);
      where.push(`category = $${values.length}`);
    }
    if (q) {
      values.push(`%${q}%`);
      where.push(`(device_name ILIKE $${values.length} OR ref_code ILIKE $${values.length} OR notes ILIKE $${values.length})`);
    }
    const sql =
      'SELECT * FROM medical_devices ' +
      (where.length ? 'WHERE ' + where.join(' AND ') + ' ' : '') +
      'ORDER BY created_at DESC LIMIT 100';
    const { rows } = await pool.query(sql, values);
    res.json({ items: rows });
  } catch (e) { next(e); }
});

app.post('/api/devices', authLimiter, requireAdmin, async (req, res, next) => {
  try {
    const deviceName = cleanText(req.body.device_name, 160);
    const category = cleanText(req.body.category, 80) || 'عام';
    if (!deviceName) return res.status(400).json({ error: 'اسم الجهاز مطلوب.' });
    const conditionStatus = ['new', 'good', 'needs_maintenance'].includes(req.body.condition_status)
      ? req.body.condition_status : 'good';
    const availability = ['available', 'loaned', 'reserved'].includes(req.body.availability)
      ? req.body.availability : 'available';
    const refCode = cleanText(req.body.ref_code, 40) || makeRefCode('DEV');
    const { rows } = await pool.query(
      `INSERT INTO medical_devices
        (ref_code, device_name, category, condition_status, availability, owner_name, contact_info, location_note, image_url, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        refCode,
        deviceName,
        category,
        conditionStatus,
        availability,
        cleanText(req.body.owner_name, 120) || null,
        cleanText(req.body.contact_info, 120) || null,
        cleanText(req.body.location_note, 140) || null,
        cleanUrl(req.body.image_url),
        cleanText(req.body.notes, 1000) || null
      ]
    );
    res.status(201).json(rows[0]);
  } catch (e) { next(e); }
});

app.delete('/api/devices/:id', authLimiter, requireAdmin, async (req, res, next) => {
  try {
    if (!/^\d{1,15}$/.test(req.params.id)) return res.status(400).json({ error: 'معرّف غير صالح.' });
    const r = await pool.query('DELETE FROM medical_devices WHERE id = $1 RETURNING id', [req.params.id]);
    if (!r.rowCount) return res.status(404).json({ error: 'السجل غير موجود.' });
    res.status(204).end();
  } catch (e) { next(e); }
});

/* ---- المهنيون والمشاريع البيتية ---- */
app.get('/api/professionals', async (req, res, next) => {
  try {
    const serviceType = cleanText(req.query.service_type, 30);
    const specialty = cleanText(req.query.specialty, 100);
    const q = cleanText(req.query.q, 120);
    const where = [];
    const values = [];
    if (serviceType && ['professional', 'home_business'].includes(serviceType)) {
      values.push(serviceType);
      where.push(`service_type = $${values.length}`);
    }
    if (specialty) {
      values.push(specialty);
      where.push(`specialty = $${values.length}`);
    }
    if (q) {
      values.push(`%${q}%`);
      where.push(`(full_name ILIKE $${values.length} OR specialty ILIKE $${values.length} OR description ILIKE $${values.length})`);
    }
    const sql =
      'SELECT * FROM professionals ' +
      (where.length ? 'WHERE ' + where.join(' AND ') + ' ' : '') +
      'ORDER BY created_at DESC LIMIT 100';
    const { rows } = await pool.query(sql, values);
    res.json({ items: rows });
  } catch (e) { next(e); }
});

app.post('/api/professionals', authLimiter, requireAdmin, async (req, res, next) => {
  try {
    const fullName = cleanText(req.body.full_name, 160);
    const specialty = cleanText(req.body.specialty, 120);
    if (!fullName || !specialty) return res.status(400).json({ error: 'الاسم والتخصص مطلوبان.' });
    const serviceType = ['professional', 'home_business'].includes(req.body.service_type)
      ? req.body.service_type : 'professional';
    const refCode = cleanText(req.body.ref_code, 40) || makeRefCode('PRO');
    const { rows } = await pool.query(
      `INSERT INTO professionals
        (ref_code, full_name, specialty, service_type, area_note, contact_info, description, image_url, is_verified)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [
        refCode,
        fullName,
        specialty,
        serviceType,
        cleanText(req.body.area_note, 140) || null,
        cleanText(req.body.contact_info, 120) || null,
        cleanText(req.body.description, 1000) || null,
        cleanUrl(req.body.image_url),
        Boolean(req.body.is_verified)
      ]
    );
    res.status(201).json(rows[0]);
  } catch (e) { next(e); }
});

app.delete('/api/professionals/:id', authLimiter, requireAdmin, async (req, res, next) => {
  try {
    if (!/^\d{1,15}$/.test(req.params.id)) return res.status(400).json({ error: 'معرّف غير صالح.' });
    const r = await pool.query('DELETE FROM professionals WHERE id = $1 RETURNING id', [req.params.id]);
    if (!r.rowCount) return res.status(404).json({ error: 'السجل غير موجود.' });
    res.status(204).end();
  } catch (e) { next(e); }
});

/* ---- تجمع شباب سما الروسان ---- */
app.get('/api/youth-initiatives', async (req, res, next) => {
  try {
    const pillar = cleanText(req.query.pillar, 50);
    const status = cleanText(req.query.status, 30);
    const where = [];
    const values = [];
    if (pillar && ['heritage_pitch', 'student_fund', 'tree_planting', 'survey'].includes(pillar)) {
      values.push(pillar);
      where.push(`pillar = $${values.length}`);
    }
    if (status && ['active', 'pending', 'completed'].includes(status)) {
      values.push(status);
      where.push(`status = $${values.length}`);
    }
    const sql =
      'SELECT * FROM youth_initiatives ' +
      (where.length ? 'WHERE ' + where.join(' AND ') + ' ' : '') +
      'ORDER BY created_at DESC LIMIT 100';
    const { rows } = await pool.query(sql, values);
    res.json({ items: rows });
  } catch (e) { next(e); }
});

app.post('/api/youth-initiatives', authLimiter, requireAdmin, async (req, res, next) => {
  try {
    const title = cleanText(req.body.title, 180);
    if (!title) return res.status(400).json({ error: 'عنوان المبادرة مطلوب.' });
    const pillar = ['heritage_pitch', 'student_fund', 'tree_planting', 'survey'].includes(req.body.pillar)
      ? req.body.pillar : 'heritage_pitch';
    const status = ['active', 'pending', 'completed'].includes(req.body.status)
      ? req.body.status : 'active';
    const refCode = cleanText(req.body.ref_code, 40) || makeRefCode('YTH');
    const { rows } = await pool.query(
      `INSERT INTO youth_initiatives
        (ref_code, title, pillar, status, summary, media_url, external_link)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        refCode,
        title,
        pillar,
        status,
        cleanText(req.body.summary, 1500) || null,
        cleanUrl(req.body.media_url),
        cleanUrl(req.body.external_link)
      ]
    );
    res.status(201).json(rows[0]);
  } catch (e) { next(e); }
});

app.delete('/api/youth-initiatives/:id', authLimiter, requireAdmin, async (req, res, next) => {
  try {
    if (!/^\d{1,15}$/.test(req.params.id)) return res.status(400).json({ error: 'معرّف غير صالح.' });
    const r = await pool.query('DELETE FROM youth_initiatives WHERE id = $1 RETURNING id', [req.params.id]);
    if (!r.rowCount) return res.status(404).json({ error: 'السجل غير موجود.' });
    res.status(204).end();
  } catch (e) { next(e); }
});

app.use('/api', (req, res) => res.status(404).json({ error: 'غير موجود.' }));

/* ---------------- الواجهة الثابتة ---------------- */
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));

app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON غير صالح.' });
  if (err && err.code === '23505') return res.status(409).json({ error: 'الرقم المرجعي مكرر.' });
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
