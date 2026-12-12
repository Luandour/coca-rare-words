// Japanese rare-word core: tokenizer (Lindera/IPADIC), JPDB frequency lookup, subtitle parsing.
import init, { TokenizerBuilder } from "./lindera/lindera_wasm.js";

/* ---------- setup ---------- */
let TK = null, F = new Map(), KANA = new Map(), READING = new Map(), LR = new Map();
const hira = s => s.replace(/[\u30A1-\u30F6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
const hasKanji = s => /[\u3400-\u9FFF々]/.test(s);
export async function setup(opts = {}) {
  if (opts.wasm) await init({ module_or_path: opts.wasm });
  else { try { await init() } catch (e) { await init({ module_or_path: await (await fetch(new URL("./lindera/lindera_wasm_bg.wasm", import.meta.url))).arrayBuffer() }) } }
  const b = new TokenizerBuilder(); b.setDictionary("embedded://ipadic"); b.setMode("normal"); TK = b.build();
  const txt = opts.freqText ?? await (await fetch(new URL("./freq.txt", import.meta.url))).text();
  F = new Map(); KANA = new Map(); READING = new Map(); LR = new Map();
  for (const line of txt.split("\n")) {
    const i = line.indexOf("\t"); if (i < 0) continue;
    const term = line.slice(0, i), es = line.slice(i + 1).split(",").map(x => { const k = x.lastIndexOf(":"); return [x.slice(0, k), +x.slice(k + 1)] });
    F.set(term, es);
    for (const e of es) if (e[0] && e[1] < 183459) { const k = hira(e[0]); if (!READING.has(k) || READING.get(k) > e[1]) READING.set(k, e[1]) }
    if (!hasKanji(term)) { const k = hira(term), m = Math.min(...es.map(e => e[1])); if (!KANA.has(k) || KANA.get(k) > m) KANA.set(k, m) }
  }
  return { terms: F.size };
}

/* ---------- frequency lookup ---------- */
// Returns {rank, reading} or null. Prefers the entry whose reading matches, otherwise the most common one.
function pick(es, rd) {
  let best = null;
  if (rd) for (const e of es) if (e[0] === rd && (!best || e[1] < best[1])) best = e;
  if (!best) for (const e of es) if (!best || e[1] < best[1]) best = e;
  return { rank: best[1], reading: best[0] };
}
// Reading of a dictionary-form word, found by tokenizing it on its own (cached). null if unsure.
function lemmaReading(w) {
  if (LR.has(w)) return LR.get(w);
  let r = null;
  try { const ts = TK.tokenize(w); if (ts.length && ts.every(x => x.details && x.details[7] && x.details[7] !== "*")) r = hira(ts.map(x => x.details[7]).join("")) } catch (e) {}
  LR.set(w, r); return r;
}
const best = r => { const a = KANA.get(r), b = READING.get(r); return a == null ? b : b == null ? a : Math.min(a, b) ?? null };   // rank of a word known only by its reading
function lookup(lemma, surface, rd, conj) {
  // For conjugated tokens the surface (現われ) may be a different word (a noun), so it is tried last.
  for (const t of conj ? [lemma] : [lemma, surface]) { const e = F.get(t); if (e) return pick(e, rd) }
  const h = hira(lemma);
  if (!hasKanji(lemma)) { const k = best(h); if (k != null) return { rank: k, reading: h } }
  // different spelling of the same word (旧字体, 送り仮名, kanji vs kana): match through the reading
  const lr = lemmaReading(lemma);
  if (lr) { const k = best(lr); if (k != null) return { rank: k, reading: lr } }
  if (conj) { const e = F.get(surface); if (e) return pick(e, "") }
  return null;
}

/* ---------- token classification (IPADIC part of speech) ---------- */
// skip: silently ignored (grammar). drop: listed as dropped. otherwise a real word.
function classify(t) {
  const d = t.details || [];
  if (d.length < 8) return { drop: "unknown" };
  const [pos, p1] = d;
  if (pos === "助詞" || pos === "助動詞" || pos === "記号") return { skip: true };
  if ((pos === "動詞" || pos === "形容詞") && p1 === "接尾") return { skip: true };
  if (pos === "名詞" && p1 === "固有名詞") return { drop: "name" };
  if (pos === "名詞" && p1 === "数") return { drop: "number" };
  if (pos === "フィラー") return { drop: "filler" };
  if (pos === "その他") return { skip: true };
  return {};
}

/* ---------- katakana stem + hiragana ending (ヤバい, エモかった, ウザくない): the tokenizer breaks these up ---------- */
const KATA = /^[\u30A1-\u30FA\u30FC]{2,}$/;
const ENDS = ["くなかった", "くなくて", "くないよ", "くない", "くなる", "かった", "ければ", "くても", "くて", "かろう", "く", "いい", "い", "さ"];
const STRICT = new Set(["いい", "さ"]);   // only merge these when the dictionary lists the result (カッコいい, ヤバさ), not for unknown stems
function tokenizeSmart(text) {
  const toks = TK.tokenize(text), out = []; let pos = 0;
  for (const t of toks) {
    const idx = text.indexOf(t.surface, pos); if (idx >= 0) pos = idx + t.surface.length;
    const d = t.details || [];
    if (idx >= 0 && KATA.test(t.surface) && (d[0] === "名詞" || d.length < 8)) {
      const rest = text.slice(idx + t.surface.length), e = ENDS.find(x => rest.startsWith(x) && !(x === "さ" && rest.startsWith("さん")));
      if (e) {
        const lemma = t.surface + (e === "いい" ? "いい" : "い"), known = F.has(lemma) || KANA.has(hira(lemma)), stemKnown = F.has(t.surface) || KANA.has(hira(t.surface));
        if (known || (!stemKnown && !STRICT.has(e))) {
          out.push({ surface: t.surface + e, details: ["形容詞", "自立", "*", "*", "形容詞・アウオ段", e === "い" || e === "いい" ? "基本形" : "連用形", lemma, t.surface + e, "*"] });
          const tail = text.slice(idx + t.surface.length + e.length);
          return tail ? out.concat(tokenizeSmart(tail)) : out;
        }
      }
    }
    out.push(t);
  }
  return out;
}

/* ---------- merge noun compounds that the dictionary lists as one word (審議 + 会 → 審議会) ---------- */
const isN = t => { const d = t.details || []; return (d[0] === "名詞" && d[1] !== "固有名詞" && d[1] !== "数") || d[0] === "接頭詞" };
function merge(toks) {
  const out = [];
  for (let i = 0; i < toks.length;) {
    let done = false;
    if (isN(toks[i])) for (let j = Math.min(toks.length, i + 4); j >= i + 2; j--) {
      const seg = toks.slice(i, j); if (!seg.every(isN) || seg[seg.length - 1].details[0] !== "名詞") continue;
      const s = seg.map(t => t.surface).join("");
      if (F.has(s)) { out.push({ surface: s, details: ["名詞", "一般", "*", "*", "*", "*", s, seg.map(t => t.details[7]).join(""), seg.map(t => t.details[8] || "").join("")] }); i = j; done = true; break }
    }
    if (!done) { out.push(toks[i]); i++ }
  }
  return out;
}

/* ---------- analysis ---------- */
export async function analyse(CUES, group, progress) {
  const M = new Map(); let k = 0;
  for (let ci = 0; ci < CUES.length; ci++) {
    if (progress && ci % 150 === 0) { progress(ci / CUES.length); await new Promise(r => setTimeout(r, 0)) }
    let toks; try { toks = merge(tokenizeSmart(CUES[ci].text)) } catch (e) { continue }
    for (const t of toks) {
      const cl = classify(t); if (cl.skip) continue;
      const d = t.details, surface = t.surface;
      const base = d[6] && d[6] !== "*" ? d[6] : surface;
      const conj = d[5] && d[5] !== "*" && d[5] !== "基本形";      // conjugated form (食べた, 行かない…)
      const rdTok = d[7] && d[7] !== "*" ? hira(d[7]) : "";
      let r = null, rd = rdTok, drop = cl.drop || null;
      if (!drop || drop === "unknown") {
        const lrd = conj ? lemmaReading(base) || "" : rdTok, hit = lookup(base, surface, lrd, conj);
        if (hit) { r = hit.rank; if (conj) rd = hit.reading || lrd || (hasKanji(base) ? "" : hira(base)); else if (hit.reading && !rdTok) rd = hit.reading; drop = null }
        else drop = drop || "unlisted";
      }
      const word = group ? base : surface;
      const key = (hasKanji(word) ? word : hira(word)) + (group && !conj && rdTok && hasKanji(word) ? "|" + rdTok : "") + (drop ? "#" + drop : "");   // ヤバい and やばい are one word
      let o = M.get(key);
      if (!o) { o = { w: word, f: new Map(), c: 0, i: k++, r, rd, drop, o: [] }; M.set(key, o) }
      o.c++; o.f.set(surface, (o.f.get(surface) || 0) + 1);
      if (o.o[o.o.length - 1] !== ci) o.o.push(ci);
    }
  }
  return [...M.values()];
}

/* ---------- subtitle parsing ---------- */
export const cueClean = s => s.replace(/<[^>]*>|\{[^}]*\}/g, "")
  .replace(/\[[^\]]*\]|\([^)]*\)|（[^）]*）|［[^］]*］|【[^】]*】|《[^》]*》|[♪♫♬]/g, " ").replace(/[≪≫]/g, "").replace(/\\[Nn]/g, " ").replace(/[ \t\u3000]+/g, " ");
