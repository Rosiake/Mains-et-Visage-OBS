/* =========================================================
   Regard : où tu regardes sur l'écran
   Mesures : position de chaque iris dans son œil + rotation et position 3D de la tête.
   Étalonnage : 13 points, mesures aberrantes écartées, puis test de précision sur 5 points.
   ========================================================= */
const BLINK_T = 0.75;   // seuil de clignement (haut, car ta caméra est au-dessus de l'écran)
let eyeBS = [0, 0, 0, 0, 0, 0];
let gazeOn = false, gazeFeat = null, blink = 0, gazeModel = null, faceMatrix = null;
let calib = null;
const gazeCv = document.getElementById('gaze'), gctx = gazeCv.getContext('2d');
const calibEl = document.getElementById('calib'), calibCv = document.getElementById('calibCv'), cctx = calibCv.getContext('2d');
const calibMsg = document.getElementById('calibMsg');
const GAZE_F = { x: new OneEuro(0.6, 0.006), y: new OneEuro(0.6, 0.006) };
let featF = null;            // lissage des mesures avant le calcul
let gazeTrail = [];

function computeGazeFeatures() {
  if (!face) return null;
  const P = i => ({ x: face[i].x * W, y: face[i].y * H });
  const eye = (c0, c1, up, lo, iris) => {
    const A = P(c0), B = P(c1), U = P(up), L = P(lo), I = P(iris);
    const ax = B.x - A.x, ay = B.y - A.y, len2 = ax * ax + ay * ay;
    const u = ((I.x - A.x) * ax + (I.y - A.y) * ay) / len2;                       // gauche ↔ droite dans l'œil
    const mx = (U.x + L.x) / 2, my = (U.y + L.y) / 2;
    const v = ((I.x - mx) * -ay + (I.y - my) * ax) / len2;                        // haut ↔ bas dans l'œil
    const open = Math.hypot(U.x - L.x, U.y - L.y) / Math.sqrt(len2);              // paupières : se ferment quand tu regardes en bas
    return [u, v, open];
  };
  const [uL, vL, oL] = eye(33, 133, 159, 145, 468), [uR, vR, oR] = eye(362, 263, 386, 374, 473);
  let head;
  if (faceMatrix && faceMatrix.length >= 16) {
    const m = faceMatrix;      // matrice 4×4 (colonnes) : rotation + position de la tête en cm
    const yaw = Math.atan2(-m[2], Math.hypot(m[0], m[1])), pitch = Math.atan2(m[6], m[10]);
    head = [yaw, pitch, m[12] / 10, m[13] / 10, m[14] / 10];
  } else {
    const fw = Math.hypot((face[234].x - face[454].x) * W, (face[234].y - face[454].y) * H);
    const midX = (face[234].x + face[454].x) / 2 * W, midY = (face[33].y + face[263].y) / 2 * H;
    head = [(face[1].x * W - midX) / fw, (face[1].y * H - midY) / fw, (midX / W - 0.5), (midY / H - 0.5), fw / W];
  }
  return [uL, vL, uR, vR, ...head, oL, oR, ...eyeBS];
}

// mesures géométriques + quelques termes au carré
function modelVec(b) {
  const u = (b[0] + b[2]) / 2, v = (b[1] + b[3]) / 2;
  const open = (b[9] + b[10]) / 2, down = (b[11] + b[12]) / 2;
  return [...b, u * u, v * v, u * v, open * open, down * down];
}

/* ---------- image de chaque œil, recadrée et redressée (20×10 pixels en niveaux de gris) ---------- */
const PATCH_W = 20, PATCH_H = 10;
const patchCv = document.createElement('canvas'); patchCv.width = PATCH_W * 2; patchCv.height = PATCH_H;
const patchCtx = patchCv.getContext('2d', { willReadFrequently: true });
patchCtx.imageSmoothingQuality = 'high';

