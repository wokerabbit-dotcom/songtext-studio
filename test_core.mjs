// Tests der Kernlogik ohne Browser und ohne Abhängigkeiten:  node test_core.mjs
// Liest die gebaute index.html, führt <script id="core"> in einer VM aus und prüft das Ergebnis.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const m = html.match(/<script id="core">([\s\S]*?)<\/script>/);
assert.ok(m, 'script#core nicht gefunden – erst python3 build.py ausführen');
const ctx = { globalThis: {} };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(m[1], ctx);
const C = ctx.SongCore;

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n    ' + e.message); }
}
const syl = (w, lex) => C.syllabifyCore(w, lex).join('·');
let m0 = 0;
const id0 = () => 'b' + (m0++);

console.log('Silben');
test('deutsche Grundwörter', () => {
  assert.equal(syl('Straße'), 'Stra·ße');
  assert.equal(syl('Feuer'), 'Feu·er');
  assert.equal(syl('Leben'), 'Le·ben');
  assert.equal(syl('Kinder'), 'Kin·der');
  assert.equal(syl('Mutter'), 'Mut·ter');
  assert.equal(syl('Fische'), 'Fi·sche');
  assert.equal(syl('Nation'), 'Na·ti·on');
  assert.equal(syl('Schmetterling'), 'Schmet·ter·ling');
  assert.equal(syl('Nacht'), 'Nacht');
  assert.equal(syl('Quatsch'), 'Quatsch');
});
test('Diphthonge zählen als ein Kern', () => {
  assert.equal(C.countSyllables('Leute Bayern Geist Haus Bier'), 2 + 2 + 1 + 1 + 1);
});
test('eingebautes Wörterbuch (Rap-Englisch)', () => {
  assert.equal(syl('yeah'), 'yeah');
  assert.equal(syl('Beat'), 'Beat');
  assert.equal(syl('Money'), 'Mo·ney');
  assert.equal(syl('Familie'), 'Fa·mi·lie');
  assert.equal(syl('time'), 'time');
});
test('persönliches Wörterbuch überschreibt', () => {
  assert.equal(syl('Museum', { museum: ['mu', 'se', 'um'] }), 'Mu·se·um');
  assert.equal(syl('Ideen', { ideen: ['i', 'de', 'en'] }), 'I·de·en');
});
test('Bindestriche und Satzzeichen', () => {
  assert.equal(syl('Hip-Hop'), 'Hip-·Hop');
  const a = C.analyzeLine('„Hallo, Welt!“');
  assert.deepEqual(Array.from(a.syllables, (s) => s.t), ['„Hal', 'lo,', 'Welt!“']);
});
test('Zeilenarten', () => {
  assert.equal(C.lineKind('[Hook]'), 'heading');
  assert.equal(C.lineKind('Part 2:'), 'heading');
  assert.equal(C.lineKind('Intro der Nacht'), 'lyric');
  assert.equal(C.lineKind('-'), 'pause');
  assert.equal(C.lineKind('   '), 'empty');
});

console.log('Vokale, Betonung, Reime');
test('Schwa und vokalisiertes -er', () => {
  const wi = C.wordInfo('Feuer', ['Feu', 'er']);
  assert.deepEqual(Array.from(wi.vowels), ['oi', 'ɐ']);
  assert.equal(C.wordInfo('Leben', ['Le', 'ben']).vowels[1], 'ə');
});
test('Betonung: Präfixe, -ieren, Melodie', () => {
  assert.equal(C.wordInfo('verlieren', C.syllabifyCore('verlieren')).stress, 1);
  assert.equal(C.wordInfo('geben', C.syllabifyCore('geben')).stress, 0);
  assert.equal(C.wordInfo('gelebt', C.syllabifyCore('gelebt')).stress, 1);
  assert.equal(C.wordInfo('Melodie', C.syllabifyCore('Melodie')).stress, 2);
  assert.equal(C.wordInfo('Familie', C.syllabifyCore('Familie')).stress, 1);
  assert.equal(C.wordInfo('studieren', C.syllabifyCore('studieren')).stress, 1);
});
test('Leben / geben / Regen haben denselben Reimklang', () => {
  const k = (w) => C.wordRhyme(w).key;
  assert.equal(k('Leben'), k('geben'));
  assert.equal(k('Leben'), k('Regen'));
  assert.equal(k('Mutter'), k('Futter'));
  assert.equal(k('Herz'), k('Schmerz'));
  assert.notEqual(k('Nacht'), k('Tag'));
  assert.equal(k('Nacht'), k('lacht'));
});
test('Reimgruppen und Reimschema', () => {
  const lines = ['[Part 1]', 'Ich hab das Leben gesehen, ich will es geben',
    'Im Regen stehen, doch wir leben unser Leben', 'Jede Nacht, wenn die Stadt lacht', 'Hab ich an dich gedacht, die ganze Nacht'];
  const an = lines.map((l) => C.analyzeLine(l));
  const r = C.findRhymes(an);
  assert.deepEqual(Array.from(r.scheme), ['', 'A', 'A', 'B', 'B']);
  const g = (li, text) => r.sylGroup[li][an[li].syllables.findIndex((s) => s.core === text)];
  assert.notEqual(g(3, 'Nacht,'.replace(',', '')), null);
  assert.equal(g(3, 'lacht'), g(4, 'Nacht'));
  // Mehrsilber „Leben gesehen“ ↔ „Regen stehen“
  assert.equal(g(1, 'Le'), g(2, 'Re'));
});
test('Funktionswörter reimen nicht mitten in der Zeile', () => {
  const an = ['die Sonne scheint', 'sie wartet hier'].map((l) => C.analyzeLine(l));
  const r = C.findRhymes(an);
  assert.equal(r.sylGroup[0][0], null);
});

