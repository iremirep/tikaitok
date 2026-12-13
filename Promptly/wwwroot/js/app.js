'use strict';

/* =====================================================================
   Promptly - ön yüz (saf JavaScript, derleme gerektirmez)
   Bölümler: yardımcılar, API, akış, yorumlar, giriş, yükleme, profil, yönlendirme
   ===================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const TOOLS = ['Sora', 'Veo', 'Runway', 'Kling', 'Pika', 'Luma', 'Hailuo', 'Wan', 'Diğer'];
const MAX_MB = 250;
const PAGE_SIZE = 8;

const state = {
  me: null,          // { id, username } ya da null
  muted: true,       // tarayıcılar sesli otomatik oynatmaya izin vermez, sessiz başlıyoruz
  sort: 'new',       // 'new' | 'top'
  activeId: null,
  feed: newFeed(null),
};

function newFeed(key) {
  return { key, offset: 0, loading: false, done: false, seen: new Set(), count: 0 };
}

/* ------------------------------ yardımcılar ------------------------------ */

function el(tag, props, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return n;
}

// Sadece bu dosyadaki sabit SVG metinleri innerHTML ile eklenir (kullanıcı verisi asla).
const ICONS = {
  heart: '<path d="M12 20.5s-7.8-4.7-9.6-9.6C1.2 7.5 3.2 4.5 6.5 4.5c2 0 3.6 1 5.5 3.1 1.9-2.1 3.5-3.1 5.5-3.1 3.3 0 5.3 3 4.1 6.4-1.8 4.9-9.6 9.6-9.6 9.6z"/>',
  comment: '<path d="M21 11.5a8.5 8.5 0 0 1-12.2 7.6L3 20.5l1.5-5.2A8.5 8.5 0 1 1 21 11.5z"/>',
  share: '<path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
  volume: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"/>',
  muted: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 9.5l4.5 5M21.5 9.5l-4.5 5"/>',
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
};

function icon(name) {
  const s = document.createElement('span');
  s.className = 'ico';
  s.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + '</svg>';
  return s;
}

function fmtDur(sec) {
  if (!isFinite(sec) || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m + ':' + String(s).padStart(2, '0');
}

function timeAgo(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const s = (Date.now() - d.getTime()) / 1000;
  if (s < 60) return 'az önce';
  if (s < 3600) return Math.floor(s / 60) + ' dk';
  if (s < 86400) return Math.floor(s / 3600) + ' sa';
  if (s < 86400 * 7) return Math.floor(s / 86400) + ' gün';
  return d.toLocaleDateString('tr-TR');
}

let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ---------------------------------- API ---------------------------------- */

async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (typeof opts.body === 'string') headers['Content-Type'] = 'application/json';
  const res = await fetch('/api' + path, { credentials: 'same-origin', ...opts, headers });
  let data = null;
  try { data = await res.json(); } catch { /* boş cevap */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || 'Bir şeyler ters gitti. Tekrar dene.');
    err.status = res.status;
    throw err;
  }
  return data;
}
const post = (path, body) => api(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

/* ------------------------------ görünüm geçişi ------------------------------ */

function showView(name) {
  document.body.dataset.view = name;
  $('#feed').hidden = name !== 'feed';
  $('#page').hidden = name !== 'page';
}

function setNav(active) {
  for (const a of $$('#nav a')) {
    if (a.dataset.nav === active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

function renderNav() {
  const feed = $('#navFeed'), up = $('#navUpload'), me = $('#navMe');
  feed.replaceChildren(icon('home'), el('span', { text: 'Akış' }));
  up.replaceChildren(icon('plus'), el('span', { text: 'Yükle' }));
  me.replaceChildren(icon('user'), el('span', { text: state.me ? 'Profil' : 'Giriş' }));
}

function renderMute() {
  const b = $('#muteBtn');
  b.replaceChildren(icon(state.muted ? 'muted' : 'volume'));
  b.setAttribute('aria-label', state.muted ? 'Sesi aç' : 'Sesi kapat');
}

function setMuted(m) {
  state.muted = m;
  for (const v of $$('#feed video')) v.muted = m;
  renderMute();
}

/* ----------------------------------- akış ----------------------------------- */

let activeObs = null;
let nearObs = null;

function setupObservers() {
  if (activeObs) activeObs.disconnect();
  if (nearObs) nearObs.disconnect();
  const root = $('#feed');

  // Ekrana yaklaşan videoların dosyasını önceden bağla
  nearObs = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) ensureSrc(e.target.querySelector('video'));
  }, { root, rootMargin: '150% 0px' });

  // Ekranın çoğunu kaplayan video oynar, diğerleri durur
  activeObs = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) setActive(e.target);
      else e.target.querySelector('video').pause();
    }
  }, { root, threshold: 0.65 });
}

