'use strict';

const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 10000;

const DATABASE_URL = process.env.DATABASE_URL;
const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').trim();
const ADMIN_TOKEN = (process.env.ADMIN_TOKEN || '').trim();
const ADMIN_WHATSAPP = (process.env.ADMIN_WHATSAPP || '').trim();
const CLOUD_NAME = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
const UPLOAD_PRESET = (process.env.CLOUDINARY_UPLOAD_PRESET || '').trim();

const PASS_REGEX = /^[A-Za-z]{3}\d{3}$/;
const RESERVATION_HOURS = 24;

if (!ADMIN_TOKEN || ADMIN_TOKEN.length < 8) {
  console.warn('تنبيه: ADMIN_TOKEN غير مضبوط أو ضعيف؛ الإضافة والحذف معطّلان.');
}

const pool = DATABASE_URL
  ? new Pool({
      connectionString: DATABASE_URL,
      ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false }
    })
  : null;

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const CONFIG = {
  cloudName: CLOUD_NAME,
  uploadPreset: UPLOAD_PRESET,
  adminWhatsapp: ADMIN_WHATSAPP,
  reservationHours: RESERVATION_HOURS,
  topics: ['تاريخ ووثائق', 'شخصيات ومواقف', 'مناسبات واجتماعات', 'تراث وعمران', 'أخرى'],
  eras: ['قبل 1950', '1950 - 1979', '1980 - 1999', '2000 - 2019', '2020 - الآن']
};

