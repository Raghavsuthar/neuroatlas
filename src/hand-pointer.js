import * as THREE from 'three';
import { announceSR } from './state.js';

/*
 * Hand pointing for the main atlas (webcam, MediaPipe HandLandmarker, local-only).
 *
 * Point one finger at a structure on screen: a ring cursor follows your
 * fingertip, the rich evidence hover card appears beside it while you hold
 * the point on the structure, and holding still ~1.1 s opens the full
 * inspector entry. Thumb up/down dollies the camera, a fist grabs and turns
 * (same gesture vocabulary as the Brain → Ion scale lab). The camera image
 * is processed in-browser and never uploaded. If the camera or the model
 * cannot load, the panel explains instead of failing silently.
 */

const HAND_MODES = {
  none: 'Show one hand to the camera.',
  rest: 'Resting. Point at a structure, pinch to tap it, or make a fist to turn.',
  point: 'Pointing — hold still on a structure to see its card, longer to open it.',
  grab: 'Holding. Move your hand to turn the brain.',
  in: 'Zooming in. Open your hand to stop.',
  out: 'Zooming out. Open your hand to stop.',
  pinch: 'Pinch — tap! That structure opens.',
  pinch2: 'Two hands — spread apart to zoom in, bring together to zoom out.',
};

function handSizeOf(lm) {
  return Math.hypot(lm[9].x - lm[0].x, lm[9].y - lm[0].y) || 0.001;
}

function isPinch(lm) {
  const d = Math.hypot(lm[4].x - lm[8].x, lm[4].y - lm[8].y);
  return d < handSizeOf(lm) * 0.38;
}

function classifyHand(lm) {
  const ext = (tip, pip) => lm[tip].y < lm[pip].y;
  const fingers = [ext(8, 6), ext(12, 10), ext(16, 14), ext(20, 18)];
  const count = fingers.filter(Boolean).length;
  if (isPinch(lm)) return 'pinch';
  // Relaxed pointing: index up + middle folded counts even if ring/pinky are ambiguous.
  if (fingers[0] && !fingers[1]) return 'point';
  if (count >= 3) return 'open';
  if (count >= 1) return 'rest';
  const handSize = Math.hypot(lm[9].x - lm[0].x, lm[9].y - lm[0].y) || 0.001;
  const dy = (lm[4].y - lm[2].y) / handSize;
  const dx = Math.abs(lm[4].x - lm[2].x) / handSize;
  if (dy < -1.1 && Math.abs(dy) > dx * 1.1) return 'in';
  if (dy > 1.1 && Math.abs(dy) > dx * 1.1) return 'out';
  return 'grab';
}