console.log('Atempausen');
test('„/“ markiert Atempausen, zählt aber nicht als Silbe', () => {
  const a = C.analyzeLine('Jede Nacht / und ich schreib');
  assert.equal(a.syllables.length, 6);
  assert.deepEqual(Array.from(a.breaths), [2]);
  assert.deepEqual(Array.from(C.analyzeLine('Jede Nacht/ und ich').breaths), [2]);
  assert.deepEqual(Array.from(C.analyzeLine('Nacht /Tag').breaths), [0]);
  assert.deepEqual(Array.from(C.analyzeLine('/ Jede Nacht').breaths), [-1]);
  assert.equal(C.countSyllables('Jede Nacht / und ich schreib'), 6);
});
test('24/7 ist keine Atempause', () => {
  const a = C.analyzeLine('24/7 am Start');
  assert.deepEqual(Array.from(a.breaths), []);
  assert.equal(a.syllables[0].t, '24/7');
});
test('Atempause setzen und wieder entfernen', () => {
  const x = 'Jede Nacht und ich schreib';
  const y = C.toggleBreath(x, 1);
  assert.equal(y, 'Jede Nacht / und ich schreib');
  assert.equal(C.toggleBreath(y, 1), x);
  assert.equal(C.toggleBreath('Jede Nacht/ und', 1), 'Jede Nacht und');
  assert.equal(C.toggleBreath('Jede Nacht /und', 1), 'Jede Nacht und');
  assert.equal(C.toggleBreath('Hallo Welt', -1), '/ Hallo Welt');
  assert.equal(C.toggleBreath('/ Hallo Welt', -1), 'Hallo Welt');
  assert.equal(C.toggleBreath('Hallo Welt', 1), 'Hallo Welt /');
});
test('Atempausen ändern die Markierungen der Wörter nicht', () => {
  const old = C.reconcile([], 'Jede Nacht und ich schreib', {}, id0);
  old[0].syl.forEach((m, k) => { m.pos = k * 6; });
  const neu = C.reconcile(old, 'Jede Nacht / und ich schreib', {}, id0);
  assert.deepEqual(Array.from(neu[0].syl, (m) => m.pos), [0, 6, 12, 18, 24, 30]);
});
test('Statistik: längste Phrase ohne Atem', () => {
  const texts = ['[Part 1]', 'eins zwei drei / vier', 'fünf sechs sieben acht', '-', 'neun zehn'];
  const an = texts.map((t) => C.analyzeLine(t));
  const st = C.stats(an, texts.map((t) => ({ text: t, bars: 1 })), 90, null);
  assert.equal(st.breaths, 1);
  assert.equal(st.longestPhrase, 6);
  assert.equal(st.longestFrom, 1);
  assert.equal(st.longestTo, 2);
});

