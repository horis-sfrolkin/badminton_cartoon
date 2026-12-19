#!/usr/bin/env node
// Съемка мультика cartoon/anim.html (рисуется в 1080x1920) в видео 720x1280, 30 fps — размер под WhatsApp.
// Запуск:            node make_cartoon.js
// Пробные кадры:     node make_cartoon.js --stills 1.5,5.2,10.3 [папка]
// Только звук:       node make_cartoon.js --audio [файл.wav] [--lead bells|synth|accordion|violin|vibes|mandolin] [--music-only]
// Нужны Node 22+, Google Chrome и ffmpeg. Сторонних пакетов нет.
"use strict";
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = __dirname;
const HTML = path.join(ROOT, "cartoon", "anim.html");
const OUT = path.join(ROOT, "8_march_cartoon.mp4");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const FPS = 30, TOTAL = 48, SR = 44100;

// ------------------------------- музыка и звуки ----------------------------
function makeAudio(file, LEAD = "bells", musicOnly = false) { // musicOnly — без звуков событий мультика (для игры); // LEAD — солирующий инструмент: bells, synth, accordion, violin, vibes, mandolin
  const n = TOTAL * SR, buf = new Float32Array(n), TAU = 2 * Math.PI;
  let seed = 8;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823 - 1; };
  const midi = m => 440 * Math.pow(2, (m - 69) / 12);
  const tone = (t0, f, dur, vol, decay, harm = [1], attack = 0.005, vib = 0, out = buf) => {
    const i0 = Math.round(t0 * SR), len = Math.min(Math.round(dur * SR), n - i0);
    for (let k = 0; k < len; k++) {
      const t = k / SR, env = Math.min(1, t / attack, (dur - t) / 0.03) * Math.exp(-t * decay);
      const ph = TAU * f * t + (vib ? vib * Math.sin(TAU * 5.5 * t) : 0);
      let v = 0; for (let h = 0; h < harm.length; h++) v += harm[h] * Math.sin(ph * (h + 1));
      out[i0 + k] += vol * env * v;
    }
  };
  const kick = (t0, vol) => {
    const i0 = Math.round(t0 * SR); let ph = 0;
    for (let k = 0; k < 0.22 * SR && i0 + k < n; k++) { const t = k / SR; ph += TAU * (48 + 95 * Math.exp(-t * 32)) / SR; buf[i0 + k] += vol * Math.exp(-t * 15) * Math.sin(ph); }
  };
  const noise = (t0, dur, vol, decay, bright) => {
    const i0 = Math.round(t0 * SR); let prev = 0, lp = 0;
    for (let k = 0; k < dur * SR && i0 + k < n; k++) {
      const x = rnd(); let v;
      if (bright) { v = x - prev; prev = x; } else { lp += 0.4 * (x - lp); v = lp; }
      buf[i0 + k] += vol * Math.exp(-k / SR * decay) * v;
    }
  };
  // звуки событий
  const pok = (t, vol = 0.5) => { noise(t, 0.05, vol * 0.7, 70, false); tone(t, 520, 0.09, vol * 0.5, 45, [1, 0.4]); };
  const pop = (t, f = 600, vol = 0.3) => { const i0 = Math.round(t * SR); let ph = 0; for (let k = 0; k < 0.12 * SR && i0 + k < n; k++) { const tt = k / SR; ph += TAU * (f + 900 * tt * 8) / SR; buf[i0 + k] += vol * Math.exp(-tt * 28) * Math.sin(ph); } };
  const ding = (t, m = 96, vol = 0.16) => { tone(t, midi(m), 0.9, vol, 5, [1, 0.3, 0.1]); tone(t + 0.07, midi(m + 7), 0.9, vol * 0.8, 5, [1, 0.3]); };
  const whoosh = (t, vol = 0.22) => {
    const i0 = Math.round(t * SR), len = Math.round(0.6 * SR); let lp = 0, lp2 = 0;
    for (let k = 0; k < len && i0 + k < n; k++) { const p = k / len, c = 0.02 + 0.25 * Math.sin(p * Math.PI); lp += c * (rnd() - lp); lp2 += c * (lp - lp2); buf[i0 + k] += vol * 3 * Math.sin(p * Math.PI) ** 2 * lp2; }
  };

  // музыка: тема "Признание в любви" А. Шнитке (из к/ф "Сказка странствий"), до-диез минор, по нотам
  // priznanie_v_ljubvi-a.shnitke.mid (такты 1-16, реприза 17-23 и каданс из коды), но вдвое быстрее — 120 bpm вместо 63 — и с танцевальным
  // ритмом. Восьмая = 0.25 с, такт = 2 с; первые полсекунды — отсчет ударных, затем затакт (0.5-1.0 с), поэтому такты
  // начинаются с 1.0 с, а все смены сцен попадают в доли.
  const beat = 0.5, E = beat / 2, BAR = 4 * beat, S = 1.0;
  const at = (bar, e) => S + (bar - 1) * BAR + e * E;
  const lead = new Float32Array(n);
  // голос с произвольным набором обертонов: parts = [[кратность, громкость, множитель затухания]], det — расстройка в центах,
  // vib — глубина вибрато (доля частоты) с задержкой vibDelay, trem — дрожание громкости, rel — затухание после снятия
  const voice = (t0, m, dur, vol, o) => {
    const f = midi(m), rel = o.rel || 0.05, i0 = Math.round(t0 * SR), len = Math.min(Math.round((dur + rel) * SR), n - i0);
    const att = Math.min(o.att || 0.005, dur * 0.35), det = (o.det || [0]).map(c => Math.pow(2, c / 1200)), parts = o.parts(f).filter(p => p[0] * f < 9000);
    const vr = o.vibRate || 5.8, vd = (o.vib || 0) * f / vr;
    for (let k = 0; k < len; k++) {
      const t = k / SR, ph = TAU * f * t + (vd ? vd * cl((t - (o.vibDelay || 0)) / 0.25) * Math.sin(TAU * vr * t) : 0);
      const env = Math.min(1, t / att) * (t > dur ? Math.max(0, 1 - (t - dur) / rel) : 1) * (o.trem ? 1 + o.trem * Math.sin(TAU * 5 * t) : 1);
      let v = 0;
      for (const d of det) for (const p of parts) v += p[1] * Math.exp(-t * (o.decay || 0) * p[2]) * Math.sin(ph * d * p[0]);
      lead[i0 + k] += vol * env * v / det.length;
    }
  };
  const cl = x => Math.max(0, Math.min(1, x));
  const saw = (nh, shape = () => 1) => f => Array.from({ length: nh }, (_, i) => [i + 1, shape(f * (i + 1), i + 1) / (i + 1), 1]);
  const bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));
  const VOICES = {
    accordion: { parts: saw(10, (fh, h) => h % 2 ? 1 : 0.6), det: [-7, 7], att: 0.03, rel: 0.06 },                     // два язычка в разлив
    violin: { parts: saw(14, fh => 1 + 0.8 * bump(fh, 500, 250) + 1.5 * bump(fh, 2800, 900)), att: 0.07, rel: 0.09, vib: 0.007, vibDelay: 0.15 },
    vibes: { parts: () => [[1, 1, 1], [4, 0.35, 2.5], [10, 0.08, 6]], att: 0.002, rel: 0.5, decay: 1.2, trem: 0.25 },
    bells: { parts: () => [[1, 1, 1], [3, 0.35, 1.2], [6, 0.1, 2]], att: 0.001, rel: 0.5, decay: 5 },                                    // звонкие колокольчики, как в трелях
    pluck: { parts: saw(8), det: [-4, 4], att: 0.002, rel: 0.03, decay: 16 },                                          // двойная струна мандолины
  };
  const ECHO = { bells: 0.35, synth: 0.3, accordion: 0.12, violin: 0.18, vibes: 0.3, mandolin: 0.15 }[LEAD];
  const sing = (t, m, dur, vol = 0.085) => { // голос темы (идет через эхо)
    if (LEAD === "synth") {
      tone(t, midi(m), dur, vol, 0.35, [1, 0.55, 0.3, 0.22, 0.12, 0.06], 0.012, 0.12, lead);
      tone(t, midi(m + 12), Math.min(dur, 0.5), vol * 0.5, 7, [1, 0, 0.3], 0.004, 0, lead);
    } else if (LEAD === "mandolin") { // долгие ноты — тремоло: 16 щипков в секунду с нарастанием и спадом
      const step = E / 4, cnt = Math.max(1, Math.round(dur / step));
      for (let j = 0; j < cnt; j++) voice(t + j * step, m, cnt > 1 ? step : 0.3, vol * (cnt > 1 ? (j % 2 ? 0.75 : 1) * (0.7 + 0.3 * Math.sin(Math.PI * j / cnt)) : 1), VOICES.pluck);
    } else if (LEAD === "bells") { voice(t, m, dur, vol, VOICES.bells); voice(t, m + 12, dur, vol * 0.55, VOICES.bells); voice(t, m + 24, Math.min(dur, 0.2), vol * 0.18, VOICES.bells); }
    else voice(t, m, dur, vol, VOICES[LEAD]);
  };
  const bell = (t, m, vol) => { tone(t, midi(m), 0.4, vol, 9, [1, 0, 0.35]); tone(t, midi(m + 12), 0.2, vol * 0.3, 16, [1]); };
  const pluck = (t, m, vol) => tone(t, midi(m), 0.22, vol, 14, [1, 0.5, 0.3, 0.15], 0.004);
  const stab = (t, ch, vol, dur = 0.13) => ch.forEach((m, i) => tone(t + i * 0.004, midi(m + 12), dur, vol, 12, [1, 0.6, 0.4, 0.25, 0.12], 0.006));
  const bassN = (t, m, vol = 0.22, dur = 0.2) => tone(t, midi(m), dur, vol, 7, [1, 0.6, 0.35, 0.2, 0.1], 0.006);
  const clap = (t, vol) => { noise(t, 0.03, vol, 60, false); noise(t + 0.012, 0.1, vol, 30, false); };
  const snare = (t, vol) => { noise(t, 0.12, vol, 26, true); noise(t, 0.1, vol * 0.8, 30, false); tone(t, 190, 0.08, vol * 0.6, 30, [1]); };
  const slide = (t, vol = 0.06) => { const i0 = Math.round(t * SR); let ph = 0; for (let k = 0; k < 0.32 * SR && i0 + k < n; k++) { const p = k / (0.32 * SR); ph += TAU * (500 + 1300 * p * p) / SR; buf[i0 + k] += vol * Math.sin(p * Math.PI) * Math.sin(ph); } };

  const Cm = [61, 64, 68], Fm = [61, 66, 69], B = [59, 63, 66], Em = [59, 64, 68], A = [61, 64, 69], D6 = [61, 63, 66, 69], G7 = [60, 63, 66, 68];
  const CH = [Cm, Fm, B, Em, A, D6, G7, Cm, Cm, Fm, B, Em, A, D6, G7, Cm, Cm, Fm, B, Em, A, D6, G7, Cm]; // гармония по тактам
  const LAST = 24;
  // первая половина темы (такты 1-8): затакт из четырех шестнадцатых и долгая нота
  const LONG = [68, 81, 78, 80, 78, 75, 72];
  const PICK = [[76, 75, 73, 75], [76, 75, 73, 75], [76, 75, 73, 75], [76, 75, 73, 75], [76, 75, 73, 75], [76, 75, 73, 74], [75, 73, 72, 73]];
  const ROOT_A = [37, 42, 39, 40, 33, 42, 32, 37];                                    // бас левой руки
  const ALT = [[64, 61], [64, 61], [63, 59], [63, 59], [61, 57], [61, 57], [60, 56], [64, 61]]; // ее "качание"
  // вторая половина (такты 9-16): трели терциями и ответ; бас идет вниз половинными
  const TRILL = { 9: [80, 76], 11: [78, 75], 13: [76, 73] };
  const ANSWER = { 10: [80, 85], 12: [78, 83], 14: [76, 81] };
  const BASS_B = { 16: [49, 44, 37, 37], 9: [49, 47, 45, 44], 10: [42, 40, 42, 37], 11: [47, 45, 44, 42], 12: [40, 39, 40, 35], 13: [45, 44, 42, 40], 14: [39, 37, 39, 33], 15: [44, 42, 40, 39] };

  kick(0.02, 0.45); snare(0.25, 0.08); snare(0.375, 0.11); // отсчет перед затактом, чтобы первая нота темы не терялась
  for (let bar = 1; bar <= LAST; bar++) {
    const ch = CH[bar - 1], t0 = at(bar, 0), rep = bar >= 17, ai = bar <= 8 ? bar - 1 : rep ? bar - 17 : -1; // ai — номер такта внутри темы
    if (bar === LAST) { // финал: тоника во весь оркестр
      sing(t0, 73, 1.5, 0.1); bell(t0, 85, 0.14); bell(t0 + 0.06, 97, 0.1);
      stab(t0, Cm, 0.07, 1.4); bassN(t0, 37, 0.34, 1.4); bassN(t0, 25, 0.2, 1.4);
      kick(t0, 0.6); clap(t0, 0.2); noise(t0, 1.4, 0.13, 3.5, true);
      continue;
    }
    // мелодия
    if (ai >= 0 && ai <= 6) {
      PICK[ai].forEach((m, j) => { const t = at(bar, -2 + j * 0.5); sing(t, m, E * 0.5, 0.075); bell(t, m + 12, 0.05); });
      sing(t0, LONG[ai], 5.7 * E, 0.095);
      if (rep) { // в репризе тему эхом повторяет нижняя октава, как в нотах
        PICK[ai].forEach((m, j) => bell(at(bar, 2 + j * 0.5), m - 12, 0.09));
        tone(at(bar, 4), midi(LONG[ai] - 12), 3.6 * E, 0.07, 1.2, [1, 0.5, 0.3, 0.15], 0.01, 0.1);
      }
      if (bar === 7) { sing(at(7, 6), 72, 0.9 * E); sing(at(7, 7), 81, 0.9 * E); }
      if (bar === 23) sing(at(23, 7), 73, 0.9 * E);
    } else if (bar === 8) sing(t0, 81, 7.4 * E, 0.095);
    else if (bar === 16) sing(t0, 73, 5.7 * E, 0.095);
    else if (TRILL[bar] || ANSWER[bar]) {
      const tr = TRILL[bar] || TRILL[bar - 1], ans = ANSWER[bar];
      for (let j = 0; j < (ans ? 4 : 16); j++) bell(at(bar, j * 0.5), tr[j % 2], j % 4 ? 0.085 : 0.12);
      if (ans) {
        sing(at(bar, 2), ans[0], 0.9 * E, 0.09); sing(at(bar, 3), ans[1], 0.9 * E, 0.09);
        sing(at(bar, 4), ans[1], (bar === 14 ? 1.9 : 3.8) * E, 0.1);
        if (bar === 14) { sing(at(14, 6), 78, 0.9 * E, 0.09); sing(at(14, 7), 75, 0.9 * E, 0.09); }
      }
    } else if (bar === 15) { sing(t0, 72, 1.9 * E); sing(at(15, 2), 72, 1.9 * E); sing(at(15, 4), 72, 2.8 * E); sing(at(15, 7), 73, 0.9 * E); }
    // бас: прыгает октавами по восьмым
    for (let e = 0; e < 8; e++) {
      const m = ai >= 0 ? ROOT_A[ai] : BASS_B[bar][e >> 1];
      bassN(at(bar, e), e % 2 ? m + 12 : m, e % 2 ? 0.15 : 0.27);
    }
    // "качание" левой руки щипком (в первой половине) и аккорды на слабые восьмые
    if (ai >= 0) for (let e = 1; e < 8; e++) pluck(at(bar, e), ALT[ai][(e + 1) % 2] + 12, 0.05);
    for (let e = 1; e < 8; e += 2) stab(at(bar, e), ch, bar <= 8 ? 0.04 : 0.05);
    if (bar === 9 || bar === 13 || bar === 17) stab(t0, ch, 0.05, 0.3);
    // ударные: бочка на каждую долю, малый с хлопком на 2 и 4, шестнадцатые хэты
    for (let b = 0; b < 4; b++) kick(t0 + b * beat, 0.4);
    for (const b of [1, 3]) { snare(t0 + b * beat, 0.12); clap(t0 + b * beat, bar >= 9 ? 0.14 : 0.09); }
    for (let j = 0; j < 16; j++) noise(t0 + j * E / 2, j % 4 === 2 ? 0.08 : 0.03, j % 4 === 2 ? 0.07 : j % 2 ? 0.02 : 0.035, j % 4 === 2 ? 40 : 110, true);
    if (bar % 4 === 0) { snare(at(bar, 7), 0.1); snare(at(bar, 7.5), 0.13); kick(at(bar, 7.5), 0.3); }
  }
  // эхо на голосе темы (пунктирная восьмая)
  const dl = Math.round(0.375 * SR);
  let lr = 0; for (let i = 0; i < n; i++) lr += lead[i] * lead[i];
  const lg = (LEAD === "bells" ? 0.08 : 0.092) / Math.sqrt(lr / n); // громкость голоса выравнивается, чтобы инструменты были сравнимы
  for (let i = 0; i < n; i++) buf[i] += lg * (lead[i] + (i >= dl ? ECHO * lead[i - dl] : 0) + (i >= 2 * dl ? ECHO * 0.43 * lead[i - 2 * dl] : 0));
  // перед сменой сцены: дробь малого и "свисток-горка", на смене — тарелка
  const CUTS = [6, 13, 20, 27, 35, 41], [SERVE, SMASH, SOFT, MIXED, IN, FINAL] = CUTS; // начала сцен, как в anim.html
  if (!musicOnly) for (const c of CUTS) {
    for (let j = 0; j < 4; j++) snare(c - beat / 2 + j * beat / 8, 0.05 + j * 0.025);
    slide(c - 0.34);
    noise(c, 0.6, 0.09, 6, true);
  }

  // события мультика (секунды от начала ролика)
  if (!musicOnly) {
  [0.1, 0.28, 0.55].forEach((t, i) => pop(t, 420 + i * 120, i === 2 ? 0.15 : 0.3));
  pop(1.5, 700); pop(1.63, 820);
  for (const c of CUTS) whoosh(c - 0.3);
  pok(SERVE + 1.38); ding(SERVE + 2.4, 91, 0.2);
  pok(SMASH + 1.15, 0.9); noise(SMASH + 1.15, 0.25, 0.3, 14, false);
  [1.24, 1.33, 1.42].forEach((t, i) => pop(SMASH + t, 300 + i * 90, 0.35));
  [1.6, 1.7, 1.8].forEach((t, i) => ding(SMASH + t, 88 + i * 4, 0.09));
  [1, 2, 3].forEach((t, i) => { pok(SOFT + t, 0.3); ding(SOFT + t + 0.95, 86 + i * 3, 0.12); });
  [1.2, 2.5, 3.8, 5.1, 6.4].forEach(t => { pok(MIXED + t, 0.5); pop(MIXED + t + 0.15, 900, 0.12); });
  pok(IN + 1.0, 0.6); ding(IN + 1.15, 93, 0.18);
  [0.6, 0.7, 0.8, 0.9, 1.0].forEach((t, i) => pop(FINAL + t, 500 + i * 90, 0.22));
  ding(FINAL + 1.3, 96, 0.14);
  }

  let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(buf[i]));
  const pcm = Buffer.alloc(44 + n * 4);
  pcm.write("RIFF", 0); pcm.writeUInt32LE(36 + n * 4, 4); pcm.write("WAVEfmt ", 8); pcm.writeUInt32LE(16, 16);
  pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22); pcm.writeUInt32LE(SR, 24); pcm.writeUInt32LE(SR * 4, 28);
  pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34); pcm.write("data", 36); pcm.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const t = i / SR, gain = Math.min(1, t / 0.02, (TOTAL - t) / 0.5);
    const s = Math.round(Math.tanh(1.5 * buf[i] / peak) * 0.85 * gain * 32767);
    pcm.writeInt16LE(s, 44 + i * 4); pcm.writeInt16LE(s, 46 + i * 4);
  }
  fs.writeFileSync(file, pcm);
}

