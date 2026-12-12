import * as JA from "./core.js";
const { parseSubs, fmt, analyse, mkvSubs } = JA;
const $ = id => document.getElementById(id), esc = s => s.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
let CUES = [], names = [], sources = [], data = [], view = [], sk = "rank", sd = -1, bid = 0;
const band = r => r < 5000 ? 0 : r < 10000 ? 1 : r < 20000 ? 2 : r < 40000 ? 3 : 4;
const DROPS = { name: "Names", number: "Numbers", filler: "Fillers", unlisted: "Not in the JPDB list (slang, unknown words, typos)" };

/* ---------- display helpers ---------- */
const when = ci => { const c = CUES[ci]; return (names.length > 1 ? `<small>${esc(names[c.f])}</small> ` : "") + fmt(c.t) };
const reEsc = x => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function snip(text, d) {
  const forms = [...d.f.keys()].sort((a, b) => b.length - a.length).map(reEsc).join("|"), m = new RegExp(forms).exec(text);
  let s = text, a = "", b = "";
  if (m && text.length > 70) { const st = Math.max(0, m.index - 22); s = text.slice(st, m.index + 40); a = st > 0 ? "…" : ""; b = m.index + 40 < text.length ? "…" : "" }
  return a + esc(s).replace(new RegExp("(" + forms + ")", "g"), "<mark>$1</mark>") + b;
}
function occ(d, limit, pin) {
  const n = d.o.length, list = d.o.slice(0, limit || n);
  return list.map(ci => `<div class="oc"><span class="tm" ${pin ? `data-c="${ci}"` : ""}>${when(ci)}</span>${snip(CUES[ci].text, d)}</div>`).join("") +
    (limit && n > limit ? `<div><i>…and ${n - limit} more lines — click the row to pin them all</i></div>` : "");
}
const head = d => `<span class="hw">${esc(d.w)}</span>${d.rd && d.rd !== d.w ? ` <span style="opacity:.7">${esc(d.rd)}</span>` : ""}`;
function pin(d) {
  const det = $("det"); det.hidden = false;
  det.innerHTML = `<div style="display:flex;gap:8px;align-items:center">${head(d)}<span style="flex:1;opacity:.7">rank ${d.r || "—"} · ${d.c}× in ${d.o.length} lines · ${esc([...d.f.keys()].join(", "))}</span></div>` +
    occ(d, 0, true) + (CUES.some(c => c.t != null) ? `<div style="opacity:.6;margin-top:6px;font-size:12px">Click a time to copy that line.</div>` : "");
}

/* ---------- table ---------- */
function render() {
  const T = +$("n").value;
  view = data.filter(d => d.r && d.r > T);
  const val = { word: d => d.w, count: d => d.c, first: d => d.o[0], rank: d => d.r }[sk];
  view.sort((a, b) => { const x = val(a), y = val(b); return (typeof x == "string" ? x.localeCompare(y, "ja") : x - y) * sd || (sk == "first" ? a.i - b.i : a.w.localeCompare(b.w, "ja")) });
  document.querySelectorAll("#th th[data-k]").forEach(h => { h.classList.toggle("on", h.dataset.k == sk); h.classList.toggle("asc", sd > 0) });
  const hid = data.filter(d => d.r && d.r <= T).length, dr = data.filter(d => !d.r);
  $("stats").innerHTML = data.length ? `<span class="pill"><b>${CUES.length}</b> lines</span><span class="pill"><b>${data.length - dr.length}</b> unique words</span><span class="pill"><b>${hid}</b> hidden (rank ≤ ${T})</span><span class="pill"><b>${dr.length}</b> dropped</span><span class="pill hi"><b>${view.length}</b> showing</span>` : "";
  $("empty").textContent = data.length ? (view.length ? "" : "Every word is hidden at this threshold. Lower the number above to see more.") : "Drop a subtitle file above, or paste some text, to get started.";
  $("empty").hidden = !!view.length; $("tw").hidden = !view.length;
  const L = a => a.map(d => esc(d.w) + (d.c > 1 ? "×" + d.c : "")).join("、") || "—";
  $("dr").innerHTML = data.length ? Object.keys(DROPS).map(k => `<div><b>${DROPS[k]}:</b> ${L(dr.filter(d => d.drop === k))}</div>`).join("") : "";
  $("tb").innerHTML = view.map((d, i) => `<tr class="b${band(d.r)}" data-i="${i}"><td>${i + 1}</td><td class="jw">${esc(d.w)}</td><td class="rd">${esc(d.rd && d.rd !== d.w ? d.rd : "")}</td><td class="fm">${esc([...d.f.entries()].sort((a, b) => b[1] - a[1]).map(x => x[0]).join("、"))}</td><td class="n">${d.c}</td><td class="n">${when(d.o[0])}</td><td class="n"><span class="rk">${d.r}</span></td></tr>`).join("");
}
function chips() { $("src").innerHTML = sources.map((s, i) => `<span class="chip">${esc(s.name)}<button data-x="${i}">✕</button></span>`).join("") }

