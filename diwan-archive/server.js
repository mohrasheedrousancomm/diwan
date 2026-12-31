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

const RESERVATION_HOURS = 24;

if (!ADMIN_TOKEN || ADMIN_TOKEN.length < 8) {
  console.warn('تنبيه: ADMIN_TOKEN غير مضبوط أو ضعيف؛ الإضافة والحذف معطّلان.');
}
if (!CLOUD_NAME || !UPLOAD_PRESET) {
  console.warn('تنبيه: متغيرات Cloudinary ناقصة؛ رفع الصور لن يعمل.');
} else if (/^\d+$/.test(CLOUD_NAME) || /^\d+$/.test(UPLOAD_PRESET) || CLOUD_NAME.includes('://')) {
  console.warn('تنبيه: يبدو أن CLOUDINARY_CLOUD_NAME أو CLOUDINARY_UPLOAD_PRESET يحوي قيمة خاطئة (مفتاح API أو رابط).');
}

const pool = DATABASE_URL
  ? new Pool({
      connectionString: DATABASE_URL,
      ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false }
    })
  : null;

if (pool) pool.on('error', (err) => console.error('خطأ اتصال قاعدة البيانات:', err.message));

const wrap = (fn) => (req, res, next) => {
  try {
    Promise.resolve(fn(req, res, next)).catch(next);
  } catch (err) {
    next(err);
  }
};
for (const method of ['get', 'post', 'put', 'delete']) {
  const original = app[method].bind(app);
  app[method] = (route, ...handlers) =>
    handlers.length ? original(route, ...handlers.map(wrap)) : original(route);
}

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

function isValidTriOrQuadName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return parts.length >= 3 && parts.length <= 5;
}

