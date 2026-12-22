// filtre « One Euro » : très stable à l'arrêt, réactif quand ça bouge
class OneEuro {
  constructor(minCut = 1.5, beta = 0.05, dCut = 1.0) { this.minCut = minCut; this.beta = beta; this.dCut = dCut; this.x = null; this.dx = 0; this.t = 0; }
  a(cut, dt) { const r = 2 * Math.PI * cut * dt; return r / (r + 1); }
  filter(x, t) {
    if (this.x === null || t - this.t > 0.5) { this.x = x; this.dx = 0; this.t = t; return x; }
    const dt = Math.max(t - this.t, 1e-3); this.t = t;
    const dx = (x - this.x) / dt;
    this.dx += this.a(this.dCut, dt) * (dx - this.dx);
    const cut = this.minCut + this.beta * Math.abs(this.dx);
    this.x += this.a(cut, dt) * (x - this.x);
    return this.x;
  }
}

const video = document.getElementById('cam');
const view = document.getElementById('view');
const glCanvas = document.getElementById('gl');
const canvas = document.getElementById('out');      // calque 2D : mains, reflets, étoiles
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const debugEl = document.getElementById('debug');
const sensEl = document.getElementById('sens');

let showVideo = true, showTrail = false, fxAuto = false, forceFx = false, running = false;
let W = 1280, H = 720;

/* =========================================================
   Rendu vidéo WebGL : déformation des yeux + filtre BD
   ========================================================= */