function eyePatches() {
  const P = i => ({ x: face[i].x * W, y: face[i].y * H });
  patchCtx.setTransform(1, 0, 0, 1, 0, 0); patchCtx.clearRect(0, 0, PATCH_W * 2, PATCH_H);
  [[33, 133], [362, 263]].forEach(([a, b], e) => {
    const A = P(a), B = P(b), cx = (A.x + B.x) / 2, cy = (A.y + B.y) / 2;
    const len = Math.hypot(B.x - A.x, B.y - A.y), ang = Math.atan2(B.y - A.y, B.x - A.x);
    const bw = len * 1.4, bh = bw * PATCH_H / PATCH_W;
    patchCtx.save();
    patchCtx.beginPath(); patchCtx.rect(e * PATCH_W, 0, PATCH_W, PATCH_H); patchCtx.clip();
    patchCtx.translate(e * PATCH_W + PATCH_W / 2, PATCH_H / 2);
    patchCtx.scale(PATCH_W / bw, PATCH_H / bh);
    patchCtx.rotate(-ang);
    patchCtx.translate(-cx, -cy);
    patchCtx.drawImage(video, 0, 0, W, H);
    patchCtx.restore();
  });
  const d = patchCtx.getImageData(0, 0, PATCH_W * 2, PATCH_H).data;
  const out = new Array(PATCH_W * PATCH_H * 2);
  for (let e = 0; e < 2; e++) {                      // chaque œil normalisé à part (insensible à la lumière)
    let s = 0, s2 = 0; const vals = [];
    for (let y = 0; y < PATCH_H; y++) for (let x = 0; x < PATCH_W; x++) {
      const i = (y * PATCH_W * 2 + e * PATCH_W + x) * 4;
      const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      vals.push(g); s += g; s2 += g * g;
    }
    const n = vals.length, m = s / n, sd = Math.sqrt(Math.max(s2 / n - m * m, 1));
    vals.forEach((g, k) => out[e * n + k] = (g - m) / sd);
  }
  return out;
}

// vecteur complet utilisé par le modèle : 1 (constante) + géométrie + images des yeux
function fullFeature() {
  if (!gazeFeat || !face) return null;
  return [1, ...modelVec(gazeFeat), ...eyePatches()];
}

/* ---------- régression ridge, réglage automatique par validation croisée ---------- */
const sleep = () => new Promise(r => setTimeout(r, 0));

function gram(S, idx, mu, sd, n) {
  const G = new Float64Array(n * n), rx = new Float64Array(n), ry = new Float64Array(n), z = new Float64Array(n);
  for (const i of idx) {
    const f = S[i].f;
    for (let j = 0; j < n; j++) z[j] = (f[j] - mu[j]) / sd[j];
    const yx = S[i].x, yy = S[i].y;
    for (let a = 0; a < n; a++) {
      const za = z[a]; if (za === 0) continue;
      rx[a] += za * yx; ry[a] += za * yy;
      const row = a * n;
      for (let b = a; b < n; b++) G[row + b] += za * z[b];
    }
  }
  return { G, rx, ry, count: idx.length };
}

function solveRidge(G, rx, ry, n, lam) {
  // Cholesky de (G + λI), la constante (indice 0) n'est pas pénalisée
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = G[j * n + i] + (i === j && i > 0 ? lam : 0);
    for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
    if (i === j) L[i * n + i] = Math.sqrt(Math.max(s, 1e-9)); else L[i * n + j] = s / L[j * n + j];
  }
  const solve = r => {
    const y = new Float64Array(n), x = new Float64Array(n);
    for (let i = 0; i < n; i++) { let s = r[i]; for (let k = 0; k < i; k++) s -= L[i * n + k] * y[k]; y[i] = s / L[i * n + i]; }
    for (let i = n - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k]; x[i] = s / L[i * n + i]; }
    return x;
  };
  return { wx: solve(rx), wy: solve(ry) };
}

function subtract(A, B) { const C = { G: A.G.slice(), rx: A.rx.slice(), ry: A.ry.slice(), count: A.count - B.count };
  for (let i = 0; i < C.G.length; i++) C.G[i] -= B.G[i];
  for (let i = 0; i < C.rx.length; i++) { C.rx[i] -= B.rx[i]; C.ry[i] -= B.ry[i]; } return C; }

function predictRaw(m, f) {
  let x = 0, y = 0;
  for (let j = 0; j < m.n; j++) { const z = (f[j] - m.mu[j]) / m.sd[j]; x += m.wx[j] * z; y += m.wy[j] * z; }
  return [x, y];
}

const LAMBDAS = [0.0003, 0.001, 0.003, 0.01, 0.03, 0.1, 0.3, 1, 3];