function hashPass(pass) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pass, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPass(pass, stored) {
  const [salt, key] = String(stored || '').split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(pass, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function isAdminAuth(req) {
  if (!ADMIN_TOKEN || ADMIN_TOKEN.length < 8) return false;
  const auth = req.get('authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  const provided = m[1].trim();
  const a = Buffer.from(provided);
  const b = Buffer.from(ADMIN_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function requireAdmin(req, res, next) {
  if (!isAdminAuth(req)) {
    return res.status(401).json({ error: 'غير مصرح لك بتنفيذ هذا الإجراء.' });
  }
  return next();
}

function safeUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  try {
    const parsed = new URL(s);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function extractYouTubeId(input) {
  const s = String(input || '').trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hostname === 'youtu.be') {
      const id = u.pathname.replace('/', '').slice(0, 11);
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : '';
    }
    const v = u.searchParams.get('v') || '';
    return /^[A-Za-z0-9_-]{11}$/.test(v) ? v : '';
  } catch {
    return '';
  }
}

function makeRef(prefix) {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${rand}`;
}

async function initDb() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS archive_items (
      id BIGSERIAL PRIMARY KEY,
      ref_code TEXT UNIQUE NOT NULL,
      kind TEXT NOT NULL DEFAULT 'IMG',
      topic TEXT DEFAULT '',
      era TEXT DEFAULT '',
      title TEXT NOT NULL,
      item_date TEXT DEFAULT '',
      description TEXT DEFAULT '',
      image_urls JSONB DEFAULT '[]'::jsonb,
      youtube_id TEXT DEFAULT '',
      published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS medical_devices (
      id BIGSERIAL PRIMARY KEY,
      ref_code TEXT UNIQUE NOT NULL,
      device_name TEXT NOT NULL,
      category TEXT DEFAULT '',
      availability TEXT NOT NULL DEFAULT 'available',
      contact_info TEXT DEFAULT '',
      location_note TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      reserved_by TEXT DEFAULT '',
      reserved_at TIMESTAMPTZ,
      expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE medical_devices ADD COLUMN IF NOT EXISTS image_url TEXT DEFAULT '';
    ALTER TABLE medical_devices ADD COLUMN IF NOT EXISTS reserved_by TEXT DEFAULT '';
    ALTER TABLE medical_devices ADD COLUMN IF NOT EXISTS reserved_at TIMESTAMPTZ;
    ALTER TABLE medical_devices ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

    CREATE TABLE IF NOT EXISTS professionals (
      id BIGSERIAL PRIMARY KEY,
      ref_code TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      specialty TEXT NOT NULL,
      service_type TEXT NOT NULL DEFAULT 'professional',
      area_note TEXT DEFAULT '',
      contact_info TEXT DEFAULT '',
      description TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS youth_initiatives (
      id BIGSERIAL PRIMARY KEY,
      ref_code TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      pillar TEXT DEFAULT 'heritage_pitch',
      status TEXT NOT NULL DEFAULT 'active',
      summary TEXT DEFAULT '',
      votes INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id BIGSERIAL PRIMARY KEY,
      ref_code TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      event_date TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS members (
      id BIGSERIAL PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      pass_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS admin_notifications (
      id BIGSERIAL PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      details TEXT NOT NULL,
      member_name TEXT DEFAULT '',
      is_read BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function releaseExpiredReservations() {
  if (!pool) return;
  await pool.query(`
    UPDATE medical_devices
    SET availability = 'available',
        reserved_by = '',
        reserved_at = NULL,
        expires_at = NULL
    WHERE availability = 'reserved'
      AND expires_at IS NOT NULL
      AND expires_at <= NOW()
  `);
}

async function createNotification({ kind, title, details, memberName = '' }) {
  if (!pool) return;
  await pool.query(
    `INSERT INTO admin_notifications (kind, title, details, member_name) VALUES ($1, $2, $3, $4)`,
    [kind, title, details, memberName]
  );
}

app.get('/api/config', (_req, res) => {
  res.json(CONFIG);
});

app.post('/api/admin/login', (req, res) => {
  const user = String(req.body?.username || '').trim();
  const pass = String(req.body?.password || '').trim();
  if (!ADMIN_TOKEN || ADMIN_TOKEN.length < 8) {
    return res.status(503).json({ error: 'ADMIN_TOKEN غير مضبوط على السيرفر.' });
  }
  const userOk = user.toLowerCase() === ADMIN_USERNAME.toLowerCase();
  const a = Buffer.from(pass);
  const b = Buffer.from(ADMIN_TOKEN);
  const passOk = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!userOk || !passOk) {
    return res.status(401).json({ error: 'اسم المستخدم أو كلمة سر الأدمن غير صحيحة.' });
  }
  return res.json({ ok: true, username: ADMIN_USERNAME, token: ADMIN_TOKEN });
});

app.get('/api/admin/check', requireAdmin, (_req, res) => {
  res.json({ ok: true, username: ADMIN_USERNAME });
});

/* ---------- هوية الزوار (3 أحرف + 3 أرقام، بدون هاتف) ---------- */
app.post('/api/members/auth', async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  const displayName = String(req.body?.display_name || '').trim();
  const password = String(req.body?.password || '').trim();
  const mode = req.body?.mode === 'signup' ? 'signup' : 'signin';

  if (displayName.length < 2) {
    return res.status(400).json({ error: 'يرجى إدخال الاسم التعريفي (حرفان على الأقل).' });
  }
  if (!PASS_REGEX.test(password)) {
    return res.status(400).json({ error: 'كلمة السر يجب أن تكون 3 أحرف و3 أرقام (مثال: abc123).' });
  }

  const key = displayName.toLowerCase().replace(/\s+/g, '_');
  const existing = await pool.query('SELECT id, username, display_name, pass_hash FROM members WHERE username = $1', [key]);

  if (mode === 'signup') {
    if (existing.rows.length) {
      return res.status(409).json({ error: 'هذا الاسم مسجل مسبقًا، اختر تسجيل دخول.' });
    }
    const passHash = hashPass(password);
    const ins = await pool.query(
      'INSERT INTO members (username, display_name, pass_hash) VALUES ($1, $2, $3) RETURNING id, display_name',
      [key, displayName, passHash]
    );
    return res.status(201).json({ id: ins.rows[0].id, display_name: ins.rows[0].display_name, mode: 'signup' });
  }

  if (!existing.rows.length) {
    return res.status(404).json({ error: 'الحساب غير موجود، أنشئ حسابًا جديدًا أولًا.' });
  }
  const member = existing.rows[0];
  if (!verifyPass(password, member.pass_hash)) {
    return res.status(401).json({ error: 'كلمة السر غير مطابقة لهذا الاسم.' });
  }
  return res.json({ id: member.id, display_name: member.display_name, mode: 'signin' });
});

app.get('/api/stats', async (_req, res) => {
  if (!pool) {
    return res.json({ archive: 0, availableDevices: 0, professionals: 0, youthInitiatives: 0, announcements: 0, unreadNotifications: 0 });
  }
  await releaseExpiredReservations();
  const [arch, dev, pro, youth, ann, notif] = await Promise.all([
    pool.query('SELECT COUNT(*)::int AS c FROM archive_items'),
    pool.query("SELECT COUNT(*)::int AS c FROM medical_devices WHERE availability = 'available'"),
    pool.query('SELECT COUNT(*)::int AS c FROM professionals'),
    pool.query('SELECT COUNT(*)::int AS c FROM youth_initiatives'),
    pool.query('SELECT COUNT(*)::int AS c FROM announcements'),
    pool.query('SELECT COUNT(*)::int AS c FROM admin_notifications WHERE is_read = FALSE')
  ]);
  res.json({
    archive: arch.rows[0].c,
    availableDevices: dev.rows[0].c,
    professionals: pro.rows[0].c,
    youthInitiatives: youth.rows[0].c,
    announcements: ann.rows[0].c,
    unreadNotifications: notif.rows[0].c
  });
});

app.get('/api/admin/notifications', requireAdmin, async (_req, res) => {
  if (!pool) return res.json({ items: [] });
  const r = await pool.query('SELECT * FROM admin_notifications ORDER BY created_at DESC LIMIT 100');
  res.json({ items: r.rows });
});

app.post('/api/admin/notifications/read-all', requireAdmin, async (_req, res) => {
  if (!pool) return res.json({ ok: true });
  await pool.query('UPDATE admin_notifications SET is_read = TRUE WHERE is_read = FALSE');
  res.json({ ok: true });
});

app.get('/api/announcements', async (_req, res) => {
  if (!pool) return res.json({ items: [] });
  const r = await pool.query('SELECT * FROM announcements ORDER BY created_at DESC');
  res.json({ items: r.rows });
});

app.post('/api/announcements', requireAdmin, async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  const title = String(req.body?.title || '').trim();
  const body = String(req.body?.body || '').trim();
  const eventDate = String(req.body?.event_date || '').trim();
  const imageUrl = safeUrl(req.body?.image_url);
  if (!title || !body) return res.status(400).json({ error: 'العنوان ونص الإعلان مطلوبان.' });

  const refCode = makeRef('SR-ANN');
  const r = await pool.query(
    `INSERT INTO announcements (ref_code, title, body, event_date, image_url)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [refCode, title, body, eventDate, imageUrl]
  );
  res.status(201).json(r.rows[0]);
});

app.delete('/api/announcements/:id', requireAdmin, async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  await pool.query('DELETE FROM announcements WHERE id = $1', [req.params.id]);
  res.status(204).end();
});

app.get('/api/archive', async (req, res) => {
  if (!pool) return res.json({ items: [], total: 0, page: 1, totalPages: 1 });
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 12));
  const offset = (page - 1) * limit;

  const where = [];
  const params = [];
  if (req.query.kind) { params.push(req.query.kind); where.push(`kind = $${params.length}`); }
  if (req.query.topic) { params.push(req.query.topic); where.push(`topic = $${params.length}`); }
  if (req.query.era) { params.push(req.query.era); where.push(`era = $${params.length}`); }
  if (req.query.q) {
    params.push(`%${String(req.query.q).trim()}%`);
    const p = `$${params.length}`;
    where.push(`(title ILIKE ${p} OR ref_code ILIKE ${p} OR description ILIKE ${p})`);
  }
  const sqlWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const [cnt, rows] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS c FROM archive_items ${sqlWhere}`, params),
    pool.query(`SELECT * FROM archive_items ${sqlWhere} ORDER BY published_at DESC LIMIT ${limit} OFFSET ${offset}`, params)
  ]);
  const total = cnt.rows[0].c;
  res.json({ items: rows.rows, total, page, totalPages: Math.max(1, Math.ceil(total / limit)) });
});

app.post('/api/archive', requireAdmin, async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  const allowedKinds = ['IMG', 'TV', 'VID', 'AUD', 'DOC'];
  const kind = allowedKinds.includes(req.body?.kind) ? req.body.kind : 'IMG';
  const title = String(req.body?.title || '').trim();
  if (!title) return res.status(400).json({ error: 'العنوان مطلوب.' });

  const urls = Array.isArray(req.body?.image_urls) ? req.body.image_urls.map(safeUrl).filter(Boolean) : [];
  const ytId = kind === 'VID' || kind === 'TV' ? extractYouTubeId(req.body?.youtube_url) : '';
  if (kind === 'VID' && !ytId) return res.status(400).json({ error: 'رابط يوتيوب غير صالح.' });

  const refCode = makeRef(`SR-${kind}`);
  const r = await pool.query(
    `INSERT INTO archive_items (ref_code, kind, topic, era, title, item_date, description, image_urls, youtube_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9) RETURNING *`,
    [
      refCode, kind,
      String(req.body?.topic || '').trim(),
      String(req.body?.era || '').trim(),
      title,
      String(req.body?.item_date || '').trim(),
      String(req.body?.description || '').trim(),
      JSON.stringify(urls),
      ytId
    ]
  );
  res.status(201).json(r.rows[0]);
});

app.delete('/api/archive/:id', requireAdmin, async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  await pool.query('DELETE FROM archive_items WHERE id = $1', [req.params.id]);
  res.status(204).end();
});

app.get('/api/devices', async (req, res) => {
  if (!pool) return res.json({ items: [] });
  await releaseExpiredReservations();

  const where = [];
  const params = [];
  if (req.query.availability) { params.push(req.query.availability); where.push(`availability = $${params.length}`); }
  if (req.query.q) {
    params.push(`%${String(req.query.q).trim()}%`);
    const p = `$${params.length}`;
    where.push(`(device_name ILIKE ${p} OR category ILIKE ${p} OR notes ILIKE ${p} OR ref_code ILIKE ${p})`);
  }
  const sqlWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const r = await pool.query(`SELECT * FROM medical_devices ${sqlWhere} ORDER BY created_at DESC`, params);
  res.json({ items: r.rows });
});

app.post('/api/devices', requireAdmin, async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  const name = String(req.body?.device_name || '').trim();
  if (!name) return res.status(400).json({ error: 'اسم الجهاز مطلوب.' });

  const refCode = makeRef('SR-DEV');
  const r = await pool.query(
    `INSERT INTO medical_devices (ref_code, device_name, category, availability, contact_info, location_note, notes, image_url)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [
      refCode, name,
      String(req.body?.category || '').trim(),
      ['available', 'reserved', 'loaned'].includes(req.body?.availability) ? req.body.availability : 'available',
      String(req.body?.contact_info || '').trim(),
      String(req.body?.location_note || '').trim(),
      String(req.body?.notes || '').trim(),
      safeUrl(req.body?.image_url)
    ]
  );
  res.status(201).json(r.rows[0]);
});