const gl = glCanvas.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true });
let prog, tex, U = {};
const VS = `attribute vec2 a; varying vec2 v_uv;
void main(){ v_uv = vec2((a.x + 1.0) * 0.5, (1.0 - a.y) * 0.5); gl_Position = vec4(a, 0.0, 1.0); }`;
const FS = `precision highp float;
varying vec2 v_uv;
uniform sampler2D u_tex, u_mask, u_tiles;
uniform vec2 u_res;
uniform vec4 u_eyeA, u_eyeB;   // x, y, rayon horizontal, force
uniform vec3 u_axA, u_axB;     // cos, sin de l'inclinaison de la tête, rapport largeur/hauteur
uniform float u_show, u_time;
uniform float u_puz;           // 0 = image normale, 1 = puzzle mal emboîté
uniform vec4 u_face;           // ellipse du visage à flouter (centre, rayons) ; rayon 0 = pas de flou
uniform vec4 u_bar;            // barre noire sur les yeux : centre, demi-longueur, demi-épaisseur ; 0 = pas de barre
uniform vec2 u_barDir;         // direction des yeux (cos, sin)
uniform float u_decor;         // 0 aucun, 1 flou, 2 coucher de soleil, 3 espace, 4 néon, 5 violet
uniform float u_maskInv;       // 1 si le masque est inversé
vec2 bulge(vec2 p, vec4 e, vec3 ax){
  if (e.z <= 0.0) return p;
  vec2 d = p - e.xy;
  vec2 l = vec2(dot(d, ax.xy), dot(d, vec2(-ax.y, ax.x)));   // repère de l'œil
  float t = length(vec2(l.x, l.y * ax.z)) / e.z;
  if (t >= 1.0) return p;
  float s = 1.0 - t * t;
  return e.xy + d * (1.0 - e.w * s * s);      // < 1 au centre = loupe, lissé jusqu'au bord
}
vec3 samp(vec2 q){ return texture2D(u_tex, clamp(q / u_res, 0.0, 1.0)).rgb; }
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 soft(vec2 q, float r){
  vec3 s = vec3(0.0);
  for (int i = 0; i < 5; i++) for (int j = 0; j < 5; j++) s += samp(q + (vec2(float(i), float(j)) - 2.0) * r);
  return s / 25.0;
}
vec3 decor(vec2 q){
  vec2 uv = q / u_res;
  if (u_decor < 1.5) return soft(q, u_res.x * 0.012);                       // arrière-plan flou
  if (u_decor < 2.5) {                                                     // coucher de soleil
    vec3 c = mix(vec3(0.30, 0.08, 0.45), vec3(1.0, 0.52, 0.28), smoothstep(0.0, 0.6, uv.y));
    vec2 a = vec2((uv.x - 0.5) * u_res.x / u_res.y, uv.y - 0.52);
    float sun = smoothstep(0.2, 0.195, length(a));
    float bands = uv.y > 0.47 ? step(0.38, fract(uv.y * 48.0)) : 1.0;
    c = mix(c, mix(vec3(1.0, 0.92, 0.45), vec3(1.0, 0.35, 0.4), smoothstep(0.32, 0.6, uv.y)), sun * bands);
    if (uv.y > 0.62) {
      c = mix(vec3(0.12, 0.05, 0.28), vec3(0.25, 0.1, 0.4), (uv.y - 0.62) * 2.0);
      float w = smoothstep(0.96, 1.0, sin(uv.y * 260.0 + u_time * 1.5 + sin(uv.x * 25.0) * 2.0));
      c += w * vec3(1.0, 0.55, 0.35) * (0.25 + 0.6 * smoothstep(0.25, 0.0, abs(uv.x - 0.5)));
    }
    return c;
  }
  if (u_decor < 3.5) {                                                     // espace
    vec3 c = vec3(0.01, 0.01, 0.05);
    c += 0.22 * vec3(0.55, 0.2, 0.85) * smoothstep(0.55, 0.0, length(uv - vec2(0.72, 0.3)));
    c += 0.18 * vec3(0.1, 0.45, 0.85) * smoothstep(0.5, 0.0, length(uv - vec2(0.22, 0.75)));
    vec2 cell = floor(q / 7.0);
    float h = hash(cell);
    if (h > 0.982) {
      float tw = 0.6 + 0.4 * sin(u_time * 3.0 + h * 120.0);
      c += vec3(1.0) * tw * smoothstep(0.4, 0.0, length(fract(q / 7.0) - 0.5)) * (h - 0.982) / 0.018;
    }
    return c;
  }
  if (u_decor < 4.5) {                                                     // néon (grille rétro)
    vec3 c = mix(vec3(0.04, 0.0, 0.1), vec3(0.4, 0.02, 0.4), smoothstep(0.0, 0.55, uv.y));
    float sun = smoothstep(0.17, 0.165, length(vec2((uv.x - 0.5) * u_res.x / u_res.y, uv.y - 0.42)));
    if (uv.y < 0.55) c = mix(c, mix(vec3(1.0, 0.85, 0.3), vec3(1.0, 0.2, 0.6), smoothstep(0.25, 0.55, uv.y)), sun);
    if (uv.y > 0.55) {
      float h = uv.y - 0.55, z = 0.08 / h;
      float gx = abs(fract((uv.x - 0.5) * z * 4.0) - 0.5), gz = abs(fract(z * 1.5 - u_time * 0.6) - 0.5);
      float grid = max(smoothstep(0.44, 0.5, gx), smoothstep(0.44, 0.5, gz)) * smoothstep(0.0, 0.1, h);
      c = vec3(0.03, 0.0, 0.08) + grid * vec3(1.0, 0.2, 0.9);
    }
    return c;
  }
  return mix(vec3(0.42, 0.2, 0.75), vec3(0.12, 0.25, 0.7), uv.y) * (1.0 - 0.35 * length(uv - 0.5));   // violet
}
void main(){
  vec2 p = v_uv * u_res;
  float edge = 0.0;
  if (u_puz > 0.0) {                       // puzzle : chaque pièce montre une autre pièce, tournée et décalée
    vec2 ts = u_res / vec2(6.0, 4.0);
    vec2 cell = floor(p / ts);
    vec4 d = texture2D(u_tiles, (cell + 0.5) / vec2(6.0, 4.0));
    float idx = floor(d.r * 25.5 + 0.5);
    float ang = (d.g - 0.5) * 0.5 * u_puz;
    vec2 off = (d.ba - 0.5) * 0.16 * ts * u_puz;
    vec2 l = p - (cell + 0.5) * ts - off;
    float cs = cos(ang), sn = sin(ang);
    l = vec2(cs * l.x + sn * l.y, -sn * l.x + cs * l.y);
    vec2 hs = ts * 0.5 * (0.93 + 0.035 * sin(l.yx / ts.yx * 9.0 + cell.x * 3.1 + cell.y * 1.7));
    vec2 ex = hs - abs(l);
    if (ex.x < 0.0 || ex.y < 0.0) { gl_FragColor = vec4(0.05, 0.04, 0.07, 1.0); return; }
    edge = 1.0 - smoothstep(0.0, 7.0, min(ex.x, ex.y));
    vec2 src = u_puz > 0.15 ? vec2(mod(idx, 6.0), floor(idx / 6.0)) : cell;
    p = (src + 0.5) * ts + l;
  }
  vec2 q = bulge(bulge(p, u_eyeA, u_axA), u_eyeB, u_axB);
  vec3 c = samp(q);
  if (u_face.z > 0.0 && length((q - u_face.xy) / u_face.zw) < 1.0) {   // flou façon télé : gros pixels
    float blk = max(8.0, u_face.z / 5.0);
    c = soft((floor(q / blk) + 0.5) * blk, blk * 0.18);
  }
  if (u_bar.z > 0.0) {                     // barre noire sur les yeux
    vec2 d = q - u_bar.xy;
    vec2 l = vec2(dot(d, u_barDir), dot(d, vec2(-u_barDir.y, u_barDir.x)));
    if (abs(l.x) < u_bar.z && abs(l.y) < u_bar.w) c = vec3(0.0);
  }
  if (u_decor > 0.5) {                     // décor : on garde la personne, on remplace le fond
    float m = texture2D(u_mask, clamp(q / u_res, 0.0, 1.0)).r;
    m = smoothstep(0.35, 0.75, u_maskInv > 0.5 ? 1.0 - m : m);
    if (m < 0.999) c = mix(decor(q), c, m);
  }
  c *= u_show;
  gl_FragColor = vec4(mix(c, c * 0.4, edge), 1.0);
}`;

