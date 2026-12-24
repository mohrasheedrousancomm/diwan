(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const state = {
    page: 1, limit: 12, cfg: null, items: [], data: null,
    token: sessionStorage.getItem('diwan_admin') || '',
    images: [], uploading: 0
  };
  const MAX_IMG_MB = 10;
  const YT_ID = /^[A-Za-z0-9_-]{11}$/;

  /* ---------- أدوات ---------- */
  // يبني عناصر DOM بدون innerHTML: كل نص يُعرض كنص فقط (حماية من XSS)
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
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = el('textarea', { readonly: true });
      ta.value = text;
      document.body.append(ta);
      ta.select();
      try { document.execCommand('copy'); } catch { /* تجاهل */ }
      ta.remove();
    }
    toast('تم نسخ المرجع: ' + text);
  }

  // تحسين صور Cloudinary: صيغة وجودة تلقائيتان وعرض محدد
  function cld(url, w) {
    if (!/^https:\/\/res\.cloudinary\.com\//.test(url) || !url.includes('/image/upload/')) return url;
    return url.replace('/image/upload/', '/image/upload/f_auto,q_auto,w_' + w + '/');
  }

  const fmtDate = (iso) => {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('ar-JO', { year: 'numeric', month: 'long', day: 'numeric' });
  };

  /* ---------- القائمة ---------- */
  function filters() {
    return { q: $('#q').value.trim(), kind: $('#kind').value, topic: $('#topic').value, era: $('#era').value };
  }

  let reqId = 0;
  async function load() {
    const id = ++reqId;
    const f = filters();
    const qs = new URLSearchParams({ page: state.page, limit: state.limit });
    for (const [k, v] of Object.entries(f)) if (v) qs.set(k, v);
    const shown = new URLSearchParams(qs);
    shown.delete('limit');
    history.replaceState(null, '', shown.toString() ? '?' + shown : location.pathname);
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
      media.append(
        el('button', { class: 'zoom', type: 'button', dataset: { act: 'zoom', id: it.id, i: 0 }, 'aria-label': 'تكبير الصورة' },
          el('img', { loading: 'lazy', decoding: 'async', width: 800, height: 600, alt: it.title, src: cld(urls[0], 800) })));
      if (urls.length > 1) media.append(el('span', { class: 'count-badge', text: urls.length + ' صور' }));
    } else if (!isImg && YT_ID.test(it.youtube_id || '')) {
      media.append(
        el('button', { class: 'yt', type: 'button', dataset: { act: 'yt', yt: it.youtube_id, title: it.title }, 'aria-label': 'تشغيل الفيديو: ' + it.title },
          el('img', { loading: 'lazy', decoding: 'async', width: 480, height: 360, alt: '', src: 'https://i.ytimg.com/vi/' + it.youtube_id + '/hqdefault.jpg' }),
          el('span', { class: 'play', 'aria-hidden': 'true', text: '▶' })));
    }

    const thumbs = isImg && urls.length > 1
      ? el('div', { class: 'thumbs' }, urls.map((u, i) =>
          el('button', { type: 'button', dataset: { act: 'zoom', id: it.id, i }, 'aria-label': 'صورة ' + (i + 1) },
            el('img', { loading: 'lazy', decoding: 'async', alt: '', width: 112, height: 112, src: cld(u, 160) }))))
      : null;

    const meta = [it.topic, it.era, it.item_date].filter(Boolean).join(' • ');
    return el('article', { class: 'card' },
      media, thumbs,
      el('div', { class: 'body' },
        el('div', { class: 'row between' },
          el('span', { class: 'badge', text: isImg ? '📷 صور' : '🎥 فيديو' }),
          el('button', { class: 'ref', type: 'button', dataset: { act: 'copy', ref: it.ref_code }, title: 'انقر لنسخ الرقم المرجعي', text: it.ref_code })),
        el('h3', { text: it.title }),
        el('div', { class: 'meta', text: meta }),
        it.description ? el('p', { class: 'desc', text: it.description }) : null,
        el('div', { class: 'pub', text: 'تاريخ النشر: ' + fmtDate(it.published_at) }),
        state.token ? el('div', { class: 'row' },
          el('button', { class: 'btn sm danger', type: 'button', dataset: { act: 'del', id: it.id, ref: it.ref_code }, text: 'حذف' })) : null));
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

  /* ---------- أحداث القائمة (بدون onclick داخل HTML) ---------- */
  $('#grid').addEventListener('click', (e) => {
    const t = e.target.closest('[data-act]');
    if (!t) return;
    const { act } = t.dataset;
    if (act === 'copy') copyText(t.dataset.ref);
    else if (act === 'yt') playYouTube(t);
    else if (act === 'zoom') {
      const it = state.items.find((x) => String(x.id) === t.dataset.id);
      if (it) openLightbox(it.image_urls, Number(t.dataset.i) || 0, it.title);
    } else if (act === 'del') deleteItem(t.dataset.id, t.dataset.ref);
  });

  // لا يُحمَّل iframe إلا عند النقر
  function playYouTube(btn) {
    const id = btn.dataset.yt;
    if (!YT_ID.test(id || '')) return;
    const ifr = el('iframe', {
      src: 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0',
      title: btn.dataset.title || 'فيديو',
      allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
      allowfullscreen: true,
      referrerpolicy: 'strict-origin-when-cross-origin'
    });
    btn.replaceWith(ifr);
  }

  $('#pager').addEventListener('click', (e) => {
    const b = e.target.closest('[data-page]');
    if (!b || b.disabled) return;
    state.page = Number(b.dataset.page);
    load();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  let debounce;
  $('#filters').addEventListener('input', (e) => {
    clearTimeout(debounce);
    debounce = setTimeout(() => { state.page = 1; load(); }, e.target.id === 'q' ? 350 : 0);
  });
  $('#filters').addEventListener('submit', (e) => { e.preventDefault(); state.page = 1; load(); });

  /* ---------- عرض الصورة مكبّرة ---------- */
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
  $('#lbDlg').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') step(-1); else if (e.key === 'ArrowLeft') step(1);
  });
  $('#lbDlg').addEventListener('close', () => { $('#lbImg').removeAttribute('src'); });
  document.addEventListener('click', (e) => { const c = e.target.closest('[data-close]'); if (c) c.closest('dialog').close(); });

  /* ---------- الأدمن ---------- */
  function adminUI() {
    $('#addBtn').hidden = !state.token;
    $('#adminBtn').textContent = state.token ? '🚪 خروج الأدمن' : '🔐 دخول الأدمن';
    render();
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
    } catch (ex) {
      err.textContent = ex.message;
    }
  });

  async function deleteItem(id, ref) {
    if (!confirm('حذف السجل ' + ref + ' نهائيًا؟')) return;
    try {
      await api('/api/archive/' + encodeURIComponent(id), { method: 'DELETE', auth: true });
      toast('تم حذف ' + ref);
      load();
    } catch (e) {
      if (e.status === 401) { state.token = ''; sessionStorage.removeItem('diwan_admin'); adminUI(); }
      toast(e.message);
    }
  }

  /* ---------- نموذج الإضافة + رفع الصور إلى Cloudinary ---------- */
  function fillSelect(sel, list) { sel.replaceChildren(...list.map((v) => el('option', { value: v, text: v }))); }

  function syncKind() {
    const vid = $('#fKind').value === 'VID';
    $('#grpImg').hidden = vid;
    $('#grpVid').hidden = !vid;
  }
  $('#fKind').addEventListener('change', syncKind);

  $('#addBtn').addEventListener('click', () => {
    state.images = [];
    $('#addForm').reset();
    $('#upList').replaceChildren();
    $('#addErr').textContent = '';
    syncKind();
    $('#addDlg').showModal();
  });

  // تصغير الصورة قبل الرفع لتوفير حصة Cloudinary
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
        if (!file.type.startsWith('image/')) throw new Error('الملف ليس صورة. الفيديو عبر رابط يوتيوب فقط.');
        const out = await shrink(file);
        if (out.size > MAX_IMG_MB * 1048576) throw new Error('الحجم يتجاوز ' + MAX_IMG_MB + ' ميغابايت.');
        const url = await uploadImage(out, (p) => { st.textContent = 'جارٍ الرفع… ' + p + '%'; });
        state.images.push(url);
        row.classList.add('good');
        const rm = el('button', { class: 'btn sm ghost', type: 'button', text: 'إزالة' });
        rm.addEventListener('click', () => { state.images = state.images.filter((u) => u !== url); row.remove(); });
        row.prepend(el('img', { alt: '', src: cld(url, 120) }));
        st.textContent = '✓ تم';
        row.append(rm);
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
      load();
    } catch (ex) {
      if (ex.status === 401) { state.token = ''; sessionStorage.removeItem('diwan_admin'); adminUI(); $('#addDlg').close(); toast('انتهت الجلسة، سجّل الدخول من جديد.'); }
      else err.textContent = ex.message;
    } finally {
      $('#saveBtn').disabled = state.uploading > 0;
    }
  });

  /* ---------- البدء ---------- */
  (async function init() {
    try {
      state.cfg = await api('/api/config');
    } catch {
      $('#status').textContent = 'تعذّر تحميل الإعدادات. حدّث الصفحة.';
      return;
    }
    for (const [sel, first, list] of [['#topic', 'كل الموضوعات', state.cfg.topics], ['#era', 'كل الفترات', state.cfg.eras]]) {
      $(sel).replaceChildren(el('option', { value: '', text: first }), ...list.map((v) => el('option', { value: v, text: v })));
    }
    fillSelect($('#fTopic'), state.cfg.topics);
    fillSelect($('#fEra'), state.cfg.eras);

    const sp = new URLSearchParams(location.search);
    $('#q').value = (sp.get('q') || '').slice(0, 100);
    for (const k of ['kind', 'topic', 'era']) { const v = sp.get(k); if (v) $('#' + k).value = v; }
    state.page = Math.max(1, parseInt(sp.get('page'), 10) || 1);
    adminUI();
    load();
  })();
})();
