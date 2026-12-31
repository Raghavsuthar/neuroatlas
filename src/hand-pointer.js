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
 * cannot load, the panel explains clearly and lets you retry.
 */

const MEDIAPIPE_ESM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm';
const MEDIAPIPE_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const MEDIAPIPE_MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

/**
 * Shared webcam opener with progressive constraint fallback so laptops, USB
 * webcams, and mobile devices work even if ideal resolution/frameRate fails.
 */
export async function openWebcamStream(videoEl) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    const err = new Error('Camera requires HTTPS or localhost.');
    err.name = 'InsecureContextError';
    throw err;
  }

  const attempts = [
    { video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 }, facingMode: 'user' }, audio: false },
    { video: { facingMode: 'user' }, audio: false },
    { video: true, audio: false },
  ];

  let lastErr = null;
  let stream = null;
  for (const constraints of attempts) {
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints);
      break;
    } catch (e) {
      lastErr = e;
      // Don't retry permission denied or hardware-busy errors with weaker constraints.
      if (e?.name === 'NotAllowedError' || e?.name === 'PermissionDeniedError' || e?.name === 'NotReadableError' || e?.name === 'TrackStartError') {
        throw e;
      }
    }
  }
  if (!stream) throw lastErr || new Error('Could not access camera.');

  if (videoEl) {
    videoEl.muted = true;
    videoEl.defaultMuted = true;
    videoEl.playsInline = true;
    videoEl.setAttribute('playsinline', '');
    videoEl.setAttribute('webkit-playsinline', '');
    videoEl.setAttribute('autoplay', '');
    videoEl.srcObject = stream;
    try {
      await videoEl.play();
    } catch {
      // Some browsers wait for loadedmetadata before play() resolves.
      await new Promise((resolve) => {
        const done = () => {
          videoEl.removeEventListener('loadedmetadata', done);
          resolve();
        };
        if (videoEl.readyState >= 1) resolve();
        else videoEl.addEventListener('loadedmetadata', done, { once: true });
        setTimeout(done, 1200);
      });
      await videoEl.play().catch(() => {});
    }
  }
  return stream;
}

/**
 * Translate browser getUserMedia / MediaPipe errors into clear, actionable advice.
 */
export function describeCameraError(err) {
  const name = err?.name || '';
  if (name === 'InsecureContextError') {
    return 'Camera requires HTTPS (or localhost). Open the HTTPS site URL to use your webcam.';
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Camera permission was blocked. Click the camera/lock icon in your browser address bar to allow access, then tap Retry.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No camera was found on this device. Connect a webcam and tap Retry.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Camera is already in use by another app or tab. Close it and tap Retry.';
  }
  if (name === 'OverconstrainedError') {
    return 'Your camera did not match the requested video settings. Tap Retry.';
  }
  return err?.message || String(err);
}

/**
 * Shared MediaPipe HandLandmarker loader (GPU with automatic CPU fallback).
 */
export async function loadHandLandmarker() {
  const { FilesetResolver, HandLandmarker } = await import(/* @vite-ignore */ MEDIAPIPE_ESM);
  const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM);
  const make = (delegate) =>
    HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MEDIAPIPE_MODEL, delegate },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  try {
    return await make('GPU');
  } catch {
    return await make('CPU');
  }
}

