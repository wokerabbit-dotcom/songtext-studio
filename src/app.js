/* Songtext-Studio – Oberfläche, Speicher, Beat-Player. Läuft komplett lokal im Browser. */
(function () {
  'use strict';
  var C = window.SongCore;
  var APP = 'songtext-studio';
  var VERSION = '1.0.0';

  // ================================================================ Helfer
  function $(sel, el) { return (el || document).querySelector(sel); }
  function $$(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function fmtTime(s) {
    if (!isFinite(s) || s < 0) s = 0;
    var m = Math.floor(s / 60), r = Math.floor(s % 60);
    return m + ':' + (r < 10 ? '0' : '') + r;
  }
  function fmtDate(ts) {
    if (!ts) return '–';
    var d = new Date(ts);
    return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' +
      d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  }
  function fmtBytes(n) {
    if (!n) return '0 KB';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }
  function deep(o) { return JSON.parse(JSON.stringify(o)); }
  function debounce(fn, ms) {
    var t;
    var f = function () { var a = arguments, self = this; clearTimeout(t); t = setTimeout(function () { fn.apply(self, a); }, ms); };
    f.flush = function () { clearTimeout(t); fn(); };
    return f;
  }
  var toastTimer;
  function toast(msg, action) {
    var el = $('#toast');
    el.innerHTML = esc(msg) + (action ? ' <button class="btn sm" id="toastAct" style="margin-left:8px">' + esc(action.label) + '</button>' : '');
    el.style.pointerEvents = action ? 'auto' : 'none';
    el.classList.add('on');
    if (action) $('#toastAct').onclick = function () { el.classList.remove('on'); action.fn(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('on'); el.style.pointerEvents = 'none'; }, action ? 6000 : 2400);
  }
  function download(content, name, type) {
    var blob = content instanceof Blob ? content : new Blob([content], { type: type || 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
  function blobToBase64(blob) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(String(r.result).split(',')[1] || ''); };
      r.onerror = rej;
      r.readAsDataURL(blob);
    });
  }
  function base64ToBlob(b64, type) {
    var bin = atob(b64), len = bin.length, arr = new Uint8Array(len);
    for (var i = 0; i < len; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: type || 'application/octet-stream' });
  }
  function today() { return new Date().toISOString().slice(0, 10); }

  // ================================================================ Speicher
  /* IndexedDB (Songs, Beats, Versionen, Einstellungen); ohne IndexedDB Rückfall auf localStorage. */
  var Store = {
    db: null, fallback: false,
    open: function () {
      var self = this;
      return new Promise(function (resolve) {
        if (!window.indexedDB) { self.fallback = true; return resolve(); }
        var req;
        try { req = indexedDB.open(APP, 1); } catch (e) { self.fallback = true; return resolve(); }
        req.onupgradeneeded = function () {
          var d = req.result;
          if (!d.objectStoreNames.contains('songs')) d.createObjectStore('songs', { keyPath: 'id' });
          if (!d.objectStoreNames.contains('audio')) d.createObjectStore('audio');
          if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
          if (!d.objectStoreNames.contains('versions')) {
            var v = d.createObjectStore('versions', { keyPath: 'vid', autoIncrement: true });
            v.createIndex('song', 'songId');
          }
        };
        req.onsuccess = function () { self.db = req.result; resolve(); };
        req.onerror = function () { self.fallback = true; resolve(); };
        req.onblocked = function () { self.fallback = true; resolve(); };
      });
    },
    _req: function (store, mode, fn) {
      var self = this;
      return new Promise(function (resolve, reject) {
        var tx = self.db.transaction(store, mode);
        var os = tx.objectStore(store);
        var r = fn(os);
        tx.oncomplete = function () { resolve(r && 'result' in r ? r.result : undefined); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error); };
      });
    },
    lsGet: function (k, d) { try { var v = localStorage.getItem(APP + ':' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    lsSet: function (k, v) { try { localStorage.setItem(APP + ':' + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    allSongs: function () {
      if (this.fallback) { var m = this.lsGet('songs', {}); return Promise.resolve(Object.keys(m).map(function (k) { return m[k]; })); }
      return this._req('songs', 'readonly', function (os) { return os.getAll(); });
    },
    putSong: function (song) {
      if (this.fallback) { var m = this.lsGet('songs', {}); m[song.id] = song; if (!this.lsSet('songs', m)) toast('Speicher voll – bitte Backup exportieren!'); return Promise.resolve(); }
      return this._req('songs', 'readwrite', function (os) { os.put(song); });
    },
    delSong: function (id) {
      if (this.fallback) { var m = this.lsGet('songs', {}); delete m[id]; this.lsSet('songs', m); return Promise.resolve(); }
      return this._req('songs', 'readwrite', function (os) { os.delete(id); });
    },
    getMeta: function (k) {
      if (this.fallback) return Promise.resolve(this.lsGet('meta:' + k, undefined));
      return this._req('meta', 'readonly', function (os) { return os.get(k); });
    },
    setMeta: function (k, v) {
      if (this.fallback) { this.lsSet('meta:' + k, v); return Promise.resolve(); }
      return this._req('meta', 'readwrite', function (os) { os.put(v, k); });
    },
    getAudio: function (id) {
      if (this.fallback) return Promise.resolve(undefined);
      return this._req('audio', 'readonly', function (os) { return os.get(id); });
    },
    putAudio: function (id, rec) {
      if (this.fallback) return Promise.reject(new Error('Kein IndexedDB'));
      return this._req('audio', 'readwrite', function (os) { os.put(rec, id); });
    },
    delAudio: function (id) {
      if (this.fallback) return Promise.resolve();
      return this._req('audio', 'readwrite', function (os) { os.delete(id); });
    },
    versions: function (songId) {
      if (this.fallback) return Promise.resolve([]);
      return this._req('versions', 'readonly', function (os) { return os.index('song').getAll(songId); })
        .then(function (l) { return (l || []).sort(function (a, b) { return b.ts - a.ts; }); });
    },
    addVersion: function (v) {
      if (this.fallback) return Promise.resolve();
      return this._req('versions', 'readwrite', function (os) { os.add(v); });
    },
    delVersion: function (vid) {
      if (this.fallback) return Promise.resolve();
      return this._req('versions', 'readwrite', function (os) { os.delete(vid); });
    }
  };

  // ================================================================ Zustand
  var DEFAULT_SETTINGS = {
    theme: 'dark',
    layers: { count: true, grid: true, labels: true, rhymes: true, vowels: false, stress: true, breaths: true, markers: [true, true, true, true, true, true] },
    lexicon: {}, lastExport: 0, shiftFollowing: true, wholeWord: false,
    metronome: false, metroVol: 0.6, preroll: true, follow: true, tapOffsetMs: 0,
    prompterSize: 34, sort: 'updated', demoDone: false, lastSong: null, introDone: false, tipsSeen: {},
    flowClick: false, flowVol: 0.8, flowAccent: true, playFromCue: true, beatVol: 1, clickAdjMs: 0, autoLatency: true, visAdjMs: 0, syncV2: true
  };
  var S = {
    songs: [], settings: deep(DEFAULT_SETTINGS), cur: null, view: 'library',
    sel: null, tool: 'place', marker: 1, trash: false, q: '', statusFilter: '', tagFilter: '',
    undo: [], redo: [], an: null, anKey: '', flowMode: 'view', helpMode: false
  };
  var MARKER_NAMES = ['Gelb', 'Grün', 'Türkis', 'Pink', 'Orange', 'Lila'];
  var VOWEL_COLOR = { a: 'var(--r0)', e: 'var(--r1)', i: 'var(--r2)', o: 'var(--r3)', u: 'var(--r4)',
    'ö': 'var(--r5)', 'ü': 'var(--r6)', ai: 'var(--r7)', au: 'var(--r8)', oi: 'var(--r9)', 'ɐ': 'var(--r10)' };
  var SUB_LABELS = { 8: '8tel', 16: '16tel', 32: '32tel', 12: '8tel-Triolen', 24: '16tel-Triolen' };
  var SUB_SHORT = { 8: '8tel', 16: '16tel', 32: '32tel', 12: '8tel ³', 24: '16tel ³' };

  function newSong(title) {
    var now = Date.now();
    return { id: uid(), title: title || 'Neuer Song', artist: '', tags: [], status: 'idee', bpm: 90, bpmSet: false,
      offsetMs: 0, introBars: 0, subdivision: 16, created: now, updated: now, notes: '', lines: [],
      trashed: false, beat: null, beatInfo: null, snapAt: 0, dirtySnap: false, cue: null };
  }
  function songText(song) { return song.lines.map(function (l) { return l.text; }).join('\n'); }
  function lex() { return S.settings.lexicon; }

  /** Analyse des aktuellen Songs (gecacht, solange Text und Wörterbuch gleich bleiben). */
  function getAn() {
    var song = S.cur;
    var key = song.id + '|' + song.rev + '|' + S.lexRev + '|' + song.introBars + '|' + song.lines.map(function (l) { return l.bars; }).join(',');
    if (S.an && S.anKey === key) return S.an;
    var analyses = song.lines.map(function (l) { return C.analyzeLine(l.text, lex()); });
    var kinds = analyses.map(function (a) { return a.kind; });
    var an = { analyses: analyses, kinds: kinds, rhymes: C.findRhymes(analyses), tl: C.timeline(kinds, song.lines, song.introBars) };
    S.an = an; S.anKey = key;
    return an;
  }
  S.lexRev = 0;

  /** Sorgt dafür, dass jede Zeile genau so viele Silben-Einträge hat wie die Analyse. */
  function normalizeSong(song) {
    song.lines = C.reconcile(song.lines, songText(song), lex(), uid);
    song.rev = (song.rev || 0) + 1;
  }

  // ---------------------------------------------------------------- Speichern
  var saveQueue = {};
  var saveTimer = null;
  function touch(song, opts) {
    S.editVer = (S.editVer || 0) + 1;
    song.updated = Date.now();
    if (!opts || !opts.noRev) song.rev = (song.rev || 0) + 1;
    song.dirtySnap = true;
    queueSave(song);
  }
  function queueSave(song) {
    saveQueue[song.id] = song;
    setSaveState('dirty');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSaves, 500);
  }
  function flushSaves() {
    clearTimeout(saveTimer);
    var list = Object.keys(saveQueue).map(function (k) { return saveQueue[k]; });
    saveQueue = {};
    if (!list.length) return Promise.resolve();
    return Promise.all(list.map(function (s) { return Store.putSong(stripRuntime(s)); }))
      .then(function () { setSaveState('ok'); requestPersist(); })
      .catch(function (e) { setSaveState('err'); toast('Speichern fehlgeschlagen: ' + (e && e.message || e)); });
  }
  function stripRuntime(s) {
    var o = {};
    Object.keys(s).forEach(function (k) { if (k.charAt(0) !== '_') o[k] = s[k]; });
    return o;
  }
  function setSaveState(st) {
    var el = $('#saveState');
    if (st === 'dirty') { el.textContent = 'speichert…'; el.className = 'save dirty'; }
    else if (st === 'err') { el.textContent = 'Fehler!'; el.className = 'save dirty'; }
    else { el.textContent = Store.fallback ? 'lokal ✓' : 'gespeichert ✓'; el.className = 'save'; }
  }
  var saveSettings = debounce(function () { Store.setMeta('settings', S.settings); }, 300);
  var persistAsked = false;
  function requestPersist() {
    if (persistAsked || !navigator.storage || !navigator.storage.persist) return;
    persistAsked = true;
    navigator.storage.persisted().then(function (p) { if (!p) navigator.storage.persist(); }).catch(function () {});
  }

  // ---------------------------------------------------------------- Versionen
  function snapshot(song, reason) {
    if (!song || !song.lines.length) return Promise.resolve();
    song.snapAt = Date.now(); song.dirtySnap = false;
    queueSave(song);
    return Store.addVersion({ songId: song.id, ts: Date.now(), reason: reason || 'auto', title: song.title, lines: deep(song.lines) })
      .then(function () { return Store.versions(song.id); })
      .then(function (list) {
        var extra = list.slice(20);
        return Promise.all(extra.map(function (v) { return Store.delVersion(v.vid); }));
      }).catch(function () {});
  }
  function maybeSnapshot(song) {
    if (song && song.dirtySnap && Date.now() - (song.snapAt || 0) > 10 * 60 * 1000) snapshot(song, 'auto');
  }

  // ---------------------------------------------------------------- Rückgängig
  function updateUndoButtons() {
    var u = $('#undoBtn'); if (u) u.disabled = !S.undo.length;
    var r = $('#redoBtn'); if (r) r.disabled = !S.redo.length;
  }
  function pushUndo() {
    if (!S.cur) return;
    S.undo.push(JSON.stringify(S.cur.lines));
    if (S.undo.length > 60) S.undo.shift();
    S.redo = [];
    updateUndoButtons();
  }
  function doUndo() {
    if (!S.cur || !S.undo.length) return;
    S.redo.push(JSON.stringify(S.cur.lines));
    S.cur.lines = JSON.parse(S.undo.pop());
    touch(S.cur);
    S.sel = null;
    renderFlow();
  }
  function doRedo() {
    if (!S.cur || !S.redo.length) return;
    S.undo.push(JSON.stringify(S.cur.lines));
    S.cur.lines = JSON.parse(S.redo.pop());
    touch(S.cur);
    S.sel = null;
    renderFlow();
  }

  // ================================================================ Navigation
  function go(view, opts) {
    var back = opts && opts.back;
    if (!back && S.view !== view) {
      // Verlauf für die Zurück-Geste: jede Seite höchstens einmal, die zuletzt besuchte oben
      Back.stack = Back.stack.filter(function (e) { return e.view !== S.view && e.view !== view; });
      Back.stack.push({ view: S.view, y: window.scrollY });
      if (Back.stack.length > 8) Back.stack.shift();
    }
    if (view !== 'flow') S.sel = null;
    S.view = view;
    $$('.view').forEach(function (v) { v.classList.toggle('on', v.dataset.view === view); });
    $$('.nav button').forEach(function (b) { b.classList.toggle('on', b.dataset.view === view); });
    render();
    window.scrollTo(0, back ? opts.y || 0 : 0);
    armBack();
  }

  // ---------------------------------------------------------------- Zurück-Geste (Android/Browser)
  // Ein einzelner Wächter-Eintrag im Browser-Verlauf fängt „Zurück“ ab. Reihenfolge: offenes Fenster
  // schließen → Auswahl aufheben → vorherige Seite. Ganz am Anfang (Bibliothek, nichts offen) kommt ein
  // Hinweis, das nächste „Zurück“ schließt die App wie gewohnt.
  var Back = { armed: false, stack: [] };
  function armBack() {
    if (Back.armed || !window.history || !history.pushState) return;
    try { history.pushState({ songStudio: 'guard' }, ''); Back.armed = true; } catch (e) {}
  }
  /** Schließt die oberste Ebene (Erklärung, Fenster, Teleprompter …) oder hebt die Auswahl auf. */
  function closeTopLayer() {
    if (G) { endGesture(); return true; }
    if (helpPop) { hideHelp(); return true; }
    if (CL) { closeCalib(); return true; }
    if (!$('#intro').classList.contains('hidden')) { closeIntro(); return true; }
    if (S.helpMode) { setHelpMode(false); return true; }
    if (!$('#sheet').classList.contains('hidden')) { closeSheet(); return true; }
    if (TR) { tPause(); closeTapper(); return true; }
    if (!$('#prompter').classList.contains('hidden')) { closePrompter(); return true; }
    if (S.sel) { S.sel = null; refreshSelection(); return true; }
    return false;
  }
  function handleBack() {
    if (closeTopLayer()) return true;
    var prev = Back.stack.pop();
    if (prev) { go(prev.view, { back: true, y: prev.y }); return true; }
    if (S.view !== 'library') { go('library', { back: true }); return true; }
    return false;
  }
  try { if (window.history && history.replaceState) history.replaceState({ songStudio: 'root' }, ''); } catch (e) {}
  window.addEventListener('popstate', function (e) {
    if (e.state && e.state.songStudio === 'guard') { Back.armed = true; return; }   // „Vorwärts“
    Back.armed = false;
    if (handleBack()) armBack();
    else toast('Nochmal zurück zum Schließen');
  });
  // Nach dem Hinweis reicht jede Berührung, damit „Zurück“ wieder in der App bleibt
  document.addEventListener('pointerdown', armBack, true);
  function render() {
    $('#topTitle').textContent = S.cur ? S.cur.title || 'Ohne Titel' : 'Songtext-Studio';
    if (S.view === 'library') renderLibrary();
    else if (S.view === 'text') renderText();
    else if (S.view === 'flow') renderFlow();
    else if (S.view === 'beat') renderBeat();
    else if (S.view === 'more') renderMore();
    renderMini();
    renderSelbar();
  }
  function noSong(viewName) {
    return '<div class="empty"><div style="font-size:40px">🎤</div><p>Noch kein Song geöffnet.</p>' +
      '<p class="muted">Öffne einen Song aus der Bibliothek oder lege einen neuen an, um ' + viewName + '.</p>' +
      '<button class="btn pri" data-act="new-song">＋ Neuer Song</button> <button class="btn" data-act="nav" data-view="library">Zur Bibliothek</button></div>';
  }

  function openSong(id, view) {
    var song = S.songs.find(function (s) { return s.id === id; });
    if (!song) return;
    if (S.cur && S.cur.id !== id) {
      if (S.cur.dirtySnap) snapshot(S.cur, 'Song gewechselt');
      tPause();
    }
    var changed = !S.cur || S.cur.id !== id;
    S.cur = song;
    normalizeSong(song);
    S.undo = []; S.redo = []; S.sel = null; S.an = null;
    if (changed) fixOrder(song);
    if (changed) S.flowMode = song.lines.some(function (l) { return (l.syl || []).some(function (m) { return m.pos !== null && m.pos !== undefined; }); }) ? 'view' : 'edit';
    S.settings.lastSong = id; saveSettings();
    if (changed) loadBeatForSong(song);
    var hasLyrics = song.lines.some(function (l) { return C.lineKind(l.text) === 'lyric'; });
    go(view || (hasLyrics ? 'flow' : 'text'));
  }
  /** Bringt Zeilen, deren Silben nicht in Textreihenfolge stehen, in Ordnung (mit Rückgängig). */
  function fixOrder(song) {
    var step = C.cellTicks(song.subdivision), before = JSON.stringify(song.lines), fixed = 0;
    song.lines.forEach(function (ln) {
      var pos = (ln.syl || []).map(function (m) { return m.pos === undefined ? null : m.pos; });
      if (C.isOrdered(pos)) return;
      var np = C.sortPositions(pos, step);
      ln.syl.forEach(function (m, j) { m.pos = np[j]; });
      fixed++;
    });
    if (!fixed) return;
    S.undo.push(before);
    touch(song, { noRev: true });
    setTimeout(function () { toast('Reihenfolge in ' + fixed + (fixed === 1 ? ' Zeile' : ' Zeilen') + ' korrigiert', { label: 'Rückgängig', fn: doUndo }); }, 300);
  }
  function createSong() {
    var s = newSong();
    S.songs.push(s);
    touch(s);
    openSong(s.id, 'text');
    setTimeout(function () { var t = $('#fTitle'); if (t) { t.focus(); t.select(); } }, 50);
  }

  // ================================================================ Bibliothek
  function renderLibrary() {
    var v = $('#v-library');
    var trashCount = S.songs.filter(function (s) { return s.trashed; }).length;
    var tags = {};
    S.songs.forEach(function (s) { if (!s.trashed) (s.tags || []).forEach(function (t) { tags[t] = (tags[t] || 0) + 1; }); });
    var tagKeys = Object.keys(tags).sort();
    var h = '<div class="lib-tools">' +
      '<div class="row nowrap"><input type="search" id="q" placeholder="Titel, Text, Tags durchsuchen…" value="' + esc(S.q) + '" class="grow">' +
      '<button class="btn pri" data-act="new-song">＋ Neu</button></div>' +
      '<div class="row" style="margin-top:8px"><div class="seg" role="group" aria-label="Status">' +
      [['', 'Alle'], ['idee', 'Idee'], ['entwurf', 'Entwurf'], ['fertig', 'Fertig']].map(function (o) {
        return '<button data-act="lib-status" data-v="' + o[0] + '" class="' + (S.statusFilter === o[0] ? 'on' : '') + '">' + o[1] + '</button>';
      }).join('') + '</div><span class="grow"></span>' +
      '<select id="libSort" style="width:auto;min-height:40px" aria-label="Sortierung">' +
      [['updated', 'Zuletzt bearbeitet'], ['created', 'Neueste'], ['title', 'Titel A–Z']].map(function (o) {
        return '<option value="' + o[0] + '"' + (S.settings.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select></div>';
    if (tagKeys.length) {
      h += '<div class="row" style="margin-top:8px">' + tagKeys.map(function (t) {
        return '<button class="toggle' + (S.tagFilter === t ? ' on' : '') + '" data-act="lib-tag" data-v="' + esc(t) + '">#' + esc(t) + ' <span class="muted">' + tags[t] + '</span></button>';
      }).join('') + '</div>';
    }
    h += '</div>';
    if (!S.trash) h += pageTip('library');
    var active = S.songs.filter(function (s) { return !s.trashed; });
    if (active.length && !S.trash) {
      var days = S.settings.lastExport ? Math.floor((Date.now() - S.settings.lastExport) / 86400000) : null;
      if (days === null || days >= 14) {
        h += '<div class="banner">💾 ' + (days === null ? 'Du hast noch kein Backup exportiert.' : 'Dein letztes Backup ist ' + days + ' Tage alt.') +
          ' Die Songs liegen nur in diesem Browser. <button class="btn sm" data-act="export" style="margin-left:6px">Jetzt sichern</button></div>';
      }
    }
    h += '<div id="libList"></div>';
    h += '<div class="row" style="justify-content:center;margin-top:14px">' +
      '<button class="btn ghost sm" data-act="lib-trash">' + (S.trash ? '← Zurück zur Bibliothek' : '🗑 Papierkorb (' + trashCount + ')') + '</button></div>';
    v.innerHTML = h;
    renderLibList();
  }
  function renderLibList() {
    var box = $('#libList');
    if (!box) return;
    var q = S.q.trim().toLowerCase();
    var list = S.songs.filter(function (s) {
      if (!!s.trashed !== S.trash) return false;
      if (S.statusFilter && s.status !== S.statusFilter) return false;
      if (S.tagFilter && (s.tags || []).indexOf(S.tagFilter) < 0) return false;
      if (!q) return true;
      return (s.title + ' ' + s.artist + ' ' + (s.tags || []).join(' ') + ' ' + songText(s) + ' ' + (s.notes || '')).toLowerCase().indexOf(q) >= 0;
    });
    var sort = S.settings.sort;
    list.sort(function (a, b) {
      if (sort === 'title') return (a.title || '').localeCompare(b.title || '', 'de');
      if (sort === 'created') return b.created - a.created;
      return b.updated - a.updated;
    });
    if (!list.length) {
      box.innerHTML = S.trash ? '<div class="empty">Der Papierkorb ist leer.</div>' :
        (S.songs.some(function (s) { return !s.trashed; }) ? '<div class="empty">Keine Treffer.</div>' :
          '<div class="empty"><div style="font-size:42px">📝</div><p>Deine Bibliothek ist leer.</p><button class="btn pri" data-act="new-song">＋ Ersten Song anlegen</button></div>');
      return;
    }
    box.innerHTML = list.map(function (s) {
      var lyric = s.lines.filter(function (l) { return C.lineKind(l.text) === 'lyric'; });
      var sylls = 0;
      lyric.forEach(function (l) { sylls += C.countSyllables(l.text, lex()); });
      var first = lyric.length ? lyric[0].text : (s.lines.length ? '' : 'leer');
      return '<div class="song' + (S.cur && S.cur.id === s.id ? ' cur' : '') + '" data-act="open-song" data-id="' + s.id + '">' +
        '<div class="grow"><div class="t">' + esc(s.title || 'Ohne Titel') + '</div>' +
        '<div class="meta"><span class="pill ' + s.status + '">' + statusName(s.status) + '</span> ' +
        (s.artist ? esc(s.artist) + ' · ' : '') + lyric.length + ' Zeilen · ' + sylls + ' Silben' +
        (s.beat ? ' · ♫ Beat' : '') + ' · ' + (s.bpm || '–') + ' BPM</div>' +
        (first ? '<div class="first">' + esc(first) + '</div>' : '') +
        ((s.tags || []).length ? '<div class="tags">' + s.tags.map(function (t) { return '<span class="pill">#' + esc(t) + '</span>'; }).join('') + '</div>' : '') +
        '<div class="meta" style="margin-top:4px">geändert ' + fmtDate(s.updated) + '</div></div>' +
        '<button class="lmenu more" data-act="song-menu" data-id="' + s.id + '" aria-label="Song-Menü">⋯</button></div>';
    }).join('');
  }
  function statusName(s) { return { idee: 'Idee', entwurf: 'Entwurf', fertig: 'Fertig' }[s] || 'Idee'; }

  function songMenu(id) {
    var s = S.songs.find(function (x) { return x.id === id; });
    if (!s) return;
    var items = s.trashed ? [
      ['restore-song', '↩', 'Wiederherstellen'],
      ['purge-song', '✕', 'Endgültig löschen', 'danger']
    ] : [
      ['open-song', '▦', 'Öffnen'],
      ['dup-song', '⧉', 'Duplizieren'],
      ['txt-song', '⇩', 'Als Textdatei exportieren'],
      ['trash-song', '🗑', 'In den Papierkorb']
    ];
    openSheet('<h3>' + esc(s.title) + '</h3><div class="sheet-list">' + items.map(function (it) {
      return '<button data-act="' + it[0] + '" data-id="' + id + '"' + (it[3] ? ' class="btn danger"' : '') + '><span class="ic">' + it[1] + '</span>' + it[2] + '</button>';
    }).join('') + '</div>');
  }

  // ================================================================ Text
  function renderText() {
    var v = $('#v-text');
    if (!S.cur) { v.innerHTML = noSong('Text zu schreiben'); return; }
    var s = S.cur;
    v.innerHTML = pageTip('text') +
      '<div class="card">' +
      '<label class="f" for="fTitle">Titel</label><input type="text" id="fTitle" value="' + esc(s.title) + '" autocomplete="off">' +
      '<div class="row nowrap" style="margin-top:10px"><div class="grow"><label class="f" for="fArtist">Artist / Feature</label>' +
      '<input type="text" id="fArtist" value="' + esc(s.artist) + '" autocomplete="off"></div>' +
      '<div style="width:130px"><label class="f" for="fStatus">Status</label><select id="fStatus">' +
      ['idee', 'entwurf', 'fertig'].map(function (st) { return '<option value="' + st + '"' + (s.status === st ? ' selected' : '') + '>' + statusName(st) + '</option>'; }).join('') +
      '</select></div></div>' +
      '<label class="f" for="fTags" style="margin-top:10px">Tags (mit Komma trennen)</label><input type="text" id="fTags" value="' + esc((s.tags || []).join(', ')) + '" autocomplete="off" placeholder="z. B. storytelling, 90bpm, album">' +
      '</div>' +
      '<div class="row" style="margin-bottom:8px"><span class="muted grow" id="textInfo"></span>' +
      '<button class="btn sm" data-act="paste">📋 Einfügen</button><button class="btn sm" data-act="nav" data-view="flow">Zum Flow ▦</button></div>' +
      '<div class="editor"><div class="gutter" id="gutter" aria-hidden="true"></div><div class="edwrap"><div class="mirror" id="mirror"></div>' +
      '<textarea id="ed" spellcheck="false" autocomplete="off" autocapitalize="sentences" placeholder="Text hier reinkopieren oder schreiben…\n\n[Hook]\nErste Zeile vom Hook\nZweite Zeile\n\n[Part 1]\n…"></textarea></div></div>' +
      '<p class="muted">Jede Zeile ist ein Takt (im Flow pro Zeile änderbar). <b>[Hook]</b>, <b>[Part 1]</b> … werden Abschnitte, eine Zeile mit nur <b>-</b> ist ein Pausentakt, <b>/</b> zwischen zwei Wörtern eine Atempause. Die Zahl links ist die Silbenzahl.</p>' +
      '<div class="card"><h3>Notizen & Ideen</h3><textarea id="fNotes" rows="5" placeholder="Punchlines, Reimsammlung, Konzept, Referenzen…">' + esc(s.notes || '') + '</textarea></div>';
    var ed = $('#ed');
    ed.value = songText(s);
    autoGrow(ed);
    updateGutter();
  }
  function autoGrow(ta) { ta.style.height = 'auto'; ta.style.height = (ta.scrollHeight + 4) + 'px'; }
  function updateGutter() {
    var ed = $('#ed'), mirror = $('#mirror'), gutter = $('#gutter');
    if (!ed || !mirror) return;
    var lines = ed.value.split('\n');
    mirror.innerHTML = lines.map(function (l) { return '<div>' + (esc(l) || '&#8203;') + '</div>'; }).join('');
    var kids = mirror.children;
    var html = '', total = 0, lyr = 0;
    for (var i = 0; i < lines.length; i++) {
      var kind = C.lineKind(lines[i]);
      var top = kids[i] ? kids[i].offsetTop : 0;
      if (kind === 'lyric') {
        var n = C.countSyllables(lines[i], lex());
        total += n; lyr++;
        html += '<span style="top:' + top + 'px" class="' + (n > 16 ? 'hi' : '') + '">' + n + '</span>';
      } else if (kind === 'heading') html += '<span class="hd" style="top:' + top + 'px">§</span>';
      else if (kind === 'pause') html += '<span style="top:' + top + 'px">–</span>';
    }
    gutter.innerHTML = html;
    ensureCaretVisible();
    var info = $('#textInfo');
    if (info) info.textContent = lyr + ' Zeilen · ' + total + ' Silben' + (lyr ? ' · Ø ' + (total / lyr).toFixed(1) + ' pro Zeile' : '');
  }
  /** Hält die Zeile mit dem Cursor zwischen Kopfleiste und Tastatur sichtbar. */
  function ensureCaretVisible() {
    var ed = $('#ed'), mirror = $('#mirror');
    if (!ed || !mirror || document.activeElement !== ed) return;
    var idx = ed.value.slice(0, ed.selectionStart).split('\n').length - 1;
    var el = mirror.children[idx];
    if (!el) return;
    var r = el.getBoundingClientRect();
    var vv = window.visualViewport;
    var top0 = vv ? vv.offsetTop : 0, vh = vv ? vv.height : window.innerHeight;
    var head = $('.top') ? $('.top').getBoundingClientRect().bottom : 0;
    var margin = 28;
    var bottomLimit = top0 + vh - margin;
    if (r.bottom > bottomLimit) window.scrollBy(0, r.bottom - bottomLimit);
    else if (r.top < Math.max(head, top0) + margin) window.scrollBy(0, r.top - (Math.max(head, top0) + margin));
  }
  var applyTextDebounced = debounce(function () {
    var ed = $('#ed');
    if (!ed || !S.cur) return;
    var text = ed.value;
    if (text === songText(S.cur)) return;
    S.cur.lines = C.reconcile(S.cur.lines, text, lex(), uid);
    S.undo = []; S.redo = [];
    touch(S.cur);
  }, 350);

  // ================================================================ Flow
  function renderFlow() {
    var v = $('#v-flow');
    if (!S.cur) { v.innerHTML = noSong('den Flow zu bauen'); return; }
    var s = S.cur, L = S.settings.layers;
    var h = '<div class="print-title">' + esc(s.title) + (s.artist ? ' – ' + esc(s.artist) : '') + ' · ' + s.bpm + ' BPM · Raster ' + SUB_LABELS[s.subdivision] + '</div>';
    var edit = isEdit();
    h += '<div class="ftools"><div class="row nowrap"><div class="seg" role="group" aria-label="Modus">' +
      '<button data-act="flow-mode" data-v="view" data-help="mode-view" class="' + (edit ? '' : 'on') + '">Ansehen</button>' +
      '<button data-act="flow-mode" data-v="edit" data-help="mode-edit" class="' + (edit ? 'on' : '') + '">Bearbeiten</button></div>' +
      '<span class="grow"></span><button class="btn sm" data-act="layers" data-help="layers">Anzeige</button>' +
      '<button class="btn sm icon" data-act="flow-menu" data-help="flow-menu" aria-label="Weitere Aktionen">⋯</button></div>';
    if (edit) {
      h += '<div class="row"><div class="seg tools" role="group" aria-label="Werkzeug">' +
        [['place', 'Setzen'], ['stress', 'Akzent'], ['marker', 'Marker'], ['breath', 'Atem']].map(function (t) {
          return '<button data-act="tool" data-v="' + t[0] + '" data-help="tool-' + t[0] + '" class="' + (S.tool === t[0] ? 'on' : '') + '">' + t[1] + '</button>';
        }).join('') + '</div>' +
        '<button class="mbtn" id="undoBtn" data-act="undo" data-help="undo" aria-label="Rückgängig"' + (S.undo.length ? '' : ' disabled') + '><span class="mi">↶</span><span class="ml">Zurück</span></button>' +
        '<button class="mbtn" id="redoBtn" data-act="redo" data-help="redo" aria-label="Wiederherstellen"' + (S.redo.length ? '' : ' disabled') + '><span class="mi">↷</span><span class="ml">Wieder</span></button></div>';
      var rasterBtn = '<button class="btn sm" data-act="raster" data-help="raster">▦ ' + SUB_SHORT[s.subdivision] + '</button>';
      if (S.tool === 'place') {
        h += '<div class="row nowrap"><button class="toggle' + (S.settings.shiftFollowing ? ' on' : '') + '" data-act="shift-toggle" data-help="shift">⇉ mitschieben</button>' +
          '<span class="hint">Silbe halten &amp; aufs Kästchen ziehen</span>' + rasterBtn + '</div>';
      } else if (S.tool === 'stress') {
        h += '<div class="row nowrap"><span class="hint">Silbe antippen = betont / unbetont</span>' + rasterBtn + '</div>';
      } else if (S.tool === 'breath') {
        h += '<div class="row nowrap"><span class="hint">Silbe antippen = Atempause danach</span>' + rasterBtn + '</div>';
      } else if (S.tool === 'marker') {
        h += '<div class="row"><button class="toggle' + (S.settings.wholeWord ? ' on' : '') + '" data-act="word-toggle" data-help="whole-word">ganzes Wort</button>' + [1, 2, 3, 4, 5, 6].map(function (m) {
          return '<button class="swatch' + (S.marker === m ? ' on' : '') + '" style="background:var(--m' + m + ')" data-act="marker" data-v="' + m + '" data-help="marker-color" aria-label="Marker ' + MARKER_NAMES[m - 1] + '"></button>';
        }).join('') + '<button class="swatch erase' + (S.marker === 0 ? ' on' : '') + '" data-act="marker" data-v="0" data-help="eraser" aria-label="Radierer"></button></div>';
      }
    }
    h += '</div>';
    h += pageTip(edit ? 'flow-edit' : 'flow-view');
    h += legendHtml();
    var A = getAn();
    if (!A.kinds.some(function (k) { return k === 'lyric' || k === 'pause'; })) {
      h += '<div class="empty"><p>Noch kein Text in diesem Song.</p><button class="btn pri" data-act="nav" data-view="text">✎ Text einfügen</button></div>';
      v.innerHTML = h;
      return;
    }
    h += '<div id="lines" class="' + (L.grid ? 'show-grid' : '') + (L.labels ? '' : ' hide-labels') + (L.stress ? ' st-on' : '') + '">';
    for (var i = 0; i < s.lines.length; i++) h += lineHtml(i, A);
    h += '</div>';
    if (!L.grid) h += '<p class="muted" style="text-align:center">Raster ausgeblendet – unter „Anzeige“ wieder einschalten.</p>';
    v.innerHTML = h;
    playheadState.line = -1; playheadState.cell = -1; playheadState.key = ''; playheadState.q = null;
    updatePlayhead(true);
  }

  function isEdit() { return S.flowMode === 'edit'; }

  /** Eine Zeile, die erklärt, was die gerade sichtbaren Farben und Zeichen bedeuten. */
  function legendHtml() {
    var L = S.settings.layers, items = [];
    if (L.rhymes) items.push('<span><i class="lg-sw" style="background:var(--r1)"></i><i class="lg-sw" style="background:var(--r1)"></i> gleiche Farbe = Reim</span>', '<span><i class="lg-ab">A</i> Reimschema</span>');
    if (L.vowels) items.push('<span><i class="lg-ul"></i> Vokalklang</span>');
    if (L.stress) items.push('<span><b class="lg-acc">´</b> betont</span>');
    if (L.breaths) items.push('<span><b class="lg-br">’</b> Atempause</span>');
    if (L.markers.some(Boolean)) items.push('<span><i class="lg-mk"></i> Marker</span>');
    if (L.grid && isEdit()) items.push('<span><i class="lg-dash"></i> noch nicht im Raster</span>');
    if (!items.length) return '';
    return '<button class="legend-bar" data-act="layers" data-help="legend">' + items.join('') + '</button>';
  }

  function rasterSheet() {
    var cur = S.cur.subdivision;
    var opts = [
      [8, '8tel', '8 Kästchen pro Takt. Für langsame, entspannte Flows.'],
      [16, '16tel', '16 Kästchen pro Takt. Der Standard für Rap – die meisten Flows passen hier rein.'],
      [32, '32tel', '32 Kästchen pro Takt (zwei Reihen). Für sehr schnelle Doubletime-Passagen.'],
      [12, '8tel-Triolen', '12 Kästchen pro Takt, je 3 pro Schlag. Für Triolen-Flows („Migos-Flow“).'],
      [24, '16tel-Triolen', '24 Kästchen pro Takt, je 6 pro Schlag. Für schnelle Triolen.']
    ];
    openSheet('<h3>Raster: Wie fein ist der Takt unterteilt?</h3><p class="muted">Jede Zeile ist ein Takt mit 4 Schlägen. Das Raster teilt ihn in Kästchen – in jedes Kästchen kommt eine Silbe. Deine Positionen bleiben beim Umschalten erhalten.</p>' +
      '<div class="sheet-list">' + opts.map(function (o) {
        return '<button data-act="sub" data-v="' + o[0] + '" data-help="sub-' + o[0] + '"' + (cur === o[0] ? ' class="on-item"' : '') + '><span class="ic">' + (cur === o[0] ? '●' : '○') + '</span><span><b>' + o[1] + '</b><br><span class="muted">' + o[2] + '</span></span></button>';
      }).join('') + '</div>');
  }

  function sylDeco(i, k, A, ln) {
    var L = S.settings.layers;
    var a = A.analyses[i], s = a.syllables[k], m = ln.syl[k] || {};
    var cls = [], st = [];
    var g = A.rhymes.sylGroup[i][k];
    if (L.rhymes && g !== null && g !== undefined) { cls.push('rh'); st.push('--rc:var(--r' + (A.rhymes.groups[g].color % 12) + ')'); }
    if (L.vowels && s.vowel && !s.weak && VOWEL_COLOR[s.vowel]) { cls.push('vw'); st.push('--vc:' + VOWEL_COLOR[s.vowel]); }
    if (L.stress && m.stress) cls.push('st');
    if (m.color && L.markers[m.color - 1]) { cls.push('mk'); st.push('--mc:var(--m' + m.color + ')'); }
    return { cls: cls, style: st.join(';') };
  }

  function lineHtml(i, A) {
    var s = S.cur, ln = s.lines[i], a = A.analyses[i], kind = a.kind, L = S.settings.layers;
    if (kind === 'heading') return '<div class="lsec" data-l="' + i + '" data-help="section">' + esc(ln.text.trim().replace(/^\[|\]$/g, '')) + '</div>';
    if (kind === 'empty') return '<div class="lgap"></div>';
    var bars = A.tl.bars[i], sub = s.subdivision, cells = sub * bars, start = A.tl.starts[i];
    var n = a.syllables.length;
    var loopOn = inLoop(i);
    var h = '<div class="lcard' + (loopOn ? ' loop' : '') + (S.sel && S.sel.line === i && isEdit() ? ' show-ext' : '') + '" data-l="' + i + '"><div class="lhead">' +
      '<span class="lno" data-help="barno">Takt ' + (start + 1) + (bars > 1 ? '–' + (start + bars) : '') + '</span>';
    if (kind === 'pause') {
      h += '<span class="muted" data-help="pause">Pause' + (bars > 1 ? ' · ' + bars + ' Takte' : '') + '</span><span class="grow"></span>' +
        '<button class="lmenu" data-act="line-menu" data-help="line-menu" aria-label="Zeilen-Menü">⋯</button></div>';
      if (L.grid) h += gridHtml(i, A, [], cells, sub);
      return h + '</div>';
    }
    if (L.count) h += '<span class="badge' + (n > cells ? ' over' : '') + '" data-help="' + (n > cells ? 'count-over' : 'count') + '">' + n + ' Silben</span>';
    var sch = A.rhymes.scheme[i];
    if (L.rhymes && sch) h += '<span class="scheme" style="--sc:var(--r' + ((sch.charCodeAt(0) - 65) % 12) + ')" data-help="scheme">Reim ' + sch + '</span>';
    if (bars > 1) h += '<span class="pill" data-help="bars">' + bars + ' Takte</span>';
    if (hasCue() && S.cur.cue >= lineStartSec(i) - 0.001 && S.cur.cue < lineEndSec(i) - 0.001) h += '<span class="pill cueflag" data-help="cue-flag">⚑ Start</span>';
    h += '<span class="grow"></span><button class="lmenu" data-act="line-menu" data-help="line-menu" aria-label="Zeilen-Menü">⋯</button></div>';
    // Silben-Chips
    var showBr = L.breaths;
    var brSet = {};
    (a.breaths || []).forEach(function (k) { brSet[k] = true; });
    var brChip = function (k) { return showBr ? '<span class="chip breath" data-b="' + k + '" data-help="breath">’</span>' : ''; };
    h += '<div class="chips">';
    if (brSet[-1]) h += brChip(-1);
    a.words.forEach(function (w) {
      if (!w.syl.length) { h += '<span class="word"><span class="chip" style="opacity:.6">' + esc(w.raw) + '</span></span>'; return; }
      h += '<span class="word">';
      for (var k = w.first; k < w.first + w.syl.length; k++) {
        var m = ln.syl[k] || {};
        var d = sylDeco(i, k, A, ln);
        if (m.pos === null || m.pos === undefined) d.cls.push('unplaced');
        if (S.sel && S.sel.line === i && S.sel.syl === k) d.cls.push('sel');
        var cAttr = (m.pos !== null && m.pos !== undefined) ? ' data-c="' + clamp(C.tickToCell(m.pos, sub), -sub, cells + sub - 1) + '"' : '';
        h += '<span class="chip ' + d.cls.join(' ') + '" data-s="' + k + '" data-help="chip"' + cAttr + (d.style ? ' style="' + d.style + '"' : '') + '>' + esc(a.syllables[k].t) + '</span>';
      }
      h += '</span>';
      if (brSet[w.first + w.syl.length - 1]) h += brChip(w.first + w.syl.length - 1);
    });
    h += '</div>';
    if (L.grid) h += gridHtml(i, A, a.syllables, cells, sub);
    return h + '</div>';
  }

  function gridHtml(i, A, syls, cells, sub) {
    var ln = S.cur.lines[i];
    var lo = -sub, hi = cells + sub - 1;
    var map = {};
    for (var k = 0; k < syls.length; k++) {
      var m = ln.syl[k];
      if (!m || m.pos === null || m.pos === undefined) continue;
      var c = clamp(C.tickToCell(m.pos, sub), lo, hi);
      (map[c] = map[c] || []).push(k);
    }
    // Atempausen: Zeichen ins erste freie Feld nach der Silbe; folgt die nächste Silbe direkt → Warnung
    var brCell = {}, brTight = {};
    if (S.settings.layers.breaths && syls.length) {
      var cellOf = function (k) {
        var mm = ln.syl[k];
        return (mm && mm.pos !== null && mm.pos !== undefined) ? clamp(C.tickToCell(mm.pos, sub), lo, hi) : null;
      };
      (A.analyses[i].breaths || []).forEach(function (k) {
        if (k < 0) {
          var c0 = cellOf(0);
          if (c0 !== null && c0 > lo) brCell[c0 - 1] = true;
          return;
        }
        var ck = cellOf(k);
        if (ck === null) return;
        var cn = null;
        for (var j = k + 1; j < syls.length && cn === null; j++) cn = cellOf(j);
        if (cn === null) { if (ck + 1 <= hi) brCell[ck + 1] = true; return; }
        if (cn - ck > 1) brCell[ck + 1] = true;
        else brTight[cn] = true;
      });
    }
    var rowLen = sub > 16 ? sub / 2 : sub;
    var perBeat = sub / 4;
    var usedPre = false, usedPost = false;
    Object.keys(map).forEach(function (c) { c = Number(c); if (c < 0) usedPre = true; if (c >= cells) usedPost = true; });
    function cellHtml(cell) {
      var inBar = ((cell % sub) + sub) % sub;
      var list = map[cell] || [];
      var ext = cell < 0 || cell >= cells;
      var cls = ['cell'];
      if (ext) cls.push('xcell');
      if (inBar % perBeat === 0) cls.push('beat');
      var style = '', inner = '';
      if (list.length) {
        var k0 = list[0];
        var d = sylDeco(i, k0, A, ln);
        cls.push('has');
        d.cls.forEach(function (c) { if (c !== 'vw') cls.push(c); });
        style = d.style;
        if (list.length > 1) cls.push('multi');
        if (S.sel && S.sel.line === i && list.indexOf(S.sel.syl) >= 0) cls.push('sel');
        var label = syls[k0].core.replace(/[-’']/g, '');
        inner = '<b data-n="' + (list.length - 1) + '">' + esc(label) + '</b>';
        if (brTight[cell]) cls.push('brtight');
      } else if (brCell[cell]) {
        cls.push('br');
        inner = '<b class="brm">’</b>';
      }
      var help = brCell[cell] && !list.length ? 'breath-cell' : (brTight[cell] ? 'breath-tight' : (ext ? 'xcell' : 'cell'));
      return '<div class="' + cls.join(' ') + '" data-c="' + cell + '" data-help="' + help + '"' + (style ? ' style="' + style + '"' : '') + '><i>' + C.countLabel(inBar, sub) + '</i>' + inner + '</div>';
    }
    function rows(from, to) {
      var h = '';
      for (var r0 = from; r0 < to; r0 += rowLen) {
        h += '<div class="grow-row" style="--cols:' + rowLen + '">';
        for (var cell = r0; cell < r0 + rowLen; cell++) h += cellHtml(cell);
        h += '</div>';
      }
      return h;
    }
    var start = A.tl.starts[i], bars = A.tl.bars[i];
    var h = '<div class="grid' + (rowLen >= 16 ? ' dense' : '') + '">';
    h += '<div class="gx gx-pre' + (usedPre ? ' used' : '') + '"><div class="gx-label" data-help="auftakt">↤ Auftakt · ' + (start > 0 ? 'Ende von Takt ' + start : 'vor Takt 1') + '</div>' + rows(-sub, 0) + '</div>';
    h += '<div class="grid-main">' + rows(0, cells) + '</div>';
    h += '<div class="gx gx-post' + (usedPost ? ' used' : '') + '"><div class="gx-label" data-help="ueberhang">↦ Überhang · in Takt ' + (start + bars + 1) + '</div>' + rows(cells, cells + sub) + '</div>';
    return h + '</div>';
  }

  function refreshLine(i) {
    var el = $('#v-flow .lcard[data-l="' + i + '"]');
    if (!el) { renderFlow(); return; }
    var tmp = document.createElement('div');
    tmp.innerHTML = lineHtml(i, getAn());
    var neu = tmp.firstElementChild;
    if (neu) el.replaceWith(neu);
    playheadState.line = -1; playheadState.key = '';
    updatePlayhead(true);
    renderSelbar();
  }

  function lineMax(i) { var A = getAn(); return A.tl.bars[i] * C.TICKS; }
  function sylCount(i) { return getAn().analyses[i].syllables.length; }

  /** Setzt eine Silbe auf eine Rasterposition (optional mit Mitschieben der folgenden). */
  /** Kästchen einer gesetzten Silbe (inkl. Auftakt/Überhang), sonst null. */
  function sylCell(i, m) {
    if (!m || m.pos === null || m.pos === undefined) return null;
    var sub = S.cur.subdivision, cells = sub * getAn().tl.bars[i];
    return clamp(C.tickToCell(m.pos, sub), -sub, cells + sub - 1);
  }
  /**
   * Setzt eine Silbe und hält die Zeile in Textreihenfolge: folgende Silben rutschen dahinter,
   * vorherige weichen nach vorn aus. Mit „mitschieben“ behalten die folgenden ihren Abstand.
   */
  function placeSyl(i, k, tick) {
    var ln = S.cur.lines[i], sub = S.cur.subdivision, step = C.cellTicks(sub);
    var rg = C.lineRange(getAn().tl.bars[i], sub);
    tick = clamp(tick, rg.min, rg.max);
    var old = ln.syl[k].pos;
    var pos = ln.syl.map(function (m) { return (m.pos === undefined) ? null : m.pos; });
    pos[k] = tick;
    if (S.settings.shiftFollowing && old !== null && old !== undefined && tick !== old) {
      for (var j = k + 1; j < pos.length; j++) if (pos[j] !== null) pos[j] += tick - old;
    }
    pos = C.orderPositions(pos, k, rg.min, rg.max, step);
    ln.syl.forEach(function (m, j) { m.pos = pos[j]; });
  }

  /** Atempause nach dem Wort setzen/entfernen (ändert den Zeilentext, Silben bleiben gleich). */
  function toggleBreathAt(i, wordIdx) {
    var ln = S.cur.lines[i];
    var neu = C.toggleBreath(ln.text, wordIdx);
    if (neu === ln.text) return;
    pushUndo();
    var before = C.analyzeLine(ln.text, lex()).syllables.length;
    ln.text = neu;
    if (C.analyzeLine(neu, lex()).syllables.length !== before) normalizeSong(S.cur);
    touch(S.cur);
    refreshLine(i);
  }
  function breathWordBefore(i, k) {
    if (k < 0) return -1;
    var a = getAn().analyses[i];
    return a.syllables[k] ? a.syllables[k].w : -1;
  }

  var viewHintShown = false;
  function viewModeHint() {
    if (viewHintShown) return;
    viewHintShown = true;
    toast('Zum Ändern oben auf „Bearbeiten“ tippen', { label: 'Bearbeiten', fn: function () { S.flowMode = 'edit'; renderFlow(); } });
  }

  function onChip(i, k) {
    var ln = S.cur.lines[i];
    if (!ln.syl[k]) return;
    if (!isEdit()) { viewModeHint(); return; }
    if (S.tool === 'breath') { toggleBreathAt(i, getAn().analyses[i].syllables[k].w); return; }
    if (S.tool === 'place') {
      if (S.sel && S.sel.line === i && S.sel.syl === k) S.sel = null;
      else S.sel = { line: i, syl: k };
      refreshSelection();
      return;
    }
    pushUndo();
    if (S.tool === 'stress') {
      ln.syl[k].stress = !ln.syl[k].stress;
    } else if (S.tool === 'marker') {
      var targets = [k];
      if (S.settings.wholeWord) {
        var a = getAn().analyses[i], w = a.words[a.syllables[k].w];
        targets = [];
        for (var x = w.first; x < w.first + w.syl.length; x++) targets.push(x);
      }
      var newColor = (ln.syl[k].color === S.marker) ? 0 : S.marker;
      targets.forEach(function (t) { ln.syl[t].color = newColor; });
    }
    touch(S.cur, { noRev: true });
    refreshLine(i);
  }

  function onCell(i, c) {
    if (!isEdit()) { viewModeHint(); return; }
    var ln = S.cur.lines[i], sub = S.cur.subdivision;
    var tick = C.cellToTick(c, sub);
    var inCell = [];
    for (var k = 0; k < ln.syl.length; k++) if (sylCell(i, ln.syl[k]) === c) inCell.push(k);
    if (S.tool === 'place') {
      if (S.sel && S.sel.line === i) {
        pushUndo();
        placeSyl(i, S.sel.syl, tick);
        var next = S.sel.syl + 1;
        S.sel = next < ln.syl.length ? { line: i, syl: next } : null;
        touch(S.cur, { noRev: true });
        refreshLine(i);
        return;
      }
      if (inCell.length) { S.sel = { line: i, syl: inCell[0] }; refreshSelection(); return; }
      // Leeres Feld ohne Auswahl → nächste ungesetzte Silbe der Zeile hierhin
      for (var u = 0; u < ln.syl.length; u++) {
        if (ln.syl[u].pos === null || ln.syl[u].pos === undefined) {
          pushUndo();
          placeSyl(i, u, tick);
          S.sel = (u + 1 < ln.syl.length && (ln.syl[u + 1].pos === null || ln.syl[u + 1].pos === undefined)) ? { line: i, syl: u + 1 } : null;
          touch(S.cur, { noRev: true });
          refreshLine(i);
          return;
        }
      }
      toast('Alle Silben dieser Zeile sind gesetzt – tippe eine Silbe an, um sie zu verschieben.');
      return;
    }
    if (S.tool === 'breath') {
      // Pause nach der letzten Silbe, die vor (oder in) diesem Feld steht
      var before = -1, bestCell = -1;
      for (var q = 0; q < ln.syl.length; q++) {
        var pq = ln.syl[q].pos;
        if (pq === null || pq === undefined) continue;
        var cq = C.tickToCell(pq, sub);
        if (cq <= c && cq >= bestCell) { bestCell = cq; before = q; }
      }
      toggleBreathAt(i, breathWordBefore(i, before));
      return;
    }
    if (!inCell.length) return;
    onChip(i, inCell[0]);
  }

  function refreshSelection() {
    $$('#v-flow .chip.sel, #v-flow .cell.sel').forEach(function (e) { e.classList.remove('sel'); });
    $$('#v-flow .lcard.show-ext').forEach(function (e) { e.classList.remove('show-ext'); });
    if (S.sel) { var sc = $('#v-flow .lcard[data-l="' + S.sel.line + '"]'); if (sc) sc.classList.add('show-ext'); }
    if (S.sel) {
      var card = $('#v-flow .lcard[data-l="' + S.sel.line + '"]');
      if (card) {
        var chip = $('.chip[data-s="' + S.sel.syl + '"]', card);
        if (chip) {
          chip.classList.add('sel');
          var c = chip.getAttribute('data-c');
          if (c !== null) { var cell = $('.cell[data-c="' + c + '"]', card); if (cell) cell.classList.add('sel'); }
        }
      }
    }
    renderSelbar();
  }

  function renderSelbar() {
    var bar = $('#selbar');
    var show = S.view === 'flow' && isEdit() && S.tool === 'place' && S.sel && S.cur;
    if (!show) { bar.classList.add('hidden'); document.body.classList.remove('has-sel'); return; }
    var A = getAn(), a = A.analyses[S.sel.line];
    if (!a || !a.syllables[S.sel.syl]) { S.sel = null; bar.classList.add('hidden'); document.body.classList.remove('has-sel'); return; }
    var syl = a.syllables[S.sel.syl], m = S.cur.lines[S.sel.line].syl[S.sel.syl];
    var where = (m.pos === null || m.pos === undefined) ? 'nicht gesetzt' : 'auf ' + posLabel(m.pos, S.cur.subdivision, A.tl.bars[S.sel.line]);
    bar.innerHTML = '<div class="info" data-help="sel-info"><b>„' + esc(syl.core) + '“</b> <span class="muted">' + (S.sel.syl + 1) + '/' + a.syllables.length + ' · ' + where + '</span></div>' +
      '<button class="btn sm icon" data-act="sel-move" data-v="-1" data-help="sel-left" aria-label="Ein Kästchen nach links">◀</button>' +
      '<button class="btn sm icon" data-act="sel-move" data-v="1" data-help="sel-right" aria-label="Ein Kästchen nach rechts">▶</button>' +
      '<button class="btn sm icon" data-act="sel-clear" data-help="sel-clear" aria-label="Aus dem Raster nehmen">⌫</button>' +
      '<button class="btn sm icon" data-act="sel-breath" data-help="sel-breath" aria-label="Atempause nach diesem Wort">’</button>' +
      '<button class="btn sm" data-act="word-edit" data-help="word-edit">Silben</button>' +
      '<button class="btn sm icon" data-act="sel-done" data-help="sel-done" aria-label="Fertig">✓</button>';
    bar.classList.remove('hidden');
    document.body.classList.add('has-sel');
  }
  function posLabel(tick, sub, bars) {
    var cell = C.tickToCell(tick, sub);
    var barIdx = Math.floor(cell / sub), inBar = ((cell % sub) + sub) % sub;
    var lab = C.countLabel(inBar, sub), beat = Math.floor(inBar / (sub / 4)) + 1;
    var txt = lab === String(beat) ? 'Zählzeit ' + beat : beat + ' ' + lab;
    if (barIdx < 0) return 'Auftakt ' + txt;
    if (barIdx >= (bars || 1)) return 'Überhang ' + txt;
    return (barIdx ? 'Takt +' + barIdx + ', ' : '') + txt;
  }


  function selMove(dir) {
    if (!S.sel) return;
    var i = S.sel.line, k = S.sel.syl, ln = S.cur.lines[i], sub = S.cur.subdivision;
    pushUndo();
    var cur = ln.syl[k].pos;
    var cell = (cur === null || cur === undefined) ? (dir > 0 ? 0 : 0) : C.tickToCell(cur, sub) + dir;
    placeSyl(i, k, C.cellToTick(cell, sub));
    touch(S.cur, { noRev: true });
    refreshLine(i);
  }

  function lineAuto(i, mode) {
    var A = getAn(), n = A.analyses[i].syllables.length;
    var pos = C.autoPlace(n, S.cur.subdivision, A.tl.bars[i], mode);
    S.cur.lines[i].syl.forEach(function (m, k) { m.pos = mode === 'clear' ? null : pos[k]; });
  }
  function suggestStress(i) {
    var a = getAn().analyses[i];
    S.cur.lines[i].syl.forEach(function (m, k) { if (a.syllables[k]) m.stress = !!a.syllables[k].stressHint; });
  }
  function eachLyric(fn) { getAn().kinds.forEach(function (k, i) { if (k === 'lyric') fn(i); }); }

  // ---------------------------------------------------------------- Sheets
  function openSheet(html, kind) {
    sheetKind = kind || '';
    $('#sheetBody').classList.toggle('compact', kind === 'practice');
    $('#sheet').classList.toggle('practice', kind === 'practice');
    $('#sheetBody').innerHTML = html;
    $('#sheet').classList.remove('hidden');
    $('#sheet').setAttribute('aria-hidden', 'false');
  }
  function closeSheet() {
    if (sheetKind === 'sync' && ST) { S.settings.metronome = ST.prevMetro; ST = null; }
    sheetKind = '';
    $('#sheetBody').style.maxHeight = '';
    $('#sheet').classList.add('hidden');
    $('#sheet').setAttribute('aria-hidden', 'true');
    $('#sheetBody').innerHTML = '';
  }
  function confirmSheet(title, text, okLabel, fn, danger) {
    openSheet('<h3>' + esc(title) + '</h3><p>' + text + '</p><div class="row" style="justify-content:flex-end">' +
      '<button class="btn" data-act="sheet-close">Abbrechen</button><button class="btn ' + (danger ? 'danger' : 'pri') + '" id="sheetOk">' + esc(okLabel) + '</button></div>');
    $('#sheetOk').onclick = function () { closeSheet(); fn(); };
  }

  function layersSheet() {
    var L = S.settings.layers;
    function tg(key, label, sub) {
      return '<button class="toggle' + (L[key] ? ' on' : '') + '" data-act="layer" data-v="' + key + '">' + label + (sub ? ' <span class="muted">' + sub + '</span>' : '') + '</button>';
    }
    var h = '<h3>Anzeige: Was soll zu sehen sein?</h3><p class="muted">Jeder Schalter blendet eine Sache ein oder aus. Gedrückt halten erklärt ihn.</p><div class="row">' +
      tg('count', 'Silbenzahl') + tg('grid', 'Raster') + tg('labels', 'Zählzeiten') + '</div>' +
      '<hr class="sep"><div class="row">' + tg('rhymes', 'Reime', 'auto') + tg('vowels', 'Vokalklänge', 'auto') + tg('stress', 'Betonungen') + tg('breaths', 'Atempausen ’') + '</div>' +
      '<p class="muted">Reime: gleiche Farbe = gleicher Reimklang (auch mehrsilbig), Buchstabe = Reimschema am Zeilenende. Vokalklänge: farbige Unterstreichung je Vokal.</p>' +
      '<div class="legend">' + Object.keys(VOWEL_COLOR).map(function (v) { return '<span style="--vc:' + VOWEL_COLOR[v] + '">' + v + '</span>'; }).join('') + '</div>' +
      '<hr class="sep"><label class="f">Marker (einzeln)</label><div class="row">' +
      [1, 2, 3, 4, 5, 6].map(function (m) {
        return '<button class="toggle' + (L.markers[m - 1] ? ' on' : '') + '" data-act="layer-marker" data-v="' + m + '"><span class="dot" style="background:var(--m' + m + ')"></span>' + MARKER_NAMES[m - 1] + '</button>';
      }).join('') + '</div>' +
      '<div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn pri" data-act="sheet-close">Fertig</button></div>';
    openSheet(h);
  }

  function flowMenu() {
    var items = [
      ['all-auto', '⇥', 'Alle Zeilen: nacheinander setzen'],
      ['all-stretch', '↔', 'Alle Zeilen: über den Takt strecken'],
      ['all-stress', '´', 'Betonungen für alle Zeilen vorschlagen'],
      ['all-clear', '⌫', 'Raster komplett leeren'],
      ['all-unstress', '○', 'Alle Betonungen entfernen'],
      ['all-unmark', '◌', 'Alle Marker entfernen'],
      ['tap-start', '●', 'Tap-Aufnahme ab der ersten Zeile'],
      ['prompter', '▣', 'Teleprompter / Performance-Modus'],
      ['print', '⎙', 'Drucken / als PDF sichern']
    ];
    openSheet('<h3>Flow</h3><div class="sheet-list">' + items.map(function (it) {
      return '<button data-act="' + it[0] + '"><span class="ic">' + it[1] + '</span>' + it[2] + '</button>';
    }).join('') + '</div>');
  }

  function lineExtraItems(i) {
    var A = getAn(), h = '';
    if (A.kinds[i] === 'lyric') h += '<button data-act="practice" data-l="' + i + '"><span class="ic">🎯</span>Flow dieser Zeile üben (Klick, langsamer)</button>';
    if (T.loopPendingA >= 0 && T.loopPendingA !== i) h += '<button data-act="loop-to" data-l="' + i + '"><span class="ic">⇲</span>Schleife bis hier (ab Takt ' + (A.tl.starts[T.loopPendingA] + 1) + ')</button>';
    else h += '<button data-act="loop-from" data-l="' + i + '"><span class="ic">⇱</span>Schleife ab hier … (über mehrere Zeilen)</button>';
    h += '<button data-act="cue-line" data-l="' + i + '"><span class="ic">⚑</span>Startpunkt hier setzen</button>';
    return h;
  }
  function lineMenu(i) {
    var A = getAn(), kind = A.kinds[i], bars = A.tl.bars[i];
    if (!isEdit()) {
      openSheet('<h3>Takt ' + (A.tl.starts[i] + 1) + ' · ' + esc(S.cur.lines[i].text.slice(0, 40)) + '</h3><div class="sheet-list">' +
        '<button data-act="line-play" data-l="' + i + '"><span class="ic">▶</span>Ab hier abspielen</button>' +
        '<button data-act="line-loop" data-l="' + i + '"><span class="ic">🔁</span>' + (inLoop(i) ? 'Schleife beenden' : 'Diese Zeile in Schleife abspielen') + '</button>' +
        lineExtraItems(i) +
        '<button data-act="flow-mode" data-v="edit"><span class="ic">✎</span>Bearbeiten (Silben setzen, Takte, Tap-Aufnahme …)</button></div>');
      return;
    }
    var h = '<h3>Takt ' + (A.tl.starts[i] + 1) + ' · ' + esc(S.cur.lines[i].text.slice(0, 40)) + '</h3>' +
      '<div class="row" style="margin-bottom:8px"><span class="muted">Takte für diese Zeile:</span><div class="seg">' +
      [1, 2, 3, 4].map(function (b) { return '<button data-act="line-bars" data-l="' + i + '" data-v="' + b + '" class="' + (bars === b ? 'on' : '') + '">' + b + '</button>'; }).join('') +
      '</div></div><div class="sheet-list">';
    if (kind === 'lyric') {
      h += '<button data-act="line-auto" data-l="' + i + '" data-v="seq"><span class="ic">⇥</span>Nacheinander setzen</button>' +
        '<button data-act="line-auto" data-l="' + i + '" data-v="stretch"><span class="ic">↔</span>Über den Takt strecken</button>' +
        '<button data-act="line-auto" data-l="' + i + '" data-v="clear"><span class="ic">⌫</span>Raster dieser Zeile leeren</button>' +
        '<button data-act="line-stress" data-l="' + i + '"><span class="ic">´</span>Betonung vorschlagen</button>';
    }
    h += '<button data-act="line-play" data-l="' + i + '"><span class="ic">▶</span>Ab hier abspielen</button>' +
      '<button data-act="line-loop" data-l="' + i + '"><span class="ic">🔁</span>' + (inLoop(i) ? 'Schleife beenden' : 'Diese Zeile in Schleife abspielen') + '</button>' +
      lineExtraItems(i);
    if (kind === 'lyric') h += '<button data-act="tap-line" data-l="' + i + '"><span class="ic">●</span>Tap-Aufnahme ab hier</button>';
    h += '</div>';
    openSheet(h);
  }

  // ---------------------------------------------------------------- Fenster: Klick · Wiedergabe · Flow üben
  var sheetKind = '';
  function rerenderSheet() {
    if ($('#sheet').classList.contains('hidden')) return;
    if (sheetKind === 'klick') $('#sheetBody').innerHTML = klickHtml();
    else if (sheetKind === 'play') $('#sheetBody').innerHTML = playMenuHtml();
    else if (sheetKind === 'practice') $('#sheetBody').innerHTML = practiceHtml();
  }
  function tg2(act, on, label, help) {
    return '<button class="toggle' + (on ? ' on' : '') + '" data-act="' + act + '"' + (help ? ' data-help="' + help + '"' : '') + '>' + label + '</button>';
  }
  function beatVolSeg() {
    if (!T.hasBeat) return '<p class="muted small">Kein Beat geladen – du hörst nur die Klicks.</p>';
    var v = S.settings.beatVol;
    return '<label class="f">Beat-Lautstärke</label><div class="seg">' + [[1, 'Normal'], [0.35, 'Leise'], [0, 'Stumm']].map(function (o) {
      return '<button data-act="beat-vol" data-v="' + o[0] + '" class="' + (Math.abs(v - o[0]) < 0.01 ? 'on' : '') + '">' + o[1] + '</button>';
    }).join('') + '</div>';
  }
  function rateSeg(act, list) {
    return '<div class="seg rates">' + list.map(function (r) {
      return '<button data-act="' + act + '" data-v="' + r + '" class="' + (Math.abs(T.rate * 100 - r) < 1 ? 'on' : '') + '">' + r + ' %</button>';
    }).join('') + '</div>';
  }
  function syncSectionHtml() {
    var v = S.settings.visAdjMs || 0, auto = Math.round(outLatAuto() * 1000);
    return '<label class="f" style="margin-top:12px" data-help="vis-sync">Leuchtet die Anzeige früher oder später als der Klick?</label>' +
      '<div class="row"><button class="btn sm pri" data-act="sync-test">🎯 Anzeige abstimmen</button>' +
      '<b class="adjval">' + (v > 0 ? '+' : '') + v + ' ms</b>' +
      (v ? '<button class="btn sm" data-act="vis-reset">Zurücksetzen</button>' : '') + '</div>' +
      '<p class="muted small">Die Anzeige wartet automatisch die Ton-Verzögerung deines Geräts ab' + (auto ? ' (gemeldet: ' + auto + ' ms)' : '') +
      '. Passt es trotzdem nicht (z. B. mit Bluetooth-Kopfhörern), einmal „Anzeige abstimmen“: Ein Kreis blinkt auf jedem Schlag, du stellst ihn so ein, dass Blinken und Klick gleichzeitig kommen. Wird für dieses Gerät gespeichert.</p>';
  }
  // ---------------------------------------------------------------- Anzeige abstimmen: Blinken und Klick zur Deckung bringen
  /* Statt zu tippen (dabei käme die eigene Reaktionszeit dazu) vergleicht man nur, ob ein Blinken und ein
     Klick gleichzeitig wahrgenommen werden – das ist ohne Reaktionszeit und daher genauer. */
  var ST = null;
  function openSyncTest() {
    if (!S.cur) return;
    var c = actx();
    if (!c) return;
    ST = { prevMetro: S.settings.metronome, prevVis: S.settings.visAdjMs || 0 };
    S.settings.metronome = true;
    if (!T.playing) tPlay(Math.max(0, songOffset()));
    $('#toast').classList.remove('on');
    openSheet(syncTestHtml(), 'sync');
  }
  function syncTestHtml() {
    var v = S.settings.visAdjMs || 0;
    return '<h3>🎯 Anzeige auf den Klick abstimmen</h3>' +
      '<p class="muted">Der Kreis blinkt auf jedem Schlag, der Klick läuft dazu. Stell das Blinken so ein, dass es <b>genau gleichzeitig</b> mit dem Klick kommt. Kopfhörer so verwenden wie beim Rappen.</p>' +
      '<div class="blinkwrap"><div class="blink" id="blink"><span id="blinkN">1</span></div></div>' +
      '<div class="row nowrap" style="justify-content:center;margin-top:10px">' +
      '<button class="btn icon" data-act="vis-adj" data-v="-20" aria-label="Deutlich früher">◀◀</button><button class="btn icon" data-act="vis-adj" data-v="-5" aria-label="Etwas früher">◀</button>' +
      '<b class="adjval" id="syncVal">' + (v > 0 ? '+' : '') + v + ' ms</b>' +
      '<button class="btn icon" data-act="vis-adj" data-v="5" aria-label="Etwas später">▶</button><button class="btn icon" data-act="vis-adj" data-v="20" aria-label="Deutlich später">▶▶</button></div>' +
      '<p class="muted small" style="text-align:center">◀ Blinken früher · Blinken später ▶<br>Blinkt es vor dem Klick → später. Blinkt es nach dem Klick → früher.</p>' +
      '<div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-act="sync-cancel">Abbrechen</button><button class="btn pri" data-act="sync-done">Passt so</button></div>';
  }
  var blinkState = '';
  function updateBlink() {
    var el = $('#blink');
    if (!el || !S.cur) return;
    var beat = songBarSec() / 4, x = (visPos() - songOffset()) / beat, n = Math.floor(x), ph = x - n;
    var on = ph >= 0 && ph < 0.22, one = ((n % 4) + 4) % 4 === 0;
    var key = (on ? 'on' : 'off') + (one ? '1' : '') + n;
    if (key === blinkState) return;
    blinkState = key;
    el.classList.toggle('on', on);
    el.classList.toggle('one', on && one);
    var lab = $('#blinkN'); if (lab) lab.textContent = String(((n % 4) + 4) % 4 + 1);
  }
  function finishSyncTest() {
    if (ST) S.settings.metronome = ST.prevMetro;
    ST = null;
    saveSettings();
    closeSheet();
    toast('Anzeige abgestimmt: ' + ((S.settings.visAdjMs || 0) > 0 ? '+' : '') + (S.settings.visAdjMs || 0) + ' ms');
    if (S.view === 'beat') renderBeat();
    updatePlayhead(true);
  }

  function clickAdjHtml() {
    var v = S.settings.clickAdjMs || 0;
    var auto = T.ctx ? Math.round((T.ctx.outputLatency || T.ctx.baseLatency || 0) * 1000) : 0;
    return '<label class="f" style="margin-top:12px" data-help="click-adj">Klick-Ausgleich (nur bei verlangsamter Wiedergabe)</label><div class="row">' +
      '<button class="btn sm" data-act="click-adj" data-v="-10">10 ms früher</button>' +
      '<b class="adjval">' + (v > 0 ? '+' : '') + v + ' ms</b>' +
      '<button class="btn sm" data-act="click-adj" data-v="10">10 ms später</button>' +
      tg2('auto-latency-toggle', S.settings.autoLatency, 'Gerät automatisch' + (auto ? ' (' + auto + ' ms)' : ''), 'auto-latency') + '</div>' +
      '<p class="muted small">Bei 100 % Tempo laufen Beat und Klick über dieselbe Audio-Uhr und sind immer synchron – hier musst du nichts einstellen. Der Ausgleich gilt nur für verlangsamte Wiedergabe.</p>';
  }
  function klickHtml() {
    var st = S.settings;
    return '<h3>Klick: Was soll ticken?</h3>' +
      '<div class="klick-row">' + tg2('metro-toggle', st.metronome, '♩ Metronom', 'metro') + '<span class="muted small">jeder Schlag, die 1 lauter</span></div>' +
      '<input type="range" id="metroVol" min="0" max="1" step="0.05" value="' + st.metroVol + '" data-help="metro-vol">' +
      '<div class="klick-row">' + tg2('flow-click-toggle', st.flowClick, '◆ Flow-Klick', 'flow-click') + '<span class="muted small">jede Silbe, die im Raster steht</span></div>' +
      '<input type="range" id="flowVol" min="0" max="1" step="0.05" value="' + st.flowVol + '" data-help="flow-vol">' +
      '<div class="row" style="margin-top:6px">' + tg2('flow-accent-toggle', st.flowAccent, 'Betonte Silben lauter', 'flow-accent') + '</div>' +
      syncSectionHtml() + clickAdjHtml() +
      '<p class="muted small">Der Flow-Klick „tickt dir dein Flowmuster vor“: Er klingt wie ein Holzblock, das Metronom wie ein Piepen. Gestrichelte Silben (noch nicht im Raster) ticken nicht.</p>' +
      '<div class="row" style="justify-content:flex-end"><button class="btn pri" data-act="sheet-close">Fertig</button></div>';
  }
  function playMenuHtml() {
    var st = S.settings;
    return '<h3>Wiedergabe</h3><div class="kv" style="margin-bottom:10px">' +
      '<span>Startpunkt</span><b>' + esc(cueLabel()) + '</b><span>Schleife</span><b>' + esc(loopLabel()) + '</b>' +
      '<span>Geschwindigkeit</span><b>' + Math.round(T.rate * 100) + ' %</b></div>' +
      '<div class="row"><button class="btn" data-act="cue-set">⚑ Startpunkt = ' + esc(cueHereLabel()) + (S.sel ? ' (ausgewählte Zeile)' : ' (aktuelle Stelle)') + '</button>' +
      (hasCue() ? '<button class="btn" data-act="cue-go">Zum Startpunkt</button><button class="btn danger" data-act="cue-clear">Entfernen</button>' : '') + '</div>' +
      '<div class="row" style="margin-top:8px">' + tg2('play-from-cue-toggle', st.playFromCue, '▶ startet immer am Startpunkt', 'play-from-cue') + '</div>' +
      '<hr class="sep"><div class="row"><button class="btn" data-act="back15">↺ 15 s zurück</button><button class="btn" data-act="seek-bar" data-v="-1" data-help="seek-back">⏮ 1 Takt</button><button class="btn" data-act="seek-bar" data-v="1" data-help="seek-fwd">1 Takt ⏭</button></div>' +
      '<hr class="sep"><label class="f">Schleife</label>' +
      (loopActive() ? '<div class="row"><button class="btn" data-act="loop-off">🔁 Schleife ' + esc(loopLabel()) + ' beenden</button></div>' : '') +
      '<p class="muted small">Eine Zeile: 🔁 Loop unten. Mehrere Zeilen: ⋯ an der ersten Zeile → „Schleife ab hier“, dann ⋯ an der letzten Zeile → „Schleife bis hier“.</p>' +
      '<label class="f">Geschwindigkeit</label>' + rateSeg('rate-set', [60, 70, 80, 90, 100]) +
      '<div style="margin-top:10px">' + beatVolSeg() + '</div>' +
      '<hr class="sep"><div class="row">' + tg2('follow-toggle', st.follow, '⇣ Mitscrollen', 'follow') + tg2('preroll-toggle', st.preroll, '1 Takt Vorlauf', 'preroll') +
      '<button class="btn" data-act="prompter">▣ Teleprompter</button></div>' +
      '<div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn pri" data-act="sheet-close">Fertig</button></div>';
  }
  function practiceHtml() {
    if (!P) return '';
    var st = S.settings, A = getAn(), ln = S.cur.lines[P.line];
    return '<h3>Flow üben · ' + esc(loopLabel()) + '</h3>' +
      '<p class="muted small" style="margin-top:-6px">' + esc(ln ? ln.text : '') + (T.loopTo > T.loopFrom ? ' …' : '') + '</p>' +
      '<div class="row"><button class="btn pri" id="prPlay" data-act="pr-play">' + (T.playing ? '❚❚ Stopp' : '▶ Start (mit 1 Takt Vorlauf)') + '</button>' +
      '<span class="muted" id="prInfo">' + practiceInfoText() + '</span></div>' +
      '<label class="f" style="margin-top:12px">Tempo</label>' + rateSeg('pr-rate', [50, 60, 70, 80, 90, 100]) +
      '<div class="row" style="margin-top:8px">' + tg2('pr-auto', P.autoUp, '↗ Langsam steigern: alle 2 Durchgänge +10 %', 'pr-auto') + '</div>' +
      '<label class="f" style="margin-top:12px">Hören</label><div class="row">' +
      tg2('flow-click-toggle', st.flowClick, '◆ Flow-Klick', 'flow-click') + tg2('metro-toggle', st.metronome, '♩ Metronom', 'metro') + '</div>' +
      '<div style="margin-top:10px">' + beatVolSeg() + '</div>' +
      '<p class="muted small">So übst du: erst nur den Flow-Klick bei 60 % hören und mitsprechen, dann mit leisem Beat, dann normal und schneller.</p>' +
      '<div class="row" style="justify-content:flex-end"><button class="btn" data-act="pr-end">Üben beenden</button><button class="btn" data-act="sheet-close">Ausblenden</button></div>';
  }
  function practiceInfoText() { return 'Durchgang ' + (T.loopCount + 1) + ' · ' + Math.round(T.rate * 100) + ' %'; }
  function updatePracticeInfo() {
    var el = $('#prInfo');
    if (el && sheetKind === 'practice') { el.textContent = practiceInfoText(); $$('#sheetBody .rates button').forEach(function (b) { b.classList.toggle('on', Math.abs(T.rate * 100 - Number(b.dataset.v)) < 1); }); }
  }
  function openPractice(i) {
    var fresh = !P;
    P = { line: i, autoUp: P ? P.autoUp : false };
    if (!(T.loopFrom <= i && i <= T.loopTo)) setLoopLines(i, i, true);
    T.loopCount = 0;
    if (fresh && !S.settings.flowClick && !S.settings.metronome) { S.settings.flowClick = true; saveSettings(); }
    if (S.view === 'flow') renderFlow();
    renderMini();
    openSheet(practiceHtml(), 'practice');
    var card = $('#v-flow .lcard[data-l="' + T.loopFrom + '"]');
    if (card) {
      scrollToCard(card, false);
      // Fenster nur so hoch wie der Platz unter der Zeile – die Zeile bleibt beim Üben sichtbar
      var free = window.innerHeight - card.getBoundingClientRect().bottom - 10;
      $('#sheetBody').style.maxHeight = Math.max(260, free) + 'px';
    }
  }

  function wordEditSheet() {
    if (!S.sel) return;
    var a = getAn().analyses[S.sel.line];
    var w = a.words[a.syllables[S.sel.syl].w];
    var key = C.lexKey(w.core);
    var custom = !!lex()[key];
    openSheet('<h3>Silben von „' + esc(w.core) + '“</h3>' +
      '<p class="muted">Trenne mit Bindestrichen, z. B. <b>Mu-se-um</b> oder <b>yeah</b> für eine Silbe. Gilt für alle Songs (persönliches Wörterbuch).</p>' +
      '<input type="text" id="wordSyl" value="' + esc(w.syl.join('-').replace(/--/g, '-')) + '" autocomplete="off" autocapitalize="off">' +
      '<div class="row" style="justify-content:flex-end;margin-top:12px">' +
      (custom ? '<button class="btn danger" id="wordReset">Standard</button>' : '') +
      '<button class="btn" data-act="sheet-close">Abbrechen</button><button class="btn pri" id="wordSave">Speichern</button></div>');
    $('#wordSave').onclick = function () {
      var parts = $('#wordSyl').value.trim().toLowerCase().split('-').map(function (p) { return p.trim(); }).filter(Boolean);
      if (!parts.length) return;
      lex()[key] = parts;
      lexChanged();
      closeSheet();
      toast('„' + w.core + '“: ' + parts.length + ' Silbe' + (parts.length > 1 ? 'n' : '') + ' – gespeichert');
    };
    if (custom) $('#wordReset').onclick = function () { delete lex()[key]; lexChanged(); closeSheet(); toast('Automatische Trennung wiederhergestellt'); };
  }
  function lexChanged() {
    S.lexRev++;
    saveSettings();
    if (S.cur) { normalizeSong(S.cur); touch(S.cur); }
    S.sel = null;
    render();
  }

  // ================================================================ Transport (Beat + Metronom)
  var audioEl = new Audio();
  audioEl.preload = 'auto';
  try { audioEl.preservesPitch = true; audioEl.mozPreservesPitch = true; audioEl.webkitPreservesPitch = true; } catch (e) {}
  var T = {
    hasBeat: false, url: null, ctx: null, playing: false, vStart: 0, vPos: 0, rate: 1,
    lastBeat: -1e9, loop: null, loopFrom: -1, loopTo: -1, loopPendingA: -1, loopCount: 0, peaks: null, duration: 0,
    waveImg: null, analyzing: false, flowIdx: 0, flowKey: '', flowTicks: 0, beatGain: null,
    anchor: null, startReal: -1, env: null, envMedian: 0,
    buf: null, engine: 'media', bsrc: null, bGain: null, bStartCtx: 0, bStartPos: 0, bPos: 0, bLoop: false, bToken: 0,
    schedRaw: 0, lastIter: 0, clickLog: []
  };
  var P = null;   // Übe-Modus: { line, autoUp }
  function actx() {
    if (!T.ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      T.ctx = new AC();
    }
    if (T.ctx.state === 'suspended') T.ctx.resume();
    return T.ctx;
  }
  function songBarSec() { return C.barSeconds(S.cur ? S.cur.bpm : 90); }
  function songOffset() { return S.cur ? (S.cur.offsetMs || 0) / 1000 : 0; }
  /* audio.currentTime springt auf vielen Handys in Stufen. Für gleichmäßige Klicks wird die Position aus der
     AudioContext-Uhr fortgeschrieben und nur sanft an currentTime nachgeführt (syncAnchor, alle 25 ms). */
  function syncAnchor() {
    if (!T.hasBeat || !T.playing || !T.ctx || T.ctx.state !== 'running') { T.anchor = null; return; }
    var real = audioEl.currentTime || 0, now = T.ctx.currentTime;
    if (!T.anchor) {
      if (T.startReal < 0) T.startReal = real;
      if (real !== T.startReal) T.anchor = { c: now, m: real };   // erst ankern, wenn der Beat wirklich läuft
      return;
    }
    var est = T.anchor.m + (now - T.anchor.c) * T.rate, err = real - est;
    if (Math.abs(err) > 0.08) T.anchor = { c: now, m: real };
    else T.anchor.m += err * 0.05;
  }
  function resetAnchor() { T.anchor = null; T.startReal = -1; }
  /** Verzögerung (s), um die Klicks früher geplant werden müssen, damit sie mit dem Beat zusammenfallen. */
  function clickShift() {
    // Nur für die verlangsamte Wiedergabe über das audio-Element. Läuft der Beat über dieselbe Audio-Uhr
    // wie die Klicks (bufActive), ist kein Ausgleich nötig.
    var lat = 0;
    if (T.hasBeat && T.ctx && S.settings.autoLatency && !T.beatGain) lat = (T.ctx.outputLatency || T.ctx.baseLatency || 0);
    return lat - (S.settings.clickAdjMs || 0) / 1000;
  }
  /** Wie lange es dauert, bis ein geplanter Ton hörbar ist (für Tippen auf Gehörtes). */
  /** Vom Browser gemeldete Ausgabeverzögerung des AudioContext (s). */
  function outLatAuto() { return T.ctx ? (T.ctx.outputLatency || 0) + (T.ctx.baseLatency || 0) : 0; }
  /** Automatischer Anteil: Klänge aus dem AudioContext werden um outLatAuto später hörbar. */
  function lagAutoPart() {
    if (!T.ctx || !T.playing) return 0;
    if (bufActive() || !T.hasBeat || T.beatGain) return outLatAuto();
    return 0;   // audio-Element: currentTime entspricht bereits dem Hörbaren
  }
  /** Zeit zwischen „geplant“ und „hörbar“ (s) – inkl. gemessener Gerätekorrektur (Mittipp-Test). */
  function hearLag() {
    if (!T.playing) return 0;
    return Math.max(0, lagAutoPart() + (S.settings.visAdjMs || 0) / 1000);
  }
  /** Position für die Anzeige: so, wie man sie gerade hört (nicht, wie sie geplant ist). */
  function visPos() { return T.playing ? Math.max(0, tPos() - hearLag()) : tPos(); }
  function audioLag() { return hearLag(); }

  // ---------------------------------------------------------------- Beat über die Audio-Uhr (AudioBuffer)
  /* Bei 100 % Tempo spielt der Beat als AudioBuffer im selben AudioContext wie Metronom und Flow-Klick.
     Beat und Klicks teilen sich damit Uhr und Ausgabeweg – sie liegen immer exakt übereinander, egal welche
     Verzögerung Gerät oder Bluetooth haben. Bei anderem Tempo übernimmt das audio-Element (Tonhöhe bleibt). */
  function bufActive() { return T.hasBeat && T.engine === 'buf'; }
  function wantBuf() { return !!T.buf && Math.abs(T.rate - 1) < 0.001; }
  function bufRaw() { return T.bStartPos + (T.ctx.currentTime - T.bStartCtx) * T.rate; }
  function rawToSong(raw) {
    if (T.bLoop && T.loop && raw >= T.loop.b) { var L = T.loop.b - T.loop.a; return T.loop.a + ((raw - T.loop.b) % L); }
    return raw;
  }
  /** Bereits geplante, noch nicht erklungene Klicks abbrechen (bei Pause, Sprung, Neustart). */
  function cancelScheduled() {
    var now = T.ctx ? T.ctx.currentTime : 0;
    (T.sched || []).forEach(function (x) { if (x.w > now) x.nodes.forEach(function (n) { try { n.stop(); } catch (e) {} }); });
    T.sched = [];
  }
  function trackScheduled(w, nodes) {
    if (!T.sched) T.sched = [];
    T.sched.push({ w: w, nodes: nodes });
    if (T.sched.length > 64) { var now = T.ctx.currentTime; T.sched = T.sched.filter(function (x) { return x.w > now - 0.2; }); }
  }
  function bufStop() {
    if (!T.bsrc) return;
    T.bToken++;
    try { T.bsrc.stop(); } catch (e) {}
    try { T.bsrc.disconnect(); } catch (e) {}
    T.bsrc = null;
  }
  function bufStart(pos) {
    var c = actx();
    bufStop();
    cancelScheduled();
    if (!T.bGain) { T.bGain = c.createGain(); T.bGain.connect(c.destination); }
    T.bGain.gain.value = Math.max(0, S.settings.beatVol);
    var src = c.createBufferSource();
    src.buffer = T.buf;
    src.playbackRate.value = T.rate;
    src.connect(T.bGain);
    var dur = T.buf.duration;
    pos = clamp(pos, 0, Math.max(0, dur - 0.01));
    T.bLoop = !!(T.loop && T.loop.b <= dur && pos < T.loop.b);
    if (T.bLoop) { src.loop = true; src.loopStart = T.loop.a; src.loopEnd = T.loop.b; }
    var token = ++T.bToken;
    src.onended = function () {
      if (token !== T.bToken) return;
      T.bsrc = null;
      if (T.playing && T.engine === 'buf') { T.playing = false; T.bPos = 0; renderTransportState(); keepAwake(false); }
    };
    var when = c.currentTime + 0.04;   // kurzer Vorlauf: Start und erste Klicks exakt planbar
    src.start(when, pos);
    T.bsrc = src; T.bStartCtx = when; T.bStartPos = pos; T.schedRaw = pos - 0.0001; T.lastIter = 0;
  }
  /** Rohzeit-Abschnitte [r0, r1) mit Songzeit s0 am Anfang – über Schleifengrenzen hinweg. */
  function rawSegments(from, to) {
    if (!T.bLoop || !T.loop) return [{ r0: from, r1: to, s0: from }];
    var a = T.loop.a, b = T.loop.b, L = b - a, out = [], r = from, guard = 0;
    while (r < to - 1e-9 && guard++ < 8) {
      var sNow = r < b ? r : a + ((r - b) % L);
      var len = Math.min(to - r, b - sNow);
      if (len <= 1e-9) len = Math.min(to - r, L);
      out.push({ r0: r, r1: r + len, s0: sNow });
      r += len;
    }
    return out;
  }
  function bufTick() {
    var c = T.ctx, raw = bufRaw();
    if (T.bLoop && T.loop) {
      var L = T.loop.b - T.loop.a, iter = raw < T.loop.b ? 0 : Math.floor((raw - T.loop.b) / L) + 1;
      if (iter > T.lastIter) { T.lastIter = iter; onLoopWrap(); }
    }
    // 0,3 s voraus planen und Lücken nachholen statt überspringen (Handy kurz ausgelastet → kein verschluckter Klick)
    var to = raw + 0.3, from = (raw - T.schedRaw > 1) ? raw - 0.02 : T.schedRaw;
    if (to <= from || !S.cur) return;
    var off = songOffset(), beat = songBarSec() / 4, ev = S.settings.flowClick ? flowEvents() : null;
    rawSegments(from, to).forEach(function (sg) {
      var s0 = sg.s0, s1 = sg.s0 + (sg.r1 - sg.r0);
      var at = function (st) { return Math.max(c.currentTime, T.bStartCtx + (sg.r0 + (st - s0) - T.bStartPos) / T.rate); };
      if (S.settings.metronome) {
        for (var n = Math.ceil((s0 - off) / beat - 1e-9); off + n * beat < s1 - 1e-9; n++) {
          var bt = off + n * beat;
          if (bt >= 0) click(at(bt), ((n % 4) + 4) % 4 === 0);
        }
      }
      if (ev) {
        var lo = 0, hi = ev.length;
        while (lo < hi) { var mid = (lo + hi) >> 1; if (ev[mid].t < s0 - 1e-9) lo = mid + 1; else hi = mid; }
        for (var i = lo; i < ev.length && ev[i].t < s1 - 1e-9; i++) flowTick(at(ev[i].t), ev[i].accent && S.settings.flowAccent);
      }
    });
    T.schedRaw = to;
  }
  function decodeForPlayback(song, blob) {
    blob.arrayBuffer().then(decode).then(function (buf) {
      if (S.cur === song && T.hasBeat && !T.buf) T.buf = buf;
    }).catch(function () {});
  }
  function tPos() {
    if (T.hasBeat) {
      if (!T.playing) return T.bPos;
      if (T.engine === 'buf' && T.ctx) return rawToSong(bufRaw());
      if (T.anchor && T.ctx) return T.anchor.m + (T.ctx.currentTime - T.anchor.c) * T.rate;
      return audioEl.currentTime || 0;
    }
    if (!T.playing || !T.ctx) return T.vPos;
    return T.vPos + (T.ctx.currentTime - T.vStart) * T.rate;
  }
  function tDuration() {
    if (T.hasBeat && T.buf) return T.buf.duration;
    if (T.hasBeat && isFinite(audioEl.duration)) return audioEl.duration;
    if (!S.cur) return 0;
    return songOffset() + (getAn().tl.total + 1) * songBarSec();
  }
  function beatIndexAt(t) { return Math.floor((t - songOffset()) / (songBarSec() / 4) - 1e-6); }
  function tPlay(from) {
    if (!S.cur) return;
    var c = actx();
    if (from !== undefined && from !== null) tSeek(from);
    if (T.hasBeat) {
      if (wantBuf() && c) {
        T.engine = 'buf';
        try { audioEl.pause(); } catch (e) {}
        bufStart(T.bPos);
      } else {
        T.engine = 'media';
        try { audioEl.currentTime = T.bPos; } catch (e) {}
        audioEl.playbackRate = T.rate;
        var p = audioEl.play();
        if (p && p.catch) p.catch(function (e) { toast('Wiedergabe blockiert: ' + e.message); T.playing = false; renderTransportState(); });
      }
    } else {
      if (!c) { toast('Audio wird von diesem Browser nicht unterstützt'); return; }
      T.vStart = c.currentTime;
      if (T.vPos >= tDuration() - 0.05) T.vPos = 0;
    }
    T.playing = true;
    T.lastBeat = beatIndexAt(tPos());
    if (tPos() <= songOffset() + 0.01) T.lastBeat = beatIndexAt(tPos()) - 1;
    resetAnchor();
    resetFlowIdx(tPos());
    applyBeatVol();
    startEngine();
    renderTransportState();
    keepAwake(true);
  }
  function tPause() {
    if (!T.playing) return;
    cancelScheduled();
    if (T.hasBeat) {
      var pp = tPos();
      if (T.engine === 'buf') bufStop(); else { T.anchor = null; audioEl.pause(); }
      T.bPos = pp;
      try { audioEl.currentTime = pp; } catch (e) {}
    }
    else T.vPos = tPos();
    T.playing = false;
    renderTransportState();
    keepAwake(false);
  }
  function tToggle(from) { if (T.playing) tPause(); else tPlay(from); }
  function tSeek(t) {
    t = clamp(t, 0, Math.max(0, tDuration() - 0.01));
    if (T.hasBeat) {
      T.bPos = t;
      cancelScheduled();
      if (T.playing && T.engine === 'buf') bufStart(t);
      else { try { audioEl.currentTime = t; } catch (e) {} resetAnchor(); }
    }
    else { T.vPos = t; if (T.ctx) T.vStart = T.ctx.currentTime; cancelScheduled(); }
    T.lastBeat = beatIndexAt(t) - 1;
    resetFlowIdx(t);
    updatePlayhead(true);
    drawWave();
  }
  function tSetRate(r) {
    if (T.playing && !T.hasBeat) { T.vPos = tPos(); T.vStart = T.ctx.currentTime; }
    var restart = T.playing && T.hasBeat, pos = tPos();
    if (restart) tPause();
    T.rate = r;
    audioEl.playbackRate = r;
    resetAnchor();
    if (restart) tPlay(pos);
  }
  function lineStartSec(i) { return songOffset() + getAn().tl.starts[i] * songBarSec(); }
  function playFromLine(i) {
    var t = lineStartSec(i) - (S.settings.preroll ? songBarSec() : 0);
    tPlay(Math.max(0, t));
  }
  function lineEndSec(i) { var A = getAn(); return lineStartSec(i) + A.tl.bars[i] * songBarSec(); }
  function loopActive() { return T.loopFrom >= 0; }
  function inLoop(i) { return T.loopFrom >= 0 && i >= T.loopFrom && i <= T.loopTo; }
  /** Schleife von Zeile a bis Zeile b (inklusive). */
  function setLoopLines(a, b, quiet) {
    var A = getAn();
    if (a > b) { var x = a; a = b; b = x; }
    while (a <= b && !A.tl.bars[a]) a++;
    while (b >= a && !A.tl.bars[b]) b--;
    if (a > b) return;
    T.loopFrom = a; T.loopTo = b; T.loopPendingA = -1;
    if (!quiet) T.loopCount = 0;
    T.loop = { a: lineStartSec(a), b: lineEndSec(b) };
    if (T.playing && bufActive()) bufStart(tPos());
    if (!quiet) { if (S.view === 'flow') renderFlow(); renderMini(); }
  }
  function clearLoop() {
    T.loopFrom = T.loopTo = -1; T.loop = null; T.loopCount = 0; P = null;
    if (T.playing && bufActive()) bufStart(tPos());
    if (S.view === 'flow') renderFlow();
    if (S.view === 'beat') renderBeat();
    renderMini();
  }
  function setLoopLine(i) {
    if (i < 0 || (T.loopFrom === i && T.loopTo === i)) clearLoop();
    else setLoopLines(i, i);
  }
  function recalcLoop() { if (loopActive()) setLoopLines(T.loopFrom, T.loopTo, true); }
  function loopLabel() {
    if (!loopActive()) return 'aus';
    var A = getAn();
    var a = A.tl.starts[T.loopFrom] + 1, b = A.tl.starts[T.loopTo] + A.tl.bars[T.loopTo];
    return a === b ? 'Takt ' + a : 'Takt ' + a + '–' + b;
  }
  function onLoopWrap() {
    T.loopCount++;
    if (P && P.autoUp && T.loopCount % 2 === 0 && T.rate < 0.999) {
      tSetRate(Math.min(1, Math.round((T.rate + 0.1) * 10) / 10));
      toast('Tempo jetzt ' + Math.round(T.rate * 100) + ' %');
    }
    if (P) updatePracticeInfo();
  }

  // ---------------------------------------------------------------- Startpunkt & Beat-Lautstärke
  function hasCue() { return !!S.cur && S.cur.cue !== null && S.cur.cue !== undefined; }
  function cueLabel() {
    if (!hasCue()) return 'nicht gesetzt';
    var barPos = (S.cur.cue - songOffset()) / songBarSec();
    return (barPos >= -0.001 ? 'Takt ' + (Math.floor(barPos + 1e-6) + 1) + ' · ' : '') + fmtTime(S.cur.cue);
  }
  function cueBar() {
    if (!hasCue()) return null;
    var barPos = (S.cur.cue - songOffset()) / songBarSec();
    return barPos >= -0.001 ? Math.floor(barPos + 1e-6) + 1 : null;
  }
  function setCue(t) {
    S.cur.cue = Math.max(0, t);
    touch(S.cur, { noRev: true });
    // Wer einen Startpunkt setzt, will dort auch starten
    if (!S.settings.playFromCue) { S.settings.playFromCue = true; saveSettings(); }
    var bar = cueBar();
    toast('Startpunkt: ' + cueLabel() + (S.settings.preroll && bar ? ' – ▶ beginnt mit 1 Takt Vorlauf' : ''));
    if (S.view === 'flow') renderFlow();
    if (S.view === 'beat') renderBeat();
    renderMini();
  }
  /** Ziel für „Startpunkt = hier“: ausgewählte Zeile, sonst der gerade hörbare Takt. */
  function cueHereTime() {
    if (S.sel && S.view === 'flow') return lineStartSec(S.sel.line);
    var t = visPos(), barPos = (t - songOffset()) / songBarSec();
    return barPos >= 0 ? songOffset() + Math.floor(barPos + 1e-6) * songBarSec() : t;
  }
  function cueHereLabel() {
    var t = cueHereTime(), barPos = (t - songOffset()) / songBarSec();
    return barPos >= -0.001 ? 'Takt ' + (Math.floor(barPos + 1e-6) + 1) : fmtTime(t);
  }
  function cueFromNow() { setCue(cueHereTime()); }
  function playPressed() {
    if (T.playing) { tPause(); return; }
    if (hasCue() && S.settings.playFromCue) {
      var from = Math.max(0, S.cur.cue - (S.settings.preroll ? songBarSec() : 0));
      // eine Schleife, in der der Startpunkt nicht liegt, würde die Wiedergabe zurückziehen → beenden
      if (T.loop && (S.cur.cue < T.loop.a - 0.001 || S.cur.cue >= T.loop.b - 0.001)) { clearLoop(); toast('Schleife beendet – Wiedergabe startet am Startpunkt'); }
      tPlay(from);
      return;
    }
    tPlay();
  }
  function applyBeatVol() {
    var v = S.settings.beatVol;
    if (T.bGain) T.bGain.gain.value = Math.max(0, v);
    if (bufActive()) return;
    audioEl.muted = v <= 0;
    if (v > 0 && v < 1 && !T.beatGain && T.hasBeat) {
      var c = actx();
      try {
        var src = c.createMediaElementSource(audioEl);
        T.beatGain = c.createGain();
        src.connect(T.beatGain); T.beatGain.connect(c.destination);
      } catch (e) { T.beatGain = null; }
    }
    if (T.beatGain) T.beatGain.gain.value = v > 0 ? v : 1;
    else { try { audioEl.volume = v > 0 ? v : 1; } catch (e) {} }
  }

  // ---------------------------------------------------------------- Flow-Klick (tickt auf jeder gesetzten Silbe)
  var flowEvCache = { key: '', ev: [] };
  function flowEvents() {
    var s = S.cur;
    if (!s) return [];
    var key = s.id + '|' + s.rev + '|' + (S.editVer || 0) + '|' + s.bpm + '|' + s.offsetMs + '|' + s.introBars;
    if (flowEvCache.key === key) return flowEvCache.ev;
    var A = getAn(), bs = songBarSec(), off = songOffset(), ev = [], seen = {};
    s.lines.forEach(function (ln, i) {
      if (A.kinds[i] !== 'lyric') return;
      var start = A.tl.starts[i], max = A.tl.bars[i] * C.TICKS;
      (ln.syl || []).forEach(function (m, k) {
        if (m.pos === null || m.pos === undefined || !A.analyses[i].syllables[k]) return;
        var t = off + (start + Math.min(m.pos, max + C.TICKS - 1) / C.TICKS) * bs;
        var id = Math.round(t * 1000);
        if (seen[id]) { if (m.stress) seen[id].accent = true; return; }
        seen[id] = { t: t, accent: !!m.stress, line: i, k: k };
        ev.push(seen[id]);
      });
    });
    ev.sort(function (a, b) { return a.t - b.t; });
    flowEvCache = { key: key, ev: ev };
    return ev;
  }
  function resetFlowIdx(t) {
    var ev = flowEvents(), lo = 0, hi = ev.length;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (ev[mid].t < t - 0.005) lo = mid + 1; else hi = mid; }
    T.flowIdx = lo;
    T.flowKey = flowEvCache.key;
  }
  /** Holzblock-artiger Klick – klingt bewusst anders als das Metronom (Rechteck). */
  /**
   * Flow-Klick: kurzer, heller Holzblock-Anschlag (gefiltertes Rauschen) plus kurzer Ton.
   * Der Anschlag setzt sich gegen Hi-Hats durch; betonte Silben sind nur etwas lauter und höher,
   * damit auch unbetonte direkt nach betonten (z. B. zwei 16tel) deutlich hörbar bleiben.
   */
  function flowTick(when, accent) {
    var c = T.ctx, vol = S.settings.flowVol * (accent ? 1 : 0.78);
    if (!T.noiseBuf || T.noiseBuf.sampleRate !== c.sampleRate) {
      var len = Math.round(c.sampleRate * 0.025), nb = c.createBuffer(1, len, c.sampleRate), d = nb.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
      T.noiseBuf = nb;
    }
    var ns = c.createBufferSource(), bp = c.createBiquadFilter(), ng = c.createGain();
    ns.buffer = T.noiseBuf;
    bp.type = 'bandpass'; bp.frequency.value = accent ? 3400 : 2800; bp.Q.value = 1.4;
    ng.gain.value = vol * 1.1;
    ns.connect(bp); bp.connect(ng); ng.connect(c.destination);
    ns.start(when);
    var o = c.createOscillator(), g = c.createGain();
    o.type = 'triangle';
    var f = accent ? 2000 : 1650;
    o.frequency.setValueAtTime(f, when);
    o.frequency.exponentialRampToValueAtTime(f * 0.6, when + 0.03);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol * 0.7), when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.045);
    o.connect(g); g.connect(c.destination);
    o.start(when); o.stop(when + 0.06);
    trackScheduled(when, [ns, o]);
    T.flowTicks++;
    T.clickLog.push({ k: 'f', w: when, a: accent }); if (T.clickLog.length > 400) T.clickLog.shift();
  }

  audioEl.addEventListener('ended', function () {
    if (T.engine !== 'media') return;
    if (T.loop) { tSeek(T.loop.a); onLoopWrap(); tPlay(); return; }
    T.playing = false; renderTransportState(); keepAwake(false);
  });
  audioEl.addEventListener('pause', function () { if (T.hasBeat && T.engine === 'media' && T.playing && !audioEl.ended) { T.bPos = audioEl.currentTime; T.playing = false; renderTransportState(); } });

  var engineTimer = null, rafId = null;
  function startEngine() {
    if (!engineTimer) engineTimer = setInterval(engineTick, 25);
    if (!rafId) rafId = requestAnimationFrame(frame);
  }
  function engineTick() {
    if (!T.playing) { clearInterval(engineTimer); engineTimer = null; return; }
    if (bufActive()) { bufTick(); return; }
    syncAnchor();
    var now = tPos();
    var shift = clickShift();
    if (T.loop && now >= T.loop.b - 0.008) { tSeek(T.loop.a); now = T.loop.a; onLoopWrap(); }
    if (!T.hasBeat && now >= tDuration()) { tPause(); tSeek(0); return; }
    var loopEnd = T.loop ? T.loop.b - 0.002 : Infinity;
    if (S.settings.flowClick && T.ctx && S.cur) {
      var ev = flowEvents();
      if (T.flowKey !== flowEvCache.key) resetFlowIdx(now);
      var la = (0.3 + Math.max(0, shift)) * T.rate, g2 = 0;
      while (T.flowIdx < ev.length && g2++ < 48) {
        var e = ev[T.flowIdx];
        if (e.t > now + la || e.t >= loopEnd) break;
        if (e.t >= now - 0.25) flowTick(T.ctx.currentTime + Math.max(0, (e.t - now) / T.rate - shift), e.accent && S.settings.flowAccent);
        T.flowIdx++;
      }
    }
    if (S.settings.metronome && T.ctx && S.cur) {
      var beat = songBarSec() / 4, off = songOffset();
      var look = (0.3 + Math.max(0, shift)) * T.rate;
      if (T.lastBeat < beatIndexAt(now) - 2) T.lastBeat = beatIndexAt(now) - 1;
      var guard = 0;
      while (guard++ < 12) {
        var nb = T.lastBeat + 1, bt = off + nb * beat;
        if (bt > now + look || bt >= loopEnd) break;
        if (bt >= now - 0.25 && bt >= 0) click(T.ctx.currentTime + Math.max(0, (bt - now) / T.rate - shift), ((nb % 4) + 4) % 4 === 0);
        T.lastBeat = nb;
      }
    }
  }
  function click(when, accent) {
    var c = T.ctx;
    T.clickLog.push({ k: 'm', w: when, a: accent }); if (T.clickLog.length > 400) T.clickLog.shift();
    var o = c.createOscillator(), g = c.createGain();
    o.type = 'square';
    o.frequency.value = accent ? 1760 : 1175;
    var vol = S.settings.metroVol * (accent ? 0.5 : 0.32);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
    o.connect(g); g.connect(c.destination);
    o.start(when); o.stop(when + 0.06);
    trackScheduled(when, [o]);
  }
  function frame() {
    rafId = null;
    updatePlayhead(false);
    if (S.view === 'beat') { drawWave(); updateClock(); }
    if (!$('#prompter').classList.contains('hidden')) updatePrompter();
    if (!$('#tapper').classList.contains('hidden')) updateTapperClock();
    if (CL) drawCalib();
    if (sheetKind === 'sync') updateBlink();
    updateMiniPos();
    if (T.playing) rafId = requestAnimationFrame(frame);
  }

  var playheadState = { line: -1, cell: -1, key: '' };
  function currentLoc() {
    if (!S.cur) return null;
    var barPos = (visPos() - songOffset()) / songBarSec();
    var loc = C.locate(barPos, getAn().tl);
    if (loc) loc.barPos = barPos;
    return loc || { line: -1, tick: 0, barPos: barPos };
  }
  function updatePlayhead(force) {
    if (S.view !== 'flow' || !S.cur) return;
    var active = T.playing || tPos() > 0;
    var loc = active ? currentLoc() : null;
    var line = loc ? loc.line : -1;
    var cell = (loc && line >= 0) ? Math.floor(loc.tick / C.cellTicks(S.cur.subdivision)) : -1;
    // nur weiterrechnen, wenn ein neues Kästchen erreicht ist (spart Arbeit pro Bild → Klick-Planung bleibt ungestört)
    var q = loc ? Math.floor(loc.barPos * C.TICKS / C.cellTicks(S.cur.subdivision)) : null;
    if (!force && q !== null && q === playheadState.q) return;
    playheadState.q = q;
    var ext = loc ? extNow(loc.barPos) : [];
    var key = line + ':' + cell + '|' + ext.join(',');
    if (!force && key === playheadState.key) return;
    var lineChanged = line !== playheadState.line;
    $$('#v-flow .playing').forEach(function (e) { e.classList.remove('playing'); });
    $$('#v-flow .cell.now, #v-flow .chip.now').forEach(function (e) { e.classList.remove('now'); });
    playheadState.line = line; playheadState.cell = cell; playheadState.key = key;
    ext.forEach(function (e) {
      var pp = e.split(':'), cd = $('#v-flow .lcard[data-l="' + pp[0] + '"]');
      if (cd) $$('.cell[data-c="' + pp[1] + '"], .chip[data-c="' + pp[1] + '"]', cd).forEach(function (x) { x.classList.add('now'); });
    });
    if (line < 0) return;
    var card = $('#v-flow .lcard[data-l="' + line + '"]');
    if (!card) return;
    card.classList.add('playing');
    $$('.cell[data-c="' + cell + '"], .chip[data-c="' + cell + '"]', card).forEach(function (e) { e.classList.add('now'); });
    if (lineChanged && T.playing && S.settings.follow && !force) scrollToCard(card, true);
  }
  /** Kästchen im Auftakt/Überhang anderer Zeilen, die gerade an der Reihe sind ("zeile:kästchen"). */
  function extNow(barPos) {
    if (barPos === undefined) return [];
    var A = getAn(), sub = S.cur.subdivision, out = [];
    for (var j = 0; j < A.kinds.length; j++) {
      if (A.kinds[j] !== 'lyric' || !A.tl.bars[j]) continue;
      var rel = (barPos - A.tl.starts[j]) * C.TICKS, len = A.tl.bars[j] * C.TICKS;
      var pre = rel >= -C.TICKS && rel < 0, post = rel >= len && rel < len + C.TICKS;
      if (!pre && !post) continue;
      // nur, wenn in diesem Bereich der Zeile wirklich Silben stehen (sonst ist er ausgeblendet)
      var used = (S.cur.lines[j].syl || []).some(function (m) {
        return m.pos !== null && m.pos !== undefined && (pre ? m.pos < 0 : m.pos >= len);
      });
      if (used) out.push(j + ':' + Math.floor(rel / C.cellTicks(sub)));
    }
    return out;
  }
  /** Zeile ins Bild holen. Ist das Übe-Fenster offen, direkt unter die Werkzeugleiste (sonst verdeckt es die Zeile). */
  function scrollToCard(card, smooth) {
    if (sheetKind === 'practice' && !$('#sheet').classList.contains('hidden')) {
      var tools = $('#v-flow .ftools');
      var below = tools ? tools.getBoundingClientRect().bottom : 120;
      var y = card.getBoundingClientRect().top + window.scrollY - below - 8;
      window.scrollTo({ top: Math.max(0, y), behavior: smooth ? 'smooth' : 'auto' });
    } else card.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' });
  }
  function posText() {
    var t = visPos();
    if (!S.cur) return fmtTime(t);
    if (!T.playing && hasCue() && S.settings.playFromCue && cueBar()) return '▶ ab Takt ' + cueBar() + (S.settings.preroll ? ' (mit Vorlauf)' : '');
    var barPos = (t - songOffset()) / songBarSec();
    if (barPos < 0) return fmtTime(t) + ' · Vorlauf';
    var bar = Math.floor(barPos) + 1, beat = Math.floor((barPos % 1) * 4) + 1;
    return fmtTime(t) + ' · T' + bar + '.' + beat + (Math.abs(T.rate - 1) > 0.001 ? ' · ' + Math.round(T.rate * 100) + '%' : '');
  }

  var wakeLock = null;
  function keepAwake(on) {
    var promptOpen = !$('#prompter').classList.contains('hidden');
    if ((on || promptOpen) && 'wakeLock' in navigator && !wakeLock) {
      navigator.wakeLock.request('screen').then(function (l) { wakeLock = l; l.addEventListener('release', function () { wakeLock = null; }); }).catch(function () {});
    } else if (!on && !promptOpen && wakeLock) { wakeLock.release().catch(function () {}); wakeLock = null; }
  }

  // ---------------------------------------------------------------- Mini-Player
  function renderMini() {
    var el = $('#mini');
    var show = S.cur && (S.view === 'flow' || S.view === 'text');
    if (!show) { el.classList.add('hidden'); document.body.classList.remove('has-mini'); return; }
    var mb = function (act, icon, label, on, help) {
      return '<button class="mbtn' + (on ? ' on' : '') + '" data-act="' + act + '" data-help="' + help + '"><span class="mi">' + icon + '</span><span class="ml">' + label + '</span></button>';
    };
    el.innerHTML = '<button class="pbtn" data-act="play" data-help="play" aria-label="Abspielen/Pause">' + (T.playing ? '❚❚' : '▶') + '</button>' +
      mb('back15', '↺', '15 s', false, 'back15') +
      '<div class="pos" id="miniPos" data-help="mini-pos">' + esc(posText()) + '</div>' +
      mb('klick-menu', '♩', 'Klick', S.settings.metronome || S.settings.flowClick, 'klick-menu') +
      mb('mini-loop', '🔁', 'Loop', loopActive(), 'loop') +
      mb('play-menu', '⋯', 'Mehr', false, 'play-menu');
    el.classList.remove('hidden');
    document.body.classList.add('has-mini');
  }
  function updateMiniPos() {
    var p = $('#miniPos');
    if (p) p.textContent = posText();
  }
  function renderTransportState() {
    var b = $('#mini .pbtn'); if (b) b.textContent = T.playing ? '❚❚' : '▶';
    var bp = $('#bigPlay'); if (bp) bp.textContent = T.playing ? '❚❚' : '▶';
    var pp = $('#promptPlay'); if (pp) pp.textContent = T.playing ? '❚❚ Pause' : '▶ Start';
    var cp = $('#clPlay'); if (cp) cp.textContent = T.playing ? '❚❚ Stopp' : '▶ Probehören mit Klick';
    if (CL && !T.playing) drawCalib();
    var pr = $('#prPlay'); if (pr) pr.textContent = T.playing ? '❚❚ Stopp' : '▶ Start (mit 1 Takt Vorlauf)';
    if (!T.playing) { updatePlayhead(true); updateMiniPos(); }
  }

  // ================================================================ Beat-Ansicht
  function renderBeat() {
    var v = $('#v-beat');
    if (!S.cur) { v.innerHTML = noSong('einen Beat zu hinterlegen'); return; }
    var s = S.cur, info = s.beatInfo;
    var h = pageTip('beat') + '<div class="card"><h3>Beat</h3>';
    if (s.beat) {
      h += '<div class="row"><div class="grow"><b class="beatname">' + esc(s.beat.name) + '</b><div class="muted">' + fmtBytes(s.beat.size) + (T.duration ? ' · ' + fmtTime(T.duration) : '') +
        (T.analyzing ? ' · analysiere…' : '') + '</div></div>' +
        '<button class="btn sm" data-act="beat-load" data-help="beat-load">Ersetzen</button><button class="btn sm danger" data-act="beat-remove" data-help="beat-remove">Entfernen</button></div>';
    } else {
      h += '<p class="muted">Lade einen Beat (MP3 oder WAV). Er wird nur in diesem Browser gespeichert. Ohne Beat läuft das Raster mit Metronom.</p>' +
        '<button class="btn pri" data-act="beat-load" data-help="beat-load">♫ Beat laden (MP3/WAV)</button>';
    }
    h += '<div class="wave" id="wave" data-help="wave" style="margin-top:12px"><canvas id="waveCanvas"></canvas></div>' +
      '<div class="transport"><button class="btn icon" data-act="seek-bar" data-v="-1" data-help="seek-back" aria-label="Einen Takt zurück">⏮</button>' +
      '<button class="bigplay" id="bigPlay" data-act="play" data-help="play" aria-label="Abspielen/Pause">' + (T.playing ? '❚❚' : '▶') + '</button>' +
      '<button class="btn icon" data-act="seek-bar" data-v="1" data-help="seek-fwd" aria-label="Einen Takt vor">⏭</button></div>' +
      '<div class="clock" id="clock" data-help="mini-pos">' + esc(posText()) + '</div>' +
      '<label class="f" style="margin-top:12px" data-help="rate">Abspielgeschwindigkeit <span id="rateVal">' + Math.round(T.rate * 100) + ' %</span></label>' +
      '<input type="range" id="rate" min="50" max="125" step="5" value="' + Math.round(T.rate * 100) + '" data-help="rate">' +
      '</div>';

    h += '<div class="card"><h3>Tempo</h3>' +
      '<label class="f" data-help="bpm">Tempo in BPM (Schläge pro Minute)</label><div class="row"><div class="numbox"><button class="btn icon" data-act="bpm-step" data-v="-1" data-help="bpm-step">−</button>' +
      '<input type="number" id="bpm" min="40" max="240" step="0.01" value="' + s.bpm + '" inputmode="decimal" data-help="bpm">' +
      '<button class="btn icon" data-act="bpm-step" data-v="1" data-help="bpm-step">＋</button></div>' +
      '<button class="btn" data-act="tap-tempo" id="tapTempo" data-help="tap-tempo">Im Takt tippen</button>' +
      (s.beat ? '<button class="btn" data-act="bpm-detect" data-help="bpm-detect"' + (T.analyzing ? ' disabled' : '') + '>Erkennen</button>' : '') + '</div>';
    if (info && info.candidates) {
      h += '<div class="cands"><span class="muted">Erkannt:</span>' + info.candidates.map(function (c) {
        return '<button class="btn sm' + (Number(c) === Number(s.bpm) ? ' on' : '') + '" data-act="bpm-set" data-v="' + c + '" data-help="bpm-cand">' + c + '</button>';
      }).join('') + (info.confidence !== undefined ? '<span class="muted">Sicherheit ' + Math.round(info.confidence * 100) + ' %</span>' : '') + '</div>';
    }
    h += '</div><div class="card"><h3>Wo ist die „Eins“?</h3>' +
      '<p class="muted">Damit das Raster zum Beat passt, muss die App wissen, wo Takt 1 beginnt. Spiel den Beat ab und tippe beim ersten starken Schlag auf <b>Takt 1 = jetzt</b>. Danach mit Metronom prüfen und bei Bedarf verschieben.</p>' +
      '<div class="row"><button class="btn pri" data-act="calib" data-v="one">🔍 Mit Lupe genau setzen</button><button class="btn" data-act="calib" data-v="later">🔍 Tempo exakt prüfen</button></div>' +
      '<p class="muted small">Oder grob beim Hören:</p>' +
      '<div class="row"><button class="btn" data-act="downbeat-now" data-help="downbeat-now">Takt 1 = jetzt</button>' +
      '<div class="numbox"><input type="number" id="offset" step="1" value="' + Math.round(s.offsetMs || 0) + '" inputmode="numeric" data-help="offset"><span class="muted" style="align-self:center">ms</span></div></div>' +
      '<div class="row" style="margin-top:8px">' +
      '<button class="btn sm" data-act="offset-step" data-v="-10" data-help="offset-step">10 ms früher</button><button class="btn sm" data-act="offset-step" data-v="10" data-help="offset-step">10 ms später</button>' +
      '<button class="btn sm" data-act="offset-beat" data-v="-1" data-help="offset-beat">1 Schlag früher</button><button class="btn sm" data-act="offset-beat" data-v="1" data-help="offset-beat">1 Schlag später</button>' +
      (info && info.offset !== undefined ? '<button class="btn sm" data-act="offset-suggest" data-help="offset-suggest">Erkannten Wert nehmen (' + Math.round(info.offset * 1000) + ' ms)</button>' : '') + '</div>' +
      '<label class="f" style="margin-top:14px" data-help="intro">Dein Text beginnt in Takt</label><div class="numbox"><button class="btn icon" data-act="intro-step" data-v="-1" data-help="intro">−</button>' +
      '<input type="number" id="introBars" min="1" step="1" value="' + ((s.introBars || 0) + 1) + '" inputmode="numeric" data-help="intro">' +
      '<button class="btn icon" data-act="intro-step" data-v="1" data-help="intro">＋</button></div>' +
      '<p class="muted">Hat der Beat ein Intro, stell hier ein, in welchem Takt du einsetzt.</p>' +
      '</div>';

    h += '<div class="card"><h3>Wiedergabe</h3><div class="row">' +
      '<button class="toggle' + (S.settings.metronome ? ' on' : '') + '" data-act="metro-toggle" data-help="metro">♩ Metronom-Klick</button>' +
      '<button class="toggle' + (S.settings.flowClick ? ' on' : '') + '" data-act="flow-click-toggle" data-help="flow-click">◆ Flow-Klick</button>' +
      '<button class="toggle' + (S.settings.preroll ? ' on' : '') + '" data-act="preroll-toggle" data-help="preroll">1 Takt Vorlauf</button>' +
      '<button class="toggle' + (S.settings.follow ? ' on' : '') + '" data-act="follow-toggle" data-help="follow">Mitscrollen</button>' +
      (loopActive() ? '<button class="toggle on" data-act="loop-off" data-help="loop-off">🔁 Schleife ' + loopLabel() + ' aus</button>' : '') +
      '</div><label class="f" style="margin-top:12px" data-help="metro-vol">Lautstärke Metronom</label>' +
      '<input type="range" id="metroVol" min="0" max="1" step="0.05" value="' + S.settings.metroVol + '" data-help="metro-vol">' +
      '<label class="f" style="margin-top:8px" data-help="flow-vol">Lautstärke Flow-Klick</label>' +
      '<input type="range" id="flowVol" min="0" max="1" step="0.05" value="' + S.settings.flowVol + '" data-help="flow-vol">' +
      '<div style="margin-top:10px">' + beatVolSeg() + '</div>' + syncSectionHtml() + clickAdjHtml() +
      '<hr class="sep"><label class="f" data-help="cue-flag">Startpunkt: ' + esc(cueLabel()) + '</label><div class="row">' +
      '<button class="btn sm" data-act="cue-set">⚑ Startpunkt = ' + esc(cueHereLabel()) + '</button>' + (hasCue() ? '<button class="btn sm" data-act="cue-go">Zum Startpunkt</button><button class="btn sm danger" data-act="cue-clear">Entfernen</button>' : '') +
      '<button class="toggle' + (S.settings.playFromCue ? ' on' : '') + '" data-act="play-from-cue-toggle" data-help="play-from-cue">▶ startet am Startpunkt</button>' +
      '<button class="btn sm" data-act="back15">↺ 15 s zurück</button></div></div>';
    v.innerHTML = h;
    setupWave();
    drawWave(true);
  }
  function updateClock() { var c = $('#clock'); if (c) c.textContent = posText(); }

  function setupWave() {
    var w = $('#wave');
    if (!w) return;
    var dragging = false;
    function seekFromEvent(e) {
      var r = w.getBoundingClientRect();
      var x = clamp((e.clientX - r.left) / r.width, 0, 1);
      tSeek(x * tDuration());
      updateClock(); updateMiniPos();
    }
    w.addEventListener('pointerdown', function (e) { dragging = true; w.setPointerCapture(e.pointerId); seekFromEvent(e); });
    w.addEventListener('pointermove', function (e) { if (dragging) seekFromEvent(e); });
    w.addEventListener('pointerup', function () { dragging = false; });
    w.addEventListener('pointercancel', function () { dragging = false; });
  }
  var waveCache = { key: '', canvas: null };
  function drawWave(force) {
    var cv = $('#waveCanvas');
    if (!cv || !S.cur || S.view !== 'beat' || !cv.clientWidth || !cv.clientHeight) return;
    var dpr = window.devicePixelRatio || 1;
    var W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; force = true; }
    var dur = tDuration();
    var key = [W, H, dur.toFixed(2), S.cur.bpm, S.cur.offsetMs, S.cur.introBars, T.peaks ? T.peaks.length : 0, S.cur.id, S.cur.rev].join('|');
    var cs = getComputedStyle(document.documentElement);
    var styles = { getPropertyValue: function (n) { return cs.getPropertyValue(n).trim(); } };
    if (force || waveCache.key !== key) {
      var off = waveCache.canvas || document.createElement('canvas');
      off.width = W; off.height = H;
      var g = off.getContext('2d');
      g.clearRect(0, 0, W, H);
      // Taktlinien
      var bs = songBarSec(), o = songOffset();
      if (dur > 0 && bs > 0) {
        var A = getAn();
        for (var b = 0; o + b * bs < dur; b++) {
          var x = (o + b * bs) / dur * W;
          var major = b % 4 === 0;
          g.fillStyle = major ? styles.getPropertyValue('--line2') : styles.getPropertyValue('--line');
          g.fillRect(Math.round(x), 0, major ? 2 : 1, H);
          if (major && W / (dur / bs) * 4 > 22 * dpr) {
            g.fillStyle = styles.getPropertyValue('--fg3');
            g.font = (10 * dpr) + 'px sans-serif';
            g.fillText(String(b + 1), x + 3 * dpr, 11 * dpr);
          }
        }
        // Textbeginn markieren
        var ts = o + (S.cur.introBars || 0) * bs;
        g.fillStyle = styles.getPropertyValue('--acc2');
        g.fillRect(Math.round(ts / dur * W), H - 6 * dpr, Math.max(2, Math.round(A.tl.total * bs / dur * W) - Math.round((S.cur.introBars || 0) * bs / dur * W)), 3 * dpr);
      }
      if (T.peaks && T.peaks.length) {
        var n = T.peaks.length / 2;
        g.fillStyle = styles.getPropertyValue('--fg2');
        for (var px = 0; px < W; px++) {
          var idx = Math.floor(px / W * n);
          var mn = T.peaks[idx * 2], mx = T.peaks[idx * 2 + 1];
          var y1 = (1 - mx) * H / 2, y2 = (1 - mn) * H / 2;
          g.fillRect(px, y1, 1, Math.max(1, y2 - y1));
        }
      } else {
        g.fillStyle = styles.getPropertyValue('--fg3');
        g.font = (12 * dpr) + 'px sans-serif';
        g.fillText(S.cur.beat ? (T.analyzing ? 'Wellenform wird berechnet…' : '') : 'Kein Beat – Raster läuft mit Metronom', 10 * dpr, H / 2);
      }
      waveCache = { key: key, canvas: off };
    }
    var ctx2 = cv.getContext('2d');
    ctx2.clearRect(0, 0, W, H);
    ctx2.drawImage(waveCache.canvas, 0, 0);
    if (T.loop && dur) {
      ctx2.fillStyle = 'rgba(255,224,102,.15)';
      ctx2.fillRect(T.loop.a / dur * W, 0, (T.loop.b - T.loop.a) / dur * W, H);
    }
    if (dur && hasCue()) {
      ctx2.fillStyle = styles.getPropertyValue('--ok');
      var cx = Math.round(S.cur.cue / dur * W);
      ctx2.fillRect(cx, 0, 2 * dpr, H);
      ctx2.fillRect(cx, 0, 9 * dpr, 7 * dpr);
    }
    if (dur) {
      ctx2.fillStyle = styles.getPropertyValue('--acc');
      ctx2.fillRect(Math.round(visPos() / dur * W) - dpr, 0, 2 * dpr, H);
    }
  }

  // ---------------------------------------------------------------- Beat laden & analysieren
  function loadBeatForSong(song) {
    tPause();
    if (T.url) { URL.revokeObjectURL(T.url); T.url = null; }
    T.hasBeat = false; T.peaks = null; T.env = null; T.duration = 0; T.vPos = 0; resetAnchor();
    bufStop(); T.buf = null; T.engine = 'media'; T.bPos = 0; T.loop = null; T.loopFrom = T.loopTo = T.loopPendingA = -1; P = null;
    audioEl.removeAttribute('src');
    try { audioEl.load(); } catch (e) {}
    if (!song.beat) { waveCache.key = ''; if (S.view === 'beat') renderBeat(); return Promise.resolve(); }
    return Store.getAudio(song.id).then(function (rec) {
      if (!rec || !rec.blob || S.cur !== song) return;
      attachBlob(rec.blob);
      if (rec.peaks) T.peaks = rec.peaks instanceof Float32Array ? rec.peaks : new Float32Array(rec.peaks);
      if (rec.env) { T.env = rec.env; T.envMedian = C.onsetMedian(rec.env); }
      if (rec.duration) T.duration = rec.duration;
      waveCache.key = '';
      if (S.view === 'beat') renderBeat();
      if (!rec.peaks) analyzeBeat(song, rec.blob, false);
      else decodeForPlayback(song, rec.blob);
    }).catch(function () {});
  }
  function attachBlob(blob) {
    if (T.url) URL.revokeObjectURL(T.url);
    T.url = URL.createObjectURL(blob);
    audioEl.src = T.url;
    audioEl.playbackRate = T.rate;
    T.hasBeat = true;
    audioEl.onloadedmetadata = function () { T.duration = audioEl.duration; waveCache.key = ''; if (S.view === 'beat') renderBeat(); };
  }
  function handleAudioFile(file) {
    if (!file || !S.cur) return;
    if (!/^audio\//.test(file.type) && !/\.(mp3|wav|m4a|aac|ogg|flac|wave)$/i.test(file.name)) { toast('Das ist keine Audiodatei.'); return; }
    if (Store.fallback) { toast('Dieser Browser kann keine Beats speichern (kein IndexedDB).'); return; }
    var song = S.cur;
    tPause();
    var rec = { blob: file, name: file.name, type: file.type || (/\.wav/i.test(file.name) ? 'audio/wav' : 'audio/mpeg'), size: file.size };
    Store.putAudio(song.id, rec).then(function () {
      song.beat = { name: file.name, type: rec.type, size: file.size };
      song.beatInfo = null;
      touch(song, { noRev: true });
      T.peaks = null;
      tPause(); bufStop(); T.buf = null; T.engine = 'media'; T.bPos = 0;
      attachBlob(file);
      toast('Beat gespeichert – analysiere Tempo…');
      if (S.view === 'beat') renderBeat();
      analyzeBeat(song, file, true);
    }).catch(function (e) { toast('Beat konnte nicht gespeichert werden: ' + (e && e.message || e)); });
  }
  function decode(arrayBuf) {
    var c = actx();
    if (!c) return Promise.reject(new Error('Kein Web Audio'));
    return new Promise(function (res, rej) {
      var p = c.decodeAudioData(arrayBuf, res, rej);
      if (p && p.then) p.then(res, rej);
    });
  }
  function analyzeBeat(song, blob, applySuggestion) {
    T.analyzing = true;
    if (S.view === 'beat') renderBeat();
    return blob.arrayBuffer().then(decode).then(function (buf) {
      var ch0 = buf.getChannelData(0);
      var mono = ch0;
      if (buf.numberOfChannels > 1) {
        var ch1 = buf.getChannelData(1);
        mono = new Float32Array(ch0.length);
        for (var i = 0; i < ch0.length; i++) mono[i] = (ch0[i] + ch1[i]) * 0.5;
      }
      var pk = C.peaks(mono, 1200);
      var env = C.envelope(mono, buf.sampleRate, 200);
      var start = Math.floor(Math.min(buf.duration * 0.1, 20) * buf.sampleRate);
      var seg = mono.subarray(start, Math.min(mono.length, start + 75 * buf.sampleRate));
      var det = C.detectBpm(seg, buf.sampleRate);
      if (det) {
        var beat = 60 / det.bpm;
        var off = (start / buf.sampleRate + det.offset) % beat;
        det.offset = off;
      }
      return Store.getAudio(song.id).then(function (rec) {
        if (rec) { rec.peaks = Array.from(pk); rec.env = env; rec.duration = buf.duration; rec.detect = det; return Store.putAudio(song.id, rec); }
      }).then(function () {
        T.analyzing = false;
        if (S.cur === song) { T.peaks = pk; T.env = env; T.envMedian = C.onsetMedian(env); T.duration = buf.duration; waveCache.key = ''; if (T.hasBeat) T.buf = buf; }
        if (CL && S.cur === song) renderCalib();
        if (det) {
          song.beatInfo = { bpm: det.bpm, offset: det.offset, candidates: det.candidates, confidence: det.confidence };
          if (applySuggestion && !song.bpmSet) {
            song.bpm = det.bpm;
            song.offsetMs = Math.round(det.offset * 1000);
            toast('Tempo erkannt: ' + det.bpm + ' BPM – bitte Takt 1 prüfen');
          }
          touch(song, { noRev: true });
        } else if (applySuggestion) toast('Tempo nicht sicher erkannt – nutze Tap-Tempo.');
        if (S.view === 'beat') renderBeat();
      });
    }).catch(function (e) {
      T.analyzing = false;
      if (S.view === 'beat') renderBeat();
      toast('Analyse fehlgeschlagen: ' + (e && e.message || 'Format nicht unterstützt'));
    });
  }

  var taps = [];
  function tapTempo() {
    var now = performance.now();
    if (taps.length && now - taps[taps.length - 1] > 2500) taps = [];
    taps.push(now);
    if (taps.length > 12) taps.shift();
    var bpm = C.tapTempo(taps);
    var b = $('#tapTempo');
    if (bpm && taps.length >= 3) {
      setBpm(Math.round(bpm));
      if (b) b.textContent = 'Tap ' + taps.length + ' · ' + Math.round(bpm);
    } else if (b) b.textContent = 'Weiter tippen…';
  }
  function setBpm(v) {
    if (!S.cur) return;
    v = clamp(Number(v) || 90, 40, 240);
    S.cur.bpm = Math.round(v * 100) / 100;
    S.cur.bpmSet = true;
    touch(S.cur, { noRev: true });
    var inp = $('#bpm'); if (inp && document.activeElement !== inp) inp.value = S.cur.bpm;
    waveCache.key = '';
    recalcLoop();
    drawWave();
  }
  function setOffset(ms) {
    if (!S.cur) return;
    S.cur.offsetMs = Math.round(ms);
    S.cur.bpmSet = true;
    touch(S.cur, { noRev: true });
    var inp = $('#offset'); if (inp) inp.value = S.cur.offsetMs;
    recalcLoop();
    waveCache.key = '';
    drawWave();
  }

  // ================================================================ Lupe: Takt 1 und Tempo mit dem Finger genau setzen
  var CL = null;   // { mode: 'one'|'later', span, center, bar, magnet, prevMetro, drag }
  function laterBarMax() {
    var dur = tDuration(), bs = songBarSec(), off = songOffset(), n = 9;
    while (off + (n + 8 - 1) * bs < dur - bs) n += 8;
    return n;
  }
  function calibLineT() { return CL.mode === 'one' ? songOffset() : songOffset() + (CL.bar - 1) * songBarSec(); }
  function openCalib(mode) {
    if (!S.cur || !T.hasBeat) { toast('Erst einen Beat laden.'); return; }
    closeSheet();
    if (!CL) CL = { span: 2, magnet: true, prevMetro: S.settings.metronome };
    CL.mode = mode;
    if (mode === 'later') CL.bar = Math.min(CL.bar || laterBarMax(), laterBarMax());
    CL.center = calibLineT();
    tPause();
    $('#calib').classList.remove('hidden');
    renderCalib();
    if (!T.env) {   // Beats aus älteren Versionen: feine Wellenform nachberechnen
      var song = S.cur;
      Store.getAudio(song.id).then(function (rec) { if (rec && rec.blob) analyzeBeat(song, rec.blob, false); });
    }
  }
  function closeCalib() {
    tPause();
    if (CL) { S.settings.metronome = CL.prevMetro; saveSettings(); }
    CL = null;
    $('#calib').classList.add('hidden');
    $('#calib').innerHTML = '';
    if (S.view === 'beat') renderBeat();
    renderMini();
  }
  function renderCalib() {
    if (!CL) return;
    var one = CL.mode === 'one';
    $('#calib').innerHTML = '<div class="cbar"><b class="grow">🔍 ' + (one ? 'Schritt 1: Takt 1 genau setzen' : 'Schritt 2: Tempo exakt prüfen') + '</b>' +
      '<button class="btn sm pri" data-act="calib-close">Fertig</button></div>' +
      '<p class="cinfo">' + (one
        ? 'Zieh die <b class="cl-red">rote Linie</b> mit dem Finger genau auf den ersten Kick (die „Eins“). Die dünnen Linien sind die folgenden Schläge – liegen sie auf Ausschlägen, passt alles.'
        : 'Hier siehst du Takt ' + CL.bar + '. Zieh die <b class="cl-red">rote Linie</b> auf den Kick am Anfang dieses Takts. Aus dem Abstand zu Takt 1 berechnet die App das Tempo exakt – so läuft der Klick über den ganzen Song synchron.') + '</p>' +
      '<div class="cwrap"><canvas id="calibCanvas"></canvas>' + (T.env ? '' : '<div class="cload">Feine Wellenform wird berechnet …</div>') + '</div>' +
      '<div class="row nowrap" style="margin-top:8px"><button class="btn sm icon" data-act="calib-pan" data-v="-1" aria-label="Ausschnitt nach links">◀</button>' +
      '<div class="seg">' + [0.5, 1, 2, 4].map(function (z) {
        return '<button data-act="calib-zoom" data-v="' + z + '" class="' + (CL.span === z ? 'on' : '') + '">' + String(z).replace('.', ',') + ' s</button>';
      }).join('') + '</div><button class="btn sm icon" data-act="calib-pan" data-v="1" aria-label="Ausschnitt nach rechts">▶</button></div>' +
      '<div class="row" style="margin-top:8px">' + tg2('calib-magnet', CL.magnet, '🧲 Magnet', 'calib-magnet') +
      '<button class="btn sm" data-act="calib-center">Zur roten Linie</button></div>' +
      '<div class="kv cvals"><span>Takt 1 beginnt bei</span><b id="clOff"></b><span>Tempo</span><b id="clBpm"></b></div>' +
      '<div class="row" style="margin-top:10px"><button class="btn pri" id="clPlay" data-act="calib-play">' + (T.playing ? '❚❚ Stopp' : '▶ Probehören mit Klick') + '</button>' +
      (one ? '<button class="btn" data-act="calib-next">Weiter: Tempo prüfen →</button>'
        : '<button class="btn" data-act="calib-back">← Takt 1</button><div class="numbox"><button class="btn sm icon" data-act="calib-bar" data-v="-8" aria-label="Früherer Takt">−</button>' +
          '<span class="cbarno">Takt ' + CL.bar + '</span><button class="btn sm icon" data-act="calib-bar" data-v="8" aria-label="Späterer Takt">＋</button></div>') + '</div>';
    setupCalibCanvas();
    drawCalib();
  }
  function calibWindow() { return { a: CL.center - CL.span / 2, b: CL.center + CL.span / 2 }; }
  function drawCalib() {
    var cv = $('#calibCanvas');
    if (!cv || !CL) return;
    var dpr = window.devicePixelRatio || 1, W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
    if (!W || !H) return;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    var g = cv.getContext('2d'), w = calibWindow(), span = w.b - w.a;
    var css = getComputedStyle(document.documentElement);
    var col = function (n) { return css.getPropertyValue(n).trim(); };
    var X = function (t) { return (t - w.a) / span * W; };
    g.fillStyle = col('--bg3'); g.fillRect(0, 0, W, H);
    if (T.env) {
      g.fillStyle = col('--fg2');
      var mid = H * 0.55;
      for (var x = 0; x < W; x++) {
        var f0 = Math.floor((w.a + x / W * span) * 200), f1 = Math.max(f0 + 1, Math.floor((w.a + (x + 1) / W * span) * 200));
        var m = 0;
        for (var f = Math.max(0, f0); f < f1 && f < T.env.length; f++) if (T.env[f] > m) m = T.env[f];
        var hh = m / 255 * H * 0.42;
        g.fillRect(x, mid - hh, 1, Math.max(1, hh * 2));
      }
    }
    var beat = songBarSec() / 4, off = songOffset();
    var n0 = Math.ceil((w.a - off) / beat), n1 = Math.floor((w.b - off) / beat);
    g.font = (11 * dpr) + 'px sans-serif';
    for (var n = n0; n <= n1; n++) {
      var tx = X(off + n * beat), isBar = n % 4 === 0;
      g.fillStyle = isBar ? col('--acc2') : col('--line2');
      g.fillRect(Math.round(tx), 0, isBar ? 2 * dpr : dpr, H);
      if (isBar && n >= 0) g.fillText('Takt ' + (n / 4 + 1), tx + 4 * dpr, 13 * dpr);
    }
    var lx = X(calibLineT());
    g.fillStyle = col('--acc');
    g.fillRect(Math.round(lx - dpr), 0, 3 * dpr, H);
    g.beginPath(); g.arc(lx, H - 15 * dpr, 11 * dpr, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = 'bold ' + (12 * dpr) + 'px sans-serif';
    g.fillText('↔', lx, H - 11 * dpr); g.textAlign = 'left';
    if (T.playing) {
      var px = X(visPos());
      if (px >= 0 && px <= W) { g.fillStyle = col('--now'); g.fillRect(px, 0, 2 * dpr, H); }
    }
    var o = $('#clOff'); if (o) o.textContent = Math.round(off * 1000) + ' ms';
    var b = $('#clBpm'); if (b) b.textContent = Number(S.cur.bpm).toFixed(2) + ' BPM';
  }
  function setupCalibCanvas() {
    var cv = $('#calibCanvas');
    if (!cv) return;
    var tAt = function (e) {
      var r = cv.getBoundingClientRect(), w = calibWindow();
      return w.a + clamp((e.clientX - r.left) / r.width, 0, 1) * (w.b - w.a);
    };
    cv.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      try { cv.setPointerCapture(e.pointerId); } catch (x) {}
      CL.drag = true;
      moveCalibLine(tAt(e), false);
    });
    cv.addEventListener('pointermove', function (e) { if (CL && CL.drag) moveCalibLine(tAt(e), false); });
    cv.addEventListener('pointerup', function (e) { if (!CL || !CL.drag) return; CL.drag = false; moveCalibLine(tAt(e), CL.magnet); vib(6); });
    cv.addEventListener('pointercancel', function () { if (CL) CL.drag = false; });
  }
  function moveCalibLine(t, snap) {
    if (snap && T.env) {
      var win = Math.max(0.03, CL.span * 0.04);
      var hit = C.snapOnset(T.env, 200, t, win, win);
      if (hit && hit.strength > Math.max(6, T.envMedian * 2)) t = hit.t;
    }
    if (CL.mode === 'one') setOffset(Math.max(0, t) * 1000);
    else {
      var bpm = C.bpmFromTwoPoints(songOffset(), t, CL.bar);
      if (bpm && bpm > 40 && bpm < 240) setBpm(bpm);
    }
    drawCalib();
  }

  // ================================================================ Tap-Aufnahme
  var TR = null;
  function openTapper(line) {
    var A = getAn();
    var start = line;
    while (start < A.kinds.length && A.kinds[start] !== 'lyric') start++;
    if (start >= A.kinds.length) { toast('Keine Textzeile gefunden.'); return; }
    closeSheet();
    TR = { line: start, k: 0, hist: [] };
    pushUndo();
    $('#tapper').classList.remove('hidden');
    renderTapper();
  }
  function renderTapper() {
    var el = $('#tapper');
    if (!TR) { el.classList.add('hidden'); return; }
    var A = getAn(), a = A.analyses[TR.line];
    var chips = a.words.map(function (w) {
      if (!w.syl.length) return '';
      var s = '<span class="word">';
      for (var k = w.first; k < w.first + w.syl.length; k++) {
        s += '<span class="chip' + (k === TR.k ? ' next' : '') + (k < TR.k ? ' done' : '') + '">' + esc(a.syllables[k].t) + '</span>';
      }
      return s + '</span>';
    }).join(' ');
    el.innerHTML = '<div class="row nowrap"><b class="grow">● Tap-Aufnahme</b><button class="btn sm" data-act="tap-close">Fertig</button></div>' +
      '<div class="muted">Takt ' + (A.tl.starts[TR.line] + 1) + ' · Silbe ' + Math.min(TR.k + 1, a.syllables.length) + '/' + a.syllables.length + ' · Raster ' + SUB_LABELS[S.cur.subdivision] + ' · <span id="tapClock">' + esc(posText()) + '</span></div>' +
      '<div class="tline chips">' + chips + '</div>' +
      '<div class="row"><button class="btn pri" data-act="tap-play">' + (T.playing ? '❚❚ Pause' : '▶ Start (mit Vorlauf)') + '</button>' +
      '<button class="btn" data-act="tap-undo"' + (TR.hist.length ? '' : ' disabled') + '>↶ Zurück</button>' +
      '<button class="btn" data-act="tap-skip">Zeile überspringen</button></div>' +
      '<button class="pad" id="tapPad">TAP<br><span style="font-size:14px;font-weight:600">bei jeder Silbe tippen' + (window.matchMedia('(pointer:fine)').matches ? ' · Leertaste' : '') + '</span></button>' +
      '<div class="row"><span class="muted grow">Tap-Ausgleich (Kopfhörer-Verzögerung)</span><button class="btn sm" data-act="tap-off" data-v="-10">−10</button>' +
      '<b style="font-family:var(--mono);min-width:64px;text-align:center">' + S.settings.tapOffsetMs + ' ms</b><button class="btn sm" data-act="tap-off" data-v="10">+10</button></div>';
    var pad = $('#tapPad');
    pad.addEventListener('pointerdown', function (e) { e.preventDefault(); doTap(); });
  }
  function updateTapperClock() { var c = $('#tapClock'); if (c) c.textContent = posText(); }
  function doTap() {
    if (!TR) return;
    if (!T.playing) { toast('Erst auf Start tippen – dann im Takt mittappen.'); return; }
    var pad = $('#tapPad');
    if (pad) { pad.classList.add('hit'); setTimeout(function () { pad.classList.remove('hit'); }, 90); }
    var A = getAn(), sub = S.cur.subdivision;
    var t = tPos() - audioLag() - S.settings.tapOffsetMs / 1000;
    var barPos = (t - songOffset()) / songBarSec();
    var rel = (barPos - A.tl.starts[TR.line]) * C.TICKS;
    var step = C.cellTicks(sub), rg = C.lineRange(A.tl.bars[TR.line], sub);
    var ln = S.cur.lines[TR.line], m = ln.syl[TR.k];
    var tick = clamp(C.cellToTick(Math.round(rel / step), sub), rg.min, rg.max);
    for (var pj = TR.k - 1; pj >= 0; pj--) {   // nie vor die vorige Silbe
      var pp = ln.syl[pj].pos;
      if (pp !== null && pp !== undefined) { tick = Math.max(tick, pp + step); break; }
    }
    TR.hist.push({ line: TR.line, k: TR.k, old: m.pos, before: ln.syl.map(function (x) { return x.pos; }) });
    var pos = ln.syl.map(function (x) { return x.pos === undefined ? null : x.pos; });
    pos[TR.k] = tick;
    pos = C.orderPositions(pos, TR.k, rg.min, rg.max, step);
    ln.syl.forEach(function (x, j) { x.pos = pos[j]; });
    TR.k++;
    if (TR.k >= A.analyses[TR.line].syllables.length) nextTapLine();
    touch(S.cur, { noRev: true });
    renderTapper();
  }
  function nextTapLine() {
    var A = getAn();
    var n = TR.line + 1;
    while (n < A.kinds.length && A.kinds[n] !== 'lyric') n++;
    if (n >= A.kinds.length) {
      tPause();
      closeTapper();
      toast('Aufnahme fertig – alle Zeilen gesetzt.');
      return;
    }
    TR.line = n; TR.k = 0;
  }
  function closeTapper() {
    TR = null;
    $('#tapper').classList.add('hidden');
    $('#tapper').innerHTML = '';
    if (S.view === 'flow') renderFlow();
  }

  // ================================================================ Teleprompter
  function openPrompter() {
    if (!S.cur) return;
    closeSheet();
    var el = $('#prompter');
    var A = getAn();
    var html = '<div class="pbar"><button class="btn sm" data-act="prompt-close">✕</button>' +
      '<button class="btn sm" id="promptPlay" data-act="play">' + (T.playing ? '❚❚ Pause' : '▶ Start') + '</button>' +
      '<span class="grow" style="flex:1"></span><button class="btn sm" data-act="prompt-size" data-v="-4">A−</button><button class="btn sm" data-act="prompt-size" data-v="4">A+</button></div>' +
      '<div class="ptext" id="ptext" style="font-size:' + S.settings.prompterSize + 'px">';
    S.cur.lines.forEach(function (l, i) {
      var k = A.kinds[i];
      if (k === 'heading') html += '<div class="ph">' + esc(l.text.trim().replace(/^\[|\]$/g, '')) + '</div>';
      else if (k === 'lyric') html += '<div class="pl" data-l="' + i + '" data-act="prompt-jump">' + karaokeHtml(i, A) + '</div>';
      else if (k === 'pause') html += '<div class="pl" data-l="' + i + '" style="opacity:.5">· · ·</div>';
    });
    html += '</div>';
    el.innerHTML = html;
    el.classList.remove('hidden');
    promptState = -1;
    keepAwake(true);
    updatePrompter();
  }
  /** Zeilentext mit hervorgehobenen Atempausen (für den Teleprompter). */
  function breathHtml(text) {
    var BR = '<span class="pbr">’</span>';
    return text.split(/(\s+)/).map(function (tok) {
      if (!tok || /^\s+$/.test(tok)) return esc(tok);
      if (/^\/+$/.test(tok)) return BR;
      var m = tok.match(/^([^0-9A-Za-zÀ-ÖØ-öø-ÿĀ-žß]*)([\s\S]*?)([^0-9A-Za-zÀ-ÖØ-öø-ÿĀ-žß]*)$/);
      if (!m) return esc(tok);
      var lead = m[1], trail = m[3];
      return (lead.indexOf('/') >= 0 ? BR : '') + esc(lead.replace(/\//g, '')) + esc(m[2]) +
        esc(trail.replace(/\//g, '')) + (trail.indexOf('/') >= 0 ? ' ' + BR : '');
    }).join('');
  }
  /** Zeile als einzelne Silben, damit sie im Takt aufleuchten können (Karaoke). */
  function karaokeHtml(i, A) {
    var a = A.analyses[i], ln = S.cur.lines[i], out = [], br = {};
    (a.breaths || []).forEach(function (k) { br[k] = true; });
    if (br[-1]) out.push('<span class="pbr">’</span>');
    a.words.forEach(function (w) {
      if (!w.syl.length) { out.push(esc(w.raw)); return; }
      var s = '';
      for (var k = w.first; k < w.first + w.syl.length; k++) {
        var m = ln.syl[k] || {};
        var placed = m.pos !== null && m.pos !== undefined;
        s += '<span class="ks' + (placed ? '' : ' unpl') + '" data-k="' + k + '"' + (placed ? ' data-p="' + m.pos + '"' : '') + '>' + esc(a.syllables[k].t) + '</span>';
      }
      if (br[w.first + w.syl.length - 1]) s += ' <span class="pbr">’</span>';
      out.push(s);
    });
    return out.join(' ');
  }
  var promptState = -1, promptSyl = '';
  function updatePrompter() {
    var loc = currentLoc();
    // aktuelle Silbe: die zuletzt erreichte gesetzte Silbe im ganzen Song (auch im Auftakt/Überhang)
    var now = visPos(), ev = flowEvents(), lo = 0, hi = ev.length;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (ev[mid].t <= now + 0.01) lo = mid + 1; else hi = mid; }
    var e = lo > 0 ? ev[lo - 1] : null;
    if (e && now - e.t > songBarSec()) e = null;
    var line = e ? e.line : (loc ? loc.line : -1);
    var sylKey = e ? e.line + ':' + e.k : '';
    if (sylKey !== promptSyl) {
      promptSyl = sylKey;
      $$('#ptext .ks.now, #ptext .ks.sung').forEach(function (x) { x.classList.remove('now', 'sung'); });
      if (e) {
        var pe = S.cur.lines[e.line].syl[e.k].pos;
        $$('#ptext .pl[data-l="' + e.line + '"] .ks[data-p]').forEach(function (x) {
          var p = Number(x.dataset.p);
          if (p === pe) x.classList.add('now'); else if (p < pe) x.classList.add('sung');
        });
      }
    }
    if (line === promptState) return;
    promptState = line;
    $$('#ptext .pl').forEach(function (e) {
      var i = Number(e.dataset.l);
      e.classList.toggle('cur', i === line);
      e.classList.toggle('done', line >= 0 && i < line);
    });
    var cur = $('#ptext .pl.cur');
    if (cur) cur.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  function closePrompter() {
    $('#prompter').classList.add('hidden');
    $('#prompter').innerHTML = '';
    keepAwake(T.playing);
  }

  // ================================================================ Mehr
  function renderMore() {
    var v = $('#v-more');
    var h = '';
    if (S.cur) {
      var A = getAn(), st = C.stats(A.analyses, S.cur.lines, S.cur.bpm, A.rhymes);
      h += '<div class="card"><h3>Statistik · ' + esc(S.cur.title) + '</h3><div class="kv">' +
        '<span>Silben gesamt</span><b>' + st.syllables + '</b>' +
        '<span>Takte</span><b>' + st.bars + (st.seconds ? ' (' + fmtTime(st.seconds) + ' bei ' + S.cur.bpm + ' BPM)' : '') + '</b>' +
        '<span>Ø Silben pro Takt</span><b>' + st.avgPerBar.toFixed(1) + '</b>' +
        '<span>Max. Silben pro Takt</span><b>' + Math.round(st.maxPerBar) + '</b>' +
        '<span>Silben pro Sekunde</span><b>' + st.sylPerSec.toFixed(2) + '</b>' +
        '<span>Wörter / verschiedene</span><b>' + st.words + ' / ' + st.unique + (st.words ? ' (' + Math.round(st.unique / st.words * 100) + ' %)' : '') + '</b>' +
        '<span>Reimdichte</span><b>' + Math.round(st.rhymeDensity * 100) + ' % der Silben reimen</b>' +
        '<span>Atempausen</span><b>' + st.breaths + '</b>' +
        '<span>Längste Phrase ohne Atem</span><b>' + st.longestPhrase + ' Silben' +
        (st.longestFrom >= 0 ? ' (Takt ' + (A.tl.starts[st.longestFrom] + 1) + '–' + (A.tl.starts[st.longestTo] + A.tl.bars[st.longestTo]) + ')' : '') + '</b>' +
        '</div>';
      if (st.perBar.length) {
        var mx = Math.max.apply(null, st.perBar.concat([1]));
        h += '<label class="f" style="margin-top:12px">Silben pro Takt (Verlauf)</label><div class="density">' +
          st.perBar.map(function (n) { return '<span style="height:' + Math.max(3, n / mx * 100) + '%" title="' + Math.round(n) + '"></span>'; }).join('') + '</div>';
      }
      h += '<div class="row" style="margin-top:12px"><button class="btn" data-act="prompter">▣ Teleprompter</button><button class="btn" data-act="print">⎙ Drucken / PDF</button>' +
        '<button class="btn" data-act="txt-song" data-id="' + S.cur.id + '">⇩ Text exportieren</button></div></div>';
    }
    h = '<div class="card"><h3>Hilfe</h3><p class="muted">Jeden Knopf kannst du gedrückt halten, dann wird er erklärt.</p><div class="row">' +
      '<button class="btn" data-act="intro-open">Einführung ansehen</button><button class="btn" data-act="help-mode">? Erklär-Modus</button>' +
      '<button class="btn" data-act="tips-reset">Tipps wieder anzeigen</button></div></div>' + h;
    h += '<div class="card"><h3>Reimfinder</h3><p class="muted">Sucht in all deinen eigenen Texten nach Wörtern mit gleichem Reimklang – komplett offline.</p>' +
      '<input type="search" id="rhymeQ" placeholder="Wort eingeben, z. B. Nacht" autocomplete="off" autocapitalize="off"><div id="rhymeRes" style="margin-top:10px"></div></div>';
    if (S.cur) {
      h += '<div class="card"><h3>Versionen</h3><p class="muted">Automatische Schnappschüsse beim Songwechsel und alle 10 Minuten Arbeit (max. 20).</p>' +
        '<div id="versions" class="muted">lädt…</div><div class="row" style="margin-top:8px"><button class="btn sm" data-act="snap-now">Jetzt Version sichern</button></div></div>';
    }
    h += '<div class="card"><h3>Backup</h3><p class="muted">Deine Songs liegen nur in diesem Browser auf diesem Gerät. Exportiere regelmäßig – z. B. in iCloud/Google Drive – und importiere die Datei auf einem anderen Gerät.</p>' +
      '<div class="kv" style="margin-bottom:10px"><span>Letzter Export</span><b>' + (S.settings.lastExport ? fmtDate(S.settings.lastExport) : 'noch nie') + '</b>' +
      '<span>Songs</span><b>' + S.songs.filter(function (s) { return !s.trashed; }).length + '</b></div>' +
      '<label class="row" style="gap:10px;margin-bottom:10px"><input type="checkbox" id="expAudio" style="width:22px;height:22px"> Beats mit exportieren <span class="muted">(Datei wird groß)</span></label>' +
      '<div class="row"><button class="btn pri" data-act="export">⇩ Backup exportieren</button>' +
      (navigator.canShare ? '<button class="btn" data-act="export-share">Teilen…</button>' : '') +
      '<button class="btn" data-act="import">⇧ Backup importieren</button></div></div>';
    h += '<div class="card"><h3>Persönliches Wörterbuch</h3><p class="muted">Deine Silben-Korrekturen. Neu anlegen: im Flow eine Silbe antippen → „Silben“.</p><div id="lexList"></div>' +
      '<div class="row nowrap" style="margin-top:8px"><input type="text" id="lexNew" placeholder="z. B. Mu-se-um" autocomplete="off" autocapitalize="off"><button class="btn" data-act="lex-add">Hinzufügen</button></div></div>';
    h += '<div class="card"><h3>Darstellung</h3><div class="seg">' +
      [['dark', 'Dunkel'], ['light', 'Hell'], ['system', 'System']].map(function (t) {
        return '<button data-act="theme" data-v="' + t[0] + '" class="' + (S.settings.theme === t[0] ? 'on' : '') + '">' + t[1] + '</button>';
      }).join('') + '</div></div>';
    h += '<div class="card"><h3>Speicher</h3><div class="kv" id="storageInfo"><span>Status</span><b>…</b></div>' +
      '<p class="muted">Tipp iPhone: Safari löscht Website-Daten nach 7 Tagen ohne Besuch. Als App auf dem Home-Bildschirm (Teilen → „Zum Home-Bildschirm“) passiert das nicht – Backup trotzdem nicht vergessen.</p></div>';
    h += '<div class="card"><h3>Kurzanleitung</h3><ol class="small" style="padding-left:18px;margin:0">' +
      '<li><b>Text</b>: Songtext reinkopieren. Jede Zeile = 1 Takt, links steht die Silbenzahl. Abschnitte mit [Hook], [Part 1].</li>' +
      '<li><b>Flow</b>: Raster wählen (8tel/16tel/32tel oder Triolen). Leeres Feld antippen = nächste Silbe dorthin. Silbe antippen = auswählen, dann Feld antippen = verschieben.</li>' +
      '<li><b>⋯ an der Zeile</b>: automatisch setzen, strecken, Takte pro Zeile, loopen, Tap-Aufnahme.</li>' +
      '<li><b>Ebenen</b>: Reime, Vokalklänge, Betonungen und jede Markerfarbe einzeln ein-/ausblenden.</li>' +
      '<li><b>Beat</b>: MP3/WAV laden, BPM erkennen oder tappen, „Takt 1 = jetzt“ setzen – der Flow zeigt live, wo du bist.</li>' +
      '<li><b>Tap-Aufnahme</b>: Beat läuft, du tippst bei jeder Silbe – die App setzt sie automatisch ins Raster.</li>' +
      '<li><b>Atempausen</b>: im Text <b>/</b> zwischen zwei Wörter schreiben oder im Flow Werkzeug „Atem“ → Silbe antippen. Im Raster steht ’ im freien Feld; rot umrandet heißt: keine Zeit zum Atmen.</li>' +
      '<li>Silben falsch gezählt? Silbe antippen → „Silben“ → korrigieren. Gilt für alle Songs.</li>' +
      '</ol><p class="muted">Songtext-Studio ' + VERSION + ' · läuft komplett offline, keine Daten verlassen dein Gerät.</p></div>';
    v.innerHTML = h;
    renderLexList();
    if (S.cur) renderVersions();
    renderStorageInfo();
  }
  function renderVersions() {
    Store.versions(S.cur.id).then(function (list) {
      var box = $('#versions');
      if (!box) return;
      if (!list.length) { box.innerHTML = 'Noch keine Versionen.'; return; }
      box.innerHTML = list.map(function (v) {
        var first = (v.lines.find(function (l) { return C.lineKind(l.text) === 'lyric'; }) || { text: '' }).text;
        return '<div class="row nowrap" style="padding:6px 0;border-bottom:1px solid var(--line)"><div class="grow small"><b>' + fmtDate(v.ts) + '</b> · ' +
          v.lines.filter(function (l) { return C.lineKind(l.text) === 'lyric'; }).length + ' Zeilen<div class="muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(first) + '</div></div>' +
          '<button class="btn sm" data-act="restore-version" data-v="' + v.vid + '">Wiederherstellen</button></div>';
      }).join('');
    });
  }
  function renderLexList() {
    var box = $('#lexList');
    if (!box) return;
    var keys = Object.keys(lex()).sort();
    box.innerHTML = keys.length ? keys.map(function (k) {
      return '<div class="row nowrap" style="padding:4px 0"><span class="grow"><b>' + esc(k) + '</b> → ' + esc(lex()[k].join('-')) + ' <span class="muted">(' + lex()[k].length + ')</span></span>' +
        '<button class="btn sm danger" data-act="lex-del" data-v="' + esc(k) + '">✕</button></div>';
    }).join('') : '<div class="muted">Noch keine eigenen Einträge.</div>';
  }
  function renderStorageInfo() {
    var box = $('#storageInfo');
    if (!box) return;
    var rows = ['<span>Speicherart</span><b>' + (Store.fallback ? 'localStorage (eingeschränkt)' : 'IndexedDB') + '</b>'];
    var p1 = navigator.storage && navigator.storage.estimate ? navigator.storage.estimate() : Promise.resolve(null);
    var p2 = navigator.storage && navigator.storage.persisted ? navigator.storage.persisted() : Promise.resolve(null);
    Promise.all([p1, p2]).then(function (r) {
      if (r[0]) rows.push('<span>Belegt</span><b>' + fmtBytes(r[0].usage) + ' von ' + fmtBytes(r[0].quota) + '</b>');
      if (r[1] !== null) rows.push('<span>Dauerhaft</span><b>' + (r[1] ? 'ja ✓' : 'nein – Browser darf bei Platzmangel räumen') + '</b>');
      var b = $('#storageInfo'); if (b) b.innerHTML = rows.join('');
    }).catch(function () {});
  }
  function renderRhymes() {
    var q = ($('#rhymeQ') || {}).value || '';
    var box = $('#rhymeRes');
    if (!box) return;
    q = q.trim();
    if (!q) { box.innerHTML = ''; return; }
    var target = C.wordRhyme(q, lex());
    if (!target) { box.innerHTML = '<span class="muted">Kein Reimklang erkannt.</span>'; return; }
    var index = {};
    S.songs.forEach(function (s) {
      if (s.trashed) return;
      s.lines.forEach(function (l) {
        if (C.lineKind(l.text) !== 'lyric') return;
        C.analyzeLine(l.text, lex()).words.forEach(function (w) {
          if (!w.core || w.core.length < 2) return;
          var k = w.core.toLowerCase();
          if (!index[k]) {
            var t = C.rhymeTail(w.info);
            if (!t) return;
            index[k] = { word: w.core, key: t.key, vowels: t.vowels, songs: {} };
          }
          index[k].songs[s.title] = 1;
        });
      });
    });
    var ql = target.word.toLowerCase();
    var perfect = [], assonant = [];
    Object.keys(index).forEach(function (k) {
      if (k === ql) return;
      var e = index[k];
      if (e.key === target.key) perfect.push(e);
      else if (e.vowels === target.vowels) assonant.push(e);
    });
    function chips(list) {
      return list.slice(0, 60).map(function (e) {
        return '<button class="toggle" data-act="copy-word" data-v="' + esc(e.word) + '" title="' + esc(Object.keys(e.songs).join(', ')) + '">' + esc(e.word) + '</button>';
      }).join(' ');
    }
    box.innerHTML = '<div class="muted small">Reimklang: <b>' + esc(target.vowels) + '</b></div>' +
      '<label class="f" style="margin-top:8px">Reime (' + perfect.length + ')</label><div class="row">' + (chips(perfect) || '<span class="muted">–</span>') + '</div>' +
      '<label class="f" style="margin-top:8px">Gleiche Vokale (' + assonant.length + ')</label><div class="row">' + (chips(assonant) || '<span class="muted">–</span>') + '</div>';
  }

  // ---------------------------------------------------------------- Export / Import
  function exportAll(share) {
    flushSaves();
    var withAudio = !!($('#expAudio') && $('#expAudio').checked);
    var data = { app: APP, format: 1, version: VERSION, exported: new Date().toISOString(),
      settings: S.settings, songs: S.songs.map(stripRuntime) };
    var p = Promise.resolve();
    if (withAudio) {
      data.audio = {};
      p = Promise.all(S.songs.filter(function (s) { return s.beat; }).map(function (s) {
        return Store.getAudio(s.id).then(function (rec) {
          if (!rec || !rec.blob) return;
          return blobToBase64(rec.blob).then(function (b64) { data.audio[s.id] = { name: rec.name, type: rec.type, data: b64 }; });
        });
      }));
    }
    return p.then(function () {
      var json = JSON.stringify(data);
      var name = 'songtext-studio-backup-' + today() + '.json';
      var done = function () {
        S.settings.lastExport = Date.now(); saveSettings();
        toast('Backup exportiert (' + fmtBytes(json.length) + ')');
        if (S.view === 'more') renderMore();
        if (S.view === 'library') renderLibrary();
      };
      if (share && navigator.canShare) {
        var file = new File([json], name, { type: 'application/json' });
        if (navigator.canShare({ files: [file] })) {
          return navigator.share({ files: [file], title: 'Songtext-Studio Backup' }).then(done).catch(function (e) {
            if (e && e.name !== 'AbortError') toast('Teilen nicht möglich – lade die Datei stattdessen herunter.');
          });
        }
      }
      download(json, name, 'application/json');
      done();
    });
  }
  function handleImportFile(file) {
    if (!file) return;
    file.text().then(function (txt) {
      var data;
      try { data = JSON.parse(txt); } catch (e) { toast('Keine gültige Backup-Datei.'); return; }
      if (!data || data.app !== APP || !Array.isArray(data.songs)) { toast('Diese Datei ist kein Songtext-Studio-Backup.'); return; }
      var n = data.songs.length, nAudio = data.audio ? Object.keys(data.audio).length : 0;
      openSheet('<h3>Backup importieren</h3><p>' + n + ' Songs' + (nAudio ? ', ' + nAudio + ' Beats' : '') + ' vom ' + esc((data.exported || '').slice(0, 10)) + '.</p>' +
        '<div class="sheet-list"><button id="impMerge"><span class="ic">⇄</span><span><b>Zusammenführen</b><br><span class="muted">Neue Songs hinzufügen, bei gleichen Songs gewinnt die neuere Fassung</span></span></button>' +
        '<button id="impReplace"><span class="ic">⟲</span><span><b>Alles ersetzen</b><br><span class="muted">Aktuelle Bibliothek wird durch das Backup ersetzt</span></span></button></div>' +
        '<div class="row" style="justify-content:flex-end"><button class="btn" data-act="sheet-close">Abbrechen</button></div>');
      $('#impMerge').onclick = function () { closeSheet(); doImport(data, false); };
      $('#impReplace').onclick = function () {
        confirmSheet('Wirklich ersetzen?', 'Alle ' + S.songs.length + ' Songs in diesem Browser werden durch das Backup ersetzt. Das lässt sich nicht rückgängig machen.', 'Ersetzen', function () { doImport(data, true); }, true);
      };
    });
  }
  function doImport(data, replace) {
    var ops = [];
    var added = 0, updated = 0, kept = 0;
    var incoming = {};
    data.songs.forEach(function (s) { if (s && s.id) incoming[s.id] = s; });
    if (replace) {
      S.songs.forEach(function (s) { if (!incoming[s.id]) { ops.push(Store.delSong(s.id)); ops.push(Store.delAudio(s.id)); } });
      S.songs = [];
    }
    Object.keys(incoming).forEach(function (id) {
      var s = sanitizeSong(incoming[id]);
      var ex = S.songs.find(function (x) { return x.id === id; });
      if (ex && (ex.updated || 0) >= (s.updated || 0)) { kept++; return; }
      if (ex) { S.songs[S.songs.indexOf(ex)] = s; updated++; } else { S.songs.push(s); added++; }
      ops.push(Store.putSong(s));
      var au = data.audio && data.audio[id];
      if (au && au.data) ops.push(Store.putAudio(id, { blob: base64ToBlob(au.data, au.type), name: au.name, type: au.type, size: Math.round(au.data.length * 0.75) }));
    });
    if (data.settings && data.settings.lexicon) {
      Object.keys(data.settings.lexicon).forEach(function (k) { if (!lex()[k]) lex()[k] = data.settings.lexicon[k]; });
      S.lexRev++; saveSettings();
    }
    Promise.all(ops).then(function () {
      if (S.cur) {
        var again = S.songs.find(function (x) { return x.id === S.cur.id; });
        S.cur = null;
        if (again) openSong(again.id, S.view === 'library' ? 'library' : null);
      }
      toast('Import: ' + added + ' neu, ' + updated + ' aktualisiert' + (kept ? ', ' + kept + ' unverändert' : ''));
      render();
    }).catch(function (e) { toast('Import fehlgeschlagen: ' + (e && e.message || e)); });
  }
  function sanitizeSong(s) {
    var base = newSong(s.title);
    Object.keys(base).forEach(function (k) { if (s[k] !== undefined) base[k] = s[k]; });
    base.id = s.id;
    base.lines = Array.isArray(s.lines) ? s.lines.map(function (l) {
      return { id: l.id || uid(), text: String(l.text || ''), bars: Number(l.bars) || 1, syl: Array.isArray(l.syl) ? l.syl : [] };
    }) : [];
    if (C.SUBDIVISIONS.indexOf(base.subdivision) < 0) base.subdivision = 16;
    return base;
  }
  function exportTxt(id) {
    var s = S.songs.find(function (x) { return x.id === id; });
    if (!s) return;
    var body = s.title + (s.artist ? ' – ' + s.artist : '') + '\n' + (s.bpm ? s.bpm + ' BPM\n' : '') + '\n' +
      s.lines.map(function (l) {
        var k = C.lineKind(l.text);
        return k === 'lyric' ? l.text + '  (' + C.countSyllables(l.text, lex()) + ')' : l.text;
      }).join('\n') + (s.notes ? '\n\n--- Notizen ---\n' + s.notes : '') + '\n';
    download(body, (s.title || 'song').replace(/[^\wäöüÄÖÜß -]+/g, '').trim() + '.txt', 'text/plain;charset=utf-8');
  }

  // ================================================================ Aktionen
  var actions = {
    'nav': function (el) { go(el.dataset.view); },
    'new-song': function () { closeSheet(); createSong(); },
    'open-song': function (el) { closeSheet(); openSong(el.dataset.id); },
    'song-menu': function (el, ev) { ev.stopPropagation(); songMenu(el.dataset.id); },
    'dup-song': function (el) {
      closeSheet();
      var s = S.songs.find(function (x) { return x.id === el.dataset.id; });
      if (!s) return;
      var c = deep(stripRuntime(s));
      c.id = uid(); c.title = s.title + ' (Kopie)'; c.created = c.updated = Date.now(); c.beat = null; c.beatInfo = null;
      S.songs.push(c); touch(c);
      toast('Kopie angelegt (ohne Beat)');
      renderLibrary();
    },
    'txt-song': function (el) { closeSheet(); exportTxt(el.dataset.id); },
    'trash-song': function (el) {
      closeSheet();
      var s = S.songs.find(function (x) { return x.id === el.dataset.id; });
      if (!s) return;
      s.trashed = true; touch(s, { noRev: true });
      if (S.cur && S.cur.id === s.id) { tPause(); S.cur = null; }
      toast('In den Papierkorb verschoben', { label: 'Rückgängig', fn: function () { s.trashed = false; touch(s, { noRev: true }); renderLibrary(); } });
      renderLibrary();
    },
    'restore-song': function (el) {
      closeSheet();
      var s = S.songs.find(function (x) { return x.id === el.dataset.id; });
      if (s) { s.trashed = false; touch(s, { noRev: true }); toast('Wiederhergestellt'); renderLibrary(); }
    },
    'purge-song': function (el) {
      var id = el.dataset.id;
      var s = S.songs.find(function (x) { return x.id === id; });
      confirmSheet('Endgültig löschen?', '„' + esc(s ? s.title : '') + '“ samt Beat und Versionen wird gelöscht. Das lässt sich nicht rückgängig machen.', 'Löschen', function () {
        S.songs = S.songs.filter(function (x) { return x.id !== id; });
        Store.delSong(id); Store.delAudio(id);
        Store.versions(id).then(function (l) { l.forEach(function (v) { Store.delVersion(v.vid); }); });
        renderLibrary();
      }, true);
    },
    'lib-status': function (el) { S.statusFilter = el.dataset.v; renderLibrary(); },
    'lib-tag': function (el) { S.tagFilter = S.tagFilter === el.dataset.v ? '' : el.dataset.v; renderLibrary(); },
    'lib-trash': function () { S.trash = !S.trash; renderLibrary(); },
    'sheet-close': closeSheet,
    'paste': function () {
      if (!navigator.clipboard || !navigator.clipboard.readText) { toast('Einfügen bitte direkt im Textfeld (lange tippen → Einsetzen).'); return; }
      navigator.clipboard.readText().then(function (t) {
        var ed = $('#ed');
        if (!ed || !t) return;
        var st = ed.selectionStart, en = ed.selectionEnd;
        ed.value = ed.value.slice(0, st) + t + ed.value.slice(en);
        autoGrow(ed); updateGutter(); applyTextDebounced(); applyTextDebounced.flush();
        toast('Eingefügt');
      }).catch(function () { toast('Kein Zugriff auf die Zwischenablage – bitte lange ins Textfeld tippen → Einsetzen.'); });
    },
    'sub': function (el) { S.cur.subdivision = Number(el.dataset.v); touch(S.cur, { noRev: true }); closeSheet(); renderFlow(); toast('Raster: ' + SUB_LABELS[S.cur.subdivision]); },
    'raster': rasterSheet,
    'flow-mode': function (el) { closeSheet(); S.flowMode = el.dataset.v; S.sel = null; renderFlow(); renderSelbar(); },
    'tool': function (el) { S.tool = el.dataset.v; S.sel = null; renderFlow(); renderSelbar(); },
    'marker': function (el) { S.marker = Number(el.dataset.v); renderFlow(); },
    'shift-toggle': function () { S.settings.shiftFollowing = !S.settings.shiftFollowing; saveSettings(); renderFlow(); },
    'word-toggle': function () { S.settings.wholeWord = !S.settings.wholeWord; saveSettings(); renderFlow(); },
    'undo': doUndo,
    'redo': doRedo,
    'layers': layersSheet,
    'layer': function (el) { var L = S.settings.layers; L[el.dataset.v] = !L[el.dataset.v]; saveSettings(); el.classList.toggle('on'); renderFlow(); },
    'layer-marker': function (el) { var L = S.settings.layers, m = Number(el.dataset.v) - 1; L.markers[m] = !L.markers[m]; saveSettings(); el.classList.toggle('on'); renderFlow(); },
    'flow-menu': flowMenu,
    'line-menu': function (el) { lineMenu(Number(el.closest('[data-l]').dataset.l)); },
    'line-auto': function (el) { pushUndo(); lineAuto(Number(el.dataset.l), el.dataset.v); touch(S.cur, { noRev: true }); closeSheet(); refreshLine(Number(el.dataset.l)); },
    'line-stress': function (el) { pushUndo(); suggestStress(Number(el.dataset.l)); touch(S.cur, { noRev: true }); closeSheet(); refreshLine(Number(el.dataset.l)); },
    'line-bars': function (el) {
      var i = Number(el.dataset.l), b = Number(el.dataset.v);
      pushUndo();
      var ln = S.cur.lines[i], sub = S.cur.subdivision, rg = C.lineRange(b, sub);
      ln.bars = b;
      var pos = C.orderPositions(ln.syl.map(function (m) { return m.pos === undefined ? null : m.pos; }), null, rg.min, rg.max, C.cellTicks(sub));
      ln.syl.forEach(function (m, j) { m.pos = pos[j]; });
      touch(S.cur);
      closeSheet(); renderFlow();
    },
    'line-play': function (el) { closeSheet(); playFromLine(Number(el.dataset.l)); },
    'line-loop': function (el) { closeSheet(); var i = Number(el.dataset.l); setLoopLine(i); if (inLoop(i) && !T.playing) playFromLine(i); },
    'tap-line': function (el) { openTapper(Number(el.dataset.l)); },
    'tap-start': function () { openTapper(0); },
    'all-auto': function () { pushUndo(); eachLyric(function (i) { lineAuto(i, 'seq'); }); touch(S.cur, { noRev: true }); closeSheet(); renderFlow(); toast('Alle Zeilen gesetzt', { label: 'Rückgängig', fn: doUndo }); },
    'all-stretch': function () { pushUndo(); eachLyric(function (i) { lineAuto(i, 'stretch'); }); touch(S.cur, { noRev: true }); closeSheet(); renderFlow(); toast('Alle Zeilen gestreckt', { label: 'Rückgängig', fn: doUndo }); },
    'all-clear': function () { pushUndo(); eachLyric(function (i) { lineAuto(i, 'clear'); }); touch(S.cur, { noRev: true }); closeSheet(); renderFlow(); toast('Raster geleert', { label: 'Rückgängig', fn: doUndo }); },
    'all-stress': function () { pushUndo(); eachLyric(suggestStress); touch(S.cur, { noRev: true }); closeSheet(); renderFlow(); toast('Betonungen vorgeschlagen', { label: 'Rückgängig', fn: doUndo }); },
    'all-unstress': function () { pushUndo(); S.cur.lines.forEach(function (l) { l.syl.forEach(function (m) { m.stress = false; }); }); touch(S.cur, { noRev: true }); closeSheet(); renderFlow(); toast('Betonungen entfernt', { label: 'Rückgängig', fn: doUndo }); },
    'all-unmark': function () { pushUndo(); S.cur.lines.forEach(function (l) { l.syl.forEach(function (m) { m.color = 0; }); }); touch(S.cur, { noRev: true }); closeSheet(); renderFlow(); toast('Marker entfernt', { label: 'Rückgängig', fn: doUndo }); },
    'print': function () { closeSheet(); if (S.view !== 'flow') go('flow'); setTimeout(function () { window.print(); }, 150); },
    'sel-move': function (el) { selMove(Number(el.dataset.v)); },
    'sel-clear': function () { if (!S.sel) return; pushUndo(); S.cur.lines[S.sel.line].syl[S.sel.syl].pos = null; touch(S.cur, { noRev: true }); refreshLine(S.sel.line); },
    'sel-done': function () { S.sel = null; refreshSelection(); },
    'word-edit': wordEditSheet,
    'sel-breath': function () { if (S.sel) toggleBreathAt(S.sel.line, getAn().analyses[S.sel.line].syllables[S.sel.syl].w); },
    'play': playPressed,
    'back15': function () { tSeek(tPos() - 15); updateClock(); updateMiniPos(); },
    'klick-menu': function () { actx(); openSheet(klickHtml(), 'klick'); },
    'play-menu': function () { openSheet(playMenuHtml(), 'play'); },
    'flow-click-toggle': function () { S.settings.flowClick = !S.settings.flowClick; saveSettings(); if (S.settings.flowClick) { actx(); resetFlowIdx(tPos()); } renderMini(); rerenderSheet(); if (S.view === 'beat') renderBeat(); },
    'flow-accent-toggle': function () { S.settings.flowAccent = !S.settings.flowAccent; saveSettings(); rerenderSheet(); },
    'play-from-cue-toggle': function () { S.settings.playFromCue = !S.settings.playFromCue; saveSettings(); rerenderSheet(); if (S.view === 'beat') renderBeat(); },
    'cue-set': function () { cueFromNow(); rerenderSheet(); },
    'cue-line': function (el) { closeSheet(); setCue(lineStartSec(Number(el.dataset.l))); },
    'cue-go': function () { if (hasCue()) { tSeek(S.cur.cue); updateClock(); updateMiniPos(); } rerenderSheet(); },
    'cue-clear': function () { S.cur.cue = null; touch(S.cur, { noRev: true }); toast('Startpunkt entfernt'); rerenderSheet(); if (S.view === 'flow') renderFlow(); if (S.view === 'beat') renderBeat(); },
    'beat-vol': function (el) { S.settings.beatVol = Number(el.dataset.v); saveSettings(); applyBeatVol(); rerenderSheet(); if (S.view === 'beat') renderBeat(); },
    'rate-set': function (el) { tSetRate(Number(el.dataset.v) / 100); rerenderSheet(); if (S.view === 'beat') renderBeat(); updateMiniPos(); },
    'loop-from': function (el) {
      closeSheet();
      T.loopPendingA = Number(el.dataset.l);
      toast('Startzeile gemerkt – jetzt ⋯ an der letzten Zeile → „Schleife bis hier“');
    },
    'loop-to': function (el) {
      closeSheet();
      var a = T.loopPendingA, b = Number(el.dataset.l);
      setLoopLines(a, b);
      toast('Schleife: ' + loopLabel());
      if (!T.playing) tPlay(Math.max(0, T.loop.a - (S.settings.preroll ? songBarSec() : 0)));
    },
    'practice': function (el) { openPractice(Number(el.dataset.l)); },
    'pr-play': function () {
      if (T.playing) tPause();
      else if (T.loop) { T.loopCount = 0; tPlay(Math.max(0, T.loop.a - songBarSec())); }
      rerenderSheet();
    },
    'pr-rate': function (el) { tSetRate(Number(el.dataset.v) / 100); rerenderSheet(); updateMiniPos(); },
    'pr-auto': function () { if (P) P.autoUp = !P.autoUp; rerenderSheet(); },
    'pr-end': function () { closeSheet(); tPause(); clearLoop(); tSetRate(1); updateMiniPos(); },
    'metro-toggle': function () { S.settings.metronome = !S.settings.metronome; saveSettings(); if (S.settings.metronome) actx(); renderMini(); rerenderSheet(); if (S.view === 'beat') renderBeat(); },
    'follow-toggle': function () { S.settings.follow = !S.settings.follow; saveSettings(); renderMini(); rerenderSheet(); if (S.view === 'beat') renderBeat(); },
    'preroll-toggle': function () { S.settings.preroll = !S.settings.preroll; saveSettings(); rerenderSheet(); if (S.view === 'beat') renderBeat(); },
    'mini-loop': function () {
      if (loopActive()) { clearLoop(); return; }
      var i = S.sel ? S.sel.line : (playheadState.line >= 0 ? playheadState.line : -1);
      if (i < 0) { var A = getAn(); i = A.kinds.indexOf('lyric'); }
      if (i >= 0) { setLoopLine(i); toast('Loop: Takt ' + (getAn().tl.starts[i] + 1)); if (!T.playing) tPlay(lineStartSec(i)); }
    },
    'loop-off': function () { closeSheet(); clearLoop(); },
    'seek-bar': function (el) { tSeek(tPos() + Number(el.dataset.v) * songBarSec()); updateClock(); updateMiniPos(); },
    'beat-load': function () { $('#fileAudio').click(); },
    'beat-remove': function () {
      confirmSheet('Beat entfernen?', 'Die Audiodatei wird aus diesem Song gelöscht. Text und Flow bleiben.', 'Entfernen', function () {
        var s = S.cur;
        Store.delAudio(s.id); s.beat = null; s.beatInfo = null; touch(s, { noRev: true });
        loadBeatForSong(s);
      }, true);
    },
    'bpm-step': function (el) { setBpm(S.cur.bpm + Number(el.dataset.v)); renderBeat(); },
    'bpm-set': function (el) { setBpm(Number(el.dataset.v)); renderBeat(); },
    'bpm-detect': function () {
      Store.getAudio(S.cur.id).then(function (rec) { if (rec && rec.blob) { S.cur.bpmSet = false; analyzeBeat(S.cur, rec.blob, true); } });
    },
    'tap-tempo': tapTempo,
    'calib': function (el) { openCalib(el.dataset.v); },
    'calib-close': closeCalib,
    'calib-pan': function (el) { CL.center += Number(el.dataset.v) * CL.span / 2; drawCalib(); },
    'calib-zoom': function (el) { CL.span = Number(el.dataset.v); CL.center = calibLineT(); renderCalib(); },
    'calib-center': function () { CL.center = calibLineT(); drawCalib(); },
    'calib-magnet': function () { CL.magnet = !CL.magnet; renderCalib(); },
    'calib-next': function () { tPause(); CL.mode = 'later'; CL.bar = Math.min(CL.bar || laterBarMax(), laterBarMax()); CL.center = calibLineT(); renderCalib(); },
    'calib-back': function () { tPause(); CL.mode = 'one'; CL.center = calibLineT(); renderCalib(); },
    'calib-bar': function (el) { tPause(); CL.bar = clamp(CL.bar + Number(el.dataset.v), 9, laterBarMax()); CL.center = calibLineT(); renderCalib(); },
    'calib-play': function () {
      if (T.playing) { tPause(); renderCalib(); return; }
      S.settings.metronome = true; actx();
      tPlay(Math.max(0, calibLineT() - (CL.mode === 'one' ? 1.2 : 2 * songBarSec())));
      renderCalib();
    },
    'sync-test': function () { closeSheet(); openSyncTest(); },
    'sync-cancel': function () { if (ST) { S.settings.metronome = ST.prevMetro; S.settings.visAdjMs = ST.prevVis; saveSettings(); ST = null; } closeSheet(); updatePlayhead(true); },
    'sync-done': finishSyncTest,
    'vis-reset': function () { S.settings.visAdjMs = 0; saveSettings(); rerenderSheet(); if (S.view === 'beat') renderBeat(); toast('Anzeige-Abstimmung zurückgesetzt'); },
    'vis-adj': function (el) {
      S.settings.visAdjMs = clamp((S.settings.visAdjMs || 0) + Number(el.dataset.v), -300, 900); saveSettings();
      var sv = $('#syncVal');
      if (sv && sheetKind === 'sync') { sv.textContent = (S.settings.visAdjMs > 0 ? '+' : '') + S.settings.visAdjMs + ' ms'; return; }
      rerenderSheet(); if (S.view === 'beat') renderBeat(); updatePlayhead(true);
    },
    'click-adj': function (el) {
      S.settings.clickAdjMs = clamp((S.settings.clickAdjMs || 0) + Number(el.dataset.v), -300, 300); saveSettings();
      rerenderSheet(); if (S.view === 'beat') renderBeat();
      toast('Klick-Ausgleich: ' + (S.settings.clickAdjMs > 0 ? '+' : '') + S.settings.clickAdjMs + ' ms');
    },
    'auto-latency-toggle': function () { S.settings.autoLatency = !S.settings.autoLatency; saveSettings(); rerenderSheet(); if (S.view === 'beat') renderBeat(); },
    'downbeat-now': function () {
      var t = tPos() - audioLag();
      var hit = T.env ? C.snapOnset(T.env, 200, t, 0.25, 0.08) : null;
      if (hit && hit.strength > Math.max(8, T.envMedian * 3)) {
        setOffset(hit.t * 1000);
        toast('Takt 1 auf den Schlag eingerastet: ' + Math.round(hit.t * 1000) + ' ms (getippt: ' + Math.round(t * 1000) + ')');
      } else {
        setOffset(t * 1000);
        toast('Takt 1 = ' + Math.round(t * 1000) + ' ms – mit der Lupe kannst du es genau setzen');
      }
    },
    'offset-step': function (el) { setOffset((S.cur.offsetMs || 0) + Number(el.dataset.v)); },
    'offset-beat': function (el) { setOffset((S.cur.offsetMs || 0) + Number(el.dataset.v) * songBarSec() * 250); },
    'offset-suggest': function () { if (S.cur.beatInfo) setOffset(S.cur.beatInfo.offset * 1000); },
    'intro-step': function (el) {
      S.cur.introBars = Math.max(0, (S.cur.introBars || 0) + Number(el.dataset.v));
      touch(S.cur, { noRev: true }); renderBeat();
    },
    'tap-play': function () {
      if (T.playing) { tPause(); renderTapper(); return; }
      var A = getAn();
      var t = songOffset() + A.tl.starts[TR.line] * songBarSec() - songBarSec();
      tPlay(Math.max(0, t));
      renderTapper();
    },
    'tap-undo': function () {
      var h = TR && TR.hist.pop();
      if (!h) return;
      TR.line = h.line; TR.k = h.k;
      if (h.before) S.cur.lines[h.line].syl.forEach(function (x, j) { x.pos = h.before[j]; });
      else S.cur.lines[h.line].syl[h.k].pos = h.old;
      touch(S.cur, { noRev: true });
      renderTapper();
    },
    'tap-skip': function () { nextTapLine(); if (TR) renderTapper(); },
    'tap-close': function () { tPause(); closeTapper(); },
    'tap-off': function (el) { S.settings.tapOffsetMs += Number(el.dataset.v); saveSettings(); renderTapper(); },
    'prompter': openPrompter,
    'prompt-close': closePrompter,
    'prompt-size': function (el) {
      S.settings.prompterSize = clamp(S.settings.prompterSize + Number(el.dataset.v), 18, 80); saveSettings();
      var p = $('#ptext'); if (p) p.style.fontSize = S.settings.prompterSize + 'px';
    },
    'prompt-jump': function (el) { tSeek(lineStartSec(Number(el.dataset.l))); promptState = -2; updatePrompter(); },
    'export': function () { exportAll(false); },
    'export-share': function () { exportAll(true); },
    'import': function () { $('#fileImport').click(); },
    'snap-now': function () { snapshot(S.cur, 'manuell').then(function () { toast('Version gesichert'); renderVersions(); }); },
    'restore-version': function (el) {
      var vid = Number(el.dataset.v);
      Store.versions(S.cur.id).then(function (list) {
        var v = list.find(function (x) { return x.vid === vid; });
        if (!v) return;
        confirmSheet('Version wiederherstellen?', 'Der aktuelle Stand wird vorher als Version gesichert.', 'Wiederherstellen', function () {
          snapshot(S.cur, 'vor Wiederherstellung').then(function () {
            S.cur.lines = deep(v.lines);
            normalizeSong(S.cur);
            touch(S.cur);
            toast('Version vom ' + fmtDate(v.ts) + ' wiederhergestellt');
            renderMore();
          });
        });
      });
    },
    'lex-del': function (el) { delete lex()[el.dataset.v]; lexChanged(); },
    'lex-add': function () {
      var v = ($('#lexNew').value || '').trim().toLowerCase();
      var parts = v.split('-').map(function (p) { return p.trim(); }).filter(Boolean);
      if (!parts.length) return;
      lex()[C.lexKey(parts.join(''))] = parts;
      lexChanged();
    },
    'intro-next': function () { openIntro(introStep + 1); },
    'intro-prev': function () { openIntro(introStep - 1); },
    'intro-skip': closeIntro,
    'intro-open': function () { openIntro(0); },
    'tip-close': function (el) {
      S.settings.tipsSeen[el.dataset.v] = true; saveSettings();
      var card = el.closest('.tipcard'); if (card) card.remove();
    },
    'tips-reset': function () { S.settings.tipsSeen = {}; saveSettings(); toast('Tipps werden wieder angezeigt'); },
    'help-mode': function () { setHelpMode(!S.helpMode); if (S.helpMode) toast('Erklär-Modus: Tippe auf ein Element'); },
    'help-mode-off': function () { setHelpMode(false); },
    'theme': function (el) { S.settings.theme = el.dataset.v; applyTheme(); saveSettings(); renderMore(); },
    'copy-word': function (el) {
      var w = el.dataset.v;
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(w).then(function () { toast('„' + w + '“ kopiert'); }).catch(function () {});
    }
  };

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', S.settings.theme);
    var meta = document.querySelector('meta[name=theme-color]');
    var light = S.settings.theme === 'light' || (S.settings.theme === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches);
    if (meta) meta.setAttribute('content', light ? '#f6f6f8' : '#121419');
  }

  // ================================================================ Ereignisse
  document.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-act]');
    if (el && actions[el.dataset.act]) {
      if (el.disabled) return;
      actions[el.dataset.act](el, ev);
      return;
    }
    if (S.view === 'flow' && S.cur) {
      var bchip = ev.target.closest('#v-flow .chip.breath[data-b]');
      if (bchip) {
        if (S.tool === 'breath') toggleBreathAt(Number(bchip.closest('[data-l]').dataset.l), breathWordBefore(Number(bchip.closest('[data-l]').dataset.l), Number(bchip.dataset.b)));
        else toast('Atempause – zum Entfernen Werkzeug „Atem“ wählen');
        return;
      }
      var chip = ev.target.closest('#v-flow .chip[data-s]');
      if (chip) { onChip(Number(chip.closest('[data-l]').dataset.l), Number(chip.dataset.s)); return; }
      var cell = ev.target.closest('#v-flow .cell[data-c]');
      if (cell) { onCell(Number(cell.closest('[data-l]').dataset.l), Number(cell.dataset.c)); return; }
    }
  });

  // ================================================================ Erklärungen (gedrückt halten · Erklär-Modus)
  /* Schlüssel = data-help, sonst die Aktion (data-act, ggf. mit data-v), sonst #id. */
  var HELP = {
    // Navigation & Kopf
    'nav-library': { t: 'Bibliothek', d: 'Alle deine Songs. Hier öffnest, suchst, sortierst und legst du neue Songs an.' },
    'nav-text': { t: 'Text', d: 'Hier schreibst oder kopierst du den Songtext rein. Jede Zeile ist ein Takt; links steht, wie viele Silben die Zeile hat.' },
    'nav-flow': { t: 'Flow', d: 'Dein Text mit Farben (Reime, Betonungen …) und unter jeder Zeile ein Raster, in dem du festlegst, welche Silbe auf welchen Schlag kommt.' },
    'nav-beat': { t: 'Beat', d: 'Lade einen Beat (MP3/WAV), stell das Tempo ein und lege fest, wo Takt 1 beginnt. Danach läuft die Position im Flow mit.' },
    'nav-more': { t: 'Mehr', d: 'Statistik, Reimfinder, Versionen, Backup, Wörterbuch, Design und die Einführung.' },
    'brand': { t: 'Zur Bibliothek', d: 'Bringt dich zurück zur Liste deiner Songs.' },
    '#saveState': { t: 'Speicherstatus', d: 'Zeigt, ob alles gespeichert ist. Die App speichert automatisch – aber nur in diesem Browser auf diesem Gerät. Für ein Backup: Mehr → Backup exportieren.' },
    'help-mode': { t: 'Erklär-Modus', d: 'Schaltet den Erklär-Modus ein: Dann löst ein Tipp nichts aus, sondern erklärt das angetippte Element. Nochmal tippen zum Beenden. Tipp: Jeden Knopf kannst du auch einfach gedrückt halten.' },
    'help-mode-off': { t: 'Erklär-Modus beenden', d: 'Danach funktionieren alle Knöpfe wieder normal.' },
    // Bibliothek
    '#q': { t: 'Suche', d: 'Durchsucht Titel, Artist, Tags, Text und Notizen aller Songs.' },
    'new-song': { t: 'Neuer Song', d: 'Legt einen leeren Song an und öffnet ihn im Bereich Text.' },
    'lib-status': { t: 'Nach Status filtern', d: 'Zeigt nur Songs mit diesem Status (Idee, Entwurf, Fertig). Den Status stellst du im Bereich Text ein.' },
    '#libSort': { t: 'Sortierung', d: 'Reihenfolge der Songs: zuletzt bearbeitet, neueste zuerst oder alphabetisch.' },
    'lib-tag': { t: 'Tag-Filter', d: 'Zeigt nur Songs mit diesem Tag. Nochmal tippen hebt den Filter auf. Tags vergibst du im Bereich Text.' },
    'open-song': { t: 'Song öffnen', d: 'Öffnet den Song. Songs mit Text starten im Flow, leere Songs im Bereich Text.' },
    'song-menu': { t: 'Song-Menü', d: 'Duplizieren, als Textdatei exportieren oder in den Papierkorb legen.' },
    'lib-trash': { t: 'Papierkorb', d: 'Gelöschte Songs landen erst hier und lassen sich wiederherstellen. Endgültig gelöscht wird nur von hier aus.' },
    'export': { t: 'Backup exportieren', d: 'Speichert alle Songs als Datei. Leg sie z. B. in iCloud oder Google Drive ab – die App selbst hat keine Cloud. Mit „Beats mit exportieren“ landen auch die Audiodateien darin.' },
    'dup-song': { t: 'Duplizieren', d: 'Legt eine Kopie des Songs an (ohne Beat), z. B. um eine zweite Fassung auszuprobieren.' },
    'txt-song': { t: 'Als Text exportieren', d: 'Speichert den Text als .txt-Datei, mit der Silbenzahl hinter jeder Zeile.' },
    'trash-song': { t: 'In den Papierkorb', d: 'Verschiebt den Song in den Papierkorb. Dort kannst du ihn wiederherstellen.' },
    'restore-song': { t: 'Wiederherstellen', d: 'Holt den Song aus dem Papierkorb zurück in die Bibliothek.' },
    'purge-song': { t: 'Endgültig löschen', d: 'Löscht den Song samt Beat und Versionen für immer.' },
    // Text
    '#fTitle': { t: 'Titel', d: 'Name des Songs, wie er in der Bibliothek erscheint.' },
    '#fArtist': { t: 'Artist / Feature', d: 'Optional: wer rappt oder wer gefeatured ist.' },
    '#fStatus': { t: 'Status', d: 'Wie weit der Song ist: Idee, Entwurf oder Fertig. Danach kannst du in der Bibliothek filtern.' },
    '#fTags': { t: 'Tags', d: 'Stichwörter mit Komma getrennt, z. B. „storytelling, album“. In der Bibliothek kannst du danach filtern.' },
    'paste': { t: 'Einfügen', d: 'Fügt Text aus der Zwischenablage an der Cursorposition ein. Geht auch per langem Tippen ins Textfeld → Einsetzen.' },
    '#ed': { t: 'Songtext', d: 'Jede Zeile ist ein Takt. [Hook] oder [Part 1] als eigene Zeile wird eine Abschnitts-Überschrift. „/“ zwischen zwei Wörtern ist eine Atempause, eine Zeile nur mit „-“ ein Pausentakt.' },
    '#gutter': { t: 'Silbenzahl', d: 'Die Zahl neben jeder Zeile ist ihre Silbenzahl. § markiert eine Überschrift, – einen Pausentakt.' },
    '#fNotes': { t: 'Notizen', d: 'Platz für Ideen, Punchlines und Reimsammlungen. Wird mit dem Song gespeichert und durchsucht.' },
    // Flow – Kopf
    'mode-view': { t: 'Ansehen', d: 'Zeigt Text, Farben und Raster ohne Werkzeuge. Hier kannst du nichts verstellen – ideal zum Lesen, Üben und Abspielen.' },
    'mode-edit': { t: 'Bearbeiten', d: 'Blendet die Werkzeuge ein: Silben ins Raster ziehen, Betonungen, Marker und Atempausen setzen.' },
    'layers': { t: 'Anzeige', d: 'Hier schaltest du einzeln ein oder aus, was angezeigt wird: Silbenzahl, Raster, Reime, Vokalklänge, Betonungen, Atempausen und jede Markerfarbe.' },
    'legend': { t: 'Legende', d: 'Erklärt die Farben und Zeichen, die gerade sichtbar sind. Antippen öffnet die Anzeige-Einstellungen.' },
    'flow-menu': { t: 'Weitere Aktionen', d: 'Alle Zeilen automatisch setzen, Betonungen vorschlagen, Raster leeren, Tap-Aufnahme, Teleprompter und Drucken.' },
    'undo': { t: 'Zurück (Rückgängig)', d: 'Macht deine letzte Änderung im Flow rückgängig – mehrfach möglich: Verschieben, Setzen, Akzente, Marker, Atempausen, Takte, Tap-Aufnahme. Am Computer auch mit Strg+Z.' },
    'redo': { t: 'Wieder (Wiederherstellen)', d: 'Holt eine rückgängig gemachte Änderung zurück, falls du zu weit zurückgegangen bist. Am Computer auch mit Strg+Umschalt+Z.' },
    'raster': { t: 'Raster', d: 'Legt fest, in wie viele Kästchen ein Takt geteilt ist: 8tel (8), 16tel (16, Standard), 32tel (32) oder Triolen. Deine Positionen bleiben beim Umschalten erhalten.' },
    'sub-8': { t: '8tel-Raster', d: '8 Kästchen pro Takt – 2 pro Schlag. Für langsame, entspannte Flows.' },
    'sub-16': { t: '16tel-Raster', d: '16 Kästchen pro Takt – 4 pro Schlag (1 e + a). Der Standard für Rap.' },
    'sub-32': { t: '32tel-Raster', d: '32 Kästchen pro Takt in zwei Reihen. Für sehr schnelle Passagen.' },
    'sub-12': { t: '8tel-Triolen', d: '12 Kästchen pro Takt – 3 pro Schlag. Für Triolen-Flows.' },
    'sub-24': { t: '16tel-Triolen', d: '24 Kästchen pro Takt – 6 pro Schlag. Für schnelle Triolen.' },
    'tool-place': { t: 'Werkzeug: Setzen', d: 'Silbe gedrückt halten, bis sie sich anhebt, dann auf ein Kästchen ziehen. Oder: leeres Kästchen antippen = nächste freie Silbe kommt dorthin. Silbe antippen = auswählen (unten erscheinen Pfeile zum Verschieben).' },
    'tool-stress': { t: 'Werkzeug: Akzent', d: 'Silbe antippen = betont/unbetont. Betonte Silben bekommen ein ´ und sind fett – so siehst du, wo dein Flow Druck macht.' },
    'tool-marker': { t: 'Werkzeug: Marker', d: 'Farbe wählen und Silben antippen, um sie frei zu markieren – z. B. für Binnenreime oder Wortspiele. Gleiche Farbe nochmal antippen entfernt den Marker.' },
    'tool-breath': { t: 'Werkzeug: Atem', d: 'Silbe antippen = Atempause nach diesem Wort setzen oder entfernen. Im Text erscheint dafür ein „/“.' },
    'shift': { t: 'Mitschieben', d: 'Ist das an, rutschen beim Verschieben einer Silbe alle späteren Silben der Zeile mit und behalten ihren Abstand. Ist es aus, rücken nur die nach, die sonst überholt würden. Die Reihenfolge bleibt immer erhalten.' },
    'whole-word': { t: 'Ganzes Wort', d: 'Ist das an, markiert ein Tipp alle Silben des Wortes statt nur einer.' },
    'marker-color': { t: 'Markerfarbe', d: 'Wähle die Farbe, mit der du Silben markierst. Unter Anzeige kannst du jede Farbe einzeln ausblenden.' },
    'eraser': { t: 'Radierer', d: 'Entfernt Marker von den Silben, die du antippst.' },
    // Flow – Zeile
    'section': { t: 'Abschnitt', d: 'Eine Überschrift aus dem Text, z. B. [Hook] oder [Part 1]. Sie zählt nicht als Takt.' },
    'barno': { t: 'Taktnummer', d: 'In welchem Takt des Songs diese Zeile liegt. Daraus berechnet die App, wann die Zeile im Beat dran ist.' },
    'count': { t: 'Silben', d: 'So viele Silben hat die Zeile. Falsch gezählt? Silbe antippen (Bearbeiten → Setzen) → „Silben“ → korrigieren.' },
    'count-over': { t: 'Zu viele Silben', d: 'Die Zeile hat mehr Silben als das Raster Kästchen hat. Wähl ein feineres Raster (z. B. 32tel) oder gib der Zeile 2 Takte (⋯ an der Zeile).' },
    'scheme': { t: 'Reimschema', d: 'Zeilen mit dem gleichen Buchstaben reimen am Ende aufeinander (z. B. A A B B = Paarreim). Wird automatisch erkannt.' },
    'bars': { t: 'Länge der Zeile', d: 'Diese Zeile ist länger als ein Takt. Ändern über ⋯ an der Zeile → „Takte für diese Zeile“.' },
    'pause': { t: 'Pausentakt', d: 'Ein Takt ohne Text (im Text eine Zeile mit nur „-“). Gut für Pausen zwischen Parts.' },
    'line-menu': { t: 'Zeilen-Menü', d: 'Ab hier abspielen, diese Zeile in Schleife abspielen, Silben automatisch setzen, Länge in Takten ändern, Tap-Aufnahme starten.' },
    'chip': { t: 'Silbe', d: 'Farbiger Hintergrund = Reim (gleiche Farbe reimt). ´ = betont. Gestrichelter Rand = steht noch nicht im Raster. Verschieben: gedrückt halten, bis sie sich anhebt, dann auf ein Kästchen ziehen.' },
    'breath': { t: 'Atempause', d: 'Hier holst du Luft. Setzen/entfernen mit dem Werkzeug Atem oder mit „/“ im Text.' },
    'xcell': { t: 'Auftakt / Überhang', d: 'Kästchen außerhalb des eigentlichen Takts: oben das Ende des Takts davor (Auftakt), unten der Anfang des nächsten Takts (Überhang). So kann eine Zeile früher beginnen oder über die 1 des nächsten Takts hinausragen.' },
    'auftakt': { t: 'Auftakt', d: 'Das Ende des vorigen Takts. Zieh Silben hierher, wenn die Zeile schon vor ihrer „1“ beginnt. Sichtbar beim Ziehen, wenn eine Silbe der Zeile ausgewählt ist oder wenn hier schon Silben stehen.' },
    'ueberhang': { t: 'Überhang', d: 'Der Anfang des nächsten Takts. Zieh Silben hierher, wenn das Zeilenende über die „1“ des nächsten Takts hinausragt. Die nächste Zeile beginnt trotzdem in ihrem Takt.' },
    'cell': { t: 'Kästchen im Raster', d: 'Ein Kästchen = ein Zeitpunkt im Takt. Oben steht die Zählzeit: 1, 2, 3, 4 sind die Schläge, „e + a“ die Stellen dazwischen. Die Silbe darin wird an dieser Stelle gerappt.' },
    'breath-cell': { t: 'Atempause im Raster', d: 'Hier ist Platz zum Luftholen – zwischen dieser und der nächsten Silbe ist mindestens ein Kästchen frei.' },
    'breath-tight': { t: 'Keine Zeit zum Atmen', d: 'Vor dieser Silbe soll eine Atempause sein, aber sie folgt direkt auf die vorige. Rück sie ein Kästchen nach hinten, wenn du Luft brauchst.' },
    // Zeilen-Menü & Flow-Menü
    'line-auto-seq': { t: 'Nacheinander setzen', d: 'Setzt alle Silben der Zeile direkt hintereinander ab der 1 ins Raster – ein guter Startpunkt.' },
    'line-auto-stretch': { t: 'Über den Takt strecken', d: 'Verteilt die Silben gleichmäßig über den ganzen Takt.' },
    'line-auto-clear': { t: 'Raster leeren', d: 'Nimmt alle Silben dieser Zeile aus dem Raster.' },
    'line-stress': { t: 'Betonung vorschlagen', d: 'Markiert die Silben, die in den Wörtern normalerweise betont werden. Danach von Hand anpassen.' },
    'line-bars': { t: 'Takte für diese Zeile', d: 'Wie viele Takte die Zeile dauert. Eine lange Zeile bekommt so 2 Takte Platz im Raster.' },
    'line-play': { t: 'Ab hier abspielen', d: 'Startet Beat bzw. Metronom am Anfang dieser Zeile (mit einem Takt Vorlauf, falls eingeschaltet).' },
    'line-loop': { t: 'Zeile in Schleife', d: 'Spielt nur diesen Takt immer wieder ab – zum Üben einer Stelle.' },
    'tap-line': { t: 'Tap-Aufnahme ab hier', d: 'Der Beat läuft, du tippst bei jeder Silbe auf eine große Fläche – die App setzt die Silben automatisch ins Raster.' },
    'tap-start': { t: 'Tap-Aufnahme', d: 'Tippe im Rhythmus deiner Silben mit, während der Beat läuft. Die App setzt jede Silbe aufs nächste Kästchen.' },
    'all-auto': { t: 'Alle Zeilen setzen', d: 'Setzt in jeder Zeile die Silben hintereinander ins Raster. Überschreibt deine Positionen (Rückgängig möglich).' },
    'all-stretch': { t: 'Alle Zeilen strecken', d: 'Verteilt in jeder Zeile die Silben gleichmäßig über den Takt.' },
    'all-stress': { t: 'Betonungen vorschlagen', d: 'Schlägt für alle Zeilen die üblichen Wortbetonungen vor.' },
    'all-clear': { t: 'Raster leeren', d: 'Nimmt alle Silben aus dem Raster (Rückgängig möglich).' },
    'all-unstress': { t: 'Betonungen entfernen', d: 'Löscht alle gesetzten Betonungen.' },
    'all-unmark': { t: 'Marker entfernen', d: 'Löscht alle Markerfarben.' },
    'print': { t: 'Drucken / PDF', d: 'Öffnet den Druckdialog mit Text und Raster. Dort kannst du auch „Als PDF sichern“ wählen.' },
    'prompter': { t: 'Teleprompter', d: 'Großer Text zum Ablesen beim Rappen. Die aktuelle Zeile läuft mit dem Beat mit, der Bildschirm bleibt an.' },
    // Anzeige
    'layer-count': { t: 'Silbenzahl', d: 'Zeigt bei jeder Zeile, wie viele Silben sie hat.' },
    'layer-grid': { t: 'Raster', d: 'Zeigt unter jeder Zeile die Kästchen mit den Zählzeiten.' },
    'layer-labels': { t: 'Zählzeiten', d: 'Zeigt in den Kästchen oben 1 e + a 2 e + a … – die Stelle im Takt.' },
    'layer-rhymes': { t: 'Reime (automatisch)', d: 'Färbt Silben mit gleichem Reimklang gleich ein – auch mehrsilbige Reime – und zeigt das Reimschema (Reim A, B …).' },
    'layer-vowels': { t: 'Vokalklänge (automatisch)', d: 'Unterstreicht jede Silbe in der Farbe ihres Vokals (a, e, i, ai …). So siehst du Assonanzen, auch wenn sie nicht ganz reimen.' },
    'layer-stress': { t: 'Betonungen', d: 'Zeigt betonte Silben mit ´ und fett.' },
    'layer-breaths': { t: 'Atempausen', d: 'Zeigt die Atempausen (’) im Text und im Raster.' },
    'layer-marker': { t: 'Markerfarbe ein/aus', d: 'Blendet die Silben dieser Markerfarbe ein oder aus – jede Farbe einzeln.' },
    // Auswahl-Leiste
    'sel-info': { t: 'Ausgewählte Silbe', d: 'Diese Silbe ist ausgewählt. Tippe ein Kästchen in ihrer Zeile an, um sie dorthin zu setzen.' },
    'sel-left': { t: 'Ein Kästchen früher', d: 'Schiebt die ausgewählte Silbe ein Kästchen nach links.' },
    'sel-right': { t: 'Ein Kästchen später', d: 'Schiebt die ausgewählte Silbe ein Kästchen nach rechts.' },
    'sel-clear': { t: 'Aus dem Raster nehmen', d: 'Die Silbe steht danach nicht mehr im Raster (gestrichelt).' },
    'sel-breath': { t: 'Atempause', d: 'Setzt oder entfernt eine Atempause nach dem Wort dieser Silbe.' },
    'word-edit': { t: 'Silben korrigieren', d: 'Falls die App ein Wort falsch trennt: hier richtig trennen, z. B. „Mu-se-um“. Gilt dann für alle Songs.' },
    'sel-done': { t: 'Fertig', d: 'Hebt die Auswahl auf.' },
    // Player
    'play': { t: 'Abspielen / Pause', d: 'Startet den Beat – oder, wenn keiner geladen ist, nur die Klicks. Ist ein Startpunkt gesetzt, geht es dort los. Im Flow leuchten die aktuelle Zeile und das aktuelle Kästchen.' },
    'mini-pos': { t: 'Position', d: 'Zeit im Beat und Takt.Schlag, z. B. „T12.3“ = Takt 12, Schlag 3. „Vorlauf“ = vor Takt 1.' },
    'metro': { t: 'Metronom-Klick', d: 'Klickt auf jeden Schlag (lauter auf der 1). Hilft beim Einstellen von Takt 1 und funktioniert auch ohne Beat.' },
    'metro-toggle': { t: 'Metronom-Klick', d: 'Klickt auf jeden Schlag (lauter auf der 1). Hilft beim Einstellen von Takt 1 und funktioniert auch ohne Beat.' },
    'loop': { t: 'Schleife', d: 'Spielt die aktuelle (oder ausgewählte) Zeile immer wieder ab. Läuft schon eine Schleife, beendet ein Tipp sie. Mehrere Zeilen: ⋯ an der Zeile → „Schleife ab hier“.' },
    'mini-loop': { t: 'Schleife', d: 'Spielt die aktuelle (oder ausgewählte) Zeile immer wieder ab. Nochmal tippen beendet die Schleife.' },
    'loop-off': { t: 'Schleife aus', d: 'Beendet die Schleife; die Wiedergabe läuft normal weiter.' },
    'follow': { t: 'Mitscrollen', d: 'Ist das an, scrollt der Flow beim Abspielen automatisch zur aktuellen Zeile.' },
    'preroll': { t: '1 Takt Vorlauf', d: 'Startet beim Abspielen ab einer Zeile einen Takt früher, damit du reinkommst.' },
    // Beat
    'beat-load': { t: 'Beat laden', d: 'Wähle eine MP3- oder WAV-Datei. Sie wird nur in diesem Browser gespeichert, das Tempo wird automatisch erkannt.' },
    'beat-remove': { t: 'Beat entfernen', d: 'Löscht die Audiodatei aus diesem Song. Text und Flow bleiben.' },
    'wave': { t: 'Wellenform', d: 'Der Beat als Bild. Antippen oder ziehen = an diese Stelle springen. Die Striche sind Takte, der orange Balken zeigt, wo dein Text liegt.' },
    'seek-back': { t: 'Einen Takt zurück', d: 'Springt einen Takt zurück.' },
    'seek-fwd': { t: 'Einen Takt vor', d: 'Springt einen Takt nach vorn.' },
    'rate': { t: 'Abspielgeschwindigkeit', d: 'Langsamer abspielen zum Üben (50–125 %). Die Tonhöhe bleibt gleich.' },
    'bpm': { t: 'Tempo (BPM)', d: 'Schläge pro Minute. Muss zum Beat passen, damit das Raster stimmt. Typisch für Rap: 80–100 oder 130–160.' },
    'bpm-step': { t: 'Tempo ändern', d: 'Erhöht oder senkt das Tempo um 1 BPM.' },
    'tap-tempo': { t: 'Im Takt tippen', d: 'Tippe mindestens 4-mal im Takt des Beats auf diesen Knopf – die App berechnet daraus das Tempo.' },
    'bpm-detect': { t: 'Tempo erkennen', d: 'Analysiert den Beat erneut und schlägt ein Tempo vor.' },
    'bpm-cand': { t: 'Erkanntes Tempo', d: 'Vorschlag aus der Analyse. Oft passt auch das Doppelte oder die Hälfte – nimm den Wert, bei dem das Metronom zum Beat passt.' },
    'downbeat-now': { t: 'Takt 1 = jetzt', d: 'Spiel den Beat ab und tippe beim ersten starken Schlag (der „Eins“) hierauf. Die App rastet automatisch auf den nächsten Kick ein – deine Reaktionszeit spielt so keine Rolle. Genauer geht es mit der Lupe.' },
    'calib-one': { t: 'Lupe: Takt 1 genau setzen', d: 'Zeigt den Beat stark vergrößert. Du ziehst die rote Linie mit dem Finger auf den ersten Kick – auf wenige Millisekunden genau.' },
    'calib-later': { t: 'Tempo exakt prüfen', d: 'Zeigt einen späteren Takt in der Lupe. Liegt die rote Linie dort nicht auf dem Kick, ziehst du sie hin – daraus berechnet die App das Tempo auf zwei Nachkommastellen. Dann läuft der Klick über den ganzen Song synchron.' },
    'calib-close': { t: 'Fertig', d: 'Schließt die Lupe. Takt 1 und Tempo sind bereits gespeichert.' },
    'calib-pan': { t: 'Ausschnitt verschieben', d: 'Schiebt den sichtbaren Ausschnitt um eine halbe Breite nach links oder rechts.' },
    'calib-zoom': { t: 'Zoom', d: 'Wie viele Sekunden zu sehen sind. 0,5 s = sehr genau, 4 s = guter Überblick.' },
    'calib-center': { t: 'Zur roten Linie', d: 'Holt die rote Linie in die Mitte des Ausschnitts.' },
    'calib-magnet': { t: 'Magnet', d: 'Beim Loslassen rastet die Linie auf den nächsten deutlichen Schlag (Kick/Snare) ein. Ausschalten, wenn du sie frei setzen willst.' },
    'calib-play': { t: 'Probehören', d: 'Spielt den Beat kurz vor der roten Linie mit Metronom-Klick ab. So hörst du sofort, ob Klick und Beat zusammenpassen.' },
    'calib-next': { t: 'Weiter: Tempo prüfen', d: 'Zweiter Schritt: Einen späteren Takt ausrichten, damit das Tempo exakt stimmt.' },
    'calib-back': { t: 'Zurück zu Takt 1', d: 'Zurück zum ersten Schritt.' },
    'calib-bar': { t: 'Anderer Takt', d: 'Wählt einen früheren oder späteren Takt zum Ausrichten. Je weiter hinten, desto genauer wird das Tempo.' },
    '#calibCanvas': { t: 'Vergrößerte Wellenform', d: 'Die Ausschläge sind die Schläge im Beat. Tippe oder zieh irgendwo, um die rote Linie dorthin zu setzen. Orange Linien = Taktanfänge, dünne = Schläge.' },
    'sync-test': { t: 'Anzeige abstimmen', d: 'Ein Kreis blinkt auf jedem Schlag, der Klick läuft dazu. Du stellst das Blinken so ein, dass es gleichzeitig mit dem Klick kommt – danach leuchten Raster, Uhr und Karaoke genau dann, wenn du den Ton hörst. Wird für dieses Gerät gespeichert.' },
    'vis-reset': { t: 'Zurücksetzen', d: 'Setzt die Abstimmung auf 0 – dann gilt nur noch der automatische Ausgleich.' },
    'sync-done': { t: 'Passt so', d: 'Speichert die Einstellung für dieses Gerät.' },
    'sync-cancel': { t: 'Abbrechen', d: 'Verwirft die Änderung.' },
    'vis-adj': { t: 'Blinken früher/später', d: 'Blinkt der Kreis vor dem Klick, „später“ tippen – blinkt er danach, „früher“. Ändert nur die Anzeige (und das Mittippen), nicht den Ton.' },
    'vis-sync': { t: 'Anzeige und Ton', d: 'Handys geben Ton mit Verzögerung aus, mit Bluetooth oft 0,2–0,4 s. Die App verzögert die Anzeige automatisch passend; stimmt es nicht, hilft „Anzeige abstimmen“.' },
    'click-adj': { t: 'Klick-Ausgleich', d: 'Nur für verlangsamte Wiedergabe (unter 100 %): Verschiebt den hörbaren Klick, nicht das Raster. Bei 100 % sind Beat und Klick immer synchron, weil beide über dieselbe Audio-Uhr laufen.' },
    'auto-latency': { t: 'Gerät automatisch', d: 'Gleicht die vom Browser gemeldete Audio-Verzögerung automatisch aus.' },
    'offset': { t: 'Beginn von Takt 1', d: 'Wo im Beat Takt 1 beginnt, in Millisekunden. Dieser Wert bestimmt das Raster und den Klick. Am genauesten setzt du ihn mit der Lupe.' },
    'offset-step': { t: 'Feinjustieren', d: 'Verschiebt den Beginn von Takt 1 um 10 ms. Nutze das, wenn das Metronom leicht vor oder hinter dem Beat klickt.' },
    'offset-beat': { t: 'Um einen Schlag verschieben', d: 'Liegt deine „Eins“ einen Schlag daneben (Metronom betont den falschen Schlag), verschiebst du sie hiermit.' },
    'offset-suggest': { t: 'Erkannten Wert nehmen', d: 'Übernimmt die Stelle des ersten Schlags, die die Analyse gefunden hat.' },
    'intro': { t: 'Textbeginn', d: 'In welchem Takt des Beats dein Text einsetzt. Bei 4 Takten Intro also „5“.' },
    'intro-step': { t: 'Textbeginn ändern', d: 'Verschiebt den Textbeginn um einen Takt.' },
    'metro-vol': { t: 'Lautstärke Metronom', d: 'Wie laut der Klick ist.' },
    // Tap-Aufnahme & Teleprompter
    'tap-play': { t: 'Start / Pause', d: 'Startet den Beat einen Takt vor der aktuellen Zeile. Dann bei jeder Silbe auf die große Fläche tippen.' },
    'tap-undo': { t: 'Zurück', d: 'Nimmt den letzten Tipp zurück.' },
    'tap-skip': { t: 'Zeile überspringen', d: 'Lässt die aktuelle Zeile aus und macht mit der nächsten weiter.' },
    'tap-close': { t: 'Fertig', d: 'Beendet die Tap-Aufnahme. Alles bisher Getippte bleibt gesetzt (Rückgängig im Flow möglich).' },
    '#tapPad': { t: 'Tipp-Fläche', d: 'Tippe hier im Rhythmus bei jeder Silbe, die du rappst. Jeder Tipp setzt die nächste Silbe aufs nächste Kästchen.' },
    'tap-off': { t: 'Tap-Ausgleich', d: 'Bluetooth-Kopfhörer hören verzögert. Landen deine Tipps immer zu spät, stell hier einen Ausgleich ein.' },
    'prompt-close': { t: 'Schließen', d: 'Beendet den Teleprompter.' },
    'prompt-size': { t: 'Schriftgröße', d: 'Macht den Text größer oder kleiner.' },
    'prompt-jump': { t: 'Zeile', d: 'Antippen springt im Beat zu dieser Zeile.' },
    // Mehr
    '#rhymeQ': { t: 'Reimfinder', d: 'Gib ein Wort ein – die App sucht in all deinen eigenen Texten Wörter mit gleichem Reimklang. Antippen kopiert das Wort.' },
    'copy-word': { t: 'Wort kopieren', d: 'Kopiert das Wort in die Zwischenablage.' },
    'snap-now': { t: 'Version sichern', d: 'Speichert den aktuellen Stand als Version, zu der du später zurückkehren kannst.' },
    'restore-version': { t: 'Version wiederherstellen', d: 'Holt diesen früheren Stand zurück. Der aktuelle Stand wird vorher selbst als Version gesichert.' },
    'export-share': { t: 'Backup teilen', d: 'Schickt die Backup-Datei direkt an eine App, z. B. Dateien, Drive oder Mail.' },
    'import': { t: 'Backup importieren', d: 'Lädt eine Backup-Datei. Du wählst danach: zusammenführen (neuere Fassung gewinnt) oder alles ersetzen.' },
    '#expAudio': { t: 'Beats mit exportieren', d: 'Packt auch die Audiodateien ins Backup. Die Datei wird dadurch deutlich größer.' },
    '#lexNew': { t: 'Wörterbuch-Eintrag', d: 'Schreib ein Wort mit Bindestrichen getrennt, z. B. „Mu-se-um“. Die App trennt es dann immer so.' },
    'lex-add': { t: 'Hinzufügen', d: 'Speichert die Silbentrennung im persönlichen Wörterbuch.' },
    'lex-del': { t: 'Eintrag löschen', d: 'Entfernt deine Korrektur – die App trennt das Wort wieder automatisch.' },
    'theme': { t: 'Design', d: 'Dunkel, hell oder wie dein System eingestellt ist.' },
    'intro-open': { t: 'Einführung', d: 'Zeigt die kurze Einführung vom ersten Start noch einmal.' },
    'tips-reset': { t: 'Tipps wieder anzeigen', d: 'Blendet die „So funktioniert diese Seite“-Karten auf allen Seiten wieder ein.' },
    'tip-close': { t: 'Verstanden', d: 'Blendet diesen Tipp aus. Unter Mehr kannst du alle Tipps wieder einblenden.' },
    'sheet-close': { t: 'Schließen', d: 'Schließt dieses Fenster, ohne etwas zu ändern.' },
    // Üben, Klick, Startpunkt, Schleife
    'back15': { t: '15 Sekunden zurück', d: 'Springt 15 Sekunden zurück – praktisch, um eine Stelle nochmal zu hören.' },
    'klick-menu': { t: 'Klick', d: 'Wähle, was beim Abspielen tickt: das Metronom (jeder Schlag) und/oder der Flow-Klick (jede Silbe, die im Raster steht – so hörst du dein Flowmuster vorgetickt).' },
    'play-menu': { t: 'Wiedergabe', d: 'Startpunkt festlegen, 15 s zurück, Schleife, Geschwindigkeit, Beat-Lautstärke, Mitscrollen und Teleprompter.' },
    'flow-click': { t: 'Flow-Klick', d: 'Tickt beim Abspielen auf jeder Silbe, die im Raster steht – wie ein Holzblock, deutlich anders als das Metronom. So kannst du das Timing deines Flows üben, auch ohne Beat.' },
    'flow-accent': { t: 'Betonte Silben lauter', d: 'Silben mit Akzent (´) ticken lauter und höher – so hörst du, wo der Druck im Flow liegt.' },
    'flow-vol': { t: 'Lautstärke Flow-Klick', d: 'Wie laut der Flow-Klick ist.' },
    '#flowVol': { t: 'Lautstärke Flow-Klick', d: 'Wie laut der Flow-Klick ist.' },
    'play-from-cue': { t: 'Immer am Startpunkt starten', d: 'Ist das an, startet ▶ immer am Startpunkt (mit Vorlauf, falls eingeschaltet) – egal, wo du vorher angehalten hast.' },
    'cue-set': { t: 'Startpunkt setzen', d: 'Setzt den Startpunkt auf die ausgewählte Zeile – oder, wenn keine ausgewählt ist, auf den Takt, den du gerade hörst. Am einfachsten geht es über ⋯ an einer Zeile → „Startpunkt hier setzen“.' },
    'cue-line': { t: 'Startpunkt hier', d: 'Setzt den Startpunkt an den Anfang dieser Zeile. ▶ startet dann immer hier.' },
    'cue-go': { t: 'Zum Startpunkt', d: 'Springt zum Startpunkt, ohne abzuspielen.' },
    'cue-clear': { t: 'Startpunkt entfernen', d: 'Danach spielt ▶ wieder dort weiter, wo du angehalten hast.' },
    'cue-flag': { t: 'Startpunkt', d: 'Hier startet die Wiedergabe, wenn du ▶ drückst (mit „1 Takt Vorlauf“ einen Takt davor). Ändern: ⋯ an einer Zeile → „Startpunkt hier setzen“ oder ⋯ Mehr im Player.' },
    'beat-vol': { t: 'Beat-Lautstärke', d: 'Normal, leise oder stumm. Stumm + Flow-Klick = du hörst nur dein Flowmuster.' },
    'rate-set': { t: 'Geschwindigkeit', d: 'Spielt Beat und Klicks langsamer ab, ohne dass sich die Tonhöhe ändert.' },
    'loop-from': { t: 'Schleife ab hier', d: 'Merkt sich diese Zeile als Anfang einer Schleife. Danach ⋯ an der letzten Zeile → „Schleife bis hier“.' },
    'loop-to': { t: 'Schleife bis hier', d: 'Legt die Schleife von der gemerkten Startzeile bis zu dieser Zeile fest und spielt sie ab.' },
    'practice': { t: 'Flow üben', d: 'Spielt diese Zeile in Schleife mit Flow-Klick. Du kannst das Tempo senken, automatisch steigern lassen und den Beat leiser oder stumm schalten.' },
    'pr-play': { t: 'Start / Stopp', d: 'Startet die Übungsschleife mit einem Takt Vorlauf.' },
    'pr-rate': { t: 'Übungstempo', d: 'Langsamer anfangen, dann steigern. Die Tonhöhe bleibt gleich.' },
    'pr-auto': { t: 'Langsam steigern', d: 'Erhöht das Tempo nach jeweils 2 Durchgängen um 10 %, bis 100 % erreicht sind.' },
    'pr-end': { t: 'Üben beenden', d: 'Stoppt, beendet die Schleife und setzt das Tempo zurück auf 100 %.' }
  };
  HELP['line-auto'] = HELP['line-auto-seq'];

  function helpKeyOf(el) {
    if (!el || !el.getAttribute) return null;
    var k = el.getAttribute('data-help');
    if (k) return k;
    var act = el.getAttribute('data-act');
    if (act) {
      if (act === 'nav') return el.classList.contains('brand') ? 'brand' : 'nav-' + el.getAttribute('data-view');
      var v = el.getAttribute('data-v');
      if (v !== null && HELP[act + '-' + v]) return act + '-' + v;
      return act;
    }
    if (el.id && HELP['#' + el.id]) return '#' + el.id;
    return null;
  }
  function findHelp(target) {
    for (var n = target; n && n.nodeType === 1 && n !== document.body; n = n.parentElement) {
      var k = helpKeyOf(n);
      if (k && HELP[k]) return { el: n, key: k };
    }
    return null;
  }
  function vib(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }

  var helpPop = null;
  function showHelp(key, el) {
    var hp = HELP[key];
    if (!hp) return;
    hideHelp();
    var pop = document.createElement('div');
    pop.className = 'helppop';
    pop.setAttribute('role', 'tooltip');
    pop.innerHTML = '<b>' + esc(hp.t) + '</b><p>' + esc(hp.d) + '</p>';
    document.body.appendChild(pop);
    var r = el.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
    var vw = document.documentElement.clientWidth, vh = window.innerHeight;
    var left = clamp(r.left + r.width / 2 - pw / 2, 10, Math.max(10, vw - pw - 10));
    var below = (r.bottom + 12 + ph < vh - 10) || (r.top - 12 - ph < 10);
    var top = clamp(below ? r.bottom + 12 : r.top - 12 - ph, 10, Math.max(10, vh - ph - 10));
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    pop.style.setProperty('--ax', clamp(r.left + r.width / 2 - left, 16, pw - 16) + 'px');
    pop.classList.add(below ? 'below' : 'above');
    el.classList.add('help-target');
    helpPop = { el: pop, target: el, at: Date.now() };
    vib(10);
  }
  function hideHelp() {
    if (!helpPop) return;
    helpPop.el.remove();
    helpPop.target.classList.remove('help-target');
    helpPop = null;
  }
  window.addEventListener('scroll', function () { if (helpPop && Date.now() - helpPop.at > 400) hideHelp(); }, { passive: true });

  function setHelpMode(on) {
    S.helpMode = on;
    document.body.classList.toggle('help-mode', on);
    $('#helpBtn').classList.toggle('on', on);
    $('#helpBanner').classList.toggle('hidden', !on);
    hideHelp();
  }

  // Desktop: Erklärung zusätzlich als Tooltip beim Drüberfahren; im Erklär-Modus werden erklärbare Elemente markiert
  var finePointer = window.matchMedia && window.matchMedia('(pointer: fine)').matches;
  var helpScan = 0;
  function scanHelp() {
    helpScan = 0;
    $$('[data-help], [data-act], [id]').forEach(function (el) {
      if (el.dataset.helpDone) return;
      var k = helpKeyOf(el);
      if (k && HELP[k]) {
        el.classList.add('has-help');
        if (finePointer && !el.title) el.title = HELP[k].t + ': ' + HELP[k].d;
      }
      el.dataset.helpDone = '1';
    });
  }
  new MutationObserver(function () { if (!helpScan) helpScan = requestAnimationFrame(scanHelp); })
    .observe(document.body, { childList: true, subtree: true });

  // ================================================================ Gesten: halten = erklären, halten & ziehen = Silbe verschieben
  var G = null, suppressUntil = 0;
  function suppressNextClick() { suppressUntil = Date.now() + 450; }

  function dragSource(t) {
    if (S.view !== 'flow' || !S.cur || S.helpMode || TR) return null;
    var chip = t.closest('#v-flow .chip[data-s]');
    var cell = chip ? null : t.closest('#v-flow .cell.has');
    var el = chip || cell;
    if (!el) return null;
    var card = el.closest('.lcard[data-l]');
    if (!card) return null;
    var line = Number(card.dataset.l), k;
    if (chip) k = Number(chip.dataset.s);
    else {
      var c = Number(cell.dataset.c), ln = S.cur.lines[line];
      var inCell = [];
      ln.syl.forEach(function (m, j) { if (sylCell(line, m) === c) inCell.push(j); });
      if (!inCell.length) return null;
      k = (S.sel && S.sel.line === line && inCell.indexOf(S.sel.syl) >= 0) ? S.sel.syl : inCell[0];
    }
    var a = getAn().analyses[line];
    if (!a.syllables[k]) return null;
    return { el: el, card: card, line: line, syl: k, label: a.syllables[k].core };
  }

  document.addEventListener('pointerdown', function (e) {
    suppressUntil = 0;   // neue Berührung: eine evtl. noch ausstehende Klick-Sperre gilt nicht mehr
    if (helpPop) {
      var inMode = S.helpMode;
      hideHelp();
      if (!inMode) { suppressNextClick(); return; }
    }
    if (e.button > 0) return;
    if (G) endGesture();
    var t = e.target;
    if (!t.closest || t.closest('input, textarea, select, #intro, #calibCanvas')) return;
    var src = dragSource(t);
    var hp = (S.helpMode || src) ? null : findHelp(t);
    if (!src && !hp) return;
    G = { id: e.pointerId, mouse: e.pointerType === 'mouse', x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY,
      phase: 'pending', src: src, help: hp, target: null, zone: false };
    if (src && !G.mouse) G.liftT = setTimeout(liftDrag, 150);
    if (hp) {
      G.helpT = setTimeout(function () {
        if (!G || G.phase === 'dragging') return;
        var h = G.help;
        endGesture();
        showHelp(h.key, h.el);
        suppressNextClick();
      }, 550);
    }
  }, true);

  document.addEventListener('pointermove', function (e) {
    if (!G || e.pointerId !== G.id) return;
    G.x = e.clientX; G.y = e.clientY;
    var d = Math.hypot(G.x - G.x0, G.y - G.y0);
    if (G.phase === 'pending') {
      if (G.mouse && G.src && d > 4) startDrag();
      else if (d > 9) endGesture();
    } else if (G.phase === 'lifted') {
      if (d > 6) startDrag();
    } else if (G.phase === 'dragging') {
      moveDrag();
    }
  }, true);
  document.addEventListener('pointerup', function (e) {
    if (!G || e.pointerId !== G.id) return;
    if (G.phase === 'dragging') { dropDrag(); suppressNextClick(); }
    endGesture();
  }, true);
  document.addEventListener('pointercancel', function (e) {
    if (G && e.pointerId === G.id) endGesture();
  }, true);
  // Während eine Silbe angehoben ist, darf die Seite nicht scrollen (sonst bricht der Browser den Zug ab)
  document.addEventListener('touchmove', function (e) {
    if (G && (G.phase === 'lifted' || G.phase === 'dragging') && e.cancelable) e.preventDefault();
  }, { passive: false });
  document.addEventListener('contextmenu', function (e) {
    if (!(e.target.closest && e.target.closest('input, textarea'))) e.preventDefault();
  });

  function liftDrag() {
    if (!G || G.phase !== 'pending') return;
    G.phase = 'lifted';
    G.src.el.classList.add('lifting');
    vib(8);
  }
  function startDrag() {
    clearTimeout(G.liftT); clearTimeout(G.helpT);
    G.phase = 'dragging';
    var src = G.src;
    src.el.classList.remove('lifting');
    src.el.classList.add('drag-src');
    var gh = document.createElement('div');
    gh.className = 'dragghost' + (G.mouse ? ' mouse' : '');
    gh.innerHTML = '<b>' + esc(src.label) + '</b><span class="gpos"></span>';
    document.body.appendChild(gh);
    G.ghost = gh;
    // Auftakt/Überhang einblenden – die Seite so nachscrollen, dass das Raster unter dem Finger bleibt
    var mg = src.card.querySelector('.grid-main'), y0 = mg ? mg.getBoundingClientRect().top : 0;
    src.card.classList.add('drop-active');
    if (mg) { var dy = mg.getBoundingClientRect().top - y0; if (dy) window.scrollBy(0, dy); }
    document.body.classList.add('dragging');
    $('#dropzone').classList.remove('hidden');
    vib(6);
    moveDrag();
    G.raf = requestAnimationFrame(autoScroll);
  }
  /** Zielpunkt: bei Touch etwas über dem Finger, damit der Finger das Kästchen nicht verdeckt. */
  function dragPoint() { return { x: G.x, y: G.y - (G.mouse ? 0 : 44) }; }

  /** Nächstgelegenes Kästchen der Zeile – verzeiht knapp danebenliegende Finger. */
  function nearestCell(p) {
    var grid = G.src.card.querySelector('.grid');
    if (!grid) return null;
    var r = grid.getBoundingClientRect();
    if (p.y < r.top - 30 || p.y > r.bottom + 30 || p.x < r.left - 24 || p.x > r.right + 24) return null;
    var rows = Array.prototype.filter.call(grid.querySelectorAll('.grow-row'), function (r) { return r.offsetParent !== null; }), best = null, bestD = Infinity;
    for (var i = 0; i < rows.length; i++) {
      var rr = rows[i].getBoundingClientRect(), dy = Math.abs((rr.top + rr.bottom) / 2 - p.y);
      if (dy < bestD) { bestD = dy; best = rows[i]; }
    }
    var cells = best.children, pick = null, bestX = Infinity;
    for (var j = 0; j < cells.length; j++) {
      var cr = cells[j].getBoundingClientRect(), dx = Math.abs((cr.left + cr.right) / 2 - p.x);
      if (dx < bestX) { bestX = dx; pick = cells[j]; }
    }
    return pick ? Number(pick.dataset.c) : null;
  }
  function moveDrag() {
    var p = dragPoint(), gh = G.ghost;
    var gx = G.mouse ? p.x + 14 : p.x - gh.offsetWidth / 2;
    var gy = G.mouse ? p.y + 14 : p.y - gh.offsetHeight - 10;
    gh.style.transform = 'translate(' + Math.round(gx) + 'px,' + Math.round(gy) + 'px)';
    var under = document.elementFromPoint(G.x, G.y);
    var zone = !!(under && under.closest && under.closest('#dropzone'));
    var tgt = zone ? null : nearestCell(p);
    if (tgt === G.target && zone === G.zone) return;
    if (G.targetEl) G.targetEl.classList.remove('target');
    G.target = tgt; G.zone = zone; G.targetEl = null;
    if (tgt !== null) {
      G.targetEl = G.src.card.querySelector('.cell[data-c="' + tgt + '"]');
      if (G.targetEl) G.targetEl.classList.add('target');
      vib(3);
    }
    $('#dropzone').classList.toggle('over', zone);
    gh.querySelector('.gpos').textContent = tgt !== null ? ' → ' + posLabel(C.cellToTick(tgt, S.cur.subdivision), S.cur.subdivision, getAn().tl.bars[G.src.line]) : (zone ? ' → raus' : '');
    gh.classList.toggle('nodrop', tgt === null && !zone);
  }
  function autoScroll() {
    if (!G || G.phase !== 'dragging') return;
    var tools = $('#v-flow .ftools');
    var top = tools ? tools.getBoundingClientRect().bottom : 60;
    var dzTop = $('#dropzone').getBoundingClientRect().top;
    var edge = 60, v = 0;
    if (G.y < top + edge) v = -(top + edge - G.y) / 5;
    else if (G.y > dzTop - edge && G.y < dzTop) v = (G.y - (dzTop - edge)) / 5;
    if (v) { window.scrollBy(0, Math.round(clamp(v, -16, 16))); moveDrag(); }
    G.raf = requestAnimationFrame(autoScroll);
  }
  function dropDrag() {
    var src = G.src;
    var fromView = !isEdit();
    if (fromView && (G.zone || G.target !== null)) { S.flowMode = 'edit'; S.tool = 'place'; S.sel = null; }
    if (G.zone) {
      pushUndo();
      S.cur.lines[src.line].syl[src.syl].pos = null;
      touch(S.cur, { noRev: true });
      refreshLine(src.line);
      toast('„' + src.label + '“ aus dem Raster genommen', { label: 'Rückgängig', fn: doUndo });
    } else if (G.target !== null) {
      pushUndo();
      placeSyl(src.line, src.syl, C.cellToTick(G.target, S.cur.subdivision));
      touch(S.cur, { noRev: true });
      refreshLine(src.line);
      vib(8);
    }
    if (fromView && S.flowMode === 'edit') {
      renderFlow();
      toast('Verschoben – du bist jetzt im Bearbeiten-Modus', { label: 'Rückgängig', fn: doUndo });
    }
  }
  function endGesture() {
    if (!G) return;
    clearTimeout(G.liftT); clearTimeout(G.helpT);
    if (G.raf) cancelAnimationFrame(G.raf);
    if (G.src) { G.src.el.classList.remove('lifting', 'drag-src'); G.src.card.classList.remove('drop-active'); }
    if (G.targetEl) G.targetEl.classList.remove('target');
    if (G.ghost) G.ghost.remove();
    document.body.classList.remove('dragging');
    var dz = $('#dropzone');
    dz.classList.add('hidden'); dz.classList.remove('over');
    G = null;
  }

  // Klicks abfangen: nach Halten/Ziehen nichts auslösen; im Erklär-Modus erklären statt auslösen
  document.addEventListener('click', function (e) {
    if (Date.now() < suppressUntil) { suppressUntil = 0; e.stopPropagation(); e.preventDefault(); return; }
    if (!S.helpMode) return;
    var t = e.target;
    if (t.closest && t.closest('#helpBtn, #helpBanner, #intro')) return;
    e.stopPropagation(); e.preventDefault();
    var f = findHelp(t);
    if (f) showHelp(f.key, f.el);
    else toast('Dafür gibt es keine eigene Erklärung – probier ein Element daneben.');
  }, true);

  // ================================================================ Einführung & Seiten-Tipps
  var INTRO = [
    { i: '🎤', t: 'Willkommen im Songtext-Studio', d: 'Hier schreibst du deine Texte und siehst sofort Silben, Reime und deinen Flow im Takt. Alles bleibt auf deinem Gerät – kein Konto, keine Cloud.' },
    { i: '✎', t: '1 · Text', d: 'Kopiere oder schreib deinen Text im Bereich „Text“. Jede Zeile ist ein Takt, die Zahl daneben zählt die Silben. [Hook] als eigene Zeile wird eine Überschrift, „/“ zwischen zwei Wörtern eine Atempause.' },
    { i: '▦', t: '2 · Flow', d: 'Im „Flow“ liegt unter jeder Zeile ein Raster: ein Takt mit 4 Schlägen, jeder in Kästchen unterteilt (1 e + a 2 e + a …). Halte eine Silbe kurz gedrückt, bis sie sich anhebt, und zieh sie auf das Kästchen, wo du sie rappst.' },
    { i: '🎨', t: '3 · Farben', d: 'Gleiche Farbe = gleicher Reimklang, auch über mehrere Silben. „Reim A, B …“ zeigt das Reimschema. Unter „Anzeige“ schaltest du jede Farbe und jedes Zeichen einzeln ein oder aus.' },
    { i: '♫', t: '4 · Beat', d: 'Lade deinen Beat (MP3 oder WAV) im Bereich „Beat“. Das Tempo wird erkannt; du tippst einmal „Takt 1 = jetzt“. Beim Abspielen leuchten dann im Flow die aktuelle Zeile und das aktuelle Kästchen.' },
    { i: '💡', t: 'Nicht sicher, was ein Knopf macht?', d: 'Halte ihn einfach gedrückt – dann erscheint eine Erklärung. (Silben hebt Halten dagegen an, damit du sie ziehen kannst.) Oder tippe oben rechts auf „?“: Dann erklärt jeder Tipp das Element, statt es auszulösen.' }
  ];
  var introStep = 0;
  function openIntro(step) {
    introStep = step || 0;
    var it = INTRO[introStep], last = introStep === INTRO.length - 1;
    var el = $('#intro');
    el.innerHTML = '<div class="intro-card" role="dialog" aria-modal="true" aria-label="Einführung">' +
      '<div class="intro-icon">' + it.i + '</div><h2>' + esc(it.t) + '</h2><p>' + esc(it.d) + '</p>' +
      '<div class="intro-dots">' + INTRO.map(function (_, i) { return '<span class="' + (i === introStep ? 'on' : '') + '"></span>'; }).join('') + '</div>' +
      '<div class="row nowrap" style="margin-top:16px">' +
      (introStep > 0 ? '<button class="btn" data-act="intro-prev">Zurück</button>' : '<button class="btn ghost" data-act="intro-skip">Überspringen</button>') +
      '<span class="grow"></span><button class="btn pri" data-act="' + (last ? 'intro-skip' : 'intro-next') + '">' + (last ? 'Los geht’s' : 'Weiter') + '</button></div></div>';
    el.classList.remove('hidden');
  }
  function closeIntro() {
    $('#intro').classList.add('hidden');
    $('#intro').innerHTML = '';
    if (!S.settings.introDone) { S.settings.introDone = true; saveSettings(); }
  }

  var TIPS = {
    library: { t: 'Deine Songs', items: ['Tippe auf einen Song, um ihn zu öffnen. Mit „＋ Neu“ legst du einen an.', 'Über ⋯ an einem Song: duplizieren, als Text exportieren, löschen.', 'Die Songs liegen nur auf diesem Gerät – sichere ab und zu ein Backup (Mehr → Backup).'] },
    text: { t: 'So funktioniert „Text“', items: ['Schreib oder kopiere deinen Text hier rein. Jede Zeile = ein Takt.', 'Die Zahl links zählt die Silben der Zeile.', '[Hook] / [Part 1] als eigene Zeile = Überschrift · „/“ zwischen Wörtern = Atempause · „-“ allein = Pausentakt.', 'Fertig? Unten auf „Flow“ wechseln.'] },
    'flow-view': { t: 'So liest du den Flow', items: ['Gleiche Farbe = gleicher Reimklang. „Reim A/B“ zeigt, welche Zeilenenden sich reimen.', 'Unter jeder Zeile liegt das Raster: 4 Schläge (1 2 3 4), dazwischen „e + a“. Die Silben in den Kästchen sind dein Flow. Verschieben: Silbe gedrückt halten und ziehen.', 'Was angezeigt wird, stellst du unter „Anzeige“ ein.', 'Üben: ⋯ an einer Zeile → „Flow dieser Zeile üben“ – der Flow-Klick tickt dir jede Silbe vor.', 'Zum Ändern oben auf „Bearbeiten“ tippen.'] },
    'flow-edit': { t: 'So setzt du Silben in den Takt', items: ['Silbe kurz gedrückt halten, bis sie sich anhebt – dann auf das Kästchen ziehen, auf dem du sie rappst. Die Reihenfolge bleibt immer erhalten: folgende Silben rutschen automatisch dahinter.', 'Beim Ziehen erscheinen oben „Auftakt“ (Ende des Takts davor) und unten „Überhang“ (Anfang des nächsten Takts).', 'Schneller für den Anfang: ⋯ an der Zeile → „Nacheinander setzen“, danach einzelne Silben zurechtziehen.', 'Gestrichelte Silben stehen noch nicht im Raster. Unten „Hierhin = raus“ nimmt eine Silbe wieder heraus.', 'Weitere Werkzeuge: Akzent (betonte Silben), Marker (eigene Farben), Atem (Atempausen).'] },
    beat: { t: 'So bringst du den Beat ins Raster', items: ['Lade deinen Beat – das Tempo wird automatisch erkannt (bei „Erkannt“ stehen weitere Vorschläge).', '„🔍 Mit Lupe genau setzen“: die rote Linie mit dem Finger auf den ersten Kick ziehen – der Magnet rastet ein.', '„Weiter: Tempo prüfen“: dasselbe an einem späteren Takt – dann stimmt das Tempo auf zwei Nachkommastellen und der Klick läuft über den ganzen Song synchron.', 'Liegt der Klick trotzdem hörbar daneben (z. B. Bluetooth), unten den Klick-Ausgleich nutzen.'] }
  };
  function pageTip(key) {
    if (!S.settings.tipsSeen || S.settings.tipsSeen[key] || !TIPS[key]) return '';
    var tp = TIPS[key];
    return '<div class="tipcard"><b>💡 ' + esc(tp.t) + '</b><ol>' + tp.items.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol>' +
      '<div class="row" style="justify-content:flex-end"><button class="btn sm" data-act="tip-close" data-v="' + key + '">Verstanden</button></div></div>';
  }

  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (!S.cur && t.id !== 'q' && t.id !== 'rhymeQ') return;
    switch (t.id) {
      case 'q': S.q = t.value; renderLibList(); break;
      case 'ed': autoGrow(t); updateGutterDebounced(); applyTextDebounced(); break;
      case 'fTitle': S.cur.title = t.value; touch(S.cur, { noRev: true }); $('#topTitle').textContent = t.value || 'Ohne Titel'; break;
      case 'fArtist': S.cur.artist = t.value; touch(S.cur, { noRev: true }); break;
      case 'fTags': S.cur.tags = t.value.split(',').map(function (x) { return x.trim().replace(/^#/, ''); }).filter(Boolean); touch(S.cur, { noRev: true }); break;
      case 'fNotes': S.cur.notes = t.value; touch(S.cur, { noRev: true }); break;
      case 'rate': T.rate = Number(t.value) / 100; tSetRate(T.rate); $('#rateVal').textContent = t.value + ' %'; break;
      case 'metroVol': S.settings.metroVol = Number(t.value); saveSettings(); break;
      case 'flowVol': S.settings.flowVol = Number(t.value); saveSettings(); break;
      case 'rhymeQ': renderRhymes(); break;
    }
  });
  var updateGutterDebounced = debounce(updateGutter, 120);

  // Beim Tippen Navigation und Player ausblenden (sonst verdecken sie bei offener Tastatur die Schreibzeile)
  var TYPING_SEL = 'textarea, input[type=text], input[type=search], input[type=number]';
  // Leisten nur ausblenden, wenn ein Eingabefeld fokussiert UND die Tastatur offen ist
  // (sichtbare Höhe deutlich kleiner als sonst). Schließt Android die Tastatur per Zurück-Taste,
  // bleibt der Fokus im Feld – dann müssen die Leisten trotzdem zurückkommen.
  var vpMax = 0, vpWidth = 0;
  function updateTyping() {
    var vv = window.visualViewport;
    var h = vv ? vv.height : window.innerHeight, w = vv ? vv.width : window.innerWidth;
    if (Math.abs(w - vpWidth) > 40) { vpWidth = w; vpMax = h; }
    if (h > vpMax) vpMax = h;
    var a = document.activeElement;
    var focused = !!(a && a.matches && a.matches(TYPING_SEL));
    var keyboard = h < vpMax * 0.78;
    var was = document.body.classList.contains('typing');
    document.body.classList.toggle('typing', focused && keyboard);
    if (!was && focused && keyboard) setTimeout(ensureCaretVisible, 60);
  }
  document.addEventListener('focusin', function (e) {
    updateTyping();
    if (e.target.id === 'ed') setTimeout(ensureCaretVisible, 350);
  });
  document.addEventListener('focusout', function () { setTimeout(updateTyping, 50); });
  document.addEventListener('selectionchange', function () { if (document.activeElement && document.activeElement.id === 'ed') ensureCaretVisible(); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', function () { updateTyping(); setTimeout(ensureCaretVisible, 50); });
  else window.addEventListener('resize', updateTyping);
  updateTyping();
  document.addEventListener('change', function (ev) {
    var t = ev.target;
    switch (t.id) {
      case 'fStatus': S.cur.status = t.value; touch(S.cur, { noRev: true }); break;
      case 'libSort': S.settings.sort = t.value; saveSettings(); renderLibList(); break;
      case 'bpm': setBpm(t.value); renderBeat(); break;
      case 'offset': setOffset(Number(t.value) || 0); break;
      case 'introBars': S.cur.introBars = Math.max(0, (Number(t.value) || 1) - 1); touch(S.cur, { noRev: true }); renderBeat(); break;
      case 'fileAudio': handleAudioFile(t.files[0]); t.value = ''; break;
      case 'fileImport': handleImportFile(t.files[0]); t.value = ''; break;
    }
  });
  document.addEventListener('keydown', function (e) {
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '');
    if (e.key === 'Escape') { closeTopLayer(); return; }
    if (typing) return;
    if (TR && (e.code === 'Space' || e.key === 'Enter')) { e.preventDefault(); if (!e.repeat) doTap(); return; }
    if (e.code === 'Space' && S.cur && (S.view === 'flow' || S.view === 'beat' || !$('#prompter').classList.contains('hidden'))) { e.preventDefault(); tToggle(); return; }
    if (S.sel && S.view === 'flow') {
      if (e.key === 'ArrowLeft') { e.preventDefault(); selMove(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); selMove(1); }
      else if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); actions['sel-clear'](); }
    }
    if ((e.ctrlKey || e.metaKey) && S.view === 'flow' && (e.key === 'y' || (e.shiftKey && (e.key === 'z' || e.key === 'Z')))) { e.preventDefault(); doRedo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key === 'z' && S.view === 'flow') { e.preventDefault(); doUndo(); }
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') { applyTextDebounced.flush(); flushSaves(); maybeSnapshot(S.cur); }
    else if (wakeLock === null && (T.playing || !$('#prompter').classList.contains('hidden'))) keepAwake(true);
  });
  window.addEventListener('pagehide', function () { applyTextDebounced.flush(); flushSaves(); });
  window.addEventListener('resize', debounce(function () { if (S.view === 'text') updateGutter(); if (S.view === 'beat') drawWave(true); }, 150));
  setInterval(function () { maybeSnapshot(S.cur); }, 60 * 1000);
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: light)');
    if (mq.addEventListener) mq.addEventListener('change', applyTheme);
  }

  // ================================================================ Start
  var DEMO = [
    '[Hook]',
    'Ich zähle jede Silbe, jeder Takt hat seinen Platz',
    'Der Beat läuft durch die Nacht und ich schreib Satz für Satz',
    'Ich zähle jede Silbe, bis der Flow im Raster sitzt',
    'Und jede Zeile glänzt, wenn der Reim am Ende blitzt',
    '',
    '[Part 1]',
    'Ich steh im Regen, doch ich will es nicht bereuen',
    'Hab Zeilen im Gepäck, die sich auf jeden Morgen freuen',
    'Der Kopf ist voll mit Bildern, die Gedanken sind am Fliegen',
    'Ich bring sie auf das Raster, bis die Reime richtig liegen',
    '-'
  ].join('\n');

  function makeDemo() {
    var s = newSong('Beispiel: So funktioniert’s');
    s.status = 'entwurf'; s.tags = ['beispiel']; s.bpm = 90;
    s.notes = 'Das ist ein Beispielsong. Probier die Ebenen, das Raster und die Tap-Aufnahme aus – oder lösch ihn einfach.';
    s.lines = C.reconcile([], DEMO, {}, uid);
    var an = s.lines.map(function (l) { return C.analyzeLine(l.text, {}); });
    s.lines.forEach(function (l, i) {
      if (an[i].kind !== 'lyric' || i > 4) return;
      var pos = C.autoPlace(an[i].syllables.length, 16, 1, 'stretch');
      l.syl.forEach(function (m, k) { m.pos = pos[k]; m.stress = !!an[i].syllables[k].stressHint; });
    });
    return s;
  }

  function init() {
    Store.open().then(function () {
      return Promise.all([Store.allSongs(), Store.getMeta('settings')]);
    }).then(function (r) {
      S.songs = (r[0] || []).map(sanitizeSong);
      var saved = r[1];
      if (saved) {
        var st = deep(DEFAULT_SETTINGS);
        Object.keys(saved).forEach(function (k) { st[k] = saved[k]; });
        st.layers = Object.assign(deep(DEFAULT_SETTINGS.layers), saved.layers || {});
        if (!Array.isArray(st.layers.markers) || st.layers.markers.length !== 6) st.layers.markers = [true, true, true, true, true, true];
        st.lexicon = saved.lexicon || {};
        st.tipsSeen = saved.tipsSeen || {};
        if (!saved.syncV2) { if (st.visAdjMs) S.pendingSyncReset = true; st.visAdjMs = 0; st.syncV2 = true; }
        S.settings = st;
      }
      applyTheme();
      if (!S.settings.demoDone && !S.songs.length) {
        var d = makeDemo();
        S.songs.push(d); touch(d);
        S.settings.demoDone = true; saveSettings();
      } else if (!S.settings.demoDone) { S.settings.demoDone = true; saveSettings(); }
      setSaveState('ok');
      var last = S.settings.lastSong && S.songs.find(function (s) { return s.id === S.settings.lastSong && !s.trashed; });
      if (last) { S.cur = last; normalizeSong(last); loadBeatForSong(last); }
      go('library');
      if (!S.settings.introDone) openIntro(0);
      if (S.pendingSyncReset) { saveSettings(); setTimeout(function () { toast('Anzeige-Abstimmung zurückgesetzt – der alte Tipp-Test hat zu stark verzögert. Neu: Beat → „Anzeige abstimmen“.'); }, 800); }
      if (Store.fallback) toast('Hinweis: eingeschränkter Speicher – Beats können nicht gespeichert werden.');
    }).catch(function (e) {
      document.body.insertAdjacentHTML('afterbegin', '<div class="banner">Fehler beim Start: ' + esc(e && e.message || e) + '</div>');
    });
    if ('serviceWorker' in navigator && window.isSecureContext && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
  }
  init();

  // Für Tests/Debugging
  window.SongStudio = { S: S, T: T, actions: actions, openSong: openSong, getAn: getAn, tPos: tPos, tSeek: tSeek, flushSaves: flushSaves, flowTick: function (w, a) { flowTick(w, a); },
    calibState: function () { return CL; }, drawCalib: function () { drawCalib(); }, tSetRate: tSetRate };
})();
