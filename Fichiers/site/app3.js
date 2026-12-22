/* =========================================================
   Bibliothèque musicale : morceaux de ton appareil, commandés à la main
   - curseur = point entre le pouce et l'index ; la zone utile est le centre de l'image,
     agrandie à tout l'écran : pas besoin d'aller au bord de la caméra
   - 🤏 pincer puis relâcher = cliquer ; 🤏 pincer et glisser = faire défiler la liste
   - gestes : ✌ (V) ouvre / ferme, ✊ (poing) pause / lecture, 👋 balayer = suivant / précédent,
     🤏 pincer et monter / descendre (bibliothèque fermée) = volume
   ========================================================= */
let musicOn = false, tracks = [], curTrack = -1, musicLoaded = '';
const player = new Audio(); player.preload = 'auto'; player.volume = 0.7;
const cursorEl = document.getElementById('handCursor');
const REACH = { x0: 0.18, x1: 0.82, y0: 0.10, y1: 0.70 };   // part de l'image qui couvre tout l'écran
const PINCH_ON = 0.30, PINCH_OFF = 0.45;    // écart pouce-index rapporté à la taille de la main
const TAP_MOVE = 40;                        // px : au-delà, le pincement devient un glissement
const DWELL_MS = 1100;                      // gros boutons seulement : rester dessus = cliquer
const CUR_F = { x: new OneEuro(1.0, 0.004), y: new OneEuro(1.0, 0.004) };
let hoverEl = null, hoverT0 = 0, dwellDone = false, lastClick = 0, dwellBlock = null;
let pinch = null, pinchEndT = 0, inertia = 0;
let gest = { kind: null, t0: 0, fired: false }, gestHand = null, swipeHist = [], lastSwipe = 0, toastTimer = 0;

const mEl = id => document.getElementById(id);
const panelOpen = () => mEl('musicPanel').style.display === 'flex';
function trackName(n) { return n.replace(/\.(mp3|m4a|wav|ogg|flac|aac|opus)$/i, ''); }
function fmtTime(t) { t = Math.max(0, Math.floor(t || 0)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); }

function toast(t, ms) {
  const el = mEl('musicToast'); el.textContent = t; el.classList.add('on');
  el.classList.toggle('long', t.length > 40);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), ms || 1100);
}

function trackLook(name) {
  let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  const words = name.replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(w => /\p{L}/u.test(w));
  const ini = ((words[0] || '?')[0] + ((words[1] || '')[0] || '')).toUpperCase();
  return { ini, bg: `linear-gradient(135deg, hsl(${hue} 70% 55%), hsl(${(hue + 50) % 360} 65% 38%))` };
}

function renderTracks() {
  const box = mEl('trackList'); box.innerHTML = '';
  mEl('mCount').textContent = tracks.length ? `${tracks.length} morceaux` : '';
  if (!tracks.length) {
    box.innerHTML = '<div style="grid-column:1/-1;color:var(--muted);font-size:15px;padding:8px;line-height:1.5">Aucun morceau pour l’instant.<br>' +
      (MUSIC_LOCALS.length ? 'Mets tes morceaux dans le dossier <b>Musique</b> du pack puis actualise la page, ou ' : '') +
      'choisis un dossier ou des fichiers avec la souris (ils restent sur ton appareil).</div>';
    return;
  }
  tracks.forEach((t, i) => {
    const b = document.createElement('button');
    const look = trackLook(t.nom);
    b.className = 'trk hand' + (i === curTrack ? ' playing' : '');
    const ico = document.createElement('span'); ico.className = 'ico'; ico.style.background = look.bg;
    ico.textContent = i === curTrack ? (player.paused ? '⏸' : '♫') : look.ini;
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = t.nom;
    b.append(ico, nm);
    b.onclick = () => (i === curTrack ? togglePlay() : playTrack(i));
    box.appendChild(b);
  });
}

function updateNow(extra) {
  const t = tracks[curTrack];
  const txt = t ? (player.paused ? '⏸ ' : '▶ ') + t.nom : (tracks.length ? `${tracks.length} morceaux — pince un morceau pour l’écouter` : 'Aucun morceau');
  mEl('nowPlaying').textContent = extra || txt;
  mEl('miniTitle').textContent = extra || txt;
  const ico = mEl('trackList').children[curTrack] && mEl('trackList').children[curTrack].querySelector('.ico');
  if (ico) ico.textContent = player.paused ? '⏸' : '♫';
}

// musique : la liste du dossier « Musique » du pack arrive toute seule
const MUSIC_LOCALS = IS_MOBILE ? [] : [''];
async function loadServerMusic() {
  for (const base of MUSIC_LOCALS) {
    try {
      const c = new AbortController(); const tm = setTimeout(() => c.abort(), 3000);
      const r = await fetch(base + '/musiques', { cache: 'no-store', signal: c.signal }); clearTimeout(tm);
      if (!r.ok) continue;
      const list = await r.json();
      if (!list.length) continue;
      tracks = list.map(t => ({ nom: trackName(t.nom), src: base + '/musique/' + t.chemin.split('/').map(encodeURIComponent).join('/'), remote: true }));
      musicLoaded = 'pc'; curTrack = -1;
      renderTracks(); updateNow();
      return true;
    } catch (e) {}
  }
  return false;
}

function setLocalFiles(files) {
  const audio = files.filter(f => /\.(mp3|m4a|wav|ogg|flac|aac|opus)$/i.test(f.name) || (f.type || '').startsWith('audio/'));
  audio.sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true, sensitivity: 'base' }));
  tracks.forEach(t => { if (t.blobUrl) URL.revokeObjectURL(t.blobUrl); });
  tracks = audio.map(f => ({ nom: trackName(f.name), file: f }));
  curTrack = -1; musicLoaded = 'local';
  renderTracks();
  updateNow(tracks.length ? null : 'Aucun fichier audio trouvé');
}

async function pickDir() {
  if (!window.showDirectoryPicker) { mEl('mFileInput').click(); return; }
  try {
    const dir = await window.showDirectoryPicker({ id: 'musique', mode: 'read' });
    const files = [];
    const walk = async (d, depth) => {
      for await (const entry of d.values()) {
        if (entry.kind === 'file') files.push(await entry.getFile());
        else if (depth < 3) await walk(entry, depth + 1);
      }
    };
    await walk(dir, 0);
    setLocalFiles(files);
  } catch (e) { if (e.name !== 'AbortError') updateNow('Dossier illisible : ' + e.message); }
}

let playToken = 0;
async function playTrack(i) {
  if (!tracks.length) return;
  curTrack = (i + tracks.length) % tracks.length;
  const t = tracks[curTrack], token = ++playToken;
  renderTracks();
  const el = mEl('trackList').children[curTrack];
  if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  try {
    if (t.file) { if (!t.blobUrl) t.blobUrl = URL.createObjectURL(t.file); }
    else if (t.remote && !t.blobUrl) {
      // fichier de ton PC : récupéré puis joué ici (évite les blocages entre site en ligne et PC)
      updateNow('Chargement… ' + t.nom);
      const url = URL.createObjectURL(await (await fetch(t.src)).blob());
      if (t.blobUrl) URL.revokeObjectURL(url); else t.blobUrl = url;
    }
    if (token !== playToken) return;          // un autre morceau a été choisi entre-temps
    player.src = t.blobUrl;
    await player.play();
  } catch (e) { if (token === playToken) updateNow('Lecture impossible : ' + e.message); return; }
  updateNow();
}

function togglePlay() {
  if (curTrack < 0) return playTrack(0);
  if (player.paused) player.play().catch(() => {}); else player.pause();
}
function setVolume(v, show = true) {
  player.volume = Math.max(0, Math.min(1, v));
  if (show) toast((player.volume < 0.02 ? '🔇' : player.volume < 0.5 ? '🔉' : '🔊') + ' ' + Math.round(player.volume * 100) + ' %');
}
function seekTo(f) { if (player.duration) player.currentTime = Math.max(0, Math.min(0.999, f)) * player.duration; }

player.addEventListener('ended', () => playTrack(curTrack + 1));
player.addEventListener('play', () => { updateNow(); updateMini(); });
player.addEventListener('pause', () => { updateNow(); updateMini(); });
player.addEventListener('timeupdate', () => {
  const f = player.duration ? player.currentTime / player.duration * 100 : 0;
  mEl('mProgress').firstElementChild.style.width = f + '%';
  mEl('miniProg').firstElementChild.style.width = f + '%';
  mEl('mProgress').lastElementChild.textContent = player.duration ? `${fmtTime(player.currentTime)} / ${fmtTime(player.duration)}` : '';
});

function openMusic(open) {
  mEl('musicPanel').style.display = open ? 'flex' : 'none';
  pinch = null; inertia = 0; setHover(null);
  updateMini();
  if (open && !tracks.length) { renderTracks(); loadServerMusic(); }
}
// mini-lecteur : visible en mode musique, et en fond tant qu'un morceau joue
function updateMini() {
  const show = !panelOpen() && !menuOpen && (musicOn || (!player.paused && tracks.length > 0));
  mEl('miniPlayer').style.display = show ? 'flex' : 'none';
  mEl('miniHelp').textContent = musicOn ? '✊ pause · 👋 balaie = suivant · 🤏↕ volume · 1-5 doigts = modes'
    : 'En fond · ✌ puis 🎵 Musique pour la piloter à la main';
}