async function trainGaze(S, cw, ch, progress, fixedLam) {
  const n = S[0].f.length, N = S.length;
  const mu = new Float64Array(n), sd = new Float64Array(n).fill(1);
  for (let j = 1; j < n; j++) {
    let s = 0, s2 = 0; for (const a of S) { s += a.f[j]; s2 += a.f[j] * a.f[j]; }
    mu[j] = s / N; sd[j] = Math.sqrt(Math.max(s2 / N - mu[j] * mu[j], 0)) || 1;
  }
  const all = gram(S, S.map((_, i) => i), mu, sd, n);
  let bestLam = fixedLam || LAMBDAS[3];
  if (!fixedLam) {
    // validation croisée par groupes (un point de mire ou un bout de trajet ne sert jamais à se tester lui-même)
    const K = 5, folds = Array.from({ length: K }, () => []);
    S.forEach((a, i) => folds[a.g % K].push(i));
    const err = new Array(LAMBDAS.length).fill(0); let cnt = 0;
    for (let k = 0; k < K; k++) {
      if (!folds[k].length) continue;
      progress(`Calcul du modèle… ${Math.round(k / K * 100)} %`); await sleep();
      const train = subtract(all, gram(S, folds[k], mu, sd, n));
      for (let li = 0; li < LAMBDAS.length; li++) {
        const w = solveRidge(train.G, train.rx, train.ry, n, LAMBDAS[li] * train.count);
        const m = { n, mu, sd, wx: w.wx, wy: w.wy };
        for (const i of folds[k]) { const [px, py] = predictRaw(m, S[i].f); err[li] += Math.hypot((px - S[i].x) * cw, (py - S[i].y) * ch); }
        await sleep();
      }
      cnt += folds[k].length;
    }
    let bi = 0; err.forEach((e, i) => { if (e < err[bi]) bi = i; });
    bestLam = LAMBDAS[bi];
  }
  progress('Calcul du modèle… 100 %'); await sleep();
  const w = solveRidge(all.G, all.rx, all.ry, n, bestLam * N);
  return { n, mu, sd, wx: w.wx, wy: w.wy, lam: bestLam };
}

/* ---------- déroulé de l'étalonnage ---------- */
const CALIB_PTS = [[.06,.08],[.5,.08],[.94,.08],[.28,.3],[.72,.3],[.06,.5],[.5,.5],[.94,.5],[.28,.7],[.72,.7],
                   [.06,.92],[.28,.92],[.5,.92],[.72,.92],[.94,.92],[.5,.78]];
const TEST_PTS = [[.2,.2],[.8,.25],[.5,.6],[.15,.8],[.85,.85]];
const SETTLE_MS = 800, MIN_SAMPLES = 25, MAX_POINT_MS = 4000;
const PURSUIT_MS = 22000, PURSUIT_LAG = 0.13;        // tes yeux suivent le point avec ~0,13 s de retard
const pursuitPos = t => [0.5 + 0.44 * Math.sin(2 * Math.PI * t / 7.3), 0.5 + 0.42 * Math.sin(2 * Math.PI * t / 5.1 + 1.1)];

function startCalib() {
  try { if (!document.fullscreenElement) document.documentElement.requestFullscreen(); } catch (e) {}
  calib = { phase: 'intro', t0: performance.now(), i: 0, samples: [], pointSamples: [], test: [], order: shuffle(CALIB_PTS.slice()), group: 0 };
  calibEl.style.display = 'block';
  calibMsg.innerHTML = 'Garde la tête immobile, face à la caméra.<br>Regarde chaque point rouge <b>des yeux</b> jusqu’à ce qu’il disparaisse,<br>puis suis le point qui se déplace.';
}
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

function drawTarget(x, y, k, color) {
  cctx.fillStyle = color; cctx.globalAlpha = 0.35; cctx.beginPath(); cctx.arc(x, y, 8 + 30 * k, 0, Math.PI * 2); cctx.fill();
  cctx.globalAlpha = 1; cctx.beginPath(); cctx.arc(x, y, 9, 0, Math.PI * 2); cctx.fill();
  cctx.fillStyle = '#fff'; cctx.beginPath(); cctx.arc(x, y, 3, 0, Math.PI * 2); cctx.fill();
}

function keepNearMedian(ps) {
  if (ps.length < 5) return [];
  const med = j => { const a = ps.map(s => s.geo[j]).sort((p, q) => p - q); return a[a.length >> 1]; };
  const mu = med(0), mv = med(1);
  const kept = ps.filter(s => Math.abs(s.geo[0] - mu) < 0.04 && Math.abs(s.geo[1] - mv) < 0.04);
  return kept.length >= 5 ? kept : ps;
}