// ------------------------------- Chrome (DevTools Protocol) ----------------
async function openPage(tmp) {
  const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${path.join(tmp, "profile")}`,
    "--remote-allow-origins=*", "--hide-scrollbars", "--no-first-run", "--window-size=1080,1920",
    "--force-device-scale-factor=1", "file://" + HTML + "?capture"], { stdio: ["ignore", "ignore", "pipe"] });
  const port = await new Promise((res, rej) => {
    let err = "";
    chrome.stderr.on("data", d => { err += d; const m = err.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//); if (m) res(+m[1]); });
    chrome.on("exit", () => rej(new Error("Chrome не запустился:\n" + err)));
    setTimeout(() => rej(new Error("Chrome не ответил за 20 секунд")), 20000);
  });
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    target = list.find(t => t.type === "page" && t.url.includes("anim.html"));
    if (!target) await new Promise(r => setTimeout(r, 100));
  }
  if (!target) throw new Error("Страница мультика не открылась");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("Нет связи с Chrome")); });
  let id = 0; const wait = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } };
  const evaluate = expr => new Promise((res, rej) => {
    wait.set(++id, m => {
      if (m.error || m.result.exceptionDetails) rej(new Error(JSON.stringify(m.error || m.result.exceptionDetails).slice(0, 600)));
      else res(m.result.result.value);
    });
    ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression: expr, returnByValue: true } }));
  });
  for (let i = 0; i < 50; i++) { if (await evaluate("typeof frame") === "function") break; await new Promise(r => setTimeout(r, 100)); }
  const grab = async i => Buffer.from((await evaluate(`frame(${i})`)).split(",")[1], "base64");
  return { grab, close: () => { ws.close(); chrome.kill(); } };
}

async function main() {
  const ai = process.argv.indexOf("--audio");
  if (ai > 0) { const f = process.argv[ai + 1] || path.join(ROOT, "music_preview.wav"); const li = process.argv.indexOf("--lead"); makeAudio(f, li > 0 ? process.argv[li + 1] : undefined, process.argv.includes("--music-only")); console.log("Звук:", f); return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cartoon-"));
  const page = await openPage(tmp);
  try {
    const si = process.argv.indexOf("--stills");
    if (si > 0) {
      const dir = process.argv[si + 2] || path.join(ROOT, "_stills");
      fs.mkdirSync(dir, { recursive: true });
      for (const t of process.argv[si + 1].split(",")) fs.writeFileSync(path.join(dir, `t${(+t).toFixed(2)}.jpg`), await page.grab(Math.round(+t * FPS)));
      console.log("Кадры:", dir);
      return;
    }
    const wav = path.join(tmp, "audio.wav");
    makeAudio(wav);
    const ff = spawn("ffmpeg", ["-y", "-v", "error", "-f", "image2pipe", "-framerate", FPS, "-c:v", "mjpeg", "-i", "-", "-i", wav,
      "-vf", "scale=720:1280:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
      "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-profile:v", "high", "-r", FPS,
      "-c:a", "aac", "-b:a", "192k", "-t", TOTAL, "-movflags", "+faststart", OUT].map(String), { stdio: ["pipe", "inherit", "inherit"] });
    const done = new Promise((res, rej) => ff.on("exit", c => c ? rej(new Error("ffmpeg завершился с кодом " + c)) : res()));
    const total = TOTAL * FPS;
    for (let i = 0; i < total; i++) {
      if (!ff.stdin.write(await page.grab(i))) await new Promise(r => ff.stdin.once("drain", r));
      if (i % 60 === 0) process.stdout.write(`\rКадры: ${i}/${total}`);
    }
    ff.stdin.end();
    await done;
    console.log(`\rГотово: ${OUT}          `);
  } finally {
    page.close();
    await new Promise(r => setTimeout(r, 500)); // Chrome дописывает профиль
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch (e) { /* временная папка, не страшно */ }
  }
}
main().catch(e => { console.error(e.message); process.exit(1); });