/* =========================================================
   Gestes : un seul système pour tout le site
   ✌ V = choisir un mode · ✊ poing = action principale · 👌 = valider
   👋 balayer = naviguer · 🤏 pincer = réglage précis (curseur)
   Un seul mode reçoit les gestes à la fois : un geste ne déclenche jamais deux choses.
   ========================================================= */
const GESTE_ICON = { v: '✌', poing: '✊', ok: '👌', ouverte: '👋', pince: '🤏', index: '☝', autre: '✋' };
const HOLD = { v: 800, poing: 600, ok: 500, okoeil: 3000 };      // temps à tenir chaque geste
GESTE_ICON.okoeil = '👁';
const MODES = [
  { id: 'musique', icon: '🎵', nom: 'Musique', aide: '🤏 choisir · ✊ pause · 👋 suivant' },
  { id: 'piano',   icon: '🎹', nom: 'Piano',   aide: 'joue avec le bout des doigts' },
  { id: 'dessin',  icon: '🎨', nom: 'Dessin',  aide: '☝ index tendu = crayon · 👋 couleur · ✊ efface' },
  { id: 'effets',  icon: '🪄', nom: 'Filtres', aide: '👌 sur l\'œil 3 s = puzzle · ✊ cacher le visage · 👋 arrière-plan' },
  { id: 'aucun',   icon: '🚫', nom: 'Aucun',   aide: 'les gestes ne font rien' },
];
const MODE_BTN = { musique: ['btnMusic', '🎵 Musique'], piano: ['btnPiano', '🎹 Piano'], dessin: ['btnDraw', '🎨 Dessin'], effets: ['btnEffects', '🪄 Filtres'] };
let drawOn = false, fxOn = false, eyeHold = null;
let mode = 'aucun', menuOpen = false, menuIdx = 0, menuHadPanel = false;
let poseNow = null, poseRun = 0, poseStable = null;     // geste vu, images de suite, geste confirmé
let lastBadge = '';

function handPose(p) {
  const d = (a, b) => Math.hypot((p[a].x - p[b].x) * W, (p[a].y - p[b].y) * H);
  const ext = (t, j) => d(t, 0) > d(j, 0) * 1.12;
  // poing : les 4 bouts de doigts repliés jusqu'à la paume
  if ([[8, 5], [12, 9], [16, 13], [20, 17]].every(([t, m]) => d(t, 0) < d(m, 0) * 1.12)) return 'poing';
  // pouce contre index : 👌 si les 3 autres doigts sont bien tendus, sinon 🤏
  const touch = d(4, 8) / (d(0, 9) || 1) < PINCH_ON && d(8, 0) > d(5, 0) * 1.15;
  if (touch) return (ext(12, 10) && ext(16, 14) && ext(20, 18)) ? 'ok' : 'pince';
  const up = [ext(8, 6), ext(12, 10), ext(16, 14), ext(20, 18)];
  if (up[0] && up[1] && !up[2] && !up[3]) return 'v';
  if (up[0] && !up[1] && !up[2] && !up[3]) return 'index';
  if (up.every(Boolean)) return 'ouverte';
  return 'autre';
}

// nombre de doigts levés (pouce compris) : 1 à 5 tenus sans bouger = changer de mode
const COUNT_MS = 2500, COUNT_MOVE = 0.07;
let cnt = { n: 0, t0: 0, x: 0, y: 0, fired: false, cand: 0, candRun: 0, id: null };
// seule ta main DROITE compte les doigts (&main=gauche pour la gauche).
// L'image analysée n'est pas en miroir : MediaPipe appelle donc « Left » ta vraie main droite.
const COUNT_LABEL = new URLSearchParams(location.search).get('main') === 'gauche' ? 'Right' : 'Left';
function countHand(now) {
  let best = null, bestSize = 0;
  handLms.forEach(h => {
    if (h.label !== COUNT_LABEL || now - h.seen > HAND_HOLD_MS) return;
    const size = Math.hypot((h.pts[0].x - h.pts[9].x) * W, (h.pts[0].y - h.pts[9].y) * H);
    if (size > bestSize) { bestSize = size; best = h; }
  });
  return best;
}
function fingerCount(p) {
  const d = (a, b) => Math.hypot((p[a].x - p[b].x) * W, (p[a].y - p[b].y) * H);
  const ext = (t, j) => d(t, 0) > d(j, 0) * 1.12;
  const thumb = d(4, 9) > d(0, 9) * 0.62 && d(4, 0) > d(3, 0) * 1.05;
  return [ext(8, 6), ext(12, 10), ext(16, 14), ext(20, 18), thumb].filter(Boolean).length;
}
function countStep(raw, s, now) {
  if (s.id !== cnt.id) { cnt.id = s.id; cnt.n = -1; }
  let n = ['poing', 'ok', 'pince', 'okoeil'].includes(raw) ? 0 : fingerCount(s.pts);
  // une image ratée ne remet pas le compteur à zéro : il faut 3 images de suite avec un autre nombre
  if (n !== cnt.n) {
    cnt.candRun = n === cnt.cand ? cnt.candRun + 1 : 1; cnt.cand = n;
    if (cnt.candRun < 3) n = cnt.n;
  } else cnt.candRun = 0;
  const x = s.pts[9].x, y = s.pts[9].y;
  if (n !== cnt.n || Math.hypot(x - cnt.x, y - cnt.y) > COUNT_MOVE) { cnt.n = n; cnt.t0 = now; cnt.x = x; cnt.y = y; cnt.fired = false; }
  if (cnt.n < 1 || cnt.fired || menuOpen) return 0;
  const target = MODES[cnt.n - 1];
  if (target.id === mode) return 0;                     // déjà dans ce mode : rien à faire
  const p = Math.min(1, (now - cnt.t0) / COUNT_MS);
  if (p > 0.12) {                                       // anneau + chiffre + icône à côté de la main
    const r = Math.hypot((s.pts[0].x - s.pts[9].x) * W, (s.pts[0].y - s.pts[9].y) * H) * 0.9;
    const cx = x * W, cy = y * H;
    ctx.save(); ctx.lineWidth = Math.max(5, r * 0.1); ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,.3)'; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#a78bfa'; ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2); ctx.stroke();
    ctx.translate(cx, cy); ctx.scale(-1, 1);            // l'image est en miroir : on remet le texte à l'endroit
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 8;
    ctx.font = `800 ${Math.round(r * 0.55)}px system-ui, sans-serif`; ctx.fillText(cnt.n + ' ' + target.icon, 0, 0);
    ctx.font = `700 ${Math.round(r * 0.22)}px system-ui, sans-serif`; ctx.fillText(target.nom, 0, r * 0.5);
    ctx.restore();
  }
  if (p >= 1) { cnt.fired = true; gest.fired = true; chooseMode(target.id); }
  return p;
}

// qui écoute quel geste, selon le mode actif (le ✌ ne sert plus au menu : 2 doigts = mode 2)
const holdWanted = k => (k === 'ok' && menuOpen)
  || (k === 'poing' && !menuOpen && (musicOn || drawOn || fxOn))
  || (k === 'okoeil' && fxOn && !menuOpen && puzzleAmount(performance.now()) === 0);
const swipeWanted = () => menuOpen || drawOn || fxOn || (musicOn && !panelOpen());

function onHold(k) {
  if (k === 'ok' && menuOpen) { chooseMode(MODES[menuIdx].id); return; }
  if (k === 'okoeil' && fxOn) { startPuzzle(); return; }
  if (k === 'poing' && drawOn) { clearDrawing(); toast('🗑 Dessin effacé'); return; }
  if (k === 'poing' && fxOn) { setFaceHide(faceHide + 1); toast(['🙂 Visage visible', '🫥 Flou télé', '▬ Barre noire'][faceHide]); return; }
  if (k === 'poing' && musicOn) {
    if (!tracks.length) { openMusic(true); return; }
    const wasPaused = player.paused || curTrack < 0;
    togglePlay(); toast(wasPaused ? '▶ Lecture' : '⏸ Pause');
  }
}
function onSwipe(dir) {
  if (menuOpen) { menuIdx = (menuIdx + dir + MODES.length) % MODES.length; renderMenu(); return; }
  if (drawOn) { setColor(drawColor + dir); toast('🎨 ' + COLORS[drawColor].nom); return; }
  if (fxOn) { const d = setDecor(decorIdx + dir); toast(d.icon + ' ' + (decorIdx ? d.nom : 'Arrière-plan normal')); return; }
  if (musicOn) {
    if (!tracks.length) { loadServerMusic(); toast('🎵 Recherche de ta musique…'); return; }
    playTrack(curTrack + dir);
    const nom = tracks[curTrack] ? tracks[curTrack].nom : '';
    toast((dir > 0 ? '⏭ ' : '⏮ ') + (nom.length > 38 ? nom.slice(0, 36) + '…' : nom));
  }
}
// 👌 sur l'œil : le rond formé par le pouce et l'index entoure un œil
function okOnEye(p) {
  if (!lastEyes || performance.now() - lastEyes.t > 1500) return null;
  let x = 0, y = 0; [2, 3, 4, 5, 6, 7, 8].forEach(i => { x += p[i].x; y += p[i].y; });
  x = x / 7 * W; y = y / 7 * H;
  const e = [lastEyes.a, lastEyes.b].find(e => Math.hypot(e.x - x, e.y - y) < lastEyes.iod * 0.6);
  return e ? { x: e.x, y: e.y, r: lastEyes.iod * 0.45 } : null;
}