function initGL() {
  if (!gl) return false;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog); gl.useProgram(prog);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(k => gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  ['u_res','u_eyeA','u_eyeB','u_axA','u_axB','u_show','u_time','u_puz','u_face','u_bar','u_barDir','u_decor','u_maskInv','u_tex','u_mask','u_tiles'].forEach(n => U[n] = gl.getUniformLocation(prog, n));
  gl.uniform1i(U.u_tex, 0); gl.uniform1i(U.u_mask, 1); gl.uniform1i(U.u_tiles, 2);
  const dataTex = (w, h, fmt, data) => {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(k => gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, fmt === gl.RGBA ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, fmt === gl.RGBA ? gl.NEAREST : gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt, w, h, 0, fmt, gl.UNSIGNED_BYTE, data);
    return t;
  };
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  maskTex = dataTex(1, 1, gl.LUMINANCE, new Uint8Array([255]));
  tilesTex = dataTex(6, 4, gl.RGBA, new Uint8Array(6 * 4 * 4));
  return true;
}

function renderGL(eyeA, eyeB, axA, axB, fxs) {
  gl.viewport(0, 0, W, H);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, maskTex);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tilesTex);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
  gl.uniform2f(U.u_res, W, H);
  gl.uniform4fv(U.u_eyeA, eyeA); gl.uniform4fv(U.u_eyeB, eyeB);
  gl.uniform3fv(U.u_axA, axA); gl.uniform3fv(U.u_axB, axB);
  gl.uniform1f(U.u_show, showVideo ? 1 : 0);
  gl.uniform1f(U.u_time, performance.now() / 1000);
  gl.uniform1f(U.u_puz, fxs.puz);
  gl.uniform4fv(U.u_face, fxs.face);
  gl.uniform4fv(U.u_bar, fxs.bar); gl.uniform2fv(U.u_barDir, fxs.barDir);
  gl.uniform1f(U.u_decor, fxs.decor);
  gl.uniform1f(U.u_maskInv, maskInvert ? 1 : 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

/* =========================================================
   Effets : puzzle, flou du visage, décor
   ========================================================= */
let maskTex = null, tilesTex = null, maskReady = false, maskInvert = false, maskChecked = 0, maskBuf = null;
let segmenter = null, segLoading = false, visionLib = null, filesetG = null;
const SEG_MODEL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';
const DECORS = [
  { nom: 'aucun', icon: '🚫' }, { nom: 'Fond flou', icon: '🌫' }, { nom: 'Coucher de soleil', icon: '🌅' },
  { nom: 'Espace', icon: '🌌' }, { nom: 'Néon', icon: '🕹' }, { nom: 'Violet', icon: '🟣' },
];
let decorIdx = 0, faceHide = 0, faceBox = null, lastEyes = null;
const HIDES = ['non', 'flou télé', 'barre noire'];
const PUZZLE_MS = 10000;
let puzzleT0 = -1e9;

function puzzleAmount(now) {
  const e = now - puzzleT0;
  if (e < 0 || e > PUZZLE_MS) return 0;
  if (e < 350) return e / 350;
  if (e > PUZZLE_MS - 500) return (PUZZLE_MS - e) / 500;
  return 1;
}
function startPuzzle() {
  // pièces mélangées (chacune montre une autre pièce), légèrement tournées et décalées
  const idx = [...Array(24).keys()];
  for (let i = 23; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  const data = new Uint8Array(24 * 4);
  idx.forEach((v, i) => { data[i * 4] = v * 10; data[i * 4 + 1] = Math.round(Math.random() * 255);
    data[i * 4 + 2] = Math.round(Math.random() * 255); data[i * 4 + 3] = Math.round(Math.random() * 255); });
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tilesTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 6, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.activeTexture(gl.TEXTURE0);
  puzzleT0 = performance.now();
  toast('🧩 Puzzle !');
}

function setMask(f, w, h) {
  if (!maskBuf || maskBuf.length !== w * h) maskBuf = new Uint8Array(w * h);
  for (let i = 0; i < f.length; i++) maskBuf[i] = f[i] * 255;
  // sens du masque vérifié sur ton visage : le centre du visage doit être « personne »
  if (faceBox && maskChecked < 20) {
    const cx = Math.min(w - 1, Math.max(0, Math.round(faceBox[0] / W * w))), cy = Math.min(h - 1, Math.max(0, Math.round(faceBox[1] / H * h)));
    const centre = f[cy * w + cx], coins = (f[0] + f[w - 1] + f[(h - 1) * w] + f[h * w - 1]) / 4;
    if (Math.abs(centre - coins) > 0.4) { maskInvert = centre < coins; maskChecked++; }
  }
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, maskTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, w, h, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, maskBuf);
  gl.activeTexture(gl.TEXTURE0);
  maskReady = true;
}
async function ensureSegmenter() {
  if (segmenter || segLoading || !visionLib) return;
  segLoading = true;
  const make = d => visionLib.ImageSegmenter.createFromOptions(filesetG, {
    baseOptions: { modelAssetPath: SEG_MODEL, delegate: d }, runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false });
  try { segmenter = await make('GPU'); } catch (e) { try { segmenter = await make('CPU'); } catch (e2) { toast('Décor indisponible'); } }
  segLoading = false;
}
function setDecor(i) {
  decorIdx = (i + DECORS.length) % DECORS.length;
  const d = DECORS[decorIdx];
  $('btnDecor').textContent = '🏞 Arrière-plan : ' + (decorIdx ? d.nom : 'aucun');
  if (decorIdx) ensureSegmenter();
  updateChips();
  return d;
}
function setFaceHide(i) {
  faceHide = (i + HIDES.length) % HIDES.length;
  $('btnBlur').textContent = '🙈 Cacher le visage : ' + HIDES[faceHide];
  updateChips();
}

/* =========================================================
   Mains
   ========================================================= */
const FINGERS = [
  { idx: [0,1,2,3,4],   color: '#ff5d73' },
  { idx: [5,6,7,8],     color: '#ffb347' },
  { idx: [9,10,11,12],  color: '#f6e05e' },
  { idx: [13,14,15,16], color: '#4ade80' },
  { idx: [17,18,19,20], color: '#38bdf8' },
];
const PALM = [[0,5],[5,9],[9,13],[13,17],[0,17]];
const TIPS = [4, 8, 12, 16, 20];
const TRAIL_MS = 1400;
let trails = {}, handLms = [];
// image éclaircie, utilisée seulement pour détecter les mains (ta pièce est sombre)
const bright = document.createElement('canvas');
const bctx = bright.getContext('2d');
// suivi stable : chaque main garde sa place (gauche / droite), points lissés, courte tenue si elle disparaît
const HAND_HOLD_MS = 200;
const HAND_CONFIRM = 3;   // une main doit être vue 3 images de suite avant d'être dessinée
let handRes = null;
let slots = [];   // { label, filters, pts, seen }

/* =========================================================
   Modèles MediaPipe (une seule bibliothèque)
   ========================================================= */
const TASKS = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const HAND_MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
let handLandmarker = null, faceLandmarker = null, lastVideoTime = -1;
const POSE_MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
let poseLandmarker = null, poseLoading = false, bodyOn = false, bodyPts = null, bodySeen = 0, bodyFilters = null;

async function loadModels() {
  let vision, fileset;
  try {
    vision = await import(TASKS + '/vision_bundle.mjs');
    fileset = await vision.FilesetResolver.forVisionTasks(TASKS + '/wasm');
  } catch (e) { setStatus('Bibliothèque indisponible : ' + e.message); return; }
  visionLib = vision; filesetG = fileset;
  if (decorIdx) ensureSegmenter();
  if (bodyOn) ensurePose();
  const both = async make => { try { return await make('GPU'); } catch (e) { return await make('CPU'); } };
  try {
    handLandmarker = await both(d => vision.HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: HAND_MODEL, delegate: d }, runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.7, minHandPresenceConfidence: 0.7, minTrackingConfidence: 0.5 }));
  } catch (e) { setStatus('Mains indisponibles : ' + e.message); }
  try {
    faceLandmarker = await both(d => vision.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: FACE_MODEL, delegate: d }, runningMode: 'VIDEO', numFaces: 1,
      outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true }));
    debugEl.textContent = 'Visage : prêt, tire la langue';
  } catch (e) { debugEl.textContent = 'Visage indisponible : ' + e.message; }
}

