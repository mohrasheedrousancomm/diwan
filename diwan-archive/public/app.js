(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const YT_ID = /^[A-Za-z0-9_-]{11}$/;
  const MAX_IMG_MB = 10;
  const EXCERPT_LIMIT = 190;

  const isTriOrQuadName = (name) => {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    return parts.length >= 3 && parts.length <= 5;
  };

  function getVoterFingerprint() {
    const key = 'diwan_voter_fp_v1';
    let fp = localStorage.getItem(key) || '';
    if (!fp) {
      fp = (crypto?.randomUUID ? crypto.randomUUID() : String(Date.now()) + '-' + Math.random().toString(36).slice(2));
      try { localStorage.setItem(key, fp); } catch { /* تجاهل */ }
    }
    return fp;
  }

  const state = {
    tab: 'home',
    youthSubTab: 'ideas',
    archiveKind: '',
    page: 1,
    limit: 12,
    cfg: null,
    items: [],
    data: null,
    lbUrls: [],
    lbIndex: 0,
    detailItem: null,
    detailImgIndex: 0,
    editingItem: null,
    editImages: [],
    editUploading: 0,
    token: sessionStorage.getItem('diwan_admin') || '',
    adminUser: sessionStorage.getItem('diwan_admin_user') || '',
    memberName: localStorage.getItem('diwan_member_name') || '',
    voterFp: getVoterFingerprint(),
    images: [],
    devImgUrl: '',
    annImgUrl: '',
    uploading: 0,
    endorsements: loadJson('diwan_endorse_v1', {}),
    manualInitiativesCount: Number(localStorage.getItem('diwan_manual_youth_count') || '')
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
      else if (k.startsWith('on') && typeof v === 'function') {
        n.addEventListener(k.slice(2).toLowerCase(), v);
      }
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

  async function copyText(text, label = 'المرجع') {
    try { await navigator.clipboard.writeText(text); } catch { /* تجاهل */ }
    toast('تم نسخ ' + label + ': ' + text);
  }

  function cld(url, w) {
    if (!/^https:\/\/res\.cloudinary\.com\//.test(url || '') || !url.includes('/image/upload/')) return url;
    return url.replace('/image/upload/', '/image/upload/f_auto,q_auto,w_' + w + '/');
  }

  const fmtDate = (iso) => {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('ar-JO', { year: 'numeric', month: 'long', day: 'numeric' });
  };

  function buildRichNodes(text) {
    const raw = String(text || '');
    const parts = raw.split(/(https?:\/\/[^\s]+)/g);
    return parts.map((part) => {
      if (/^https?:\/\/[^\s]+$/.test(part)) {
        return el('a', {
          href: part,
          target: '_blank',
          rel: 'noopener noreferrer',
          style: 'color:#8b5e34;text-decoration:underline;word-break:break-all;',
          text: part
        });
      }
      return part;
    });
  }

  function renderRichText(text, { collapsible = false, limit = EXCERPT_LIMIT } = {}) {
    const raw = String(text || '').trim();
    if (!raw) return null;

    const isLong = collapsible && raw.length > limit;
    if (!isLong) {
      return el('p', { style: 'overflow-wrap:anywhere;line-height:1.7;margin:6px 0;' }, ...buildRichNodes(raw));
    }

    let expanded = false;
    const bodyEl = el('p', { style: 'overflow-wrap:anywhere;line-height:1.7;margin:6px 0 4px;' });
    const toggleBtn = el('button', {
      type: 'button',
      class: 'btn-outline',
      style: 'padding:4px 10px;font-size:0.82rem;margin-bottom:6px;'
    });

    const syncText = () => {
      if (expanded) {
        bodyEl.replaceChildren(...buildRichNodes(raw));
        toggleBtn.textContent = 'إظهار أقل';
      } else {
        const cut = raw.slice(0, limit).replace(/\s+\S*$/, '') + '…';
        bodyEl.replaceChildren(...buildRichNodes(cut));
        toggleBtn.textContent = 'اقرأ المزيد';
      }
    };

    toggleBtn.addEventListener('click', () => {
      expanded = !expanded;
      syncText();
    });
    syncText();

    return el('div', {}, bodyEl, toggleBtn);
  }

  function setItemQueryParam(refCode) {
    try {
      const url = new URL(window.location.href);
      if (refCode) url.searchParams.set('item', refCode);
      else url.searchParams.delete('item');
      history.replaceState(null, '', url.toString());
    } catch { /* تجاهل */ }
  }

  function ensureEditDialog() {
    let dlg = $('#editArchiveDlg');
    if (dlg) return dlg;

    dlg = el('dialog', {
      id: 'editArchiveDlg',
      style: 'max-width:640px;width:94vw;border-radius:12px;border:1px solid #ded9ce;padding:18px;background:#fbfaf7;'
    });

    const titleInp = el('input', { id: 'eTitle', type: 'text', required: true });
    const kindSel = el('select', { id: 'eKind' },
      ...['IMG', 'TV', 'VID', 'AUD', 'DOC'].map((k) => el('option', { value: k, text: k }))
    );
    const topicSel = el('select', { id: 'eTopic' });
    const eraSel = el('select', { id: 'eEra' });
    const dateInp = el('input', { id: 'eDate', type: 'text', placeholder: 'مثال: 1998' });
    const ytInp = el('input', { id: 'eYt', type: 'text', placeholder: 'رابط أو معرّف يوتيوب (اختياري)' });
    const descTa = el('textarea', { id: 'eDesc', rows: '4', style: 'width:100%;' });
    const filesInp = el('input', { id: 'eFiles', type: 'file', accept: 'image/*', multiple: true });
    const imgsBox = el('div', { id: 'eImgsList', class: 'row', style: 'gap:8px;flex-wrap:wrap;margin:8px 0;' });
    const errEl = el('p', { id: 'eErr', class: 'err', style: 'min-height:1em;' });
    const saveBtn = el('button', { id: 'eSaveBtn', type: 'submit', class: 'btn-bronze', text: 'حفظ التعديلات' });
    const cancelBtn = el('button', { type: 'button', class: 'btn-outline', text: 'إلغاء', onclick: () => dlg.close() });

    const renderEditImages = () => {
      imgsBox.replaceChildren(...state.editImages.map((u, idx) => el('div', {
        style: 'position:relative;width:82px;height:64px;'
      },
        el('img', {
          src: cld(u, 180),
          alt: 'صورة ' + (idx + 1),
          style: 'width:100%;height:100%;object-fit:cover;border-radius:6px;border:1px solid #ded9ce;'
        }),
        el('button', {
          type: 'button',
          text: '×',
          title: 'حذف الصورة',
          style: 'position:absolute;top:-6px;left:-6px;width:20px;height:20px;border-radius:50%;border:0;background:#8b2635;color:#fff;cursor:pointer;line-height:1;',
          onclick: () => {
            state.editImages.splice(idx, 1);
            renderEditImages();
          }
        })
      )));
    };
    dlg._renderEditImages = renderEditImages;

    filesInp.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      for (const file of files) {
        if (file.size > MAX_IMG_MB * 1048576) { toast('الصورة كبيرة جداً.'); continue; }
        state.editUploading++;
        saveBtn.disabled = true;
        errEl.textContent = 'جارٍ رفع ' + file.name + '…';
        try {
          const url = await uploadCloudinary(file);
          state.editImages.push(url);
          renderEditImages();
          errEl.textContent = '';
        } catch (ex) {
          errEl.textContent = ex.message;
        } finally {
          state.editUploading--;
          saveBtn.disabled = state.editUploading > 0;
        }
      }
    });

    const form = el('form', { id: 'editArchiveForm', style: 'display:grid;gap:10px;' },
      el('div', { class: 'row between' },
        el('h3', { id: 'eHeading', style: 'margin:0;', text: 'تعديل المنشور' }),
        el('button', { type: 'button', class: 'btn-outline', text: '✕', onclick: () => dlg.close() })
      ),
      el('label', { class: 'field' }, el('span', { text: 'العنوان' }), titleInp),
      el('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;' },
        el('label', { class: 'field', style: 'flex:1;min-width:120px;' }, el('span', { text: 'النوع' }), kindSel),
        el('label', { class: 'field', style: 'flex:1;min-width:140px;' }, el('span', { text: 'الموضوع' }), topicSel),
        el('label', { class: 'field', style: 'flex:1;min-width:140px;' }, el('span', { text: 'الفترة' }), eraSel)
      ),
      el('label', { class: 'field' }, el('span', { text: 'التاريخ / السنة' }), dateInp),
      el('label', { class: 'field' }, el('span', { text: 'رابط أو معرّف يوتيوب' }), ytInp),
      el('label', { class: 'field' }, el('span', { text: 'الوصف' }), descTa),
      el('div', {},
        el('span', { class: 'muted', text: 'صور الألبوم الحالية (يمكن حذف أو إضافة صور):' }),
        imgsBox,
        filesInp
      ),
      errEl,
      el('div', { class: 'row', style: 'gap:8px;justify-content:flex-end;' }, cancelBtn, saveBtn)
    );

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.editingItem) return;
      if (state.editUploading > 0) {
        errEl.textContent = 'انتظر حتى يكتمل رفع الصور.';
        return;
      }
      saveBtn.disabled = true;
      errEl.textContent = '';
      const payload = {
        title: titleInp.value.trim(),
        kind: kindSel.value,
        topic: topicSel.value,
        era: eraSel.value,
        item_date: dateInp.value.trim(),
        description: descTa.value.trim(),
        image_urls: state.editImages
      };
      const ytVal = ytInp.value.trim();
      if (ytVal) payload.youtube_url = ytVal;
      else payload.youtube_id = '';

      try {
        let updated;
        try {
          updated = await api('/api/archive/' + encodeURIComponent(state.editingItem.id), {
            method: 'PUT', auth: true, body: payload
          });
        } catch (putErr) {
          if (putErr.status === 404 || putErr.status === 405) {
            updated = await api('/api/archive/' + encodeURIComponent(state.editingItem.id), {
              method: 'PATCH', auth: true, body: payload
            });
          } else {
            throw putErr;
          }
        }

        const merged = { ...state.editingItem, ...payload, ...(updated || {}) };
        state.items = state.items.map((x) => String(x.id) === String(merged.id) ? merged : x);
        if (state.detailItem && String(state.detailItem.id) === String(merged.id)) {
          state.detailItem = merged;
          renderDetailView();
        }
        dlg.close();
        toast('تم تحديث المنشور: ' + (merged.ref_code || ''));
        loadStats();
        loadArchive();
      } catch (ex) {
        errEl.textContent = ex.message || 'تعذّر حفظ التعديلات.';
      } finally {
        saveBtn.disabled = false;
      }
    });

    dlg.append(form);
    document.body.append(dlg);
    return dlg;
  }

  function openEditArchive(item) {
    if (!item || !state.token) return;
    const dlg = ensureEditDialog();
    state.editingItem = item;
    state.editImages = Array.isArray(item.image_urls) ? [...item.image_urls] : [];

    const fillSelect = (sel, list, currentVal) => {
      const opts = (list || []).map((v) => el('option', { value: v, text: v }));
      if (currentVal && !(list || []).includes(currentVal)) {
        opts.unshift(el('option', { value: currentVal, text: currentVal }));
      }
      sel.replaceChildren(...opts);
      sel.value = currentVal || '';
    };

    $('#eHeading').textContent = 'تعديل المنشور ' + (item.ref_code || '');
    $('#eTitle').value = item.title || '';
    $('#eKind').value = item.kind || 'IMG';
    fillSelect($('#eTopic'), state.cfg?.topics, item.topic);
    fillSelect($('#eEra'), state.cfg?.eras, item.era);
    $('#eDate').value = item.item_date || '';
    $('#eYt').value = item.youtube_id || '';
    $('#eDesc').value = item.description || '';
    $('#eErr').textContent = '';
    dlg._renderEditImages?.();
    dlg.showModal();
  }

  function ensureDetailView() {
    let view = $('#itemDetailView');
    if (view) return view;
    view = el('section', {
      id: 'itemDetailView',
      hidden: true,
      style: 'position:fixed;inset:0;z-index:999;background:rgba(20,24,21,0.72);overflow-y:auto;padding:16px;'
    });
    document.body.append(view);
    return view;
  }

  function closeDetailView() {
    const view = $('#itemDetailView');
    if (view) {
      view.hidden = true;
      view.replaceChildren();
    }
    state.detailItem = null;
    state.detailImgIndex = 0;
    setItemQueryParam('');
  }

  function renderDetailView() {
    const it = state.detailItem;
    const view = ensureDetailView();
    if (!it) {
      view.hidden = true;
      return;
    }

    const urls = Array.isArray(it.image_urls) ? it.image_urls.filter(Boolean) : [];
    const hasYt = YT_ID.test(it.youtube_id || '');
    const shareUrl = (() => {
      try {
        const u = new URL(window.location.href);
        u.searchParams.set('item', it.ref_code || it.id);
        return u.toString();
      } catch {
        return window.location.href;
      }
    })();

    const actionsRight = [
      el('button', {
        type: 'button',
        class: 'btn-outline',
        text: 'نسخ رابط البطاقة',
        onclick: () => copyText(shareUrl, 'رابط المشاركة')
      }),
      state.token ? el('button', {
        type: 'button',
        class: 'btn-outline',
        text: 'تعديل المنشور',
        onclick: () => openEditArchive(it)
      }) : null,
      el('button', {
        type: 'button',
        class: 'ref',
        text: it.ref_code || '',
        onclick: () => copyText(it.ref_code || '', 'المرجع')
      })
    ];

    const topBar = el('div', {
      class: 'row between',
      style: 'gap:8px;flex-wrap:wrap;margin-bottom:14px;'
    },
      el('button', {
        type: 'button',
        class: 'btn-bronze',
        text: '← رجوع للأرشيف',
        onclick: closeDetailView
      }),
      el('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;' }, ...actionsRight)
    );

    const kids = [topBar];

    if (hasYt) {
      kids.push(buildYouTubePlayer(it.youtube_id, it.title));
    }

    if (urls.length) {
      state.detailImgIndex = (state.detailImgIndex + urls.length) % urls.length;
      const bigImg = el('img', {
        src: cld(urls[state.detailImgIndex], 1400),
        alt: it.title,
        style: 'width:100%;max-height:70vh;object-fit:contain;border-radius:12px;background:#111;cursor:zoom-in;'
      });
      bigImg.addEventListener('click', () => openLightbox(urls, state.detailImgIndex));
      kids.push(bigImg);

      if (urls.length > 1) {
        const navRow = el('div', {
          class: 'row between',
          style: 'margin-top:10px;align-items:center;gap:8px;'
        },
          el('button', {
            type: 'button',
            class: 'btn-outline',
            text: 'السابق',
            onclick: () => { state.detailImgIndex--; renderDetailView(); }
          }),
          el('span', { class: 'badge', text: (state.detailImgIndex + 1) + ' / ' + urls.length }),
          el('button', {
            type: 'button',
            class: 'btn-outline',
            text: 'التالي',
            onclick: () => { state.detailImgIndex++; renderDetailView(); }
          })
        );
        const thumbs = el('div', {
          class: 'row',
          style: 'margin-top:10px;gap:8px;flex-wrap:wrap;'
        }, ...urls.map((u, i) => el('img', {
          src: cld(u, 220),
          alt: it.title + ' ' + (i + 1),
          style: 'width:76px;height:58px;object-fit:cover;border-radius:8px;cursor:pointer;border:2px solid ' + (i === state.detailImgIndex ? '#8b5e34' : 'transparent') + ';opacity:' + (i === state.detailImgIndex ? '1' : '0.72'),
          onclick: () => { state.detailImgIndex = i; renderDetailView(); }
        })));
        kids.push(navRow, thumbs);
      }
    }

    kids.push(
      el('div', { class: 'row between', style: 'margin-top:14px;gap:8px;flex-wrap:wrap;' },
        el('span', { class: 'badge', text: it.kind || 'أرشيف' }),
        el('span', { class: 'muted', text: [it.topic, it.era, it.item_date].filter(Boolean).join(' • ') })
      ),
      el('h2', { style: 'margin:10px 0 8px;', text: it.title }),
      it.description ? renderRichText(it.description, { collapsible: false }) : null
    );

    const card = el('article', {
      class: 'card',
      style: 'max-width:920px;margin:0 auto;padding:18px;background:#fff;'
    }, ...kids);

    view.replaceChildren(card);
    view.hidden = false;
    view.scrollTop = 0;
  }

  async function openItemDetail(itemOrRef) {
    let it = typeof itemOrRef === 'object' && itemOrRef ? itemOrRef : null;
    if (!it && itemOrRef) {
      const key = String(itemOrRef).trim();
      it = state.items.find((x) => String(x.ref_code) === key || String(x.id) === key) || null;
      if (!it) {
        try {
          const res = await api('/api/archive?q=' + encodeURIComponent(key) + '&limit=1');
          it = (res.items || [])[0] || null;
        } catch { /* تجاهل */ }
      }
    }
    if (!it) {
      toast('لم يتم العثور على البطاقة المطلوبة.');
      return;
    }
    state.detailItem = it;
    state.detailImgIndex = 0;
    setItemQueryParam(it.ref_code || it.id);
    renderDetailView();
  }

  function ensureLightboxNav() {
    const dlg = $('#lbDlg');
    const img = $('#lbImg');
    if (!dlg || !img || $('#lbNavBar')) return;

    const prevBtn = el('button', { type: 'button', class: 'btn-outline', id: 'lbPrevBtn', text: 'السابق' });
    const counter = el('span', { class: 'badge', id: 'lbCounter', text: '1 / 1' });
    const nextBtn = el('button', { type: 'button', class: 'btn-outline', id: 'lbNextBtn', text: 'التالي' });

    const renderLb = () => {
      if (!state.lbUrls.length) return;
      state.lbIndex = (state.lbIndex + state.lbUrls.length) % state.lbUrls.length;
      img.src = cld(state.lbUrls[state.lbIndex], 1400);
      counter.textContent = (state.lbIndex + 1) + ' / ' + state.lbUrls.length;
      const multi = state.lbUrls.length > 1;
      prevBtn.hidden = !multi;
      nextBtn.hidden = !multi;
      counter.hidden = !multi;
    };

    prevBtn.addEventListener('click', () => { state.lbIndex--; renderLb(); });
    nextBtn.addEventListener('click', () => { state.lbIndex++; renderLb(); });

    const bar = el('div', {
      id: 'lbNavBar',
      class: 'row between',
      style: 'margin-top:10px;align-items:center;gap:8px;'
    }, prevBtn, counter, nextBtn);

    img.insertAdjacentElement('afterend', bar);
    dlg._renderLb = renderLb;
  }

  function openLightbox(urls, startIdx = 0) {
    ensureLightboxNav();
    state.lbUrls = Array.isArray(urls) ? urls.filter(Boolean) : [];
    state.lbIndex = Math.max(0, Math.min(startIdx, state.lbUrls.length - 1));
    if (!state.lbUrls.length) return;
    $('#lbDlg')._renderLb?.();
    $('#lbDlg').showModal();
  }

  function buildArchiveGallery(urls, title, itemId) {
    const cleanUrls = (Array.isArray(urls) ? urls : []).filter(Boolean);
    if (!cleanUrls.length) return null;

    let idx = 0;
    const mainImg = el('img', {
      loading: 'lazy',
      alt: title,
      src: cld(cleanUrls[0], 700),
      style: 'cursor:pointer;width:100%;border-radius:10px;'
    });
    mainImg.addEventListener('click', () => openLightbox(cleanUrls, idx));

    if (cleanUrls.length === 1) {
      return el('div', { dataset: { id: itemId } }, mainImg);
    }

    const counter = el('span', { class: 'badge', text: '1 / ' + cleanUrls.length });
    const prevBtn = el('button', { type: 'button', class: 'btn-outline', text: 'السابق' });
    const nextBtn = el('button', { type: 'button', class: 'btn-outline', text: 'التالي' });

    const thumbs = cleanUrls.map((u, i) => el('img', {
      loading: 'lazy',
      alt: title + ' ' + (i + 1),
      src: cld(u, 180),
      style: 'width:58px;height:44px;object-fit:cover;border-radius:6px;cursor:pointer;border:2px solid transparent;opacity:0.75;'
    }));

    const syncGallery = () => {
      idx = (idx + cleanUrls.length) % cleanUrls.length;
      mainImg.src = cld(cleanUrls[idx], 700);
      counter.textContent = (idx + 1) + ' / ' + cleanUrls.length;
      thumbs.forEach((th, i) => {
        th.style.borderColor = i === idx ? '#8b5e34' : 'transparent';
        th.style.opacity = i === idx ? '1' : '0.72';
      });
    };

    prevBtn.addEventListener('click', () => { idx--; syncGallery(); });
    nextBtn.addEventListener('click', () => { idx++; syncGallery(); });
    thumbs.forEach((th, i) => th.addEventListener('click', () => { idx = i; syncGallery(); }));
    syncGallery();

    const controls = el('div', {
      class: 'row between',
      style: 'margin-top:8px;align-items:center;gap:6px;'
    }, prevBtn, counter, nextBtn);

    const thumbStrip = el('div', {
      class: 'row',
      style: 'margin-top:8px;gap:6px;flex-wrap:wrap;'
    }, ...thumbs);

    return el('div', { style: 'margin-bottom:8px;' }, mainImg, controls, thumbStrip);
  }

  function cleanHeaderAndTabs() {
    const subtitle = $('.brand-subtitle, .header-subtitle, .hero-subtitle');
    if (subtitle) subtitle.remove();

    document.querySelectorAll('header p, .site-header p, .topbar p').forEach((p) => {
      const txt = p.textContent || '';
      if (txt.includes('منصة التواصل') || txt.includes('وضع الزائر') || txt.includes('وضع الأدمن')) {
        p.remove();
      }
    });

    const diwanTab = document.querySelector('[data-tab="diwan"]');
    if (diwanTab) {
      const txt = (diwanTab.textContent || '').replace(/[^\u0600-\u06FF\s]/g, '').trim();
      if (txt) diwanTab.textContent = txt;
    }

    const homeTab = document.querySelector('[data-tab="home"]');
    if (homeTab) {
      const txt = (homeTab.textContent || '').replace(/[^\u0600-\u06FF\s]/g, '').trim();
      if (txt) homeTab.textContent = txt;
    }
  }

  function ensureYouthSubTabsLayout() {
    const pane = $('#pane-youth');
    if (!pane) return;

    const ideaForm = $('#ideaForm');
    const youthGrid = $('#youthGrid');
    const volForm = $('#volForm');
    if (!ideaForm || !youthGrid || !volForm) return;

    const ideaCard = ideaForm.closest('.card') || ideaForm;
    const volCard = volForm.closest('.card') || volForm;

    const oldPhone = $('#volPhone');
    if (oldPhone) {
      const oldWrap = oldPhone.closest('label, .field, .form-group') || oldPhone;
      oldWrap.remove();
    }

    const phoneInput = el('input', {
      id: 'volPhone',
      name: 'phone',
      type: 'tel',
      required: true,
      placeholder: 'مثال: 0790000000'
    });
    const phoneLabel = el('label', { class: 'field', style: 'display:block;margin:10px 0 6px;' },
      el('span', { text: 'رقم الهاتف' }),
      phoneInput
    );

    const volFieldEl = $('#volField');
    if (volFieldEl) {
      const fieldWrap = volFieldEl.closest('label, .field, .form-group');
      if (fieldWrap && fieldWrap.parentElement === volForm) {
        fieldWrap.insertAdjacentElement('beforebegin', phoneLabel);
      } else {
        const prevLabel = volFieldEl.previousElementSibling;
        if (prevLabel && prevLabel.tagName === 'LABEL') {
          prevLabel.insertAdjacentElement('beforebegin', phoneLabel);
        } else {
          volFieldEl.insertAdjacentElement('beforebegin', phoneLabel);
        }
      }
    } else {
      volForm.prepend(phoneLabel);
    }

    let nav = $('#youthSubTabs');
    if (!nav) {
      const btnIdeas = el('button', {
        type: 'button',
        class: 'pill-btn active',
        dataset: { ytab: 'ideas' },
        text: 'اقتراح الأفكار والتصويت'
      });
      const btnVol = el('button', {
        type: 'button',
        class: 'pill-btn',
        dataset: { ytab: 'volunteer' },
        text: 'الانضمام كمتطوع'
      });
      nav = el('div', {
        id: 'youthSubTabs',
        class: 'row',
        style: 'gap:8px;margin-bottom:12px;flex-wrap:wrap;'
      }, btnIdeas, btnVol);

      nav.addEventListener('click', (e) => {
        const b = e.target.closest('[data-ytab]');
        if (!b) return;
        switchYouthSubTab(b.dataset.ytab);
      });

      pane.prepend(nav);
    }

    let ideasSection = $('#youthIdeasSection');
    if (!ideasSection) {
      ideasSection = el('div', { id: 'youthIdeasSection' });
      nav.insertAdjacentElement('afterend', ideasSection);
      ideasSection.append(ideaCard, youthGrid);
    }

    let volSection = $('#youthVolSection');
    if (!volSection) {
      volSection = el('div', { id: 'youthVolSection' });
      ideasSection.insertAdjacentElement('afterend', volSection);
      volSection.append(volCard);
    }

    switchYouthSubTab(state.youthSubTab);
  }

  function switchYouthSubTab(subTab) {
    state.youthSubTab = subTab === 'volunteer' ? 'volunteer' : 'ideas';
    const ideasSection = $('#youthIdeasSection');
    const volSection = $('#youthVolSection');
    if (ideasSection) ideasSection.hidden = state.youthSubTab !== 'ideas';
    if (volSection) volSection.hidden = state.youthSubTab !== 'volunteer';

    document.querySelectorAll('#youthSubTabs [data-ytab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.ytab === state.youthSubTab);
      b.classList.toggle('btn-bronze', b.dataset.ytab === state.youthSubTab);
      b.classList.toggle('btn-outline', b.dataset.ytab !== state.youthSubTab);
    });
  }

  function syncArchiveFormFields() {
    const kind = $('#fKind')?.value || 'IMG';
    const isYtKind = kind === 'VID' || kind === 'TV';
    if ($('#grpVid')) $('#grpVid').hidden = !isYtKind;
    if ($('#grpImg')) $('#grpImg').hidden = kind === 'VID';
  }

  function buildYouTubePlayer(ytId, title) {
    const wrap = el('div', {
      style: 'position:relative;width:100%;aspect-ratio:16/9;border-radius:10px;overflow:hidden;background:#000;margin-bottom:6px;'
    });
    const iframe = el('iframe', {
      src: 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(ytId) + '?rel=0',
      title: title || 'مشغل فيديو يوتيوب',
      loading: 'lazy',
      allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share',
      allowfullscreen: true,
      referrerpolicy: 'strict-origin-when-cross-origin',
      style: 'position:absolute;inset:0;width:100%;height:100%;border:0;'
    });
    wrap.append(iframe);

    const fallbackLink = el('a', {
      href: 'https://www.youtube.com/watch?v=' + encodeURIComponent(ytId),
      target: '_blank',
      rel: 'noopener noreferrer',
      class: 'muted',
      style: 'display:inline-block;font-size:0.85em;margin-bottom:6px;',
      text: 'فتح في يوتيوب إذا لم يعمل المشغل'
    });

    return el('div', {}, wrap, fallbackLink);
  }

  function ensureManualYouthCounterUi(currentCount) {
    const pane = $('#pane-youth');
    if (!pane) return;
    let box = $('#adminManualYouthBox');
    if (!box) {
      box = el('div', { id: 'adminManualYouthBox', class: 'card row', style: 'gap:8px;align-items:center;flex-wrap:wrap;' });
      const grid = $('#youthGrid');
      if (grid && grid.parentNode === pane) pane.insertBefore(box, grid);
      else pane.prepend(box);
    }
    if (!state.token) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const input = el('input', {
      id: 'manualYouthCountInput',
      type: 'number',
      min: '0',
      value: String(Number.isFinite(currentCount) && !Number.isNaN(currentCount) ? currentCount : 0),
      style: 'width:100px;'
    });
    const btn = el('button', {
      type: 'button',
      class: 'btn-bronze',
      text: 'حفظ عدد المبادرات يدوياً'
    });
    btn.addEventListener('click', async () => {
      const count = Number(input.value);
      if (!Number.isInteger(count) || count < 0) {
        toast('أدخل رقماً صحيحاً غير سالب.');
        return;
      }
      try {
        await api('/api/admin/youth/initiatives-count', {
          method: 'PUT',
          auth: true,
          body: { count }
        });
      } catch { /* fallback محلي */ }
      state.manualInitiativesCount = count;
      localStorage.setItem('diwan_manual_youth_count', String(count));
      $('#stYouth').textContent = String(count);
      toast('تم تحديث عداد المبادرات يدوياً: ' + count);
    });
    box.replaceChildren(
      el('strong', { text: 'عداد المبادرات (إدخال يدوي للأدمن):' }),
      input,
      btn
    );
  }

  async function loadStats() {
    try {
      const s = await api('/api/stats');
      $('#stArchive').textContent = s.archive ?? 0;
      $('#stDevices').textContent = s.availableDevices ?? 0;
      $('#homeDevCount').textContent = s.availableDevices ?? 0;
      $('#stPros').textContent = s.professionals ?? 0;
      $('#stAnn').textContent = s.announcements ?? 0;
      const manualVal = Number.isFinite(state.manualInitiativesCount) && !Number.isNaN(state.manualInitiativesCount)
        ? state.manualInitiativesCount
        : (s.manualYouthInitiatives ?? s.youthInitiatives ?? 0);
      $('#stYouth').textContent = manualVal;
      $('#notifBadge').textContent = s.unreadNotifications ?? 0;
    } catch { /* تجاهل */ }
  }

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
    else if (state.tab === 'youth') { ensureYouthSubTabsLayout(); loadYouth(); }
    else { loadStats(); }
  }

  function navigateToNotificationTarget(notif) {
    if (!notif) return;
    const rawTab = notif.target_tab || notif.targetTab || notif.tab || notif.section || '';
    const tabMap = {
      devices: 'devices',
      bookings: 'devices',
      youth: 'youth',
      'youth-initiatives': 'youth',
      volunteers: 'youth',
      professionals: 'professionals',
      diwan: 'diwan',
      announcements: 'diwan',
      archive: 'archive'
    };
    const targetTab = tabMap[rawTab] || (PANES.includes(rawTab) ? rawTab : 'home');
    const domId = notif.target_dom_id || notif.targetDomId || notif.domId || '';
    const refCode = notif.ref_code || notif.refCode || '';

    const dlg = $('#notifDlg');
    if (dlg?.open) dlg.close();

    switchTab(targetTab);

    setTimeout(() => {
      let target = domId ? document.getElementById(domId) : null;
      if (!target && refCode) {
        const refBtn = Array.from(document.querySelectorAll('.ref')).find((b) => b.textContent.trim() === refCode);
        target = refBtn?.closest('.card') || null;
      }
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const prevOutline = target.style.outline;
        target.style.outline = '3px solid #8b5e34';
        target.style.transition = 'outline 0.25s ease';
        setTimeout(() => { target.style.outline = prevOutline; }, 2600);
      }
    }, 280);
  }

  document.querySelector('.nav-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) switchTab(b.dataset.tab);
  });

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

  async function loadAnnouncements() {
    $('#annStatus').textContent = 'جارٍ التحميل…';
    try {
      const { items = [] } = await api('/api/announcements');
      $('#annStatus').textContent = items.length ? items.length + ' منشور/إعلان' : 'لا توجد مناسبات أو إعلانات حاليًا.';
      $('#annGrid').replaceChildren(...items.map((it) => el('article', { class: 'card', id: 'ann-card-' + it.id },
        it.image_url ? el('img', { src: cld(it.image_url, 600), alt: it.title, loading: 'lazy' }) : null,
        el('div', { class: 'row between' },
          el('span', { class: 'badge', text: it.event_date || 'إعلان' }),
          el('button', { class: 'ref', type: 'button', dataset: { act: 'copy', ref: it.ref_code }, text: it.ref_code })),
        el('h3', { text: it.title }),
        it.body ? renderRichText(it.body, { collapsible: true }) : null,
        el('div', { class: 'muted', text: 'النشر: ' + fmtDate(it.created_at) }),
        state.token ? el('button', {
          class: 'btn-outline', type: 'button',
          dataset: { act: 'del', type: 'announcements', id: it.id, ref: it.ref_code },
          text: 'حذف'
        }) : null
      )));
    } catch (e) { $('#annStatus').textContent = e.message; }
  }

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
        return el('article', { class: 'card', id: 'device-card-' + it.id },
          it.image_url ? el('img', { src: cld(it.image_url, 600), alt: it.device_name, loading: 'lazy' }) : null,
          el('div', { class: 'row between' },
            el('span', { class: 'badge', text: availText }),
            el('button', { class: 'ref', type: 'button', dataset: { act: 'copy', ref: it.ref_code }, text: it.ref_code })),
          el('h3', { text: it.device_name }),
          el('div', { class: 'muted', text: [it.category, it.location_note].filter(Boolean).join(' • ') }),
          it.notes ? renderRichText(it.notes, { collapsible: true }) : null,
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
    } catch (e) { $('#devStatus').textContent = e.message; }
  }

  for (const id of ['#devQ', '#devCat', '#devAvail']) {
    $(id).addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadDevices, 200); });
    $(id).addEventListener('change', loadDevices);
  }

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
      $('#proGrid').replaceChildren(...items.map((it) => el('article', { class: 'card', id: 'pro-card-' + it.id },
        el('div', { class: 'row between' },
          el('span', { class: 'badge', text: it.service_type === 'home_business' ? 'مشروع بيتي' : 'مهني' }),
          el('button', { class: 'ref', type: 'button', dataset: { act: 'copy', ref: it.ref_code }, text: it.ref_code })),
        el('h3', { text: it.full_name }),
        el('div', { class: 'muted', text: [it.specialty, it.area_note].filter(Boolean).join(' • ') }),
        it.description ? renderRichText(it.description, { collapsible: true }) : null,
        it.contact_info ? el('div', { class: 'muted', text: 'التواصل: ' + it.contact_info }) : null,
        state.token ? el('button', {
          class: 'btn-outline', type: 'button',
          dataset: { act: 'del', type: 'professionals', id: it.id, ref: it.ref_code },
          text: 'حذف'
        }) : null
      )));
    } catch (e) { $('#proStatus').textContent = e.message; }
  }

  for (const id of ['#proQ', '#proType']) {
    $(id).addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadProfessionals, 200); });
    $(id).addEventListener('change', loadProfessionals);
  }

  async function loadYouth() {
    ensureYouthSubTabsLayout();
    try {
      const res = await api('/api/youth-initiatives');
      const items = res.items || [];
      const manualCount = res.manualInitiativesCount ?? state.manualInitiativesCount;
      if (Number.isFinite(manualCount) && !Number.isNaN(manualCount)) {
        state.manualInitiativesCount = Number(manualCount);
        $('#stYouth').textContent = String(state.manualInitiativesCount);
      } else {
        $('#stYouth').textContent = String(items.length);
      }
      ensureManualYouthCounterUi(state.manualInitiativesCount);

      $('#youthGrid').replaceChildren(...items.map((it) => {
        const key = String(it.id);
        const localEndorse = state.endorsements[key];
        const serverEndorsers = Array.isArray(it.endorsements) ? it.endorsements : [];
        const endorsers = serverEndorsers.length ? serverEndorsers : [];
        const endorsed = Boolean(localEndorse);
        const proposer = it.proposer_name || it.member_name || 'غير محدد';
        const votesCount = Math.max(Number(it.votes || 0), endorsers.length);

        return el('article', { class: 'card', id: 'youth-idea-' + it.id },
          el('div', { class: 'row between' },
            el('span', { class: 'badge', text: it.ref_code || 'مبادرة' }),
            el('span', { class: 'badge', text: 'عدد التصويتات: ' + votesCount })),
          el('h3', { text: it.title }),
          el('div', { class: 'muted', text: 'المقترِح: ' + proposer }),
          it.summary ? renderRichText(it.summary, { collapsible: true }) : null,
          el('div', { class: 'muted', text: 'المؤيِّدون (بالاسم الثلاثي أو الرباعي):' },
            el('ul', { style: 'margin:4px 0 8px 18px;' },
              ...(endorsers.length
                ? endorsers.map((e) => el('li', { text: e.supporter_name || e.name || 'مؤيّد' }))
                : [el('li', { text: 'لا يوجد مؤيِّدون مسجّلون بعد.' })])
            )
          ),
          el('div', { class: 'row' },
            el('button', {
              class: endorsed ? 'btn-bronze' : 'btn-outline',
              type: 'button',
              dataset: { act: 'endorse', id: it.id },
              text: endorsed ? '✓ مؤيّد (إلغاء)' : '👍 تأييد (الاسم الثلاثي أو الرباعي)'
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
    const proposerName = ($('#yProposerName')?.value || state.memberName || '').trim().replace(/\s+/g, ' ');
    if (!isTriOrQuadName(proposerName)) {
      toast('يرجى إدخال الاسم الثلاثي أو الرباعي للمقترِح.');
      return;
    }
    try {
      const rec = await api('/api/youth-initiatives', {
        method: 'POST',
        body: {
          title: $('#yTitle').value.trim(),
          summary: $('#ySummary').value.trim(),
          member_name: proposerName,
          proposer_name: proposerName
        }
      });
      state.memberName = proposerName;
      localStorage.setItem('diwan_member_name', proposerName);
      $('#ideaForm').reset();
      $('#yProposerName').value = proposerName;
      toast('تم إرسال الفكرة وإشعار الأدمن: ' + (rec.ref_code || ''));
      loadStats();
      loadYouth();
    } catch (ex) { toast(ex.message); }
  });

  $('#volForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fullName = $('#volName').value.trim().replace(/\s+/g, ' ');
    const phone = ($('#volPhone')?.value || '').trim();
    if (!isTriOrQuadName(fullName)) {
      toast('يرجى إدخال الاسم الثلاثي أو الرباعي.');
      return;
    }
    if (!phone) {
      toast('يرجى إدخال رقم الهاتف.');
      return;
    }
    try {
      await api('/api/volunteers', {
        method: 'POST',
        body: {
          full_name: fullName,
          phone,
          field: $('#volField').value.trim(),
          skills: $('#volSkills').value.trim()
        }
      });
      $('#volForm').reset();
      toast('تم إرسال طلب التطوع إلى الأدمن.');
      loadStats();
    } catch (ex) { toast(ex.message); }
  });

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
        const urls = Array.isArray(it.image_urls) ? it.image_urls : [];
        const hasYt = YT_ID.test(it.youtube_id || '');
        const galleryEl = urls.length ? buildArchiveGallery(urls, it.title, it.id) : null;
        const ytPlayerEl = hasYt ? buildYouTubePlayer(it.youtube_id, it.title) : null;

        return el('article', { class: 'card', id: 'archive-card-' + it.id },
          ytPlayerEl,
          galleryEl,
          el('div', { class: 'row between' },
            el('span', { class: 'badge', text: it.kind || 'أرشيف' }),
            el('button', { class: 'ref', type: 'button', dataset: { act: 'copy', ref: it.ref_code }, text: it.ref_code })),
          el('h3', {
            style: 'cursor:pointer;',
            dataset: { act: 'detail', id: it.id },
            text: it.title
          }),
          el('div', { class: 'muted', text: [it.topic, it.era, it.item_date].filter(Boolean).join(' • ') }),
          it.description ? renderRichText(it.description, { collapsible: true }) : null,
          el('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-top:8px;' },
            el('button', {
              class: 'btn-bronze', type: 'button',
              dataset: { act: 'detail', id: it.id },
              text: 'فتح البطاقة منفصلة'
            }),
            state.token ? el('button', {
              class: 'btn-outline', type: 'button',
              dataset: { act: 'edit', id: it.id },
              text: 'تعديل'
            }) : null,
            state.token ? el('button', {
              class: 'btn-outline', type: 'button',
              dataset: { act: 'del', type: 'archive', id: it.id, ref: it.ref_code },
              text: 'حذف'
            }) : null
          )
        );
      }));
      const nav = $('#pager');
      if (data.totalPages <= 1) { nav.replaceChildren(); return; }
      const btns = [];
      for (let p = 1; p <= data.totalPages; p++) {
        btns.push(el('button', { class: p === data.page ? 'btn-bronze' : 'btn-outline', type: 'button', dataset: { page: p }, text: String(p) }));
      }
      nav.replaceChildren(...btns);
    } catch (e) { if (id === reqId) $('#status').textContent = e.message; }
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

  for (const sel of ['#grid', '#devGrid', '#proGrid', '#youthGrid', '#annGrid']) {
    $(sel).addEventListener('click', async (e) => {
      const t = e.target.closest('[data-act]');
      if (!t) return;
      const { act } = t.dataset;
      if (act === 'copy') copyText(t.dataset.ref, 'المرجع');
      else if (act === 'detail') {
        const it = state.items.find((x) => String(x.id) === t.dataset.id);
        openItemDetail(it || t.dataset.id);
      } else if (act === 'edit') {
        const it = state.items.find((x) => String(x.id) === t.dataset.id);
        if (it) openEditArchive(it);
      } else if (act === 'zoom') {
        const it = state.items.find((x) => String(x.id) === t.dataset.id);
        if (it?.image_urls?.length) openLightbox(it.image_urls, 0);
      } else if (act === 'endorse') {
        const key = String(t.dataset.id);
        const already = Boolean(state.endorsements[key]);
        if (already) {
          const prevName = state.endorsements[key]?.supporter_name || state.memberName || '';
          delete state.endorsements[key];
          saveJson('diwan_endorse_v1', state.endorsements);
          await api('/api/youth-initiatives/' + encodeURIComponent(key) + '/vote', {
            method: 'POST', body: { delta: -1, supporter_name: prevName, voter_fingerprint: state.voterFp }
          }).catch(() => {});
          loadYouth();
          return;
        }
        const supporterName = (prompt('توضيح هوية المؤيِّد — أدخل الاسم الثلاثي أو الرباعي:', state.memberName || '') || '').trim().replace(/\s+/g, ' ');
        if (!isTriOrQuadName(supporterName)) {
          toast('يرجى إدخال الاسم الثلاثي أو الرباعي لتوضيح هوية المؤيِّد.');
          return;
        }
        try {
          await api('/api/youth-initiatives/' + encodeURIComponent(key) + '/endorse', {
            method: 'POST',
            body: { supporterName, voterFingerprint: state.voterFp }
          });
          state.endorsements[key] = { supporter_name: supporterName };
          saveJson('diwan_endorse_v1', state.endorsements);
          toast('تم تسجيل تأييدك.');
          loadYouth();
        } catch (ex) {
          toast(ex.message);
          loadYouth();
        }
      } else if (act === 'reserve') {
        if (!state.memberName || !isTriOrQuadName(state.memberName)) {
          toast('أدخل الاسم الثلاثي أو الرباعي أولاً لحجز الجهاز.');
          $('#memberErr').textContent = '';
          $('#memberDlg').showModal();
          return;
        }
        try {
          await api('/api/devices/' + encodeURIComponent(t.dataset.id) + '/reserve', {
            method: 'POST', body: { member_name: state.memberName }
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
          if (state.detailItem && String(state.detailItem.id) === String(t.dataset.id)) closeDetailView();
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

  function syncUI() {
    cleanHeaderAndTabs();
    const isAdmin = Boolean(state.token);
    const hasMember = Boolean(state.memberName);
    if ($('#memberMode')) {
      $('#memberMode').textContent = isAdmin
        ? 'وضع الأدمن (' + (state.adminUser || 'admin') + ')'
        : (hasMember ? 'أهلاً، ' + state.memberName : '');
      $('#memberMode').hidden = !isAdmin && !hasMember;
    }
    $('#logoutBtn').hidden = !isAdmin;
    $('#notifBtn').hidden = !isAdmin;
    $('#openAnnBtn').hidden = !isAdmin;
    $('#openDevBtn').hidden = !isAdmin;
    $('#openProBtn').hidden = !isAdmin;
    $('#memberBtn').hidden = hasMember || isAdmin;
    $('#memberLogoutBtn').hidden = !hasMember || isAdmin;
    if (hasMember && !$('#volName').value) $('#volName').value = state.memberName;
    if (hasMember && !$('#yProposerName').value) $('#yProposerName').value = state.memberName;
    ensureYouthSubTabsLayout();
    ensureManualYouthCounterUi(state.manualInitiativesCount);
    switchTab(state.tab);
  }

  $('#memberBtn').addEventListener('click', () => {
    $('#memberErr').textContent = '';
    $('#memName').value = state.memberName || '';
    $('#memberDlg').showModal();
  });

  $('#memberLogoutBtn').addEventListener('click', () => {
    state.memberName = '';
    localStorage.removeItem('diwan_member_name');
    $('#memberErr').textContent = '';
    $('#memName').value = '';
    $('#memberDlg').showModal();
  });

  $('#memberForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fullName = $('#memName').value.trim().replace(/\s+/g, ' ');
    if (!isTriOrQuadName(fullName)) {
      $('#memberErr').textContent = 'يرجى إدخال الاسم الثلاثي أو الرباعي (3 إلى 5 كلمات).';
      return;
    }
    $('#memberErr').textContent = '';
    await api('/api/members/identify', { method: 'POST', body: { full_name: fullName } }).catch(() => {});
    state.memberName = fullName;
    localStorage.setItem('diwan_member_name', fullName);
    $('#memberDlg').close();
    toast('تم اعتماد الاسم: ' + fullName);
    syncUI();
  });

  $('#togglePassBtn').addEventListener('click', () => {
    const inp = $('#tokenInput');
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    $('#togglePassBtn').textContent = show ? '🙈' : '👁️';
  });

  $('#adminBtn').addEventListener('click', () => {
    $('#loginErr').textContent = '';
    $('#adminUserInput').value = state.adminUser || '';
    $('#tokenInput').value = '';
    $('#tokenInput').type = 'password';
    $('#togglePassBtn').textContent = '👁️';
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
    const btn = $('#loginSubmitBtn');
    const username = $('#adminUserInput').value.trim();
    const password = $('#tokenInput').value.trim();
    if (!username || !password) {
      $('#loginErr').textContent = 'يرجى إدخال اسم المستخدم وكلمة السر.';
      return;
    }
    btn.disabled = true;
    $('#loginErr').textContent = 'جارٍ التحقق…';
    try {
      const r = await api('/api/admin/login', {
        method: 'POST',
        body: { username, password, token: password }
      });
      state.token = r.token;
      state.adminUser = r.username;
      sessionStorage.setItem('diwan_admin', r.token);
      sessionStorage.setItem('diwan_admin_user', r.username);
      $('#loginErr').textContent = '';
      $('#loginDlg').close();
      toast('تم الدخول كأدمن.');
      await loadStats();
      syncUI();
    } catch (ex) {
      $('#loginErr').textContent = ex.message || 'تعذّر تسجيل الدخول.';
    } finally {
      btn.disabled = false;
    }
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
      $('#notifList').replaceChildren(...items.map((n) => {
        const card = el('div', { class: 'card', style: 'cursor:pointer;' },
          el('div', { class: 'row between' },
            el('strong', { text: n.title }),
            el('span', { class: 'badge', text: n.is_read ? 'مقروء' : 'جديد' })),
          el('p', { text: n.details }),
          el('div', { class: 'muted', text: fmtDate(n.created_at) })
        );
        card.addEventListener('click', () => navigateToNotificationTarget(n));
        return card;
      }));
    } catch (ex) { $('#notifList').replaceChildren(el('p', { class: 'err', text: ex.message })); }
  });

  $('#markReadBtn').addEventListener('click', async () => {
    await api('/api/admin/notifications/read-all', { method: 'POST', auth: true }).catch(() => {});
    loadStats();
    $('#notifBtn').click();
  });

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

  $('#addBtn').addEventListener('click', () => {
    if (state.tab === 'devices') { state.devImgUrl = ''; $('#devForm').reset(); $('#dUpStatus').textContent = ''; $('#devErr').textContent = ''; $('#devDlg').showModal(); return; }
    if (state.tab === 'professionals') { $('#proForm').reset(); $('#proErr').textContent = ''; $('#proDlg').showModal(); return; }
    if (state.tab === 'diwan') { state.annImgUrl = ''; $('#annForm').reset(); $('#aUpStatus').textContent = ''; $('#annErr').textContent = ''; $('#annDlg').showModal(); return; }
    state.images = [];
    $('#addForm').reset();
    $('#upList').replaceChildren();
    $('#addErr').textContent = '';
    syncArchiveFormFields();
    $('#addDlg').showModal();
  });

  $('#openAnnBtn').addEventListener('click', () => { state.annImgUrl = ''; $('#annForm').reset(); $('#aUpStatus').textContent = ''; $('#annErr').textContent = ''; $('#annDlg').showModal(); });
  $('#openDevBtn').addEventListener('click', () => { state.devImgUrl = ''; $('#devForm').reset(); $('#dUpStatus').textContent = ''; $('#devErr').textContent = ''; $('#devDlg').showModal(); });
  $('#openProBtn').addEventListener('click', () => { $('#proForm').reset(); $('#proErr').textContent = ''; $('#proDlg').showModal(); });
  $('#fKind').addEventListener('change', syncArchiveFormFields);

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
    const ytVal = ($('#fYt')?.value || '').trim();
    if (kind === 'VID' || kind === 'TV') {
      if (ytVal) body.youtube_url = ytVal;
    }
    if (state.images.length) body.image_urls = state.images;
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

    const initialItem = new URLSearchParams(window.location.search).get('item');
    if (initialItem) {
      switchTab('archive');
      openItemDetail(initialItem);
    }
  })();
})();