function gestureStep(s, now) {
  // autre main (ou main retrouvée ailleurs) : on repart de zéro
  if (s.id !== gestHand) { gestHand = s.id; poseNow = null; poseRun = 0; poseStable = null; gest = { kind: null, t0: now, fired: false }; swipeHist = []; }
  let raw = handPose(s.pts);
  eyeHold = null;
  if (raw === 'ok' && fxOn) { const e = okOnEye(s.pts); if (e) { raw = 'okoeil'; eyeHold = e; } }
  poseRun = raw === poseNow ? poseRun + 1 : 1; poseNow = raw;
  if (poseRun >= 2 && raw !== poseStable) { poseStable = raw; gest = { kind: raw, t0: now, fired: false }; }
  // pendant un pincement (et juste après), le curseur a la main : aucun autre geste ; pareil dans le coin de la bascule OBS
  if (pinch || now - pinchEndT < 400 || swInCorner) { gest.t0 = now; swipeHist = []; cnt.t0 = now; return 0; }
  const rh = countHand(now);
  let p = rh ? countStep(rh === s ? raw : handPose(rh.pts), rh, now) : (cnt.n = -1, 0);
  const need = HOLD[gest.kind];
  if (need && !gest.fired && holdWanted(gest.kind)) {
    p = Math.max(p, Math.min(1, (now - gest.t0) / need));
    if (gest.kind === 'okoeil' && eyeHold) {          // anneau qui se remplit autour de l'œil
      ctx.save(); ctx.lineWidth = Math.max(4, eyeHold.r * 0.12); ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.beginPath(); ctx.arc(eyeHold.x, eyeHold.y, eyeHold.r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#22d3ee'; ctx.beginPath(); ctx.arc(eyeHold.x, eyeHold.y, eyeHold.r, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    const ph = Math.min(1, (now - gest.t0) / need);
    if (ph >= 1) { gest.fired = true; onHold(gest.kind); }
  }
  if (!swipeWanted()) { swipeHist = []; return p; }
  swipeHist.push({ x: 1 - s.pts[9].x, y: s.pts[9].y, t: now, open: raw === 'ouverte' });
  swipeHist = swipeHist.filter(q => now - q.t < 350);
  if (now - lastSwipe < 1000 || swipeHist.length < 3) return p;
  const a = swipeHist[0], b = swipeHist[swipeHist.length - 1], dx = b.x - a.x, dy = b.y - a.y;
  const openShare = swipeHist.filter(q => q.open).length / swipeHist.length;
  let maxStep = 0;
  for (let i = 1; i < swipeHist.length; i++) maxStep = Math.max(maxStep, Math.abs(swipeHist[i].x - swipeHist[i - 1].x));
  const smooth = maxStep < Math.abs(dx) * 0.85;         // vrai mouvement continu, pas un saut d'une image à l'autre
  if (Math.abs(dx) > 0.22 && Math.abs(dy) < Math.abs(dx) * 0.6 && openShare >= 0.5 && smooth) {
    lastSwipe = now; swipeHist = [];
    onSwipe(dx > 0 ? 1 : -1);
  }
  return p;
}

/* ---------- modes ---------- */
function setMode(m) {
  mode = m; pianoOn = m === 'piano'; musicOn = m === 'musique'; drawOn = m === 'dessin'; fxOn = m === 'effets';
  if (pianoOn) initAudio();
  for (const id in MODE_BTN) $(MODE_BTN[id][0]).textContent = MODE_BTN[id][1] + ' : ' + (mode === id ? 'oui' : 'non');
  showDrawing(drawOn);
  if (menuOpen) { menuOpen = false; mEl('modeMenu').style.display = 'none'; }
  openMusic(musicOn);
  updateChips(); lastBadge = '';
}
function chooseMode(id) {
  const m = MODES.find(x => x.id === id);
  setMode(id); toast(m.icon + ' ' + m.nom);
}
function renderMenu() {
  const box = mEl('mmCards'); box.innerHTML = '';
  MODES.forEach((m, i) => {
    const b = document.createElement('button');
    b.className = 'mcard hand' + (i === menuIdx ? ' sel' : '') + (m.id === mode ? ' cur' : '');
    b.innerHTML = `<span class="mi">${m.icon}</span><b>${m.nom}</b><small>${m.aide}</small>`;
    b.onclick = () => chooseMode(m.id);
    box.appendChild(b);
  });
}
function openMenu() {
  menuOpen = true; menuHadPanel = panelOpen();
  mEl('musicPanel').style.display = 'none';
  menuIdx = Math.max(0, MODES.findIndex(m => m.id === mode));
  renderMenu(); mEl('modeMenu').style.display = 'flex';
  pinch = null; setHover(null); updateMini(); lastBadge = '';
}
function closeMenu(restore) {
  menuOpen = false; mEl('modeMenu').style.display = 'none';
  if (restore && menuHadPanel && musicOn) mEl('musicPanel').style.display = 'flex';
  setHover(null); updateMini(); lastBadge = '';
}

// indicateur : quel mode écoute tes gestes, et quel geste est reconnu
function showBadge(pose, p) {
  const m = menuOpen ? { icon: '🧭', nom: 'Choix du mode' } : MODES.find(x => x.id === mode);
  const g = pose ? GESTE_ICON[pose] : '';
  const key = m.nom + g + Math.round(p * 10);
  if (key === lastBadge) return;
  lastBadge = key;
  mEl('mbMode').textContent = `${m.icon} ${mode === 'aucun' && !menuOpen ? 'Aucun mode' : m.nom}`;
  mEl('mbHelp').textContent = menuOpen ? '👋 choisir · 👌 valider' : '1 à 5 doigts tenus 2 s = changer de mode';
  mEl('mbGest').textContent = g;
  mEl('mbGest').style.setProperty('--p', p);
  mEl('mbGest').classList.toggle('holding', p > 0);
}

/* ---------- curseur, pincement, glissement ---------- */
function mainHand(now) {
  let best = null, bestSize = 0;
  handLms.forEach(h => {
    if (now - h.seen > HAND_HOLD_MS) return;      // tolère un PC qui détecte la main moins souvent
    const size = Math.hypot((h.pts[0].x - h.pts[9].x) * W, (h.pts[0].y - h.pts[9].y) * H);
    if (size > bestSize) { bestSize = size; best = h; }
  });
  return best;
}

function handControl(now) {
  const list = mEl('trackList');
  if (inertia && panelOpen()) { list.scrollTop += inertia; inertia *= 0.92; if (Math.abs(inertia) < 0.4) inertia = 0; }
  const s = running ? mainHand(now) : null;
  if (!s) { cursorEl.style.display = 'none'; setHover(null); if (pinch) endPinch(now, false); penUp(); poseNow = null; poseRun = 0; poseStable = null; showBadge(null, 0); return; }
  const holdP = gestureStep(s, now);
  showBadge(poseStable, holdP);
  // le curseur n'existe que pour le mode qui en a besoin (musique) et pour le menu des modes
  if (!drawOn || menuOpen) penUp();
  if (!musicOn && !menuOpen && !drawOn) { cursorEl.style.display = 'none'; setHover(null); if (pinch) endPinch(now, false); return; }
  // point de pincement (milieu pouce-index) : il ne bouge pas quand tu pinces
  const t = now / 1000;
  const drawing = drawOn && !menuOpen;
  // en dessin, le curseur est le bout de l'index (le crayon) ; ailleurs, le point entre pouce et index
  const px = drawing ? 1 - s.pts[8].x : 1 - (s.pts[4].x + s.pts[8].x) / 2, py = drawing ? s.pts[8].y : (s.pts[4].y + s.pts[8].y) / 2;     // image en miroir
  const nx = Math.min(1, Math.max(0, (px - REACH.x0) / (REACH.x1 - REACH.x0)));
  const ny = Math.min(1, Math.max(0, (py - REACH.y0) / (REACH.y1 - REACH.y0)));
  const x = CUR_F.x.filter(nx * innerWidth, t), y = CUR_F.y.filter(ny * innerHeight, t);
  cursorEl.style.display = 'block'; cursorEl.style.left = x + 'px'; cursorEl.style.top = y + 'px';

  const P = i => ({ x: s.pts[i].x * W, y: s.pts[i].y * H });
  const size = Math.hypot(P(0).x - P(9).x, P(0).y - P(9).y) || 1;
  const ratio = Math.hypot(P(4).x - P(8).x, P(4).y - P(8).y) / size;
  const target = pinch ? pinch.target : (document.elementsFromPoint(x, y).find(e => e.classList && e.classList.contains('hand')) || null);
  if (!pinch) setHover(target, now);

  // un poing rapproche aussi le pouce de l'index : on ne compte un pincement que si l'index n'est pas replié
  const indexOut = Math.hypot(P(8).x - P(0).x, P(8).y - P(0).y) > Math.hypot(P(5).x - P(0).x, P(5).y - P(0).y) * 1.15;
  // dans le menu, 👌 sert à valider : ce n'est pas un pincement
  const okReserved = menuOpen && poseNow === 'ok';
  if (drawing) { if (swInCorner) penUp(); else penStep(x, y, now, target); }     // pas de trait dans le coin de la bascule OBS
  else if (!pinch && ratio < PINCH_ON && indexOut && !okReserved && !swInCorner) startPinch(x, y, target, now);
  else if (pinch && ratio > PINCH_OFF) endPinch(now, true);
  else if (pinch) movePinch(x, y, now);

  cursorEl.style.borderColor = drawing ? COLORS[drawColor].c : '';
  cursorEl.style.background = drawing && penDown ? COLORS[drawColor].c : '';
  cursorEl.classList.toggle('pinch', !!pinch && !pinch.moving);
  cursorEl.classList.toggle('drag', !!pinch && pinch.moving);
  // rester sur un gros bouton = cliquer (pas sur les morceaux, pour éviter les clics par erreur)
  // après un clic « en restant dessus », il faut d'abord bouger : sinon le bouton qui apparaît à la même place serait cliqué aussi
  if (dwellBlock && Math.hypot(x - dwellBlock.x, y - dwellBlock.y) > 60) dwellBlock = null;
  let p = 0;
  if (!pinch && !penDown && !dwellBlock && !swInCorner && hoverEl && hoverEl.classList.contains('dwell') && !dwellDone) {
    p = Math.min(1, (now - hoverT0) / DWELL_MS);
    if (p >= 1) { dwellDone = true; dwellBlock = { x, y }; clickHand(hoverEl, now); }
  }
  cursorEl.style.setProperty('--p', p);
}

function startPinch(x, y, target, now) {
  const list = mEl('trackList'), lr = list.getBoundingClientRect();
  const inList = panelOpen() && x > lr.left && x < lr.right && y > lr.top && y < lr.bottom;
  let mode = 'tap';
  if (target && target.id === 'mProgress') mode = 'seek';
  else if (inList) mode = 'list';
  else if (!target && !panelOpen() && musicOn && !menuOpen && curTrack >= 0) mode = 'volume';
  pinch = { x0: x, y0: y, lastY: y, lastT: now, v: 0, target, mode, moving: false, scroll0: list.scrollTop, vol0: player.volume };
  inertia = 0;
  if (mode === 'seek') seekAt(x);
}

function movePinch(x, y, now) {
  const moved = Math.hypot(x - pinch.x0, y - pinch.y0);
  if (!pinch.moving && moved > (pinch.mode === 'tap' ? TAP_MOVE * 2 : TAP_MOVE)) { pinch.moving = true; setHover(null); }   // trop bougé : pas de clic
  if (pinch.mode === 'list' && pinch.moving) {
    const list = mEl('trackList');
    list.scrollTop = pinch.scroll0 - (y - pinch.y0) * 1.5;        // comme sur un téléphone : la liste suit la main
    const dt = Math.max(1, now - pinch.lastT);
    pinch.v = pinch.v * 0.6 + (-(y - pinch.lastY) * 1.5 / dt * 16) * 0.4;
  }
  if (pinch.mode === 'volume' && pinch.moving) setVolume(pinch.vol0 - (y - pinch.y0) / (innerHeight * 0.45));
  if (pinch.mode === 'seek') seekAt(x);
  pinch.lastY = y; pinch.lastT = now;
}

function endPinch(now, released) {
  const p = pinch; pinch = null; pinchEndT = now;
  if (!p || !released) return;
  if (!p.moving && p.target && p.mode !== 'seek') clickHand(p.target, now);
  if (p.mode === 'list' && p.moving) inertia = Math.max(-60, Math.min(60, p.v));
}

function seekAt(x) {
  const r = mEl('mProgress').getBoundingClientRect();
  seekTo((x - r.left) / r.width);
}

function setHover(el, now) {
  if (el === hoverEl) return;
  if (hoverEl) hoverEl.classList.remove('hover');
  hoverEl = el; hoverT0 = now || 0; dwellDone = false;
  if (el) el.classList.add('hover');
}
function clickHand(el, now) {
  if (now - lastClick < 350) return;      // pas de double clic involontaire
  lastClick = now; dwellDone = true;
  el.click();
}

/* =========================================================
   Dessin : ☝ index tendu = crayon posé, main ouverte = crayon levé, 👋 = couleur, ✊ = tout effacer ; souris et doigt aussi
   ========================================================= */
const COLORS = [
  { nom: 'Rouge', c: '#ff4d6d' }, { nom: 'Orange', c: '#ffa23a' }, { nom: 'Jaune', c: '#ffe14d' },
  { nom: 'Vert', c: '#4ade80' }, { nom: 'Bleu', c: '#38bdf8' }, { nom: 'Violet', c: '#a78bfa' }, { nom: 'Blanc', c: '#ffffff' },
];
const drawCv = document.getElementById('drawCv'), dctx = drawCv.getContext('2d');
let drawColor = 0, strokes = [], curStroke = null;

function sizeDrawing() {
  const dpr = devicePixelRatio || 1, w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr);
  if (drawCv.width !== w || drawCv.height !== h) { drawCv.width = w; drawCv.height = h; redraw(); }
}
function strokeWidth() { return Math.max(6, Math.min(innerWidth, innerHeight) * 0.012); }
function paint(st) {
  const pts = st.pts; if (!pts.length) return;
  dctx.strokeStyle = st.c; dctx.fillStyle = st.c; dctx.lineWidth = st.w; dctx.lineCap = 'round'; dctx.lineJoin = 'round';
  dctx.shadowColor = st.c; dctx.shadowBlur = st.w * 0.8;
  if (pts.length === 1) { dctx.beginPath(); dctx.arc(pts[0].x, pts[0].y, st.w / 2, 0, Math.PI * 2); dctx.fill(); return; }
  dctx.beginPath(); dctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) { const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2; dctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my); }
  dctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y); dctx.stroke();
}
function redraw() {
  const dpr = devicePixelRatio || 1;
  dctx.setTransform(1, 0, 0, 1, 0, 0); dctx.clearRect(0, 0, drawCv.width, drawCv.height);
  dctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  strokes.forEach(paint); if (curStroke) paint(curStroke);
}
function beginStroke(x, y) { curStroke = { c: COLORS[drawColor].c, w: strokeWidth(), pts: [{ x, y }] }; redraw(); }
function strokeTo(x, y) {
  if (!curStroke) return beginStroke(x, y);
  const l = curStroke.pts[curStroke.pts.length - 1];
  if (Math.hypot(x - l.x, y - l.y) < 2) return;
  curStroke.pts.push({ x, y }); redraw();
}
function endStroke() { if (curStroke) strokes.push(curStroke); curStroke = null; redraw(); }
// crayon : posé quand ☝ l'index est tendu seul (2 images de suite), levé dès que la main change (3 images, pour ne pas couper le trait)
let penDown = false, penOnRun = 0, penOffRun = 0;
function penStep(x, y, now, target) {
  const idx = poseNow === 'index';
  penOnRun = idx ? penOnRun + 1 : 0; penOffRun = idx ? 0 : penOffRun + 1;
  if (!penDown && penOnRun >= 2 && !target) { penDown = true; beginStroke(x, y); }
  else if (penDown && penOffRun >= 3) penUp();
  else if (penDown) strokeTo(x, y);
}
function penUp() { if (penDown) { penDown = false; endStroke(); } penOnRun = 0; }
function clearDrawing() { strokes = []; curStroke = null; redraw(); }
function setColor(i) {
  drawColor = (i + COLORS.length) % COLORS.length;
  document.querySelectorAll('#drawCols .pcol').forEach((b, k) => b.classList.toggle('sel', k === drawColor));
}
function showDrawing(on) {
  drawCv.style.display = on ? 'block' : 'none';
  $('drawBar').style.display = on ? 'flex' : 'none';
  if (on) sizeDrawing();
}
COLORS.forEach((c, i) => {
  const b = document.createElement('button'); b.className = 'pcol hand dwell'; b.title = c.nom; b.style.background = c.c;
  b.onclick = () => setColor(i); document.getElementById('drawCols').appendChild(b);
});
setColor(0);
// souris et doigt
drawCv.addEventListener('pointerdown', e => { drawCv.setPointerCapture(e.pointerId); beginStroke(e.clientX, e.clientY); });
drawCv.addEventListener('pointermove', e => { if (curStroke && e.buttons) strokeTo(e.clientX, e.clientY); });
drawCv.addEventListener('pointerup', endStroke);
drawCv.addEventListener('pointercancel', endStroke);
window.addEventListener('resize', () => { if (drawOn) sizeDrawing(); });

