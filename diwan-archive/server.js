const express = require('express');
const path = require('path');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 10000;

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
});

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false,
});

pool.on('error', (err) => {
  console.error('PostgreSQL Pool Error:', err);
});

const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || '').trim();
const ADMIN_TOKEN = (process.env.ADMIN_TOKEN || '').trim();

function isAdmin(req) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  return Boolean(ADMIN_TOKEN && token === ADMIN_TOKEN);
}

function isValidFullName(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  return words.length >= 3 && words.length <= 5;
}

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, status: 'Live' });
  } catch (err) {
    console.error('Health Check Error:', err);
    res.status(500).json({ ok: false, error: 'Database unavailable' });
  }
});

app.post('/api/admin/login', (req, res) => {
  try {
    const username = String(req.body?.username || '').trim();
    const token = String(req.body?.token || '').trim();

    if (!ADMIN_USERNAME || !ADMIN_TOKEN) {
      return res.status(500).json({ error: 'إعدادات الأدمن غير مكتملة على السيرفر.' });
    }

    if (username !== ADMIN_USERNAME || token !== ADMIN_TOKEN) {
      return res.status(401).json({ error: 'اسم المستخدم أو كلمة سر الأدمن غير صحيحة.' });
    }

    return res.json({
      ok: true,
      username: ADMIN_USERNAME,
      token: ADMIN_TOKEN,
    });
  } catch (err) {
    console.error('Admin Login Error:', err);
    return res.status(500).json({ error: 'تعذّر تسجيل الدخول حالياً.' });
  }
});

// حجز جهاز طبي (هاتف اختياري + معالجة آمنة)
app.post('/api/bookings', async (req, res) => {
  try {
    const body = req.body || {};
    const postId = Number(body.postId ?? body.post_id ?? body.deviceId ?? 0) || null;
    const fullName = String(body.fullName || body.visitorName || body.name || '').trim();
    const phone = body.phone ? String(body.phone).trim() : null;
    const notes = body.notes ? String(body.notes).trim() : null;

    if (!isValidFullName(fullName)) {
      return res.status(400).json({ error: 'يرجى إدخال الاسم الثلاثي أو الرباعي بشكل صحيح.' });
    }

    const insertResult = await pool.query(
      `INSERT INTO bookings (post_id, full_name, phone, notes, status, created_at)
       VALUES ($1, $2, $3, $4, 'pending', NOW())
       RETURNING *`,
      [postId, fullName, phone, notes]
    );

    return res.status(201).json({
      ok: true,
      booking: insertResult.rows[0],
      policyNotice:
        'يُرجى استكمال التأكيد بالتواصل مع المسؤول خلال 24 ساعة؛ وفي حال تعذّر التواصل خلال هذه المدة يُعدّ الحجز ملغياً تلقائياً.',
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'يوجد طلب حجز مسجّل مسبقاً لهذا العنصر.' });
    }
    console.error('Booking DB Error:', err);
    return res.status(500).json({ error: 'تعذّر حفظ الحجز في قاعدة البيانات حالياً.' });
  }
});

// جلب بيانات تجمع الشباب (العدّاد اليدوي + الأفكار + أسماء وهويات المؤيِّدين)
app.get('/api/youth', async (req, res) => {
  try {
    const settingsRes = await pool.query(
      'SELECT manual_initiatives_count FROM youth_settings WHERE id = 1'
    );
    const manualInitiativesCount = settingsRes.rows[0]?.manual_initiatives_count ?? 1;

    const ideasRes = await pool.query(`
      SELECT
        i.id,
        i.title,
        i.axis,
        i.description,
        i.proposer_name,
        i.proposer_identity,
        i.created_at,
        COALESCE(
          json_agg(
            json_build_object(
              'id', e.id,
              'supporter_name', e.supporter_name,
              'supporter_identity', e.supporter_identity,
              'created_at', e.created_at
            )
            ORDER BY e.created_at ASC
          ) FILTER (WHERE e.id IS NOT NULL),
          '[]'::json
        ) AS endorsements
      FROM youth_ideas i
      LEFT JOIN youth_idea_endorsements e ON e.idea_id = i.id
      GROUP BY i.id
      ORDER BY i.created_at DESC
    `);

    return res.json({
      ok: true,
      manualInitiativesCount,
      ideas: ideasRes.rows,
    });
  } catch (err) {
    console.error('Youth GET Error:', err);
    return res.status(500).json({ error: 'تعذّر تحميل بيانات تجمع الشباب.' });
  }
});