app.post('/api/devices/:id/reserve', async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  await releaseExpiredReservations();

  const memberName = String(req.body?.member_name || '').trim();
  if (!memberName) {
    return res.status(400).json({ error: 'يرجى تسجيل الدخول بهويتك التعريفية أولاً لحجز الجهاز.' });
  }

  const current = await pool.query('SELECT * FROM medical_devices WHERE id = $1', [req.params.id]);
  if (!current.rows.length) return res.status(404).json({ error: 'الجهاز غير موجود.' });

  const dev = current.rows[0];
  if (dev.availability !== 'available') {
    return res.status(409).json({ error: 'هذا الجهاز غير متاح للحجز حالياً.' });
  }

  const upd = await pool.query(
    `UPDATE medical_devices
     SET availability = 'reserved',
         reserved_by = $1,
         reserved_at = NOW(),
         expires_at = NOW() + INTERVAL '24 hours'
     WHERE id = $2 RETURNING *`,
    [memberName, req.params.id]
  );

  await createNotification({
    kind: 'device_reservation',
    title: `حجز جهاز: ${dev.device_name} (${dev.ref_code})`,
    details: `حجزه ${memberName}. مهلة تأكيد الواتساب 24 ساعة قبل الإلغاء التلقائي.`,
    memberName
  });

  res.json(upd.rows[0]);
});

