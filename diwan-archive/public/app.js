(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const YT_ID = /^[A-Za-z0-9_-]{11}$/;
  const PASS_REGEX = /^[A-Za-z]{2}\d{4}$/;
  const MAX_IMG_MB = 10;

  const state = {
    tab: 'home',
    authMode: 'signin',
    archiveKind: '',
    page: 1,
    limit: 12,
    cfg: null,
    items: [],
    data: null,
    token: sessionStorage.getItem('diwan_admin') || '',
    adminUser: sessionStorage.getItem('diwan_admin_user') || '',
    memberName: localStorage.getItem('diwan_member_name') || '',
    images: [],
    devImgUrl: '',
    annImgUrl: '',
    uploading: 0,
    endorsements: loadJson('diwan_endorse_v1', {})
  };

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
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
    toastTimer = setTimeout(() => { t.hidden = true; }, 3000);
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); } catch { /* تجاهل */ }
    toast('تم نسخ المرجع: ' + text);
  }

  function cld(url, w) {
    if (!/^https:\/\/res\.cloudinary\.com\//.test(url || '') || !url.includes('/image/upload/')) return url;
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
      $('#stArchive').textContent = s.archive ?? 0;
      $('#stDevices').textContent = s.availableDevices ?? 0;
      $('#homeDevCount').textContent = s.availableDevices ?? 0;
      $('#stPros').textContent = s.professionals ?? 0;
      $('#stAnn').textContent = s.announcements ?? 0;
      $('#stYouth').textContent = s.youthInitiatives ?? 0;
      $('#notifBadge').textContent = s.unreadNotifications ?? 0;
    } catch { /* تجاهل */ }
  }

  /* ---------- التنقل ---------- */
  const PANES = ['home', 'diwan', 'devices', 'professionals', 'youth', 'archive'];

  function switchTab(tab) {
    state.tab = PANES.includes(tab) ? tab : 'home';
    for (const p of PANES) $('#pane-' + p).hidden = p !== state.tab;
    document.querySelectorAll('.nav-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === state.tab);
    });

    const canAddHere = ['archive', 'devices', 'professionals', 'diwan'].includes(state.tab);
    $('#addBtn').hidden = !(state.token && canAddHere);

    if (state.tab === 'archive') { $('#addBtn').textContent = '+ إضافة سجل'; loadArchive(); }
    else if (state.tab === 'devices') { $('#addBtn').textContent = '+ إضافة جهاز طبي'; loadDevices(); }
    else if (state.tab === 'professionals') { $('#addBtn').textContent = '+ إضافة مهني/مشروع'; loadProfessionals(); }
    else if (state.tab === 'diwan') { $('#addBtn').textContent = '+ إضافة إعلان'; loadAnnouncements(); }
    else if (state.tab === 'youth') { loadYouth(); }
    else { loadStats(); }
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
      if (state.tab === 'devices') { $('#devQ').value = q; loadDevices(); }
      else if (state.tab === 'professionals') { $('#proQ').value = q; loadProfessionals(); }
      else { $('#q').value = q; state.page = 1; switchTab('archive'); }
    }, 350);
  });

  /* ---------- الديوان والمضافات ---------- */
  async function loadAnnouncements() {
    $('#annStatus').textContent = 'جارٍ التحميل…';
    try {
      const { items = [] } = await api('/api/announcements');
      $('#annStatus').textContent = items.length ? items.length + ' منشور/إعلان' : 'لا توجد مناسبات أو إعلانات حاليًا.';
      $('#annGrid').replaceChildren(...items.map((it) => el('article', { class: 'card' },
        it.image_url ? el('img', { src: cld(it.image_url, 600), alt: it.title, loading: 'lazy' }) : null,
        el('div', { class: 'row between' },
          el('span', { class: 'badge', text: it.event_date || 'إعلان' }),
          el('button', { class: 'ref', type: 'button', dataset: { act: 'copy', ref: it.ref_code }, text: it.ref_code })),
        el('h3', { text: it.title }),
        el('p', { text: it.body }),
        el('div', { class: 'muted', text: 'النشر: ' + fmtDate(it.created_at) }),
        state.token ? el('button', {
          class: 'btn-outline', type: 'button',
          dataset: { act: 'del', type: 'announcements', id: it.id, ref: it.ref_code },
          text: 'حذف'
        }) : null
      )));
    } catch (e) {
      $('#annStatus').textContent = e.message;
    }
  }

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
      const filtered = cat ? items.filter((it) => (it.category || '').includes(cat)) : items;
      $('#devStatus').textContent = filtered.length ? filtered.length + ' جهاز' : 'لا توجد أجهزة طبية مطابقة.';
      $('#devGrid').replaceChildren(...filtered.map((it) => {
        const availText = it.availability === 'available' ? 'متاح' : it.availability === 'reserved' ? 'محجوز (مهلة 24 ساعة)' : 'مُعار';
        return el('article', { class: 'card' },
          it.image_url ? el('img', { src: cld(it.image_url, 600), alt: it.device_name, loading: 'lazy' }) : null,
          el('div', { class: 'row between' },
            el('span', { class: 'badge', text: availText }),
            el('button', { class: 'ref', type: 'button', dataset: { act: 'copy', ref: it.ref_code }, text: it.ref_code })),
          el('h3', { text: it.device_name }),
          el('div', { class: 'muted', text: [it.category, it.location_note].filter(Boolean).join(' • ') }),
          it.notes ? el('p', { text: it.notes }) : null,
          it.reserved_by ? el('div', { class: 'muted', text: 'محجوز باسم: ' + it.reserved_by }) : null,
          it.contact_info ? el('div', { class: 'muted', text: 'التواصل: ' + it.contact_info }) : null,
          el('div', { class: 'row' },
            it.availability === 'available' ? el('button', {
              class: 'btn-bronze', type: 'button',
              dataset: { act: 'reserve', id: it.id, name: it.device_name, ref: it.ref_code },
              text: 'حجز الجهاز'
            }) : null,
            (state.token && it.availability !== 'available') ? el('button', {
              class: 'btn-outline', type: 'button',
              dataset: { act: 'release', id: it.id, ref: it.ref_code },
              text: 'فك الحجز'
            }) : null,
            state.token ? el('button', {
              class: 'btn-outline', type: 'button',
              dataset: { act: 'del', type: 'devices', id: it.id, ref: it.ref_code },
              text: 'حذف'
            }) : null
          )
        );
      }));
    } catch (e) {
      $('#devStatus').textContent = e.message;
    }
  }

  for (const id of ['#devQ', '#devCat', '#devAvail']) {
    $(id).addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadDevices, 200); });
    $(id).addEventListener('change', loadDevices);
  }

  /* ---------- المهنيون ---------- */
  async function loadProfessionals() {
    const qs = new URLSearchParams();
    const q = $('#proQ').value.trim();
    const t = $('#proType').value;
    if (q) qs.set('q', q);
    if (t) qs.set('service_type', t);
    $('#proStatus').textContent = 'جارٍ التحميل…';
    try {
      const { items = [] } = await api('/api/professionals?' + qs);
      $('#proStatus').textContent = items.length ? items.length + ' سجل' : 'لا توجد نتائج مطابقة.';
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

  /* ---------- تجمع الشباب والتطوع ---------- */
  async function loadYouth() {
    try {
      const { items = [] } = await api('/api/youth-initiatives');
      $('#stYouth').textContent = items.length;
      $('#youthGrid').replaceChildren(...items.map((it) => {
        const key = String(it.id);
        const endorsed = Boolean(state.endorsements[key]);
        return el('article', { class: 'card' },
          el('div', { class: 'row between' },
            el('span', { class: 'badge', text: it.pillar || 'مبادرة' }),
            el('span', { class: 'badge', text: 'تأييد: ' + (it.votes || 0) })),
          el('h3', { text: it.title }),
          it.summary ? el('p', { text: it.summary }) : null,
          el('div', { class: 'row' },
            el('button', {
              class: endorsed ? 'btn-bronze' : 'btn-outline',
              type: 'button',
              dataset: { act: 'endorse', id: it.id },
              text: endorsed ? '✓ مؤيّد (إلغاء)' : '👍 تأييد'
            }),
            state.token ? el('button', {
              class: 'btn-outline', type: 'button',
              dataset: { act: 'del', type: 'youth-initiatives', id: it.id, ref: it.ref_code },
              text: 'حذف'
            }) : null
          )
        );
      }));
    } catch { /* تجاهل */ }
  }

  $('#ideaForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const rec = await api('/api/youth-initiatives', {
        method: 'POST',
        body: {
          title: $('#yTitle').value.trim(),
          pillar: $('#yPillar').value,
          summary: $('#ySummary').value.trim(),
          member_name: state.memberName || 'زائر'
        }
      });
      $('#ideaForm').reset();
      toast('تم إرسال الفكرة وإشعار الأدمن: ' + rec.ref_code);
      loadStats();
      loadYouth();
    } catch (ex) { toast(ex.message); }
  });

  $('#volForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/volunteers', {
        method: 'POST',
        body: {
          full_name: $('#volName').value.trim(),
          field: $('#volField').value,
          skills: $('#volSkills').value.trim()
        }
      });
      $('#volForm').reset();
      toast('تم إرسال طلب التطوع إلى الأدمن.');
      loadStats();
    } catch (ex) { toast(ex.message); }
  });

  /* ---------- الأرشيف ---------- */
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
      $('#status').textContent = data.total ? data.total + ' سجل — صفحة ' + data.page + ' من ' + data.totalPages : 'لا توجد نتائج مطابقة.';
      $('#grid').replaceChildren(...data.items.map((it) => {
        const isImg = it.kind === 'IMG';
        const urls = Array.isArray(it.image_urls) ? it.image_urls : [];
        const media = isImg && urls.length
          ? el('img', { loading: 'lazy', alt: it.title, src: cld(urls[0], 600), dataset: { act: 'zoom', id: it.id }, style: 'cursor:pointer' })
          : ((!isImg && YT_ID.test(it.youtube_id || ''))
            ? el('a', { href: 'https://www.youtube.com/watch?v=' + it.youtube_id, target: '_blank', rel: 'noopener noreferrer', text: '▶ مشاهدة على يوتيوب' })
            : null);
        return el('article', { class: 'card' },
          media,
          el('div', { class: 'row between' },
            el('span', { class: 'badge', text: it.kind || 'أرشيف' }),
            el('button', { class: 'ref', type: 'button', dataset: { act: 'copy', ref: it.ref_code }, text: it.ref_code })),
          el('h3', { text: it.title }),
          el('div', { class: 'muted', text: [it.topic, it.era, it.item_date].filter(Boolean).join(' • ') }),
          it.description ? el('p', { text: it.description }) : null,
          state.token ? el('button', {
            class: 'btn-outline', type: 'button',
            dataset: { act: 'del', type: 'archive', id: it.id, ref: it.ref_code },
            text: 'حذف'
          }) : null
        );
      }));
      const nav = $('#pager');
      if (data.totalPages <= 1) { nav.replaceChildren(); return; }
      const btns = [];
      for (let p = 1; p <= data.totalPages; p++) {
        btns.push(el('button', { class: p === data.page ? 'btn-bronze' : 'btn-outline', type: 'button', dataset: { page: p }, text: String(p) }));
      }
      nav.replaceChildren(...btns);
    } catch (e) {
      if (id === reqId) $('#status').textContent = e.message;
    }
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

  /* ---------- أحداث البطاقات ---------- */
  for (const sel of ['#grid', '#devGrid', '#proGrid', '#youthGrid', '#annGrid']) {
    $(sel).addEventListener('click', async (e) => {
      const t = e.target.closest('[data-act]');
      if (!t) return;
      const { act } = t.dataset;
      if (act === 'copy') copyText(t.dataset.ref);
      else if (act === 'zoom') {
        const it = state.items.find((x) => String(x.id) === t.dataset.id);
        if (it?.image_urls?.[0]) { $('#lbImg').src = cld(it.image_urls[0], 1400); $('#lbDlg').showModal(); }
      } else if (act === 'endorse') {
        const key = String(t.dataset.id);
        const already = Boolean(state.endorsements[key]);
        state.endorsements[key] = !already;
        saveJson('diwan_endorse_v1', state.endorsements);
        await api('/api/youth-initiatives/' + encodeURIComponent(key) + '/vote', {
          method: 'POST', body: { delta: already ? -1 : 1 }
        }).catch(() => {});
        loadYouth();
      } else if (act === 'reserve') {
        if (!state.memberName) {
          toast('سجّل دخولك بهويتك التعريفية أولًا لحجز الجهاز.');
          openMemberDlg('signin');
          return;
        }
        try {
          await api('/api/devices/' + encodeURIComponent(t.dataset.id) + '/reserve', {
            method: 'POST',
            body: { member_name: state.memberName }
          });
          const waPhone = (state.cfg?.adminWhatsapp || '').replace(/\D/g, '');
          const text = encodeURIComponent(`مرحباً، قمت بحجز الجهاز الطبي "${t.dataset.name}" (${t.dataset.ref}) باسم: ${state.memberName}. أرجو تأكيد الحجز.`);
          $('#waConfirmLink').href = waPhone ? `https://wa.me/${waPhone}?text=${text}` : `https://wa.me/?text=${text}`;
          $('#reserveMsg').textContent = 'يجب إرسال رسالة التأكيد عبر واتساب خلال 24 ساعة، وإلا سيُلغى الحجز تلقائياً ويعود الجهاز متاحاً.';
          $('#reserveDlg').showModal();
          loadStats();
          loadDevices();
        } catch (ex) { toast(ex.message); }
      } else if (act === 'release') {
        await api('/api/devices/' + encodeURIComponent(t.dataset.id) + '/release', { method: 'POST', auth: true }).catch(() => {});
        toast('تم فك الحجز.');
        loadStats();
        loadDevices();
      } else if (act === 'del') {
        if (!confirm('حذف السجل ' + t.dataset.ref + ' نهائيًا؟')) return;
        const map = {
          archive: '/api/archive/',
          devices: '/api/devices/',
          professionals: '/api/professionals/',
          'youth-initiatives': '/api/youth-initiatives/',
          announcements: '/api/announcements/'
        };
        try {
          await api((map[t.dataset.type] || '/api/archive/') + encodeURIComponent(t.dataset.id), { method: 'DELETE', auth: true });
          toast('تم حذف ' + t.dataset.ref);
          loadStats();
          switchTab(state.tab);
        } catch (ex) { toast(ex.message); }
      }
    });
  }

  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-close]');
    if (c) c.closest('dialog')?.close();
  });

  /* ---------- هوية الزائر (Sign In / Sign Up) ---------- */
  function setAuthMode(mode) {
    state.authMode = mode === 'signup' ? 'signup' : 'signin';
    $('#modeSigninBtn').classList.toggle('active', state.authMode === 'signin');
    $('#modeSignupBtn').classList.toggle('active', state.authMode === 'signup');
    $('#memberSubmitBtn').textContent = state.authMode === 'signup' ? 'إنشاء حساب' : 'دخول';
    $('#memberHint').textContent = state.authMode === 'signup'
      ? 'إنشاء هوية جديدة (بدون هاتف): الاسم + كلمة سر من حرفين و4 أرقام مثل sr1234.'
      : 'تسجيل دخول بالاسم وكلمة السر (حرفين + 4 أرقام، مثل sr1234).';
    $('#memberErr').textContent = '';
  }

  function openMemberDlg(mode = 'signin') {
    setAuthMode(mode);
    $('#memberDlg').showModal();
  }

  $('#modeSigninBtn').addEventListener('click', () => setAuthMode('signin'));
  $('#modeSignupBtn').addEventListener('click', () => setAuthMode('signup'));

  function syncUI() {
    const isAdmin = Boolean(state.token);
    const hasMember = Boolean(state.memberName);
    $('#memberMode').textContent = isAdmin
      ? 'وضع الأدمن (' + (state.adminUser || 'admin') + ')'
      : (hasMember ? 'أهلاً، ' + state.memberName : 'وضع الزائر');
    $('#logoutBtn').hidden = !isAdmin;
    $('#notifBtn').hidden = !isAdmin;
    $('#openAnnBtn').hidden = !isAdmin;
    $('#openDevBtn').hidden = !isAdmin;
    $('#openProBtn').hidden = !isAdmin;
    $('#memberBtn').hidden = hasMember || isAdmin;
    $('#memberLogoutBtn').hidden = !hasMember || isAdmin;
    if (hasMember && !$('#volName').value) $('#volName').value = state.memberName;
    switchTab(state.tab);
  }

  $('#memberBtn').addEventListener('click', () => openMemberDlg('signin'));

  $('#memberLogoutBtn').addEventListener('click', () => {
    state.memberName = '';
    localStorage.removeItem('diwan_member_name');
    toast('تم تسجيل خروج الزائر.');
    syncUI();
  });

  $('#memberForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const displayName = $('#memName').value.trim();
    const password = $('#memPass').value.trim();
    if (!PASS_REGEX.test(password)) {
      $('#memberErr').textContent = 'كلمة السر يجب أن تكون حرفين و4 أرقام (مثل sr1234).';
      return;
    }
    $('#memberErr').textContent = '';
    try {
      const r = await api('/api/members/auth', {
        method: 'POST',
        body: { display_name: displayName, password, mode: state.authMode }
      });
      state.memberName = r.display_name || displayName;
      localStorage.setItem('diwan_member_name', state.memberName);
      $('#memberDlg').close();
      toast(state.authMode === 'signup' ? 'تم إنشاء الهوية بنجاح.' : 'أهلاً بك، ' + state.memberName);
      syncUI();
    } catch (ex) {
      if (ex.status === 404) {
        // توافق احتياطي إذا لم يُنشر مسار /api/members/auth بعد
        const vault = loadJson('diwan_local_members_v1', {});
        const key = displayName.toLowerCase();
        if (state.authMode === 'signin' && vault[key] && vault[key] !== password) {
          $('#memberErr').textContent = 'كلمة السر غير صحيحة.';
          return;
        }
        vault[key] = password;
        saveJson('diwan_local_members_v1', vault);
        state.memberName = displayName;
        localStorage.setItem('diwan_member_name', state.memberName);
        $('#memberDlg').close();
        toast('تم حفظ الهوية محليًا (بانتظار تحديث السيرفر).');
        syncUI();
        return;
      }
      $('#memberErr').textContent = ex.message;
    }
  });

  /* ---------- الأدمن والإشعارات ---------- */
  $('#adminBtn').addEventListener('click', () => {
    $('#loginErr').textContent = '';
    $('#adminUserInput').value = state.adminUser || '';
    $('#tokenInput').value = '';
    $('#loginDlg').showModal();
  });

  $('#logoutBtn').addEventListener('click', () => {
    state.token = '';
    state.adminUser = '';
    sessionStorage.removeItem('diwan_admin');
    sessionStorage.removeItem('diwan_admin_user');
    toast('تم تسجيل خروج الأدمن.');
    syncUI();
  });

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#loginErr').textContent = 'جارٍ التحقق…';
    try {
      const r = await api('/api/admin/login', {
        method: 'POST',
        body: { username: $('#adminUserInput').value.trim(), password: $('#tokenInput').value.trim() }
      });
      state.token = r.token;
      state.adminUser = r.username;
      sessionStorage.setItem('diwan_admin', r.token);
      sessionStorage.setItem('diwan_admin_user', r.username);
      $('#loginDlg').close();
      toast('تم الدخول كأدمن.');
      loadStats();
      syncUI();
    } catch (ex) { $('#loginErr').textContent = ex.message; }
  });

  $('#notifBtn').addEventListener('click', async () => {
    $('#notifDlg').showModal();
    $('#notifList').replaceChildren(el('p', { class: 'muted', text: 'جارٍ التحميل…' }));
    try {
      const { items = [] } = await api('/api/admin/notifications', { auth: true });
      if (!items.length) {
        $('#notifList').replaceChildren(el('p', { class: 'muted', text: 'لا توجد طلبات أو إشعارات بعد.' }));
        return;
      }
      $('#notifList').replaceChildren(...items.map((n) => el('div', { class: 'card' },
        el('div', { class: 'row between' },
          el('strong', { text: n.title }),
          el('span', { class: 'badge', text: n.is_read ? 'مقروء' : 'جديد' })),
        el('p', { text: n.details }),
        el('div', { class: 'muted', text: fmtDate(n.created_at) })
      )));
    } catch (ex) {
      $('#notifList').replaceChildren(el('p', { class: 'err', text: ex.message }));
    }
  });

  $('#markReadBtn').addEventListener('click', async () => {
    await api('/api/admin/notifications/read-all', { method: 'POST', auth: true }).catch(() => {});
    loadStats();
    $('#notifBtn').click();
  });

  /* ---------- رفع الصور ---------- */
  function uploadCloudinary(file) {
    return new Promise((resolve, reject) => {
      const { cloudName, uploadPreset } = state.cfg || {};
      if (!cloudName || !uploadPreset) { reject(new Error('إعدادات Cloudinary غير متوفرة.')); return; }
      const fd = new FormData();
      fd.append('file', file);
      fd.append('upload_preset', uploadPreset);
      fetch('https://api.cloudinary.com/v1_1/' + encodeURIComponent(cloudName) + '/image/upload', { method: 'POST', body: fd })
        .then((r) => r.json())
        .then((d) => d.secure_url ? resolve(d.secure_url) : reject(new Error(d.error?.message || 'فشل الرفع.')))
        .catch(() => reject(new Error('تعذّر الاتصال بـ Cloudinary.')));
    });
  }

  $('#aImgFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    $('#aUpStatus').textContent = 'جارٍ رفع الصورة…';
    $('#aSaveBtn').disabled = true;
    try {
      state.annImgUrl = await uploadCloudinary(file);
      $('#aUpStatus').textContent = '✓ تم رفع الصورة.';
    } catch (ex) { $('#aUpStatus').textContent = '✗ ' + ex.message; }
    finally { $('#aSaveBtn').disabled = false; }
  });

  $('#dImgFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    $('#dUpStatus').textContent = 'جارٍ رفع الصورة…';
    $('#dSaveBtn').disabled = true;
    try {
      state.devImgUrl = await uploadCloudinary(file);
      $('#dUpStatus').textContent = '✓ تم رفع الصورة.';
    } catch (ex) { $('#dUpStatus').textContent = '✗ ' + ex.message; }
    finally { $('#dSaveBtn').disabled = false; }
  });

  $('#fFiles').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    for (const file of files) {
      if (file.size > MAX_IMG_MB * 1048576) { toast('الصورة كبيرة جداً.'); continue; }
      state.uploading++;
      $('#saveBtn').disabled = true;
      const row = el('div', { class: 'muted', text: 'جارٍ رفع: ' + file.name });
      $('#upList').append(row);
      try {
        const url = await uploadCloudinary(file);
        state.images.push(url);
        row.textContent = '✓ تم رفع: ' + file.name;
      } catch (ex) { row.textContent = '✗ ' + ex.message; }
      finally { state.uploading--; $('#saveBtn').disabled = state.uploading > 0; }
    }
  });

  /* ---------- فتح النماذج وحفظها ---------- */
  $('#addBtn').addEventListener('click', () => {
    if (state.tab === 'devices') { state.devImgUrl = ''; $('#devForm').reset(); $('#dUpStatus').textContent = ''; $('#devErr').textContent = ''; $('#devDlg').showModal(); return; }
    if (state.tab === 'professionals') { $('#proForm').reset(); $('#proErr').textContent = ''; $('#proDlg').showModal(); return; }
    if (state.tab === 'diwan') { state.annImgUrl = ''; $('#annForm').reset(); $('#aUpStatus').textContent = ''; $('#annErr').textContent = ''; $('#annDlg').showModal(); return; }
    state.images = [];
    $('#addForm').reset();
    $('#upList').replaceChildren();
    $('#addErr').textContent = '';
    $('#grpImg').hidden = $('#fKind').value === 'VID';
    $('#grpVid').hidden = $('#fKind').value !== 'VID';
    $('#addDlg').showModal();
  });

  $('#openAnnBtn').addEventListener('click', () => { state.annImgUrl = ''; $('#annForm').reset(); $('#aUpStatus').textContent = ''; $('#annErr').textContent = ''; $('#annDlg').showModal(); });
  $('#openDevBtn').addEventListener('click', () => { state.devImgUrl = ''; $('#devForm').reset(); $('#dUpStatus').textContent = ''; $('#devErr').textContent = ''; $('#devDlg').showModal(); });
  $('#openProBtn').addEventListener('click', () => { $('#proForm').reset(); $('#proErr').textContent = ''; $('#proDlg').showModal(); });
  $('#fKind').addEventListener('change', () => {
    const vid = $('#fKind').value === 'VID';
    $('#grpImg').hidden = vid;
    $('#grpVid').hidden = !vid;
  });

  $('#annForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const rec = await api('/api/announcements', {
        method: 'POST', auth: true,
        body: {
          title: $('#aTitle').value.trim(), event_date: $('#aDate').value.trim(),
          body: $('#aBody').value.trim(), image_url: state.annImgUrl
        }
      });
      $('#annDlg').close();
      toast('تم نشر الإعلان: ' + rec.ref_code);
      loadStats();
      loadAnnouncements();
    } catch (ex) { $('#annErr').textContent = ex.message; }
  });

  $('#addForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const kind = $('#fKind').value;
    const body = {
      kind, topic: $('#fTopic').value, era: $('#fEra').value,
      title: $('#fTitle').value.trim(), item_date: $('#fDate').value.trim(),
      description: $('#fDesc').value.trim()
    };
    if (kind === 'VID') {
      body.youtube_url = $('#fYt').value.trim();
    } else if (state.images.length) {
      body.image_urls = state.images;
    }
    try {
      const rec = await api('/api/archive', { method: 'POST', body, auth: true });
      $('#addDlg').close();
      toast('تمت الإضافة: ' + rec.ref_code);
      loadStats();
      loadArchive();
    } catch (ex) { $('#addErr').textContent = ex.message; }
  });

  $('#devForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const rec = await api('/api/devices', {
        method: 'POST', auth: true,
        body: {
          device_name: $('#dName').value.trim(), category: $('#dCat').value.trim(),
          availability: $('#dAvail').value, contact_info: $('#dContact').value.trim(),
          location_note: $('#dLoc').value.trim(), notes: $('#dNotes').value.trim(),
          image_url: state.devImgUrl
        }
      });
      $('#devDlg').close();
      toast('تمت إضافة الجهاز: ' + rec.ref_code);
      loadStats();
      loadDevices();
    } catch (ex) { $('#devErr').textContent = ex.message; }
  });

  $('#proForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const rec = await api('/api/professionals', {
        method: 'POST', auth: true,
        body: {
          full_name: $('#pName').value.trim(), specialty: $('#pSpec').value.trim(),
          service_type: $('#pType').value, area_note: $('#pArea').value.trim(),
          contact_info: $('#pContact').value.trim(), description: $('#pDesc').value.trim()
        }
      });
      $('#proDlg').close();
      toast('تمت الإضافة: ' + rec.ref_code);
      loadStats();
      loadProfessionals();
    } catch (ex) { $('#proErr').textContent = ex.message; }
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
    syncUI();
    loadStats();
  })();
})();