function ensureSrc(video) {
  if (video && !video.getAttribute('src') && video.dataset.src) {
    video.preload = 'metadata';
    video.src = video.dataset.src;
  }
}

function setActive(card) {
  const video = card.querySelector('video');
  ensureSrc(video);
  video.muted = state.muted;
  state.activeId = Number(card.dataset.id);
  const p = video.play();
  if (p && p.catch) {
    p.catch(() => {
      // Sesli oynatmaya izin verilmediyse sessize dönüp tekrar dene
      if (!video.muted) {
        setMuted(true);
        video.play().catch(() => {});
      }
    });
  }
  const cards = $('#feed').children;
  if ([...cards].indexOf(card) >= cards.length - 3) loadMore();
}

async function showFeed(startId) {
  showView('feed');
  const key = state.sort + ':' + (startId || '');
  // Aynı akışa geri dönüyorsak olduğu gibi bırak: gözlemci görünür videoyu yeniden oynatır.
  if (state.feed.key === key) return;

  const f = newFeed(key);
  state.feed = f;
  const feed = $('#feed');
  feed.replaceChildren();
  setupObservers();

  if (startId) {
    try {
      const v = await api('/videos/' + startId);
      if (state.feed !== f) return;
      addCard(v);
    } catch (e) {
      toast(e.message);
    }
  }
  await loadMore();
}

async function loadMore() {
  const f = state.feed;
  if (f.loading || f.done) return;
  f.loading = true;
  try {
    const list = await api('/videos?sort=' + state.sort + '&offset=' + f.offset + '&limit=' + PAGE_SIZE);
    if (state.feed !== f) return;
    f.offset += list.length;
    if (list.length < PAGE_SIZE) f.done = true;
    for (const v of list) if (!f.seen.has(v.id)) addCard(v);
    if (f.count === 0) renderEmptyFeed();
  } catch (e) {
    toast(e.message);
  } finally {
    f.loading = false;
  }
}

function renderEmptyFeed() {
  $('#feed').replaceChildren(
    el('div', { class: 'empty' },
      el('h2', { text: 'Henüz video yok' }),
      el('p', { text: 'İlk yapay zekâ videosunu sen yükle.' }),
      el('a', { class: 'btn', href: '#/upload', text: 'Video yükle' })
    )
  );
}

function likeButton(v) {
  const count = el('span', { text: String(v.likes) });
  const btn = el('button', { class: v.liked ? 'liked' : '', 'aria-label': 'Beğen' }, icon('heart'), count);
  btn._count = count;
  return btn;
}

function updateLikeUI(card, v) {
  const btn = $('.btn-like', card);
  btn.classList.toggle('liked', v.liked);
  btn._count.textContent = String(v.likes);
}

async function toggleLike(v, card, onlyAdd) {
  if (!requireAuth()) return;
  if (onlyAdd && v.liked) return;
  try {
    const r = await post('/videos/' + v.id + '/like');
    v.liked = r.liked;
    v.likes = r.likes;
    updateLikeUI(card, v);
  } catch (e) {
    toast(e.message);
  }
}

