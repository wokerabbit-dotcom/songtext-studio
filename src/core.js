/* Songtext-Studio – Kernlogik ohne DOM.
 * Silbentrennung (Heuristik für Deutsch + gängige englische Rap-Wörter),
 * Vokalklassen, Betonungsschätzung, Reimerkennung, Raster-/Takt-Rechnung,
 * Abgleich von Markierungen beim Bearbeiten und BPM-Erkennung.
 * Läuft im Browser (window.SongCore) und in Node (globalThis.SongCore).
 */
(function (root) {
  'use strict';

  /** Ticks pro Takt (4/4). kgV von 8, 16, 32, 12, 24 → Umschalten verliert nichts. */
  var TICKS = 96;
  var SUBDIVISIONS = [8, 16, 32, 12, 24];

  // ---------------------------------------------------------------- Zeichen
  var ACCENTS = { 'á': 'a', 'à': 'a', 'â': 'a', 'é': 'e', 'è': 'e', 'ê': 'e', 'ë': 'e',
    'í': 'i', 'ì': 'i', 'î': 'i', 'ï': 'i', 'ó': 'o', 'ò': 'o', 'ô': 'o',
    'ú': 'u', 'ù': 'u', 'û': 'u' };
  var VOWELS = 'aeiouyäöü';

  function plain(s) {
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      out += ACCENTS[c] || c;
    }
    return out;
  }
  function isVowelAt(lw, i) {
    var c = lw[i];
    if (VOWELS.indexOf(c) < 0) return false;
    if (c === 'u' && i > 0 && lw[i - 1] === 'q') return false;          // qu
    if (c === 'y' && i === 0 && i + 1 < lw.length && VOWELS.indexOf(lw[i + 1]) >= 0) return false; // yeah, Yacht
    if (c === 'y' && i > 0 && i + 1 < lw.length && VOWELS.indexOf(lw[i + 1]) >= 0 &&
        VOWELS.indexOf(lw[i - 1]) >= 0 && lw[i - 1] !== 'a' && lw[i - 1] !== 'e' && lw[i - 1] !== 'o') return false;
    return true;
  }
  /** Zwei Vokalbuchstaben, die zusammen einen Silbenkern bilden. */
  var NUCLEI2 = { ei: 1, ai: 1, au: 1, 'äu': 1, eu: 1, ie: 1, aa: 1, ee: 1, oo: 1,
    ey: 1, ay: 1, oi: 1, oy: 1, ou: 1 };
  var MULTI_CONS = ['sch', 'ch', 'ck', 'ph', 'th', 'qu'];

  function nucleiOf(lw) {
    var res = [];
    var i = 0;
    while (i < lw.length) {
      if (!isVowelAt(lw, i)) { i++; continue; }
      var two = lw.substr(i, 2);
      if (two.length === 2 && NUCLEI2[two] && isVowelAt(lw, i + 1)) {
        res.push([i, i + 2]); i += 2;
      } else {
        res.push([i, i + 1]); i += 1;
      }
    }
    return res;
  }

  function consonantUnits(lw, s, e) {
    var units = [];
    var j = s;
    while (j < e) {
      var hit = null;
      for (var m = 0; m < MULTI_CONS.length; m++) {
        var g = MULTI_CONS[m];
        if (lw.substr(j, g.length) === g && j + g.length <= e) { hit = g; break; }
      }
      var len = hit ? hit.length : 1;
      units.push([j, j + len]);
      j += len;
    }
    return units;
  }

  /** Teilt ein Wort ohne Bindestriche in Silben (Originalschreibung bleibt). */
  function syllabifyPlain(w) {
    var lw = plain(w.toLowerCase());
    var nuc = nucleiOf(lw);
    if (nuc.length <= 1) return [w];
    var cuts = [];
    for (var k = 0; k < nuc.length - 1; k++) {
      var cs = nuc[k][1], ce = nuc[k + 1][0];
      if (ce === cs) { cuts.push(cs); continue; }
      var units = consonantUnits(lw, cs, ce);
      cuts.push(units[units.length - 1][0]);
    }
    var out = [];
    var prev = 0;
    for (var c = 0; c < cuts.length; c++) { out.push(w.slice(prev, cuts[c])); prev = cuts[c]; }
    out.push(w.slice(prev));
    return out.filter(function (x) { return x.length > 0; });
  }

  // ------------------------------------------------------------- Wörterbuch
  /** Eingebaute Korrekturen: v. a. englische Wörter, die im Rap ständig vorkommen. */
  var DEFAULT_LEXICON = {};
  ('yeah ye yeh yo beat beats team dream dreams deal deals real stream cheap feat meal ' +
   'life like nice time times line lines rhyme rhymes style fake game games hate love dope ' +
   'smoke mike vibe vibes wave waves face shine crime five ride side wide white phone home ' +
   'gone done one some come none cause make take sake case place base rose more store core ' +
   'sure pure true blue crew smile while tribe hype type whole bae came same name fame ' +
   'live drive alive? lime prime grind mind kind wise rise eyes size bike hope rope note ' +
   'joke broke stage page rage cage age change range lane rain brain chain plane cash ' +
   'ghetto? queen street sweet speed need feel heat cheese bitch fame shame blame flame cute ' +
   'tune june moon soon mood food fool cool school juice rule huge use house mouse').split(/\s+/)
    .forEach(function (w) { if (w && w.indexOf('?') < 0) DEFAULT_LEXICON[w] = [w]; });
  var DEFAULT_MULTI = {
    okay: 'o-kay', people: 'peo-ple', ghetto: 'ghet-to', alive: 'a-live', forever: 'for-ev-er',
    maybe: 'may-be', baby: 'ba-by', money: 'mo-ney', homie: 'ho-mie', homies: 'ho-mies',
    hustle: 'hus-tle', lifestyle: 'life-style', cypher: 'cy-pher', freestyle: 'free-style',
    business: 'busi-ness', museum: 'mu-se-um', ideen: 'i-de-en', video: 'vi-de-o',
    radio: 'ra-di-o', ferien: 'fe-ri-en', familie: 'fa-mi-lie', linie: 'li-nie',
    lineup: 'line-up', timeline: 'time-line', online: 'on-line', offline: 'off-line',
    whatever: 'what-ev-er', everybody: 'ev-ery-bo-dy', nobody: 'no-bo-dy', somebody: 'some-bo-dy',
    rapper: 'rap-per', hiphop: 'hip-hop', flow: 'flow', flows: 'flows'
  };
  Object.keys(DEFAULT_MULTI).forEach(function (w) { DEFAULT_LEXICON[w] = DEFAULT_MULTI[w].split('-'); });

  function lexKey(core) { return plain(core.toLowerCase()).replace(/[’'`´]/g, ''); }

  /** Wendet ein Wörterbuch-Ergebnis auf die Originalschreibung an. */
  function applyLexicon(core, parts) {
    var lw = core.toLowerCase();
    var joined = parts.join('').toLowerCase();
    if (joined === lw) {
      var out = [], p = 0;
      for (var i = 0; i < parts.length; i++) { out.push(core.substr(p, parts[i].length)); p += parts[i].length; }
      return out;
    }
    // Apostrophe o. Ä. im Original: proportional nach Buchstaben schneiden
    var letters = core.replace(/[’'`´]/g, '');
    if (letters.toLowerCase() === joined) {
      var res = [], pos = 0;
      for (var k = 0; k < parts.length; k++) {
        var need = parts[k].length, piece = '';
        while (pos < core.length && (need > 0 || (k === parts.length - 1))) {
          var ch = core[pos++];
          piece += ch;
          if (!/[’'`´]/.test(ch)) need--;
          if (need === 0 && k < parts.length - 1) break;
        }
        res.push(piece);
      }
      return res;
    }
    return parts.slice();
  }

  /** Silben eines Wortkerns (ohne Satzzeichen außen). lex = Nutzer-Wörterbuch. */
  function syllabifyCore(core, lex) {
    if (!core) return [];
    var key = lexKey(core);
    var hit = (lex && lex[key]) || DEFAULT_LEXICON[key];
    if (hit && hit.length) return applyLexicon(core, hit);
    if (core.indexOf('-') >= 0) {
      var parts = core.split('-');
      var out = [];
      for (var i = 0; i < parts.length; i++) {
        var s = parts[i] ? syllabifyCore(parts[i], lex) : [];
        if (i < parts.length - 1) {
          if (s.length) s[s.length - 1] += '-';
          else if (out.length) out[out.length - 1] += '-';
        }
        out.push.apply(out, s);
      }
      return out.length ? out : [core];
    }
    return syllabifyPlain(core);
  }

  // ------------------------------------------------------------- Zeilenart
  var HEADING_RE = /^\s*\[[^\]]*\]\s*$/;
  var HEADING_WORD_RE = /^\s*(hook|refrain|chorus|part|strophe|verse|bridge|intro|outro|pre-?hook|interlude|skit|parte)\b[^a-zäöüß]*\d*\s*:?\s*$/i;
  var PAUSE_RE = /^\s*(-|–|—|\(pause\)|pause|\.\.\.)\s*$/i;

  function lineKind(text) {
    if (!text || !text.trim()) return 'empty';
    if (HEADING_RE.test(text) || HEADING_WORD_RE.test(text)) return 'heading';
    if (PAUSE_RE.test(text)) return 'pause';
    return 'lyric';
  }

  // ------------------------------------------------------- Vokale & Betonung
  var VMAP = { a: 'a', aa: 'a', e: 'e', ee: 'e', 'ä': 'e', i: 'i', ie: 'i', o: 'o', oo: 'o',
    u: 'u', 'ö': 'ö', 'ü': 'ü', ei: 'ai', ai: 'ai', ey: 'ai', ay: 'ai', eu: 'oi', 'äu': 'oi',
    oi: 'oi', oy: 'oi', au: 'au', ou: 'u' };
  var VOWEL_CLASSES = ['a', 'e', 'i', 'o', 'u', 'ä', 'ö', 'ü', 'ai', 'au', 'oi'];

  var PREFIXES = { be: 1, ge: 1, ver: 1, zer: 1, ent: 1, emp: 1, er: 1 };
  var FUNCTION_WORDS = {};
  ('der die das den dem des ein eine einen einem einer eines und oder aber ich du er sie es wir ihr ' +
   'mich dich sich mir dir uns euch in im an am auf aus bei mit nach von vom vor zu zum zur für um ' +
   'ist bin bist sind seid war hat hab habe hast kann so wie als wenn dass da ja nicht doch noch nur ' +
   'schon mal man the a an and to of on is it i you my me we be the at as or but').split(' ')
    .forEach(function (w) { FUNCTION_WORDS[w] = 1; });

  function nucleusInfo(sylLower, wordLower, isLastSyl) {
    var lw = plain(sylLower);
    var nuc = nucleiOf(lw);
    if (!nuc.length) return null;
    var n = nuc[0];
    var v = lw.slice(n[0], n[1]);
    var cls = VMAP[v] || v;
    var coda = lw.slice(n[1]);
    if (v === 'y') cls = isLastSyl && /y$/.test(wordLower) ? 'i' : 'ü';
    if (v === 'ey' && isLastSyl && /ey$/.test(wordLower) && wordLower.length > 3) cls = 'i';
    // Mehrere Kerne in einer Silbe gibt es nur über das Wörterbuch → englische Schreibung
    if (nuc.length > 1) {
      if (v === 'e' && lw[n[1]] === 'a') {                 // beat, team, real … (yeah bleibt e)
        cls = /ah$/.test(lw) ? 'e' : 'i';
        coda = lw.slice(n[1] + 1);
      } else if (/[^aeiouyäöü]e$/.test(lw) && nuc.length === 2) {   // time, fake, dope …
        if (v === 'i' || v === 'y') cls = 'ai';
        else if (v === 'a') cls = 'e';
        coda = lw.slice(n[1], lw.length - 1);
      }
    }
    return { cls: cls, raw: v, start: n[0], end: n[1], coda: coda };
  }

  var SCHWA_RE = /^[^aeiouyäöü]*e(n|l|m|s|t|nd|ns|st|ls|ms|lt|nt)?$/;
  var ER_RE = /^[^aeiouyäöü]*e(r|rn|rs|rt|rst)$/;

  /** Analysiert ein Wort: Vokalklasse, Schwa-Markierung und geschätzte Betonung je Silbe. */
  function wordInfo(core, syls) {
    var wl = plain(core.toLowerCase()).replace(/[’'`´-]/g, '');
    var n = syls.length;
    var vowels = [], weak = [], codas = [];
    for (var k = 0; k < n; k++) {
      var sl = plain(syls[k].toLowerCase()).replace(/[’'`´-]/g, '');
      var info = nucleusInfo(sl, wl, k === n - 1);
      var cls = info ? info.cls : null;
      var isWeak = false;
      if (info && n >= 2 && k >= 1 && k === n - 1 && info.raw === 'e') {
        if (ER_RE.test(sl)) { cls = 'ɐ'; isWeak = true; }
        else if (SCHWA_RE.test(sl)) { cls = 'ə'; isWeak = true; }
      }
      vowels.push(cls); weak.push(isWeak); codas.push(info ? info.coda : '');
    }
    var stress = 0;
    if (n > 1) {
      var firstLower = plain(syls[0].toLowerCase());
      var laterFull = false;
      for (var j = 1; j < n; j++) if (!weak[j]) laterFull = true;
      if (/(ieren|ierung|ierst|iert)$/.test(wl)) {
        for (var q = n - 1; q >= 0; q--) if (/ie/.test(plain(syls[q].toLowerCase()))) { stress = q; break; }
      } else if (/(tion|sion|ität|ent|ant|ist|ment|är|eur|ier|ur)$/.test(wl) && !weak[n - 1]) {
        stress = n - 1;
      } else if (n >= 3 && /(ei|ie)$/.test(wl)) {
        // Melodie, Polizei – aber Familie, Linie (…i-lie) betonen davor
        stress = (/ie$/.test(wl) && vowels[n - 2] === 'i') ? n - 2 : n - 1;
      } else if (PREFIXES[firstLower] && laterFull) {
        stress = 1;
      }
      if (weak[stress]) stress = 0;
    }
    return { vowels: vowels, weak: weak, codas: codas, stress: stress,
      func: n === 1 && !!FUNCTION_WORDS[wl] };
  }

  function normCoda(c) {
    var s = c.replace(/[^a-zß]/g, '');
    s = s.replace(/^h/, '').replace(/ck/g, 'k').replace(/ß/g, 's').replace(/ss/g, 's')
      .replace(/tz/g, 'ts').replace(/z/g, 'ts').replace(/dt/g, 't').replace(/ph/g, 'f')
      .replace(/v/g, 'f').replace(/chs/g, 'ks').replace(/x/g, 'ks')
      .replace(/([bdfgklmnprt])\1/g, '$1');
    s = s.replace(/b$/, 'p').replace(/d$/, 't').replace(/g$/, 'k');
    return s;
  }

  /** Reimschlüssel eines Wortes ab der betonten Silbe. */
  function rhymeTail(wi) {
    var vs = [], full = 0, hasSchwa = false;
    for (var k = wi.stress; k < wi.vowels.length; k++) {
      var v = wi.vowels[k];
      if (!v) continue;
      if (v === 'ə') { hasSchwa = true; vs.push('ə'); continue; }
      vs.push(v);
      full++;
    }
    if (!full) return null;
    var key = vs.join('-');
    if (full === 1 && !hasSchwa && vs[vs.length - 1] !== 'ɐ') key += '|' + normCoda(wi.codas[wi.vowels.length - 1] || '');
    var vowelsOnly = vs.filter(function (v) { return v !== 'ə'; }).join('-');
    return { key: key, vowels: vowelsOnly, full: full };
  }

  // ------------------------------------------------------------ Zeilenanalyse
  var LEAD_RE = /^[^0-9A-Za-zÀ-ÖØ-öø-ÿĀ-žß]*/;
  var TRAIL_RE = /[^0-9A-Za-zÀ-ÖØ-öø-ÿĀ-žß]*$/;

  /** Ein Token aus lauter Schrägstrichen ist eine Atempause ("… Nacht / und …"). */
  function isBreathToken(tok) { return /^\/+$/.test(tok); }
  function splitPunct(raw) {
    var lead = (raw.match(LEAD_RE) || [''])[0];
    var rest = raw.slice(lead.length);
    var trail = (rest.match(TRAIL_RE) || [''])[0];
    return { lead: lead, core: rest.slice(0, rest.length - trail.length), trail: trail };
  }

  /**
   * Zerlegt eine Zeile in Wörter und Silben.
   * Atempausen: "/" als eigenes Wort oder direkt am Wort ("Nacht/"). Ein "/" im Wort
   * (24/7) ist keine Pause. breaths enthält je Pause den Index der Silbe davor (-1 = Zeilenanfang).
   */
  function analyzeLine(text, lex) {
    var kind = lineKind(text);
    var res = { text: text, kind: kind, words: [], syllables: [], breaths: [] };
    if (kind !== 'lyric') return res;
    function addBreath() {
      var k = res.syllables.length - 1;
      if (res.breaths.indexOf(k) < 0) res.breaths.push(k);
    }
    var tokens = text.split(/\s+/).filter(Boolean);
    for (var t = 0; t < tokens.length; t++) {
      var raw = tokens[t];
      if (isBreathToken(raw)) { addBreath(); continue; }
      var pp = splitPunct(raw);
      var lead = pp.lead, core = pp.core, trail = pp.trail;
      if (lead.indexOf('/') >= 0) { addBreath(); lead = lead.replace(/\//g, ''); }
      var breathAfter = trail.indexOf('/') >= 0;
      if (breathAfter) trail = trail.replace(/\//g, '');
      var word = { raw: raw, lead: lead, core: core, trail: trail, syl: [], first: res.syllables.length };
      if (core) {
        var syls = syllabifyCore(core, lex);
        var wi = wordInfo(core, syls);
        word.syl = syls;
        word.info = wi;
        for (var k = 0; k < syls.length; k++) {
          var shown = (k === 0 ? lead : '') + syls[k] + (k === syls.length - 1 ? trail : '');
          res.syllables.push({ t: shown, core: syls[k], w: res.words.length, i: k,
            vowel: wi.vowels[k], weak: wi.weak[k], stressHint: k === wi.stress && !wi.func && syls.length >= 1 });
        }
      }
      res.words.push(word);
      if (breathAfter) addBreath();
    }
    res.breaths.sort(function (a, b) { return a - b; });
    return res;
  }

  /**
   * Setzt oder entfernt die Atempause nach Wort Nr. wordIdx (Zählung wie analyzeLine().words;
   * -1 = am Zeilenanfang). Gibt den neuen Zeilentext zurück.
   */
  function toggleBreath(text, wordIdx) {
    var parts = text.split(/(\s+)/);
    function isWs(x) { return !x || /^\s+$/.test(x); }
    var tokIdx = -1, wi = -1;
    if (wordIdx >= 0) {
      for (var i = 0; i < parts.length; i++) {
        if (isWs(parts[i]) || isBreathToken(parts[i])) continue;
        wi++;
        if (wi === wordIdx) { tokIdx = i; break; }
      }
      if (tokIdx < 0) return text;
      var pp = splitPunct(parts[tokIdx]);
      if (pp.trail.indexOf('/') >= 0) {
        parts[tokIdx] = pp.lead + pp.core + pp.trail.replace(/\//g, '');
        return parts.join('');
      }
    }
    var j = tokIdx + 1;
    while (j < parts.length && isWs(parts[j])) j++;
    if (j < parts.length && isBreathToken(parts[j])) {
      var from = j, to = j + 1;
      if (from > 0 && isWs(parts[from - 1]) && tokIdx >= 0) from--;
      else if (to < parts.length && isWs(parts[to])) to++;
      parts.splice(from, to - from);
      return parts.join('');
    }
    if (j < parts.length) {
      var np = splitPunct(parts[j]);
      if (np.lead.indexOf('/') >= 0) {
        parts[j] = np.lead.replace(/\//g, '') + np.core + np.trail;
        return parts.join('');
      }
    }
    if (tokIdx < 0) return '/ ' + text.replace(/^\s+/, '');
    parts.splice(tokIdx + 1, 0, ' /');
    return parts.join('');
  }

  function countSyllables(text, lex) {
    return analyzeLine(text, lex).syllables.length;
  }

  // --------------------------------------------------------------- Reime
  /**
   * Findet Reimgruppen im ganzen Song. analyses = Ergebnis von analyzeLine je Zeile.
   * Rückgabe: { sylGroup: [ [gruppe|null je Silbe] je Zeile ], groups: [{key, color, count}],
   *            scheme: [Buchstabe|'' je Zeile] }
   */
  function findRhymes(analyses, opts) {
    var windowSize = (opts && opts.window) || 3;
    var sylGroup = analyses.map(function (a) { return a.syllables.map(function () { return null; }); });
    var groups = [];
    var groupIndex = {};
    function groupFor(key) {
      if (!(key in groupIndex)) { groupIndex[key] = groups.length; groups.push({ key: key, color: groups.length, count: 0 }); }
      return groupIndex[key];
    }

    // Kandidaten sammeln
    var multi = [], single = [];
    analyses.forEach(function (a, li) {
      if (a.kind !== 'lyric') return;
      var words = a.words.filter(function (w) { return w.syl.length; });
      var lastIdx = words.length - 1;
      for (var k = 0; k < words.length; k++) {
        var w = words[k];
        var tail = rhymeTail(w.info);
        if (!tail) continue;
        var tailSyl = [];
        for (var s = w.first + w.info.stress; s < w.first + w.syl.length; s++) tailSyl.push(s);
        if (!w.info.func || k === lastIdx) {
          single.push({ key: tail.key, line: li, syl: tailSyl, end: k === lastIdx });
        }
        if (k > 0) {
          var p = words[k - 1];
          var pt = rhymeTail(p.info);
          if (pt && !p.info.func) {
            var full = pt.full + tail.full;
            if (full >= 2) {
              var pSyl = [];
              for (var s2 = p.first + p.info.stress; s2 < p.first + p.syl.length; s2++) pSyl.push(s2);
              var pVowels = p.info.vowels.slice(p.info.stress).filter(Boolean).join('-');
              var tVowels = w.info.vowels.slice(w.info.stress).filter(Boolean).join('-');
              multi.push({ key: 'M:' + pVowels + '+' + tVowels, line: li, syl: pSyl.concat(tailSyl) });
            }
          }
        }
      }
    });

    function mark(cands, minOther) {
      var byKey = {};
      cands.forEach(function (c) { (byKey[c.key] = byKey[c.key] || []).push(c); });
      Object.keys(byKey).forEach(function (key) {
        var list = byKey[key];
        if (list.length < 2) return;
        for (var i = 0; i < list.length; i++) {
          var c = list[i];
          var partner = false;
          for (var j = 0; j < list.length && !partner; j++) {
            if (i === j) continue;
            var o = list[j];
            var d = Math.abs(o.line - c.line);
            if (d > windowSize) continue;
            if (d === 0) {
              // gleiche Zeile: nur wenn sich die Silben nicht überschneiden
              var overlap = o.syl.some(function (x) { return c.syl.indexOf(x) >= 0; });
              if (overlap) continue;
            }
            partner = true;
          }
          if (!partner) continue;
          var free = c.syl.every(function (s) { return sylGroup[c.line][s] === null; });
          if (!free && minOther) continue;
          var g = groupFor(key);
          c.syl.forEach(function (s) { if (sylGroup[c.line][s] === null) { sylGroup[c.line][s] = g; groups[g].count++; } });
        }
      });
    }
    mark(multi, false);
    mark(single, true);

    // Reimschema am Zeilenende, abschnittsweise
    var scheme = analyses.map(function () { return ''; });
    var sectionEnds = [];
    var letter = 0;
    analyses.forEach(function (a, li) {
      if (a.kind === 'heading') { sectionEnds = []; letter = 0; return; }
      if (a.kind !== 'lyric') return;
      var words = a.words.filter(function (w) { return w.syl.length; });
      if (!words.length) return;
      var tail = rhymeTail(words[words.length - 1].info);
      if (!tail) return;
      var found = null;
      for (var i = sectionEnds.length - 1; i >= 0; i--) {
        if (sectionEnds[i].key === tail.key) { found = sectionEnds[i].letter; break; }
      }
      if (found === null) {
        for (var j = sectionEnds.length - 1; j >= 0; j--) {
          if (sectionEnds[j].vowels === tail.vowels) { found = sectionEnds[j].letter; break; }
        }
      }
      if (found === null) { found = String.fromCharCode(65 + (letter % 26)); letter++; }
      scheme[li] = found;
      sectionEnds.push({ key: tail.key, vowels: tail.vowels, letter: found });
    });

    return { sylGroup: sylGroup, groups: groups, scheme: scheme };
  }

  /** Reim-Kern eines einzelnen Wortes (für den Reimfinder). */
  function wordRhyme(word, lex) {
    var a = analyzeLine(word, lex);
    var w = a.words.filter(function (x) { return x.syl.length; }).pop();
    if (!w) return null;
    var t = rhymeTail(w.info);
    return t ? { key: t.key, vowels: t.vowels, word: w.core } : null;
  }

  // ------------------------------------------------------- Raster & Zeitachse
  function cellTicks(sub) { return TICKS / sub; }
  function tickToCell(tick, sub) { return Math.floor(tick / cellTicks(sub) + 1e-9); }
  function cellToTick(cell, sub) { return Math.round(cell * cellTicks(sub)); }
  function snapTick(tick, sub) { return cellToTick(Math.round(tick / cellTicks(sub)), sub); }

  /** Verteilt n Silben auf das Raster: 'seq' = nacheinander, 'stretch' = gleichmäßig. */
  function autoPlace(n, sub, bars, mode) {
    var cells = sub * (bars || 1);
    var res = [];
    if (!n) return res;
    for (var i = 0; i < n; i++) {
      var c;
      if (mode === 'stretch') c = Math.floor(i * cells / n);
      else c = Math.min(i, cells - 1);
      res.push(cellToTick(c, sub));
    }
    return res;
  }

  /** Erlaubter Bereich für Silben einer Zeile in Ticks: ein Takt Auftakt davor, ein Takt Überhang danach. */
  function lineRange(bars, sub) { return { min: -TICKS, max: (bars || 1) * TICKS + TICKS - cellTicks(sub) }; }

  /**
   * Hält die Silben einer Zeile in Textreihenfolge (eine Silbe pro Kästchen).
   * pos: Array mit Ticks oder null; k: die gerade gesetzte Silbe (bleibt, wo sie ist, sofern Platz ist).
   * Folgende Silben rutschen nach hinten, vorherige nach vorn – jeweils nur so weit wie nötig.
   */
  function orderPositions(pos, k, min, max, step) {
    var out = pos.slice();
    var placed = function (j) { return out[j] !== null && out[j] !== undefined; };
    if (k !== null && k !== undefined && placed(k)) out[k] = Math.max(min, Math.min(max, out[k]));
    var start = (k !== null && k !== undefined && placed(k)) ? k : -1;
    // vorwärts ab k
    var last = start >= 0 ? out[start] : null;
    for (var j = start + 1; j < out.length; j++) {
      if (!placed(j)) continue;
      if (last !== null && out[j] < last + step) out[j] = last + step;
      last = out[j];
    }
    // rückwärts ab k
    var next = start >= 0 ? out[start] : null;
    for (var q = (start >= 0 ? start : out.length) - 1; q >= 0; q--) {
      if (!placed(q)) continue;
      if (next !== null && out[q] > next - step) out[q] = next - step;
      next = out[q];
    }
    // Ränder: hinten zu weit → von hinten zusammenschieben, vorn zu weit → von vorn
    var hi = max;
    for (var r = out.length - 1; r >= 0; r--) { if (!placed(r)) continue; if (out[r] > hi) out[r] = hi; hi = out[r] - step; }
    var lo = min;
    for (var u = 0; u < out.length; u++) { if (!placed(u)) continue; if (out[u] < lo) out[u] = lo; lo = out[u] + step; }
    return out;
  }

  /** Prüft, ob die gesetzten Silben in Textreihenfolge stehen. */
  function isOrdered(pos) {
    var last = -Infinity;
    for (var i = 0; i < pos.length; i++) {
      if (pos[i] === null || pos[i] === undefined) continue;
      if (pos[i] <= last) return false;
      last = pos[i];
    }
    return true;
  }

  /** Repariert eine gewürfelte Zeile: dieselben Positionen, aber in Textreihenfolge verteilt. */
  function sortPositions(pos, step) {
    var vals = pos.filter(function (p) { return p !== null && p !== undefined; }).sort(function (a, b) { return a - b; });
    var i = 0, out = pos.map(function (p) { return (p === null || p === undefined) ? p : vals[i++]; });
    for (var j = 1, last = null; j <= out.length; j++) {
      var v = out[j - 1];
      if (v === null || v === undefined) continue;
      if (last !== null && v <= last) out[j - 1] = last + step;
      last = out[j - 1];
    }
    return out;
  }

  /** Takte je Zeile (Überschriften/Leerzeilen = 0). */
  function barsOf(kind, line) {
    if (kind === 'heading' || kind === 'empty') return 0;
    var b = line && line.bars;
    return b && b > 0 ? b : 1;
  }

  /** Startbalken jeder Zeile: { starts, bars, total }. */
  function timeline(kinds, lines, introBars) {
    var starts = [], bars = [];
    var cur = introBars || 0;
    for (var i = 0; i < kinds.length; i++) {
      var b = barsOf(kinds[i], lines[i]);
      starts.push(cur); bars.push(b);
      cur += b;
    }
    return { starts: starts, bars: bars, total: cur };
  }

  function barSeconds(bpm) { return 4 * 60 / (bpm || 90); }

  /** Liefert zu einer Taktposition (Gleitkomma) die Zeile und den Tick darin. */
  function locate(barPos, tl) {
    for (var i = 0; i < tl.starts.length; i++) {
      if (!tl.bars[i]) continue;
      if (barPos >= tl.starts[i] && barPos < tl.starts[i] + tl.bars[i]) {
        return { line: i, tick: (barPos - tl.starts[i]) * TICKS };
      }
    }
    return null;
  }

  // ------------------------------------------------------- Abgleich beim Bearbeiten
  function blankSyl() { return { pos: null, stress: false, color: 0 }; }

  /**
   * Überträgt Markierungen (Rasterposition, Betonung, Farbe) von den alten Zeilen auf
   * einen neuen Text. Unveränderte Zeilen behalten alles; geänderte Zeilen behalten
   * die Markierungen unveränderter Wörter (gleiches Wort, gleiche Silbenzahl).
   * oldLines: [{id, text, bars, syl:[{pos,stress,color}]}]
   */
  function reconcile(oldLines, newText, lex, makeId) {
    var texts = newText.replace(/\r\n?/g, '\n').split('\n');
    var used = {};
    var oldAn = oldLines.map(function (l) { return analyzeLine(l.text, lex); });
    var byText = {};
    oldLines.forEach(function (l, i) { (byText[l.text] = byText[l.text] || []).push(i); });

    function takeExact(text, idx) {
      var cands = byText[text];
      if (!cands) return -1;
      var best = -1, bestD = Infinity;
      cands.forEach(function (c) {
        if (used[c]) return;
        var d = Math.abs(c - idx);
        if (d < bestD) { bestD = d; best = c; }
      });
      return best;
    }

    var result = [];
    var pending = [];
    texts.forEach(function (text, idx) {
      var ex = takeExact(text, idx);
      if (ex >= 0) {
        used[ex] = true;
        var ol = oldLines[ex];
        var an = analyzeLine(text, lex);
        var syl = an.syllables.map(function (s, k) { return copySyl(ol.syl && ol.syl[k]); });
        if (!ol.syl || ol.syl.length !== an.syllables.length) syl = transferByWords(oldAn[ex], ol, an);
        result[idx] = { id: ol.id, text: text, bars: ol.bars || 1, syl: syl };
      } else {
        pending.push(idx);
      }
    });
    // geänderte Zeilen: nächstgelegene unbenutzte alte Zeile mit ähnlichen Wörtern
    pending.forEach(function (idx) {
      var text = texts[idx];
      var an = analyzeLine(text, lex);
      var best = -1, bestScore = 0;
      for (var c = Math.max(0, idx - 3); c <= Math.min(oldLines.length - 1, idx + 3); c++) {
        if (used[c]) continue;
        var sc = wordOverlap(oldAn[c], an) - Math.abs(c - idx) * 0.01;
        if (sc > bestScore) { bestScore = sc; best = c; }
      }
      if (best >= 0 && bestScore >= 0.3) {
        used[best] = true;
        var ol = oldLines[best];
        result[idx] = { id: ol.id, text: text, bars: ol.bars || 1, syl: transferByWords(oldAn[best], ol, an) };
      } else {
        result[idx] = { id: makeId ? makeId() : String(Math.random()).slice(2), text: text, bars: 1,
          syl: an.syllables.map(blankSyl) };
      }
    });
    return result;
  }

  function copySyl(s) {
    if (!s) return blankSyl();
    return { pos: s.pos === undefined ? null : s.pos, stress: !!s.stress, color: s.color || 0 };
  }

  function wordOverlap(a, b) {
    var aw = a.words.map(function (w) { return w.core.toLowerCase(); }).filter(Boolean);
    var bw = b.words.map(function (w) { return w.core.toLowerCase(); }).filter(Boolean);
    if (!aw.length || !bw.length) return 0;
    var hits = 0, pool = aw.slice();
    bw.forEach(function (w) { var i = pool.indexOf(w); if (i >= 0) { hits++; pool.splice(i, 1); } });
    return hits / Math.max(aw.length, bw.length);
  }

  function transferByWords(oldAn, oldLine, newAn) {
    var out = newAn.syllables.map(blankSyl);
    var oldSyl = oldLine.syl || [];
    var usedW = {};
    newAn.words.forEach(function (nw, ni) {
      if (!nw.syl.length) return;
      var key = nw.core.toLowerCase();
      var best = -1, bestD = Infinity;
      oldAn.words.forEach(function (ow, oi) {
        if (usedW[oi] || ow.core.toLowerCase() !== key || ow.syl.length !== nw.syl.length) return;
        var d = Math.abs(oi - ni);
        if (d < bestD) { bestD = d; best = oi; }
      });
      if (best < 0) return;
      usedW[best] = true;
      var ow = oldAn.words[best];
      for (var k = 0; k < nw.syl.length; k++) out[nw.first + k] = copySyl(oldSyl[ow.first + k]);
    });
    return out;
  }

  // ------------------------------------------------------------ Statistik
  function stats(analyses, lines, bpm, rhymes) {
    var syl = 0, bars = 0, words = 0, uniq = {}, perBar = [], rhymeSyl = 0;
    analyses.forEach(function (a, i) {
      if (a.kind === 'pause') { bars += barsOf('pause', lines[i]); perBar.push(0); return; }
      if (a.kind !== 'lyric') return;
      var b = barsOf('lyric', lines[i]);
      bars += b;
      syl += a.syllables.length;
      perBar.push(a.syllables.length / b);
      a.words.forEach(function (w) { if (w.core) { words++; uniq[w.core.toLowerCase()] = 1; } });
      if (rhymes) rhymes.sylGroup[i].forEach(function (g) { if (g !== null) rhymeSyl++; });
    });
    // Atempausen und längste Phrase ohne Luftholen (Abschnitte und Pausentakte trennen Phrasen)
    var breaths = 0, run = 0, longest = 0, runStart = -1, longestFrom = -1, longestTo = -1;
    analyses.forEach(function (a, i) {
      if (a.kind !== 'lyric') { run = 0; runStart = -1; return; }
      var br = a.breaths || [];
      breaths += br.length;
      var prev = -1;
      br.concat([a.syllables.length - 1]).forEach(function (k, idx) {
        var isBreath = idx < br.length;
        var seg = k - prev;
        if (seg > 0) {
          if (runStart < 0) runStart = i;
          run += seg;
          if (run > longest) { longest = run; longestFrom = runStart; longestTo = i; }
        }
        if (isBreath) { run = 0; runStart = -1; }
        prev = k;
      });
    });
    var avg = bars ? syl / bars : 0;
    return {
      breaths: breaths, longestPhrase: longest, longestFrom: longestFrom, longestTo: longestTo,
      syllables: syl, bars: bars, words: words, unique: Object.keys(uniq).length,
      avgPerBar: avg, maxPerBar: perBar.length ? Math.max.apply(null, perBar) : 0,
      perBar: perBar, sylPerSec: bpm ? avg / barSeconds(bpm) : 0,
      rhymeDensity: syl ? rhymeSyl / syl : 0,
      seconds: bpm ? bars * barSeconds(bpm) : 0
    };
  }

  // ------------------------------------------------------------ BPM
  /**
   * Schätzt Tempo und Beat-Phase aus Mono-Samples.
   * Rückgabe: { bpm, offset (Sekunden bis zum ersten Schlag), candidates:[bpm…], confidence }
   */
  function detectBpm(samples, sampleRate, opts) {
    opts = opts || {};
    var minBpm = opts.minBpm || 60, maxBpm = opts.maxBpm || 200;
    var fps = 200;
    var hop = Math.max(1, Math.round(sampleRate / fps));
    var realFps = sampleRate / hop;
    var nFrames = Math.floor(samples.length / hop);
    if (nFrames < realFps * 4) return null;
    var env = new Float32Array(nFrames);
    for (var f = 0; f < nFrames; f++) {
      var sum = 0, base = f * hop;
      for (var j = 0; j < hop; j += 2) { var x = samples[base + j] || 0; sum += x * x; }
      env[f] = Math.log(1 + 1000 * Math.sqrt(sum / (hop / 2)));
    }
    var onset = new Float32Array(nFrames);
    for (var g = 1; g < nFrames; g++) { var d = env[g] - env[g - 1]; onset[g] = d > 0 ? d : 0; }
    // gleitenden Mittelwert abziehen → Spitzen statt Lautstärke
    var w = Math.round(realFps * 0.25), acc = 0, avg = new Float32Array(nFrames);
    for (var h = 0; h < nFrames; h++) {
      acc += onset[h];
      if (h >= w) acc -= onset[h - w];
      avg[h] = acc / Math.min(h + 1, w);
    }
    for (var m = 0; m < nFrames; m++) { var v = onset[m] - avg[m]; onset[m] = v > 0 ? v : 0; }

    var minLag = Math.floor(realFps * 60 / maxBpm), maxLag = Math.ceil(realFps * 60 / minBpm);
    var ac = new Float64Array(maxLag + 2);
    for (var lag = minLag; lag <= maxLag + 1; lag++) {
      var s = 0;
      for (var i = 0; i + lag < nFrames; i++) s += onset[i] * onset[i + lag];
      ac[lag] = s / (nFrames - lag);
    }
    // Kandidaten: lokale Maxima, bevorzugt 70–180 BPM
    var peaks = [];
    for (var L = minLag + 1; L <= maxLag; L++) {
      if (ac[L] > ac[L - 1] && ac[L] >= ac[L + 1]) {
        var bpmL = 60 * realFps / L;
        var weight = Math.exp(-0.5 * Math.pow(Math.log2(bpmL / 110) / 0.9, 2));
        peaks.push({ lag: L, score: ac[L] * (0.6 + 0.4 * weight) });
      }
    }
    if (!peaks.length) return null;
    peaks.sort(function (a, b) { return b.score - a.score; });
    var best = peaks[0].lag;
    var y0 = ac[best - 1], y1 = ac[best], y2 = ac[best + 1];
    var denom = y0 - 2 * y1 + y2;
    var shift = denom ? 0.5 * (y0 - y2) / denom : 0;
    var roughBpm = 60 * realFps / (best + shift);

    // Feinsuche mit Kammfilter → Tempo + Phase
    function comb(bpm) {
      var period = 60 * realFps / bpm;
      var bestPhase = 0, bestScore = -1;
      var steps = Math.ceil(period);
      for (var ph = 0; ph < steps; ph++) {
        var sc = 0, cnt = 0;
        for (var t = ph; t < nFrames; t += period) {
          var idx = Math.round(t);
          sc += Math.max(onset[idx] || 0, onset[idx - 1] || 0, onset[idx + 1] || 0);
          cnt++;
        }
        sc /= cnt || 1;
        if (sc > bestScore) { bestScore = sc; bestPhase = ph; }
      }
      return { score: bestScore, phase: bestPhase };
    }
    var top = { bpm: roughBpm, score: -1, phase: 0 };
    for (var b = roughBpm - 1.5; b <= roughBpm + 1.5; b += 0.05) {
      var r = comb(b);
      if (r.score > top.score) top = { bpm: b, score: r.score, phase: r.phase };
    }
    var bpm = top.bpm;
    var rounded = Math.round(bpm);
    if (Math.abs(bpm - rounded) < 0.35) bpm = rounded; else bpm = Math.round(bpm * 10) / 10;
    var cands = [bpm];
    // Häufige Verwechslungen: doppelt/halb und 4:3 bzw. 3:4 (Triolen-Gefühl, z. B. 101 statt 76)
    [bpm * 2, bpm / 2, bpm * 0.75, bpm * 1.5].forEach(function (c) {
      var r = Math.abs(c - Math.round(c)) < 0.35 ? Math.round(c) : Math.round(c * 10) / 10;
      if (r >= 55 && r <= 210 && cands.indexOf(r) < 0) cands.push(r);
    });
    var meanAc = 0, cntAc = 0;
    for (var z = minLag; z <= maxLag; z++) { meanAc += ac[z]; cntAc++; }
    meanAc /= cntAc || 1;
    var confidence = Math.max(0, Math.min(1, (ac[best] / (meanAc || 1) - 1) / 3));
    return { bpm: bpm, offset: top.phase / realFps, candidates: cands, confidence: confidence };
  }

  /**
   * Fein aufgelöste Hüllkurve (Spitzenwert je Frame, 0–255) für die Lupe und das Einrasten auf Schläge.
   * fps = Frames pro Sekunde (Standard 200 → 5 ms).
   */
  function envelope(samples, sampleRate, fps) {
    fps = fps || 200;
    var hop = sampleRate / fps, n = Math.floor(samples.length / hop);
    var out = new Array(n), mx = 1e-9, raw = new Float32Array(n);
    for (var f = 0; f < n; f++) {
      var a = Math.floor(f * hop), b = Math.floor((f + 1) * hop), m = 0;
      for (var i = a; i < b; i++) { var v = samples[i]; if (v < 0) v = -v; if (v > m) m = v; }
      raw[f] = m; if (m > mx) mx = m;
    }
    for (var g = 0; g < n; g++) out[g] = Math.round(Math.sqrt(raw[g] / mx) * 255);
    return out;
  }

  /** Einsatzstärke je Frame: Anstieg gegenüber den drei Frames davor. */
  function onsetAt(env, f) {
    if (f < 1 || f >= env.length) return 0;
    var prev = Math.max(env[f - 1] || 0, (env[f - 2] || 0) * 0.9, (env[f - 3] || 0) * 0.8);
    return Math.max(0, env[f] - prev);
  }

  /**
   * Sucht im Fenster [t-before, t+after] den stärksten Einsatz (Kick/Snare-Anschlag).
   * Rückgabe { t, strength } oder null.
   */
  function snapOnset(env, fps, t, before, after) {
    if (!env || !env.length) return null;
    var a = Math.max(1, Math.floor((t - before) * fps)), b = Math.min(env.length - 1, Math.ceil((t + after) * fps));
    var best = -1, bestF = -1;
    for (var f = a; f <= b; f++) { var o = onsetAt(env, f); if (o > best) { best = o; bestF = f; } }
    if (bestF < 0 || best <= 0) return null;
    // Anschlag beginnt kurz vor dem Spitzen-Frame: auf den Anfang des steilsten Anstiegs legen
    return { t: (bestF - 0.5) / fps, strength: best };
  }

  /** Typische Einsatzstärke (Median) zum Einschätzen, ob ein gefundener Einsatz deutlich ist. */
  function onsetMedian(env) {
    var vals = [];
    for (var f = 1; f < env.length; f += 3) vals.push(onsetAt(env, f));
    vals.sort(function (x, y) { return x - y; });
    return vals.length ? vals[Math.floor(vals.length * 0.5)] : 0;
  }

  /** Tempo aus zwei Punkten: Beginn Takt 1 und Beginn Takt n (4/4). */
  function bpmFromTwoPoints(t1, tn, n) {
    if (n <= 1 || tn <= t1) return null;
    return (n - 1) * 4 * 60 / (tn - t1);
  }

  /** Peaks (min/max je Abschnitt) für die Wellenform-Anzeige. */
  function peaks(samples, buckets) {
    var out = new Float32Array(buckets * 2);
    var size = samples.length / buckets;
    for (var b = 0; b < buckets; b++) {
      var s = Math.floor(b * size), e = Math.floor((b + 1) * size);
      var mn = 0, mx = 0;
      var step = Math.max(1, Math.floor((e - s) / 400));
      for (var i = s; i < e; i += step) { var v = samples[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
      out[b * 2] = mn; out[b * 2 + 1] = mx;
    }
    return out;
  }

  /** Mittelwert aus Tap-Tempo-Zeitstempeln (ms). */
  function tapTempo(times) {
    if (times.length < 2) return null;
    var ds = [];
    for (var i = 1; i < times.length; i++) ds.push(times[i] - times[i - 1]);
    ds.sort(function (a, b) { return a - b; });
    var mid = ds[Math.floor(ds.length / 2)];
    var good = ds.filter(function (d) { return Math.abs(d - mid) < mid * 0.25; });
    var mean = good.reduce(function (a, b) { return a + b; }, 0) / good.length;
    return Math.round(60000 / mean * 10) / 10;
  }

  /** Zählzeit-Beschriftung für eine Rasterzelle. */
  function countLabel(cell, sub) {
    var perBeat = sub / 4;
    var beat = Math.floor(cell / perBeat) % 4 + 1;
    var pos = cell % perBeat;
    if (pos === 0) return String(beat);
    if (perBeat === 2) return '+';
    if (perBeat === 4) return ['', 'e', '+', 'a'][pos];
    if (perBeat === 3) return ['', 'tri', 'let'][pos];
    if (perBeat === 6) return pos === 3 ? '+' : '·';
    if (perBeat === 8) return pos === 4 ? '+' : (pos % 2 === 0 ? (pos === 2 ? 'e' : 'a') : '·');
    return '·';
  }

  var api = {
    TICKS: TICKS, SUBDIVISIONS: SUBDIVISIONS, VOWEL_CLASSES: VOWEL_CLASSES,
    DEFAULT_LEXICON: DEFAULT_LEXICON,
    syllabifyCore: syllabifyCore, syllabifyPlain: syllabifyPlain, lexKey: lexKey,
    lineKind: lineKind, analyzeLine: analyzeLine, countSyllables: countSyllables, toggleBreath: toggleBreath,
    wordInfo: wordInfo, rhymeTail: rhymeTail, findRhymes: findRhymes, wordRhyme: wordRhyme,
    normCoda: normCoda,
    cellTicks: cellTicks, tickToCell: tickToCell, cellToTick: cellToTick, snapTick: snapTick,
    autoPlace: autoPlace, lineRange: lineRange, orderPositions: orderPositions, isOrdered: isOrdered, sortPositions: sortPositions, barsOf: barsOf, timeline: timeline, barSeconds: barSeconds, locate: locate,
    reconcile: reconcile, stats: stats, detectBpm: detectBpm, peaks: peaks, tapTempo: tapTempo,
    countLabel: countLabel, envelope: envelope, onsetAt: onsetAt, snapOnset: snapOnset, onsetMedian: onsetMedian,
    bpmFromTwoPoints: bpmFromTwoPoints
  };
  root.SongCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