/* ---------- loading sources ---------- */
async function build() {
  const my = ++bid; CUES = []; names = [];
  const all = [...sources], p = $("t").value.trim(); if (p) all.push({ name: "pasted text", raw: p });
  all.forEach((s, i) => { names.push(s.name); for (const c of s.cues || parseSubs(s.raw, i)) CUES.push({ f: i, t: c.t, text: c.text }) });
  chips();
  const d = await analyse(CUES, $("g").checked, f => { if (my === bid) $("msg").textContent = `Analyzing… ${Math.round(f * 100)}%` });
  if (my !== bid) return; data = d; $("msg").textContent = ""; render();
}
async function addVideo(f) {
  const say = m => $("msg").textContent = m;
  try {
    const h = new Uint8Array(await f.slice(0, 12).arrayBuffer());
    if (String.fromCharCode(...h.slice(4, 8)) === "ftyp") throw new Error("MP4/MOV files can't be read in the browser. Extract the subtitles first, e.g. ffmpeg -i video.mp4 -map 0:s:0 subs.srt, then drop the .srt here.");
    if (h[0] !== 0x1A || h[1] !== 0x45) throw new Error("Unsupported video format. Use .mkv or .webm, or drop the subtitle file itself.");
    say(`Scanning ${f.name}…`); const r = await mkvSubs(f, p => say(`Scanning ${f.name}… ${p}%`)), name = `${f.name} · ${r.label}`;
    if (!r.cues.length) throw new Error("The Japanese subtitle track is empty.");
    sources = sources.filter(s => s.name !== name); sources.push({ name, cues: r.cues }); say("");
  } catch (e) { say("⚠ " + e.message) }
}
async function addFiles(files) {
  for (const f of files) {
    if (/\.(mkv|webm|mp4|m4v|mov)$/i.test(f.name) || /^video\//.test(f.type)) { await addVideo(f); continue }
    const raw = await f.text(); sources = sources.filter(s => s.name !== f.name); sources.push({ name: f.name, raw });
  }
  await build();
}
$("f").onchange = e => { addFiles(e.target.files); e.target.value = "" };
$("src").onclick = e => { const x = e.target.dataset.x; if (x != null) { sources.splice(+x, 1); build() } };
["dragover", "dragenter"].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); document.body.classList.add("drop") }));
["dragleave", "drop"].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); document.body.classList.remove("drop") }));
document.addEventListener("drop", e => { if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files) });
$("go").onclick = () => { build(); $("pd").open = false };
$("t").oninput = () => { const n = $("t").value.length; $("pl").textContent = n ? `(${n.toLocaleString()} characters)` : "" };
$("g").onchange = build;
$("th").onclick = e => { const k = e.target.dataset && e.target.dataset.k; if (!k) return; if (k == sk) sd = -sd; else { sk = k; sd = k == "word" || k == "first" ? 1 : -1 } render() };
$("n").oninput = () => { $("r").value = $("n").value; render() }; $("r").oninput = () => { $("n").value = $("r").value; render() };
[2000, 5000, 10000, 20000, 40000].forEach(v => { const b = document.createElement("button"); b.textContent = v / 1000 + "k"; b.onclick = () => { $("n").value = $("r").value = v; render() }; $("ch").appendChild(b) });

/* ---------- hover tooltip, pinned list, exports ---------- */
const tip = $("tip"), tb = $("tb");
tb.onmousemove = e => {
  const tr = e.target.closest("tr"); if (!tr) { tip.hidden = true; return }
  if (tip.dataset.i !== tr.dataset.i) { const d = view[+tr.dataset.i]; tip.innerHTML = `${head(d)} · ${d.o.length} line${d.o.length > 1 ? "s" : ""}` + occ(d, 8); tip.dataset.i = tr.dataset.i }
  tip.hidden = false; tip.style.left = Math.max(6, Math.min(e.clientX + 16, innerWidth - tip.offsetWidth - 10)) + "px"; tip.style.top = Math.max(6, Math.min(e.clientY + 16, innerHeight - tip.offsetHeight - 10)) + "px";
};
tb.onmouseleave = () => { tip.hidden = true; tip.dataset.i = "" };
tb.onclick = e => { const tr = e.target.closest("tr"); if (tr) pin(view[+tr.dataset.i]) };
$("det").onclick = e => { const c = e.target.dataset && e.target.dataset.c; if (c == null || c === "") return; navigator.clipboard.writeText(CUES[+c].text); e.target.classList.add("ok"); setTimeout(() => e.target.classList.remove("ok"), 700) };
document.addEventListener("pointerdown",e=>{const det=$("det");if(!det.hidden&&!det.contains(e.target))det.hidden=true},true);
document.addEventListener("keydown",e=>{if(e.key==="Escape")$("det").hidden=true});

$("csv").onclick = () => {
  const q = s => '"' + String(s).replace(/"/g, '""') + '"';
  const rows = [["Word", "Reading", "Forms", "Count", "JPDB rank", "First seen", "All times"], ...view.map(d => [d.w, d.rd, [...d.f.keys()].join(" "), d.c, d.r, fmt(CUES[d.o[0]].t), d.o.map(ci => (names.length > 1 ? names[CUES[ci].f] + " " : "") + fmt(CUES[ci].t)).join(" ")])];
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map(r => r.map(q).join(",")).join("\n")], { type: "text/csv" })); a.download = "jpdb_words.csv"; a.click();
};
$("cp").onclick = () => navigator.clipboard.writeText(view.map(d => d.w).join("\n")).then(() => { $("cp").textContent = "Copied!"; setTimeout(() => $("cp").textContent = "Copy words", 1200) });

/* ---------- start ---------- */
$("boot").hidden = false;
JA.setup().then(() => { $("boot").hidden = true; document.body.classList.add("ready"); render() })
  .catch(e => { $("boot").textContent = "⚠ Could not load the dictionary: " + e.message + " — open this page through a web server (e.g. GitHub Pages), not by double-clicking the file." });