function addCard(v) {
  const f = state.feed;
  f.seen.add(v.id);
  f.count++;
  const feed = $('#feed');
  const empty = $('.empty', feed);
  if (empty) empty.remove();

  const video = el('video', { playsinline: true, loop: true, preload: 'none', 'data-src': v.url });
  video.muted = state.muted;

  const bar = el('i');
  const dur = el('span', { class: 'dur' });
  const mark = el('div', { class: 'pause-mark' });
  mark.innerHTML = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';

  const like = likeButton(v);
  like.classList.add('btn-like');
  like.addEventListener('click', () => toggleLike(v, card, false));

  const commentCount = el('span', { text: String(v.comments) });
  const commentBtn = el('button', { 'aria-label': 'Yorumlar', onclick: () => openComments(v, commentCount) }, icon('comment'), commentCount);
  const shareBtn = el('button', { 'aria-label': 'Bağlantıyı kopyala', onclick: () => share(v) }, icon('share'), el('span', { text: 'Paylaş' }));

  const card = el('article', { class: 'card', 'data-id': v.id },
    video,
    el('div', { class: 'shade' }),
    mark,
    el('div', { class: 'progress' }, bar),
    el('div', { class: 'meta' },
      el('a', { class: 'who', href: '#/u/' + encodeURIComponent(v.username), text: '@' + v.username }),
      el('p', { class: 'title', text: v.title }),
      v.description ? el('p', { class: 'desc', text: v.description }) : null,
      el('div', { class: 'stamp' }, el('span', { class: 'tool', text: v.tool || 'Yapay zekâ' }), dur)
    ),
    el('div', { class: 'rail' }, like, commentBtn, shareBtn)
  );

  video.addEventListener('loadedmetadata', () => {
    dur.textContent = fmtDur(video.duration);
    // Dikey videolar ekranı doldurur, yataylar kırpılmadan ortalanır
    card.dataset.fit = video.videoHeight / video.videoWidth >= 1.4 ? 'cover' : 'contain';
  });
  video.addEventListener('timeupdate', () => {
    if (video.duration) bar.style.width = (video.currentTime / video.duration) * 100 + '%';
  });
  video.addEventListener('play', () => card.classList.remove('paused'));
  video.addEventListener('pause', () => { if (!video.ended) card.classList.add('paused'); });
  video.addEventListener('waiting', () => card.classList.add('buffering'));
  video.addEventListener('playing', () => card.classList.remove('buffering'));
  video.addEventListener('canplay', () => card.classList.remove('buffering'));

  // Tek dokunuş: durdur/oynat. Çift dokunuş: beğen.
  let lastTap = 0;
  let tapTimer = null;
  card.addEventListener('click', (e) => {
    if (e.target.closest('a, button')) return;
    const now = Date.now();
    if (now - lastTap < 300) {
      clearTimeout(tapTimer);
      lastTap = 0;
      burst(card, e);
      toggleLike(v, card, true);
      return;
    }
    lastTap = now;
    tapTimer = setTimeout(() => {
      if (video.paused) video.play().catch(() => {}); else video.pause();
    }, 300);
  });

  feed.append(card);
  activeObs.observe(card);
  nearObs.observe(card);
}

function burst(card, e) {
  const r = card.getBoundingClientRect();
  const b = el('div', { class: 'burst' }, icon('heart'));
  b.style.left = (e.clientX - r.left) + 'px';
  b.style.top = (e.clientY - r.top) + 'px';
  card.append(b);
  setTimeout(() => b.remove(), 800);
}

async function share(v) {
  const url = location.origin + '/#/v/' + v.id;
  try {
    await navigator.clipboard.writeText(url);
    toast('Bağlantı kopyalandı.');
  } catch {
    window.prompt('Bağlantıyı kopyala:', url);
  }
}

/* -------------------------------- panel (sheet) -------------------------------- */

function openSheet(title, body) {
  closeSheet();
  const sheet = el('div', { id: 'sheet', class: 'sheet', onclick: (e) => { if (e.target === sheet) closeSheet(); } },
    el('div', { class: 'panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      el('div', { class: 'panel-head' },
        el('h2', { text: title }),
        el('button', { class: 'icon-btn', 'aria-label': 'Kapat', onclick: closeSheet }, icon('close'))
      ),
      body
    )
  );
  $('#app').append(sheet);
}

function closeSheet() {
  const s = $('#sheet');
  if (s) s.remove();
}

/* ---------------------------------- yorumlar ---------------------------------- */

function commentItem(c) {
  return el('li', null,
    el('b', { text: c.username }),
    el('time', { text: timeAgo(c.createdAt) }),
    el('p', { text: c.text })
  );
}

async function openComments(v, countEl) {
  const list = el('ul', { class: 'comments' });
  const none = el('p', { class: 'muted', text: 'Henüz yorum yok. İlk yorumu sen yaz.' });
  const input = el('input', { type: 'text', maxlength: 300, placeholder: 'Yorum ekle', 'aria-label': 'Yorum' });
  const send = el('button', { class: 'btn small', type: 'submit', text: 'Gönder' });

  const form = el('form', { class: 'comment-form' }, input, send);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!requireAuth()) return;
    const text = input.value.trim();
    if (!text) return;
    send.disabled = true;
    try {
      const c = await post('/videos/' + v.id + '/comments', { text });
      none.remove();
      list.prepend(commentItem(c));
      input.value = '';
      v.comments = c.count;
      countEl.textContent = String(c.count);
    } catch (ex) {
      toast(ex.message);
    } finally {
      send.disabled = false;
    }
  });

  openSheet('Yorumlar', el('div', { class: 'panel-body' }, list, form));
  list.append(none);
  try {
    const items = await api('/videos/' + v.id + '/comments');
    if (items.length) {
      none.remove();
      for (const c of items) list.append(commentItem(c));
    }
  } catch (e) {
    toast(e.message);
  }
}