console.log('Raster & Zeitachse');
test('96 Ticks: Umrechnung 8tel/16tel/32tel/Triolen', () => {
  assert.equal(C.cellTicks(8), 12);
  assert.equal(C.cellTicks(16), 6);
  assert.equal(C.cellTicks(32), 3);
  assert.equal(C.cellTicks(12), 8);
  assert.equal(C.cellTicks(24), 4);
  assert.equal(C.tickToCell(C.cellToTick(5, 16), 32), 10);
  assert.equal(C.tickToCell(C.cellToTick(5, 16), 8), 2);
  assert.equal(C.tickToCell(C.cellToTick(31, 32), 16), 15);
});
test('Auto-Platzierung', () => {
  assert.deepEqual(Array.from(C.autoPlace(4, 16, 1, 'seq')), [0, 6, 12, 18]);
  assert.deepEqual(Array.from(C.autoPlace(4, 16, 1, 'stretch')), [0, 24, 48, 72]);
  const over = C.autoPlace(20, 16, 1, 'seq');
  assert.equal(over[19], 90);
});
test('Zeitachse mit Überschriften, Pausen und Intro', () => {
  const texts = ['[Hook]', 'eins', 'zwei', '', '-', 'drei'];
  const kinds = texts.map(C.lineKind);
  const lines = texts.map((t, i) => ({ text: t, bars: i === 2 ? 2 : 1 }));
  const tl = C.timeline(kinds, lines, 2);
  assert.deepEqual(Array.from(tl.starts), [2, 2, 3, 5, 5, 6]);
  assert.equal(tl.total, 7);
  const loc = C.locate(3.5, tl);
  assert.equal(loc.line, 2);
  assert.equal(loc.tick, 48);
  assert.equal(C.locate(1, tl), null);
});
test('Zählzeiten-Beschriftung', () => {
  assert.equal([0, 1, 2, 3, 4].map((c) => C.countLabel(c, 16)).join(' '), '1 e + a 2');
  assert.equal([0, 1, 2].map((c) => C.countLabel(c, 8)).join(' '), '1 + 2');
  assert.equal([0, 1, 2, 3].map((c) => C.countLabel(c, 12)).join(' '), '1 tri let 2');
});

test('Reihenfolge: folgende Silben rutschen nach hinten', () => {
  const r = C.orderPositions([0, 6, 12, 18], 0, -96, 186, 6);
  assert.deepEqual(Array.from(r), [0, 6, 12, 18]);
  const moved = [30, 6, 12, 18];   // Silbe 0 nach hinten gezogen
  assert.deepEqual(Array.from(C.orderPositions(moved, 0, -96, 186, 6)), [30, 36, 42, 48]);
});
test('Reihenfolge: vorherige Silben weichen nach vorn aus', () => {
  assert.deepEqual(Array.from(C.orderPositions([0, 6, 12, 2], 3, -96, 186, 6)), [-16, -10, -4, 2]);
  // Silbe 2 nach ganz vorn gezogen: die beiden davor müssen nach vorn, stoßen an den Rand 0 → alles rückt nach
  assert.deepEqual(Array.from(C.orderPositions([24, 30, 6, 40], 2, 0, 90, 6)), [0, 6, 12, 40]);
  const r = C.orderPositions([24, 30, 6, 40], 2, 0, 90, 6);
  assert.ok(C.isOrdered(r), 'geordnet: ' + Array.from(r));
  assert.equal(r[2] >= 0, true);
});
test('Reihenfolge: ungesetzte Silben bleiben ungesetzt, Ränder werden eingehalten', () => {
  const r = C.orderPositions([0, null, 10, 12, null, 90], 2, 0, 90, 6);
  assert.equal(r[1], null); assert.equal(r[4], null);
  assert.ok(C.isOrdered(r));
  const full = C.orderPositions([84, 86, 88, 90], 0, 0, 90, 6);
  assert.deepEqual(Array.from(full), [72, 78, 84, 90]);
});
test('Auftakt und Überhang: erlaubter Bereich', () => {
  assert.deepEqual({ ...C.lineRange(1, 16) }, { min: -96, max: 186 });
  assert.deepEqual({ ...C.lineRange(2, 8) }, { min: -96, max: 276 });
});
test('Gewürfelte Zeile reparieren', () => {
  assert.equal(C.isOrdered([0, 12, 6]), false);
  assert.deepEqual(Array.from(C.sortPositions([0, 12, 6, null, 6], 6)), [0, 6, 6 + 6, null, 12 + 6]);
  assert.ok(C.isOrdered(C.sortPositions([30, 0, 30, 12], 6)));
});