/* =========================================================
   Détection de la grimace (bouche ouverte + couleur de la langue)
   ========================================================= */
let lastFaceT = 0;
let face = null, jaw = 0, tongue = 0, tongueBase = 0.1, tongueAmt = 0;   // tongueAmt : 0 = langue rentrée, 1 = langue sortie au maximum
const probe = document.createElement('canvas');
probe.width = 640; probe.height = 360;
const pctx = probe.getContext('2d', { willReadFrequently: true });
let frameNo = 0;

function meanRGB(x0, y0, w, h) {
  const d = pctx.getImageData(x0, y0, w, h).data;
  let r = 0, g = 0, b = 0, n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
  return { r: r / n, g: g / n, b: b / n };
}

function measureTongue() {
  const sx = probe.width, sy = probe.height;
  const pt = i => ({ x: face[i].x * sx, y: face[i].y * sy });
  const cL = pt(61), cR = pt(291), top = pt(13), lipLow = pt(17), chin = pt(152);
  const mw = Math.hypot(cL.x - cR.x, cL.y - cR.y);
  // zone : de la lèvre du haut jusqu'au menton, entre les coins de la bouche
  const x0 = Math.max(0, Math.floor(Math.min(cL.x, cR.x)));
  const x1 = Math.min(sx, Math.ceil(Math.max(cL.x, cR.x)));
  const y0 = Math.max(0, Math.floor(top.y));
  const y1 = Math.min(sy, Math.ceil(lipLow.y + (chin.y - lipLow.y) * 0.9));
  const w = x1 - x0, h = y1 - y0;
  if (w < 4 || h < 4) return 0;
  pctx.drawImage(video, 0, 0, sx, sy);
  // référence : couleur de ta peau sur les deux joues (s'adapte à la lumière de la pièce)
  const cs = Math.max(3, Math.round(mw * 0.25));
  const ref = [50, 280].map(i => { const c = pt(i);
    return meanRGB(Math.max(0, Math.round(c.x - cs / 2)), Math.max(0, Math.round(c.y - cs / 2)), cs, cs); });
  const R = (ref[0].r + ref[1].r) / 2, G = (ref[0].g + ref[1].g) / 2, B = (ref[0].b + ref[1].b) / 2;
  const skinRatio = R / (R + G + B + 1), skinBright = (R + G + B) / 3;
  const d = pctx.getImageData(x0, y0, w, h).data;
  let n = 0, red = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2], s = r + g + b + 1;
    n++;
    // plus rouge que ta peau, et pas noir (barbe, intérieur de la bouche)
    if (r / s > skinRatio + 0.05 && s / 3 > skinBright * 0.35 && r > g * 1.15) red++;
  }
  return n ? red / n : 0;
}