/* ------------------------------- giriş / kayıt ------------------------------- */

function field(label, input, hint) {
  return el('div', { class: 'field' }, el('label', { text: label }), input, hint ? el('small', { text: hint }) : null);
}

function requireAuth() {
  if (state.me) return true;
  openAuth('login');
  return false;
}

function afterAuthChange() {
  renderNav();
  state.feed = newFeed(null); // akış beğeni durumlarıyla yeniden kurulsun
  route();
}

function openAuth(mode) {
  const isLogin = mode !== 'register';
  const err = el('p', { class: 'err', role: 'alert' });
  const user = el('input', { type: 'text', name: 'username', autocomplete: 'username', maxlength: 20, required: true, autocapitalize: 'none' });
  const pass = el('input', { type: 'password', name: 'password', autocomplete: isLogin ? 'current-password' : 'new-password', required: true });
  const btn = el('button', { class: 'btn', type: 'submit', text: isLogin ? 'Giriş yap' : 'Kayıt ol' });

  const form = el('form', { class: 'form' },
    field('Kullanıcı adı', user, isLogin ? null : '3-20 karakter: harf, rakam, alt çizgi'),
    field('Şifre', pass, isLogin ? null : 'En az 6 karakter'),
    err,
    btn,
    el('button', { type: 'button', class: 'link', text: isLogin ? 'Hesabın yok mu? Kayıt ol' : 'Zaten hesabın var mı? Giriş yap', onclick: () => openAuth(isLogin ? 'register' : 'login') })
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    btn.disabled = true;
    try {
      const r = await post(isLogin ? '/login' : '/register', { username: user.value, password: pass.value });
      state.me = { id: r.id, username: r.username };
      closeSheet();
      toast(isLogin ? 'Hoş geldin, ' + r.username + '.' : 'Hesabın hazır.');
      afterAuthChange();
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      btn.disabled = false;
    }
  });

  openSheet(isLogin ? 'Giriş yap' : 'Kayıt ol', el('div', { class: 'panel-body' }, form));
  user.focus();
}

async function logout() {
  try { await post('/logout'); } catch { /* sorun değil */ }
  state.me = null;
  toast('Çıkış yapıldı.');
  renderNav();
  state.feed = newFeed(null);
  if (location.hash !== '#/' && location.hash !== '') location.hash = '#/'; // hashchange yönlendirir
  else route();
}

/* ----------------------------------- sayfalar ----------------------------------- */

function pageHeader(title) {
  return el('div', { class: 'page-head' },
    el('button', { class: 'icon-btn', 'aria-label': 'Geri', onclick: () => { if (history.length > 1) history.back(); else location.hash = '#/'; } }, icon('back')),
    el('h1', { text: title })
  );
}

function gate(text) {
  return el('div', { class: 'empty' },
    el('h2', { text: 'Giriş yapman gerekiyor' }),
    el('p', { text }),
    el('button', { class: 'btn', text: 'Giriş yap', onclick: () => openAuth('login') })
  );
}

/* ----- yükleme ----- */

function sendUpload(fd, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/videos');
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onload = () => {
      let d = null;
      try { d = JSON.parse(x.responseText); } catch { /* boş */ }
      if (x.status >= 200 && x.status < 300) resolve(d);
      else if (x.status === 401) { reject(new Error('Oturumun kapanmış. Tekrar giriş yap.')); }
      else if (x.status === 413) reject(new Error('Dosya çok büyük (en fazla ' + MAX_MB + ' MB).'));
      else reject(new Error((d && d.error) || 'Yükleme başarısız oldu. Tekrar dene.'));
    };
    x.onerror = () => reject(new Error('Bağlantı hatası. İnternetini kontrol et.'));
    x.send(fd);
  });
}

