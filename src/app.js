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
    prompterSize: 34, sort: 'updated', demoDone: false, lastSong: null
  };
  var S = {
    songs: [], settings: deep(DEFAULT_SETTINGS), cur: null, view: 'library',
    sel: null, tool: 'place', marker: 1, trash: false, q: '', statusFilter: '', tagFilter: '',
    undo: [], an: null, anKey: ''
  };
  var MARKER_NAMES = ['Gelb', 'Grün', 'Türkis', 'Pink', 'Orange', 'Lila'];
  var VOWEL_COLOR = { a: 'var(--r0)', e: 'var(--r1)', i: 'var(--r2)', o: 'var(--r3)', u: 'var(--r4)',
    'ö': 'var(--r5)', 'ü': 'var(--r6)', ai: 'var(--r7)', au: 'var(--r8)', oi: 'var(--r9)', 'ɐ': 'var(--r10)' };
  var SUB_LABELS = { 8: '8tel', 16: '16tel', 32: '32tel', 12: '8T', 24: '16T' };

  function newSong(title) {
    var now = Date.now();
    return { id: uid(), title: title || 'Neuer Song', artist: '', tags: [], status: 'idee', bpm: 90, bpmSet: false,
      offsetMs: 0, introBars: 0, subdivision: 16, created: now, updated: now, notes: '', lines: [],
      trashed: false, beat: null, beatInfo: null, snapAt: 0, dirtySnap: false };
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
  function pushUndo() {
    if (!S.cur) return;
    S.undo.push(JSON.stringify(S.cur.lines));
    if (S.undo.length > 40) S.undo.shift();
    var b = $('#undoBtn'); if (b) b.disabled = false;
  }
  function doUndo() {
    if (!S.cur || !S.undo.length) return;
    S.cur.lines = JSON.parse(S.undo.pop());
    touch(S.cur);
    S.sel = null;
    renderFlow();
  }

  // ================================================================ Navigation
  function go(view) {
    if (view !== 'flow') S.sel = null;
    S.view = view;
    $$('.view').forEach(function (v) { v.classList.toggle('on', v.dataset.view === view); });
    $$('.nav button').forEach(function (b) { b.classList.toggle('on', b.dataset.view === view); });
    render();
    window.scrollTo(0, 0);
  }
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
    S.undo = []; S.sel = null; S.an = null;
    S.settings.lastSong = id; saveSettings();
    if (changed) loadBeatForSong(song);
    var hasLyrics = song.lines.some(function (l) { return C.lineKind(l.text) === 'lyric'; });
    go(view || (hasLyrics ? 'flow' : 'text'));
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
    v.innerHTML =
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
    S.undo = [];
    touch(S.cur);
  }, 350);

  // ================================================================ Flow
  function renderFlow() {
    var v = $('#v-flow');
    if (!S.cur) { v.innerHTML = noSong('den Flow zu bauen'); return; }
    var s = S.cur, L = S.settings.layers;
    var h = '<div class="print-title">' + esc(s.title) + (s.artist ? ' – ' + esc(s.artist) : '') + ' · ' + s.bpm + ' BPM · ' + SUB_LABELS[s.subdivision] + '</div>';
    h += '<div class="ftools"><div class="row"><div class="seg" role="group" aria-label="Raster">' +
      C.SUBDIVISIONS.map(function (sub) {
        return '<button data-act="sub" data-v="' + sub + '" class="' + (s.subdivision === sub ? 'on' : '') + '" title="' + sub + ' Felder pro Takt">' + SUB_LABELS[sub] + '</button>';
      }).join('') + '</div><span class="grow"></span>' +
      '<button class="btn sm" data-act="layers">Ebenen</button></div>' +
      '<div class="row"><div class="seg" role="group" aria-label="Werkzeug">' +
      [['place', 'Setzen'], ['stress', 'Akzent'], ['marker', 'Marker'], ['breath', 'Atem']].map(function (t) {
        return '<button data-act="tool" data-v="' + t[0] + '" class="' + (S.tool === t[0] ? 'on' : '') + '">' + t[1] + '</button>';
      }).join('') + '</div><span class="grow"></span>' +
      '<button class="btn sm icon" id="undoBtn" data-act="undo" title="Rückgängig" aria-label="Rückgängig"' + (S.undo.length ? '' : ' disabled') + '>↶</button></div>';
    var menuBtn = '<span class="grow"></span><button class="btn sm icon" data-act="flow-menu" aria-label="Weitere Aktionen">⋯</button>';
    if (S.tool === 'place') {
      h += '<div class="row nowrap"><button class="toggle' + (S.settings.shiftFollowing ? ' on' : '') + '" data-act="shift-toggle" title="Beim Verschieben die folgenden Silben mitnehmen">⇉ mitschieben</button>' +
        '<span class="muted small">Leeres Feld = nächste Silbe</span>' + menuBtn + '</div>';
    }
    if (S.tool === 'stress') {
      h += '<div class="row nowrap"><span class="muted small">Silbe antippen = Betonung an/aus</span>' + menuBtn + '</div>';
    }
    if (S.tool === 'breath') {
      h += '<div class="row nowrap"><span class="muted small">Silbe antippen = Atempause danach. Im Text: <b>/</b></span>' + menuBtn + '</div>';
    }
    if (S.tool === 'marker') {
      h += '<div class="row"><button class="toggle' + (S.settings.wholeWord ? ' on' : '') + '" data-act="word-toggle">ganzes Wort</button>' + [1, 2, 3, 4, 5, 6].map(function (m) {
        return '<button class="swatch' + (S.marker === m ? ' on' : '') + '" style="background:var(--m' + m + ')" data-act="marker" data-v="' + m + '" aria-label="Marker ' + MARKER_NAMES[m - 1] + '"></button>';
      }).join('') + '<button class="swatch erase' + (S.marker === 0 ? ' on' : '') + '" data-act="marker" data-v="0" aria-label="Radierer"></button>' + menuBtn + '</div>';
    }
    h += '</div>';
    var A = getAn();
    if (!A.kinds.some(function (k) { return k === 'lyric' || k === 'pause'; })) {
      h += '<div class="empty"><p>Noch kein Text in diesem Song.</p><button class="btn pri" data-act="nav" data-view="text">✎ Text einfügen</button></div>';
      v.innerHTML = h;
      return;
    }
    h += '<div id="lines" class="' + (L.grid ? 'show-grid' : '') + (L.labels ? '' : ' hide-labels') + (L.stress ? ' st-on' : '') + '">';
    for (var i = 0; i < s.lines.length; i++) h += lineHtml(i, A);
    h += '</div>';
    if (!L.grid) h += '<p class="muted" style="text-align:center">Raster ausgeblendet – unter „Ebenen" wieder einschalten.</p>';
    v.innerHTML = h;
    playheadState.line = -1; playheadState.cell = -1;
    updatePlayhead(true);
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
    if (kind === 'heading') return '<div class="lsec" data-l="' + i + '">' + esc(ln.text.trim().replace(/^\[|\]$/g, '')) + '</div>';
    if (kind === 'empty') return '<div class="lgap"></div>';
    var bars = A.tl.bars[i], sub = s.subdivision, cells = sub * bars, start = A.tl.starts[i];
    var n = a.syllables.length;
    var loopOn = T.loopLine === i;
    var h = '<div class="lcard' + (loopOn ? ' loop' : '') + '" data-l="' + i + '"><div class="lhead">' +
      '<span class="lno">T' + (start + 1) + (bars > 1 ? '–' + (start + bars) : '') + '</span>';
    if (kind === 'pause') {
      h += '<span class="muted">Pause' + (bars > 1 ? ' · ' + bars + ' Takte' : '') + '</span><span class="grow"></span>' +
        '<button class="lmenu" data-act="line-menu" aria-label="Zeilen-Menü">⋯</button></div>';
      if (L.grid) h += gridHtml(i, A, [], cells, sub);
      return h + '</div>';
    }
    if (L.count) h += '<span class="badge' + (n > cells ? ' over' : '') + '" title="Silben">' + n + '</span>';
    var sch = A.rhymes.scheme[i];
    if (L.rhymes && sch) h += '<span class="scheme" style="--sc:var(--r' + ((sch.charCodeAt(0) - 65) % 12) + ')" title="Reimschema">' + sch + '</span>';
    if (bars > 1) h += '<span class="pill">' + bars + ' Takte</span>';
    h += '<span class="grow"></span><button class="lmenu" data-act="line-menu" aria-label="Zeilen-Menü">⋯</button></div>';
    // Silben-Chips
    var showBr = L.breaths;
    var brSet = {};
    (a.breaths || []).forEach(function (k) { brSet[k] = true; });
    var brChip = function (k) { return showBr ? '<span class="chip breath" data-b="' + k + '" title="Atempause">’</span>' : ''; };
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
        var cAttr = (m.pos !== null && m.pos !== undefined) ? ' data-c="' + Math.min(C.tickToCell(m.pos, sub), cells - 1) + '"' : '';
        h += '<span class="chip ' + d.cls.join(' ') + '" data-s="' + k + '"' + cAttr + (d.style ? ' style="' + d.style + '"' : '') + '>' + esc(a.syllables[k].t) + '</span>';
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
    var map = {};
    for (var k = 0; k < syls.length; k++) {
      var m = ln.syl[k];
      if (!m || m.pos === null || m.pos === undefined) continue;
      var c = Math.min(C.tickToCell(m.pos, sub), cells - 1);
      (map[c] = map[c] || []).push(k);
    }
    // Atempausen: Zeichen ins erste freie Feld nach der Silbe; folgt die nächste Silbe direkt → Warnung
    var brCell = {}, brTight = {};
    if (S.settings.layers.breaths && syls.length) {
      var cellOf = function (k) {
        var mm = ln.syl[k];
        return (mm && mm.pos !== null && mm.pos !== undefined) ? Math.min(C.tickToCell(mm.pos, sub), cells - 1) : null;
      };
      (A.analyses[i].breaths || []).forEach(function (k) {
        if (k < 0) {
          var c0 = cellOf(0);
          if (c0 !== null && c0 > 0) brCell[c0 - 1] = true;
          return;
        }
        var ck = cellOf(k);
        if (ck === null) return;
        var cn = null;
        for (var j = k + 1; j < syls.length && cn === null; j++) cn = cellOf(j);
        if (cn === null) { if (ck + 1 < cells) brCell[ck + 1] = true; return; }
        if (cn - ck > 1) brCell[ck + 1] = true;
        else brTight[cn] = true;
      });
    }
    var rowLen = sub > 16 ? sub / 2 : sub;
    var perBeat = sub / 4;
    var h = '<div class="grid' + (rowLen >= 16 ? ' dense' : '') + '">';
    for (var r = 0; r < cells / rowLen; r++) {
      h += '<div class="grow-row" style="--cols:' + rowLen + '">';
      for (var cc = 0; cc < rowLen; cc++) {
        var cell = r * rowLen + cc;
        var list = map[cell] || [];
        var cls = ['cell'];
        if (cell % perBeat === 0) cls.push('beat');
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
        h += '<div class="' + cls.join(' ') + '" data-c="' + cell + '"' + (style ? ' style="' + style + '"' : '') + '><i>' + C.countLabel(cell % sub, sub) + '</i>' + inner + '</div>';
      }
      h += '</div>';
    }
    return h + '</div>';
  }

  function refreshLine(i) {
    var el = $('#v-flow .lcard[data-l="' + i + '"]');
    if (!el) { renderFlow(); return; }
    var tmp = document.createElement('div');
    tmp.innerHTML = lineHtml(i, getAn());
    var neu = tmp.firstElementChild;
    if (neu) el.replaceWith(neu);
    playheadState.line = -1;
    updatePlayhead(true);
    renderSelbar();
  }

  function lineMax(i) { var A = getAn(); return A.tl.bars[i] * C.TICKS; }
  function sylCount(i) { return getAn().analyses[i].syllables.length; }

  /** Setzt eine Silbe auf eine Rasterposition (optional mit Mitschieben der folgenden). */
  function placeSyl(i, k, tick) {
    var ln = S.cur.lines[i];
    var max = lineMax(i) - C.cellTicks(S.cur.subdivision);
    tick = clamp(tick, 0, Math.max(0, max));
    var old = ln.syl[k].pos;
    ln.syl[k].pos = tick;
    if (S.settings.shiftFollowing && old !== null && old !== undefined) {
      var delta = tick - old;
      if (delta) {
        for (var j = k + 1; j < ln.syl.length; j++) {
          var p = ln.syl[j].pos;
          if (p === null || p === undefined || p < old) continue;
          ln.syl[j].pos = clamp(p + delta, 0, Math.max(0, max));
        }
      }
    }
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

  function onChip(i, k) {
    var ln = S.cur.lines[i];
    if (!ln.syl[k]) return;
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
    var ln = S.cur.lines[i], sub = S.cur.subdivision;
    var tick = C.cellToTick(c, sub);
    var inCell = [];
    for (var k = 0; k < ln.syl.length; k++) {
      var p = ln.syl[k].pos;
      if (p !== null && p !== undefined && Math.min(C.tickToCell(p, sub), sub * getAn().tl.bars[i] - 1) === c) inCell.push(k);
    }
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
          ln.syl[u].pos = tick;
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
    var show = S.view === 'flow' && S.tool === 'place' && S.sel && S.cur;
    if (!show) { bar.classList.add('hidden'); document.body.classList.remove('has-sel'); return; }
    var A = getAn(), a = A.analyses[S.sel.line];
    if (!a || !a.syllables[S.sel.syl]) { S.sel = null; bar.classList.add('hidden'); document.body.classList.remove('has-sel'); return; }
    var syl = a.syllables[S.sel.syl], m = S.cur.lines[S.sel.line].syl[S.sel.syl];
    var where = (m.pos === null || m.pos === undefined) ? 'nicht gesetzt' : 'auf ' + posLabel(m.pos, S.cur.subdivision);
    bar.innerHTML = '<div class="info"><b>„' + esc(syl.core) + '“</b> <span class="muted">' + (S.sel.syl + 1) + '/' + a.syllables.length + ' · ' + where + '</span></div>' +
      '<button class="btn sm icon" data-act="sel-move" data-v="-1" aria-label="Ein Feld nach links">◀</button>' +
      '<button class="btn sm icon" data-act="sel-move" data-v="1" aria-label="Ein Feld nach rechts">▶</button>' +
      '<button class="btn sm icon" data-act="sel-clear" aria-label="Aus dem Raster nehmen">⌫</button>' +
      '<button class="btn sm icon" data-act="sel-breath" title="Atempause nach diesem Wort" aria-label="Atempause nach diesem Wort">’</button>' +
      '<button class="btn sm" data-act="word-edit">Silben</button>' +
      '<button class="btn sm icon" data-act="sel-done" aria-label="Fertig">✓</button>';
    bar.classList.remove('hidden');
    document.body.classList.add('has-sel');
  }
  function posLabel(tick, sub) {
    var cell = C.tickToCell(tick, sub);
    var bar = Math.floor(cell / sub);
    var lab = C.countLabel(cell % sub, sub);
    var beat = Math.floor((cell % sub) / (sub / 4)) + 1;
    return (bar ? 'Takt +' + bar + ', ' : '') + (lab === String(beat) ? 'Zählzeit ' + beat : beat + ' ' + lab);
  }

  function selMove(dir) {
    if (!S.sel) return;
    var i = S.sel.line, k = S.sel.syl, ln = S.cur.lines[i], sub = S.cur.subdivision;
    pushUndo();
    var cur = ln.syl[k].pos;
    var cell = (cur === null || cur === undefined) ? (dir > 0 ? 0 : 0) : C.tickToCell(cur, sub) + dir;
    placeSyl(i, k, C.cellToTick(Math.max(0, cell), sub));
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
  function openSheet(html) {
    $('#sheetBody').innerHTML = html;
    $('#sheet').classList.remove('hidden');
    $('#sheet').setAttribute('aria-hidden', 'false');
  }
  function closeSheet() {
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
    var h = '<h3>Ebenen ein-/ausblenden</h3><div class="row">' +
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

  function lineMenu(i) {
    var A = getAn(), kind = A.kinds[i], bars = A.tl.bars[i];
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
      '<button data-act="line-loop" data-l="' + i + '"><span class="ic">🔁</span>' + (T.loopLine === i ? 'Loop beenden' : 'Diese Zeile loopen') + '</button>';
    if (kind === 'lyric') h += '<button data-act="tap-line" data-l="' + i + '"><span class="ic">●</span>Tap-Aufnahme ab hier</button>';
    h += '</div>';
    openSheet(h);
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
    lastBeat: -1e9, loop: null, loopLine: -1, peaks: null, duration: 0, waveImg: null, analyzing: false
  };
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
  function tPos() {
    if (T.hasBeat) return audioEl.currentTime || 0;
    if (!T.playing || !T.ctx) return T.vPos;
    return T.vPos + (T.ctx.currentTime - T.vStart) * T.rate;
  }
  function tDuration() {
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
      audioEl.playbackRate = T.rate;
      var p = audioEl.play();
      if (p && p.catch) p.catch(function (e) { toast('Wiedergabe blockiert: ' + e.message); T.playing = false; renderTransportState(); });
    } else {
      if (!c) { toast('Audio wird von diesem Browser nicht unterstützt'); return; }
      T.vStart = c.currentTime;
      if (T.vPos >= tDuration() - 0.05) T.vPos = 0;
    }
    T.playing = true;
    T.lastBeat = beatIndexAt(tPos());
    if (tPos() <= songOffset() + 0.01) T.lastBeat = beatIndexAt(tPos()) - 1;
    startEngine();
    renderTransportState();
    keepAwake(true);
  }
  function tPause() {
    if (!T.playing) return;
    if (T.hasBeat) audioEl.pause();
    else T.vPos = tPos();
    T.playing = false;
    renderTransportState();
    keepAwake(false);
  }
  function tToggle(from) { if (T.playing) tPause(); else tPlay(from); }
  function tSeek(t) {
    t = clamp(t, 0, Math.max(0, tDuration() - 0.01));
    if (T.hasBeat) audioEl.currentTime = t;
    else { T.vPos = t; if (T.ctx) T.vStart = T.ctx.currentTime; }
    T.lastBeat = beatIndexAt(t) - 1;
    updatePlayhead(true);
    drawWave();
  }
  function tSetRate(r) {
    if (T.playing && !T.hasBeat) { T.vPos = tPos(); T.vStart = T.ctx.currentTime; }
    T.rate = r;
    audioEl.playbackRate = r;
  }
  function lineStartSec(i) { return songOffset() + getAn().tl.starts[i] * songBarSec(); }
  function playFromLine(i) {
    var t = lineStartSec(i) - (S.settings.preroll ? songBarSec() : 0);
    tPlay(Math.max(0, t));
  }
  function setLoopLine(i) {
    if (T.loopLine === i || i < 0) { T.loopLine = -1; T.loop = null; }
    else {
      var A = getAn();
      if (!A.tl.bars[i]) return;
      T.loopLine = i;
      var a = lineStartSec(i);
      T.loop = { a: a, b: a + A.tl.bars[i] * songBarSec() };
    }
    if (S.view === 'flow') renderFlow();
    renderMini();
  }
  audioEl.addEventListener('ended', function () {
    if (T.loop) { tSeek(T.loop.a); tPlay(); return; }
    T.playing = false; renderTransportState(); keepAwake(false);
  });
  audioEl.addEventListener('pause', function () { if (T.hasBeat && T.playing && !audioEl.ended) { T.playing = false; renderTransportState(); } });

  var engineTimer = null, rafId = null;
  function startEngine() {
    if (!engineTimer) engineTimer = setInterval(engineTick, 25);
    if (!rafId) rafId = requestAnimationFrame(frame);
  }
  function engineTick() {
    if (!T.playing) { clearInterval(engineTimer); engineTimer = null; return; }
    var now = tPos();
    if (T.loop && now >= T.loop.b) { tSeek(T.loop.a); now = T.loop.a; }
    if (!T.hasBeat && now >= tDuration()) { tPause(); tSeek(0); return; }
    if (S.settings.metronome && T.ctx && S.cur) {
      var beat = songBarSec() / 4, off = songOffset();
      var look = 0.12 * T.rate;
      if (T.lastBeat < beatIndexAt(now) - 2) T.lastBeat = beatIndexAt(now) - 1;
      var guard = 0;
      while (guard++ < 8) {
        var nb = T.lastBeat + 1, bt = off + nb * beat;
        if (bt > now + look) break;
        if (bt >= now - 0.03 && bt >= 0) click(T.ctx.currentTime + Math.max(0, (bt - now) / T.rate), ((nb % 4) + 4) % 4 === 0);
        T.lastBeat = nb;
      }
    }
  }
  function click(when, accent) {
    var c = T.ctx;
    var o = c.createOscillator(), g = c.createGain();
    o.type = 'square';
    o.frequency.value = accent ? 1760 : 1175;
    var vol = S.settings.metroVol * (accent ? 0.5 : 0.32);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
    o.connect(g); g.connect(c.destination);
    o.start(when); o.stop(when + 0.06);
  }
  function frame() {
    rafId = null;
    updatePlayhead(false);
    if (S.view === 'beat') { drawWave(); updateClock(); }
    if (!$('#prompter').classList.contains('hidden')) updatePrompter();
    if (!$('#tapper').classList.contains('hidden')) updateTapperClock();
    updateMiniPos();
    if (T.playing) rafId = requestAnimationFrame(frame);
  }

  var playheadState = { line: -1, cell: -1 };
  function currentLoc() {
    if (!S.cur) return null;
    var barPos = (tPos() - songOffset()) / songBarSec();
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
    if (!force && line === playheadState.line && cell === playheadState.cell) return;
    var lineChanged = line !== playheadState.line;
    $$('#v-flow .playing').forEach(function (e) { e.classList.remove('playing'); });
    $$('#v-flow .cell.now, #v-flow .chip.now').forEach(function (e) { e.classList.remove('now'); });
    playheadState.line = line; playheadState.cell = cell;
    if (line < 0) return;
    var card = $('#v-flow .lcard[data-l="' + line + '"]');
    if (!card) return;
    card.classList.add('playing');
    $$('.cell[data-c="' + cell + '"], .chip[data-c="' + cell + '"]', card).forEach(function (e) { e.classList.add('now'); });
    if (lineChanged && T.playing && S.settings.follow && !force) {
      card.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }
  function posText() {
    var t = tPos();
    if (!S.cur) return fmtTime(t);
    var barPos = (t - songOffset()) / songBarSec();
    if (barPos < 0) return fmtTime(t) + ' · Vorlauf';
    var bar = Math.floor(barPos) + 1, beat = Math.floor((barPos % 1) * 4) + 1;
    return fmtTime(t) + ' · T' + bar + '.' + beat;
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
    el.innerHTML = '<button class="pbtn" data-act="play" aria-label="Abspielen/Pause">' + (T.playing ? '❚❚' : '▶') + '</button>' +
      '<div class="pos" id="miniPos">' + esc(posText()) + '</div>' +
      '<button class="btn sm icon' + (S.settings.metronome ? ' on' : '') + '" data-act="metro-toggle" title="Metronom">𝅘𝅥</button>' +
      '<button class="btn sm icon' + (T.loopLine >= 0 ? ' on' : '') + '" data-act="mini-loop" title="Aktuelle Zeile loopen">🔁</button>' +
      '<button class="btn sm icon' + (S.settings.follow ? ' on' : '') + '" data-act="follow-toggle" title="Mitscrollen">⇣</button>' +
      '<button class="btn sm icon" data-act="prompter" title="Teleprompter">▣</button>';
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
    if (!T.playing) { updatePlayhead(true); updateMiniPos(); }
  }

  // ================================================================ Beat-Ansicht
  function renderBeat() {
    var v = $('#v-beat');
    if (!S.cur) { v.innerHTML = noSong('einen Beat zu hinterlegen'); return; }
    var s = S.cur, info = s.beatInfo;
    var h = '<div class="card"><h3>Beat</h3>';
    if (s.beat) {
      h += '<div class="row"><div class="grow"><b>' + esc(s.beat.name) + '</b><div class="muted">' + fmtBytes(s.beat.size) + (T.duration ? ' · ' + fmtTime(T.duration) : '') +
        (T.analyzing ? ' · analysiere…' : '') + '</div></div>' +
        '<button class="btn sm" data-act="beat-load">Ersetzen</button><button class="btn sm danger" data-act="beat-remove">Entfernen</button></div>';
    } else {
      h += '<p class="muted">Lade einen Beat (MP3 oder WAV). Er wird nur in diesem Browser gespeichert. Ohne Beat läuft das Raster mit Metronom.</p>' +
        '<button class="btn pri" data-act="beat-load">♫ Beat laden (MP3/WAV)</button>';
    }
    h += '<div class="wave" id="wave" style="margin-top:12px"><canvas id="waveCanvas"></canvas></div>' +
      '<div class="transport"><button class="btn icon" data-act="seek-bar" data-v="-1" aria-label="Einen Takt zurück">⏮</button>' +
      '<button class="bigplay" id="bigPlay" data-act="play" aria-label="Abspielen/Pause">' + (T.playing ? '❚❚' : '▶') + '</button>' +
      '<button class="btn icon" data-act="seek-bar" data-v="1" aria-label="Einen Takt vor">⏭</button></div>' +
      '<div class="clock" id="clock">' + esc(posText()) + '</div>' +
      '<label class="f" style="margin-top:12px">Wiedergabe-Tempo <span id="rateVal">' + Math.round(T.rate * 100) + ' %</span></label>' +
      '<input type="range" id="rate" min="50" max="125" step="5" value="' + Math.round(T.rate * 100) + '">' +
      '</div>';

    h += '<div class="card"><h3>Tempo & Takt</h3>' +
      '<label class="f">BPM</label><div class="row"><div class="numbox"><button class="btn icon" data-act="bpm-step" data-v="-1">−</button>' +
      '<input type="number" id="bpm" min="40" max="240" step="0.1" value="' + s.bpm + '" inputmode="decimal">' +
      '<button class="btn icon" data-act="bpm-step" data-v="1">＋</button></div>' +
      '<button class="btn" data-act="tap-tempo" id="tapTempo">Tap-Tempo</button>' +
      (s.beat ? '<button class="btn" data-act="bpm-detect"' + (T.analyzing ? ' disabled' : '') + '>Erkennen</button>' : '') + '</div>';
    if (info && info.candidates) {
      h += '<div class="cands"><span class="muted">Vorschlag:</span>' + info.candidates.map(function (c) {
        return '<button class="btn sm' + (Number(c) === Number(s.bpm) ? ' on' : '') + '" data-act="bpm-set" data-v="' + c + '">' + c + '</button>';
      }).join('') + (info.confidence !== undefined ? '<span class="muted">Sicherheit ' + Math.round(info.confidence * 100) + ' %</span>' : '') + '</div>';
    }
    h += '<hr class="sep"><label class="f">Takt 1 (Downbeat) liegt bei</label>' +
      '<div class="row"><div class="numbox"><input type="number" id="offset" step="1" value="' + Math.round(s.offsetMs || 0) + '" inputmode="numeric"><span class="muted" style="align-self:center">ms</span></div>' +
      '<button class="btn pri" data-act="downbeat-now">Takt 1 = jetzt</button></div>' +
      '<div class="row" style="margin-top:8px">' +
      '<button class="btn sm" data-act="offset-step" data-v="-10">−10 ms</button><button class="btn sm" data-act="offset-step" data-v="10">+10 ms</button>' +
      '<button class="btn sm" data-act="offset-beat" data-v="-1">− 1 Schlag</button><button class="btn sm" data-act="offset-beat" data-v="1">+ 1 Schlag</button>' +
      (info && info.offset !== undefined ? '<button class="btn sm" data-act="offset-suggest">Vorschlag (' + Math.round(info.offset * 1000) + ' ms)</button>' : '') + '</div>' +
      '<label class="f" style="margin-top:12px">Text beginnt in Takt</label><div class="numbox"><button class="btn icon" data-act="intro-step" data-v="-1">−</button>' +
      '<input type="number" id="intro" min="1" step="1" value="' + ((s.introBars || 0) + 1) + '" inputmode="numeric">' +
      '<button class="btn icon" data-act="intro-step" data-v="1">＋</button></div>' +
      '<p class="muted">So geht\'s: Beat abspielen, beim ersten „Eins“ auf <b>Takt 1 = jetzt</b> tippen, dann mit ±10 ms feinjustieren, bis das Metronom sitzt. Hat der Beat ein Intro, stell ein, in welchem Takt dein Text einsetzt.</p>' +
      '</div>';

    h += '<div class="card"><h3>Wiedergabe</h3><div class="row">' +
      '<button class="toggle' + (S.settings.metronome ? ' on' : '') + '" data-act="metro-toggle">𝅘𝅥 Metronom</button>' +
      '<button class="toggle' + (S.settings.preroll ? ' on' : '') + '" data-act="preroll-toggle">1 Takt Vorlauf</button>' +
      '<button class="toggle' + (S.settings.follow ? ' on' : '') + '" data-act="follow-toggle">Mitscrollen</button>' +
      (T.loopLine >= 0 ? '<button class="toggle on" data-act="loop-off">🔁 Loop aus</button>' : '') +
      '</div><label class="f" style="margin-top:12px">Metronom-Lautstärke</label>' +
      '<input type="range" id="metroVol" min="0" max="1" step="0.05" value="' + S.settings.metroVol + '"></div>';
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
    if (dur) {
      ctx2.fillStyle = styles.getPropertyValue('--acc');
      ctx2.fillRect(Math.round(tPos() / dur * W) - dpr, 0, 2 * dpr, H);
    }
  }

  // ---------------------------------------------------------------- Beat laden & analysieren
  function loadBeatForSong(song) {
    tPause();
    if (T.url) { URL.revokeObjectURL(T.url); T.url = null; }
    T.hasBeat = false; T.peaks = null; T.duration = 0; T.vPos = 0; T.loop = null; T.loopLine = -1;
    audioEl.removeAttribute('src');
    try { audioEl.load(); } catch (e) {}
    if (!song.beat) { waveCache.key = ''; if (S.view === 'beat') renderBeat(); return Promise.resolve(); }
    return Store.getAudio(song.id).then(function (rec) {
      if (!rec || !rec.blob || S.cur !== song) return;
      attachBlob(rec.blob);
      if (rec.peaks) T.peaks = rec.peaks instanceof Float32Array ? rec.peaks : new Float32Array(rec.peaks);
      if (rec.duration) T.duration = rec.duration;
      waveCache.key = '';
      if (S.view === 'beat') renderBeat();
      if (!rec.peaks) analyzeBeat(song, rec.blob, false);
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
      var start = Math.floor(Math.min(buf.duration * 0.1, 20) * buf.sampleRate);
      var seg = mono.subarray(start, Math.min(mono.length, start + 75 * buf.sampleRate));
      var det = C.detectBpm(seg, buf.sampleRate);
      if (det) {
        var beat = 60 / det.bpm;
        var off = (start / buf.sampleRate + det.offset) % beat;
        det.offset = off;
      }
      return Store.getAudio(song.id).then(function (rec) {
        if (rec) { rec.peaks = Array.from(pk); rec.duration = buf.duration; rec.detect = det; return Store.putAudio(song.id, rec); }
      }).then(function () {
        T.analyzing = false;
        if (S.cur === song) { T.peaks = pk; T.duration = buf.duration; waveCache.key = ''; }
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
    S.cur.bpm = Math.round(v * 10) / 10;
    S.cur.bpmSet = true;
    touch(S.cur, { noRev: true });
    var inp = $('#bpm'); if (inp && document.activeElement !== inp) inp.value = S.cur.bpm;
    waveCache.key = '';
    if (T.loopLine >= 0) { var l = T.loopLine; T.loopLine = -1; setLoopLine(l); }
    drawWave();
  }
  function setOffset(ms) {
    if (!S.cur) return;
    S.cur.offsetMs = Math.round(ms);
    S.cur.bpmSet = true;
    touch(S.cur, { noRev: true });
    var inp = $('#offset'); if (inp) inp.value = S.cur.offsetMs;
    waveCache.key = '';
    drawWave();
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
    var t = tPos() - S.settings.tapOffsetMs / 1000;
    var barPos = (t - songOffset()) / songBarSec();
    var rel = (barPos - A.tl.starts[TR.line]) * C.TICKS;
    var cellsTotal = sub * A.tl.bars[TR.line];
    var cell = clamp(Math.round(rel / C.cellTicks(sub)), 0, cellsTotal - 1);
    var m = S.cur.lines[TR.line].syl[TR.k];
    TR.hist.push({ line: TR.line, k: TR.k, old: m.pos });
    m.pos = C.cellToTick(cell, sub);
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
      else if (k === 'lyric') html += '<div class="pl" data-l="' + i + '" data-act="prompt-jump">' + breathHtml(l.text) + '</div>';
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
  var promptState = -1;
  function updatePrompter() {
    var loc = currentLoc();
    var line = loc ? loc.line : -1;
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
    'sub': function (el) { S.cur.subdivision = Number(el.dataset.v); touch(S.cur, { noRev: true }); renderFlow(); },
    'tool': function (el) { S.tool = el.dataset.v; S.sel = null; renderFlow(); renderSelbar(); },
    'marker': function (el) { S.marker = Number(el.dataset.v); renderFlow(); },
    'shift-toggle': function () { S.settings.shiftFollowing = !S.settings.shiftFollowing; saveSettings(); renderFlow(); },
    'word-toggle': function () { S.settings.wholeWord = !S.settings.wholeWord; saveSettings(); renderFlow(); },
    'undo': doUndo,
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
      var ln = S.cur.lines[i];
      var max = b * C.TICKS - 1;
      ln.bars = b;
      ln.syl.forEach(function (m) { if (m.pos !== null && m.pos > max) m.pos = max; });
      touch(S.cur);
      closeSheet(); renderFlow();
    },
    'line-play': function (el) { closeSheet(); playFromLine(Number(el.dataset.l)); },
    'line-loop': function (el) { closeSheet(); var i = Number(el.dataset.l); setLoopLine(i); if (T.loopLine === i && !T.playing) playFromLine(i); },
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
    'play': function () { tToggle(); },
    'metro-toggle': function () { S.settings.metronome = !S.settings.metronome; saveSettings(); if (S.settings.metronome) actx(); renderMini(); if (S.view === 'beat') renderBeat(); },
    'follow-toggle': function () { S.settings.follow = !S.settings.follow; saveSettings(); renderMini(); if (S.view === 'beat') renderBeat(); },
    'preroll-toggle': function () { S.settings.preroll = !S.settings.preroll; saveSettings(); renderBeat(); },
    'mini-loop': function () {
      if (T.loopLine >= 0) { setLoopLine(-1); return; }
      var i = S.sel ? S.sel.line : (playheadState.line >= 0 ? playheadState.line : -1);
      if (i < 0) { var A = getAn(); i = A.kinds.indexOf('lyric'); }
      if (i >= 0) { setLoopLine(i); toast('Loop: Takt ' + (getAn().tl.starts[i] + 1)); if (!T.playing) tPlay(lineStartSec(i)); }
    },
    'loop-off': function () { setLoopLine(-1); renderBeat(); },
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
    'downbeat-now': function () {
      var t = tPos();
      setOffset(t * 1000);
      toast('Takt 1 = ' + fmtTime(t) + ' (' + Math.round(t * 1000) + ' ms)');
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
      S.cur.lines[h.line].syl[h.k].pos = h.old;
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

  // Ziehen mit der Maus (Desktop): Silbe im Raster auf ein anderes Feld ziehen
  var drag = null;
  document.addEventListener('pointerdown', function (e) {
    if (e.pointerType !== 'mouse' || S.view !== 'flow' || S.tool !== 'place') return;
    var cell = e.target.closest('#v-flow .cell.has');
    if (!cell) return;
    var card = cell.closest('[data-l]');
    drag = { line: Number(card.dataset.l), from: Number(cell.dataset.c), moved: false, target: null };
  });
  document.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var over = document.elementFromPoint(e.clientX, e.clientY);
    var cell = over && over.closest('#v-flow .lcard[data-l="' + drag.line + '"] .cell');
    $$('#v-flow .cell.target').forEach(function (c) { c.classList.remove('target'); });
    if (cell && Number(cell.dataset.c) !== drag.from) { drag.moved = true; drag.target = Number(cell.dataset.c); cell.classList.add('target'); }
  });
  document.addEventListener('pointerup', function () {
    if (!drag) return;
    var d = drag; drag = null;
    $$('#v-flow .cell.target').forEach(function (c) { c.classList.remove('target'); });
    if (!d.moved || d.target === null) return;
    var ln = S.cur.lines[d.line], sub = S.cur.subdivision;
    var k = ln.syl.findIndex(function (m) { return m.pos !== null && m.pos !== undefined && C.tickToCell(m.pos, sub) === d.from; });
    if (k < 0) return;
    pushUndo();
    placeSyl(d.line, k, C.cellToTick(d.target, sub));
    S.sel = null;
    touch(S.cur, { noRev: true });
    refreshLine(d.line);
    suppressClick = true;
    setTimeout(function () { suppressClick = false; }, 50);
  });
  var suppressClick = false;
  document.addEventListener('click', function (e) { if (suppressClick) { e.stopPropagation(); e.preventDefault(); } }, true);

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
      case 'intro': S.cur.introBars = Math.max(0, (Number(t.value) || 1) - 1); touch(S.cur, { noRev: true }); renderBeat(); break;
      case 'fileAudio': handleAudioFile(t.files[0]); t.value = ''; break;
      case 'fileImport': handleImportFile(t.files[0]); t.value = ''; break;
    }
  });
  document.addEventListener('keydown', function (e) {
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '');
    if (e.key === 'Escape') {
      if (!$('#sheet').classList.contains('hidden')) closeSheet();
      else if (TR) { tPause(); closeTapper(); }
      else if (!$('#prompter').classList.contains('hidden')) closePrompter();
      else if (S.sel) { S.sel = null; refreshSelection(); }
      return;
    }
    if (typing) return;
    if (TR && (e.code === 'Space' || e.key === 'Enter')) { e.preventDefault(); if (!e.repeat) doTap(); return; }
    if (e.code === 'Space' && S.cur && (S.view === 'flow' || S.view === 'beat' || !$('#prompter').classList.contains('hidden'))) { e.preventDefault(); tToggle(); return; }
    if (S.sel && S.view === 'flow') {
      if (e.key === 'ArrowLeft') { e.preventDefault(); selMove(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); selMove(1); }
      else if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); actions['sel-clear'](); }
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'z' && S.view === 'flow') { e.preventDefault(); doUndo(); }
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
  window.SongStudio = { S: S, T: T, actions: actions, openSong: openSong, getAn: getAn, tPos: tPos, tSeek: tSeek, flushSaves: flushSaves };
})();