function updateFace(r) {
  const nowF = performance.now();
  if (r.faceLandmarks && r.faceLandmarks[0]) { face = r.faceLandmarks[0]; lastFaceT = nowF; }
  else if (nowF - lastFaceT > 250) face = null;
  else return;
  if (!face) { tongueAmt = 0; debugEl.textContent = 'Visage : non détecté'; return; }
  const m = {};
  ((r.faceBlendshapes && r.faceBlendshapes[0]) ? r.faceBlendshapes[0].categories : []).forEach(c => m[c.categoryName] = c.score);
  jaw = m.jawOpen || 0;
  blink = Math.min(m.eyeBlinkLeft || 0, m.eyeBlinkRight || 0);
  if (lipOn) lipFrame(m, performance.now());
  // direction du regard estimée par le modèle de visage (fiable même quand les paupières cachent l'iris)
  eyeBS = [(m.eyeLookDownLeft || 0) - (m.eyeLookUpLeft || 0), (m.eyeLookDownRight || 0) - (m.eyeLookUpRight || 0),
           (m.eyeLookInLeft || 0) - (m.eyeLookOutLeft || 0), (m.eyeLookOutRight || 0) - (m.eyeLookInRight || 0),
           m.eyeBlinkLeft || 0, m.eyeBlinkRight || 0];
  const mt = r.facialTransformationMatrixes && r.facialTransformationMatrixes[0];
  faceMatrix = mt ? (mt.data || mt) : null;
  gazeFeat = computeGazeFeatures();
  tongue = tongue * 0.15 + measureTongue() * 0.85;
  // référence apprise bouche fermée (couleur des lèvres seules)
  // n'apprend que quand il n'y a visiblement pas de langue : descend vite, monte très lentement
  if (tongue < tongueBase) tongueBase = tongueBase * 0.9 + tongue * 0.1;
  else if (jaw < 0.03 && tongue < tongueBase + 0.04) tongueBase = Math.min(0.3, tongueBase * 0.995 + tongue * 0.005);
  const sens = +sensEl.value;                       // 1 = peu sensible, 10 = très sensible
  const score = tongue - tongueBase;
  const start = 0.16 - sens * 0.012;                // à partir de là, les yeux commencent à grossir
  const span = 0.26 - sens * 0.015;                 // écart pour arriver au maximum
  tongueAmt = Math.max(0, Math.min(1, (score - start) / span));
  debugEl.textContent = `Langue ${Math.max(0, score).toFixed(2)} → yeux ${Math.round(tongueAmt * 100)} %`;
}

