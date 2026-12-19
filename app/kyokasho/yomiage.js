// 教科書の章を音声で聞くプレーヤー。
// 音声は前もって作ってある(tools/build_kyokasho.mjs が app/kyokasho/audio/ に置く)ので、ここでは鳴らすだけ。
//   - 読んでいる所を光らせる(文の開始時刻は audio/<章>.json、光らせる要素は本文の data-yk="番号")
//   - 速さ 0.8〜1.5倍、続きから再生(端末内に位置だけ覚える)
//   - <audio> で鳴らすので、iPhoneの画面を消しても鳴り続け、ロック画面から一時停止・10秒戻し/送りができる
(() => {
  const bar = document.getElementById('yomi-bar');
  if (!bar) return;
  const $ = (c) => bar.querySelector(c);
  const btn = $('.yomi-main');
  const speed = $('.yomi-speed');
  const time = $('.yomi-time');
  const prog = $('.yomi-prog i');
  const total = Number(bar.dataset.duration) || 0;

  // 位置と速さは端末内(localStorage)にだけ覚える
  const key = 'yomi:' + location.pathname.replace(/\.html$/, '');
  const store = {
    get() { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } },
    set(v) { try { localStorage.setItem(key, JSON.stringify({ ...store.get(), ...v })); } catch { /* 保存できなくても再生はできる */ } },
  };
  const saved = store.get();
  if (saved.speed) speed.value = String(saved.speed);

  const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const audio = new Audio();
  audio.preload = 'none';
  audio.setAttribute('playsinline', '');
  audio.src = bar.dataset.src;

  // 文の番号 → 光らせる要素
  const els = new Map();
  document.querySelectorAll('[data-yk]').forEach((el) => el.dataset.yk.split(' ').forEach((k) => els.set(Number(k), el)));
  let starts = [];
  fetch(bar.dataset.json).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j && Array.isArray(j.starts)) starts = j.starts; }).catch(() => {});

  let resumeAt = saved.pos > 3 && saved.pos < total - 3 ? saved.pos : 0;
  const label = () => {
    if (!audio.paused) return '⏸ 一時停止';
    if (audio.ended) return '▶ もう一度聞く';
    const at = audio.currentTime || resumeAt;
    return at > 0 ? `▶ 続きを聞く(${fmt(at)})` : '▶ この章を聞く';
  };
  const show = () => {
    const t = audio.currentTime || resumeAt;
    const d = audio.duration && isFinite(audio.duration) ? audio.duration : total;
    btn.textContent = label();
    time.textContent = `${fmt(t)} / ${fmt(d)}`;
    prog.style.width = d ? `${Math.min(100, (t / d) * 100)}%` : '0';
  };
  show();

  // ---------- 読んでいる所を光らせる ----------
  let now = -1;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function mark(k) {
    if (k === now) return;
    const before = els.get(now);
    now = k;
    const el = els.get(k);
    if (before && before !== el) before.classList.remove('yomi-now');
    if (!el) return;
    el.classList.add('yomi-now');
    if (document.hidden) return;
    const r = el.getBoundingClientRect();
    const bottom = innerHeight - bar.offsetHeight;
    if (r.top < 0 || r.bottom > bottom) el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  }
  function unmark() {
    els.get(now)?.classList.remove('yomi-now');
    now = -1;
  }

  let lastSave = 0;
  audio.addEventListener('timeupdate', () => {
    const t = audio.currentTime;
    if (starts.length) {
      let k = 0;
      while (k + 1 < starts.length && starts[k + 1] <= t) k++;
      mark(k);
    }
    show();
    if (Math.abs(t - lastSave) > 2) { lastSave = t; store.set({ pos: t }); }
  });
  audio.addEventListener('loadedmetadata', () => {
    audio.playbackRate = Number(speed.value);
    if (resumeAt) { audio.currentTime = resumeAt; resumeAt = 0; }
    position();
  });
  audio.addEventListener('play', () => { audio.playbackRate = Number(speed.value); show(); });
  audio.addEventListener('pause', () => { store.set({ pos: audio.currentTime }); show(); });
  audio.addEventListener('ended', () => { store.set({ pos: 0 }); unmark(); show(); });
  audio.addEventListener('error', () => { time.textContent = '音声を読み込めませんでした'; btn.textContent = '▶ もう一度ためす'; });
  audio.addEventListener('ratechange', position);
  audio.addEventListener('seeked', position);

  function play() {
    if (audio.ended) audio.currentTime = 0;
    audio.play().catch(() => { show(); });
  }
  const seek = (t) => {
    if (audio.readyState === 0) { resumeAt = Math.max(0, Math.min(total, t)); show(); return; }
    audio.currentTime = Math.max(0, Math.min(audio.duration || total, t));
  };
  btn.addEventListener('click', () => (audio.paused ? play() : audio.pause()));
  $('.yomi-back').addEventListener('click', () => seek((audio.currentTime || resumeAt) - 10));
  $('.yomi-top').addEventListener('click', () => { seek(0); if (audio.readyState === 0) store.set({ pos: 0 }); });
  speed.addEventListener('change', () => { audio.playbackRate = Number(speed.value); store.set({ speed: Number(speed.value) }); });

  // 章の冒頭の「音声で聞けます」を押したら、その場で再生する
  document.querySelectorAll('a.listen[href="#yomi-bar"]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    if (audio.paused) play();
  }));

  // ---------- ロック画面の操作 ----------
  function position() {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState || !audio.duration || !isFinite(audio.duration)) return;
    try { navigator.mediaSession.setPositionState({ duration: audio.duration, playbackRate: audio.playbackRate, position: Math.min(audio.currentTime, audio.duration) }); } catch { /* 古いブラウザ */ }
  }
  if ('mediaSession' in navigator) {
    const h1 = document.querySelector('h1');
    navigator.mediaSession.metadata = new MediaMetadata({
      title: h1 ? h1.textContent.trim() : document.title,
      artist: '運行管理ドリル 教科書',
      artwork: [{ src: '../apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
    });
    const on = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* その操作に未対応 */ } };
    on('play', play);
    on('pause', () => audio.pause());
    on('seekbackward', (d) => seek(audio.currentTime - (d?.seekOffset || 10)));
    on('seekforward', (d) => seek(audio.currentTime + (d?.seekOffset || 10)));
    on('seekto', (d) => { if (d && typeof d.seekTime === 'number') seek(d.seekTime); });
  }

  bar.classList.add('ready');
})();