// image enregistrée : la vidéo (avec ses effets) + le dessin, comme à l'écran
function saveDrawing() {
  const dpr = devicePixelRatio || 1, out = document.createElement('canvas');
  out.width = Math.round(innerWidth * dpr); out.height = Math.round(innerHeight * dpr);
  const o = out.getContext('2d');
  o.fillStyle = '#08080d'; o.fillRect(0, 0, out.width, out.height);
  const r = document.getElementById('wrap').getBoundingClientRect();
  o.save(); o.translate((r.left + r.width) * dpr, r.top * dpr); o.scale(-1, 1);       // vidéo en miroir, comme à l'écran
  o.drawImage(glCanvas, 0, 0, r.width * dpr, r.height * dpr); o.restore();
  o.drawImage(drawCv, 0, 0);
  const a = document.createElement('a');
  const d = new Date(), pad = n => String(n).padStart(2, '0');
  a.download = `dessin-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.png`;
  a.href = out.toDataURL('image/png'); a.click();
  toast('💾 Image enregistrée');
}

/* =========================================================
   Bascule OBS : main tenue 1 s dans le coin en haut à droite → scène « Mains & Visage - Plein écran » ;
   main remise 1 s dans le coin → retour à la scène d'avant (ton jeu).
   - dans OBS (source navigateur) : API de la source, il faut « Permissions de la page : Accès avancé à OBS »
   - dans Chrome : serveur WebSocket d'OBS (Outils → Paramètres du serveur WebSocket)
   Le coin est réservé à la bascule : tant que la main y est, aucun autre geste ne compte.
   ========================================================= */