function runCalib(now) {
  const dpr = devicePixelRatio || 1, cw = innerWidth, ch = innerHeight;
  if (calibCv.width !== Math.round(cw * dpr) || calibCv.height !== Math.round(ch * dpr)) { calibCv.width = Math.round(cw * dpr); calibCv.height = Math.round(ch * dpr); }
  cctx.setTransform(dpr, 0, 0, dpr, 0, 0); cctx.clearRect(0, 0, cw, ch);
  const el = now - calib.t0;
  const good = gazeFeat && face && blink < BLINK_T;
  const sample = (x, y) => { const f = fullFeature(); return f ? { f, x, y, geo: gazeFeat, g: calib.group } : null; };

  if (calib.phase === 'intro') {
    if (el >= 3500) { calib.phase = 'fix'; calib.t0 = now; calibMsg.textContent = ''; }
    else if (el > 500) { cctx.fillStyle = '#fff'; cctx.font = '700 64px system-ui'; cctx.textAlign = 'center'; cctx.fillText(String(3 - Math.floor((el - 500) / 1000)), cw / 2, ch / 2 + 130); }
    return;
  }

  if (calib.phase === 'fix' || calib.phase === 'test') {
    const list = calib.phase === 'fix' ? calib.order : TEST_PTS;
    const [px, py] = list[calib.i];
    drawTarget(px * cw, py * ch, Math.max(0, 1 - el / (SETTLE_MS + 900)), calib.phase === 'fix' ? '#ff5d73' : '#7ee8ff');
    if (calib.phase === 'test' && calib.i === 0 && el < 1200) {
      cctx.fillStyle = '#cfd0e0'; cctx.font = '18px system-ui'; cctx.textAlign = 'center';
      cctx.fillText('Vérification : regarde les points bleus', cw / 2, ch / 2 - 40);
    }
    if (el > SETTLE_MS && good) { const s = sample(px, py); if (s) calib.pointSamples.push(s); }
    if ((el > SETTLE_MS + 900 && calib.pointSamples.length >= MIN_SAMPLES) || el > MAX_POINT_MS) {
      (calib.phase === 'fix' ? calib.samples : calib.test).push(...keepNearMedian(calib.pointSamples));
      calib.pointSamples = []; calib.i++; calib.t0 = now; calib.group++;
      if (calib.i >= list.length) {
        if (calib.phase === 'fix') { calib.phase = 'pursuit'; calib.t0 = now; }
        else finishCalib(cw, ch);
      }
    }
    return;
  }

  if (calib.phase === 'pursuit') {
    // 1 s immobile au départ, puis le point parcourt tout l'écran
    const t = Math.max(0, (el - 1000) / 1000);
    const [px, py] = pursuitPos(t);
    drawTarget(px * cw, py * ch, el < 1000 ? 1 - el / 1000 : 0, '#ffb347');
    if (el < 1200) { cctx.fillStyle = '#cfd0e0'; cctx.font = '18px system-ui'; cctx.textAlign = 'center'; cctx.fillText('Suis le point orange des yeux', cw / 2, ch / 2 - 40); }
    if (el > 1600 && good) {
      const [tx, ty] = pursuitPos(t - PURSUIT_LAG);
      const s = sample(tx, ty); if (s) { s.g = 1000 + Math.floor(t / 2); calib.samples.push(s); }   // groupes de 2 s
    }
    if (el > PURSUIT_MS + 1000) {
      calib.phase = 'compute'; calib.t0 = now;
      if (calib.samples.length < 250) return failCalib();
      trainGaze(calib.samples, cw, ch, t => { calibMsg.textContent = t; }).then(m => {
        gazeModel = m; calibMsg.textContent = ''; calib.phase = 'test'; calib.i = 0; calib.t0 = performance.now(); calib.group = 5000;
      });
    }
    return;
  }

  if (calib.phase === 'result' && el > 6000) { calib = null; calibEl.style.display = 'none'; }
}

function failCalib() {
  calib = null; calibEl.style.display = 'none'; gazeOn = false; $('btnGaze').textContent = '🎯 Suivi du regard : non';
  setStatus('Étalonnage raté : visage pas assez visible. Mets-toi face à la caméra, avec un peu plus de lumière, et réessaie.');
}

function finishCalib(cw, ch) {
  const errs = calib.test.map(s => { const [x, y] = predictRaw(gazeModel, s.f); return Math.hypot((x - s.x) * cw, (y - s.y) * ch); }).sort((a, b) => a - b);
  const med = errs.length ? errs[errs.length >> 1] : NaN, pct = med / Math.hypot(cw, ch) * 100;
  const verdict = pct < 6 ? 'très bon' : pct < 11 ? 'correct' : 'faible : ajoute de la lumière sur ton visage et réétalonne';
  calib.phase = 'compute2';
  // modèle final : on ajoute les points de vérification, avec le réglage déjà choisi
  trainGaze(calib.samples.concat(calib.test), cw, ch, () => {}, gazeModel.lam).then(m => {
    gazeModel = m; featF = null;
    calibMsg.innerHTML = `Précision mesurée : environ <b>${Math.round(med)} px</b> (${pct.toFixed(1)} % de l’écran), ${verdict}.<br>` +
      `${calib.samples.length + calib.test.length} mesures utilisées. Reste en plein écran et ne bouge pas trop ta chaise.`;
    calib.phase = 'result'; calib.t0 = performance.now();
    $('btnCalib').style.display = '';
  });
}