console.log('Abgleich beim Bearbeiten');
let n = 0;
const id = () => 'id' + (n++);
test('unveränderte Zeilen behalten Markierungen', () => {
  const old = C.reconcile([], 'Ich hab das Leben\nIm Regen stehen', {}, id);
  old[0].syl[2] = { pos: 12, stress: true, color: 3 };
  const neu = C.reconcile(old, 'Neue erste Zeile\nIch hab das Leben\nIm Regen stehen', {}, id);
  assert.equal(neu[1].id, old[0].id);
  assert.deepEqual({ ...neu[1].syl[2] }, { pos: 12, stress: true, color: 3 });
});
test('geänderte Zeile behält Markierungen unveränderter Wörter', () => {
  const old = C.reconcile([], 'Ich hab das Leben gesehen', {}, id);
  old[0].syl.forEach((s, k) => { s.pos = k * 6; });
  const neu = C.reconcile(old, 'Ich hab das ganze Leben gesehen', {}, id);
  const an = C.analyzeLine(neu[0].text);
  const le = an.syllables.findIndex((s) => s.core === 'Le');
  assert.equal(neu[0].syl[le].pos, 18);
  const ga = an.syllables.findIndex((s) => s.core === 'gan');
  assert.equal(neu[0].syl[ga].pos, null);
  assert.equal(neu[0].syl.length, an.syllables.length);
});
test('Wörterbuch-Änderung passt Silbenanzahl an', () => {
  const old = C.reconcile([], 'Im Museum', {}, id);
  const neu = C.reconcile(old, 'Im Museum', { museum: ['mu', 'se', 'um'] }, id);
  assert.equal(neu[0].syl.length, 4);
});

console.log('Statistik & BPM');
test('Statistik', () => {
  const texts = ['eins zwei drei', 'vier fünf'];
  const an = texts.map((t) => C.analyzeLine(t));
  const st = C.stats(an, texts.map((t) => ({ text: t, bars: 1 })), 90, C.findRhymes(an));
  assert.equal(st.syllables, 5);
  assert.equal(st.bars, 2);
  assert.equal(st.avgPerBar, 2.5);
  assert.ok(Math.abs(st.sylPerSec - 2.5 / (240 / 90)) < 1e-9);
});
test('Tap-Tempo', () => {
  assert.equal(C.tapTempo([0, 500, 1000, 1500, 2000]), 120);
  assert.equal(C.tapTempo([0, 666, 1333, 2000, 2700]) > 85, true);
});
function clickTrack(bpm, seconds, sr, offset) {
  const s = new Float32Array(Math.floor(seconds * sr));
  const beat = 60 / bpm;
  for (let t = offset; t < seconds; t += beat) {
    const i0 = Math.floor(t * sr);
    for (let j = 0; j < sr * 0.03 && i0 + j < s.length; j++) s[i0 + j] = Math.sin(j * 0.3) * Math.exp(-j / (sr * 0.006));
  }
  for (let i = 0; i < s.length; i++) s[i] += (Math.random() - 0.5) * 0.01;
  return s;
}
for (const bpm of [90, 140, 72]) {
  test(`BPM-Erkennung ${bpm}`, () => {
    const det = C.detectBpm(clickTrack(bpm, 30, 22050, 0.25), 22050);
    assert.ok(det, 'kein Ergebnis');
    const ok = Array.from(det.candidates).some((c) => Math.abs(c - bpm) < 1);
    assert.ok(ok, `erkannt ${det.bpm} (${Array.from(det.candidates)})`);
    if (Math.abs(det.bpm - bpm) < 1) {
      const beat = 60 / bpm;
      const d = Math.abs(((det.offset - 0.25) % beat + beat) % beat);
      assert.ok(Math.min(d, beat - d) < 0.03, `Phase ${det.offset}`);
    }
  });
}

test('BPM-Vorschläge enthalten 3:4 (z. B. 76 zu 101)', () => {
  const det = C.detectBpm(clickTrack(76, 30, 22050, 0.2), 22050);
  assert.ok(Array.from(det.candidates).some((c) => Math.abs(c - 76) < 1), 'Kandidaten ' + Array.from(det.candidates));
});
console.log('Lupe & Einrasten');
test('Hüllkurve und Einrasten auf den Kick', () => {
  const sr = 22050, s = clickTrack(95, 10, sr, 0.5);
  const env = C.envelope(s, sr, 200);
  assert.equal(env.length, 2000);
  const hit = C.snapOnset(env, 200, 0.62, 0.25, 0.08);   // zu spät getippt
  assert.ok(hit && Math.abs(hit.t - 0.5) < 0.012, 'eingerastet bei ' + (hit && hit.t));
  const hit2 = C.snapOnset(env, 200, 0.5 + 8 * 60 / 95 - 0.03, 0.06, 0.06);
  assert.ok(Math.abs(hit2.t - (0.5 + 8 * 60 / 95)) < 0.012, 'zweiter Kick ' + hit2.t);
  assert.ok(hit.strength > 3 * C.onsetMedian(env));
});
test('Tempo aus zwei Punkten', () => {
  assert.ok(Math.abs(C.bpmFromTwoPoints(0.5, 0.5 + 32 * 4 * 60 / 95, 33) - 95) < 1e-9);
  assert.equal(C.bpmFromTwoPoints(1, 0.5, 9), null);
});

console.log(`\n${passed} bestanden, ${failed} fehlgeschlagen`);
process.exit(failed ? 1 : 0);