function makeFilters() {
  const f = [];
  for (let i = 0; i < 21; i++) f.push({ x: new OneEuro(1.7, 8), y: new OneEuro(1.7, 8) });
  return f;
}

// zone bas du visage (nez → menton) : une « main » qui tient presque entièrement dedans, c'est ta bouche ou ta langue
function isMouthGhost(lm) {
  if (!face) return false;
  const top = face[1].y, bot = face[152].y;
  const fw = Math.abs(face[234].x - face[454].x);
  const x0 = Math.min(face[61].x, face[291].x) - fw * 0.18, x1 = Math.max(face[61].x, face[291].x) + fw * 0.18;
  const inside = lm.filter(p => p.x > x0 && p.x < x1 && p.y > top && p.y < bot + fw * 0.1).length;
  let hx0 = 1, hx1 = 0, hy0 = 1, hy1 = 0;
  lm.forEach(p => { hx0 = Math.min(hx0, p.x); hx1 = Math.max(hx1, p.x); hy0 = Math.min(hy0, p.y); hy1 = Math.max(hy1, p.y); });
  const handSize = Math.max(hx1 - hx0, hy1 - hy0);
  return inside >= 15 && handSize < fw * 0.9;     // petite et dans la bouche → pas une vraie main
}

function updateHands(lms, hd, ts) {
  const t = ts / 1000;
  const used = new Set();
  lms.forEach((lm, i) => {
    const cat = hd[i] && hd[i][0] ? hd[i][0] : null;
    const label = cat ? cat.categoryName : '?';
    if ((cat && cat.score < 0.75) || isMouthGhost(lm)) return;
    // même main que l'image d'avant : même côté, sinon la plus proche du poignet
    let best = -1, bestD = Infinity;
    slots.forEach((s, j) => {
      if (used.has(j)) return;
      const d = Math.hypot(s.pts[0].x - lm[0].x, s.pts[0].y - lm[0].y) + (s.label === label ? 0 : 0.25);
      if (d < bestD) { bestD = d; best = j; }
    });
    if (best < 0 || bestD > 0.45) { slots.push({ label, filters: makeFilters(), pts: lm, seen: ts, id: Math.random(), hits: 0 }); best = slots.length - 1; }
    const s = slots[best]; used.add(best);
    s.label = label; s.seen = ts; s.hits = (s.hits || 0) + 1;
    s.pts = lm.map((p, k) => ({ x: s.filters[k].x.filter(p.x, t), y: s.filters[k].y.filter(p.y, t) }));
  });
  slots = slots.filter(s => ts - s.seen < HAND_HOLD_MS);
  handLms = slots.filter(s => s.hits >= HAND_CONFIRM);
}

