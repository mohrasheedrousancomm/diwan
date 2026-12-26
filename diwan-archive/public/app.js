(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const state = {
    tab: 'archive',
    page: 1, limit: 12, cfg: null, items: [], data: null,
    token: sessionStorage.getItem('diwan_admin') || '',
    images: [], uploading: 0
  };
  const MAX_IMG_MB = 10;
  const YT_ID = /^[A-Za-z0-9_-]{11}$/;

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
    const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(data.error || 'حدث خطأ غير متوقع.');
      e.status = res.status;
      throw e;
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

  /* ---------- الإحصاءات والتبويبات ---------- */
  async function loadStats() {
    try {
      const s = await api('/api/stats');
      $('#stArchive').textContent = s.archive ?? 0;
      $('#stDevices').textContent = s.availableDevices ?? 0;
      $('#stPros').textContent = s.professionals ?? 0;
      $('#stYouth').textContent = s.youthInitiatives ?? 0;
    } catch { /* تجاهل */ }
  }

  const TAB_META = {
    archive: { pane: '#tabArchive', title: 'المكتبة والأرشيف', add: '+ إضافة سجل' },
    devices: { pane: '#tabDevices', title: 'بنك الأجهزة الطبية', add: '+ إضافة جهاز' },
    professionals: { pane: '#tabProfessionals', title: 'المهنيون والمشاريع البيتية', add: '+ إضافة مهني/مشروع' },
    youth: { pane: '#tabYouth', title: 'تجمع شباب سما الروسان', add: '+ إضافة مبادرة' }
  };

  function switchTab(tab) {
    state.tab = TAB_META[tab] ? tab : 'archive';
    for (const [k, m] of Object.entries(TAB_META)) {
      $(m.pane).hidden = k !== state.tab;
    }
    document.querySelectorAll('[data-tab]').forEach((b) => {
      const active = b.dataset.tab === state.tab;
      b.setAttribute('aria-pressed', String(active));
      b.classList.toggle('gold', active);
      b.classList.toggle('ghost', !active);
    });
    $('#subTitle').textContent = TAB_META[state.tab].title;
    $('#addBtn').textContent = TAB_META[state.tab].add;
    if (state.tab === 'archive') load();
    else if (state.tab === 'devices') loadDevices();
    else if (state.tab === 'professionals') loadProfessionals();
    else if (state.tab === 'youth') loadYouth();
  }

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) switchTab(t.dataset.tab);
  });

  /* ---------- الأرشيف ---------- */
  function filters() {
    return { q: $('#q').value.trim(), kind: $('#kind').value, topic: $('#topic').value, era: $('#era').value };
  }

  let reqId = 0;
  async function load() {
    const id = ++reqId;
    const f = filters();
    const qs = new URLSearchParams({ page: state.page, limit: state.limit });
    for (const [k, v] of Object.entries(f)) if (v) qs.set(k, v);
    $('#status').textContent = 'جارٍ التحميل…';
    try {
      const data = await api('/api/archive?' + qs);
      if (id !== reqId) return;
      state.data = data;
      render();
    } catch (e) {
      if (id === reqId) $('#status').textContent = e.message;
    }
  }

  function card(it) {
    const isImg = it.kind === 'IMG';
    const urls = Array.isArray(it.image_urls) ? it.image_urls : [];
    const media = el('div', { class: 'media' });
    if (isImg && urls.length) {
      media.append(el('button', { class: 'zoom', type: 'button', dataset: { act: 'zoom', id: it.id, i: 0 }, 'aria-label': 'تكبير الصورة' },
        el('img', { loading: 'lazy', decoding: 'async', width: 800, height: 600, alt: it.title, src: cld(urls[0], 800) })));
    } else if (!isImg && YT_ID.test(it.youtube_id || '')) {
      media.append(el('button', { class: 'yt', type: 'button', dataset: { act: 'yt', yt: it.youtube_id, title: it.title } },
        el('img', { loading: 'lazy', decoding: 'async', width: 480, height: 360, alt: '', src: 'https://i.ytimg.com/vi/' + it.youtube_id + '/hqdefault.jpg' }),
        el('span', { class: 'play', 'aria-hidden': 'true', text: '▶' })));
    }
    const meta = [it.topic, it.era, it.item_date].filter(Boolean).join(' • ');
    return el('article', { class: 'card' },
      media,
      el('div', { class: 'body' },
        el('div', { class: 'row between' },
          el('span', { class: 'badge', text: isImg ? '📷 صور' : '🎥 فيديو' }),
          el('button', { class: 'ref', type: 'button', dataset: { act: 'copy', ref: it.ref_code }, text: it.ref_code })),
        el('h3', { text: it.title }),
        el('div', { class: 'meta', text: meta }),
        it.description ? el('p', { class: 'desc', text: it.description }) : null,
        el('div', { class: 'pub', text: 'تاريخ النشر: ' + fmtDate(it.published_at) }),
        state.token ? el('div', { class: 'row' },
          el('button', { class: 'btn sm danger', type: 'button', dataset: { act: 'del', type: 'archive', id: it.id, ref: it.ref_code }, text: 'حذف' })) : null));
  }

  function render() {
    const d = state.data;
    if (!d) return;
    state.items = d.items;
    $('#status').textContent = d.total ? d.total + ' سجل — صفحة ' + d.page + ' من ' + d.totalPages : 'لا توجد نتائج مطابقة.';
    $('#grid').replaceChildren(...d.items.map(card));
    renderPager(d);
  }

  function renderPager(d) {
    const nav = $('#pager');
    if (d.totalPages <= 1) { nav.replaceChildren(); return; }
    const btn = (label, page, cls = '', disabled = false) =>
      el('button', { class: 'btn sm ' + cls, type: 'button', dataset: { page }, disabled, text: label });
    const nums = [];
    for (let p = Math.max(1, d.page - 2); p <= Math.min(d.totalPages, d.page + 2); p++) {
      nums.push(btn(String(p), p, p === d.page ? 'cur' : ''));
    }
    nav.replaceChildren(btn('السابق', d.page - 1, '', d.page <= 1), ...nums, btn('التالي', d.page + 1, '', d.page >= d.totalPages));
  }

  /* ---------- بنك الأجهزة الطبية ---------- */
  async function loadDevices() {
    const qs = new URLSearchParams();
    const q = $('#devQ').value.trim();
    const av = $('#devAvail').value;
    if (q) qs.set('q', q);
    if (av) qs.set('availability', av);
    $('#devStatus').textContent = 'جارٍ التحميل…';
    try {
      const { items } = await api('/api/devices?' + qs);
      $('#devStatus').textContent = items.length ? items.length + ' جهاز' : 'لا توجد أجهزة مسجلة بعد.';
      $('#devGrid').replaceChildren(...items.map((it) => el('article', { class: 'card' },
        el('div', { class: 'body' },
          el('div', { class: 'row between' },
            el('span', { class: 'badge', text: it.availability }),
            el('button', { class: 'ref', type: 'button', dataset: { act: 'copy', ref: it.ref_code }, text: it.ref_code })),
          el('h3', { text: it.device_name }),
          el('div', { class: 'meta', text: [it.category, it.condition_status, it.location_note].filter(Boolean).join(' • ') }),
          it.notes ? el('p', { class: 'desc', text: it.notes }) : null,
          it.contact_info ? el('div', { class: 'pub', text: 'التواصل: ' + it.contact_info }) : null,
          state.token ? el('button', { class: 'btn sm danger', type: 'button', dataset: { act: 'del', type: 'devices', id: it.id, ref: it.ref_code }, text: 'حذف' }) : null))));
    } catch (e) { $('#devStatus').textContent = e.message; }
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
      const { items } = await api('/api/professionals?' + qs);
      $('#proStatus').textContent = items.length ? items.length + ' سجل' : 'لا توجد سجلات بعد.';
      $('#proGrid').replaceChildren(...items.map((it) => el('article', { class: 'card' },
        el('div', { class: 'body' },
          el('div', { class: 'row between' },
            el('span', { class: 'badge', text: it.service_type === 'home_business' ? 'مشروع بيتي' : 'مهني' }),
            el('button', { class: 'ref', type: 'button', dataset: { act: 'copy', ref: it.ref_code }, text: it.ref_code })),
          el('h3', { text: it.full_name }),
          el('div', { class: 'meta', text: [it.specialty, it.area_note].filter(Boolean).join(' • ') }),
          it.description ? el('p', { class: 'desc', text: it.description }) : null,
          it.contact_info ? el('div', { class: 'pub', text: 'التواصل: ' + it.contact_info }) : null,
          state.token ? el('button', { class: 'btn sm danger', type: 'button', dataset: { act: 'del', type: 'professionals', id: it.id, ref: it.ref_code }, text: 'حذف' }) : null))));
    } catch (e) { $('#proStatus').textContent = e.message; }
  }

  /* ---------- تجمع شباب سما الروسان ---------- */
  async function loadYouth() {
    const qs = new URLSearchParams();
    const p = $('#youthPillar').value;
    const s = $('#youthStatusFilter').value;
    if (p) qs.set('pillar', p);
    if (s) qs.set('status', s);
    $('#youthStatus').textContent = 'جارٍ التحميل…';
    try {
      const { items } = await api('/api/youth-initiatives?' + qs);
      $('#youthStatus').textContent = items.length ? items.length + ' مبادرة' : 'لا توجد مبادرات مسجلة بعد.';
      $('#youthGrid').replaceChildren(...items.map((it) => el('article', { class: 'card' },
        el('div', { class: 'body' },
          el('div', { class: 'row between' },
            el('span', { class: 'badge', text: it.status }),
            el('button', { class: 'ref', type: 'button', dataset: { act: 'copy', ref: it.ref_code }, text: it.ref_code })),
          el('h3', { text: it.title }),
          el('div', { class: 'meta', text: it.pillar }),
          it.summary ? el('p', { class: 'desc', text: it.summary }) : null,
          it.external_link ? el('a', { href: it.external_link, target: '_blank', rel: 'noopener noreferrer', text: 'فتح الرابط' }) : null,
          state.token ? el('button', { class: 'btn sm danger', type: 'button', dataset: { act: 'del', type: 'youth-initiatives', id: it.id, ref: it.ref_code }, text: 'حذف' }) : null))));
    } catch (e) { $('#youthStatus').textContent = e.message; }
  }

  /* ---------- أحداث القوائم ---------- */
  for (const sel of ['#grid', '#devGrid', '#proGrid', '#youthGrid']) {
    $(sel).addEventListener('click', (e) => {
      const t = e.target.closest('[data-act]');
      if (!t) return;
      const { act } = t.dataset;
      if (act === 'copy') copyText(t.dataset.ref);
      else if (act === 'yt') playYouTube(t);
      else if (act === 'zoom') {
        const it = state.items.find((x) => String(x.id) === t.dataset.id);
        if (it) openLightbox(it.image_urls, Number(t.dataset.i) || 0, it.title);
      } else if (act === 'del') deleteAny(t.dataset.type, t.dataset.id, t.dataset.ref);
    });
  }

  function playYouTube(btn) {
    const id = btn.dataset.yt;
    if (!YT_ID.test(id || '')) return;
    btn.replaceWith(el('iframe', {
      src: 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0',
      title: btn.dataset.title || 'فيديو',
      allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
      allowfullscreen: true,
      referrerpolicy: 'strict-origin-when-cross-origin'
    }));
  }

  $('#pager').addEventListener('click', (e) => {
    const b = e.target.closest('[data-page]');
    if (!b || b.disabled) return;
    state.page = Number(b.dataset.page);
    load();
  });

  let debounce;
  $('#filters').addEventListener('input', (e) => {
    clearTimeout(debounce);
    debounce = setTimeout(() => { state.page = 1; load(); }, e.target.id === 'q' ? 350 : 0);
  });
  $('#devFilters').addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(loadDevices, 250); });
  $('#proFilters').addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(loadProfessionals, 250); });
  $('#youthFilters').addEventListener('change', loadYouth);

  /* ---------- Lightbox ---------- */
  const lb = { urls: [], i: 0, title: '' };
  function showLb() {
    $('#lbImg').src = cld(lb.urls[lb.i], 1600);
    $('#lbImg').alt = lb.title;
    $('#lbCount').textContent = (lb.i + 1) + ' / ' + lb.urls.length;
    $('#lbPrev').hidden = $('#lbNext').hidden = lb.urls.length < 2;
  }
  function openLightbox(urls, i, title) {
    if (!urls || !urls.length) return;
    Object.assign(lb, { urls, i, title });
    showLb();
    $('#lbDlg').showModal();
  }
  const step = (d) => { lb.i = (lb.i + d + lb.urls.length) % lb.urls.length; showLb(); };
  $('#lbPrev').addEventListener('click', () => step(1));
  $('#lbNext').addEventListener('click', () => step(-1));
  $('#lbDlg').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  $('#lbDlg').addEventListener('close', () => { $('#lbImg').removeAttribute('src'); });
  document.addEventListener('click', (e) => { const c = e.target.closest('[data-close]'); if (c) c.closest('dialog').close(); });

  /* ---------- الأدمن ---------- */
  function adminUI() {
    $('#addBtn').hidden = !state.token;
    $('#adminBtn').textContent = state.token ? '🚪 خروج الأدمن' : '🔐 دخول الأدمن';
    switchTab(state.tab);
  }

  $('#adminBtn').addEventListener('click', () => {
    if (state.token) {
      state.token = '';
      sessionStorage.removeItem('diwan_admin');
      adminUI();
      toast('تم تسجيل الخروج.');
    } else {
      $('#loginErr').textContent = '';
      $('#tokenInput').value = '';
      $('#loginDlg').showModal();
      $('#tokenInput').focus();
    }
  });

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#loginErr');
    const candidate = $('#tokenInput').value;
    err.textContent = 'جارٍ التحقق…';
    try {
      const res = await fetch('/api/admin/check', { headers: { Authorization: 'Bearer ' + candidate } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذّر التحقق.');
      state.token = candidate;
      sessionStorage.setItem('diwan_admin', candidate);
      $('#tokenInput').value = '';
      $('#loginDlg').close();
      adminUI();
      toast('تم الدخول كأدمن.');
    } catch (ex) { err.textContent = ex.message; }
  });

  async function deleteAny(type, id, ref) {
    if (!confirm('حذف السجل ' + ref + ' نهائيًا؟')) return;
    const map = {
      archive: '/api/archive/',
      devices: '/api/devices/',
      professionals: '/api/professionals/',
      'youth-initiatives': '/api/youth-initiatives/'
    };
    try {
      await api((map[type] || '/api/archive/') + encodeURIComponent(id), { method: 'DELETE', auth: true });
      toast('تم حذف ' + ref);
      loadStats();
      switchTab(state.tab);
    } catch (e) { toast(e.message); }
  }

  /* ---------- فتح نافذة الإضافة حسب التبويب ---------- */
  $('#addBtn').addEventListener('click', () => {
    if (state.tab === 'devices') { $('#devForm').reset(); $('#devErr').textContent = ''; $('#devDlg').showModal(); return; }
    if (state.tab === 'professionals') { $('#proForm').reset(); $('#proErr').textContent = ''; $('#proDlg').showModal(); return; }
    if (state.tab === 'youth') { $('#youthForm').reset(); $('#youthErr').textContent = ''; $('#youthDlg').showModal(); return; }
    state.images = [];
    $('#addForm').reset();
    $('#upList').replaceChildren();
    $('#addErr').textContent = '';
    syncKind();
    $('#addDlg').showModal();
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
          condition_status: $('#dCond').value,
          availability: $('#dAvail').value,
          owner_name: $('#dOwner').value.trim(),
          contact_info: $('#dContact').value.trim(),
          location_note: $('#dLoc').value.trim(),
          notes: $('#dNotes').value.trim()
        }
      });
      $('#devDlg').close();
      toast('تمت إضافة الجهاز: ' + rec.ref_code);
      loadStats(); loadDevices();
    } catch (ex) { $('#devErr').textContent = ex.message; }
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
      loadStats(); loadProfessionals();
    } catch (ex) { $('#proErr').textContent = ex.message; }
  });

  $('#youthForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#youthErr').textContent = '';
    try {
      const rec = await api('/api/youth-initiatives', {
        method: 'POST', auth: true,
        body: {
          title: $('#yTitle').value.trim(),
          pillar: $('#yPillar').value,
          status: $('#yStatus').value,
          external_link: $('#yLink').value.trim(),
          summary: $('#ySummary').value.trim()
        }
      });
      $('#youthDlg').close();
      toast('تمت إضافة المبادرة: ' + rec.ref_code);
      loadStats(); loadYouth();
    } catch (ex) { $('#youthErr').textContent = ex.message; }
  });

  /* ---------- رفع صور الأرشيف ---------- */
  function fillSelect(sel, list) { sel.replaceChildren(...list.map((v) => el('option', { value: v, text: v }))); }
  function syncKind() {
    const vid = $('#fKind').value === 'VID';
    $('#grpImg').hidden = vid;
    $('#grpVid').hidden = !vid;
  }
  $('#fKind').addEventListener('change', syncKind);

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
      return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
    } catch { return file; }
  }

  function uploadImage(file, onPct) {
    return new Promise((resolve, reject) => {
      const { cloudName, uploadPreset } = state.cfg;
      const fd = new FormData();
      fd.append('file', file);
      fd.append('upload_preset', uploadPreset);
      const xhr = new XMLHttpRequest();
      xhr.open('POST', 'https://api.cloudinary.com/v1_1/' + encodeURIComponent(cloudName) + '/image/upload');
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onPct(Math.round((e.loaded / e.total) * 100)); };
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText); } catch { /* تجاهل */ }
        if (xhr.status >= 200 && xhr.status < 300 && data.secure_url) resolve(data.secure_url);
        else reject(new Error((data.error && data.error.message) || 'فشل الرفع إلى Cloudinary.'));
      };
      xhr.onerror = () => reject(new Error('تعذّر الاتصال أثناء الرفع.'));
      xhr.send(fd);
    });
  }

  $('#fFiles').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    for (const file of files) {
      if (state.images.length >= 20) { toast('الحد الأقصى 20 صورة.'); break; }
      const st = el('span', { class: 'st', text: 'جارٍ التجهيز…' });
      const row = el('div', { class: 'up' }, el('span', { class: 'name', text: file.name }), st);
      $('#upList').append(row);
      state.uploading++;
      $('#saveBtn').disabled = true;
      try {
        if (!file.type.startsWith('image/')) throw new Error('الملف ليس صورة.');
        const out = await shrink(file);
        if (out.size > MAX_IMG_MB * 1048576) throw new Error('الحجم يتجاوز ' + MAX_IMG_MB + ' ميغابايت.');
        const url = await uploadImage(out, (p) => { st.textContent = 'جارٍ الرفع… ' + p + '%'; });
        state.images.push(url);
        row.classList.add('good');
        st.textContent = '✓ تم';
      } catch (ex) {
        row.classList.add('bad');
        st.textContent = '✗ ' + ex.message;
      } finally {
        state.uploading--;
        $('#saveBtn').disabled = state.uploading > 0;
      }
    }
  });

  $('#addForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#addErr');
    err.textContent = '';
    const kind = $('#fKind').value;
    const body = {
      kind, topic: $('#fTopic').value, era: $('#fEra').value, title: $('#fTitle').value.trim(),
      item_date: $('#fDate').value.trim(), description: $('#fDesc').value.trim()
    };
    if (!body.title) { err.textContent = 'العنوان مطلوب.'; return; }
    if (kind === 'IMG') {
      if (!state.images.length) { err.textContent = 'ارفع صورة واحدة على الأقل.'; return; }
      body.image_urls = state.images;
    } else {
      body.youtube_url = $('#fYt').value.trim();
      if (!body.youtube_url) { err.textContent = 'أدخل رابط يوتيوب.'; return; }
    }
    $('#saveBtn').disabled = true;
    try {
      const rec = await api('/api/archive', { method: 'POST', body, auth: true });
      $('#addDlg').close();
      toast('تمت الإضافة: ' + rec.ref_code);
      state.page = 1;
      loadStats(); load();
    } catch (ex) { err.textContent = ex.message; }
    finally { $('#saveBtn').disabled = state.uploading > 0; }
  });

  /* ---------- البدء ---------- */
  (async function init() {
    try { state.cfg = await api('/api/config'); }
    catch { $('#status').textContent = 'تعذّر تحميل الإعدادات. حدّث الصفحة.'; return; }
    for (const [sel, first, list] of [['#topic', 'كل الموضوعات', state.cfg.topics], ['#era', 'كل الفترات', state.cfg.eras]]) {
      $(sel).replaceChildren(el('option', { value: '', text: first }), ...list.map((v) => el('option', { value: v, text: v })));
    }
    fillSelect($('#fTopic'), state.cfg.topics);
    fillSelect($('#fEra'), state.cfg.eras);
    adminUI();
    loadStats();
  })();
})();