export function createHandPointer({ viewer, onHoverPreview, onSelectMesh, isBlocked } = {}) {
  const panel = document.getElementById('hand-cam');
  const video = document.getElementById('hand-cam-video');
  const canvas = document.getElementById('hand-cam-canvas');
  const modeEl = document.getElementById('hand-cam-mode');
  const guideEl = document.getElementById('hand-guide');
  const cursorEl = document.getElementById('hand-cursor');
  const cursorRing = cursorEl?.querySelector('.hand-cursor-ring');
  const btn = document.getElementById('btn-hand-pointer');

  let active = false;
  let raf = null;
  let stream = null;
  let det = null;

  const st = {
    shape: 'none', cand: null, stable: 0, still: 0, anchor: null, fired: false,
    lastTip: null, frame: 0, lastHoverAt: 0, hoverMesh: null,
    pinchFired: false, smoothTip: null, prevPinchDist: null,
  };

  // Exponential fingertip smoothing: kills MediaPipe jitter while staying responsive.
  function smoothTip(raw) {
    if (!st.smoothTip || Math.hypot(raw.x - st.smoothTip.x, raw.y - st.smoothTip.y) > 140) st.smoothTip = { ...raw };
    else {
      st.smoothTip.x += (raw.x - st.smoothTip.x) * 0.45;
      st.smoothTip.y += (raw.y - st.smoothTip.y) * 0.45;
    }
    return st.smoothTip;
  }

  function setMode(mode) {
    if (modeEl) modeEl.textContent = HAND_MODES[mode] || HAND_MODES.none;
    guideEl?.querySelectorAll('li').forEach((li) => li.classList.toggle('active', li.dataset.m === mode));
    if (mode !== 'point' && mode !== 'pinch' && cursorEl) cursorEl.hidden = true;
  }

  function dollyCamera(factor) {
    const off = viewer.camera.position.clone().sub(viewer.controls.target);
    const size = viewer.getModelSize?.() || 1;
    const len = THREE.MathUtils.clamp(off.length() * factor, size * 0.2, size * 4.2);
    viewer.camera.position.copy(viewer.controls.target).addScaledVector(off.normalize(), len);
  }

  function rotateCamera(dAz, dPol) {
    const off = viewer.camera.position.clone().sub(viewer.controls.target);
    const sph = new THREE.Spherical().setFromVector3(off);
    sph.theta -= dAz;
    sph.phi = THREE.MathUtils.clamp(sph.phi - dPol, 0.15, Math.PI - 0.15);
    viewer.camera.position.copy(viewer.controls.target).add(new THREE.Vector3().setFromSpherical(sph));
  }

  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    try { det?.close?.(); } catch { /* noop */ }
    det = null;
    active = false;
    if (panel) panel.hidden = true;
    if (cursorEl) cursorEl.hidden = true;
    btn?.classList.remove('active');
    btn?.setAttribute('aria-pressed', 'false');
    onHoverPreview?.(null, null, 0, 0, 0);
  }

  async function start() {
    if (active) { stop(); return; }
    if (isBlocked?.()) {
      announceSR('Close the Brain to Ion lab first — it has its own hand control — then use Hand Point here.');
      return;
    }
    active = true;
    if (panel) panel.hidden = false;
    btn?.classList.add('active');
    btn?.setAttribute('aria-pressed', 'true');
    setMode('none');
    announceSR('Hand pointing on. Point one finger at a structure to see its evidence card beside your fingertip.');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera unavailable here (needs HTTPS or localhost).');
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 }, facingMode: 'user' },
        audio: false,
      });
      video.srcObject = stream;
      await video.play();
      const { FilesetResolver, HandLandmarker } = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm');
      const vision = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm');
      const make = (delegate) => HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task', delegate },
        runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
      });
      try { det = await make('GPU'); } catch { det = await make('CPU'); }
    } catch (e) {
      if (modeEl) modeEl.textContent = `Hand control unavailable: ${e.message || e}. Mouse hover still works.`;
      announceSR(`Hand control unavailable: ${e.message || e}`);
      console.warn('hand pointer unavailable', e);
      return;
    }
    const loop = () => {
      if (!active) return;
      raf = requestAnimationFrame(loop);
      if (video.readyState < 2) return;
      if ((st.frame++ & 1) === 1) return;
      let result;
      try { result = det.detectForVideo(video, performance.now()); } catch { return; }
      const allLm = result?.landmarks || [];
      const lm = allLm[0];
      const g = canvas?.getContext('2d');
      if (g) {
        g.clearRect(0, 0, 160, 120);
        g.fillStyle = '#f0b24e';
        for (const hand of allLm) for (const p of hand) { g.beginPath(); g.arc((1 - p.x) * 160, p.y * 120, 2.2, 0, 7); g.fill(); }
      }
      // Two-hand pinch zoom: index-tip distance grows = zoom in, shrinks = out.
      if (allLm.length >= 2) {
        const a = allLm[0][8], b = allLm[1][8];
        const dist = Math.hypot(((1 - a.x) - (1 - b.x)) * window.innerWidth, (a.y - b.y) * window.innerHeight);
        if (st.prevPinchDist && dist > 10) {
          const ratio = THREE.MathUtils.clamp(st.prevPinchDist / dist, 0.94, 1.06);
          dollyCamera(Math.pow(ratio, 0.6));
        }
        st.prevPinchDist = dist;
        if (st.shape !== 'pinch2') { st.shape = 'pinch2'; setHandMode('pinch2'); }
        onHoverPreview?.(null, null, 0, 0, 0);
        return;
      }
      st.prevPinchDist = null;
      if (!lm) {
        setMode('none'); st.cand = null; st.stable = 0; st.smoothTip = null;
        onHoverPreview?.(null, null, 0, 0, 0);
        return;
      }
      const shape = classifyHand(lm);
      if (shape === st.cand) st.stable++; else { st.cand = shape; st.stable = 0; st.still = 0; st.fired = false; st.pinchFired = false; st.anchor = null; }
      if (st.stable < 3) return;
      if (shape !== st.shape) { st.shape = shape; setMode(shape === 'open' ? 'rest' : shape); }

      if (shape === 'in') { dollyCamera(0.985); onHoverPreview?.(null, null, 0, 0, 0); }
      else if (shape === 'out') { dollyCamera(1.015); onHoverPreview?.(null, null, 0, 0, 0); }
      else if (shape === 'pinch') {
        const mid = smoothTip({
          x: ((1 - (lm[4].x + lm[8].x) / 2)) * window.innerWidth,
          y: ((lm[4].y + lm[8].y) / 2) * window.innerHeight,
        });
        if (cursorEl) {
          cursorEl.hidden = false;
          cursorEl.style.transform = `translate(${mid.x - 32}px, ${mid.y - 32}px)`;
        }
        if (cursorRing) cursorRing.style.strokeDashoffset = '0';
        const mesh = viewer.pickAt?.(mid.x, mid.y) || null;
        onHoverPreview?.(mesh ? mesh.userData.anat : null, mesh, mid.x, mid.y, 0);
        if (!st.pinchFired && mesh) {
          st.pinchFired = true;
          onSelectMesh?.(mesh);
          announceSR(`Opened ${mesh.userData.anat.label}.`);
        }
      }
      else if (shape === 'grab') {
        const tip = smoothTip({ x: (1 - lm[8].x) * window.innerWidth, y: lm[8].y * window.innerHeight });
        if (st.lastTip) rotateCamera((tip.x - st.lastTip.x) * 0.004, (tip.y - st.lastTip.y) * 0.004);
        st.lastTip = { ...tip };
        onHoverPreview?.(null, null, 0, 0, 0);
      } else if (shape === 'point') {
        const tip = smoothTip({ x: (1 - lm[8].x) * window.innerWidth, y: lm[8].y * window.innerHeight });
        if (cursorEl) {
          cursorEl.hidden = false;
          cursorEl.style.transform = `translate(${tip.x - 32}px, ${tip.y - 32}px)`;
        }
        if (!st.anchor || Math.hypot(tip.x - st.anchor.x, tip.y - st.anchor.y) > 26) {
          st.anchor = tip; st.still = 0; st.fired = false;
        } else {
          st.still += 1 / 30;
        }
        const prog = THREE.MathUtils.clamp((st.still - 0.15) / 0.95, 0, 1);
        if (cursorRing) cursorRing.style.strokeDashoffset = String(100 - prog * 100);
        const now = performance.now();
        if (now - st.lastHoverAt > 120) {
          st.lastHoverAt = now;
          const mesh = viewer.pickAt?.(tip.x, tip.y) || null;
          st.hoverMesh = mesh;
          onHoverPreview?.(mesh ? mesh.userData.anat : null, mesh, tip.x, tip.y, 0);
        }
        if (!st.fired && st.still >= 1.1 && st.hoverMesh) {
          st.fired = true;
          onSelectMesh?.(st.hoverMesh);
          announceSR(`Opened ${st.hoverMesh.userData.anat.label}.`);
        }
      } else {
        onHoverPreview?.(null, null, 0, 0, 0);
      }
      if (shape !== 'grab') st.lastTip = null;
    };
    raf = requestAnimationFrame(loop);
  }

  document.addEventListener('keydown', (e) => {
    if (active && e.key === 'Escape') { e.stopPropagation(); stop(); }
  }, true);

  return {
    start,
    stop,
    toggle() {
      if (active) { stop(); return Promise.resolve(); }
      return start();
    },
    isActive: () => active,
  };
}