function showUpload() {
  showView('page');
  const page = $('#page');
  page.replaceChildren(pageHeader('Video yükle'));
  if (!state.me) { page.append(gate('Video yüklemek için önce giriş yap.')); return; }

  let chosen = null;
  let previewUrl = null;

  const fileInput = el('input', { type: 'file', accept: 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v', 'aria-label': 'Video dosyası seç' });
  const drop = el('div', { class: 'drop' },
    el('div', null, el('strong', { text: 'Videoyu seç ya da buraya bırak' }), el('span', { text: 'mp4, webm veya mov, en fazla ' + MAX_MB + ' MB' })),
    fileInput
  );

  function choose(file) {
    if (!file) return;
    if (file.size > MAX_MB * 1024 * 1024) { toast('Dosya çok büyük (en fazla ' + MAX_MB + ' MB).'); return; }
    chosen = file;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    const pv = el('video', { src: previewUrl, muted: true, playsinline: true, controls: true });
    pv.muted = true;
    drop.replaceChildren(pv, fileInput);
    drop.classList.add('has');
    if (!title.value) title.value = file.name.replace(/\.[^.]+$/, '').slice(0, 100);
  }
  fileInput.addEventListener('change', () => choose(fileInput.files[0]));
  for (const ev of ['dragenter', 'dragover']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); });
  for (const ev of ['dragleave', 'drop']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); });
  drop.addEventListener('drop', (e) => choose(e.dataTransfer.files[0]));

  const title = el('input', { type: 'text', maxlength: 100, required: true, placeholder: 'Videona bir ad ver' });
  const desc = el('textarea', { maxlength: 500, placeholder: 'Hangi prompt ile üretildi? Nasıl yaptın?' });
  const tool = el('select', { 'aria-label': 'Üretim aracı' }, TOOLS.map((t) => el('option', { value: t, text: t })));
  const confirm = el('input', { type: 'checkbox' });
  const err = el('p', { class: 'err', role: 'alert' });
  const bar = el('i');
  const barWrap = el('div', { class: 'bar', hidden: true }, bar);
  const submit = el('button', { class: 'btn', type: 'submit', text: 'Yayınla' });

  const form = el('form', { class: 'form' },
    el('div', { class: 'field' }, el('span', { class: 'lab', text: 'Video' }), drop),
    field('Başlık', title),
    field('Açıklama (isteğe bağlı)', desc),
    field('Hangi araçla üretildi?', tool),
    el('label', { class: 'check' }, confirm, el('span', { text: 'Bu video yapay zekâ ile üretildi ve paylaşma hakkına sahibim.' })),
    err,
    barWrap,
    submit
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    if (!chosen) { err.textContent = 'Önce bir video seç.'; return; }
    if (!title.value.trim()) { err.textContent = 'Videoya bir başlık ver.'; return; }
    if (!confirm.checked) { err.textContent = 'Devam etmek için kutuyu işaretle.'; return; }

    const fd = new FormData();
    fd.append('title', title.value.trim());
    fd.append('description', desc.value.trim());
    fd.append('tool', tool.value);
    fd.append('confirm', 'true');
    fd.append('file', chosen);

    submit.disabled = true;
    submit.textContent = 'Yükleniyor';
    barWrap.hidden = false;
    try {
      const r = await sendUpload(fd, (p) => { bar.style.width = Math.round(p * 100) + '%'; });
      toast('Yayınlandı.');
      state.sort = 'new';
      syncTabs();
      state.feed = newFeed(null);
      location.hash = '#/v/' + r.id;
    } catch (ex) {
      err.textContent = ex.message;
      submit.disabled = false;
      submit.textContent = 'Yayınla';
      barWrap.hidden = true;
      bar.style.width = '0';
    }
  });

  page.append(form);
}

/* ----- profil ----- */