function normalizeNameKey(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function timingSafeEqualStr(aStr, bStr) {
  const a = Buffer.from(String(aStr || ''));
  const b = Buffer.from(String(bStr || ''));
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isAdminAuth(req) {
  if (!ADMIN_TOKEN || ADMIN_TOKEN.length < 8) return false;
  const auth = req.get('authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  return timingSafeEqualStr(m[1].trim(), ADMIN_TOKEN);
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
  const isId = (v) => /^[A-Za-z0-9_-]{11}$/.test(v);
  if (isId(s)) return s;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
    const parts = u.pathname.split('/').filter(Boolean);
    let id = '';
    if (host === 'youtu.be') {
      id = parts[0] || '';
    } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      id = ['shorts', 'live', 'embed', 'v'].includes(parts[0]) ? parts[1] || '' : u.searchParams.get('v') || '';
    }
    return isId(id) ? id : '';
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
      pillar TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      summary TEXT DEFAULT '',
      proposer_name TEXT DEFAULT '',
      proposer_identity TEXT DEFAULT '',
      votes INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE youth_initiatives ADD COLUMN IF NOT EXISTS proposer_name TEXT DEFAULT '';
    ALTER TABLE youth_initiatives ADD COLUMN IF NOT EXISTS proposer_identity TEXT DEFAULT '';

    CREATE TABLE IF NOT EXISTS youth_endorsements (
      id BIGSERIAL PRIMARY KEY,
      initiative_id BIGINT NOT NULL REFERENCES youth_initiatives(id) ON DELETE CASCADE,
      supporter_name TEXT NOT NULL,
      supporter_key TEXT NOT NULL DEFAULT '',
      voter_fingerprint TEXT NOT NULL DEFAULT '',
      supporter_identity TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE youth_endorsements ADD COLUMN IF NOT EXISTS supporter_key TEXT NOT NULL DEFAULT '';
    ALTER TABLE youth_endorsements ADD COLUMN IF NOT EXISTS voter_fingerprint TEXT NOT NULL DEFAULT '';
    ALTER TABLE youth_endorsements ALTER COLUMN supporter_identity SET DEFAULT '';

    CREATE UNIQUE INDEX IF NOT EXISTS youth_endorsements_unique_name
      ON youth_endorsements (initiative_id, supporter_key)
      WHERE supporter_key <> '';

    CREATE UNIQUE INDEX IF NOT EXISTS youth_endorsements_unique_fp
      ON youth_endorsements (initiative_id, voter_fingerprint)
      WHERE voter_fingerprint <> '';

    CREATE TABLE IF NOT EXISTS youth_settings (
      id INT PRIMARY KEY DEFAULT 1,
      manual_initiatives_count INT NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    INSERT INTO youth_settings (id, manual_initiatives_count)
    VALUES (1, 0)
    ON CONFLICT (id) DO NOTHING;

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
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS admin_notifications (
      id BIGSERIAL PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      details TEXT NOT NULL,
      member_name TEXT DEFAULT '',
      target_tab TEXT DEFAULT '',
      target_dom_id TEXT DEFAULT '',
      ref_code TEXT DEFAULT '',
      is_read BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE admin_notifications ADD COLUMN IF NOT EXISTS target_tab TEXT DEFAULT '';
    ALTER TABLE admin_notifications ADD COLUMN IF NOT EXISTS target_dom_id TEXT DEFAULT '';
    ALTER TABLE admin_notifications ADD COLUMN IF NOT EXISTS ref_code TEXT DEFAULT '';
  `);
}

async function migrateArchive() {
  if (!pool) return;
  const columns = [
    "ref_code TEXT",
    "kind TEXT NOT NULL DEFAULT 'IMG'",
    "topic TEXT DEFAULT ''",
    "era TEXT DEFAULT ''",
    "title TEXT DEFAULT ''",
    "item_date TEXT DEFAULT ''",
    "description TEXT DEFAULT ''",
    "image_urls JSONB DEFAULT '[]'::jsonb",
    "youtube_id TEXT DEFAULT ''",
    "published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()"
  ];
  for (const col of columns) {
    await pool.query(`ALTER TABLE archive_items ADD COLUMN IF NOT EXISTS ${col}`);
  }
  await pool.query(`
    ALTER TABLE archive_items
      DROP CONSTRAINT IF EXISTS archive_items_kind_check,
      ADD CONSTRAINT archive_items_kind_check
        CHECK (kind IN ('IMG', 'TV', 'VID', 'AUD', 'DOC', 'video', 'photo', 'image', 'document', 'audio'))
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

async function createNotification({
  kind,
  title,
  details,
  memberName = '',
  targetTab = '',
  targetDomId = '',
  refCode = ''
}) {
  if (!pool) return;
  await pool.query(
    `INSERT INTO admin_notifications (kind, title, details, member_name, target_tab, target_dom_id, ref_code)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [kind, title, details, memberName, targetTab, targetDomId, refCode]
  );
}

app.get('/api/config', (_req, res) => {
  res.json(CONFIG);
});

app.post('/api/admin/login', (req, res) => {
  const user = String(req.body?.username || '').trim();
  const pass = String(req.body?.password ?? req.body?.token ?? '').trim();
  if (!ADMIN_TOKEN || ADMIN_TOKEN.length < 8) {
    return res.status(503).json({ error: 'ADMIN_TOKEN غير مضبوط على السيرفر.' });
  }
  const userOk = user.toLowerCase() === ADMIN_USERNAME.toLowerCase();
  const passOk = timingSafeEqualStr(pass, ADMIN_TOKEN);
  if (!userOk || !passOk) {
    return res.status(401).json({ error: 'اسم المستخدم أو كلمة سر الأدمن غير صحيحة.' });
  }
  return res.json({ ok: true, username: ADMIN_USERNAME, token: ADMIN_TOKEN });
});

app.get('/api/admin/check', requireAdmin, (_req, res) => {
  res.json({ ok: true, username: ADMIN_USERNAME });
});

app.post('/api/members/identify', async (req, res) => {
  const fullName = String(req.body?.full_name || '').trim().replace(/\s+/g, ' ');
  if (!isValidTriOrQuadName(fullName)) {
    return res.status(400).json({ error: 'يرجى إدخال الاسم الثلاثي أو الرباعي (3 إلى 5 كلمات).' });
  }

  if (pool) {
    const key = normalizeNameKey(fullName);
    await pool.query(
      `INSERT INTO members (username, display_name)
       VALUES ($1, $2)
       ON CONFLICT (username) DO UPDATE SET display_name = EXCLUDED.display_name`,
      [key, fullName]
    );
  }
  return res.json({ ok: true, display_name: fullName });
});

app.get('/api/stats', async (_req, res) => {
  if (!pool) {
    return res.json({
      archive: 0,
      availableDevices: 0,
      professionals: 0,
      youthInitiatives: 0,
      manualYouthInitiatives: 0,
      announcements: 0,
      unreadNotifications: 0
    });
  }
  await releaseExpiredReservations();
  const [arch, dev, pro, youth, settings, ann, notif] = await Promise.all([
    pool.query('SELECT COUNT(*)::int AS c FROM archive_items'),
    pool.query("SELECT COUNT(*)::int AS c FROM medical_devices WHERE availability = 'available'"),
    pool.query('SELECT COUNT(*)::int AS c FROM professionals'),
    pool.query('SELECT COUNT(*)::int AS c FROM youth_initiatives'),
    pool.query('SELECT manual_initiatives_count FROM youth_settings WHERE id = 1'),
    pool.query('SELECT COUNT(*)::int AS c FROM announcements'),
    pool.query('SELECT COUNT(*)::int AS c FROM admin_notifications WHERE is_read = FALSE')
  ]);
  const manualYouth = settings.rows[0]?.manual_initiatives_count ?? 0;
  res.json({
    archive: arch.rows[0].c,
    availableDevices: dev.rows[0].c,
    professionals: pro.rows[0].c,
    youthInitiatives: manualYouth || youth.rows[0].c,
    manualYouthInitiatives: manualYouth,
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
  const ytInput = String(req.body?.youtube_url || req.body?.youtube_id || '').trim();
  const isVideo = kind === 'VID' || kind === 'TV';
  const ytId = isVideo ? extractYouTubeId(ytInput) : '';
  if (isVideo && !ytId && (kind === 'VID' || ytInput)) {
    return res.status(400).json({ error: 'رابط يوتيوب غير صالح.' });
  }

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
  if (!isValidTriOrQuadName(memberName)) {
    return res.status(400).json({ error: 'يرجى تحديد هويتك بالاسم الثلاثي أو الرباعي أولاً.' });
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
     WHERE id = $2 AND availability = 'available' RETURNING *`,
    [memberName, req.params.id]
  );
  if (!upd.rows.length) {
    return res.status(409).json({ error: 'هذا الجهاز غير متاح للحجز حالياً.' });
  }

  await createNotification({
    kind: 'device_reservation',
    title: `حجز جهاز: ${dev.device_name} (${dev.ref_code})`,
    details: `حجزه ${memberName}. مهلة تأكيد الواتساب 24 ساعة قبل الإلغاء التلقائي.`,
    memberName,
    targetTab: 'devices',
    targetDomId: `device-card-${dev.id}`,
    refCode: dev.ref_code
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
  if (!pool) return res.json({ items: [], manualInitiativesCount: 0 });
  const [settingsRes, ideasRes] = await Promise.all([
    pool.query('SELECT manual_initiatives_count FROM youth_settings WHERE id = 1'),
    pool.query(`
      SELECT
        i.*,
        COALESCE(
          json_agg(
            json_build_object(
              'id', e.id,
              'supporter_name', e.supporter_name,
              'created_at', e.created_at
            )
            ORDER BY e.created_at ASC
          ) FILTER (WHERE e.id IS NOT NULL),
          '[]'::json
        ) AS endorsements
      FROM youth_initiatives i
      LEFT JOIN youth_endorsements e ON e.initiative_id = i.id
      GROUP BY i.id
      ORDER BY i.created_at DESC
    `)
  ]);
  res.json({
    items: ideasRes.rows,
    manualInitiativesCount: settingsRes.rows[0]?.manual_initiatives_count ?? 0
  });
});

app.post('/api/youth-initiatives', async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  const title = String(req.body?.title || '').trim();
  if (!title) return res.status(400).json({ error: 'عنوان المبادرة مطلوب.' });

  const proposerName = String(req.body?.proposer_name || req.body?.member_name || '').trim().replace(/\s+/g, ' ');
  if (!isValidTriOrQuadName(proposerName)) {
    return res.status(400).json({ error: 'الاسم الثلاثي أو الرباعي للمقترِح إلزامي.' });
  }

  const refCode = makeRef('SR-YTH');
  const r = await pool.query(
    `INSERT INTO youth_initiatives (ref_code, title, pillar, status, summary, proposer_name, proposer_identity, votes)
     VALUES ($1, $2, '', 'active', $3, $4, '', 0) RETURNING *`,
    [
      refCode,
      title,
      String(req.body?.summary || '').trim(),
      proposerName
    ]
  );

  const created = r.rows[0];
  await createNotification({
    kind: 'youth_idea',
    title: `مبادرة جديدة: ${title}`,
    details: `المقترِح: ${proposerName} — ${String(req.body?.summary || '').trim() || 'بدون وصف إضافي.'}`,
    memberName: proposerName,
    targetTab: 'youth',
    targetDomId: `youth-idea-${created.id}`,
    refCode
  });

  res.status(201).json({ ...created, endorsements: [] });
});

app.post('/api/youth-initiatives/:id/endorse', async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  const supporterName = String(req.body?.supporterName || req.body?.supporter_name || '').trim().replace(/\s+/g, ' ');
  if (!isValidTriOrQuadName(supporterName)) {
    return res.status(400).json({ error: 'يرجى إدخال الاسم الثلاثي أو الرباعي لتوضيح هوية المؤيِّد.' });
  }

  const supporterKey = normalizeNameKey(supporterName);
  const voterFp = String(req.body?.voterFingerprint || req.body?.voter_fingerprint || '').trim().slice(0, 120);

  const existing = await pool.query(
    `SELECT id FROM youth_endorsements
     WHERE initiative_id = $1
       AND (supporter_key = $2 OR ($3 <> '' AND voter_fingerprint = $3))
     LIMIT 1`,
    [req.params.id, supporterKey, voterFp]
  );

  if (existing.rows.length) {
    return res.status(409).json({ error: 'تم تسجيل تأييد هذا الاسم أو من هذا الجهاز مسبقاً لهذه المبادرة.' });
  }

  try {
    await pool.query(
      `INSERT INTO youth_endorsements (initiative_id, supporter_name, supporter_key, voter_fingerprint, supporter_identity)
       VALUES ($1, $2, $3, $4, '')`,
      [req.params.id, supporterName, supporterKey, voterFp]
    );
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'تم تسجيل تأييد هذا الاسم أو من هذا الجهاز مسبقاً لهذه المبادرة.' });
    }
    throw err;
  }

  const countRes = await pool.query(
    `UPDATE youth_initiatives
     SET votes = (SELECT COUNT(*)::int FROM youth_endorsements WHERE initiative_id = $1)
     WHERE id = $1
     RETURNING votes`,
    [req.params.id]
  );

  const listRes = await pool.query(
    `SELECT id, supporter_name, created_at
     FROM youth_endorsements
     WHERE initiative_id = $1
     ORDER BY created_at ASC`,
    [req.params.id]
  );

  res.status(201).json({
    ok: true,
    votes: countRes.rows[0]?.votes ?? listRes.rows.length,
    endorsements: listRes.rows
  });
});

app.post('/api/youth-initiatives/:id/vote', async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  const delta = Number(req.body?.delta) === -1 ? -1 : 1;
  if (delta === -1) {
    const supporterKey = normalizeNameKey(req.body?.supporter_name || '');
    const voterFp = String(req.body?.voter_fingerprint || '').trim().slice(0, 120);
    if (supporterKey || voterFp) {
      await pool.query(
        `DELETE FROM youth_endorsements
         WHERE initiative_id = $1
           AND (($2 <> '' AND supporter_key = $2) OR ($3 <> '' AND voter_fingerprint = $3))`,
        [req.params.id, supporterKey, voterFp]
      );
    }
    const cnt = await pool.query(
      `UPDATE youth_initiatives
       SET votes = (SELECT COUNT(*)::int FROM youth_endorsements WHERE initiative_id = $1)
       WHERE id = $1 RETURNING *`,
      [req.params.id]
    );
    return res.json(cnt.rows[0] || null);
  }
  const r = await pool.query(
    `UPDATE youth_initiatives SET votes = GREATEST(0, votes + $1) WHERE id = $2 RETURNING *`,
    [delta, req.params.id]
  );
  res.json(r.rows[0] || null);
});

app.put('/api/admin/youth/initiatives-count', requireAdmin, async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'قاعدة البيانات غير متصلة.' });
  const count = Number(req.body?.count);
  if (!Number.isInteger(count) || count < 0) {
    return res.status(400).json({ error: 'يرجى إدخال رقم صحيح غير سالب لعدد المبادرات.' });
  }
  await pool.query(
    `INSERT INTO youth_settings (id, manual_initiatives_count, updated_at)
     VALUES (1, $1, NOW())
     ON CONFLICT (id)
     DO UPDATE SET manual_initiatives_count = EXCLUDED.manual_initiatives_count, updated_at = NOW()`,
    [count]
  );
  res.json({ ok: true, manualInitiativesCount: count });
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
    memberName: fullName,
    targetTab: 'youth',
    targetDomId: 'volForm'
  });

  res.status(201).json({ ok: true });
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, req, res, next) => {
  console.error(`[ERROR] ${req.method} ${req.path} code=${err.code || '-'} constraint=${err.constraint || '-'} column=${err.column || '-'} message=${err.message}`);
  if (res.headersSent) return next(err);
  const status = err.status || 500;
  const hint = isAdminAuth(req) && err.code ? ` (رمز الخطأ: ${err.code} — ${err.message})` : '';
  res.status(status).json({ error: `حدث خطأ غير متوقع.${hint}` });
});

(async () => {
  try {
    await initDb();
  } catch (err) {
    console.error('خطأ في تهيئة قاعدة البيانات:', err.message);
  }
  try {
    await migrateArchive();
  } catch (err) {
    console.error('خطأ في ترقية جدول الأرشيف:', err.message);
  }
  app.listen(PORT, () => {
    console.log(`Diwan archive on :${PORT}`);
  });
})();
