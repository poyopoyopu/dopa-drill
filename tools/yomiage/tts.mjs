// 教科書の音声ファイルを作る(ビルド時だけ使う)。
//   声: chibi-tts(npm の chibi-runtime 0.1.0、Apache-2.0)。読みは chibi-yomi。
//   形式: モノラルの MP3(24kHz・32kbps)。エンコードには ffmpeg を使う。
//
// 準備(初回だけ):
//   npm --prefix tools install          … tools/node_modules に chibi-runtime が入る
//   ffmpeg を入れておく(Mac なら brew install ffmpeg)
// 声のモデル(約10MB)は、初回の実行時に Hugging Face(huggingface.co)から取ってくる。
// ネットにつながらない所では、モデルを置いたフォルダを --models で渡す(README の「教科書の音声」を参照)。
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { hashOf } from './collect.mjs';

export const VOICE = 'yamato';
export const MODEL = 'chibi-tts'; // int4(chibi-runtime の既定)
export const RUNTIME_VERSION = '0.1.0';
export const MP3 = { rate: 24000, bitrate: '32k' };

// chibi-tts が「日本語の文がない」ときに出すエラー。
// 飛ばしてよいのは、文に日本語の文字(ひらがな・カタカナ・漢字)が本当に無く、かつこのエラーが出たときだけ。
const NOT_JAPANESE = /reads Japanese sentences only/;
const HAS_JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
export const skippable = (text, error) => !HAS_JAPANESE.test(text) && NOT_JAPANESE.test(String(error?.message ?? error));

export const AUDIO_DIR = new URL('../../app/kyokasho/audio/', import.meta.url);

/** 文章と、声・モデル・形式をまとめたハッシュ。これが変わった章だけ音声を作り直す */
export const audioHash = (segs) => hashOf(segs, { voice: VOICE, model: MODEL, runtime: RUNTIME_VERSION, mp3: MP3 });

/** 作ってある章の音声の情報(app/kyokasho/audio/<id>.json)。なければ null */
export function readMeta(id) {
  const json = new URL(`${id}.json`, AUDIO_DIR);
  const mp3 = new URL(`${id}.mp3`, AUDIO_DIR);
  if (!existsSync(json) || !existsSync(mp3)) return null;
  const meta = JSON.parse(readFileSync(json, 'utf8'));
  return { ...meta, bytes: statSync(mp3).size };
}

/** 章の音声が今の文章どおりか */
export const isFresh = (id, segs) => readMeta(id)?.hash === audioHash(segs);

/** chibi-tts を読み込む。models は声のモデルを置いたフォルダ(省略時は Hugging Face から取る) */
export async function loadSpeaker({ models } = {}) {
  let tts;
  try {
    tts = await import('chibi-runtime/tts');
  } catch {
    throw new Error('chibi-runtime が入っていません。先に「npm --prefix tools install」を実行してください。');
  }
  const base = models ? pathToFileURL(models.endsWith('/') ? models : models + '/').href : undefined;
  return tts.load(MODEL, base ? { base } : {});
}

/**
 * 1章ぶんの文を声にして、1本の音声(Float32Array)にする。
 * starts は各文の読み始めの時刻(秒)。文のあとには、その文の gap(秒)だけ無音を入れる。
 */
export function synthChapter(speaker, segs, { onProgress } = {}) {
  const rate = speaker.sampleRate;
  const chunks = [];
  const starts = [];
  const skipped = [];
  let total = 0;
  segs.forEach((seg, k) => {
    onProgress?.(k, segs.length);
    starts.push(Math.round((total / rate) * 1000) / 1000);
    try {
      const { audio } = speaker.speak(seg.text, { voice: VOICE });
      chunks.push(audio);
      total += audio.length;
    } catch (e) {
      // 日本語の文字がない文だけ飛ばす。それ以外の失敗(日本語の文で同じエラーが出た・声の名前の間違い・合成エラーなど)は、音声が欠けるのでビルドを止める
      if (!skippable(seg.text, e)) throw new Error(`「${seg.text}」を声にできませんでした: ${e?.message ?? e}`);
      skipped.push(seg.text);
    }
    const gap = new Float32Array(Math.round(seg.gap * rate));
    chunks.push(gap);
    total += gap.length;
  });
  const pcm = new Float32Array(total);
  let at = 0;
  for (const c of chunks) { pcm.set(c, at); at += c.length; }
  return { pcm, rate, starts, duration: Math.round((total / rate) * 100) / 100, skipped };
}

/** Float32 の音声を、モノラルの MP3 にして file に書く */
export function encodeMp3(pcm, rate, file) {
  const r = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'f32le', '-ar', String(rate), '-ac', '1', '-i', 'pipe:0',
    '-ar', String(MP3.rate), '-ac', '1', '-c:a', 'libmp3lame', '-b:a', MP3.bitrate,
    '-map_metadata', '-1', '-id3v2_version', '0',
    file,
  ], { input: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength), maxBuffer: 1 << 26 });
  if (r.error?.code === 'ENOENT') throw new Error('ffmpeg が見つかりません。ffmpeg を入れてから実行してください。');
  if (r.status !== 0) throw new Error(`ffmpeg が失敗しました: ${String(r.stderr).trim()}`);
}
