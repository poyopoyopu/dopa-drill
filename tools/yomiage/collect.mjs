// 教科書の章ページから「読み上げる文」を取り出す(ビルド時に使う。ブラウザでは使わない)。
//
// 読み方のルールは、試作(poyopoyopu.github.io の chibi-drill/kyokasho/yomiage.js の collect())と同じ:
//   - 表は1行ずつ「項目。乗合・乗用は1年、一般貸切は3年」
//   - 例題は問題を読み、3秒あけて「答え。〜」
//   - ひっかけ(.okng)は「まちがい。〜」「ただしくは。〜」
//   - 図の棒グラフ・目盛り・カレンダー・広告・ページ送り・出典などは読まない
// 試作から足したこと:
//   - 読みの上書き: data-yomi="よみ" を付けた要素は、中の文字のかわりにその値を読む(data-yomi="" なら読まない)
//   - 地の文と太字がまざった枠(.tree の枝など)は、太字だけでなく全体を読む
//   - 「.box」の見出し(.lbl)は「見出し。本文」の順に読む
//
// 依存ライブラリなしで動くように、章ページ(ビルドで作るHTML)を読むための小さなHTMLパーサーを持つ。
// 章ページは自分たちで書いたHTMLなので、ここで扱えるのはその範囲(閉じタグがそろったHTML)だけ。
import { createHash } from 'node:crypto';

export const GAP = 0.45; // 文と文の間(秒)
export const H_GAP = 0.9; // 見出しのあと
export const THINK = 3.0; // 例題を読んでから答えまでの間(考える時間)

// ---------- 小さなHTMLパーサー ----------
const VOID = new Set(['br', 'wbr', 'img', 'hr', 'input', 'meta', 'link', 'source', 'col', 'area', 'base', 'embed', 'track']);
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return ENT[e.toLowerCase()] ?? m;
});

class El {
  constructor(tag, attrs, at, parent) {
    this.tag = tag;
    this.attrs = attrs;
    this.at = at; // 開始タグのタグ名の直後の位置(属性を書き足す場所)
    this.parent = parent;
    this.nodes = []; // 子(El か 文字列)
    this.cls = new Set((attrs.class || '').split(/\s+/).filter(Boolean));
  }
  get kids() { return this.nodes.filter((n) => n instanceof El); }
  has(c) { return this.cls.has(c); }
  is(...tags) { return tags.includes(this.tag); }
  find(pred) {
    for (const k of this.kids) {
      if (pred(k)) return k;
      const d = k.find(pred);
      if (d) return d;
    }
    return null;
  }
  findAll(pred, out = []) {
    for (const k of this.kids) {
      if (pred(k)) out.push(k);
      k.findAll(pred, out);
    }
    return out;
  }
  /** 子要素ではなく、この要素の直下に文字があるか */
  get ownText() { return this.nodes.some((n) => typeof n === 'string' && n.trim()); }
}