function updateModels() {
  if (video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;
  frameNo++;
  const ts = performance.now();
  if (handLandmarker && !calib) {
    if (bright.width !== W) { bright.width = W; bright.height = H; }
    bctx.filter = 'brightness(1.35) contrast(1.1)';
    bctx.drawImage(video, 0, 0, W, H);
    handRes = handLandmarker.detectForVideo(bright, ts);
  }
  if (faceLandmarker) updateFace(faceLandmarker.detectForVideo(video, ts));
  if (decorIdx && segmenter) {
    try {
      const r = segmenter.segmentForVideo(video, ts);
      const m = r && r.confidenceMasks && r.confidenceMasks[0];
      if (m) setMask(m.getAsFloat32Array(), m.width, m.height);
      if (r && r.close) r.close();
    } catch (e) {}
  }
  if (bodyOn && poseLandmarker) {
    try { const r = poseLandmarker.detectForVideo(video, ts); if (r.landmarks && r.landmarks[0]) setBody(r.landmarks[0], ts); } catch (e) {}
  }
  if (handRes) { updateHands(handRes.landmarks || [], handRes.handednesses || handRes.handedness || [], ts); handRes = null; }
}

/* =========================================================
   Corps entier : bonhomme bâton (tête, bras, torse, jambes)
   ========================================================= */
const BODY_LINES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32], [15, 19], [16, 20]];
async function ensurePose() {
  if (poseLandmarker || poseLoading || !visionLib) return;
  poseLoading = true;
  const make = d => visionLib.PoseLandmarker.createFromOptions(filesetG, {
    baseOptions: { modelAssetPath: POSE_MODEL, delegate: d }, runningMode: 'VIDEO', numPoses: 1 });
  try { poseLandmarker = await make('GPU'); } catch (e) { try { poseLandmarker = await make('CPU'); } catch (e2) { toast('Corps indisponible'); } }
  poseLoading = false;
}
function setBody(lm, ts) {
  const t = ts / 1000;
  if (!bodyFilters) bodyFilters = lm.map(() => ({ x: new OneEuro(1.2, 3), y: new OneEuro(1.2, 3) }));
  bodyPts = lm.map((p, i) => ({ x: bodyFilters[i].x.filter(p.x, t), y: bodyFilters[i].y.filter(p.y, t), v: p.visibility === undefined ? 1 : p.visibility }));
  bodySeen = ts;
}
function drawBody(now) {
  if (!bodyOn || !bodyPts || now - bodySeen > 400) return;
  const P = i => ({ x: bodyPts[i].x * W, y: bodyPts[i].y * H });
  const ok = i => bodyPts[i].v > 0.5;
  const sw = Math.hypot(P(11).x - P(12).x, P(11).y - P(12).y) || W * 0.15;     // largeur des épaules
  const lw = Math.max(5, sw * 0.07);
  ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = '#7ee8ff'; ctx.lineWidth = lw; ctx.shadowColor = '#22d3ee'; ctx.shadowBlur = lw;
  BODY_LINES.forEach(([a, b]) => { if (ok(a) && ok(b)) { const A = P(a), B = P(b); ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke(); } });
  // cou et tête : un rond autour du nez, relié au milieu des épaules
  if (ok(0) && ok(11) && ok(12)) {
    const n = P(0), m = { x: (P(11).x + P(12).x) / 2, y: (P(11).y + P(12).y) / 2 };
    const r = ok(7) && ok(8) ? Math.hypot(P(7).x - P(8).x, P(7).y - P(8).y) * 0.75 : sw * 0.35;
    ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2); ctx.stroke();
    const dx = m.x - n.x, dy = m.y - n.y, dl = Math.hypot(dx, dy) || 1;
    ctx.beginPath(); ctx.moveTo(n.x + dx / dl * r, n.y + dy / dl * r); ctx.lineTo(m.x, m.y); ctx.stroke();
  }
  ctx.shadowBlur = 0; ctx.fillStyle = '#fff';
  [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].forEach(i => { if (ok(i)) { const q = P(i); ctx.beginPath(); ctx.arc(q.x, q.y, lw * 0.75, 0, Math.PI * 2); ctx.fill(); } });
  ctx.restore();
}

let fx = 0;   // intensité de l'agrandissement, 0..1

// coin en haut à droite de l'écran (= en haut à gauche de l'image brute, à cause du miroir)
const CORNER_W = 0.17, CORNER_H = 0.24;   // taille de la zone, en part de l'image
const LINK_KEEP_MS = 3000;                // le lien reste affiché 3 s après, le temps de cliquer
const cornerLink = document.getElementById('cornerLink');
let linkUntil = 0;

/* =========================================================
   Piano : 2 octaves (Do4 → Si5) posées devant toi, jouées avec le bout des doigts
   ========================================================= */
let pianoOn = false, audio = null, master = null;
const PIANO = { x0: 0.08, x1: 0.92, y0: 0.50, y1: 0.80 };   // position à l'écran (0..1, de gauche à droite)
const NAMES = ['Do', 'Ré', 'Mi', 'Fa', 'Sol', 'La', 'Si'];
const WHITE_SEMI = [0, 2, 4, 5, 7, 9, 11];
const KEYS = (() => {
  const whites = 14, ww = (PIANO.x1 - PIANO.x0) / whites, keys = [];
  for (let i = 0; i < whites; i++) {
    const oct = Math.floor(i / 7), n = i % 7;
    keys.push({ midi: 60 + oct * 12 + WHITE_SEMI[n], black: false, name: NAMES[n],
      sx: PIANO.x0 + i * ww, sw: ww, y0: PIANO.y0, y1: PIANO.y1 });
    if ([0, 1, 3, 4, 5].includes(n) && i < whites - 1) {     // touche noire après Do, Ré, Fa, Sol, La
      const bw = ww * 0.6;
      keys.push({ midi: 60 + oct * 12 + WHITE_SEMI[n] + 1, black: true,
        sx: PIANO.x0 + (i + 1) * ww - bw / 2, sw: bw, y0: PIANO.y0, y1: PIANO.y0 + (PIANO.y1 - PIANO.y0) * 0.6 });
    }
  }
  return keys;
})();
const fingerKey = {};     // doigt → { key, note, color }