function drawGaze(now) {
  const dpr = devicePixelRatio || 1, cw = innerWidth, ch = innerHeight;
  if (gazeCv.width !== Math.round(cw * dpr) || gazeCv.height !== Math.round(ch * dpr)) { gazeCv.width = Math.round(cw * dpr); gazeCv.height = Math.round(ch * dpr); }
  gctx.setTransform(dpr, 0, 0, dpr, 0, 0); gctx.clearRect(0, 0, cw, ch);
  if (calib) { runCalib(now); if (calib && calib.phase !== 'result') return; }
  if (!gazeOn || !gazeModel || !gazeFeat || !face) return;
  const t = now / 1000;
  if (blink < BLINK_T) {
    const f = fullFeature();
    if (f) {
      const [x, y] = predictRaw(gazeModel, f);
      const gx = GAZE_F.x.filter(Math.min(1.02, Math.max(-0.02, x)) * cw, t);
      const gy = GAZE_F.y.filter(Math.min(1.02, Math.max(-0.02, y)) * ch, t);
      gazeTrail.push({ x: gx, y: gy, t: now });
    }
  }
  gazeTrail = gazeTrail.filter(p => now - p.t < 700);
  for (let i = 1; i < gazeTrail.length; i++) {
    const a = 1 - (now - gazeTrail[i].t) / 700;
    gctx.strokeStyle = `rgba(126,232,255,${a * 0.5})`; gctx.lineWidth = 6 * a; gctx.lineCap = 'round';
    gctx.beginPath(); gctx.moveTo(gazeTrail[i - 1].x, gazeTrail[i - 1].y); gctx.lineTo(gazeTrail[i].x, gazeTrail[i].y); gctx.stroke();
  }
  const g = gazeTrail[gazeTrail.length - 1];
  if (g) {
    gctx.fillStyle = 'rgba(126,232,255,.22)'; gctx.beginPath(); gctx.arc(g.x, g.y, 30, 0, Math.PI * 2); gctx.fill();
    gctx.strokeStyle = '#7ee8ff'; gctx.lineWidth = 3; gctx.beginPath(); gctx.arc(g.x, g.y, 30, 0, Math.PI * 2); gctx.stroke();
    gctx.fillStyle = '#fff'; gctx.beginPath(); gctx.arc(g.x, g.y, 4, 0, Math.PI * 2); gctx.fill();
  }
}

/* =========================================================
   Lecture labiale : forme de la bouche en direct + reconnaissance des mots que tu lui apprends
   (comparaison des mouvements de ta bouche avec tes enregistrements, par DTW)
   ========================================================= */
let lipOn = false;
const LIP_KEYS = ['jawOpen','mouthClose','mouthFunnel','mouthPucker','mouthLeft','mouthRight','mouthSmileLeft','mouthSmileRight',
  'mouthStretchLeft','mouthStretchRight','mouthRollLower','mouthRollUpper','mouthShrugLower','mouthShrugUpper','mouthPressLeft',
  'mouthPressRight','mouthLowerDownLeft','mouthLowerDownRight','mouthUpperUpLeft','mouthUpperUpRight','mouthDimpleLeft','mouthDimpleRight'];
const LIP_LEN = 40, LIP_REPS = 3;
const START_T = 0.03, STOP_T = 0.017, STOP_MS = 380, MIN_SEG_MS = 250, MAX_SEG_MS = 3500;
let lipTemplates = {};
try { lipTemplates = JSON.parse(localStorage.getItem('lipTemplates') || '{}'); } catch (e) { lipTemplates = {}; }
let lipPrev = null, lipAct = 0, lipSeg = null, lipLearnWord = null, lipLearnCount = 0, lipThr = null;
const lipEl = id => document.getElementById(id);

function saveLips() { try { localStorage.setItem('lipTemplates', JSON.stringify(lipTemplates)); } catch (e) {} lipThr = null; renderLipWords(); }

function lipVector(m) {
  const v = LIP_KEYS.map(k => m[k] || 0);
  if (face) {   // forme géométrique : ouverture et largeur de la bouche, relatives au visage
    const fw = Math.hypot(face[234].x - face[454].x, face[234].y - face[454].y) || 1;
    const mw = Math.hypot(face[61].x - face[291].x, face[61].y - face[291].y);
    const op = Math.hypot(face[13].x - face[14].x, face[13].y - face[14].y);
    v.push(mw / fw * 2, op / fw * 4);
  } else v.push(0, 0);
  return v;
}

