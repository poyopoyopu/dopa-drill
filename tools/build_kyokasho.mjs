// 教科書(app/kyokasho/*.html)を tools/kyokasho/<スキルID>.html から生成する。
// 使い方: node tools/build_kyokasho.mjs   (本文を書き換えたら実行して、生成物もコミットする)
//   文章が変わった章は、音声(app/kyokasho/audio/<スキルID>.mp3 と .json)も作り直す。
//   音声の準備や、音声を作らずにページだけ作る方法は README の「教科書の音声」を参照。
//     --no-audio     ページだけ作る(音声が古い章を一覧で出すだけ)
//     --models DIR   声のモデルを Hugging Face から取らずに、DIR から読む
//     --audio-all    文章が変わっていなくても、全章の音声を作り直す
//
// 読みを直したいとき: 本文の要素に data-yomi="よみ" を付けると、中の文字のかわりにその値を読む
//   例) <b data-yomi="きゅうてんごじかん">9.5時間</b>   data-yomi="" を付けた要素は読まない
//
// 本文ファイルの書き方:
//   先頭に <!-- title: 章の題名 / src: 出典 --> の形でメタ情報を書き、あとは <section class="card"> を並べる。
//   <h2>見出し</h2> には番号が自動で付く。番号を付けたくない見出しは <h2 class="plain">。
//   図の部品は app/kyokasho/kyokasho.css を参照。
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SKILLS, LANES } from '../app/js/skills.js';
import { NOTES } from './notes/index.mjs';
import { GROUPS } from './build_text.mjs';
import { insertWbr } from './budoux/phrase.mjs';
import { BOOKS, booksFor } from '../app/js/affiliate.js';
import { stamp } from './yomiage/collect.mjs';
import { readMeta, audioHash, AUDIO_DIR } from './yomiage/tts.mjs';

const SRC_DIR = fileURLToPath(new URL('./kyokasho/', import.meta.url));
const OUT_DIR = fileURLToPath(new URL('../app/kyokasho/', import.meta.url));
const SITE = 'https://unkou.shikaku-drill.net';
const UPDATED = '2026年10月';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const groupOf = (id) => id.split('-')[0];
const groupMeta = (id) => GROUPS.find((g) => g.key === groupOf(id));

// 並び順：分野(試験の科目順) → ステージ
export const ORDER = GROUPS.flatMap((g) => SKILLS.filter((s) => groupOf(s.id) === g.key).sort((a, b) => a.grade - b.grade));

export function readChapter(id) {
  const file = `${SRC_DIR}${id}.html`;
  if (!existsSync(file)) return null;
  const raw = readFileSync(file, 'utf8');
  const m = raw.match(/^\s*<!--([\s\S]*?)-->/);
  if (!m) throw new Error(`${id}: メタ情報のコメントがありません`);
  const meta = {};
  for (const line of m[1].split('\n')) {
    const mm = line.match(/^\s*(\w+)\s*:\s*(.+?)\s*$/);
    if (mm) meta[mm[1]] = mm[2];
  }
  if (!meta.title || !meta.src) throw new Error(`${id}: title / src がありません`);
  let n = 0;
  // 文節の区切りに <wbr> を入れてから見出しに番号を付ける(番号と見出しの文がつながらないように)
  const body = insertWbr(raw.slice(m[0].length).trim())
    .replace(/<h2>/g, () => `<h2><span class="no">${++n}</span>`);
  return { id, title: meta.title, src: meta.src, body };
}

export function chapters() {
  return ORDER.map((s) => ({ skill: s, ch: readChapter(s.id) })).filter((x) => x.ch);
}

