(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const YT_ID = /^[A-Za-z0-9_-]{11}$/;
  const MAX_IMG_MB = 10;

  const state = {
    tab: 'home',
    diwanTab: 'events',
    archiveKind: '',
    page: 1,
    limit: 12,
    cfg: null,
    items: [],
    data: null,
    token: sessionStorage.getItem('diwan_admin') || '',
    images: [],
    uploading: 0,
    endorsements: loadJson('diwan_endorse_v1', {}),
    localIdeas: loadJson('diwan_ideas_v1', [])
  };

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* تجاهل */ }
  }

  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'dataset') Object.assign(n.dataset, v);
      else n.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of kids.flat()) {
      if (c === null || c === undefined || c === false) continue;
      n.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return n;
  }

  async function api(path, { method = 'GET', body, auth = false } = {}) {
    const headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    if (auth && state.token) headers.Authorization = 'Bearer ' + state.token;
    const res = await fetch(path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || 'حدث خطأ غير متوقع.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); } catch { /* تجاهل */ }
    toast('تم نسخ المرجع: ' + text);
  }

  function cld(url, w) {
    if (!/^https:\/\/res\.cloudinary\.com\//.test(url) || !url.includes('/image/upload/')) return url;
    return url.replace('/image/upload/', '/image/upload/f_auto,q_auto,w_' + w + '/');
  }

  const fmtDate = (iso) => {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('ar-JO', { year: 'numeric', month: 'long', day: 'numeric' });
  };

  /* ---------- الإحصاءات ---------- */
  async function loadStats() {
    try {
      const s = await api('/api/stats');
      const devCount = Number(s.availableDevices ?? 0);
      const proCount = Number(s.professionals ?? 0);
      const archCount = Number(s.archive ?? 0);
      const youthCount = Number(s.youthInitiatives ?? 0) + state.localIdeas.length;

      $('#stArchive').textContent = archCount;
      $('#stDevices').textContent = devCount;
      $('#homeDevCount').textContent = devCount;
      $('#stPros').textContent = proCount;
      $('#stYouth').textContent = youthCount;
      $('#stPolls').textContent = state.localIdeas.length;
    } catch { /* تجاهل */ }
  }

  /* ---------- التنقل بين الأقسام ---------- */
  const PANES = ['home', 'diwan', 'devices', 'professionals', 'youth', 'archive'];

  function switchTab(tab) {
    state.tab = PANES.includes(tab) ? tab : 'home';
    for (const p of PANES) {
      $('#pane-' + p).hidden = p !== state.tab;
    }
    document.querySelectorAll('.nav-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === state.tab);
    });

    const canAddHere = ['archive', 'devices', 'professionals'].includes(state.tab);
    $('#addBtn').hidden = !(state.token && canAddHere);
    if (state.tab === 'archive') {
      $('#addBtn').textContent = '+ إضافة سجل';
      loadArchive();
    } else if (state.tab === 'devices') {
      $('#addBtn').textContent = '+ إضافة جهاز طبي';
      loadDevices();
    } else if (state.tab === 'professionals') {
      $('#addBtn').textContent = '+ إضافة مهني/مشروع';
      loadProfessionals();
    } else if (state.tab === 'youth') {
      loadYouth();
    } else if (state.tab === 'diwan') {
      renderDiwan();
    } else if (state.tab === 'home') {
      loadStats();
    }
  }

  document.querySelector('.nav-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) switchTab(b.dataset.tab);
  });

  /* ---------- البحث الموحّد ---------- */
  let searchTimer;
  $('#globalSearch').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const q = $('#globalSearch').value.trim();
      if (!q) return;
      if (/^SR-/i.test(q) || state.tab === 'archive') {
        $('#q').value = q;
        state.page = 1;
        switchTab('archive');
      } else if (state.tab === 'devices') {
        $('#devQ').value = q;
        loadDevices();
      } else if (state.tab === 'professionals') {
        $('#proQ').value = q;
        loadProfessionals();
      } else {
        $('#q').value = q;
        state.page = 1;
        switchTab('archive');
      }
    }, 350);
  });

  /* ---------- الديوان والمضافات ---------- */
  const DIWAN_CONTENT = {
    events: {
      title: 'المناسبات والإعلانات',
      body: 'لا توجد مناسبات أو إعلانات منشورة حاليًا. يمكن للأدمن توثيق البيانات الرسمية في الأرشيف المرجعي.'
    }
  };

  function renderDiwan() {
    state.diwanTab = 'events';
    document.querySelectorAll('[data-diwan]').forEach((b) => {
      b.classList.toggle('active', b.dataset.diwan === 'events');
    });
    const item = DIWAN_CONTENT.events;
    $('#diwanBox').replaceChildren(
      el('h3', { text: item.title }),
      el('p', { class: 'muted', text: item.body })
    );
  }

  document.querySelector('[data-diwan]')?.parentElement.addEventListener('click', (e) => {
    const b = e.target.closest('[data-diwan]');
    if (!b) return;
    renderDiwan();
  });

  /* ---------- بنك الأجهزة الطبية ---------- */
  async function loadDevices() {
    const qs = new URLSearchParams();
    const q = $('#devQ').value.trim();
    const cat = $('#devCat').value;
    const av = $('#devAvail').value;
    if (q) qs.set('q', q);
    if (av) qs.set('availability', av);
    $('#devStatus').textContent = 'جارٍ التحميل…';
    try {
      const { items = [] } = await api('/api/devices?' + qs);
      const filtered = cat
        ? items.filter((it) => (it.category || '').includes(cat))
        : items;
      $('#devStatus').textContent = filtered.length
        ? filtered.length + ' جهاز'
        : 'لا توجد أجهزة طبية مسجلة أو مطابقة للفلتر الحالي.';
      $('#devGrid').replaceChildren(...filtered.map((it) => el('article', { class: 'card' },
        el('div', { class: 'row between' },
          el('span', { class: 'badge', text: it.availability || 'متاح' }),
          el('button', { class: 'ref', type: 'button', dataset: { act: 'copy', ref: it.ref_code }, text: it.ref_code })),
        el('h3', { text: it.device_name }),
        el('div', { class: 'muted', text: [it.category, it.location_note].filter(Boolean).join(' • ') }),
        it.notes ? el('p', { text: it.notes }) : null,
        it.contact_info ? el('div', { class: 'muted', text: 'التواصل: ' + it.contact_info }) : null,
        state.token ? el('button', {
          class: 'btn-outline', type: 'button',
          dataset: { act: 'del', type: 'devices', id: it.id, ref: it.ref_code },
          text: 'حذف'
        }) : null
      )));
    } catch (e) {
      $('#devStatus').textContent = e.message;
    }
  }

  for (const id of ['#devQ', '#devCat', '#devAvail']) {
    $(id).addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadDevices, 200); });
    $(id).addEventListener('change', loadDevices);
  }

  /* ---------- المهنيون والمشاريع البيتية ---------- */
  async function loadProfessionals() {
    const qs = new URLSearchParams();
    const q = $('#proQ').value.trim();
    const t = $('#proType').value;
    if (q) qs.set('q', q);
    if (t) qs.set('service_type', t);
    $('#proStatus').textContent = 'جارٍ التحميل…';
    try {
      const { items = [] } = await api('/api/professionals?' + qs);
      $('#proStatus').textContent = items.length
        ? items.length + ' سجل'
        : 'لا توجد نتائج مطابقة أو لم تُضف بيانات بعد.';
      $('#proGrid').replaceChildren(...items.map((it) => el('article', { class: 'card' },
        el('div', { class: 'row between' },
          el('span', { class: 'badge', text: it.service_type === 'home_business' ? 'مشروع بيتي' : 'مهني' }),
          el('button', { class: 'ref', type: 'button', dataset: { act: 'copy', ref: it.ref_code }, text: it.ref_code })),
        el('h3', { text: it.full_name }),
        el('div', { class: 'muted', text: [it.specialty, it.area_note].filter(Boolean).join(' • ') }),
        it.description ? el('p', { text: it.description }) : null,
        it.contact_info ? el('div', { class: 'muted', text: 'التواصل: ' + it.contact_info }) : null,
        state.token ? el('button', {
          class: 'btn-outline', type: 'button',
          dataset: { act: 'del', type: 'professionals', id: it.id, ref: it.ref_code },
          text: 'حذف'
        }) : null
      )));
    } catch (e) {
      $('#proStatus').textContent = e.message;
    }
  }

  for (const id of ['#proQ', '#proType']) {
    $(id).addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadProfessionals, 200); });
    $(id).addEventListener('change', loadProfessionals);
  }

  /* ---------- تجمع شباب سما الروسان ---------- */
  async function loadYouth() {
    let remote = [];
    try {
      const res = await api('/api/youth-initiatives');
      remote = Array.isArray(res.items) ? res.items : [];
    } catch { /* تجاهل */ }

    const combined = [
      ...state.localIdeas.map((x) => ({ ...x, _local: true })),
      ...remote
    ];

    $('#stYouth').textContent = combined.length;
    $('#stPolls').textContent = combined.length;

    $('#youthGrid').replaceChildren(...combined.map((it) => {
      const key = String(it.id || it.ref_code);
      const endorsed = Boolean(state.endorsements[key]);
      const baseVotes = Number(it.votes || 0) + (endorsed ? 1 : 0);

      return el('article', { class: 'card' },
        el('div', { class: 'row between' },
          el('span', { class: 'badge', text: it.pillar || 'مبادرة' }),
          el('span', { class: 'badge', text: 'تأييد: ' + baseVotes })),
        el('h3', { text: it.title }),
        it.summary ? el('p', { text: it.summary }) : null,
        el('div', { class: 'row' },
          el('button', {
            class: endorsed ? 'btn-bronze' : 'btn-outline',
            type: 'button',
            dataset: { act: 'endorse', key },
            text: endorsed ? '✓ مؤيّد (إلغاء التأييد)' : '👍 تأييد الفكرة'
          }),
          (!it._local && state.token) ? el('button', {
            class: 'btn-outline', type: 'button',
            dataset: { act: 'del', type: 'youth-initiatives', id: it.id, ref: it.ref_code },
            text: 'حذف'
          }) : null
        )
      );
    }));
  }

  $('#ideaForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('#yTitle').value.trim();
    const pillar = $('#yPillar').value;
    const summary = $('#ySummary').value.trim();
    if (!title) return;

    if (state.token) {
      try {
        const rec = await api('/api/youth-initiatives', {
          method: 'POST', auth: true,
          body: { title, pillar, status: 'active', summary }
        });
        toast('تم حفظ المبادرة: ' + rec.ref_code);
        $('#ideaForm').reset();
        loadStats();
        loadYouth();
        return;
      } catch { /* fallback محلي */ }
    }

    state.localIdeas.unshift({
      id: 'local-' + Date.now(),
      ref_code: 'LOCAL',
      title,
      pillar,
      summary,
      votes: 0
    });
    saveJson('diwan_ideas_v1', state.localIdeas);
    $('#ideaForm').reset();
    toast('تمت إضافة الفكرة محليًا.');
    loadStats();
    loadYouth();
  });

  $('#volForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#volName').value.trim();
    if (!name) { toast('اكتب الاسم الكامل أولًا.'); return; }
    $('#volForm').reset();
    toast('تم تسجيل اهتمامك بالتطوع، شكرًا لك.');
  });

  /* ---------- الأرشيف والمكتبة ---------- */
  $('#kindPills').addEventListener('click', (e) => {
    const b = e.target.closest('[data-kind]');
    if (!b) return;
    state.archiveKind = b.dataset.kind;
    state.page = 1;
    document.querySelectorAll('#kindPills .pill-btn').forEach((x) => {
      x.classList.toggle('active', x.dataset.kind === state.archiveKind);
    });
    loadArchive();
  });

  let reqId = 0;
  async function loadArchive() {
    const id = ++reqId;
    const qs = new URLSearchParams({ page: state.page, limit: state.limit });
    const q = $('#q').value.trim();
    const topic = $('#topic').value;
    const era = $('#era').value;
    if (q) qs.set('q', q);
    if (state.archiveKind) qs.set('kind', state.archiveKind);
    if (topic) qs.set('topic', topic);
    if (era) qs.set('era', era);

    $('#status').textContent = 'جارٍ التحميل…';
    try {
      const data = await api('/api/archive?' + qs);
      if (id !== reqId) return;
      state.data = data;
      state.items = data.items || [];
      renderArchive();
    } catch (e) {
      if (id === reqId) $('#status').textContent = e.message;
    }
  }

  function renderArchive() {
    const d = state.data;
    if (!d) return;
    $('#status').textContent = d.total
      ? d.total + ' سجل — صفحة ' + d.page + ' من ' + d.totalPages
      : 'لا توجد نتائج مطابقة.';

    $('#grid').replaceChildren(...d.items.map((it) => {
      const isImg = it.kind === 'IMG';
      const urls = Array.isArray(it.image_urls) ? it.image_urls : [];
      const media = isImg && urls.length
        ? el('img', {
            loading: 'lazy', decoding: 'async', alt: it.title,
            src: cld(urls[0], 600),
            dataset: { act: 'zoom', id: it.id },
            style: 'cursor:pointer'
          })
        : (!isImg && YT_ID.test(it.youtube_id || '')
          ? el('a', {
              href: 'https://www.youtube.com/watch?v=' + it.youtube_id,
              target: '_blank', rel: 'noopener noreferrer',
              text: '▶ مشاهدة الفيديو على يوتيوب'
            })
          : null);

      return el('article', { class: 'card' },
        media,
        el('div', { class: 'row between' },
          el('span', { class: 'badge', text: it.kind || 'أرشيف' }),
          el('button', { class: 'ref', type: 'button', dataset: { act: 'copy', ref: it.ref_code }, text: it.ref_code })),
        el('h3', { text: it.title }),
        el('div', { class: 'muted', text: [it.topic, it.era, it.item_date].filter(Boolean).join(' • ') }),
        it.description ? el('p', { text: it.description }) : null,
        el('div', { class: 'muted', text: 'النشر: ' + fmtDate(it.published_at) }),
        state.token ? el('button', {
          class: 'btn-outline', type: 'button',
          dataset: { act: 'del', type: 'archive', id: it.id, ref: it.ref_code },
          text: 'حذف'
        }) : null
      );
    }));

    const nav = $('#pager');
    if (d.totalPages <= 1) { nav.replaceChildren(); return; }
    const btns = [];
    for (let p = 1; p <= d.totalPages; p++) {
      btns.push(el('button', {
        class: p === d.page ? 'btn-bronze' : 'btn-outline',
        type: 'button', dataset: { page: p }, text: String(p)
      }));
    }
    nav.replaceChildren(...btns);
  }

  $('#pager').addEventListener('click', (e) => {
    const b = e.target.closest('[data-page]');
    if (!b) return;
    state.page = Number(b.dataset.page);
    loadArchive();
  });

  for (const id of ['#q', '#topic', '#era']) {
    $(id).addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { state.page = 1; loadArchive(); }, 300); });
    $(id).addEventListener('change', () => { state.page = 1; loadArchive(); });
  }

  /* ---------- أحداث عامة ---------- */
  for (const sel of ['#grid', '#devGrid', '#proGrid', '#youthGrid']) {
    $(sel).addEventListener('click', async (e) => {
      const t = e.target.closest('[data-act]');
      if (!t) return;
      const { act } = t.dataset;
      if (act === 'copy') copyText(t.dataset.ref);
      else if (act === 'zoom') {
        const it = state.items.find((x) => String(x.id) === t.dataset.id);
        if (it && it.image_urls?.[0]) {
          $('#lbImg').src = cld(it.image_urls[0], 1400);
          $('#lbDlg').showModal();
        }
      } else if (act === 'endorse') {
        const k = t.dataset.key;
        state.endorsements[k] = !state.endorsements[k];
        saveJson('diwan_endorse_v1', state.endorsements);
        loadYouth();
      } else if (act === 'del') {
        if (!confirm('حذف السجل ' + t.dataset.ref + ' نهائيًا؟')) return;
        const map = {
          archive: '/api/archive/',
          devices: '/api/devices/',
          professionals: '/api/professionals/',
          'youth-initiatives': '/api/youth-initiatives/'
        };
        try {
          await api((map[t.dataset.type] || '/api/archive/') + encodeURIComponent(t.dataset.id), {
            method: 'DELETE', auth: true
          });
          toast('تم حذف ' + t.dataset.ref);
          loadStats();
          switchTab(state.tab);
        } catch (ex) {
          toast(ex.message);
        }
      }
    });
  }

  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-close]');
    if (c) c.closest('dialog')?.close();
  });

  /* ---------- الأدمن ---------- */
  function syncAdminUI() {
    const logged = Boolean(state.token);
    $('#memberMode').textContent = logged ? 'وضع الأدمن' : 'وضع العضو';
    $('#logoutBtn').hidden = !logged;
    $('#openDevBtn').hidden = !logged;
    $('#openProBtn').hidden = !logged;
    switchTab(state.tab);
  }

  $('#adminBtn').addEventListener('click', () => {
    $('#loginErr').textContent = '';
    $('#tokenInput').value = '';
    $('#loginDlg').showModal();
  });

  $('#logoutBtn').addEventListener('click', () => {
    state.token = '';
    sessionStorage.removeItem('diwan_admin');
    toast('تم تسجيل الخروج.');
    syncAdminUI();
  });

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const candidate = $('#tokenInput').value;
    $('#loginErr').textContent = 'جارٍ التحقق…';
    try {
      const res = await fetch('/api/admin/check', { headers: { Authorization: 'Bearer ' + candidate } });
      if (!res.ok) throw new Error('رمز الأدمن غير صحيح.');
      state.token = candidate;
      sessionStorage.setItem('diwan_admin', candidate);
      $('#loginDlg').close();
      toast('تم الدخول كأدمن.');
      syncAdminUI();
    } catch (ex) {
      $('#loginErr').textContent = ex.message;
    }
  });

  /* ---------- النوافذ والإضافة ---------- */
  $('#addBtn').addEventListener('click', () => {
    if (state.tab === 'devices') { $('#devForm').reset(); $('#devErr').textContent = ''; $('#devDlg').showModal(); return; }
    if (state.tab === 'professionals') { $('#proForm').reset(); $('#proErr').textContent = ''; $('#proDlg').showModal(); return; }
    state.images = [];
    $('#addForm').reset();
    $('#upList').replaceChildren();
    $('#addErr').textContent = '';
    $('#grpImg').hidden = $('#fKind').value === 'VID';
    $('#grpVid').hidden = $('#fKind').value !== 'VID';
    $('#addDlg').showModal();
  });

  $('#openDevBtn').addEventListener('click', () => { $('#devForm').reset(); $('#devErr').textContent = ''; $('#devDlg').showModal(); });
  $('#openProBtn').addEventListener('click', () => { $('#proForm').reset(); $('#proErr').textContent = ''; $('#proDlg').showModal(); });
  $('#fKind').addEventListener('change', () => {
    const vid = $('#fKind').value === 'VID';
    $('#grpImg').hidden = vid;
    $('#grpVid').hidden = !vid;
  });

  async function shrink(file, maxDim = 2400, quality = 0.85) {
    if (!file.type.startsWith('image/') || /gif|svg/.test(file.type)) return file;
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * k));
      c.height = Math.max(1, Math.round(bmp.height * k));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      if (bmp.close) bmp.close();
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', quality));
      return blob && blob.size < file.size
        ? new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
        : file;
    } catch {
      return file;
    }
  }

  function uploadCloudinary(file) {
    return new Promise((resolve, reject) => {
      const { cloudName, uploadPreset } = state.cfg || {};
      if (!cloudName || !uploadPreset) { reject(new Error('إعدادات Cloudinary غير متوفرة.')); return; }
      const fd = new FormData();
      fd.append('file', file);
      fd.append('upload_preset', uploadPreset);
      fetch('https://api.cloudinary.com/v1_1/' + encodeURIComponent(cloudName) + '/image/upload', {
        method: 'POST', body: fd
      })
        .then((r) => r.json())
        .then((d) => d.secure_url ? resolve(d.secure_url) : reject(new Error(d.error?.message || 'فشل الرفع.')))
        .catch(() => reject(new Error('تعذّر الاتصال بـ Cloudinary.')));
    });
  }

  $('#fFiles').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    for (const file of files) {
      state.uploading++;
      $('#saveBtn').disabled = true;
      const row = el('div', { class: 'muted', text: 'جارٍ رفع: ' + file.name });
      $('#upList').append(row);
      try {
        const out = await shrink(file);
        if (out.size > MAX_IMG_MB * 1048576) throw new Error('تجاوز الحد المسموح.');
        const url = await uploadCloudinary(out);
        state.images.push(url);
        row.textContent = '✓ تم رفع: ' + file.name;
      } catch (ex) {
        row.textContent = '✗ ' + ex.message;
      } finally {
        state.uploading--;
        $('#saveBtn').disabled = state.uploading > 0;
      }
    }
  });

  $('#addForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#addErr').textContent = '';
    const kind = $('#fKind').value;
    const body = {
      kind,
      topic: $('#fTopic').value,
      era: $('#fEra').value,
      title: $('#fTitle').value.trim(),
      item_date: $('#fDate').value.trim(),
      description: $('#fDesc').value.trim()
    };
    if (kind === 'IMG') {
      if (!state.images.length) { $('#addErr').textContent = 'ارفع صورة واحدة على الأقل.'; return; }
      body.image_urls = state.images;
    } else {
      body.youtube_url = $('#fYt').value.trim();
      if (!body.youtube_url) { $('#addErr').textContent = 'أدخل رابط يوتيوب.'; return; }
    }
    try {
      const rec = await api('/api/archive', { method: 'POST', body, auth: true });
      $('#addDlg').close();
      toast('تمت الإضافة: ' + rec.ref_code);
      loadStats();
      loadArchive();
    } catch (ex) {
      $('#addErr').textContent = ex.message;
    }
  });

  $('#devForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#devErr').textContent = '';
    try {
      const rec = await api('/api/devices', {
        method: 'POST', auth: true,
        body: {
          device_name: $('#dName').value.trim(),
          category: $('#dCat').value.trim(),
          availability: $('#dAvail').value,
          contact_info: $('#dContact').value.trim(),
          location_note: $('#dLoc').value.trim(),
          notes: $('#dNotes').value.trim()
        }
      });
      $('#devDlg').close();
      toast('تمت إضافة الجهاز: ' + rec.ref_code);
      loadStats();
      loadDevices();
    } catch (ex) {
      $('#devErr').textContent = ex.message;
    }
  });

  $('#proForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#proErr').textContent = '';
    try {
      const rec = await api('/api/professionals', {
        method: 'POST', auth: true,
        body: {
          full_name: $('#pName').value.trim(),
          specialty: $('#pSpec').value.trim(),
          service_type: $('#pType').value,
          area_note: $('#pArea').value.trim(),
          contact_info: $('#pContact').value.trim(),
          description: $('#pDesc').value.trim()
        }
      });
      $('#proDlg').close();
      toast('تمت الإضافة: ' + rec.ref_code);
      loadStats();
      loadProfessionals();
    } catch (ex) {
      $('#proErr').textContent = ex.message;
    }
  });

  /* ---------- بدء التشغيل ---------- */
  (async function init() {
    try {
      state.cfg = await api('/api/config');
      const fill = (sel, first, list) => {
        $(sel).replaceChildren(
          ...(first ? [el('option', { value: '', text: first })] : []),
          ...(list || []).map((v) => el('option', { value: v, text: v }))
        );
      };
      fill('#topic', 'جميع الموضوعات', state.cfg.topics);
      fill('#era', 'جميع الفترات', state.cfg.eras);
      fill('#fTopic', null, state.cfg.topics);
      fill('#fEra', null, state.cfg.eras);
    } catch { /* تجاهل */ }
    renderDiwan();
    syncAdminUI();
    loadStats();
  })();
})();