const secs = s => { const p = s.trim().replace(",", ".").split(":").map(parseFloat); while (p.length < 3) p.unshift(0); return p[0] * 3600 + p[1] * 60 + p[2] };
export const fmt = t => { if (t == null) return "—"; t = Math.floor(t); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0") };
export function parseSubs(raw, fi) {
  raw = raw.replace(/^\ufeff/, "").replace(/\r/g, ""); let cues = [];
  if (/^Dialogue:/m.test(raw)) {
    for (const l of raw.split("\n")) { const m = l.match(/^Dialogue:\s*[^,]*,([^,]*),(?:[^,]*,){7}(.*)$/); if (m) cues.push({ t: secs(m[1]), text: cueClean(m[2]) }) }
    cues.sort((a, b) => a.t - b.t);
  } else if (/-->/.test(raw)) {
    for (const b of raw.split(/\n{2,}/)) { const L = b.split("\n"), k = L.findIndex(l => l.includes("-->")); if (k < 0) continue; cues.push({ t: secs(L[k].split("-->")[0]), text: cueClean(L.slice(k + 1).join("\n")) }) }
    let rep = 0; for (let i = 1; i < cues.length; i++) { const p = cues[i - 1].text.split("\n").map(x => x.trim()); if (cues[i].text.split("\n").some(l => l.trim() && p.includes(l.trim()))) rep++ }
    if (rep > cues.length * .3) { let prev = []; cues = cues.map(c => { const ls = c.text.split("\n").map(x => x.trim()).filter(Boolean); const fresh = ls.filter(l => !prev.includes(l)); prev = ls; return { t: c.t, text: fresh.join(" ") } }) }
  } else {
    let pend = null;
    for (let l of raw.split("\n")) {
      l = l.trim(); if (!l || /^(Search transcript|Chapter \d+)/.test(l)) continue;
      let m = l.match(/^((?:\d{1,2}:)?\d{1,2}:\d{2})\s*(.*)$/);
      if (m) { if (m[2]) cues.push({ t: secs(m[1]), text: cueClean(m[2]) }); else pend = secs(m[1]); continue }
      cues.push({ t: pend, text: cueClean(l) }); pend = null;
    }
  }
  return cues.map(c => ({ f: fi, t: c.t, text: c.text.replace(/\s+/g, " ").trim() })).filter(c => c.text);
}

/* ---------- subtitles built into video files (Matroska: .mkv / .webm) ---------- */
class FR { constructor(f) { this.f = f; this.b = new Uint8Array(0); this.s = 0 }
  async get(p, n) { if (!(p >= this.s && p + n <= this.s + this.b.length)) { this.s = p; this.b = new Uint8Array(await this.f.slice(p, Math.min(p + Math.max(n, 131072), this.f.size)).arrayBuffer()) } return this.b.subarray(p - this.s, Math.min(p - this.s + n, this.b.length)) } }
const vlen = b => b ? Math.clz32(b) - 23 : 0;
function vid(a, i) { const n = vlen(a[i]); let v = 0; for (let k = 0; k < n; k++) v = v * 256 + a[i + k]; return [v, n] }
function vsz(a, i) { const n = vlen(a[i]); let v = a[i] & (255 >> n), u = v === (255 >> n); for (let k = 1; k < n; k++) { v = v * 256 + a[i + k]; if (a[i + k] !== 255) u = false } return [u ? -1 : v, n] }
async function head(r, p) { const a = await r.get(p, 16); if (a.length < 2) return null; const [id, n] = vid(a, 0); if (!n) return null; const [sz, m] = vsz(a, n); if (!m) return null; return { id, sz, hl: n + m, p } }
function kids(a) { const o = []; let i = 0; while (i < a.length - 1) { const [id, n] = vid(a, i); if (!n) break; const [sz, m] = vsz(a, i + n); if (!m) break; const s = i + n + m, e = sz < 0 ? a.length : Math.min(a.length, s + sz); o.push({ id, d: a.subarray(s, e) }); i = e } return o }
const num = d => { let v = 0; for (const x of d) v = v * 256 + x; return v }, str = d => new TextDecoder().decode(d).replace(/\0+$/, "");
function tracksOf(d) { return kids(d).filter(k => k.id === 0xAE).map(te => { const t = {}; for (const k of kids(te.d)) {
  if (k.id === 0xD7) t.n = num(k.d); else if (k.id === 0x83) t.type = num(k.d); else if (k.id === 0x86) t.codec = str(k.d); else if (k.id === 0x22B59C) t.lang = str(k.d); else if (k.id === 0x22B59D) t.bcp = str(k.d); else if (k.id === 0x536E) t.name = str(k.d);
  else if (k.id === 0x6D80) for (const ce of kids(k.d)) if (ce.id === 0x6240) for (const cc of kids(ce.d)) if (cc.id === 0x5034) { t.comp = { a: 0 }; for (const x of kids(cc.d)) { if (x.id === 0x4254) t.comp.a = num(x.d); if (x.id === 0x4255) t.comp.s = x.d } } }
  return t }) }
const isJa = t => /^ja/i.test(t.bcp || "") || /^jpn?$/i.test(t.lang || "") || /japan|日本語/i.test(t.name || "");
const bad = t => /sign|song|forced|comment|歌|看板/i.test(t.name || "") ? 1 : 0;
async function unz(d) { return new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer()) }
export async function mkvSubs(file, say) {
  const r = new FR(file); let p = 0, h;
  while ((h = await head(r, p)) && h.id !== 0x18538067) p += h.hl + Math.max(h.sz, 0);
  if (!h) throw new Error("This doesn't look like a readable .mkv/.webm file.");
  const segEnd = h.sz < 0 ? file.size : h.p + h.hl + h.sz; p = h.p + h.hl;
  let scale = 1e6, want = null, cues = [], cnt = 0; const END = new Set([0x1F43B675, 0x1C53BB6B, 0x1254C367, 0x1043A770, 0x1941A469, 0x114D9B74, 0x1549A966, 0x1654AE6B]);
  async function blk(pos, len, ct) { const a = await r.get(pos, 8), [tn, n] = vsz(a, 0); if (tn !== want.n) return;
    let rel = (a[n] << 8) | a[n + 1]; if (rel > 32767) rel -= 65536; let d = (await r.get(pos, len)).slice(n + 3);
    if (want.comp) { if (want.comp.a === 0) d = await unz(d); else if (want.comp.a === 3 && want.comp.s) { const z = new Uint8Array(want.comp.s.length + d.length); z.set(want.comp.s); z.set(d, want.comp.s.length); d = z } }
    let s = str(d); if (/ASS|SSA/.test(want.codec)) s = s.split(",").slice(8).join(","); else if (/WEBVTT/.test(want.codec)) s = s.split("\n").slice(2).join("\n");
    s = cueClean(s).replace(/\s+/g, " ").trim(); if (s) cues.push({ t: (ct + rel) * scale / 1e9, text: s }) }
  while (p < segEnd && (h = await head(r, p))) {
    if (h.id === 0x1549A966) { for (const k of kids(await r.get(p + h.hl, h.sz))) if (k.id === 0x2AD7B1) scale = num(k.d) }
    else if (h.id === 0x1654AE6B) { const all = tracksOf(await r.get(p + h.hl, h.sz)), subs = all.filter(t => t.type === 17);
      const txt = subs.filter(t => /^S_TEXT\/(UTF8|ASS|SSA|WEBVTT)$/.test(t.codec || "")), ja = txt.filter(isJa).sort((a, b) => bad(a) - bad(b));
      if (!ja.length) { const langs = [...new Set(subs.map(t => (t.name || t.lang || "?") + (txt.includes(t) ? "" : " (image)")))].join(", ");
        throw new Error(subs.length ? `No Japanese text subtitle track found. Tracks in this file: ${langs}.` : "This video has no built-in subtitle tracks.") }
      want = ja[0] }
    else if (h.id === 0x1F43B675 && want) { const ce = h.sz < 0 ? segEnd : p + h.hl + h.sz; let q = p + h.hl, ct = 0, c;
      while (q < ce && (c = await head(r, q))) { if (END.has(c.id)) break;
        if (c.id === 0xE7) ct = num(await r.get(q + c.hl, c.sz));
        else if (c.id === 0xA3) await blk(q + c.hl, c.sz, ct);
        else if (c.id === 0xA0) { let g = q + c.hl; const ge = g + c.sz; let x; while (g < ge && (x = await head(r, g))) { if (x.id === 0xA1) await blk(g + x.hl, x.sz, ct); g += x.hl + x.sz } }
        q += c.hl + Math.max(c.sz, 0); if (++cnt % 300 === 0) say(Math.round(q / file.size * 100)) }
      p = q; continue }
    p += h.hl + Math.max(h.sz, 0) }
  if (!want) throw new Error("No subtitle information found in this file.");
  cues.sort((a, b) => a.t - b.t);
  return { cues, label: `${want.name || "Japanese"} (${want.codec.replace("S_TEXT/", "")})` } }