const SW_HOLD_MS = 1000, SW_PAUSE_MS = 2500, SW_GRACE_MS = 200;
const swQ = new URLSearchParams(location.search);
const lsGet = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
const swCfg = {
  plein: swQ.get('plein') || lsGet('obsPlein') || 'Mains & Visage - Plein écran',
  retour: swQ.get('retour') || (window.obsstudio ? 'Mains & Visage - Stream' : ''),
  port: swQ.get('port') || lsGet('obsPort') || '4455',
  mdp: swQ.get('mdp') || lsGet('obsMdp') || '',
};
let swOn = false, swT0 = 0, swSeen = -1e9, swArmed = true, swLast = -1e9, swBusy = false, swInCorner = false;
let swBack = lsGet('obsRetourAuto');      // scène quittée au passage en plein écran (pour y revenir)

// --- pilote 1 : l'API de la source navigateur d'OBS ---
function obsNative(fn, ...args) {
  return new Promise((ok, ko) => {
    const tm = setTimeout(() => ko(new Error('OBS ne répond pas')), 3000);
    try { window.obsstudio[fn](...args, r => { clearTimeout(tm); ok(r); }); } catch (e) { clearTimeout(tm); ko(e); }
  });
}
const nativeLevel = () => window.obsstudio && window.obsstudio.getControlLevel ? obsNative('getControlLevel').catch(() => 0) : Promise.resolve(0);

// --- pilote 2 : le serveur WebSocket d'OBS (version 5) ---
let ws = null, wsReady = null, wsSeq = 0;
const wsWait = {};
async function sha256b64(s) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return btoa(String.fromCharCode(...new Uint8Array(h)));
}
function wsConnect() {
  if (wsReady) return wsReady;
  wsReady = new Promise((ok, ko) => {
    let done = false;
    const fail = msg => { if (!done) { done = true; ko(new Error(msg)); } if (ws === sock) { wsReady = null; ws = null; } };
    let sock;
    try { sock = ws = new WebSocket('ws://127.0.0.1:' + swCfg.port); } catch (e) { fail('connexion impossible'); return; }
    const tm = setTimeout(() => { fail('OBS ne répond pas (serveur WebSocket activé ?)'); try { sock.close(); } catch (e) {} }, 4000);
    sock.onerror = () => { clearTimeout(tm); fail('OBS introuvable : active le serveur WebSocket (Outils dans OBS)'); };
    sock.onclose = e => { clearTimeout(tm); fail(e.code === 4009 ? 'mot de passe OBS incorrect' : 'connexion à OBS fermée'); };
    sock.onmessage = async ev => {
      const m = JSON.parse(ev.data);
      if (m.op === 0) {                       // Hello → on s'identifie
        const d = { rpcVersion: 1, eventSubscriptions: 0 }, a = m.d.authentication;
        if (a) {
          if (!swCfg.mdp) { clearTimeout(tm); fail('OBS demande un mot de passe'); sock.close(); return; }
          d.authentication = await sha256b64(await sha256b64(swCfg.mdp + a.salt) + a.challenge);
        }
        sock.send(JSON.stringify({ op: 1, d }));
      } else if (m.op === 2) { clearTimeout(tm); done = true; ok(); }
      else if (m.op === 7) {
        const w = wsWait[m.d.requestId]; if (!w) return; delete wsWait[m.d.requestId];
        m.d.requestStatus.result ? w.ok(m.d.responseData || {}) : w.ko(new Error(m.d.requestStatus.comment || 'refusé par OBS'));
      }
    };
  });
  return wsReady;
}
async function wsCall(type, data) {
  await wsConnect();
  const id = 'r' + (++wsSeq);
  return new Promise((ok, ko) => {
    wsWait[id] = { ok, ko };
    setTimeout(() => { if (wsWait[id]) { delete wsWait[id]; ko(new Error('OBS ne répond pas')); } }, 3000);
    ws.send(JSON.stringify({ op: 6, d: { requestType: type, requestId: id, requestData: data } }));
  });
}

// --- les 3 opérations utiles, avec le meilleur pilote disponible ---
async function obsDriver() {
  const lvl = window.obsstudio ? await nativeLevel() : 0;
  if (window.obsstudio && lvl < 4 && !swCfg.mdp) throw new Error('Propriétés de cette source → Permissions de la page → « Accès avancé à OBS »');
  if (window.obsstudio && lvl >= 4) return {
    current: async () => (await obsNative('getCurrentScene')).name,
    scenes: () => obsNative('getScenes'),
    set: name => { window.obsstudio.setCurrentScene(name); return Promise.resolve(); },
  };
  return {
    current: async () => { const r = await wsCall('GetCurrentProgramScene'); return r.currentProgramSceneName || r.sceneName; },
    scenes: async () => (await wsCall('GetSceneList')).scenes.map(s => s.sceneName),
    set: name => wsCall('SetCurrentProgramScene', { sceneName: name }),
  };
}

async function swToggle() {
  swBusy = true;
  try {
    const d = await obsDriver();
    const cur = await d.current(), names = await d.scenes();
    if (!names.includes(swCfg.plein)) throw new Error(`il n’y a pas de scène « ${swCfg.plein} » dans OBS`);
    // dans OBS, le geste n'agit que depuis les deux scènes du pack : jamais depuis une autre scène
    if (window.obsstudio && cur !== swCfg.plein && cur !== swCfg.retour) return;
    let target;
    if (cur === swCfg.plein) {
      target = [swCfg.retour, swBack].find(n => n && n !== swCfg.plein && names.includes(n)) || names.find(n => n !== swCfg.plein);
    } else { target = swCfg.plein; swBack = cur; lsSet('obsRetourAuto', cur); }
    if (!target) throw new Error('aucune autre scène où revenir');
    await d.set(target);
    toast(target === swCfg.plein ? '🎥 Caméra plein écran' : '🎮 ' + target);
    swStatus('✅ Connecté à OBS — dernière bascule : « ' + target + ' »');
  } catch (e) {
    toast('🎬 ' + e.message, 4000);
    swStatus('⚠ ' + e.message);
  }
  swBusy = false;
}

// le coin en haut à droite de l'image (la vraie droite, puisque l'image est en miroir)
function switchStep(now) {
  swInCorner = false;
  if (!swOn || menuOpen) { swT0 = 0; return; }
  if (handLms.some(s => now - s.seen < 60 && s.pts[8].x < CORNER_W && s.pts[8].y < CORNER_H)) swSeen = now;
  if (now - swSeen > SW_GRACE_MS) { swArmed = true; swT0 = 0; return; }    // main sortie du coin : prête pour la prochaine fois
  swInCorner = true;
  const ready = swArmed && !swBusy && now - swLast > SW_PAUSE_MS;
  if (ready && !swT0) swT0 = now;
  const p = ready ? Math.min(1, (now - swT0) / SW_HOLD_MS) : 0;
  // cercle qui se remplit dans le coin
  const cx = CORNER_W / 2 * W, cy = CORNER_H / 2 * H, r = Math.min(CORNER_W * W, CORNER_H * H) * 0.32;
  ctx.save(); ctx.lineWidth = Math.max(5, r * 0.16); ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  if (p > 0) { ctx.strokeStyle = '#22d3ee'; ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2); ctx.stroke(); }
  ctx.restore();
  if (p >= 1) { swArmed = false; swLast = now; swT0 = 0; swToggle(); }
}