function viseme(m, v) {
  const open = v[v.length - 1], round = (m.mouthFunnel || 0) + (m.mouthPucker || 0);
  const smile = ((m.mouthSmileLeft || 0) + (m.mouthSmileRight || 0) + (m.mouthStretchLeft || 0) + (m.mouthStretchRight || 0)) / 2;
  const press = (m.mouthPressLeft || 0) + (m.mouthPressRight || 0) + (m.mouthClose || 0);
  if (open < 0.06 && (press > 0.25 || (m.mouthRollLower || 0) < 0.2)) return (m.mouthRollLower || 0) > 0.3 ? 'F V' : 'M B P';
  if (round > 0.55 && open < 0.3) return 'OU';
  if (round > 0.35) return 'O';
  if (open > 0.35 || (m.jawOpen || 0) > 0.35) return 'A';
  if (smile > 0.3) return 'I É';
  if ((m.mouthRollLower || 0) > 0.3) return 'F V';
  return 'E';
}

function resample(seq, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = i * (seq.length - 1) / (n - 1), a = Math.floor(t), b = Math.min(seq.length - 1, a + 1), f = t - a;
    out.push(seq[a].map((x, k) => x * (1 - f) + seq[b][k] * f));
  }
  return out;
}

function dtw(A, B) {
  const n = A.length, w = 8, INF = 1e9;
  let prev = new Float64Array(n + 1).fill(INF), cur = new Float64Array(n + 1);
  prev[0] = 0;
  for (let i = 1; i <= n; i++) {
    cur.fill(INF);
    for (let j = Math.max(1, i - w); j <= Math.min(n, i + w); j++) {
      let d = 0; const a = A[i - 1], b = B[j - 1];
      for (let k = 0; k < a.length; k++) { const e = a[k] - b[k]; d += e * e; }
      cur[j] = Math.sqrt(d) + Math.min(prev[j], prev[j - 1], cur[j - 1]);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n] / n;
}

// seuil d'acceptation appris à partir de l'écart entre tes propres répétitions d'un même mot
function lipThreshold() {
  if (lipThr !== null) return lipThr;
  const d = [];
  for (const w in lipTemplates) { const t = lipTemplates[w];
    for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) d.push(dtw(t[i], t[j])); }
  lipThr = d.length ? (d.reduce((a, b) => a + b) / d.length) * 1.8 : Infinity;
  return lipThr;
}

function recognize(seq) {
  const scores = [];
  for (const w in lipTemplates) scores.push({ w, d: Math.min(...lipTemplates[w].map(t => dtw(seq, t))) });
  if (!scores.length) return null;
  scores.sort((a, b) => a.d - b.d);
  const best = scores[0], second = scores[1];
  const sure = best.d < lipThreshold() && (!second || best.d < second.d * 0.85);
  return { word: best.w, sure, d: best.d };
}

/* ---------- apprentissage automatique : le micro entend le mot, les lèvres donnent le mouvement ---------- */
const MAX_PER_WORD = 8;
let autoOn = false, rec = null, recentSegs = [], autoStats = { ok: 0, n: 0 };

function addTemplate(word, seq) {
  const t = (lipTemplates[word] = lipTemplates[word] || []);
  t.push(seq);
  if (t.length > MAX_PER_WORD) t.shift();          // garde les exemples les plus récents
}

function normWords(text) {
  return text.toLowerCase().replace(/[.,!?;:«»"()]/g, ' ').split(/\s+/).filter(Boolean);
}

function onHeard(text) {
  const now = performance.now();
  const words = normWords(text);
  if (!words.length) return;
  // segments de lèvres terminés dans les 4 dernières secondes, pas encore utilisés
  const cand = recentSegs.filter(s => !s.used && now - s.tEnd < 4000);
  let pairs = [];
  if (cand.length && cand.length === words.length) pairs = words.map((w, i) => [w, cand[i]]);
  else if (cand.length && words.length <= 3) {
    // une seule prise de bouche pour un mot ou une petite expression (« ça va ») : on garde la plus longue
    const best = cand.reduce((a, b) => (b.tEnd - b.tStart > a.tEnd - a.tStart ? b : a));
    pairs = [[words.join(' '), best]];
  }
  if (!pairs.length) { lipEl('lipInfo').textContent = `Entendu « ${text} » : parle mot par mot, avec une petite pause.`; return; }
  pairs.forEach(([w, s]) => {
    s.used = true;
    if (s.guess) { autoStats.n++; if (s.guess === w) autoStats.ok++; }
    addTemplate(w, s.seq);
  });
  saveLips();
  lipEl('lipInfo').textContent = `Entendu « ${text} » → appris (${pairs.map(p => p[0]).join(', ')})`;
  if (autoStats.n) lipEl('lipScore').textContent = `lèvres justes : ${autoStats.ok}/${autoStats.n}`;
}

function startAuto() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { lipEl('lipInfo').textContent = 'La reconnaissance vocale n’existe pas dans ce navigateur (utilise Chrome).'; return false; }
  rec = new SR(); rec.lang = 'fr-FR'; rec.continuous = true; rec.interimResults = false;
  rec.onresult = e => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) onHeard(e.results[i][0].transcript); };
  rec.onerror = e => { if (e.error === 'not-allowed') { lipEl('lipInfo').textContent = 'Micro refusé : autorise-le dans la barre d’adresse.'; stopAuto(); } };
  rec.onend = () => { if (autoOn) try { rec.start(); } catch (err) {} };     // relance après chaque pause
  try { rec.start(); } catch (err) {}
  return true;
}
function stopAuto() { autoOn = false; if (rec) { rec.onend = null; try { rec.stop(); } catch (e) {} } rec = null;
  lipEl('lipAuto').textContent = '🎤 Apprendre tout seul : non'; }