async function showProfile(username) {
  showView('page');
  const page = $('#page');
  page.replaceChildren(pageHeader('@' + username));

  let p;
  try {
    p = await api('/users/' + encodeURIComponent(username));
  } catch (e) {
    page.append(el('div', { class: 'empty' }, el('h2', { text: 'Kullanıcı bulunamadı' }), el('p', { text: e.message })));
    return;
  }
  if (document.body.dataset.view !== 'page') return;

  const own = state.me && state.me.username.toLowerCase() === p.username.toLowerCase();
  const grid = el('div', { class: 'grid' });

  page.append(...[
    el('div', { class: 'profile-top' },
      el('div', { class: 'avatar', text: p.username[0].toUpperCase() }),
      el('div', null,
        el('h2', { text: '@' + p.username }),
        el('div', { class: 'stats' },
          el('span', null, el('b', { text: String(p.videoCount) }), ' video'),
          el('span', null, el('b', { text: String(p.totalLikes) }), ' beğeni')
        )
      )
    ),
    own ? el('div', { class: 'actions' },
      el('a', { class: 'btn small', href: '#/upload', text: 'Video yükle' }),
      el('button', { class: 'btn small ghost', text: 'Çıkış yap', onclick: logout })
    ) : null,
    grid
  ].filter(Boolean));

  let offset = 0;
  let more = null;
  async function loadTiles() {
    const items = await api('/videos?user=' + encodeURIComponent(p.username) + '&offset=' + offset + '&limit=30');
    offset += items.length;
    for (const v of items) grid.append(tile(v, own));
    if (more) more.remove();
    if (items.length === 30) {
      more = el('button', { class: 'btn small ghost', text: 'Daha fazla göster', onclick: () => loadTiles().catch((e) => toast(e.message)) });
      page.append(more);
    }
    if (offset === 0) {
      page.append(el('div', { class: 'empty' },
        el('h2', { text: 'Henüz video yok' }),
        own ? el('p', { text: 'İlk yapay zekâ videonu yükle.' }) : null
      ));
    }
  }
  try { await loadTiles(); } catch (e) { toast(e.message); }
}

function tile(v, own) {
  const a = el('a', { class: 'tile', href: '#/v/' + v.id, 'aria-label': v.title },
    el('video', { src: v.url + '#t=0.1', preload: 'metadata', muted: true, playsinline: true }),
    el('span', { class: 'count' }, icon('heart'), String(v.likes))
  );
  if (own) {
    const del = el('button', { class: 'del', 'aria-label': 'Videoyu sil' }, icon('trash'));
    del.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!window.confirm('Bu video silinsin mi? Bu işlem geri alınamaz.')) return;
      try {
        await api('/videos/' + v.id, { method: 'DELETE' });
        a.remove();
        state.feed = newFeed(null);
        toast('Video silindi.');
      } catch (ex) {
        toast(ex.message);
      }
    });
    a.append(del);
  }
  return a;
}

/* --------------------------------- yönlendirme --------------------------------- */

function route() {
  closeSheet();
  const parts = (location.hash.replace(/^#/, '') || '/').split('/').filter(Boolean);
  const head = parts[0] || '';

  if (head === 'upload') { setNav('upload'); showUpload(); return; }
  if (head === 'u' && parts[1]) {
    const name = decodeURIComponent(parts[1]);
    setNav(state.me && state.me.username.toLowerCase() === name.toLowerCase() ? 'u' : '');
    showProfile(name);
    return;
  }
  if (head === 'me') {
    if (state.me) location.replace('#/u/' + encodeURIComponent(state.me.username));
    else { location.replace('#/'); openAuth('login'); }
    return;
  }
  setNav('feed');
  showFeed(head === 'v' ? Number(parts[1]) || 0 : 0);
}

function syncTabs() {
  for (const b of $$('#sortTabs button')) {
    const on = b.dataset.sort === state.sort;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  }
}

/* ------------------------------------ başlangıç ------------------------------------ */

$('#muteBtn').addEventListener('click', () => setMuted(!state.muted));

for (const b of $$('#sortTabs button')) {
  b.addEventListener('click', () => {
    if (state.sort === b.dataset.sort) return;
    state.sort = b.dataset.sort;
    syncTabs();
    if (location.hash !== '#/' && location.hash !== '') location.hash = '#/';
    else route();
  });
}

$('#navMe').addEventListener('click', (e) => {
  if (!state.me) { e.preventDefault(); openAuth('login'); }
});

document.addEventListener('keydown', (e) => {
  if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
  if (e.key === 'Escape') { closeSheet(); return; }
  if ($('#sheet') || document.body.dataset.view !== 'feed') return;
  const feed = $('#feed');
  if (e.key === 'ArrowDown') { e.preventDefault(); feed.scrollBy({ top: feed.clientHeight, behavior: 'smooth' }); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); feed.scrollBy({ top: -feed.clientHeight, behavior: 'smooth' }); }
  else if (e.key === 'm' || e.key === 'M') setMuted(!state.muted);
});

window.addEventListener('hashchange', route);

(async function init() {
  renderNav();
  renderMute();
  syncTabs();
  try {
    const me = await api('/me');
    state.me = me.loggedIn ? { id: me.id, username: me.username } : null;
  } catch { state.me = null; }
  renderNav();
  route();
})();
