import * as THREE from 'three';
import { appState, announceSR } from './state.js';

const CIRCUITS3D_URL = `${import.meta.env?.BASE_URL || '/'}data/brain-atlas/circuits3d.json`;

export function createCircuitEngine(viewer) {
  let circuits3d = [];
  let activeCircuit = null;
  let playing = !viewer.prefersReducedMotion;
  let speed = 1.0;

  // Active 3D overlay objects (disposed on every switch/clear)
  let tubeGroup = null;
  let pulseMesh = null;
  let pulseCurves = []; // { curve, phase }

  const _pos = new THREE.Vector3();
  const _mat4 = new THREE.Matrix4();
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3(1, 1, 1);

  async function loadCircuits3D() {
    try {
      const r = await fetch(CIRCUITS3D_URL);
      if (r.ok) {
        const json = await r.json();
        circuits3d = json.circuits || [];
      }
    } catch (err) {
      console.warn('Could not load circuits3d.json:', err);
      circuits3d = [];
    }
    return circuits3d;
  }

  function disposeVisuals() {
    if (tubeGroup) {
      tubeGroup.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) obj.material.dispose();
      });
      viewer.overlayGroup.remove(tubeGroup);
      tubeGroup = null;
    }
    if (pulseMesh) {
      pulseMesh.geometry.dispose();
      pulseMesh.material.dispose();
      viewer.overlayGroup.remove(pulseMesh);
      pulseMesh = null;
    }
    pulseCurves = [];
  }

  function buildCircuitTubes(pointsList, colorHex) {
    disposeVisuals();
    if (pointsList.length < 2) return;

    tubeGroup = new THREE.Group();
    const color = new THREE.Color(colorHex || '#0f766e');
    const radius = Math.max(0.0025, viewer.getModelSize() * 0.0068);
    const mat = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.32,
      roughness: 0.28,
      metalness: 0.08,
      transparent: true,
      opacity: 0.9,
      clippingPlanes: [viewer.slicePlane],
    });

    const curves = [];
    for (let i = 0; i < pointsList.length - 1; i++) {
      const a = pointsList[i];
      const b = pointsList[i + 1];
      const mid = a.clone().lerp(b, 0.5);
      // Slight gentle arc away from center for spatial readability
      const outward = mid.clone().sub(viewer.getModelCenter()).normalize();
      mid.addScaledVector(outward, viewer.getModelSize() * 0.035);
      const curve = new THREE.CatmullRomCurve3([a, mid, b]);
      const geo = new THREE.TubeGeometry(curve, 32, radius, 8, false);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 9;
      tubeGroup.add(mesh);
      curves.push(curve);
    }

    viewer.overlayGroup.add(tubeGroup);

    // Animated traveling synaptic signal pulses (InstancedMesh)
    const pulsesPerSeg = 4;
    const total = curves.length * pulsesPerSeg;
    const pRadius = radius * 2.1;
    const pGeo = new THREE.SphereGeometry(pRadius, 10, 8);
    const pMat = new THREE.MeshBasicMaterial({
      color: color.clone().lerp(new THREE.Color(0x2b241d), 0.38),
      transparent: true,
      opacity: 0.96,
      clippingPlanes: [viewer.slicePlane],
    });
    pulseMesh = new THREE.InstancedMesh(pGeo, pMat, total);
    pulseMesh.frustumCulled = false;
    pulseMesh.renderOrder = 10;
    viewer.overlayGroup.add(pulseMesh);

    for (const curve of curves) {
      for (let k = 0; k < pulsesPerSeg; k++) {
        pulseCurves.push({ curve, phase: k / pulsesPerSeg });
      }
    }
  }

  function activateCircuitById(id) {
    const c = circuits3d.find((x) => x.id === id);
    if (!c) {
      clearCircuit();
      return null;
    }
    activeCircuit = c;
    appState.activeCircuitId = c.id;

    const allLabels = [];
    const centroids = [];
    for (const node of c.nodes || []) {
      const labels = node.match || [];
      allLabels.push(...labels);
      const pt = viewer.getCentroidForLabels(labels);
      if (pt) centroids.push(pt);
    }

    const res = viewer.applyHighlightSet({
      labels: allLabels,
      colorHex: c.color || '#14b8a6',
      markerIds: [],
      focus: true,
      ghost: 0.08,
    });
    buildCircuitTubes(centroids, c.color || '#14b8a6');
    announceSR(`Activated circuit ${c.name}, ${res.matchedCount} structures highlighted.`);
    return { circuit: c, matchedCount: res.matchedCount };
  }

  function activateCustomPathway({ labels = [], markerIds = [], nodeRefs = [], colorHex = '#14b8a6', ghost = 0.08 }) {
    activeCircuit = null;
    appState.activeCircuitId = null;

    const centroids = [];
    for (const ref of nodeRefs) {
      const pt = viewer.getCentroidForLabels(ref.atlasLabels || [], ref.markerId || null);
      if (pt) centroids.push(pt);
    }

    const res = viewer.applyHighlightSet({
      labels,
      colorHex,
      markerIds,
      focus: true,
      ghost,
    });
    if (centroids.length >= 2) {
      buildCircuitTubes(centroids, colorHex);
    } else {
      disposeVisuals();
    }
    return res;
  }

  function clearCircuit() {
    activeCircuit = null;
    appState.activeCircuitId = null;
    disposeVisuals();
    viewer.clearHighlights();
  }

  function getCircuitsForStructureLabel(label) {
    const lower = String(label || '').toLowerCase();
    if (!lower) return [];
    return circuits3d.filter((c) =>
      (c.nodes || []).some((n) => (n.match || []).some((m) => lower === m.toLowerCase() || lower.includes(m.toLowerCase()))),
    );
  }

  // Register pulse tick hook with viewer
  viewer.addTickHook((dt) => {
    if (!pulseMesh || !pulseCurves.length) return;
    const activeMotion = playing && !viewer.prefersReducedMotion;
    for (let i = 0; i < pulseCurves.length; i++) {
      const item = pulseCurves[i];
      if (activeMotion) {
        item.phase = (item.phase + dt * 0.28 * speed) % 1.0;
      }
      item.curve.getPointAt(item.phase, _pos);
      _mat4.compose(_pos, _quat, _scale);
      pulseMesh.setMatrixAt(i, _mat4);
    }
    pulseMesh.instanceMatrix.needsUpdate = true;
  });

  return {
    loadCircuits3D,
    getCircuits: () => circuits3d,
    getActiveCircuit: () => activeCircuit,
    activateCircuitById,
    activateCustomPathway,
    clearCircuit,
    getCircuitsForStructureLabel,
    setPlaying(v) {
      playing = Boolean(v);
    },
    isPlaying: () => playing,
    setSpeed(s) {
      speed = Math.max(0.2, Math.min(3.0, Number(s) || 1.0));
    },
    getSpeed: () => speed,
  };
}