// 章末の「PR」(問題集の紹介)。リンクを押すまで外部とは通信しない(画像なし)。
// 貨物の章は貨物編、旅客の章は旅客編、共通の章は両方を出す。
const KIND_LABEL = { cargo: '貨物編', bus: '旅客編' };
export function renderBooks(id) {
  const link = (url, ok, label) => (url && ok.test(url) ? `<a class="buy" href="${esc(url)}" target="_blank" rel="nofollow sponsored noopener">${label}</a>` : '');
  const items = booksFor(id).map((kind) => {
    const b = BOOKS[kind];
    if (!b) return null;
    const rakuten = link(b.url, /^https:\/\/hb\.afl\.rakuten\.co\.jp\//, '楽天ブックスで見る');
    const amazon = link(b.amazon, /^https:\/\/www\.amazon\.co\.jp\//, 'Amazonで見る');
        const kino = link(b.kinokuniya, /^https:\/\/ck\.jp\.ap\.valuecommerce\.com\//, '紀伊國屋で探す');
    const honto = link(b.honto, /^https:\/\/ck\.jp\.ap\.valuecommerce\.com\//, 'hontoで探す');
    const sevennet = link(b.sevennet, /^https:\/\/ck\.jp\.ap\.valuecommerce\.com\//, 'セブンネットで探す');
    if (!rakuten && !amazon && !kino && !honto && !sevennet) return null;
    return { amazon: !!amazon, html: `<li><span class="kind">${KIND_LABEL[kind]}</span><span class="ttl">${esc(b.title)}</span><span class="links">${rakuten}${amazon}${kino}${honto}${sevennet}</span></li>` };
  }).filter(Boolean);
  if (!items.length) return '';
  return `<aside class="book" aria-label="問題集の紹介(広告)">
    <p class="head"><span class="pr">PR</span>もっと問題を解きたい人へ</p>
    <ul>${items.map((x) => x.html).join('')}</ul>${items.some((x) => x.amazon) ? '\n    <p class="note">Amazonのアソシエイトとして、運行管理ドリルは適格販売により収入を得ています。</p>' : ''}
  </aside>
  `;
}

// 構造化データ(JSON-LD)。検索結果にパンくずを出すためのもの
const BASE_CRUMBS = [{ name: '運行管理ドリル', item: `${SITE}/` }, { name: '教科書', item: `${SITE}/kyokasho/` }];
const crumbs = (list) => ({ '@type': 'BreadcrumbList', itemListElement: list.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.item })) });
const WEBSITE = { '@type': 'WebSite', name: '運行管理ドリル', url: `${SITE}/` };
const ldJson = (graph) => `<script type="application/ld+json">\n${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 2)}\n</script>\n`;

const head = ({ title, desc, path, type = 'article', ld = '' }) => `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#2552c9">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}">
  <link rel="canonical" href="${SITE}/${path}">
  <meta property="og:type" content="${type}">
  <meta property="og:site_name" content="運行管理ドリル">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(desc)}">
  <meta property="og:url" content="${SITE}/${path}">
  <meta property="og:image" content="${SITE}/og.png">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="../icon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="kyokasho.css">
  <!-- Google tag (gtag.js) -->
  <script async src="https://www.googletagmanager.com/gtag/js?id=G-MX8CVM9VX3"></script>
  <script>
    window.dataLayer = window.dataLayer || [];
    function gtag(){dataLayer.push(arguments);}
    gtag('js', new Date());
    gtag('config', 'G-MX8CVM9VX3');
  </script>
${ld}</head>
<body>
<main class="wrap">`;

// 音声の長さ(分)。表示用
const minutes = (meta) => Math.max(1, Math.round(meta.duration / 60));
const fmtTime = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const SPEEDS = [0.8, 1, 1.25, 1.5];

// 章の冒頭の「音声で聞けます」と、下に出るプレーヤー(動かすのは app/kyokasho/yomiage.js)
const listenBadge = (meta) => `
  <a class="listen" href="#yomi-bar"><span class="ico" aria-hidden="true">🔊</span><span><b>この章は音声で聞けます(約${minutes(meta)}分)</b><small>画面を消しても流れるので、運転前や通勤中に耳で復習できます</small></span></a>`;
const player = (id, meta) => `<div id="yomi-bar" role="region" aria-label="この章を音声で聞く" data-src="audio/${id}.mp3?v=${meta.hash}" data-json="audio/${id}.json?v=${meta.hash}" data-duration="${meta.duration}">
  <span class="yomi-prog" aria-hidden="true"><i></i></span>
  <div class="yomi-row">
    <button type="button" class="yomi-main">▶ この章を聞く</button>
    <button type="button" class="yomi-back" aria-label="10秒もどる">↺10</button>
    <button type="button" class="yomi-top" aria-label="最初から">⏮</button>
    <select class="yomi-speed" aria-label="速さ">${SPEEDS.map((v) => `<option value="${v}"${v === 1 ? ' selected' : ''}>${v}倍</option>`).join('')}</select>
    <span class="yomi-time">0:00 / ${fmtTime(meta.duration)}</span>
  </div>
</div>
<script src="yomiage.js" defer></script>
`;

/** 章ページ(読む文の番号を付ける前)。音声があれば、案内とプレーヤーも入れる */
function chapterHtml(id) {
  const list = chapters();
  const i = list.findIndex((x) => x.skill.id === id);
  const { skill, ch } = list[i];
  const g = groupMeta(id);
  const prev = list[i - 1];
  const next = list[i + 1];
  const desc = `運行管理者試験の教科書「${ch.title}」。${NOTES[id].lead}`;
  const pager = (x, cls, label) => (x ? `<a class="${cls}" href="${x.skill.id}"><small>${label}</small>${insertWbr(esc(x.ch.title))}</a>` : '');
  const url = `${SITE}/kyokasho/${id}`;
  const ld = ldJson([
    { '@type': 'Article', '@id': `${url}#article`, headline: ch.title, url, description: desc, inLanguage: 'ja', isPartOf: WEBSITE, publisher: { '@id': 'https://shikaku-drill.net/#org' } },
    crumbs([...BASE_CRUMBS, { name: ch.title, item: url }]),
  ]);
  const meta = readMeta(id);
  return `${head({ title: `${ch.title}｜教科書｜運行管理ドリル`, desc, path: `kyokasho/${id}`, ld })}
  <nav class="topnav" aria-label="ページ移動"><a href="./">← 教科書のもくじ</a><a href="../">ドリル</a></nav>
  <div class="plate"><p>${esc(g.title)} ・ ステージ${skill.grade}</p><h1>${insertWbr(esc(ch.title))}</h1></div>${meta ? listenBadge(meta) : ''}

${ch.body}

  <a class="cta" href="../?skill=${id}&amp;order=book">ドリルで確かめる(${esc(skill.name)})</a>
  <p class="src" style="text-align:center;margin:0"><a href="../text#${id}">要点ノートで見直す</a></p>
  ${renderBooks(id)}<nav class="pager" aria-label="前後の章">${pager(prev, 'prev', '← まえの章')}${pager(next, 'next', 'つぎの章 →')}</nav>
  <p class="src">出典：${esc(ch.src)}。${UPDATED}時点の内容です。法令や告示は改正されることがあるので、試験の前には最新の公式資料で確認してください。</p>
</main>
${meta ? player(id, meta) : ''}</body>
</html>
`;
}

/** 章ページと、その章で読む文。読む文の要素には data-yk="番号" が付く(プレーヤーが光らせる場所) */
export function chapterPage(id) {
  return stamp(chapterHtml(id));
}
export const renderChapter = (id) => chapterPage(id).html;

export function renderIndex() {
  const list = chapters();
  const groups = GROUPS.map((g) => {
    const items = list.filter((x) => groupOf(x.skill.id) === g.key);
    if (!items.length) return '';
    return `
  <section class="card toc-group" id="g-${g.key}">
    <h2 class="plain">${esc(g.title)} <small>${esc(g.sub)}</small></h2>
    <ul class="toc-list">
${items.map((x) => {
    const meta = readMeta(x.skill.id);
    const ear = meta ? `・<span class="ear">🔊${minutes(meta)}分</span>` : '';
    return `      <li><a href="${x.skill.id}"><span class="st">${x.skill.grade}</span><span>${insertWbr(esc(x.ch.title))}<small>スキル「${esc(x.skill.name)}」・${esc(LANES[x.skill.lane])}${ear}</small></span></a></li>`;
  }).join('\n')}
    </ul>
  </section>`;
  }).join('');
  const voiced = list.filter((x) => readMeta(x.skill.id)).length;
  const listenNote = voiced ? `
  <a class="listen" href="${list.find((x) => readMeta(x.skill.id)).skill.id}"><span class="ico" aria-hidden="true">🔊</span><span><b>${voiced === list.length ? `全${voiced}章` : `${voiced}章`}を音声で聞けます</b><small>各章のページ下の「この章を聞く」で再生。画面を消しても流れるので、運転前や通勤中に耳で勉強できます</small></span></a>` : '';
  const desc = '運行管理者試験(貨物・旅客)の無料の教科書。図と例題で、改善基準告示・貨物自動車運送事業法・道路運送法・道路運送車両法・道路交通法・実務上の知識をわかりやすく解説。';
  const title = '教科書(運行管理者試験)｜運行管理ドリル';
  const ld = ldJson([
    { '@type': 'CollectionPage', '@id': `${SITE}/kyokasho/#page`, name: title, url: `${SITE}/kyokasho/`, description: desc, inLanguage: 'ja', isPartOf: WEBSITE },
    crumbs(BASE_CRUMBS),
  ]);
  return `${head({ title, desc, path: 'kyokasho/', type: 'website', ld })}
  <nav class="topnav" aria-label="ページ移動"><a href="../">← ドリルにもどる</a><a href="../text">要点ノート</a></nav>
  <div class="plate"><p>運行管理者試験</p><h1>教科書</h1></div>${listenNote}
  <section class="card">
    <p style="margin:0">ドリルの48スキルを、1スキル1章で学ぶ教科書です。問題を解く前に読んでおくと、ぐっと解きやすくなります。「なぜそう決まっているのか」から入って、図で見て、例題で確かめます。</p>
    <ul class="goal">
      <li><b>教科書で理解</b>(このページ)</li>
      <li><b>ドリルで復習</b>(4択の問題をくり返す)</li>
      <li><b>模擬試験で本番練習</b>(30問・90分)</li>
    </ul>
    <p class="src">数字だけ見直したいときは<a href="../text">要点ノート</a>が便利です。${UPDATED}時点の内容です。</p>
  </section>${groups}
  <a class="cta" href="../">ドリルで問題を解く</a>
  <footer><a href="../about">このサイトについて・プライバシーポリシー</a></footer>
</main>
</body>
</html>
`;
}

// サイトマップ(app/sitemap.xml)も、教科書の章に合わせて作り直す
const SITEMAP = fileURLToPath(new URL('../app/sitemap.xml', import.meta.url));
export function renderSitemap() {
  const paths = ['', 'kyokasho/', ...chapters().map((x) => `kyokasho/${x.skill.id}`), 'text', 'help', 'about', 'exam', 'updates'];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((p) => `  <url><loc>${SITE}/${p}</loc></url>`).join('\n')}
</urlset>
`;
}

/** 音声が今の文章と合っていない章(音声がまだない章も含む) */
export function staleAudio() {
  return chapters().map((x) => x.skill.id).filter((id) => readMeta(id)?.hash !== audioHash(chapterPage(id).segs));
}

function writePages() {
  mkdirSync(OUT_DIR, { recursive: true });
  const list = chapters();
  const keep = new Set(['kyokasho.css', 'index.html', ...list.map((x) => `${x.skill.id}.html`)]);
  for (const f of readdirSync(OUT_DIR)) if (f.endsWith('.html') && !keep.has(f)) unlinkSync(OUT_DIR + f);
  for (const x of list) writeFileSync(`${OUT_DIR}${x.skill.id}.html`, renderChapter(x.skill.id));
  writeFileSync(`${OUT_DIR}index.html`, renderIndex());
  writeFileSync(SITEMAP, renderSitemap());
  return list.length;
}

/** 文章が変わった章(ids)の音声を作り直す */
async function buildAudio(ids, { models } = {}) {
  const { loadSpeaker, synthChapter, encodeMp3, VOICE } = await import('./yomiage/tts.mjs');
  const audioDir = fileURLToPath(AUDIO_DIR);
  mkdirSync(audioDir, { recursive: true });
  console.log('声のモデルを読み込み中…');
  const speaker = await loadSpeaker({ models });
  for (const [n, id] of ids.entries()) {
    const { segs } = chapterPage(id);
    const t0 = Date.now();
    const out = synthChapter(speaker, segs);
    encodeMp3(out.pcm, out.rate, `${audioDir}${id}.mp3`);
    const meta = { hash: audioHash(segs), voice: VOICE, duration: out.duration, starts: out.starts };
    writeFileSync(`${audioDir}${id}.json`, JSON.stringify(meta) + '\n');
    console.log(`[${n + 1}/${ids.length}] ${id}: ${segs.length}文 ${fmtTime(out.duration)} (${((Date.now() - t0) / 1000).toFixed(1)}秒)`);
    for (const t of out.skipped) console.warn(`  読めずに飛ばした文: ${t}`);
  }
  // 使われなくなった章の音声を消す
  const keep = new Set(chapters().flatMap((x) => [`${x.skill.id}.mp3`, `${x.skill.id}.json`]));
  for (const f of readdirSync(audioDir)) if (!keep.has(f)) unlinkSync(audioDir + f);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const n = writePages();
  console.log(`wrote ${n} chapters + index`);
  const stale = args.includes('--audio-all') ? chapters().map((x) => x.skill.id) : staleAudio();
  if (!stale.length) {
    console.log('音声: すべての章が最新です');
  } else if (args.includes('--no-audio')) {
    console.log(`音声: 文章が変わって作り直しが要る章 ${stale.length}章 (${stale.join(', ')})`);
  } else {
    try {
      await buildAudio(stale, { models: opt('--models') });
    } catch (e) {
      console.error(`音声を作れませんでした: ${e.message}`);
      console.error(`作り直しが要る章: ${stale.join(', ')}`);
      process.exit(1);
    }
    writePages(); // 音声の長さをページに反映する
    console.log(`音声: ${stale.length}章を作りました`);
  }
}
