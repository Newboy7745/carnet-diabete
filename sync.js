/* Carnet Diabète — synchronisation facultative entre appareils (compte e-mail + Firebase Firestore).
   Le carnet marche toujours hors ligne : IndexedDB reste la référence locale, la synchro ne fait que
   envoyer les changements et recevoir ceux des autres appareils (le plus récent gagne, élément par élément). */
(function () {
  'use strict';
  const C = window.__carnet; if (!C) return;
  const { S, DB } = C;
  // Configuration du projet Firebase propre au carnet : collée par Khalid dans l'application (aucun lien avec SJ Family).
  const CFG_KEY = 'carnetdiab.fbconfig';
  const CFG_FIELDS = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'];
  const getCfg = () => { try { const c = JSON.parse(LS(CFG_KEY) || 'null'); return c && c.apiKey && c.projectId ? c : null; } catch (e) { return null; } };
  function parseCfg(txt) {
    const c = {}; CFG_FIELDS.forEach((f) => { const m = new RegExp('["\']?' + f + '["\']?\\s*:\\s*["\']([^"\']+)["\']').exec(txt || ''); if (m) c[f] = m[1].trim(); });
    return c.apiKey && c.projectId && c.appId ? c : null;
  }
  const SDK = 'https://www.gstatic.com/firebasejs/10.12.0';
  const KEY = 'carnetdiab.sync.v1';
  const STORES = ['meals', 'weights', 'habits', 'checks', 'photos'];
  const MAX_DOC = 900000; // un document Firestore ne dépasse pas 1 Mo
  const LS = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } };
  const esc = C.esc;

  let st = { uid: null, email: null, stamps: {}, dirty: {}, since: 0, scanned: false, deduped: false, last: 0, tracking: false };
  try { const j = JSON.parse(LS(KEY) || 'null'); if (j && typeof j === 'object') st = Object.assign(st, j); } catch (e) { /* neuf */ }
  let saveT = null;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { LS(KEY, JSON.stringify(st)); }, 150); };

  let fb = null;            // { auth, db, A, F }
  let user = null;          // utilisateur connecté (ou null)
  let phase = st.uid ? 'checking' : 'out'; // out | checking | in
  let status = '', statusKind = '';
  let unsub = null, firstSnap = false, pushing = false, pushT = null, skipped = 0, busy = false, formMsg = '';

  const docId = (s, k) => s + '~' + String(k).replace(/\//g, '%2F');
  const parseId = (id) => { const i = id.indexOf('~'); return [id.slice(0, i), id.slice(i + 1).replace(/%2F/g, '/')]; };
  const keyOf = (s) => (s === 'checks' ? 'k' : 'id');
  const stamp = (id) => { const n = Math.max(Date.now(), (st.stamps[id] || 0) + 1); st.stamps[id] = n; return n; };

  function setStatus(text, kind) {
    status = text; statusKind = kind || '';
    const el = document.getElementById('syncStatus'); if (el) { el.textContent = text; el.className = 'msg ' + (kind || ''); el.hidden = !text; }
  }
  function rerender() {
    const a = document.activeElement;
    if (a && a.closest && a.closest('#view') && /^(INPUT|TEXTAREA)$/.test(a.tagName)) return;
    C.render();
  }

  /* ---------- suivi des modifications locales ---------- */
  DB.onChange = (s, key) => {
    if (!st.tracking || DB.quiet) return;
    const id = docId(s, key); stamp(id); st.dirty[id] = 1; save(); schedulePush(1200);
  };
  async function scanLocal() {
    for (const s of STORES) {
      const rows = await DB.all(s);
      for (const r of rows) { const id = docId(s, r[keyOf(s)]); if (!st.stamps[id]) { stamp(id); st.dirty[id] = 1; } }
    }
    st.scanned = true; save();
  }

  /* ---------- Firebase ---------- */
  async function ensureFb() {
    if (fb) return fb;
    const [app, A, F] = await Promise.all([import(SDK + '/firebase-app.js'), import(SDK + '/firebase-auth.js'), import(SDK + '/firebase-firestore.js')]);
    const cfg = getCfg(); if (!cfg) throw new Error('config');
    const a = app.initializeApp(cfg, 'carnet');
    fb = { auth: A.getAuth(a), db: F.getFirestore(a), A, F };
    A.onAuthStateChanged(fb.auth, onAuth);
    return fb;
  }
  function onAuth(u) {
    user = u || null;
    if (!u) { const was = phase; stopListen(); phase = 'out'; if (was !== 'out') { setStatus(''); rerender(); } return; }
    start(u).catch((e) => { setStatus('Synchro impossible : ' + (e && e.message || e), 'ko'); });
  }
  async function start(u) {
    await C.ready;
    if (st.uid && st.uid !== u.uid) { st.stamps = {}; st.dirty = {}; st.since = 0; st.scanned = false; st.deduped = false; }
    st.uid = u.uid; st.email = u.email || st.email; st.tracking = true; phase = 'in'; save();
    if (!st.scanned) await scanLocal();
    setStatus('Connexion à ton carnet en ligne…');
    rerender();
    listen();
  }
  function stopListen() { if (unsub) { try { unsub(); } catch (e) { /* rien */ } unsub = null; } firstSnap = false; }
  function listen() {
    stopListen();
    const { db, F } = fb;
    const q = F.query(F.collection(db, 'carnets', user.uid, 'items'), F.where('u', '>', st.since || 0), F.orderBy('u'));
    unsub = F.onSnapshot(q, (snap) => { applyRemote(snap).catch((e) => setStatus('Erreur de synchro : ' + (e && e.message || e), 'ko')); },
      (err) => { setStatus(errText(err), 'ko'); });
  }

  function applyState(s, key, val) {
    if (s === 'checks') { if (val) S.checks[key] = true; else delete S.checks[key]; return; }
    if (s === 'photos') return;
    const arr = S[s]; const i = arr.findIndex((x) => x.id === key);
    if (!val) { if (i >= 0) arr.splice(i, 1); return; }
    if (i >= 0) arr[i] = val; else arr.push(val);
    if (s === 'habits') arr.sort((a, b) => a.order - b.order);
  }
  async function applyRemote(snap) {
    let changed = 0; DB.quiet = true;
    try {
      for (const ch of snap.docChanges()) {
        if (ch.type === 'removed') continue;
        const id = ch.doc.id, d = ch.doc.data(); if (!d || !d.s || !STORES.includes(d.s)) continue;
        const u = Number(d.u) || 0; if (u > st.since) st.since = u;
        if ((st.stamps[id] || 0) >= u) continue; // la version locale est au moins aussi récente
        const key = d.k;
        if (d.x) { await DB.del(d.s, key); applyState(d.s, key, null); }
        else {
          let val; try { val = JSON.parse(d.d); } catch (e) { continue; }
          await DB.put(d.s, val); applyState(d.s, key, d.s === 'checks' ? true : val);
        }
        st.stamps[id] = u; delete st.dirty[id]; changed++;
      }
    } finally { DB.quiet = false; }
    if (!firstSnap) { firstSnap = true; if (!st.deduped) { await dedupeHabits(); st.deduped = true; } }
    st.last = Date.now(); save();
    if (changed) rerender();
    await push();
  }

  // Deux appareils qui ont chacun créé les 5 habitudes de départ : on garde un seul exemplaire de chaque.
  async function dedupeHabits() {
    const groups = {};
    S.habits.forEach((h) => { const g = (h.name || '') + '|' + (h.emoji || ''); (groups[g] = groups[g] || []).push(h); });
    for (const g of Object.values(groups)) {
      if (g.length < 2) continue;
      g.sort((a, b) => (a.id < b.id ? -1 : 1));
      const win = g[0];
      for (const lose of g.slice(1)) {
        for (const k of Object.keys(S.checks)) {
          if (k.startsWith(lose.id + '|')) {
            const nk = win.id + '|' + k.slice(lose.id.length + 1);
            if (!S.checks[nk]) { S.checks[nk] = true; await DB.put('checks', { k: nk }); }
            delete S.checks[k]; await DB.del('checks', k);
          }
        }
        await DB.del('habits', lose.id); S.habits = S.habits.filter((x) => x.id !== lose.id);
      }
    }
  }

  /* ---------- envoi ---------- */
  function schedulePush(ms) { clearTimeout(pushT); pushT = setTimeout(() => { push().catch(() => {}); }, ms); }
  async function push() {
    if (pushing || !fb || !user || !firstSnap) return;
    const ids = Object.keys(st.dirty);
    if (!ids.length) { done(); return; }
    if (navigator.onLine === false) { setStatus('Hors ligne : ' + ids.length + ' changement(s) en attente.', ''); return; }
    pushing = true; setStatus('Envoi de ' + ids.length + ' changement(s)…');
    const { db, F } = fb; let fail = null;
    try {
      for (let i = 0; i < ids.length; i += 6) {
        await Promise.all(ids.slice(i, i + 6).map(async (id) => {
          const [s, key] = parseId(id); const u = st.stamps[id] || Date.now();
          const val = await DB.get(s, key); let data;
          if (val === undefined) data = { s, k: key, d: null, u, x: true };
          else {
            const d = JSON.stringify(s === 'checks' ? { k: key } : val);
            if (d.length > MAX_DOC) { skipped++; delete st.dirty[id]; return; }
            data = { s, k: key, d, u, x: false };
          }
          try { await withTimeout(F.setDoc(F.doc(db, 'carnets', user.uid, 'items', id), data), 25000); if (st.stamps[id] === u) delete st.dirty[id]; }
          catch (e) { fail = e; }
        }));
        if (fail) break;
      }
    } finally { pushing = false; save(); }
    if (fail) { setStatus(errText(fail), 'ko'); schedulePush(30000); return; }
    if (Object.keys(st.dirty).length) schedulePush(500); else done();
  }
  function done() {
    st.last = Date.now(); save();
    setStatus('✓ À jour' + (skipped ? ' (' + skipped + ' photo(s) trop lourde(s) gardée(s) sur cet appareil seulement)' : '') + ' · ' + new Date(st.last).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }), 'ok');
  }
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('délai dépassé')), ms))]);
  function errText(e) {
    const c = String((e && e.code) || ''); const m = String((e && e.message) || e || '');
    if (c.includes('permission-denied')) return '⚠️ Accès refusé par la base : les règles de sécurité du carnet ne sont pas encore publiées (voir GUIDE-SYNCHRO.md dans le dépôt).';
    if (c.includes('failed-precondition') || c.includes('not-found')) return '⚠️ La base Firestore n\'est pas créée dans ton projet Firebase (Firestore Database → Créer une base).';
    if (c.includes('unavailable') || /network|offline|délai/i.test(m)) return 'Pas de connexion pour l\'instant : réessai automatique.';
    return 'Erreur de synchro : ' + m;
  }
  function authErr(e) {
    const c = String((e && e.code) || '');
    if (/invalid-email/.test(c)) return 'Adresse e-mail invalide.';
    if (/wrong-password|invalid-credential|user-not-found/.test(c)) return 'E-mail ou mot de passe incorrect (ou pas encore de compte : touche « Créer le compte »).';
    if (/email-already-in-use/.test(c)) return 'Un compte existe déjà avec cet e-mail : touche « Se connecter ».';
    if (/weak-password/.test(c)) return 'Mot de passe trop court (6 caractères minimum).';
    if (/operation-not-allowed|configuration-not-found/.test(c)) return 'La connexion par e-mail n\'est pas activée dans ton projet Firebase (Authentication → Sign-in method → E-mail/Mot de passe).';
    if (/api-key|invalid-api/.test(c)) return 'Configuration Firebase incorrecte : recolle-la (Changer de projet Firebase).';
    if (/too-many-requests/.test(c)) return 'Trop d\'essais, patiente quelques minutes.';
    if (/network/.test(c)) return 'Pas de connexion internet.';
    return 'Connexion impossible : ' + (e && e.message || e);
  }

  /* ---------- écran « Synchronisation » (dans Plus) ---------- */
  function panel() {
    if (!getCfg()) {
      return '<div class="panel"><h2>☁️ Synchroniser mes appareils</h2><p class="muted">Pour synchroniser, le carnet utilise <b>son propre projet Firebase</b> (gratuit, séparé de tes autres applis). Une fois ton projet créé dans la console Firebase, colle ici la configuration de l\'application web (le bloc qui contient apiKey, projectId, appId…). Le guide est dans le fichier GUIDE-SYNCHRO.md du dépôt.</p>' +
        '<div class="sheetform" style="display:grid;gap:8px;margin-top:8px"><textarea id="syncCfg" rows="5" placeholder="const firebaseConfig = { apiKey: &quot;…&quot;, … };" style="border:2px solid var(--line);border-radius:12px;padding:9px 12px;width:100%;font-family:monospace;font-size:13px"></textarea>' +
        '<div id="syncStatus" class="msg ko"' + (formMsg ? '' : ' hidden') + '>' + esc(formMsg) + '</div><div class="btns"><button class="btn small teal" data-act="syncCfg">Enregistrer la configuration</button></div></div></div>';
    }
    const warn = '<p class="muted">Quand la synchronisation est active, tes repas, ton poids, tes habitudes et tes photos sont <b>enregistrés en ligne</b> (Google Firebase), dans un espace privé lié à ton compte. Sans compte, tout reste sur cet appareil.</p>';
    if (phase === 'in' && user) {
      return '<div class="panel"><h2>☁️ Synchronisation</h2><p class="muted">Connecté : <b>' + esc(user.email || st.email || '') + '</b></p>' +
        '<div id="syncStatus" class="msg ' + statusKind + '"' + (status ? '' : ' hidden') + '>' + esc(status) + '</div>' + warn +
        '<div class="btns" style="margin-top:8px"><button class="btn small teal" data-act="syncNow">🔄 Synchroniser maintenant</button><button class="btn small ghost" data-act="syncOut">Se déconnecter</button></div></div>';
    }
    if (phase === 'checking') return '<div class="panel"><h2>☁️ Synchronisation</h2><p class="muted">Vérification de ta connexion…</p></div>';
    return '<div class="panel"><h2>☁️ Synchroniser mes appareils</h2><p class="muted">Connecte le même compte sur le téléphone et sur l\'ordinateur : ce que tu notes d\'un côté apparaît de l\'autre.</p>' + warn +
      '<div class="sheetform" style="display:grid;gap:8px;margin-top:8px"><input id="syncEmail" type="email" autocomplete="username" placeholder="Adresse e-mail" value="' + esc(st.email || '') + '" style="border:2px solid var(--line);border-radius:12px;padding:9px 12px;width:100%">' +
      '<input id="syncPw" type="password" autocomplete="current-password" placeholder="Mot de passe (6 caractères minimum)" style="border:2px solid var(--line);border-radius:12px;padding:9px 12px;width:100%">' +
      '<div id="syncStatus" class="msg ko"' + (formMsg ? '' : ' hidden') + '>' + esc(formMsg) + '</div>' +
      '<div class="btns"><button class="btn small teal" data-act="syncIn">Se connecter</button><button class="btn small" data-act="syncUp">Créer le compte</button><button class="btn small ghost" data-act="syncCfgReset">Changer de projet Firebase</button></div></div></div>';
  }

  async function login(create) {
    if (busy) return; const email = (document.getElementById('syncEmail') || {}).value, pw = (document.getElementById('syncPw') || {}).value;
    formMsg = '';
    const msg = (t) => { formMsg = t; const el = document.getElementById('syncStatus'); if (el) { el.textContent = t; el.className = 'msg ko'; el.hidden = !t; } };
    if (!email || !email.includes('@')) return msg('Écris ton adresse e-mail.');
    if (!pw || pw.length < 6) return msg('Écris ton mot de passe (6 caractères minimum).');
    st.email = email.trim(); busy = true; msg('');
    const el = document.getElementById('syncStatus'); if (el) { el.className = 'msg'; el.hidden = false; el.textContent = 'Connexion…'; }
    try {
      await ensureFb();
      if (create) await fb.A.createUserWithEmailAndPassword(fb.auth, email.trim(), pw);
      else await fb.A.signInWithEmailAndPassword(fb.auth, email.trim(), pw);
      st.email = email.trim(); save(); // onAuth prend la suite
    } catch (e) { msg(authErr(e)); } finally { busy = false; }
  }
  async function out() {
    if (!confirm('Se déconnecter ? Tes données restent sur cet appareil et en ligne ; elles ne se synchroniseront plus tant que tu n\'es pas reconnecté.')) return;
    try { await fb.A.signOut(fb.auth); } catch (e) { /* rien */ }
  }
  async function act(a) {
    if (a === 'syncIn') login(false);
    else if (a === 'syncUp') login(true);
    else if (a === 'syncOut') out();
    else if (a === 'syncCfg') {
      const c = parseCfg((document.getElementById('syncCfg') || {}).value);
      if (!c) { formMsg = 'Configuration non reconnue : copie tout le bloc donné par Firebase (apiKey, projectId, appId…).'; const el = document.getElementById('syncStatus'); if (el) { el.textContent = formMsg; el.hidden = false; } return; }
      LS(CFG_KEY, JSON.stringify(c)); formMsg = ''; C.render();
    }
    else if (a === 'syncCfgReset') { if (confirm('Changer de projet Firebase ? Tes données restent sur cet appareil.')) { LS(CFG_KEY, null); fb = null; st.uid = null; st.stamps = {}; st.dirty = {}; st.since = 0; st.scanned = false; st.deduped = false; st.tracking = false; save(); C.render(); } }
    else if (a === 'syncNow') { setStatus('Synchronisation…'); if (user) { listen(); } schedulePush(0); }
  }

  // « Tout effacer » doit aussi effacer sur les autres appareils : on marque chaque élément comme supprimé.
  async function beforeWipe() {
    if (!st.tracking) return;
    for (const s of STORES) for (const r of await DB.all(s)) { const id = docId(s, r[keyOf(s)]); stamp(id); st.dirty[id] = 1; }
    save(); setTimeout(() => schedulePush(0), 400);
  }

  window.addEventListener('online', () => { if (!fb && st.uid) ensureFb().catch(() => {}); if (user) { listen(); schedulePush(300); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && user && Object.keys(st.dirty).length) schedulePush(300); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target && e.target.id === 'syncPw') login(false); });
  setInterval(() => { if (user && Object.keys(st.dirty).length) schedulePush(0); }, 45000);

  window.CarnetSync = { panel, act, beforeWipe, _st: () => st };
  if (st.uid && getCfg()) { ensureFb().then(() => { /* onAuth rétablit la session */ setTimeout(() => { if (phase === 'checking' && !user) { phase = 'out'; rerender(); } }, 8000); }).catch(() => { phase = 'out'; }); }
  else phase = 'out';
})();