function swStatus(t) { const el = document.getElementById('obsStatus'); if (el) el.textContent = t; }
function setSwitch(on) {
  swOn = on;
  if (on && linkOn) { linkOn = false; $('btnLink').textContent = '🔗 Lien Twitch : non'; }   // même coin : un seul des deux
  $('btnObs').textContent = '🎬 Bascule OBS : ' + (on ? 'oui' : 'non');
  updateChips();
}

let linkOn = false;
function drawCorner(now) {
  if (!linkOn || swOn || menuOpen || musicOn) { cornerLink.classList.remove('on'); return; }   // pas pendant que la main pilote un curseur
  const inCorner = handLms.some(s => now - s.seen < 60 && s.pts[8].x < CORNER_W && s.pts[8].y < CORNER_H);
  if (inCorner) linkUntil = now + LINK_KEEP_MS;
  cornerLink.classList.toggle('on', now < linkUntil);
}
// paliers : une fois passé, le palier est gardé 5 s après que la langue redescend
const PALIERS = [0.25, 0.5];        // 0.25 = x5, 0.5 = x25 (maximum)
const HOLD_MS = 5000;
let held = 0, heldUntil = 0;
const holdEl = document.getElementById('hold');

const EYE_RINGS = [
  [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
  [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398],
];
const EYE_F = {
  x: [new OneEuro(), new OneEuro()], y: [new OneEuro(), new OneEuro()],
  r: [new OneEuro(1.0, 0.01), new OneEuro(1.0, 0.01)],
  cos: new OneEuro(1.0, 0.5), sin: new OneEuro(1.0, 0.5),
};

function line(a, b, color, w) {
  ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(a.x * W, a.y * H); ctx.lineTo(b.x * W, b.y * H); ctx.stroke();
}

/* =========================================================
   Image par image
   ========================================================= */
function frame() {
  const now = performance.now();

  // la taille des yeux suit la langue, sans retard notable
  const raw = forceFx ? 1 : (fxAuto ? tongueAmt : 0);
  PALIERS.forEach(p => { if (raw >= p && p >= held) held = p; });
  if (held > 0 && raw >= held) heldUntil = now + HOLD_MS;     // le compte à rebours part quand tu redescends sous le palier
  if (held > 0 && now > heldUntil) held = 0;
  const target = Math.max(raw, held);
  if (held > 0 && raw < held) {
    holdEl.style.display = '';
    holdEl.textContent = `Palier x${held >= 0.5 ? 25 : 5} gardé encore ${Math.ceil((heldUntil - now) / 1000)} s`;
  } else holdEl.style.display = 'none';
  fx += (target - fx) * 0.7;

  // yeux : centre de tout le contour de l'œil (ne suit pas la pupille), lissé
  let eyeA = [0, 0, 0, 0], eyeB = [0, 0, 0, 0], axA = [1, 0, 1], axB = [1, 0, 1];
  if (face) {
    const t = now / 1000;
    const c = EYE_RINGS.map(ring => {
      let x = 0, y = 0; ring.forEach(i => { x += face[i].x; y += face[i].y; });
      return { x: x / ring.length * W, y: y / ring.length * H };
    });
    const P = i => ({ x: face[i].x * W, y: face[i].y * H });
    const iod = Math.hypot(c[0].x - c[1].x, c[0].y - c[1].y);
    let ang = Math.atan2(c[1].y - c[0].y, c[1].x - c[0].x);
    if (ang > Math.PI / 2) ang -= Math.PI; else if (ang < -Math.PI / 2) ang += Math.PI;
    const cosA = EYE_F.cos.filter(Math.cos(ang), t), sinA = EYE_F.sin.filter(Math.sin(ang), t);
    const out = [[33, 133], [362, 263]].map(([a, b], k) => {
      const A = P(a), B = P(b);
      const ew = Math.hypot(A.x - B.x, A.y - B.y);
      const R = Math.min(Math.max(ew, iod * 0.3) * 2.0, iod * 0.95);
      return [EYE_F.x[k].filter(c[k].x, t), EYE_F.y[k].filter(c[k].y, t), EYE_F.r[k].filter(R, t)];
    });
    // grossissement exponentiel : lent au début, puis de plus en plus vite
    const amt = Math.min(1, Math.max(0, fx));
    // x5 à 25 % de langue, puis encore x5 à chaque quart en plus, plafonné
    const ZOOM_AT_25 = 5, MAX_ZOOM = 25;
    const zoom = Math.min(MAX_ZOOM, Math.pow(ZOOM_AT_25, amt / 0.25));
    const k = 1 - 1 / zoom;                             // force de la loupe (zoom au centre de l'œil)
    const n = Math.hypot(cosA, sinA) || 1;
    eyeA = [...out[0], k]; eyeB = [...out[1], k];
    axA = axB = [cosA / n, sinA / n, 1.35];
    // yeux (pour 👌 sur l'œil) et contour du visage (pour le flou), gardés un moment si le visage est caché
    lastEyes = { a: c[0], b: c[1], iod, t: now };
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let i = 0; i < 468; i++) { const fx_ = face[i].x * W, fy_ = face[i].y * H;
      if (fx_ < x0) x0 = fx_; if (fx_ > x1) x1 = fx_; if (fy_ < y0) y0 = fy_; if (fy_ > y1) y1 = fy_; }
    const rx = (x1 - x0) / 2 * 1.25, ry = (y1 - y0) / 2 * 1.3;
    faceBox = [(x0 + x1) / 2, (y0 + y1) / 2 - ry * 0.08, rx, ry];
  }
  renderGL(eyeA, eyeB, axA, axB, {
    puz: puzzleAmount(now),
    face: faceHide === 1 && faceBox ? faceBox : [0, 0, 0, 0],       // si le visage est perdu, le flou reste à la dernière place
    bar: faceHide === 2 && lastEyes ? [(lastEyes.a.x + lastEyes.b.x) / 2, (lastEyes.a.y + lastEyes.b.y) / 2, lastEyes.iod * 1.05, lastEyes.iod * 0.3] : [0, 0, 0, 0],
    barDir: lastEyes ? [(lastEyes.b.x - lastEyes.a.x) / (lastEyes.iod || 1), (lastEyes.b.y - lastEyes.a.y) / (lastEyes.iod || 1)] : [1, 0],
    decor: decorIdx && maskReady ? decorIdx : 0,
  });

  ctx.clearRect(0, 0, W, H);

  drawPiano(now);
  drawBody(now);

  // mains
  handLms.forEach(s => {
    const lm = s.pts;
    const age = now - s.seen;
    const alpha = age < 60 ? 1 : Math.max(0, 1 - (age - 60) / (HAND_HOLD_MS - 60));   // s'estompe si la main est perdue
    const size = Math.hypot((lm[0].x - lm[9].x) * W, (lm[0].y - lm[9].y) * H);        // taille de la main à l'écran
    const lw = Math.max(3, size * 0.07), dot = Math.max(3, size * 0.045);
    ctx.globalAlpha = alpha;
    PALM.forEach(([a, b]) => line(lm[a], lm[b], 'rgba(255,255,255,.85)', lw * 0.7));
    FINGERS.forEach(fg => { for (let i = 0; i < fg.idx.length - 1; i++) line(lm[fg.idx[i]], lm[fg.idx[i + 1]], fg.color, lw); });
    lm.forEach((p, i) => { ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.beginPath();
      ctx.arc(p.x * W, p.y * H, TIPS.includes(i) ? dot * 1.8 : dot, 0, Math.PI * 2); ctx.fill(); });
    ctx.globalAlpha = 1;
    if (age < 60) TIPS.forEach((t, k) => { const key = s.id + '|' + k; (trails[key] = trails[key] || []).push({ x: lm[t].x, y: lm[t].y, t: now }); });
  });
  if (showTrail) {
    for (const key in trails) {
      const pts = trails[key] = trails[key].filter(p => now - p.t < TRAIL_MS);
      if (!pts.length) { delete trails[key]; continue; }
      const col = FINGERS[+key.split('|')[1]].color;
      for (let i = 1; i < pts.length; i++) {
        const age = 1 - (now - pts[i].t) / TRAIL_MS;
        ctx.globalAlpha = Math.max(age, 0); line(pts[i - 1], pts[i], col, 3 + 7 * age);
      }
      ctx.globalAlpha = 1;
    }
  } else trails = {};

  switchStep(now);
  drawCorner(now);
  drawGaze(now);
  handControl(now);
  setStatus(handLms.length ? `${handLms.length} main${handLms.length > 1 ? 's' : ''} détectée${handLms.length > 1 ? 's' : ''}` : 'Montre ta main à la caméra');
}

/* =========================================================
   Démarrage
   ========================================================= */
function setStatus(t) { statusEl.textContent = t; }