app.post('/api/devices/:id/release', requireAdmin, async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  const r = await pool.query(
    `UPDATE medical_devices
     SET availability = 'available', reserved_by = '', reserved_at = NULL, expires_at = NULL
     WHERE id = $1 RETURNING *`,
    [req.params.id]
  );
  res.json(r.rows[0] || null);
});

app.delete('/api/devices/:id', requireAdmin, async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  await pool.query('DELETE FROM medical_devices WHERE id = $1', [req.params.id]);
  res.status(204).end();
});

app.get('/api/professionals', async (req, res) => {
  if (!pool) return res.json({ items: [] });
  const where = [];
  const params = [];
  if (req.query.service_type) { params.push(req.query.service_type); where.push(`service_type = $${params.length}`); }
  if (req.query.q) {
    params.push(`%${String(req.query.q).trim()}%`);
    const p = `$${params.length}`;
    where.push(`(full_name ILIKE ${p} OR specialty ILIKE ${p} OR description ILIKE ${p})`);
  }
  const sqlWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const r = await pool.query(`SELECT * FROM professionals ${sqlWhere} ORDER BY created_at DESC`, params);
  res.json({ items: r.rows });
});

app.post('/api/professionals', requireAdmin, async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  const fullName = String(req.body?.full_name || '').trim();
  const specialty = String(req.body?.specialty || '').trim();
  if (!fullName || !specialty) return res.status(400).json({ error: 'الاسم والتخصص مطلوبان.' });

  const refCode = makeRef('SR-PRO');
  const r = await pool.query(
    `INSERT INTO professionals (ref_code, full_name, specialty, service_type, area_note, contact_info, description)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [
      refCode, fullName, specialty,
      req.body?.service_type === 'home_business' ? 'home_business' : 'professional',
      String(req.body?.area_note || '').trim(),
      String(req.body?.contact_info || '').trim(),
      String(req.body?.description || '').trim()
    ]
  );
  res.status(201).json(r.rows[0]);
});

app.delete('/api/professionals/:id', requireAdmin, async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  await pool.query('DELETE FROM professionals WHERE id = $1', [req.params.id]);
  res.status(204).end();
});

app.get('/api/youth-initiatives', async (_req, res) => {
  if (!pool) return res.json({ items: [] });
  const r = await pool.query('SELECT * FROM youth_initiatives ORDER BY created_at DESC');
  res.json({ items: r.rows });
});

app.post('/api/youth-initiatives', async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  const title = String(req.body?.title || '').trim();
  if (!title) return res.status(400).json({ error: 'عنوان المبادرة مطلوب.' });

  const memberName = String(req.body?.member_name || 'زائر').trim();
  const refCode = makeRef('SR-YTH');
  const r = await pool.query(
    `INSERT INTO youth_initiatives (ref_code, title, pillar, status, summary, votes)
     VALUES ($1, $2, $3, 'active', $4, 0) RETURNING *`,
    [refCode, title, String(req.body?.pillar || 'heritage_pitch').trim(), String(req.body?.summary || '').trim()]
  );

  await createNotification({
    kind: 'youth_idea',
    title: `مبادرة جديدة: ${title}`,
    details: String(req.body?.summary || '').trim() || 'بدون وصف إضافي.',
    memberName
  });

  res.status(201).json(r.rows[0]);
});

app.post('/api/youth-initiatives/:id/vote', async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  const delta = Number(req.body?.delta) === -1 ? -1 : 1;
  const r = await pool.query(
    `UPDATE youth_initiatives SET votes = GREATEST(0, votes + $1) WHERE id = $2 RETURNING *`,
    [delta, req.params.id]
  );
  res.json(r.rows[0] || null);
});

app.delete('/api/youth-initiatives/:id', requireAdmin, async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  await pool.query('DELETE FROM youth_initiatives WHERE id = $1', [req.params.id]);
  res.status(204).end();
});

app.post('/api/volunteers', async (req, res) => {
  const fullName = String(req.body?.full_name || '').trim();
  const field = String(req.body?.field || '').trim();
  const skills = String(req.body?.skills || '').trim();
  if (!fullName) return res.status(400).json({ error: 'الاسم الكامل مطلوب.' });

  await createNotification({
    kind: 'volunteer',
    title: `طلب تطوع: ${fullName}`,
    details: `المجال: ${field || 'غير محدد'} — المهارات: ${skills || 'لا يوجد'}`,
    memberName: fullName
  });

  res.status(201).json({ ok: true });
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

(async () => {
  try {
    await initDb();
  } catch (err) {
    console.error('خطأ في تهيئة قاعدة البيانات:', err.message);
  }
  app.listen(PORT, () => {
    console.log(`Diwan archive on :${PORT}`);
  });
})();