const HAND_MODES = {
  none: 'Show one hand to the camera.',
  rest: 'Resting. Point at a structure, pinch to tap it, or make a fist to turn.',
  point: 'Pointing — hold still on a structure to see its card, longer to open it.',
  grab: 'Holding. Move your hand to turn the brain.',
  in: 'Zooming in. Open your hand to stop.',
  out: 'Zooming out. Open your hand to stop.',
  pinch: 'Pinch — tap to open; pinch-hold a structure to dive through its connections.',
  pinch2: 'Two hands — spread apart to zoom in, bring together to zoom out.',
  dive: 'Two-finger point (✌️) — hold on a structure to Deep-Dive its connected nuclei.',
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
  // Two-finger point (✌️ index+middle up, ring folded) = Deep Dive sign.
  if (fingers[0] && fingers[1] && !fingers[2]) return 'dive';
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

export function createHandPointer({ viewer, onHoverPreview, onSelectMesh, onPinchHold, onSwipe, onDeepDive, onStop, isBlocked } = {}) {
  const panel = document.getElementById('hand-cam');
  const video = document.getElementById('hand-cam-video');
  const canvas = document.getElementById('hand-cam-canvas');
  const modeEl = document.getElementById('hand-cam-mode');
  const guideEl = document.getElementById('hand-guide');
  const cursorEl = document.getElementById('hand-cursor');
  const cursorRing = cursorEl?.querySelector('.hand-cursor-ring');
  const btn = document.getElementById('btn-hand-pointer');
  const closeBtn = document.getElementById('hand-cam-close');
  const retryBtn = document.getElementById('hand-cam-retry');

  let active = false;
  let starting = false;
  let raf = null;
  let stream = null;
  let det = null;

  const st = {
    shape: 'none', cand: null, stable: 0, still: 0, anchor: null, fired: false,
    lastTip: null, frame: 0, lastHoverAt: 0, hoverMesh: null,
    pinchFired: false, smoothTip: null, prevPinchDist: null,
    pinchSince: 0, holdFired: false, pinchMesh: null,
    swipeAccum: 0, lastSwipeAt: 0, domHover: null, diveFired: false,
    lastVideoTime: -1, lastTs: 0,
  };

  function smoothTip(raw) {
    if (!st.smoothTip || Math.hypot(raw.x - st.smoothTip.x, raw.y - st.smoothTip.y) > 140) st.smoothTip = { ...raw };
    else {
      st.smoothTip.x += (raw.x - st.smoothTip.x) * 0.45;
      st.smoothTip.y += (raw.y - st.smoothTip.y) * 0.45;
    }
    return st.smoothTip;
  }

  // DOM targeting: pinch can tap ANY interactive element under the fingertip
  // (quiz answers, connection chips, dock tabs, Next-station buttons...).
  function domTargetAt(x, y) {
    const el = document.elementFromPoint(x, y);
    return el?.closest?.('button, a, summary, [role="tab"], input, select, textarea, label') || null;
  }
  function setDomHover(el) {
    if (st.domHover === el) return;
    st.domHover?.classList.remove('hand-target-hover');
    st.domHover = el;
    el?.classList.add('hand-target-hover');
  }

  function setMode(mode) {
    if (modeEl) modeEl.textContent = HAND_MODES[mode] || HAND_MODES.none;
    guideEl?.querySelectorAll('li').forEach((li) => li.classList.toggle('active', li.dataset.m === mode));
    if (mode !== 'point' && mode !== 'pinch' && mode !== 'dive' && cursorEl) cursorEl.hidden = true;
  }

  function setStatus(text, showRetry = false) {
    if (modeEl) modeEl.textContent = text;
    if (retryBtn) retryBtn.hidden = !showRetry;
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

  function releaseCamera() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    if (video) {
      try { video.pause(); } catch { /* noop */ }
      video.srcObject = null;
    }
  }

  function clearCanvas() {
    const g = canvas?.getContext('2d');
    if (g) g.clearRect(0, 0, canvas.width || 160, canvas.height || 120);
  }

  function stop({ hidePanel = true } = {}) {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    releaseCamera();
    try { det?.close?.(); } catch { /* noop */ }
    det = null;
    clearCanvas();
    active = false;
    starting = false;
    if (hidePanel && panel) panel.hidden = true;
    if (cursorEl) cursorEl.hidden = true;
    if (retryBtn) retryBtn.hidden = true;
    btn?.classList.remove('active');
    btn?.setAttribute('aria-pressed', 'false');
    setDomHover(null);
    onHoverPreview?.(null, null, 0, 0, 0);
    onStop?.();
  }

  async function start() {
    if (starting) return;
    if (active) { stop(); return; }
    if (isBlocked?.()) {
      announceSR('Close the Brain to Ion lab first — it has its own hand control — then use Hand Point here.');
      return;
    }

    starting = true;
    active = true;
    if (panel) panel.hidden = false;
    if (retryBtn) retryBtn.hidden = true;
    btn?.classList.add('active');
    btn?.setAttribute('aria-pressed', 'true');
    setStatus('Starting camera…', false);
    announceSR('Starting webcam hand pointing.');

    // Step 1: Open the webcam stream so the user immediately sees their live feed.
    try {
      stream = await openWebcamStream(video);
    } catch (e) {
      const msg = describeCameraError(e);
      stop({ hidePanel: false });
      setStatus(msg, true);
      announceSR(msg);
      console.warn('hand pointer camera error', e);
      return;
    }

    // Check if the user closed the panel while awaiting permission.
    if (!active) {
      releaseCamera();
      return;
    }

    // Step 2: Load the local MediaPipe HandLandmarker model.
    setStatus('Camera active. Loading hand-tracking model…', false);
    try {
      det = await loadHandLandmarker();
    } catch (e) {
      // Keep the live camera preview visible so users know their webcam works.
      starting = false;
      const msg = `Camera is live, but hand tracking failed to load (${e?.message || e}). Check internet or ad-blockers, then tap Retry.`;
      setStatus(msg, true);
      announceSR(msg);
      console.warn('hand pointer model error', e);
      return;
    }

    if (!active) {
      try { det?.close?.(); } catch { /* noop */ }
      det = null;
      releaseCamera();
      return;
    }

    starting = false;
    st.lastVideoTime = -1;
    st.lastTs = 0;
    st.cand = null;
    st.stable = 0;
    st.shape = 'none';
    setMode('none');
    announceSR('Hand pointing ready. Point one finger at a structure to see its evidence card beside your fingertip.');

    const loop = () => {
      if (!active || !det) return;
      raf = requestAnimationFrame(loop);
      if (!video || video.readyState < 2) return;
      if (video.currentTime === st.lastVideoTime) return;
      st.lastVideoTime = video.currentTime;
      const ts = Math.max(st.lastTs + 1, performance.now());
      st.lastTs = ts;

      let result;
      try { result = det.detectForVideo(video, ts); } catch { return; }
      const allLm = result?.landmarks || [];
      const lm = allLm[0];
      const g = canvas?.getContext('2d');
      if (g) {
        g.clearRect(0, 0, 160, 120);
        g.fillStyle = '#f0b24e';
        g.strokeStyle = 'rgba(20, 16, 12, 0.7)';
        g.lineWidth = 1;
        // Mirror x to match the mirrored <video> behind this un-mirrored overlay canvas.
        for (const hand of allLm) {
          for (const p of hand) {
            g.beginPath();
            g.arc((1 - p.x) * 160, p.y * 120, 2.5, 0, Math.PI * 2);
            g.fill();
            g.stroke();
          }
        }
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
        if (st.shape !== 'pinch2') { st.shape = 'pinch2'; setMode('pinch2'); }
        onHoverPreview?.(null, null, 0, 0, 0);
        return;
      }
      st.prevPinchDist = null;
      if (!lm) {
        if (st.shape !== 'none') { st.shape = 'none'; setMode('none'); }
        st.cand = null; st.stable = 0; st.smoothTip = null;
        onHoverPreview?.(null, null, 0, 0, 0);
        return;
      }
      const shape = classifyHand(lm);
      if (shape === st.cand) st.stable++; else { st.cand = shape; st.stable = 0; st.still = 0; st.fired = false; st.pinchFired = false; st.holdFired = false; st.pinchSince = 0; st.diveFired = false; st.swipeAccum = 0; st.anchor = null; }
      if (st.stable < 3) return;
      if (shape !== st.shape) { st.shape = shape; setMode(shape === 'open' ? 'rest' : shape); }
      if (shape !== 'point' && shape !== 'pinch' && shape !== 'dive') setDomHover(null);

      if (shape === 'in') { dollyCamera(0.985); onHoverPreview?.(null, null, 0, 0, 0); }
      else if (shape === 'out') { dollyCamera(1.015); onHoverPreview?.(null, null, 0, 0, 0); }
      else if (shape === 'pinch') {
        const mid = smoothTip({
          x: (1 - (lm[4].x + lm[8].x) / 2) * window.innerWidth,
          y: ((lm[4].y + lm[8].y) / 2) * window.innerHeight,
        });
        if (cursorEl) {
          cursorEl.hidden = false;
          cursorEl.style.transform = `translate(${mid.x - 32}px, ${mid.y - 32}px)`;
        }
        if (cursorRing) cursorRing.style.strokeDashoffset = '0';
        const nowP = performance.now();
        if (!st.pinchSince) { st.pinchSince = nowP; st.pinchMesh = viewer.pickAt?.(mid.x, mid.y) || null; }
        const dom = domTargetAt(mid.x, mid.y);
        setDomHover(dom);
        if (dom) {
          onHoverPreview?.(null, null, 0, 0, 0);
          if (!st.pinchFired) {
            st.pinchFired = true;
            dom.click();
            announceSR(`Activated ${dom.textContent.trim().slice(0, 60) || 'element'}.`);
          }
        } else {
          const mesh = viewer.pickAt?.(mid.x, mid.y) || null;
          st.pinchMesh = mesh;
          onHoverPreview?.(mesh ? mesh.userData.anat : null, mesh, mid.x, mid.y, 0);
          if (!st.pinchFired && mesh) {
            st.pinchFired = true;
            onSelectMesh?.(mesh);
            announceSR(`Opened ${mesh.userData.anat.label}. Pinch-hold to Deep-Dive its connections.`);
          }
          if (!st.holdFired && mesh && nowP - st.pinchSince > 850) {
            st.holdFired = true;
            onPinchHold?.(mesh);
          }
        }
      } else if (shape === 'grab') {
        const tip = smoothTip({ x: (1 - lm[8].x) * window.innerWidth, y: lm[8].y * window.innerHeight });
        if (st.lastTip) {
          const dx = tip.x - st.lastTip.x;
          rotateCamera(dx * 0.004, (tip.y - st.lastTip.y) * 0.004);
          st.swipeAccum += dx;
          const nowS = performance.now();
          if (Math.abs(st.swipeAccum) > 170 && nowS - st.lastSwipeAt > 1000) {
            st.lastSwipeAt = nowS;
            onSwipe?.(st.swipeAccum > 0 ? 'next' : 'prev');
            st.swipeAccum = 0;
          }
        }
        st.lastTip = { ...tip };
        onHoverPreview?.(null, null, 0, 0, 0);
      } else if (shape === 'dive') {
        // ✌️ two-finger point: hold on a structure to Deep-Dive its nuclei network.
        const mid = smoothTip({
          x: (1 - (lm[8].x + lm[12].x) / 2) * window.innerWidth,
          y: ((lm[8].y + lm[12].y) / 2) * window.innerHeight,
        });
        if (cursorEl) {
          cursorEl.hidden = false;
          cursorEl.style.transform = `translate(${mid.x - 32}px, ${mid.y - 32}px)`;
        }
        if (!st.anchor || Math.hypot(mid.x - st.anchor.x, mid.y - st.anchor.y) > 26) { st.anchor = { ...mid }; st.still = 0; st.diveFired = false; }
        else st.still += 1 / 30;
        const prog = THREE.MathUtils.clamp(st.still / 0.8, 0, 1);
        if (cursorRing) cursorRing.style.strokeDashoffset = String(100 - prog * 100);
        const nowD = performance.now();
        if (nowD - st.lastHoverAt > 120) {
          st.lastHoverAt = nowD;
          const mesh = viewer.pickAt?.(mid.x, mid.y) || null;
          st.hoverMesh = mesh;
          onHoverPreview?.(mesh ? mesh.userData.anat : null, mesh, mid.x, mid.y, 0);
        }
        if (!st.diveFired && st.still >= 0.8 && st.hoverMesh) {
          st.diveFired = true;
          onDeepDive?.(st.hoverMesh);
        }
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
          const dom = domTargetAt(tip.x, tip.y);
          setDomHover(dom);
          if (dom) {
            onHoverPreview?.(null, null, 0, 0, 0);
          } else {
            const mesh = viewer.pickAt?.(tip.x, tip.y) || null;
            st.hoverMesh = mesh;
            onHoverPreview?.(mesh ? mesh.userData.anat : null, mesh, tip.x, tip.y, 0);
          }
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

  closeBtn?.addEventListener('click', () => stop());
  retryBtn?.addEventListener('click', () => {
    stop({ hidePanel: false });
    start();
  });

  document.addEventListener('keydown', (e) => {
    if ((active || (panel && !panel.hidden)) && e.key === 'Escape') {
      e.stopPropagation();
      stop();
    }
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