// اقتراح فكرة أو مبادرة جديدة (الاسم الثلاثي/الرباعي + الهوية إلزاميان)
app.post('/api/youth/ideas', async (req, res) => {
  try {
    const title = String(req.body?.title || '').trim();
    const axis = String(req.body?.axis || 'مبادرة التراث').trim();
    const description = String(req.body?.description || '').trim();
    const proposerName = String(req.body?.proposerName || '').trim();
    const proposerIdentity = String(req.body?.proposerIdentity || '').trim();

    if (!title || !description) {
      return res.status(400).json({ error: 'يرجى إدخال عنوان الفكرة والوصف المختصر.' });
    }
    if (!isValidFullName(proposerName)) {
      return res.status(400).json({ error: 'الاسم الثلاثي أو الرباعي للمقترِح إلزامي.' });
    }
    if (!proposerIdentity) {
      return res.status(400).json({ error: 'تحديد هوية المقترِح إلزامي.' });
    }

    const result = await pool.query(
      `INSERT INTO youth_ideas (title, axis, description, proposer_name, proposer_identity)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [title, axis, description, proposerName, proposerIdentity]
    );

    return res.status(201).json({ ok: true, idea: { ...result.rows[0], endorsements: [] } });
  } catch (err) {
    console.error('Youth Idea POST Error:', err);
    return res.status(500).json({ error: 'تعذّر حفظ الفكرة أو المبادرة.' });
  }
});

// تأييد فكرة مع تسجيل اسم وهوية المؤيِّد
app.post('/api/youth/ideas/:id/endorse', async (req, res) => {
  try {
    const ideaId = Number(req.params.id);
    const supporterName = String(req.body?.supporterName || '').trim();
    const supporterIdentity = String(req.body?.supporterIdentity || '').trim();

    if (!ideaId) {
      return res.status(400).json({ error: 'معرّف المبادرة غير صالح.' });
    }
    if (!isValidFullName(supporterName)) {
      return res.status(400).json({ error: 'يرجى إدخال الاسم الثلاثي أو الرباعي للمؤيِّد.' });
    }
    if (!supporterIdentity) {
      return res.status(400).json({ error: 'يرجى تحديد هوية المؤيِّد.' });
    }

    await pool.query(
      `INSERT INTO youth_idea_endorsements (idea_id, supporter_name, supporter_identity)
       VALUES ($1, $2, $3)`,
      [ideaId, supporterName, supporterIdentity]
    );

    const listRes = await pool.query(
      `SELECT id, supporter_name, supporter_identity, created_at
       FROM youth_idea_endorsements
       WHERE idea_id = $1
       ORDER BY created_at ASC`,
      [ideaId]
    );

    return res.status(201).json({ ok: true, endorsements: listRes.rows });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'تم تسجيل تأييد هذا الاسم مسبقاً لهذه المبادرة.' });
    }
    console.error('Endorse Error:', err);
    return res.status(500).json({ error: 'تعذّر تسجيل التأييد.' });
  }
});

// تحديث عداد المبادرات يدوياً من قبل الأدمن
app.put('/api/admin/youth/initiatives-count', async (req, res) => {
  try {
    if (!isAdmin(req)) {
      return res.status(401).json({ error: 'غير مصرح لك بتعديل العداد.' });
    }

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

    return res.json({ ok: true, manualInitiativesCount: count });
  } catch (err) {
    console.error('Manual Count Error:', err);
    return res.status(500).json({ error: 'تعذّر تحديث عدّاد المبادرات.' });
  }
});

// الإشعارات مع بيانات التوجيه المباشر لمكان الإشعار
app.get('/api/notifications', async (req, res) => {
  try {
    const items = [];

    const bookingsRes = await pool.query(
      `SELECT id, full_name, status, created_at
       FROM bookings
       ORDER BY created_at DESC
       LIMIT 10`
    );
    for (const b of bookingsRes.rows) {
      items.push({
        id: `booking-${b.id}`,
        title: `حجز جهاز طبي — ${b.full_name}`,
        subtitle: `الحالة: ${b.status || 'pending'}`,
        createdAt: b.created_at,
        targetTab: 'devices',
        targetDomId: `booking-row-${b.id}`,
      });
    }

    const ideasRes = await pool.query(
      `SELECT id, title, proposer_name, proposer_identity, created_at
       FROM youth_ideas
       ORDER BY created_at DESC
       LIMIT 10`
    );
    for (const idea of ideasRes.rows) {
      items.push({
        id: `idea-${idea.id}`,
        title: `مبادرة جديدة: ${idea.title}`,
        subtitle: `المقترِح: ${idea.proposer_name} (${idea.proposer_identity})`,
        createdAt: idea.created_at,
        targetTab: 'youth',
        targetDomId: `youth-idea-${idea.id}`,
      });
    }

    items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return res.json({ ok: true, notifications: items.slice(0, 15) });
  } catch (err) {
    console.error('Notifications Error:', err);
    return res.status(500).json({ error: 'تعذّر تحميل الإشعارات.' });
  }
});

// حماية أي مسارات إدارية إضافية
app.use('/api/admin', (req, res, next) => {
  if (req.path === '/login') return next();
  if (!isAdmin(req)) {
    return res.status(401).json({ error: 'غير مصرح لك بالوصول.' });
  }
  return next();
});

// حذف مبادرة للأدمن
app.delete('/api/admin/youth/ideas/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: 'معرّف غير صالح.' });
    await pool.query('DELETE FROM youth_ideas WHERE id = $1', [id]);
    return res.json({ ok: true });
  } catch (err) {
    console.error('Delete Idea Error:', err);
    return res.status(500).json({ error: 'تعذّر حذف المبادرة.' });
  }
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'), (err) => {
    if (err && !res.headersSent) {
      res.status(500).send('تعذّر تحميل صفحة الديوان.');
    }
  });
});

app.use((err, req, res, next) => {
  console.error('Express Middleware Error:', err);
  if (!res.headersSent) {
    res.status(500).json({ error: 'حدث خطأ داخلي مؤقت، يرجى المحاولة مرة أخرى.' });
  }
});

app.listen(PORT, () => {
  console.log(`Diwan server running on port ${PORT}`);
});
