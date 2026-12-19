/* Carnet Diabète — carnet de repas (photos, glucides), poids et habitudes. Données dans IndexedDB sur l'appareil ; synchro facultative dans sync.js. */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LS = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } };
  const pad = (n) => String(n).padStart(2, '0');
  const dkey = (d) => { d = d || new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const tkey = (d) => { d = d || new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const parseD = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (k, n) => { const d = parseD(k); d.setDate(d.getDate() + n); return dkey(d); };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const num = (v) => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; };
  const fmt = (n, dec) => (n == null ? '–' : Number(n).toLocaleString('fr-FR', { maximumFractionDigits: dec == null ? 1 : dec }));
  const JOURS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
  const JOURS1 = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];
  const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const labelDay = (k) => {
    const t = dkey(); if (k === t) return "Aujourd'hui"; if (k === addDays(t, -1)) return 'Hier';
    const d = parseD(k); return JOURS[d.getDay()] + ' ' + d.getDate() + ' ' + MOIS[d.getMonth()];
  };

  /* ---------- base de données locale ---------- */
  const STORES = ['meals', 'weights', 'habits', 'checks', 'photos'];
  const DB = {
    db: null, mem: {}, onChange: null, quiet: false,
    open() {
      return new Promise((res) => {
        try {
          const r = indexedDB.open('carnetdiab-db', 1);
          r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('meals', { keyPath: 'id' }); d.createObjectStore('weights', { keyPath: 'id' }); d.createObjectStore('habits', { keyPath: 'id' }); d.createObjectStore('checks', { keyPath: 'k' }); d.createObjectStore('photos', { keyPath: 'id' }); };
          r.onsuccess = () => { this.db = r.result; res(true); };
          r.onerror = () => res(false);
          r.onblocked = () => res(false);
        } catch (e) { res(false); }
      });
    },
    all(s) {
      if (!this.db) return Promise.resolve(Object.values(this.mem[s] || {}));
      return new Promise((res) => { const q = this.db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); });
    },
    get(s, k) {
      if (!this.db) return Promise.resolve((this.mem[s] || {})[k]);
      return new Promise((res) => { const q = this.db.transaction(s).objectStore(s).get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); });
    },
    put(s, v) {
      const key = v.id || v.k;
      const fin = () => { if (this.onChange && !this.quiet) this.onChange(s, key, false); };
      if (!this.db) { (this.mem[s] = this.mem[s] || {})[key] = v; fin(); return Promise.resolve(); }
      return new Promise((res, rej) => { const t = this.db.transaction(s, 'readwrite'); t.objectStore(s).put(v); t.oncomplete = () => { fin(); res(); }; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
    },
    del(s, k) {
      const fin = () => { if (this.onChange && !this.quiet) this.onChange(s, k, true); };
      if (!this.db) { if (this.mem[s]) delete this.mem[s][k]; fin(); return Promise.resolve(); }
      return new Promise((res) => { const t = this.db.transaction(s, 'readwrite'); t.objectStore(s).delete(k); t.oncomplete = () => { fin(); res(); }; t.onerror = () => res(); });
    },
    clear(s) {
      if (!this.db) { this.mem[s] = {}; return Promise.resolve(); }
      return new Promise((res) => { const t = this.db.transaction(s, 'readwrite'); t.objectStore(s).clear(); t.oncomplete = () => res(); t.onerror = () => res(); });
    },
  };

  const S = { meals: [], weights: [], habits: [], checks: {}, tab: 'home', memOnly: false };

  const DEFAULT_HABITS = [
    { name: 'Marcher 30 minutes', emoji: '🚶' },
    { name: "Boire 1,5 L d'eau", emoji: '💧' },
    { name: 'Légumes à chaque repas', emoji: '🥦' },
    { name: 'Pas de grignotage sucré', emoji: '🍬' },
    { name: 'Dormir 7 h ou plus', emoji: '😴' },
  ];

  async function load() {
    const ok = await DB.open();
    S.memOnly = !ok;
    S.meals = await DB.all('meals');
    S.weights = await DB.all('weights');
    S.habits = (await DB.all('habits')).sort((a, b) => a.order - b.order);
    (await DB.all('checks')).forEach((c) => { S.checks[c.k] = true; });
    if (!S.habits.length && !LS('carnetdiab.init')) {
      for (let i = 0; i < DEFAULT_HABITS.length; i++) { const h = { id: uid() + i, order: i, ...DEFAULT_HABITS[i] }; S.habits.push(h); await DB.put('habits', h); }
      LS('carnetdiab.init', '1');
    }
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* ignore */ }
  }

  /* ---------- aliments (glucides pour 100 g, valeurs moyennes) ---------- */
  const FOODS = [
    ['pain', 'Pain blanc / baguette', '🥖', 55, [['1 tranche', 30], ['¼ de baguette', 60]]],
    ['paincomp', 'Pain complet', '🍞', 45, [['1 tranche', 35]]],
    ['painmie', 'Pain de mie', '🍞', 50, [['1 tranche', 25]]],
    ['croissant', 'Croissant', '🥐', 45, [['1 croissant', 60]]],
    ['cereales', 'Céréales du petit-déjeuner', '🥣', 72, [['1 bol', 40]]],
    ['flocons', "Flocons d'avoine", '🥣', 60, [['4 c. à soupe', 40]]],
    ['biscotte', 'Biscotte', '🍘', 72, [['1 biscotte', 10]]],
    ['riz', 'Riz blanc cuit', '🍚', 28, [['1 assiette', 200], ['1 cuillère', 40]]],
    ['pates', 'Pâtes cuites', '🍝', 25, [['1 assiette', 220]]],
    ['semoule', 'Semoule / couscous cuit', '🍲', 23, [['1 assiette', 200]]],
    ['quinoa', 'Quinoa cuit', '🌾', 21, []],
    ['pdt', 'Pommes de terre cuites', '🥔', 17, [['1 moyenne', 150]]],
    ['puree', 'Purée', '🥔', 16, [['1 louche', 100]]],
    ['frites', 'Frites', '🍟', 33, [['1 portion', 120]]],
    ['lentilles', 'Lentilles cuites', '🫘', 17, []],
    ['poischiches', 'Pois chiches cuits', '🫘', 20, []],
    ['haricots', 'Haricots rouges / blancs cuits', '🫘', 17, []],
    ['mais', 'Maïs', '🌽', 19, []],
    ['pizza', 'Pizza', '🍕', 30, [['1 part', 120], ['1 pizza', 350]]],
    ['sandwich', 'Sandwich (baguette)', '🥪', 33, [['1 sandwich', 200]]],
    ['pomme', 'Pomme', '🍎', 12, [['1 pomme', 150]]],
    ['banane', 'Banane', '🍌', 20, [['1 banane', 120]]],
    ['orange', 'Orange / clémentine', '🍊', 9, [['1 orange', 150]]],
    ['poire', 'Poire', '🍐', 12, [['1 poire', 150]]],
    ['raisin', 'Raisin', '🍇', 17, [['1 grappe', 100]]],
    ['fraises', 'Fraises / fruits rouges', '🍓', 7, []],
    ['kiwi', 'Kiwi', '🥝', 10, [['1 kiwi', 80]]],
    ['dattes', 'Dattes', '🌴', 65, [['1 datte', 8]]],
    ['fruitssecs', 'Fruits secs (raisins, abricots)', '🍇', 60, []],
    ['lait', 'Lait', '🥛', 5, [['1 verre', 200]]],
    ['yaourt', 'Yaourt nature', '🥛', 5, [['1 pot', 125]]],
    ['yaourtsucre', 'Yaourt sucré / aux fruits', '🍦', 14, [['1 pot', 125]]],
    ['jus', 'Jus de fruit', '🧃', 10, [['1 verre', 200]]],
    ['soda', 'Soda', '🥤', 10, [['1 canette', 330]]],
    ['chocnoir', 'Chocolat noir', '🍫', 35, [['1 carré', 10]]],
    ['chocait', 'Chocolat au lait', '🍫', 55, [['1 carré', 10]]],
    ['biscuit', 'Biscuits secs', '🍪', 70, [['1 biscuit', 10]]],
    ['gateau', 'Gâteau / pâtisserie', '🍰', 45, [['1 part', 100]]],
    ['glace', 'Glace', '🍨', 24, [['1 boule', 50]]],
    ['confiture', 'Confiture / miel', '🍯', 65, [['1 c. à café', 7]]],
    ['sucre', 'Sucre', '🍬', 100, [['1 morceau', 6]]],
    ['pate', 'Pâte à tartiner', '🌰', 57, [['1 c. à café', 10]]],
    ['chips', 'Chips', '🥔', 50, [['1 petit sachet', 30]]],
    ['legumes', 'Légumes verts / salade', '🥗', 4, []],
    ['carotte', 'Carottes / betteraves cuites', '🥕', 7, []],
    ['noix', 'Noix, amandes, cacahuètes', '🥜', 10, []],
    ['viande', 'Viande, poisson, œufs', '🍗', 0, []],
    ['fromage', 'Fromage', '🧀', 1, []],
  ];
  const FOOD = {}; FOODS.forEach((f) => { FOOD[f[0]] = f; });
  const TYPES = [['petitdej', 'Petit-déj', '🥐'], ['dejeuner', 'Déjeuner', '🍽️'], ['gouter', 'Collation', '🍎'], ['diner', 'Dîner', '🌙']];
  const TYPE = {}; TYPES.forEach((t) => { TYPE[t[0]] = t; });
  const guessType = () => { const h = new Date().getHours(); return h < 10 ? 'petitdej' : h < 14 ? 'dejeuner' : h < 18 ? 'gouter' : 'diner'; };

  /* ---------- petits utilitaires d'interface ---------- */
  let toastT;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2600); }
  function sheet(html, mount) {
    const root = $('#sheetRoot');
    root.innerHTML = '<div class="sheet" id="sh"><div role="dialog" aria-modal="true">' + html + '</div></div>';
    const sh = $('#sh');
    sh.addEventListener('click', (e) => { if (e.target === sh) closeSheet(); });
    if (mount) mount(sh.firstElementChild);
  }
  function closeSheet() { $('#sheetRoot').innerHTML = ''; }
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

  function resizeImage(file, maxPx, q) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file); const img = new Image();
      img.onload = () => {
        const k = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', q));
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('image')); };
      img.src = url;
    });
  }
  function downloadBlob(name, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); }

  /* ---------- installation et partage ---------- */
  let deferred = null;
  const INST_KEY = 'carnetdiab.installed';
  const standalone = () => ['standalone', 'minimal-ui', 'window-controls-overlay'].some((m) => window.matchMedia('(display-mode: ' + m + ')').matches) || navigator.standalone === true;
  if (standalone()) LS(INST_KEY, '1');
  const installed = () => standalone() || LS(INST_KEY) === '1';
  try { if (navigator.getInstalledRelatedApps) navigator.getInstalledRelatedApps().then((a) => { if (a && a.length) { LS(INST_KEY, '1'); render(); } }).catch(() => {}); } catch (e) { /* ignore */ }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; LS(INST_KEY, null); render(); });
  window.addEventListener('appinstalled', () => { deferred = null; LS(INST_KEY, '1'); toast('Application installée !'); render(); });
  async function install() {
    if (deferred) { deferred.prompt(); try { await deferred.userChoice; } catch (e) { /* ignore */ } deferred = null; render(); return; }
    sheet('<h2>Télécharger l\'application</h2><ol class="steps"><li>Ouvre le menu <b>⋮</b> de Chrome (en haut à droite).</li><li>Touche <b>« Installer l\'application »</b> ou <b>« Ajouter à l\'écran d\'accueil »</b>.</li><li>Valide : l\'icône apparaît avec tes autres applis.</li></ol><p class="muted">Sur iPhone : bouton Partager puis « Sur l\'écran d\'accueil ».</p><button class="btn" data-act="close">OK</button>');
  }
  async function share() {
    const data = { title: 'Carnet Diabète', text: 'Mon carnet : repas, poids, habitudes.', url: location.href.split('#')[0] };
    try { if (navigator.share) { await navigator.share(data); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(data.url); toast('Lien copié'); } catch (e) { toast(data.url); }
  }
  const installBtns = () => (installed() ? '<div class="row2" style="grid-template-columns:1fr"><button class="install share" data-act="share"><svg viewBox="0 0 24 24"><path d="M18 16a3 3 0 0 0-2.1.9L8.9 12.8a3 3 0 0 0 0-1.6l7-4.1A3 3 0 1 0 15 5a3 3 0 0 0 .1.8L8 9.9a3 3 0 1 0 0 4.2l7.1 4.2A3 3 0 1 0 18 16z"/></svg>Partager</button></div>' : '<div class="row2"><button class="install" data-act="install"><svg viewBox="0 0 24 24"><path d="M5 20h14v-2H5zM19 9h-4V3H9v6H5l7 7z"/></svg>Télécharger l\'application</button><button class="install share" data-act="share"><svg viewBox="0 0 24 24"><path d="M18 16a3 3 0 0 0-2.1.9L8.9 12.8a3 3 0 0 0 0-1.6l7-4.1A3 3 0 1 0 15 5a3 3 0 0 0 .1.8L8 9.9a3 3 0 1 0 0 4.2l7.1 4.2A3 3 0 1 0 18 16z"/></svg>Partager</button></div>');

  /* ---------- calculs ---------- */
  const mealsOn = (k) => S.meals.filter((m) => m.date === k).sort((a, b) => a.time.localeCompare(b.time));
  const carbsOn = (k) => mealsOn(k).reduce((s, m) => s + (m.carbs || 0), 0);
  const lastWeight = () => S.weights.slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).pop();
  const checked = (h, k) => !!S.checks[h + '|' + k];
  const streak = (h) => { let n = 0, k = dkey(); if (!checked(h, k)) k = addDays(k, -1); while (checked(h, k)) { n++; k = addDays(k, -1); } return n; };

  /* ---------- rendu ---------- */
  function render() {
    document.querySelectorAll('#tabs button').forEach((b) => { if (b.dataset.tab === S.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    const v = $('#view');
    const fn = { home: vHome, meals: vMeals, weight: vWeight, habits: vHabits, more: vMore }[S.tab];
    v.innerHTML = (S.memOnly ? '<div class="warn">⚠️ Le stockage du téléphone est bloqué (navigation privée ?) : tes données seront perdues à la fermeture.</div>' : '') + fn();
    const pills = $('#pills');
    pills.innerHTML = '<span class="pill">🍽️ ' + fmt(carbsOn(dkey()), 0) + ' g</span>';
  }

  function vHome() {
    const t = dkey(); const ms = mealsOn(t); const cb = carbsOn(t); const lw = lastWeight();
    const hs = S.habits.length; const done = S.habits.filter((h) => checked(h.id, t)).length;
    const h = new Date().getHours();
    let pose = 'wave', say = (h < 12 ? 'Bonjour !' : h < 18 ? 'Salut !' : 'Bonsoir !'), sub = 'Qu\'est-ce qu\'on note aujourd\'hui ?';
    if (ms.length) { pose = 'thumbs'; sub = ms.length + ' repas noté' + (ms.length > 1 ? 's' : '') + ', ' + fmt(cb, 0) + ' g de glucides.'; }
    if (hs && done === hs) { pose = 'cheer'; say = 'Bravo !'; sub = 'Toutes tes habitudes du jour sont cochées.'; }
    if (!ms.length && h >= 12) { pose = 'think'; sub = 'Pense à noter ton repas (une photo suffit).'; }
    return '<section class="hero"><img src="img/' + pose + '.webp" alt=""><div class="bub">' + say + '<small>' + sub + '</small></div></section>' +
      '<section class="tiles"><button class="tile t1" data-tab="meals"><b>' + fmt(cb, 0) + ' g</b><span>glucides aujourd\'hui</span></button>' +
      '<button class="tile t2" data-tab="meals"><b>' + ms.length + '</b><span>repas notés</span></button>' +
      '<button class="tile t3" data-tab="weight"><b>' + (lw ? fmt(lw.kg) + ' kg' : '–') + '</b><span>dernier poids' + (lw ? ' · ' + labelDay(lw.date).toLowerCase() : '') + '</span></button>' +
      '<button class="tile t4" data-tab="habits"><b>' + done + '/' + hs + '</b><span>habitudes du jour</span></button></section>' +
      '<section class="go"><button class="big b-coral" data-act="newMeal"><i>📸</i>Nouveau repas</button><button class="big b-teal" data-act="newWeight"><i>⚖️</i>Noter mon poids</button><button class="big b-violet" data-tab="habits"><i>✅</i>Mes habitudes du jour</button></section>' +
      installBtns() +
      '<div class="warn">Carnet de suivi personnel. Les glucides sont des <b>estimations</b> et rien ici ne remplace l\'avis de ton équipe médicale ni ton application du capteur.</div>';
  }

  function mealCard(m) {
    const t = TYPE[m.type] || TYPES[1];
    const gl = (m.glBefore != null || m.glAfter != null) ? '<br>' + (m.glBefore != null ? '<span class="chip">🩸 avant ' + m.glBefore + '</span>' : '') + (m.glAfter != null ? '<span class="chip">🩸 2 h après ' + m.glAfter + '</span>' : '') : '';
    return '<button class="meal" data-act="editMeal" data-id="' + m.id + '"><div class="ph">' + (m.thumb ? '<img src="' + m.thumb + '" alt="">' : t[2]) + '</div><div><b>' + esc(m.desc || t[1]) + '</b><small>' + t[1] + ' · ' + esc(m.time) + '</small>' + gl + '</div><div class="carb">' + (m.carbs != null ? fmt(m.carbs, 0) + ' g<small>glucides</small>' : '–<small>à estimer</small>') + '</div></button>';
  }
  function vMeals() {
    const days = [...new Set(S.meals.map((m) => m.date))].sort().reverse();
    let h = '<div class="title"><h2>Mes repas</h2><button class="btn" data-act="newMeal">📸 Ajouter</button></div>';
    if (!days.length) return h + '<div class="panel empty"><img src="img/sit.webp" alt=""><b>Aucun repas pour le moment</b><p class="muted">Prends ton assiette en photo, estime les glucides, et retrouve tout ici.</p></div>';
    days.slice(0, 60).forEach((d) => { h += '<div class="day"><span>' + labelDay(d) + '</span><span>' + fmt(carbsOn(d), 0) + ' g</span></div>' + mealsOn(d).map(mealCard).join(''); });
    return h;
  }

  function lineChart(points, opt) {
    // points : [{x:Date ms, y:number}]
    const W = 560, H = 230, L = 52, R = 16, T = 16, B = 32;
    if (points.length < 2) return '';
    const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
    let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const padY = Math.max(0.5, (y1 - y0) * 0.2); y0 -= padY; y1 += padY; if (x1 === x0) x1 = x0 + 1;
    const X = (x) => L + (x - x0) / (x1 - x0) * (W - L - R), Y = (y) => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
    let g = '';
    for (let i = 0; i <= 3; i++) { const yv = y0 + (y1 - y0) * i / 3, yy = Y(yv); g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + yy + '" y2="' + yy + '" stroke="#d5e8e0"/><text x="' + (L - 6) + '" y="' + (yy + 4) + '" font-size="15" text-anchor="end" fill="#5a6e7e">' + fmt(yv, 1) + '</text>'; }
    const d0 = new Date(x0), d1 = new Date(x1);
    g += '<text x="' + L + '" y="' + (H - 8) + '" font-size="15" fill="#5a6e7e">' + d0.getDate() + ' ' + MOIS[d0.getMonth()] + '</text><text x="' + (W - R) + '" y="' + (H - 8) + '" font-size="15" text-anchor="end" fill="#5a6e7e">' + d1.getDate() + ' ' + MOIS[d1.getMonth()] + '</text>';
    const path = points.map((p, i) => (i ? 'L' : 'M') + X(p.x).toFixed(1) + ' ' + Y(p.y).toFixed(1)).join('');
    const area = path + 'L' + X(x1).toFixed(1) + ' ' + (H - B) + 'L' + X(x0).toFixed(1) + ' ' + (H - B) + 'Z';
    const dots = points.map((p) => '<circle cx="' + X(p.x).toFixed(1) + '" cy="' + Y(p.y).toFixed(1) + '" r="4" fill="#fff" stroke="' + opt.color + '" stroke-width="3"/>').join('');
    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(opt.label) + '">' + g + '<path d="' + area + '" fill="' + opt.color + '" opacity=".13"/><path d="' + path + '" fill="none" stroke="' + opt.color + '" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>' + dots + '</svg>';
  }
  function barChart(vals, labels, color) {
    const W = 560, H = 210, L = 44, R = 8, T = 22, B = 32; const max = Math.max(10, ...vals); const bw = (W - L - R) / vals.length;
    let g = '';
    for (let i = 0; i <= 2; i++) { const v = max * i / 2, y = T + (1 - v / max) * (H - T - B); g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y + '" y2="' + y + '" stroke="#d5e8e0"/><text x="' + (L - 6) + '" y="' + (y + 4) + '" font-size="15" text-anchor="end" fill="#5a6e7e">' + Math.round(v) + '</text>'; }
    vals.forEach((v, i) => { const h = (v / max) * (H - T - B), x = L + i * bw + bw * 0.18; g += '<rect x="' + x.toFixed(1) + '" y="' + (H - B - h).toFixed(1) + '" width="' + (bw * 0.64).toFixed(1) + '" height="' + Math.max(0, h).toFixed(1) + '" rx="8" fill="' + color + '"/><text x="' + (x + bw * 0.32).toFixed(1) + '" y="' + (H - 8) + '" font-size="15" text-anchor="middle" fill="#5a6e7e">' + labels[i] + '</text>'; if (v > 0) g += '<text x="' + (x + bw * 0.32).toFixed(1) + '" y="' + (H - B - h - 4).toFixed(1) + '" font-size="15" font-weight="700" text-anchor="middle" fill="#1b2d3d">' + Math.round(v) + '</text>'; });
    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Glucides par jour">' + g + '</svg>';
  }

  function vWeight() {
    const all = S.weights.slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    let h = '<div class="title"><h2>Mon poids</h2><button class="btn teal" data-act="newWeight">⚖️ Ajouter</button></div>';
    if (!all.length) return h + '<div class="panel empty"><img src="img/think.webp" alt=""><b>Pas encore de pesée</b><p class="muted">Note ton poids de temps en temps pour voir la tendance.</p></div>';
    const last = all[all.length - 1];
    const ref = (n) => { const lim = addDays(last.date, -n); const c = all.filter((w) => w.date <= lim); return c.length ? c[c.length - 1] : null; };
    const dif = (r) => (r ? (last.kg - r.kg) : null);
    const sg = (v) => (v == null ? '–' : (v > 0 ? '+' : '') + fmt(v, 1));
    const kgs = all.map((w) => w.kg);
    h += '<div class="panel"><div class="stats"><div><b>' + fmt(last.kg) + '</b>dernier (kg)</div><div><b>' + sg(dif(ref(7))) + '</b>sur 7 jours</div><div><b>' + sg(dif(ref(30))) + '</b>sur 30 jours</div></div></div>';
    const pts = all.slice(-60).map((w) => ({ x: parseD(w.date).getTime(), y: w.kg }));
    const ch = lineChart(pts, { color: '#12b5a0', label: 'Courbe de poids' });
    h += '<div class="panel"><h2>Courbe</h2>' + (ch || '<p class="muted">Ajoute une 2ᵉ pesée pour voir la courbe.</p>') + '<p class="muted">Min ' + fmt(Math.min(...kgs)) + ' kg · Max ' + fmt(Math.max(...kgs)) + ' kg</p></div>';
    h += '<div class="list">' + all.slice().reverse().slice(0, 40).map((w) => '<button class="item" data-act="editWeight" data-id="' + w.id + '"><span>' + labelDay(w.date) + (w.note ? ' · <small class="muted">' + esc(w.note) + '</small>' : '') + '</span><b>' + fmt(w.kg) + ' kg</b></button>').join('') + '</div>';
    return h;
  }

  function vHabits() {
    const t = dkey(); const days = [-6, -5, -4, -3, -2, -1, 0].map((n) => addDays(t, n));
    let h = '<div class="title"><h2>Mes habitudes</h2><button class="btn small ghost" data-act="newHabit">＋ Nouvelle</button></div>';
    if (!S.habits.length) return h + '<div class="panel empty"><img src="img/cheer.webp" alt=""><b>Aucune habitude</b><p class="muted">Ajoute celles que tu veux suivre jour après jour.</p></div>';
    h += S.habits.map((x) => {
      const on = checked(x.id, t); const st = streak(x.id);
      return '<div class="habit"><button class="tick' + (on ? ' on' : '') + '" data-act="tick" data-id="' + x.id + '" aria-pressed="' + on + '" aria-label="' + esc(x.name) + '">' + (on ? '✓' : x.emoji) + '</button><div><b>' + esc(x.name) + '</b>' + (st > 1 ? '<span class="streak">🔥 ' + st + ' jours</span>' : '') + '</div><div class="week">' + days.map((d) => '<i class="' + (checked(x.id, d) ? 'on' : '') + (d === t ? ' today' : '') + '" title="' + labelDay(d) + '">' + JOURS1[parseD(d).getDay()] + '</i>').join('') + '<button class="streak" data-act="editHabit" data-id="' + x.id + '">✏️</button></div></div>';
    }).join('');
    return h;
  }

  function vMore() {
    const t = dkey(); const days = [-6, -5, -4, -3, -2, -1, 0].map((n) => addDays(t, n)); const vals = days.map(carbsOn);
    const withMeals = vals.filter((v) => v > 0); const avg = withMeals.length ? withMeals.reduce((a, b) => a + b, 0) / withMeals.length : 0;
    const key = LS('carnetdiab.key') || '';
    const shared = !key && LS('speakup.key');
    return '<div class="title"><h2>Bilan et réglages</h2></div>' +
      '<div class="panel"><h2>Glucides, 7 derniers jours</h2>' + barChart(vals, days.map((d) => JOURS1[parseD(d).getDay()]), '#ff6b4a') + '<p class="muted">Moyenne les jours notés : <b>' + fmt(avg, 0) + ' g</b> par jour</p></div>' +
      '<div class="panel"><h2>Estimation par photo (facultatif)</h2><p class="muted">Avec une clé gratuite Google Gemini, le bouton « Estimer avec la photo » propose les aliments et les glucides. C\'est une aide : toujours vérifier.</p><div class="sheetform" style="display:grid;gap:8px;margin-top:8px"><input id="keyIn" type="password" placeholder="' + (shared ? 'Clé déjà trouvée sur cet appareil' : 'Colle ta clé Gemini ici') + '" value="' + esc(key) + '" style="border:2px solid var(--line);border-radius:12px;padding:9px 12px;width:100%"><div class="btns"><button class="btn small teal" data-act="saveKey">Enregistrer la clé</button><a class="btn small ghost" style="text-decoration:none" href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Obtenir une clé gratuite</a></div></div></div>' +
      (window.CarnetSync ? window.CarnetSync.panel() : '') +
      '<div class="panel"><h2>Mes données</h2><p class="muted">Les données sont gardées sur cet appareil (et en ligne si tu actives la synchronisation). Fais une sauvegarde de temps en temps.</p><div class="btns" style="margin-top:8px"><button class="btn small teal" data-act="exportCsv">📄 Repas en CSV (tableur)</button><button class="btn small" data-act="exportJson">💾 Sauvegarde complète</button><button class="btn small ghost" data-act="importJson">📥 Restaurer</button></div><input type="file" id="importFile" accept="application/json,.json" hidden></div>' +
      installBtns() +
      '<div class="panel"><h2>À savoir</h2><p class="muted">Ce carnet n\'est pas un dispositif médical : il ne calcule aucune dose d\'insuline. Les glucides sont des estimations (tables moyennes, photo) à confirmer avec les emballages et ton équipe soignante. Tes mesures de glycémie en temps réel restent dans FreeStyle LibreLink.</p></div>' +
      '<button class="btn danger small" data-act="wipe" style="align-self:flex-start">🗑️ Tout effacer</button>';
  }

  /* ---------- repas : fiche d'ajout / modification ---------- */
  function openMeal(id) {
    const old = id ? S.meals.find((m) => m.id === id) : null;
    const m = old ? JSON.parse(JSON.stringify(old)) : { id: uid(), date: dkey(), time: tkey(), type: guessType(), desc: '', carbs: null, lines: [], glBefore: null, glAfter: null, note: '', photoId: null, thumb: null };
    if (!m.lines) m.lines = [];
    let full = null; let manual = !!old && old.carbs != null && (!old.lines || !old.lines.length || Math.abs(old.carbs - old.lines.reduce((s, l) => s + l.carbs, 0)) > 0.5);
    const hasKey = () => !!(LS('carnetdiab.key') || LS('speakup.key'));
    sheet('', (box) => {
      const draw = async () => {
        if (old && m.photoId && !full) { const p = await DB.get('photos', m.photoId); if (p) full = p.data; }
        const shot = full || m.thumb;
        const sum = m.lines.reduce((s, l) => s + l.carbs, 0);
        box.innerHTML = '<h2>' + (old ? 'Modifier le repas' : 'Nouveau repas') + '</h2>' +
          '<div class="photo">' + (shot ? '<img class="shot" src="' + shot + '" alt="Photo du repas">' : '<div class="ph-empty"><img src="img/present.webp" alt="">Ajoute une photo</div>') + '</div>' +
          '<div class="btns"><button class="btn small teal" data-m="cam">📷 Prendre une photo</button><button class="btn small ghost" data-m="gal">🖼️ Galerie</button>' + (shot && hasKey() ? '<button class="btn small" data-m="ai">✨ Estimer avec la photo</button>' : '') + '</div>' +
          '<input type="file" id="fCam" accept="image/*" capture="environment" hidden><input type="file" id="fGal" accept="image/*" hidden><div id="aiMsg" class="msg"></div>' +
          '<div class="seg" id="types">' + TYPES.map((t) => '<button data-type="' + t[0] + '" aria-pressed="' + (m.type === t[0]) + '">' + t[2] + ' ' + t[1] + '</button>').join('') + '</div>' +
          '<div class="g2"><label>Date<input type="date" id="fDate" value="' + m.date + '"></label><label>Heure<input type="time" id="fTime" value="' + m.time + '"></label></div>' +
          '<label>Qu\'est-ce que j\'ai mangé ?<input type="text" id="fDesc" placeholder="ex. pâtes, poulet, salade" value="' + esc(m.desc) + '"></label>' +
          '<div><b style="font-size:.86rem">Calculer les glucides</b><div class="lines" id="lines" style="margin:6px 0">' + (m.lines.length ? m.lines.map((l, i) => '<div class="line"><span>' + esc(l.name) + (l.ai ? ' ✨' : '') + ' · ' + fmt(l.grams, 0) + ' g</span><b>' + fmt(l.carbs, 0) + ' g</b><button class="x" data-del="' + i + '" aria-label="Retirer">✕</button></div>').join('') : '<p class="muted">Choisis un aliment et un poids, ou saisis directement le total.</p>') + '</div>' +
          '<div class="g3"><label>Aliment<select id="fFood"><option value="">— choisir —</option>' + FOODS.map((f) => '<option value="' + f[0] + '">' + f[2] + ' ' + f[1] + ' (' + f[3] + ' g/100 g)</option>').join('') + '</select></label><span></span></div>' +
          '<div class="g3" style="margin-top:6px"><label>Quantité<select id="fUnit"><option value="">— poids en g —</option></select></label><label style="width:96px">Grammes<input type="text" inputmode="decimal" id="fGr" placeholder="g"></label></div>' +
          '<button class="btn small teal" data-m="addLine" style="margin-top:8px">＋ Ajouter cet aliment</button></div>' +
          '<div class="tot"><span>Total glucides (g)</span><input type="text" inputmode="decimal" id="fCarbs" value="' + (m.carbs != null ? m.carbs : (m.lines.length ? Math.round(sum) : '')) + '" placeholder="–"></div>' +
          '<p class="muted">Estimation : vérifie avec l\'emballage quand tu peux.</p>' +
          '<div class="g2"><label>🩸 Glycémie avant (mg/dL)<input type="text" inputmode="numeric" id="fGb" value="' + (m.glBefore != null ? m.glBefore : '') + '" placeholder="facultatif"></label><label>🩸 2 h après (mg/dL)<input type="text" inputmode="numeric" id="fGa" value="' + (m.glAfter != null ? m.glAfter : '') + '" placeholder="facultatif"></label></div>' +
          '<label>Note<textarea id="fNote" placeholder="facultatif : sport après, stress, resto…">' + esc(m.note) + '</textarea></label>' +
          '<div class="btns"><button class="btn teal" data-m="save">Enregistrer</button><button class="btn ghost" data-m="cancel">Annuler</button>' + (old ? '<button class="btn danger" data-m="delete">Supprimer</button>' : '') + '</div>';
        wire();
      };
      const collect = () => {
        m.date = $('#fDate', box).value || dkey(); m.time = $('#fTime', box).value || tkey(); m.desc = $('#fDesc', box).value.trim(); m.note = $('#fNote', box).value.trim();
        m.glBefore = num($('#fGb', box).value); m.glAfter = num($('#fGa', box).value);
        const c = num($('#fCarbs', box).value); m.carbs = c;
      };
      const wire = () => {
        const fFood = $('#fFood', box), fUnit = $('#fUnit', box), fGr = $('#fGr', box);
        $('#types', box).onclick = (e) => { const b = e.target.closest('[data-type]'); if (!b) return; m.type = b.dataset.type; box.querySelectorAll('#types button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); };
        fFood.onchange = () => { const f = FOOD[fFood.value]; fUnit.innerHTML = '<option value="">— poids en g —</option>' + (f ? f[4].map((u) => '<option value="' + u[1] + '">' + u[0] + ' (≈ ' + u[1] + ' g)</option>').join('') : ''); fGr.value = ''; };
        fUnit.onchange = () => { if (fUnit.value) fGr.value = fUnit.value; };
        $('#fCarbs', box).oninput = () => { manual = true; };
        const onFile = async (inp) => {
          const f = inp.files && inp.files[0]; if (!f) return; collect();
          try { full = await resizeImage(f, 900, 0.82); m.thumb = await resizeImage(f, 160, 0.7); m.newPhoto = true; } catch (e) { toast('Photo illisible'); return; }
          await draw();
        };
        $('#fCam', box).onchange = (e) => onFile(e.target); $('#fGal', box).onchange = (e) => onFile(e.target);
        box.onclick = async (e) => {
          const del = e.target.closest('[data-del]'); if (del) { collect(); m.lines.splice(Number(del.dataset.del), 1); if (!manual) m.carbs = m.lines.length ? Math.round(m.lines.reduce((s, l) => s + l.carbs, 0)) : null; await draw(); return; }
          const b = e.target.closest('[data-m]'); if (!b) return;
          const a = b.dataset.m;
          if (a === 'cam') $('#fCam', box).click();
          else if (a === 'gal') $('#fGal', box).click();
          else if (a === 'cancel') closeSheet();
          else if (a === 'addLine') {
            const f = FOOD[fFood.value]; const g = num(fGr.value);
            if (!f || !g || g <= 0) { toast('Choisis un aliment et un poids'); return; }
            collect(); m.lines.push({ name: f[1], grams: g, carbs: Math.round(f[3] * g / 100 * 10) / 10 });
            if (!manual || m.carbs == null) { m.carbs = Math.round(m.lines.reduce((s, l) => s + l.carbs, 0)); manual = false; }
            await draw();
          } else if (a === 'ai') {
            const msg = $('#aiMsg', box); msg.className = 'msg'; msg.textContent = 'Analyse de la photo…'; b.disabled = true;
            try {
              const r = await estimateFromPhoto(full || m.thumb);
              collect();
              r.items.forEach((it) => m.lines.push({ name: it.name, grams: it.grams, carbs: it.carbs, ai: true }));
              if (!m.desc && r.items.length) m.desc = r.items.map((i) => i.name).slice(0, 3).join(', ');
              m.carbs = Math.round(m.lines.reduce((s, l) => s + l.carbs, 0)); manual = false;
              await draw(); const mm = $('#aiMsg', box); mm.className = 'msg ok'; mm.textContent = '✨ Estimation proposée (' + (r.comment || 'à vérifier') + '). Corrige si besoin.';
            } catch (err) { msg.className = 'msg ko'; msg.textContent = err && err.message ? err.message : 'Estimation impossible.'; b.disabled = false; }
          } else if (a === 'save') {
            collect();
            if (m.carbs == null && !m.desc && !m.thumb && !m.lines.length) { toast('Ajoute au moins une photo, un nom ou des glucides'); return; }
            try {
              if (m.newPhoto && full) { m.photoId = m.photoId || uid(); await DB.put('photos', { id: m.photoId, data: full }); }
              delete m.newPhoto;
              await DB.put('meals', m);
              const i = S.meals.findIndex((x) => x.id === m.id); if (i >= 0) S.meals[i] = m; else S.meals.push(m);
              closeSheet(); toast('Repas enregistré ✓'); render();
            } catch (err) { toast('Enregistrement impossible (stockage plein ?)'); }
          } else if (a === 'delete') {
            if (!confirm('Supprimer ce repas ?')) return;
            await DB.del('meals', m.id); if (m.photoId) await DB.del('photos', m.photoId);
            S.meals = S.meals.filter((x) => x.id !== m.id); closeSheet(); render(); toast('Repas supprimé');
          }
        };
      };
      draw();
    });
  }

  async function estimateFromPhoto(dataUrl) {
    const key = (LS('carnetdiab.key') || LS('speakup.key') || '').trim();
    if (!key) throw new Error('Ajoute ta clé Gemini dans « Plus ».');
    const MODELS = ['gemini-3.8-flash', 'gemini-flash-latest', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.1-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];
    const prompt = 'Tu aides une personne diabétique à estimer les glucides de son repas à partir de la photo. Identifie chaque aliment visible, estime sa portion en grammes (poids cuit/prêt à manger) et ses glucides en grammes. Sois prudent et réaliste. Réponds UNIQUEMENT en JSON : {"items":[{"name":"nom en français","grams":nombre,"carbs":nombre}],"comment":"une courte phrase sur la fiabilité de l\'estimation"}. Si tu ne vois aucun aliment, renvoie items vide.';
    const body = { contents: [{ role: 'user', parts: [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: dataUrl.split(',')[1] } }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 2048, responseMimeType: 'application/json' } };
    const saved = LS('carnetdiab.model'); const list = [saved, ...MODELS].filter((x, i, a) => x && a.indexOf(x) === i);
    let lastErr = null;
    for (const model of list) {
      let res;
      try { res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) }); } catch (e) { throw new Error('Pas de connexion internet.'); }
      if (res.ok) {
        const j = await res.json();
        const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
        let t = parts.filter((p) => !p.thought).map((p) => p.text || '').join('').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
        const a = t.indexOf('{'), z = t.lastIndexOf('}'); if (a >= 0 && z > a) t = t.slice(a, z + 1);
        let o; try { o = JSON.parse(t); } catch (e) { throw new Error('Réponse illisible, réessaie.'); }
        const items = (o.items || []).map((i) => ({ name: String(i.name || 'Aliment'), grams: Math.max(0, Math.round(Number(i.grams) || 0)), carbs: Math.max(0, Math.round((Number(i.carbs) || 0) * 10) / 10) })).filter((i) => i.grams > 0 || i.carbs > 0);
        if (!items.length) throw new Error('Aucun aliment reconnu sur la photo.');
        LS('carnetdiab.model', model); return { items, comment: String(o.comment || '') };
      }
      const txt = await res.text().catch(() => '');
      if (/API_KEY|api key|PERMISSION/i.test(txt)) throw new Error('Clé Gemini refusée. Vérifie-la dans « Plus ».');
      if (res.status === 429) throw new Error('Limite gratuite atteinte, réessaie dans une minute.');
      lastErr = res.status;
    }
    throw new Error('Service indisponible (' + lastErr + '). Réessaie plus tard.');
  }

  /* ---------- poids ---------- */
  function openWeight(id) {
    const old = id ? S.weights.find((w) => w.id === id) : null;
    const lw = lastWeight();
    sheet('<h2>' + (old ? 'Modifier la pesée' : 'Noter mon poids') + '</h2><label>Poids (kg)<input type="text" inputmode="decimal" id="wKg" value="' + (old ? old.kg : (lw ? lw.kg : '')) + '" placeholder="ex. 78,4"></label><div class="g2"><label>Date<input type="date" id="wDate" value="' + (old ? old.date : dkey()) + '"></label><label>Heure<input type="time" id="wTime" value="' + (old ? old.time : tkey()) + '"></label></div><label>Note<input type="text" id="wNote" placeholder="facultatif" value="' + esc(old ? old.note : '') + '"></label><div class="btns"><button class="btn teal" data-w="save">Enregistrer</button><button class="btn ghost" data-act="close">Annuler</button>' + (old ? '<button class="btn danger" data-w="del">Supprimer</button>' : '') + '</div>', (box) => {
      box.onclick = async (e) => {
        const b = e.target.closest('[data-w]'); if (!b) return;
        if (b.dataset.w === 'save') {
          const kg = num($('#wKg', box).value); if (!kg || kg < 20 || kg > 400) { toast('Poids invalide'); return; }
          const w = old ? old : { id: uid() }; w.kg = Math.round(kg * 10) / 10; w.date = $('#wDate', box).value || dkey(); w.time = $('#wTime', box).value || tkey(); w.note = $('#wNote', box).value.trim();
          await DB.put('weights', w); if (!old) S.weights.push(w); closeSheet(); render(); toast('Poids noté ✓');
        } else if (b.dataset.w === 'del') { if (!confirm('Supprimer cette pesée ?')) return; await DB.del('weights', old.id); S.weights = S.weights.filter((x) => x.id !== old.id); closeSheet(); render(); }
      };
    });
  }

  /* ---------- habitudes ---------- */
  const EMOJIS = ['🚶', '💧', '🥦', '🍬', '😴', '🏃', '🚴', '🏊', '🧘', '💊', '🍎', '🥗', '📵', '☀️', '🕌', '📖'];
  function openHabit(id) {
    const old = id ? S.habits.find((h) => h.id === id) : null; let emoji = old ? old.emoji : '⭐';
    sheet('<h2>' + (old ? 'Modifier l\'habitude' : 'Nouvelle habitude') + '</h2><label>Nom<input type="text" id="hName" placeholder="ex. Marcher après le repas" value="' + esc(old ? old.name : '') + '"></label><div><b style="font-size:.86rem">Icône</b><div class="emo" id="emo" style="margin-top:6px">' + EMOJIS.map((e) => '<button data-e="' + e + '" aria-pressed="' + (e === emoji) + '">' + e + '</button>').join('') + '</div></div><div class="btns"><button class="btn teal" data-h="save">Enregistrer</button><button class="btn ghost" data-act="close">Annuler</button>' + (old ? '<button class="btn danger" data-h="del">Supprimer</button>' : '') + '</div>', (box) => {
      box.onclick = async (e) => {
        const eb = e.target.closest('[data-e]'); if (eb) { emoji = eb.dataset.e; box.querySelectorAll('#emo button').forEach((x) => x.setAttribute('aria-pressed', String(x === eb))); return; }
        const b = e.target.closest('[data-h]'); if (!b) return;
        if (b.dataset.h === 'save') {
          const name = $('#hName', box).value.trim(); if (!name) { toast('Donne un nom'); return; }
          const h = old || { id: uid(), order: S.habits.length }; h.name = name; h.emoji = emoji; await DB.put('habits', h); if (!old) S.habits.push(h); closeSheet(); render();
        } else if (b.dataset.h === 'del') {
          if (!confirm('Supprimer cette habitude et son historique ?')) return;
          await DB.del('habits', old.id); S.habits = S.habits.filter((x) => x.id !== old.id);
          for (const k of Object.keys(S.checks)) if (k.startsWith(old.id + '|')) { delete S.checks[k]; await DB.del('checks', k); }
          closeSheet(); render();
        }
      };
    });
  }
  async function tick(id) {
    const k = id + '|' + dkey();
    if (S.checks[k]) { delete S.checks[k]; await DB.del('checks', k); } else { S.checks[k] = true; await DB.put('checks', { k }); }
    render();
  }

  /* ---------- exports ---------- */
  function exportCsv() {
    const q = (v) => { v = v == null ? '' : String(v); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const rows = [['date', 'heure', 'repas', 'description', 'glucides_g', 'glycemie_avant_mgdl', 'glycemie_2h_apres_mgdl', 'aliments', 'note']];
    S.meals.slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).forEach((m) => rows.push([m.date, m.time, (TYPE[m.type] || [])[1] || '', m.desc, m.carbs, m.glBefore, m.glAfter, (m.lines || []).map((l) => l.name + ' ' + l.grams + 'g=' + l.carbs + 'g').join(' + '), m.note]));
    downloadBlob('carnet-repas-' + dkey() + '.csv', new Blob(['\ufeff' + rows.map((r) => r.map(q).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    toast('Fichier CSV prêt');
  }
  async function exportJson() {
    const photos = await DB.all('photos');
    const data = { app: 'carnet-diabete', version: 1, date: new Date().toISOString(), meals: S.meals, weights: S.weights, habits: S.habits, checks: Object.keys(S.checks), photos };
    downloadBlob('carnet-diabete-sauvegarde-' + dkey() + '.json', new Blob([JSON.stringify(data)], { type: 'application/json' }));
    toast('Sauvegarde téléchargée');
  }
  async function importJson(file) {
    try {
      const d = JSON.parse(await file.text()); if (d.app !== 'carnet-diabete') throw 0;
      for (const m of d.meals || []) { await DB.put('meals', m); const i = S.meals.findIndex((x) => x.id === m.id); if (i >= 0) S.meals[i] = m; else S.meals.push(m); }
      for (const w of d.weights || []) { await DB.put('weights', w); const i = S.weights.findIndex((x) => x.id === w.id); if (i >= 0) S.weights[i] = w; else S.weights.push(w); }
      for (const h of d.habits || []) { await DB.put('habits', h); const i = S.habits.findIndex((x) => x.id === h.id); if (i >= 0) S.habits[i] = h; else S.habits.push(h); }
      for (const k of d.checks || []) { S.checks[k] = true; await DB.put('checks', { k }); }
      for (const p of d.photos || []) await DB.put('photos', p);
      S.habits.sort((a, b) => a.order - b.order); render(); toast('Sauvegarde restaurée ✓');
    } catch (e) { toast('Fichier non reconnu'); }
  }
  async function wipe() {
    if (!confirm('Tout effacer (repas, poids, habitudes) ? Si la synchronisation est active, cela efface aussi sur tes autres appareils. Cette action est définitive.')) return;
    if (window.CarnetSync) await window.CarnetSync.beforeWipe();
    for (const s of STORES) await DB.clear(s);
    S.meals = []; S.weights = []; S.habits = []; S.checks = {}; LS('carnetdiab.init', '1'); render(); toast('Données effacées');
  }

  /* ---------- événements ---------- */
  document.addEventListener('click', (e) => {
    const tb = e.target.closest('[data-tab]'); if (tb) { S.tab = tb.dataset.tab; render(); window.scrollTo(0, 0); return; }
    const b = e.target.closest('[data-act]'); if (!b) return;
    const a = b.dataset.act, id = b.dataset.id;
    if (a === 'close') closeSheet();
    else if (a === 'install') install();
    else if (a === 'share') share();
    else if (a === 'newMeal') openMeal();
    else if (a === 'editMeal') openMeal(id);
    else if (a === 'newWeight') openWeight();
    else if (a === 'editWeight') openWeight(id);
    else if (a === 'newHabit') openHabit();
    else if (a === 'editHabit') openHabit(id);
    else if (a === 'tick') tick(id);
    else if (a === 'exportCsv') exportCsv();
    else if (a === 'exportJson') exportJson();
    else if (a === 'importJson') $('#importFile').click();
    else if (a === 'saveKey') { const v = $('#keyIn').value.trim(); LS('carnetdiab.key', v || null); toast(v ? 'Clé enregistrée' : 'Clé retirée'); }
    else if (a === 'wipe') wipe();
    else if (a.startsWith('sync') && window.CarnetSync) window.CarnetSync.act(a);
  });
  document.addEventListener('change', (e) => { if (e.target.id === 'importFile' && e.target.files[0]) { importJson(e.target.files[0]); e.target.value = ''; } });

  if ('serviceWorker' in navigator) window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
  const ready = load().then(render);
  window.__carnet = { S, DB, render, esc, ready }; // utile pour les tests
})();