function onSegment(frames, tStart, tEnd) {
  const seq = resample(frames, LIP_LEN);
  if (autoOn && !lipLearnWord) {
    const r = Object.keys(lipTemplates).length ? recognize(seq) : null;
    recentSegs.push({ seq, tStart, tEnd, guess: r && r.sure ? r.word : null });
    recentSegs = recentSegs.filter(s => performance.now() - s.tEnd < 8000);
    if (r) { const txt = lipEl('lipText'); txt.textContent = (txt.textContent + ' ' + (r.sure ? r.word : '(' + r.word + ' ?)')).trim(); }
    return;
  }
  if (lipLearnWord) {
    addTemplate(lipLearnWord, seq);
    lipLearnCount++;
    if (lipLearnCount >= LIP_REPS) {
      lipEl('lipInfo').textContent = `« ${lipLearnWord} » appris ✓  Tu peux en apprendre un autre ou articuler.`;
      lipLearnWord = null; saveLips();
    } else lipEl('lipInfo').textContent = `Encore : articule « ${lipLearnWord} » (${lipLearnCount + 1}/${LIP_REPS})`;
    return;
  }
  const r = recognize(seq);
  if (!r) { lipEl('lipInfo').textContent = 'Aucun mot appris pour l’instant.'; return; }
  const txt = lipEl('lipText');
  txt.textContent = (txt.textContent + ' ' + (r.sure ? r.word : '(' + r.word + ' ?)')).trim();
  lipEl('lipInfo').textContent = r.sure ? `Reconnu : « ${r.word} »` : `Pas sûr, peut-être « ${r.word} »`;
}

function lipFrame(m, now) {
  const v = lipVector(m);
  lipEl('viseme').textContent = viseme(m, v);
  if (lipPrev) {
    let d = 0; for (let k = 0; k < v.length; k++) d += Math.abs(v[k] - lipPrev[k]);
    lipAct = lipAct * 0.7 + (d / v.length * 6) * 0.3;
  }
  lipPrev = v;
  lipEl('lipMeter').firstElementChild.style.width = Math.min(100, lipAct / START_T * 50) + '%';
  if (!lipSeg) {
    if (lipAct > START_T) lipSeg = { t0: now, last: now, frames: [v] };
  } else {
    lipSeg.frames.push(v);
    if (lipAct > STOP_T) lipSeg.last = now;
    const dur = now - lipSeg.t0;
    if (now - lipSeg.last > STOP_MS || dur > MAX_SEG_MS) {
      const keep = Math.max(2, lipSeg.frames.length - Math.round(STOP_MS / 33));   // retire le silence de la fin
      const frames = lipSeg.frames.slice(0, keep);
      const segStart = lipSeg.t0;
      lipSeg = null;
      if (dur - STOP_MS >= MIN_SEG_MS && frames.length >= 5) onSegment(frames, segStart, now - STOP_MS);
    }
  }
}

function renderLipWords() {
  const box = lipEl('lipWords'); box.innerHTML = '';
  Object.keys(lipTemplates).forEach(w => {
    const s = document.createElement('span');
    s.textContent = `${w} (${lipTemplates[w].length})`;
    const x = document.createElement('b'); x.textContent = '×'; x.title = 'oublier ce mot';
    x.onclick = () => { delete lipTemplates[w]; saveLips(); };
    s.appendChild(x); box.appendChild(s);
  });
}
renderLipWords();

/* =========================================================
   Modèle français de lecture labiale (programme Python lancé par lancer_tout.bat)
   La page filme une phrase avec la même caméra et l'envoie au serveur local.
   ========================================================= */
let modelSrv = null, mrec = null, mchunks = [], mT0 = 0, mTimer = null;
// 1) ton PC si lancer_tout.bat tourne (même adresse, ou 127.0.0.1 depuis le site en ligne)
// 2) sinon le serveur en ligne sur Hugging Face, utilisable par tout le monde, même sur téléphone
const IS_LOCAL_PAGE = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
const IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && innerWidth < 900);
const MODEL_LOCALS = IS_LOCAL_PAGE ? [''] : (IS_MOBILE ? [] : ['http://127.0.0.1:8765']);
const MODEL_ONLINE = '';
let MODEL_BASE = MODEL_LOCALS.length ? MODEL_LOCALS[0] : MODEL_ONLINE;
const MODEL_MAX_MS = 15000, MODEL_MIN_MS = 800;