function initAudio() {
  if (audio) { audio.resume(); return; }
  audio = new (window.AudioContext || window.webkitAudioContext)();
  const comp = audio.createDynamicsCompressor();
  master = audio.createGain(); master.gain.value = 0.35;
  master.connect(comp).connect(audio.destination);
}

function playNote(midi) {
  if (!audio) return null;
  const t = audio.currentTime, f = 440 * Math.pow(2, (midi - 69) / 12);
  const g = audio.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.5, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.16, t + 0.3);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
  const lp = audio.createBiquadFilter(); lp.type = 'lowpass';
  lp.frequency.setValueAtTime(Math.min(9000, f * 9), t);
  lp.frequency.exponentialRampToValueAtTime(Math.max(500, f * 2), t + 1.2);
  const o1 = audio.createOscillator(); o1.type = 'triangle'; o1.frequency.value = f;
  const o2 = audio.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2;
  const g2 = audio.createGain(); g2.gain.value = 0.25;
  o1.connect(lp); o2.connect(g2).connect(lp); lp.connect(g).connect(master);
  o1.start(t); o2.start(t); o1.stop(t + 2.5); o2.stop(t + 2.5);
  return g;
}
function releaseNote(g) {
  if (!g || !audio) return;
  const t = audio.currentTime;
  g.gain.cancelScheduledValues(t);
  g.gain.setValueAtTime(Math.max(g.gain.value, 0.0001), t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
}

function keyAt(sx, sy, current) {
  // garde la même touche tant que le doigt ne sort pas nettement (évite les doubles notes en bordure)
  if (current) {
    const m = current.sw * 0.15;
    if (sx > current.sx - m && sx < current.sx + current.sw + m && sy > current.y0 - 0.02 && sy < current.y1 + 0.02) return current;
  }
  for (const k of KEYS) if (k.black && sx >= k.sx && sx < k.sx + k.sw && sy >= k.y0 && sy < k.y1) return k;
  for (const k of KEYS) if (!k.black && sx >= k.sx && sx < k.sx + k.sw && sy >= k.y0 && sy < k.y1) return k;
  return null;
}

function drawPiano(now) {
  if (!pianoOn) {
    for (const id in fingerKey) { releaseNote(fingerKey[id].note); delete fingerKey[id]; }
    return;
  }
  // doigts → touches
  const seen = new Set();
  handLms.forEach(s => {
    if (now - s.seen > 60) return;
    TIPS.forEach((t, k) => {
      const id = s.id + '|' + k, p = s.pts[t];
      const cur = fingerKey[id];
      const key = keyAt(1 - p.x, p.y, cur && cur.key);     // 1 - x : l'image est en miroir
      seen.add(id);
      if (cur && cur.key !== key) { releaseNote(cur.note); delete fingerKey[id]; }
      if (key && (!cur || cur.key !== key)) fingerKey[id] = { key, note: playNote(key.midi), color: FINGERS[k].color };
    });
  });
  for (const id in fingerKey) if (!seen.has(id)) { releaseNote(fingerKey[id].note); delete fingerKey[id]; }
  const lit = new Map();
  for (const id in fingerKey) lit.set(fingerKey[id].key, fingerKey[id].color);

  // dessin (coordonnées écran converties vers l'image brute en miroir)
  const R = k => ({ x: (1 - k.sx - k.sw) * W, y: k.y0 * H, w: k.sw * W, h: (k.y1 - k.y0) * H });
  ctx.save();
  KEYS.filter(k => !k.black).forEach(k => {
    const r = R(k), c = lit.get(k);
    ctx.fillStyle = c ? c : 'rgba(255,255,255,.55)';
    ctx.fillRect(r.x + 1, r.y, r.w - 2, r.h);
    ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 2; ctx.strokeRect(r.x + 1, r.y, r.w - 2, r.h);
    // nom de la note, remis à l'endroit
    ctx.save(); ctx.translate(r.x + r.w / 2, r.y + r.h * 0.88); ctx.scale(-1, 1);
    ctx.fillStyle = 'rgba(0,0,0,.75)'; ctx.font = `600 ${Math.round(r.w * 0.28)}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(k.name, 0, 0); ctx.restore();
  });
  KEYS.filter(k => k.black).forEach(k => {
    const r = R(k), c = lit.get(k);
    ctx.fillStyle = c ? c : 'rgba(15,15,20,.85)';
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.strokeStyle = 'rgba(0,0,0,.9)'; ctx.lineWidth = 2; ctx.strokeRect(r.x, r.y, r.w, r.h);
  });
  ctx.restore();
}