function fit() {
  const barH = document.getElementById('bar').getBoundingClientRect().height;
  document.getElementById('stage').style.top = barH + 'px';
  // en mode live, la caméra remplit tout l'écran (les bords qui dépassent sont coupés), sinon l'image entière sous la barre
  if (STREAM) {     // scène stream : la zone de suivi couvre exactement tout l'écran ; seule l'image caméra est réduite (CSS)
    const wrap = document.getElementById('wrap');
    wrap.style.width = innerWidth + 'px'; wrap.style.height = innerHeight + 'px';
    document.body.style.setProperty('--barH', barH + 'px'); return;
  }
  const s = liveOn && liveFill ? Math.max(innerWidth / W, innerHeight / H) : Math.min(innerWidth / W, (innerHeight - barH - (liveOn ? 0 : 8)) / H);
  const wrap = document.getElementById('wrap');
  wrap.style.width = W * s + 'px'; wrap.style.height = H * s + 'px';
  document.body.style.setProperty('--barH', barH + 'px');
}
window.addEventListener('resize', fit);

/* ---------- mode live : plein écran propre, à capturer dans OBS ou autre ---------- */
let liveOn = false, liveFs = false, liveMouseT = 0, liveFill = true;
function setLive(on) {
  liveOn = on;
  document.body.classList.toggle('live', on);
  if (on) {
    const el = document.documentElement;
    try { const r = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : null; if (r && r.catch) r.catch(() => {}); } catch (e) {}
    toast('📺 Mode live · Échap pour sortir');
  } else {
    document.body.classList.remove('mouse');
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  }
  fit(); setTimeout(fit, 350);
}
document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement) liveFs = true;
  else { if (liveFs && liveOn) setLive(false); liveFs = false; }
  fit();
});
// la souris fait apparaître les boutons du mode live, qui disparaissent après 2 s (image propre pour la diffusion)
window.addEventListener('mousemove', () => {
  if (!liveOn) return;
  document.body.classList.add('mouse');
  clearTimeout(liveMouseT); liveMouseT = setTimeout(() => document.body.classList.remove('mouse'), 2000);
});

function loop() {
  if (!running) return;
  if (video.readyState >= 2) {
    try { updateModels(); frame(); } catch (e) { setStatus('Erreur : ' + e.message); }
  }
  requestAnimationFrame(loop);
}

let facing = 'user';      // caméra avant (selfie) par défaut
async function openCamera(mode) {
  if (video.srcObject) video.srcObject.getTracks().forEach(t => t.stop());
  const big = IS_MOBILE ? { width: { ideal: 1280 }, height: { ideal: 720 } } : { width: { ideal: 1920 }, height: { ideal: 1080 } };
  const stream = await navigator.mediaDevices.getUserMedia({ video: { ...big, frameRate: { ideal: 30 }, facingMode: mode }, audio: false });
  video.srcObject = stream;
  await video.play();
  W = video.videoWidth || 1280; H = video.videoHeight || 720;
  glCanvas.width = canvas.width = W; glCanvas.height = canvas.height = H;
  bright.width = 0; lastVideoTime = -1; slots = []; handLms = [];
  fit();
}

async function start() {
  initAudio();     // le son doit être activé par ton clic
  try {
    if (!initGL()) { setStatus('WebGL indisponible dans ce navigateur'); return; }
  } catch (e) { setStatus('Erreur WebGL : ' + e.message); return; }
  try {
    setStatus('Demande d’accès à la caméra…');
    await openCamera(facing);
    try {
      const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
      if (cams.length > 1) document.getElementById('btnFlip').style.display = '';
    } catch (e) {}
    running = true; document.body.classList.add('running');
    document.getElementById('btnStart').style.display = 'none';
    document.getElementById('welcome').style.display = 'none';
    setStatus('Chargement des modèles de suivi…');
    loadModels();
    if (!tracks.length) loadServerMusic();     // ta musique est prête tout de suite (utile en live : 👋 pour changer de morceau)
    loop();
  } catch (e) {
    setStatus('Caméra indisponible : ' + e.message);
    if (OBS) $('obsMsg').innerHTML = '📷 La caméra n’est pas accessible dans OBS (' + e.message + ').<br>Ferme OBS et relance-le avec <b>Lancer_OBS_avec_camera.bat</b><br>(OBS doit être lancé avec l’option --enable-media-stream),<br>et ferme Chrome ou toute autre appli qui utilise la caméra.';
  }
}

const $ = id => document.getElementById(id);
$('btnStart').onclick = start;
$('btnFlip').onclick = async () => { facing = facing === 'user' ? 'environment' : 'user';
  try { await openCamera(facing); } catch (e) { setStatus('Caméra indisponible : ' + e.message); } };
$('btnGo').onclick = start;
$('btnMusic').onclick = () => setMode(musicOn ? 'aucun' : 'musique');
$('mClose').onclick = () => openMusic(false);
$('miniOpen').onclick = () => (musicOn ? openMusic(true) : chooseMode('musique'));
$('mDir').onclick = pickDir;
$('mFiles').onclick = () => $('mFileInput').click();
$('mFileInput').onchange = e => setLocalFiles([...e.target.files]);
$('mPlay').onclick = $('miniPlay').onclick = togglePlay;
$('mNext').onclick = $('miniNext').onclick = () => playTrack(curTrack + 1);
$('mPrev').onclick = $('miniPrev').onclick = () => playTrack(curTrack - 1);
$('mVolUp').onclick = () => setVolume(player.volume + 0.1);
$('mVolDown').onclick = () => setVolume(player.volume - 0.1);
$('mProgress').onclick = e => { if (e.isTrusted) seekAt(e.clientX); };
$('btnLink').onclick = e => { linkOn = !linkOn; e.target.textContent = '🔗 Lien Twitch : ' + (linkOn ? 'oui' : 'non');
  if (linkOn && swOn) { setSwitch(false); $('obsPanel').style.display = 'none'; toast('🎬 Bascule OBS coupée (même coin)', 2000); } };
// bascule OBS : réglages (enregistrés dans ce navigateur)
$('obsPlein').value = swCfg.plein; $('obsPort').value = swCfg.port; $('obsMdp').value = swCfg.mdp;
$('btnObs').onclick = () => {
  const on = !swOn; setSwitch(on);
  $('obsPanel').style.display = on ? 'block' : 'none';
  if (on) swStatus(window.obsstudio ? 'Dans OBS : la source navigateur pilote les scènes.' : 'Clique sur « Tester la connexion ».');
};
$('obsTest').onclick = async () => {
  swCfg.plein = $('obsPlein').value.trim() || 'Mains & Visage - Plein écran';
  swCfg.port = $('obsPort').value.trim() || '4455';
  swCfg.mdp = $('obsMdp').value;
  lsSet('obsPlein', swCfg.plein); lsSet('obsPort', swCfg.port); lsSet('obsMdp', swCfg.mdp);
  if (ws) { try { ws.close(); } catch (e) {} } ws = null; wsReady = null;
  swStatus('Connexion…');
  try {
    const d = await obsDriver(), names = await d.scenes(), cur = await d.current();
    swStatus(names.includes(swCfg.plein)
      ? `✅ Connecté. Scène actuelle : « ${cur} ». Mets ta main 1 s en haut à droite pour basculer.`
      : `⚠ Connecté, mais il n’y a pas de scène « ${swCfg.plein} ». Scènes trouvées : ${names.join(', ')}`);
  } catch (e) { swStatus('⚠ ' + e.message); }
};
$('obsClose').onclick = () => { $('obsPanel').style.display = 'none'; };
// pastille verte sur les interrupteurs actifs
function updateChips() {
  document.querySelectorAll('button.tg').forEach(b => b.classList.toggle('on', !/:\s*(non|aucun)\s*$/.test(b.textContent)));
}
document.addEventListener('click', () => setTimeout(updateChips, 0));
updateChips();
// ?obs : source pour OBS → caméra lancée toute seule, en plein cadre, sans aucun bouton ; &propre : sans l'indicateur de mode
const OBS = new URLSearchParams(location.search).has('obs');
// &stream : scène stream → fond transparent, caméra en petit en bas à gauche (&taille=26 en % de la largeur), suivi des mains sur tout l'écran
// Une seule source pour toutes les scènes : dans OBS, la page passe toute seule en mode « stream »
// (caméra en petit, fond transparent, chat) quand le nom de la scène active contient « stream ».
const STREAM_FORCE = OBS && new URLSearchParams(location.search).has('stream');
let STREAM = STREAM_FORCE;
function setStream(on) {
  STREAM = on;
  document.documentElement.classList.toggle('stream', on); document.body.classList.toggle('stream', on);
  fit(); setTimeout(fit, 100);
}
{
  const t = parseFloat(new URLSearchParams(location.search).get('taille'));
  if (t >= 10 && t <= 60) document.body.style.setProperty('--pipW', t + '%');
}
if (STREAM_FORCE) setStream(true);
else if (OBS && window.obsstudio) {
  const isStream = n => /stream/i.test(n || '');
  window.addEventListener('obsSceneChanged', e => setStream(isStream(e.detail && e.detail.name)));
  try { window.obsstudio.getCurrentScene(s => setStream(isStream(s && s.name))); } catch (e) {}
}

