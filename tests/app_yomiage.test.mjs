// 教科書の音声(読み上げ)。読む文の取り出し(tools/yomiage/collect.mjs)と、音声ファイルが今の文章どおりかを確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { parse, collect, segmentsOf, GAP, H_GAP, THINK } from '../tools/yomiage/collect.mjs';
import { chapters, chapterPage, renderChapter } from '../tools/build_kyokasho.mjs';
import { readMeta, audioHash } from '../tools/yomiage/tts.mjs';

const texts = (html) => collect(parse(`<main>${html}</main>`).kids[0]).map((s) => s.text);

test('yomiage reads tables row by row, examples with a pause before the answer, and traps as まちがい/ただしくは', () => {
  const segs = segmentsOf(renderChapter('ps-tenko'));
  const t = segs.map((s) => s.text);
  assert.equal(t[0], '旅客の点呼と記録。');
  assert.equal(segs[0].gap, H_GAP);
  assert.ok(t.includes('点呼の記録。乗合・乗用は1年、一般貸切は3年、電磁的記録。'), '表は1行ずつ「項目。列名は値」');
  assert.ok(t.includes('点呼の録音・録画。一般貸切は90日。'), '空のセル(—)は読まない');
  const q = segs.findIndex((s) => s.text.startsWith('例題1。'));
  assert.equal(segs[q].gap, THINK);
  assert.ok(segs[q + 1].text.startsWith('答え。3年'));
  assert.ok(!t.some((x) => x.includes('答えと解き方を見る')), '答えのボタンの文字は読まない');
  assert.ok(t.includes('まちがい。一般貸切の業務の記録は1年保存。'));
  assert.ok(t.includes('ただしくは。3年保存、乗合・乗用は1年。'));
  // 図の棒グラフ・目盛り・広告・ページ送り・出典は読まない
  for (const x of t) assert.ok(!/楽天|Amazon|まえの章|つぎの章|出典|ドリルで確かめる|乗合・乗用1年/.test(x), x);
  for (const s of segs) assert.ok([GAP, H_GAP, THINK].includes(s.gap));
});

test('data-yomi overrides the reading, and data-yomi="" is not read', () => {
  assert.deepEqual(texts('<p>平均<b data-yomi="きゅうてんご">9.5</b>時間</p><p data-yomi="">読まない</p><ul><li data-yomi="いち">1</li></ul>'),
    ['平均きゅうてんご時間。', 'いち。']);
  assert.deepEqual(texts('<div class="fig"><div class="tl">棒</div><p class="cap">説明</p></div><svg><text>図</text></svg>'), ['説明。']);
});

test('every kyokasho chapter has its audio and it matches the current text (run node tools/build_kyokasho.mjs)', () => {
  for (const { skill } of chapters()) {
    const { segs, html } = chapterPage(skill.id);
    const meta = readMeta(skill.id);
    assert.ok(meta, `${skill.id}: 音声がありません`);
    // MP3 が空でなく、頭が MP3 のフレーム(0xFFFx)になっている
    assert.ok(meta.bytes > 1000, `${skill.id}: MP3 が空か小さすぎます(${meta.bytes}バイト)`);
    const head = readFileSync(new URL(`../app/kyokasho/audio/${skill.id}.mp3`, import.meta.url)).subarray(0, 2);
    assert.ok(head[0] === 0xff && (head[1] & 0xe0) === 0xe0, `${skill.id}: MP3 の形になっていません`);
    assert.equal(meta.hash, audioHash(segs), `${skill.id}: 文章が変わったので音声の作り直しが要ります`);
    assert.equal(meta.starts.length, segs.length, skill.id);
    assert.ok(meta.starts.every((t, i) => i === 0 || t >= meta.starts[i - 1]), `${skill.id}: 開始時刻の並びがおかしい`);
    assert.ok(meta.duration > meta.starts.at(-1), skill.id);
    // 光らせる要素の番号が、読む文の数とそろっている
    const marks = [...html.matchAll(/data-yk="([\d ]+)"/g)].flatMap((m) => m[1].split(' ').map(Number)).sort((a, b) => a - b);
    assert.deepEqual(marks, segs.map((_, i) => i), skill.id);
    assert.ok(html.includes(`data-src="audio/${skill.id}.mp3?v=${meta.hash}"`), skill.id);
  }
});

test('the kyokasho player script exists and every page that has audio loads it', () => {
  assert.ok(existsSync(new URL('../app/kyokasho/yomiage.js', import.meta.url)));
  for (const { skill } of chapters()) {
    const html = readFileSync(new URL(`../app/kyokasho/${skill.id}.html`, import.meta.url), 'utf8');
    assert.equal(html.includes('id="yomi-bar"'), html.includes('<script src="yomiage.js" defer></script>'), skill.id);
  }
});

test('synthChapter skips only sentences without Japanese, and stops on any other failure', async () => {
  const { synthChapter } = await import('../tools/yomiage/tts.mjs');
  const segs = [{ text: 'あ。', gap: 0.1 }, { text: '123。', gap: 0.1 }];
  const ok = { sampleRate: 1000, speak: (t) => { if (t === '123。') throw new Error('chibi-tts reads Japanese sentences only.'); return { audio: new Float32Array(10) }; } };
  const out = synthChapter(ok, segs);
  assert.deepEqual(out.skipped, ['123。']);
  assert.equal(out.starts.length, 2);
  const broken = { sampleRate: 1000, speak: () => { throw new Error('no voice yamato'); } };
  assert.throws(() => synthChapter(broken, segs), /声にできませんでした/);
  // 日本語を含む文で「日本語の文がない」エラーが出たら、飛ばさずに止める
  const odd = { sampleRate: 1000, speak: () => { throw new Error('chibi-tts reads Japanese sentences only.'); } };
  for (const text of ['あ。', 'カタカナ。', '漢字。', '3年。']) {
    assert.throws(() => synthChapter(odd, [{ text, gap: 0.1 }]), /声にできませんでした/, text);
  }
  assert.deepEqual(synthChapter(odd, [{ text: '123。', gap: 0.1 }, { text: '→ ※', gap: 0.1 }]).skipped, ['123。', '→ ※']);
});