function modelUI(text, disabled, info) {
  const b = document.getElementById('lipModel');
  b.textContent = text; b.disabled = !!disabled;
  if (info !== undefined) document.getElementById('lipModelInfo').textContent = info;
}

async function fetchEtat(base, ms) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(base + '/etat', { cache: 'no-store', signal: c.signal }); return await r.json(); }
  finally { clearTimeout(t); }
}

async function checkModel() {
  // ton PC en priorité (plus rapide), sinon le serveur en ligne
  const bases = [...MODEL_LOCALS]; if (MODEL_ONLINE) bases.push(MODEL_ONLINE);
  for (const base of bases) {
    const online = !!MODEL_ONLINE && base === MODEL_ONLINE;
    if (online) modelUI('🧠 Modèle français : connexion…', true, 'Réveil du serveur en ligne (jusqu’à une minute la première fois)…');
    try {
      const j = await fetchEtat(base, online ? 90000 : 2500);
      MODEL_BASE = base; modelSrv = j;
      if (j.erreur) { modelUI('🧠 Modèle français : erreur', true, j.erreur); return; }
      if (!j.pret) { modelUI('🧠 Modèle français : chargement…', true, ''); setTimeout(checkModel, 3000); return; }
      if (!mrec) modelUI('🧠 Lire une phrase (L)', false, online
        ? 'Serveur en ligne : ta phrase filmée y est envoyée pour être lue (10 à 30 s), puis effacée.'
        : 'Calcul sur ton PC : ' + j.calcul);
      return;
    } catch (e) { /* on essaie le suivant */ }
  }
  modelUI('🧠 Modèle français : sur PC seulement', true, IS_MOBILE
    ? 'La lecture labiale française arrive bientôt sur téléphone. Les mots appris ci-dessous marchent déjà.'
    : 'Pour l’instant, lance lancer_tout.bat sur ton PC (dossier lecture_levres), puis recharge la page.');
}

function toggleModelRec() {
  if (!modelSrv || !modelSrv.pret) return;
  if (!video.srcObject) { modelUI('🧠 Lire une phrase (L)', false, 'Démarre d’abord la caméra.'); return; }
  if (mrec) { if (mrec.state === 'recording') mrec.stop(); return; }
  mchunks = [];
  const types = ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm', 'video/mp4'];   // mp4 : iPhone
  const mimeType = types.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
  try { mrec = new MediaRecorder(video.srcObject, { mimeType, videoBitsPerSecond: (MODEL_ONLINE && MODEL_BASE === MODEL_ONLINE) ? 2500000 : 6000000 }); }
  catch (e) { modelUI('🧠 Lire une phrase (L)', false, 'Enregistrement impossible : ' + e.message); mrec = null; return; }
  mrec.ondataavailable = e => { if (e.data && e.data.size) mchunks.push(e.data); };
  mrec.onstop = sendClip;
  mrec.start(250);
  mT0 = performance.now();
  view.style.outline = '5px solid #ff3b3b';
  modelUI('⏹ Fin de la phrase (L)', false, 'Enregistrement… dis ta phrase, bouche bien visible.');
  mTimer = setTimeout(() => { if (mrec && mrec.state === 'recording') mrec.stop(); }, MODEL_MAX_MS);
}

async function sendClip() {
  clearTimeout(mTimer);
  view.style.outline = '';
  const dur = performance.now() - mT0;
  const blob = new Blob(mchunks, { type: (mchunks[0] && mchunks[0].type) || 'video/webm' });
  mrec = null; mchunks = [];
  if (dur < MODEL_MIN_MS) { modelUI('🧠 Lire une phrase (L)', false, 'Phrase trop courte.'); return; }
  modelUI('🧠 Lecture des lèvres…', true, `Analyse de ${(dur / 1000).toFixed(1)} s de vidéo…`);
  try {
    const r = await fetch(MODEL_BASE + '/lire', { method: 'POST', body: blob, headers: { 'Content-Type': blob.type || 'video/webm' } });
    const j = await r.json();
    if (j.erreur) throw new Error(j.erreur);
    const txt = lipEl('lipText');
    txt.textContent = (txt.textContent + ' 🧠 ' + j.texte).trim();
    modelUI('🧠 Lire une phrase (L)', false, `Lu en ${j.secondes} s : « ${j.texte} »`);
  } catch (e) {
    modelUI('🧠 Lire une phrase (L)', false, 'Erreur : ' + e.message);
  }
}