/** html の [from, to) をパースして、根の要素を返す */
export function parse(html, from = 0, to = html.length) {
  const root = new El('#root', {}, from, null);
  let cur = root;
  const re = /<!--[\s\S]*?-->|<\/([a-zA-Z][a-zA-Z0-9]*)\s*>|<([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>|[^<]+|</g;
  re.lastIndex = from;
  let m;
  while (re.lastIndex < to && (m = re.exec(html))) {
    if (m.index >= to) break;
    const [tok, close, open, rawAttrs, selfClose] = m;
    if (tok.startsWith('<!--')) continue;
    if (close) {
      const tag = close.toLowerCase();
      let p = cur;
      while (p && p.tag !== tag) p = p.parent;
      if (!p || p === root) throw new Error(`閉じタグ </${tag}> に対応する開始タグがありません(位置 ${m.index})`);
      if (p !== cur) throw new Error(`<${cur.tag}> が閉じられないまま </${tag}> が来ました(位置 ${m.index})`);
      cur = p.parent;
    } else if (open) {
      const tag = open.toLowerCase();
      const attrs = {};
      for (const a of rawAttrs.matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
        attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '');
      }
      const el = new El(tag, attrs, m.index + 1 + open.length, cur);
      cur.nodes.push(el);
      if (!VOID.has(tag) && !selfClose) cur = el;
    } else {
      cur.nodes.push(decode(tok));
    }
  }
  if (cur !== root) throw new Error(`<${cur.tag}> が閉じられていません`);
  return root;
}

// ---------- 本文から「読む順の文」を作る(試作の collect() と同じ考え方) ----------
const clean = (s) => s
  .replace(/[→⇒←]/g, '、')
  .replace(/[()（）]/g, '、')
  .replace(/[—–]/g, '')
  .replace(/\s+/g, ' ')
  .replace(/\s*、\s*/g, '、')
  .replace(/、+/g, '、')
  .replace(/、([。！？?!])/g, '$1')
  .replace(/([。！？?!])、/g, '$1')
  .replace(/^、|、$/g, '')
  .trim();
const end = (s) => (/[。！？?!]$/.test(s) ? s : s + '。');

function rawText(node, skip) {
  if (typeof node === 'string') return node;
  if (skip(node) || node.has('arr')) return '';
  if (node.tag === 'br') return '、';
  if ('data-yomi' in node.attrs) return node.attrs['data-yomi'];
  return node.nodes.map((n) => rawText(n, skip)).join('');
}
/** 要素の読む文字。skip に当たる子孫は読まない。data-yomi があればそちらを読む */
function textOf(el, skip = () => false) {
  if ('data-yomi' in el.attrs) return clean(el.attrs['data-yomi']);
  return clean(el.nodes.map((n) => rawText(n, skip)).join(''));
}

// 読まないもの: 広告・ボタン・出典・ページ送り・図の棒グラフや目盛り・カレンダー・ゲージ・凡例・SVGの図・答えの見出し・プレーヤー
const SKIP = (el) => ['book', 'cta', 'src', 'pager', 'topnav', 'tl', 'ticks', 'bar', 'cal', 'months', 'gauge', 'legend', 'listen', 'yomi-bar']
  .some((c) => el.has(c)) || el.is('svg', 'script', 'style', 'nav', 'aside') || el.attrs.id === 'yomi-bar' || (el.is('summary') && el.parent?.is('details'));

/**
 * 章ページ(<main> の中)から、読む文を順に取り出す。
 * 返すのは [{ el, text, gap }]。el はその文を読んでいる間に光らせる要素。
 */
export function collect(main) {
  const segs = [];
  const add = (el, text, gap = GAP) => { if (text) segs.push({ el, text: end(text), gap }); };
  const cls = (c) => (el) => el.has(c);

  function walk(el) {
    if (SKIP(el)) return;
    if ('data-yomi' in el.attrs) { add(el, textOf(el)); return; }
    if (el.has('plate')) { add(el, textOf(el.find((x) => x.is('h1')) || el), H_GAP); return; }
    if (el.is('h2', 'h3')) {
      const no = el.find(cls('no'));
      const t = textOf(el, cls('no'));
      add(el, no ? `${textOf(no)}、${t}` : t, H_GAP);
      return;
    }
    if (el.has('chain')) {
      add(el, el.kids.filter((s) => !s.has('arr')).map((s) => textOf(s)).join('、そして、'));
      return;
    }
    if (el.has('vs')) {
      for (const d of el.kids) {
        const h = d.find(cls('h'));
        add(d, h ? `${textOf(h)}。${textOf(d, cls('h'))}` : textOf(d));
      }
      return;
    }
    if (el.is('table')) {
      const rows = el.findAll((x) => x.is('tr'));
      const cells = (r) => r.kids.filter((c) => c.is('td', 'th'));
      const head = cells(rows[0]).map((c) => textOf(c));
      for (const r of rows.slice(1)) {
        const cs = cells(r);
        const parts = cs.slice(1).map((c, k) => {
          const v = textOf(c);
          return v ? `${head[k + 1]}は${v}` : '';
        }).filter(Boolean);
        add(r, `${textOf(cs[0])}。${parts.join('、')}`);
      }
      return;
    }
    if (el.has('q')) {
      const lbl = el.find(cls('lbl'));
      const qs = el.kids.filter((c) => c.is('p') && !c.has('lbl')).map((p) => textOf(p)).join('。');
      add(el, `${lbl ? textOf(lbl) + '。' : ''}${qs}`, THINK);
      const ans = el.find((x) => x.is('details'));
      if (ans) add(ans, '答え。' + textOf(ans, (x) => x.is('summary')));
      return;
    }
    if (el.has('okng')) {
      for (const d of el.kids) add(d, (d.has('n') ? 'まちがい。' : d.has('o') ? 'ただしくは。' : '') + textOf(d));
      return;
    }
    if (el.has('box')) {
      const lbl = el.kids.find(cls('lbl'));
      add(el, lbl ? `${textOf(lbl)}。${textOf(el, (x) => x === lbl)}` : textOf(el));
      return;
    }
    if (el.is('ul', 'ol')) { for (const li of el.kids) if (!SKIP(li)) add(li, textOf(li, SKIP)); return; }
    if (el.is('p', 'li') || el.has('cap')) { add(el, textOf(el, SKIP)); return; }
    if (el.kids.length && !el.ownText) { for (const c of el.kids) walk(c); return; }
    add(el, textOf(el, SKIP));
  }
  for (const c of main.kids) walk(c);
  return segs;
}

/** 章ページ全体のHTMLから、<main> の中の読む文を取り出す */
export function segmentsOf(html) {
  const a = html.indexOf('<main');
  const b = html.lastIndexOf('</main>');
  if (a < 0 || b < 0) throw new Error('<main> が見つかりません');
  const root = parse(html, a, b + '</main>'.length);
  const main = root.kids[0];
  return collect(main);
}

/**
 * 章ページに、読む文の番号を data-yk="番号" として書き足す(プレーヤーが光らせる要素を見つけるため)。
 * 1つの要素が2文以上を受け持つときは "3 4" のように並べる。
 */
export function stamp(html) {
  const segs = segmentsOf(html);
  const byEl = new Map();
  segs.forEach((s, k) => byEl.set(s.el, [...(byEl.get(s.el) || []), k]));
  let out = html;
  for (const [el, ks] of [...byEl].sort((x, y) => y[0].at - x[0].at)) {
    out = out.slice(0, el.at) + ` data-yk="${ks.join(' ')}"` + out.slice(el.at);
  }
  return { html: out, segs };
}

/** 音声の作り直しが要るかを見るための、文章のハッシュ。声や間の長さを変えたときも変わる */
export function hashOf(segs, extra = {}) {
  const data = JSON.stringify({ v: 1, ...extra, segs: segs.map((s) => [s.text, s.gap]) });
  return createHash('sha256').update(data).digest('hex').slice(0, 16);
}