/* ---------- scène stream : lien Twitch sur le cadre + chat du live (lecture seule, sans compte) ---------- */
const CHAINE = (new URLSearchParams(location.search).get('chaine') || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
const CHAT_MAX = 8, CHAT_MS = 30000;
if (CHAINE) { cornerLink.href = 'https://www.twitch.tv/' + CHAINE; cornerLink.textContent = 'twitch.tv/' + CHAINE; }
else $('btnLink').style.display = 'none';
if (OBS && CHAINE) {   // le chat est toujours relié dans OBS, il ne s'affiche qu'en mode stream (CSS)
  const tag = document.createElement('div'); tag.id = 'pipTag'; tag.textContent = 'twitch.tv/' + CHAINE; document.body.appendChild(tag);
  const box = document.createElement('div'); box.id = 'chatBox'; document.body.appendChild(box);
  const addMsg = (nom, couleur, texte) => {
    const d = document.createElement('div'); d.className = 'cm';
    const b = document.createElement('b'); b.textContent = nom; b.style.color = couleur || '#22d3ee';
    d.appendChild(b); d.appendChild(document.createTextNode(texte));
    box.appendChild(d);
    while (box.children.length > CHAT_MAX) box.firstChild.remove();
    setTimeout(() => { d.classList.add('old'); setTimeout(() => d.remove(), 900); }, CHAT_MS);
  };
  const tagsOf = s => Object.fromEntries(s.slice(1).split(';').map(kv => { const i = kv.indexOf('='); return [kv.slice(0, i), kv.slice(i + 1)]; }));
  let wait = 2000;
  const connect = () => {
    const ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
    ws.onopen = () => {
      wait = 2000;
      ws.send('CAP REQ :twitch.tv/tags');
      ws.send('PASS SCHMOOPIIE');
      ws.send('NICK justinfan' + Math.floor(10000 + Math.random() * 80000));
      ws.send('JOIN #' + CHAINE);
    };
    ws.onmessage = e => String(e.data).split('\r\n').forEach(line => {
      if (!line) return;
      if (line.startsWith('PING')) { ws.send('PONG' + line.slice(4)); return; }
      const m = line.match(/^(@\S+ )?:(\w+)!\S+ PRIVMSG #\w+ :(.*)$/);
      if (!m) return;
      const tags = m[1] ? tagsOf(m[1].trim()) : {};
      let texte = m[3];
      if (texte.startsWith('\u0001ACTION ')) texte = texte.slice(8, -1);
      addMsg(tags['display-name'] || m[2], tags.color, texte);
    });
    ws.onclose = () => { setTimeout(connect, wait); wait = Math.min(wait * 2, 30000); };
    ws.onerror = () => ws.close();
  };
  connect();
}
if (OBS) {
  document.body.classList.add('live', 'obs');
  if (new URLSearchParams(location.search).has('propre')) document.body.classList.add('clean');
  liveOn = true;
  $('obsMsg').textContent = '📷 Démarrage de la caméra…';
  start();
  // bascule OBS : active d'office dans OBS (sauf &sansbascule) ; on prévient si la source n'a pas le droit de changer de scène
  if (!swQ.has('sansbascule') && (window.obsstudio || swQ.has('mdp') || swQ.has('plein'))) {
    setSwitch(true);
    if (window.obsstudio && !swQ.has('mdp')) setTimeout(async () => {
      if ((await nativeLevel()) < 4) toast('🎬 Pour la bascule : Propriétés de cette source → Permissions de la page → « Accès avancé à OBS »', 9000);
    }, 2500);
  }
}
$('btnLip').onclick = e => { lipOn = !lipOn; if (!lipOn) stopAuto(); e.target.textContent = '👄 Lecture labiale : ' + (lipOn ? 'oui' : 'non');
  
  lipEl('lipPanel').style.display = lipOn ? 'block' : 'none'; lipSeg = null; };
$('lipLearn').onclick = () => {
  const w = lipEl('lipWord').value.trim(); if (!w) { lipEl('lipInfo').textContent = 'Écris d’abord le mot.'; return; }
  lipLearnWord = w; lipLearnCount = 0; lipSeg = null; lipEl('lipWord').value = '';
  lipEl('lipInfo').textContent = `Articule « ${w} » sans son, bouche bien visible (1/${LIP_REPS}), puis garde la bouche immobile.`;
};
lipEl('lipWord').addEventListener('keydown', e => { if (e.key === 'Enter') $('lipLearn').click(); });
$('lipClear').onclick = () => { lipEl('lipText').textContent = ''; };
$('lipModel').onclick = () => toggleModelRec();
let modelChecked = false;
$('lipAuto').onclick = () => {
  if (autoOn) { stopAuto(); return; }
  if (!startAuto()) return;
  autoOn = true; recentSegs = []; autoStats = { ok: 0, n: 0 }; lipEl('lipScore').textContent = '';
  lipEl('lipAuto').textContent = '🎤 Apprendre tout seul : oui';
  lipEl('lipInfo').textContent = 'Parle à voix haute, mot par mot avec une petite pause. J’apprends chaque mot entendu.';
};
$('lipReset').onclick = () => { lipTemplates = {}; saveLips(); lipEl('lipInfo').textContent = 'Tous les mots sont oubliés.'; };
$('btnGaze').onclick = e => { gazeOn = !gazeOn; e.target.textContent = '🎯 Suivi du regard : ' + (gazeOn ? 'oui' : 'non');
  if (gazeOn && !gazeModel) startCalib(); };
$('btnCalib').onclick = () => { gazeOn = true; $('btnGaze').textContent = '🎯 Suivi du regard : oui'; startCalib(); };
$('btnPiano').onclick = () => setMode(pianoOn ? 'aucun' : 'piano');
$('btnDraw').onclick = () => setMode(drawOn ? 'aucun' : 'dessin');
$('btnEffects').onclick = () => setMode(fxOn ? 'aucun' : 'effets');
$('btnBlur').onclick = () => setFaceHide(faceHide + 1);
$('btnBody').onclick = e => { bodyOn = !bodyOn; e.target.textContent = '🧍 Corps entier : ' + (bodyOn ? 'oui' : 'non'); if (bodyOn) ensurePose(); };
$('btnHelp').onclick = () => { $('helpBox').style.display = 'flex'; };
$('btnLive').onclick = () => { if (!running) start(); setLive(true); };
$('btnLiveExit').onclick = () => setLive(false);
$('btnLiveFill').onclick = e => { liveFill = !liveFill; e.target.textContent = 'Caméra sur tout l\'écran : ' + (liveFill ? 'oui' : 'non'); fit(); };
$('btnLiveHud').onclick = e => { const clean = document.body.classList.toggle('clean'); e.target.textContent = 'Indications à l\'écran : ' + (clean ? 'non' : 'oui'); };
$('helpClose').onclick = () => { $('helpBox').style.display = 'none'; };
$('helpBox').onclick = e => { if (e.target.id === 'helpBox') $('helpBox').style.display = 'none'; };
$('btnDecor').onclick = () => setDecor(decorIdx + 1);
$('drawUndo').onclick = () => { strokes.pop(); redraw(); };
$('drawClear').onclick = () => { clearDrawing(); toast('🗑 Dessin effacé'); };
$('drawSave').onclick = saveDrawing;
$('btnVideo').onclick = e => { showVideo = !showVideo; e.target.textContent = '📷 Image de la caméra : ' + (showVideo ? 'oui' : 'non'); };
$('btnTrail').onclick = e => { showTrail = !showTrail; e.target.textContent = '✨ Traînées des doigts : ' + (showTrail ? 'oui' : 'non'); };
$('btnFx').onclick = e => { fxAuto = !fxAuto; e.target.textContent = '👀 Gros yeux : ' + (fxAuto ? 'oui' : 'non'); $('sensBox').style.display = fxAuto ? '' : 'none'; };
$('btnTest').onclick = e => { forceFx = !forceFx; held = 0; e.target.textContent = forceFx ? 'Arrêter l\'essai' : 'Essayer les gros yeux'; };
window.addEventListener('keydown', e => {
  if (e.target && e.target.tagName === 'INPUT') return;
  if (e.key === 'l' || e.key === 'L') $('btnLip').click();
  if (e.key === 'm' || e.key === 'M') setMode(musicOn ? 'aucun' : 'musique');
  if (e.key === 'Escape' && menuOpen) closeMenu(true);
  if (e.key === 'Escape') $('helpBox').style.display = 'none';
  if (e.key === 'Escape' && liveOn && !OBS) setLive(false);
  if ((e.key === 'f' || e.key === 'F') && !OBS) setLive(!liveOn);
  if (e.key === 'p' || e.key === 'P') startPuzzle();
  if (e.key === 'd' || e.key === 'D') setMode(drawOn ? 'aucun' : 'dessin');
  if (e.key === ' ' && musicOn && curTrack >= 0) { e.preventDefault(); togglePlay(); }
  if (e.key === 'c') trails = {};
  if (e.key === 'e') $('btnTest').click();
});
