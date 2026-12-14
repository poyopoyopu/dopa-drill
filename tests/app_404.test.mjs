// ソフト404対策: app/404.html が無いと Cloudflare Pages の SPA フォールバックで
// 存在しないURLにもトップページが 200 で返り、Search Console で重複ページ扱いになる
// （2026-12-14 実測）。404.html を置くことで実在しないパスに 404 が返る。
// ここでは 404.html の存在と、トップへの導線、noindex を検証する。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../app/404.html', import.meta.url), 'utf8');

test('404.html があり、noindex で、トップへの導線がある', () => {
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /href="\/"/);
  assert.match(html, /ページが見つかりません/);
});
