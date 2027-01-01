import * as THREE from 'three';
import { appState, announceSR } from './state.js';

const CIRCUITS3D_URL = `${import.meta.env?.BASE_URL || '/'}data/brain-atlas/circuits3d.json`;

/**
 * Transmitter family colours (paired always with pulse direction / sign cue —
 * never rely on colour alone). Exported for legends and Phase 5 overlays.
 */
export const TRANSMITTER_COLORS = {
  Glutamate: '#d97706', // warm amber
  GABA: '#dc2626', // crimson red
  Dopamine: '#0d9488', // teal-green
  Serotonin: '#7c3aed', // violet
  Norepinephrine: '#2563eb', // blue
  Acetylcholine: '#ea580c', // orange
  CRH: '#be123c',
  ACTH: '#e11d48',
  Cortisol: '#9f1239',
  Orexin: '#4f46e5',
  Histamine: '#c026d3',
  Melatonin: '#4338ca',
  'Glutamate / GABA': '#64748b',
  Unspecified: '#78716c',
};

export function getTransmitterColor(tx = '') {
  const s = String(tx || '').trim();
  if (TRANSMITTER_COLORS[s]) return TRANSMITTER_COLORS[s];
  const low = s.toLowerCase();
  if (low.includes('glutamate') && low.includes('gaba')) return TRANSMITTER_COLORS['Glutamate / GABA'];
  if (low.includes('glutamate') || /\bglu\b/.test(low)) return TRANSMITTER_COLORS.Glutamate;
  if (low.includes('gaba')) return TRANSMITTER_COLORS.GABA;
  if (low.includes('dopamine') || /\bda\b/.test(low)) return TRANSMITTER_COLORS.Dopamine;
  if (low.includes('serotonin') || low.includes('5-ht')) return TRANSMITTER_COLORS.Serotonin;
  if (low.includes('norepinephrine') || low.includes('noradrenaline') || /\bne\b/.test(low)) return TRANSMITTER_COLORS.Norepinephrine;
  if (low.includes('acetylcholine') || /\bach\b/.test(low)) return TRANSMITTER_COLORS.Acetylcholine;
  if (low.includes('crh')) return TRANSMITTER_COLORS.CRH;
  if (low.includes('cortisol')) return TRANSMITTER_COLORS.Cortisol;
  if (low.includes('orexin')) return TRANSMITTER_COLORS.Orexin;
  if (low.includes('histamine')) return TRANSMITTER_COLORS.Histamine;
  if (low.includes('melatonin')) return TRANSMITTER_COLORS.Melatonin;
  return TRANSMITTER_COLORS.Unspecified;
}

export const SIGN_GLYPH = {
  excitatory: '+',
  inhibitory: '−',
  modulatory: '~',
  unspecified: '?',
};

export function createCircuitEngine(viewer) {
  let circuits3d = [];
  let activeCircuit = null;
  let playing = !viewer.prefersReducedMotion;
  let speed = 1.0;

  // Persistent visual prefs (synced from app.js localStorage)
  let prefs = {
    colorByTransmitter: false,
    xrayEdges: false,
    showEdgeLabels: true,
    signFilter: 'all', // 'all' | 'excitatory' | 'inhibitory' | 'modulatory'
  };

  // Optional Phase 6 overlay states
  let allCircuitsMode = false;
  let compareIds = [];

  // Hyper/hypo pulse boost mode: null | 'hyper' | 'hypo'
  let pulseMode = null;
  let highlightedEdgeStep = null;
  let highlightFlashUntil = 0;

  // Callback fired when user clicks a 3D hop badge
  let hopClickHandler = null;

  // Active 3D overlay objects (disposed on every switch/clear)
  let tubeGroup = null;
  let pulseMesh = null;
  let pulseCurves = []; // { curve, phase, speedScale, sign, edgeRecord }
  let edgeRecords = []; // { edge, circuitId, routeStep, curve, midPoint, meshes[], mats[], baseOpacity, baseColor, sign }
  let badgeHost = null;
  let badgeItems = []; // { el, midPoint, circuitId, routeStep, sign }

  // Per-structure connections overlay (unified from app.js toggleStructureConnections3d)
  let structConnGroup = null;
  let structConnPulses = []; // { curve, pulse, dir, off }
  let structConnActive = false;

  // Reusable scratch objects (zero per-frame allocations)
  const _pos = new THREE.Vector3();
  const _mat4 = new THREE.Matrix4();
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3(1, 1, 1);
  const _up = new THREE.Vector3(0, 1, 0);
  const _tangent = new THREE.Vector3();
  const _perp = new THREE.Vector3();
  const _edgeDir = new THREE.Vector3();
  const _color = new THREE.Color();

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

  function ensureBadgeHost() {
    const labelsLayer = document.getElementById('labels-layer');
    const parent = labelsLayer?.parentElement || document.body;
    if (!badgeHost || !badgeHost.parentNode) {
      badgeHost = document.createElement('div');
      badgeHost.className = 'circuit-hop-badges';
      parent.appendChild(badgeHost);
    }
    return badgeHost;
  }

  function clearBadges() {
    if (badgeHost) badgeHost.innerHTML = '';
    badgeItems = [];
  }

  function disposeVisuals() {
    if (tubeGroup) {
      tubeGroup.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose?.());
        else if (obj.material) obj.material.dispose();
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
    edgeRecords = [];
    clearBadges();
  }

  function clearStructureConnections() {
    if (structConnGroup) {
      structConnGroup.traverse((o) => {
        o.geometry?.dispose?.();
        if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
        else o.material?.dispose?.();
      });
      viewer.overlayGroup.remove(structConnGroup);
      structConnGroup = null;
    }
    structConnPulses = [];
    structConnActive = false;
  }

  function computeEdgeCurve(a, b, pairIndex = 0, pairCount = 1) {
    const size = viewer.getModelSize() || 1;
    const len = a.distanceTo(b);
    const mid = a.clone().lerp(b, 0.5);
    const center = viewer.getModelCenter();

    const outward = mid.clone().sub(center);
    if (outward.lengthSq() < 1e-6) outward.set(0, 1, 0);
    else outward.normalize();

    _edgeDir.copy(b).sub(a);
    if (_edgeDir.lengthSq() < 1e-6) _edgeDir.set(1, 0, 0);
    else _edgeDir.normalize();

    // Perpendicular vector separates parallel / bidirectional edges cleanly
    _perp.crossVectors(_edgeDir, outward);
    if (_perp.lengthSq() < 1e-6) _perp.crossVectors(_edgeDir, _up);
    if (_perp.lengthSq() < 1e-6) _perp.set(0, 0, 1);
    else _perp.normalize();

    const cap = Math.min(size * 0.042, len * 0.24);
    mid.addScaledVector(outward, cap * 0.72);
    const spreadSlot = pairCount > 1 ? pairIndex - (pairCount - 1) / 2 : 0;
    if (spreadSlot !== 0) {
      mid.addScaledVector(_perp, spreadSlot * Math.min(size * 0.028, len * 0.16));
    } else if (len > size * 0.06) {
      mid.addScaledVector(_perp, cap * 0.22);
    }

    return new THREE.CatmullRomCurve3([a.clone(), mid, b.clone()]);
  }

  function resolveEdgeColor(edge, fallbackColorHex) {
    if (prefs.colorByTransmitter && edge.transmitter) {
      return new THREE.Color(getTransmitterColor(edge.transmitter));
    }
    if (edge.sign === 'unspecified') return new THREE.Color('#78716c');
    return new THREE.Color(fallbackColorHex || '#0f766e');
  }

  function makeEdgeMaterial(color, baseOpacity = 0.9) {
    const xray = Boolean(prefs.xrayEdges);
    return new THREE.MeshStandardMaterial({
      color: color.clone(),
      emissive: color.clone(),
      emissiveIntensity: xray ? 0.42 : 0.3,
      roughness: 0.3,
      metalness: 0.06,
      transparent: true,
      opacity: baseOpacity,
      depthTest: !xray,
      clippingPlanes: xray ? [] : [viewer.slicePlane],
    });
  }

  function addArrowAndSignCue(group, curve, radius, mat, sign) {
    const meshes = [];
    if (sign !== 'excitatory' && sign !== 'inhibitory') return meshes;
    const endT = 0.92;
    const endPt = curve.getPointAt(endT);
    curve.getTangentAt(endT, _tangent).normalize();

    const coneLen = radius * 3.8;
    const coneRad = radius * 1.9;
    const coneGeo = new THREE.ConeGeometry(coneRad, coneLen, 8);
    const cone = new THREE.Mesh(coneGeo, mat);
    cone.position.copy(endPt);
    _quat.setFromUnitVectors(_up, _tangent);
    cone.quaternion.copy(_quat);
    cone.renderOrder = prefs.xrayEdges ? 52 : 10;
    group.add(cone);
    meshes.push(cone);

    // Non-colour cue for inhibitory edges: target "stop" ring perpendicular to tangent
    if (sign === 'inhibitory') {
      const ringGeo = new THREE.TorusGeometry(radius * 2.15, radius * 0.45, 6, 14);
      const ring = new THREE.Mesh(ringGeo, mat);
      ring.position.copy(curve.getPointAt(0.84));
      _quat.setFromUnitVectors(new THREE.Vector3(0, 0, 1), _tangent);
      ring.quaternion.copy(_quat);
      ring.renderOrder = prefs.xrayEdges ? 52 : 10;
      group.add(ring);
      meshes.push(ring);
    }
    return meshes;
  }

  function addModulatoryDashedTube(group, curve, radius, mat) {
    const meshes = [];
    const dashes = 9;
    for (let d = 0; d < dashes; d++) {
      const t0 = d / dashes;
      const t1 = Math.min(1, t0 + 0.56 / dashes);
      const pts = [
        curve.getPointAt(t0),
        curve.getPointAt((t0 + t1) * 0.5),
        curve.getPointAt(t1),
      ];
      const sub = new THREE.CatmullRomCurve3(pts);
      const geo = new THREE.TubeGeometry(sub, 6, radius * 0.85, 6, false);
      const seg = new THREE.Mesh(geo, mat);
      seg.renderOrder = prefs.xrayEdges ? 50 : 9;
      group.add(seg);
      meshes.push(seg);
    }
    return meshes;
  }

  function applyEdgeStylesFromPrefs() {
    const now = performance.now();
    const isFlash = now < highlightFlashUntil;
    for (const rec of edgeRecords) {
      const matchesFilter = prefs.signFilter === 'all' || rec.sign === prefs.signFilter;
      const isFocused = isFlash && highlightedEdgeStep != null && rec.routeStep === highlightedEdgeStep;
      const targetColor = resolveEdgeColor(rec.edge, rec.fallbackColorHex);
      const opacity = !matchesFilter ? 0.08 : isFocused ? 1.0 : rec.baseOpacity;

      for (const m of rec.mats) {
        m.color.copy(targetColor);
        m.emissive.copy(targetColor);
        m.emissiveIntensity = isFocused ? 0.95 : prefs.xrayEdges ? 0.42 : 0.3;
        m.opacity = opacity;
        m.depthTest = !prefs.xrayEdges;
        m.clippingPlanes = prefs.xrayEdges ? [] : [viewer.slicePlane];
        m.needsUpdate = true;
      }
      for (const mesh of rec.meshes) {
        mesh.renderOrder = prefs.xrayEdges ? 50 : isFocused ? 12 : 9;
        const sc = isFocused ? 1.38 : 1.0;
        if (mesh.geometry?.type === 'TubeGeometry') mesh.scale.set(1, 1, 1);
        else mesh.scale.setScalar(sc);
      }
    }

    if (pulseMesh) {
      pulseMesh.material.depthTest = !prefs.xrayEdges;
      pulseMesh.material.clippingPlanes = prefs.xrayEdges ? [] : [viewer.slicePlane];
      pulseMesh.renderOrder = prefs.xrayEdges ? 53 : 11;
      if (pulseMode === 'hyper') {
        pulseMesh.material.color.set('#f59e0b');
        pulseMesh.material.opacity = 1.0;
      } else if (pulseMode === 'hypo') {
        pulseMesh.material.color.set('#78716c');
        pulseMesh.material.opacity = 0.42;
      } else {
        pulseMesh.material.color.set('#2b241d');
        pulseMesh.material.opacity = 0.96;
      }
      pulseMesh.material.needsUpdate = true;
    }
    updateBadgeVisibility();
  }

  function updateBadgeVisibility() {
    if (!badgeHost) return;
    const show = Boolean(prefs.showEdgeLabels && badgeItems.length && !allCircuitsMode);
    badgeHost.hidden = !show;
  }

  /**
   * Build 3D edges for one or more circuits (or synthetic custom pathway edges).
   * Hop badges use projected DOM buttons inside #labels-layer (crisp text on
   * software GL without per-badge canvas textures; clickable for panel sync).
   */
  function buildCircuitEdges(renderBundles, { withPulses = true, withBadges = true } = {}) {
    disposeVisuals();
    if (!renderBundles.length) return;

    tubeGroup = new THREE.Group();
    tubeGroup.name = 'circuit-edges-group';
    viewer.overlayGroup.add(tubeGroup);

    const modelSize = viewer.getModelSize() || 1;
    const baseRadius = Math.max(0.0024, modelSize * 0.006);

    const pulseSpecs = [];
    const host = withBadges ? ensureBadgeHost() : null;

    for (const bundle of renderBundles) {
      const { circuit, edges, nodeCentroids, colorHex, opacityScale = 1.0 } = bundle;
      if (!edges.length) continue;

      // Count unordered pairs so parallel/bidirectional edges separate cleanly
      const pairCounts = new Map();
      const pairSeen = new Map();
      for (const e of edges) {
        const key = [e.from, e.to].sort().join('||');
        pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
      }

      const maxStep = Math.max(1, ...edges.map((e) => Number(e.routeStep) || 1));

      for (let idx = 0; idx < edges.length; idx++) {
        const edge = edges[idx];
        const a = nodeCentroids.get(edge.from);
        const b = nodeCentroids.get(edge.to);
        if (!a || !b || a.distanceToSquared(b) < 1e-8) continue;

        const pairKey = [edge.from, edge.to].sort().join('||');
        const pIdx = pairSeen.get(pairKey) || 0;
        pairSeen.set(pairKey, pIdx + 1);

        const curve = computeEdgeCurve(a, b, pIdx, pairCounts.get(pairKey) || 1);
        const sign = edge.sign || 'unspecified';
        const isUnsp = sign === 'unspecified';
        const r = isUnsp ? baseRadius * 0.68 : baseRadius;
        const baseOpacity = (isUnsp ? 0.62 : sign === 'modulatory' ? 0.82 : 0.92) * opacityScale;
        const color = resolveEdgeColor(edge, colorHex);
        const mat = makeEdgeMaterial(color, baseOpacity);

        const meshes = [];
        if (sign === 'modulatory') {
          meshes.push(...addModulatoryDashedTube(tubeGroup, curve, r, mat));
        } else {
          const geo = new THREE.TubeGeometry(curve, 24, r, 7, false);
          const mesh = new THREE.Mesh(geo, mat);
          mesh.renderOrder = prefs.xrayEdges ? 50 : 9;
          tubeGroup.add(mesh);
          meshes.push(mesh);
          meshes.push(...addArrowAndSignCue(tubeGroup, curve, r, mat, sign));
        }

        const midPoint = curve.getPointAt(0.5);
        const rec = {
          edge,
          circuitId: circuit.id,
          routeStep: edge.routeStep ?? idx + 1,
          curve,
          midPoint,
          meshes,
          mats: [mat],
          baseOpacity,
          fallbackColorHex: colorHex,
          sign,
        };
        edgeRecords.push(rec);

        if (withPulses) {
          const pulsesPerEdge = isUnsp ? 1 : sign === 'modulatory' ? 2 : 3;
          const speedScale = isUnsp ? 0 : sign === 'modulatory' ? 0.6 : 1.0;
          const stepOffset = ((Number(edge.routeStep) || idx + 1) - 1) / (maxStep + 0.5);
          for (let k = 0; k < pulsesPerEdge; k++) {
            pulseSpecs.push({
              curve,
              phase: isUnsp ? 0.5 : (stepOffset + k / pulsesPerEdge) % 1.0,
              speedScale,
              sign,
              edgeRecord: rec,
            });
          }
        }

        if (withBadges && host && edge.routeStep != null) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `circuit-hop-badge sign-${sign}`;
          btn.textContent = String(edge.routeStep);
          btn.title = `Step ${edge.routeStep}: ${edge.transmitter || 'Unspecified'} (${sign})${edge.via ? ` · ${edge.via}` : ''}`;
          btn.setAttribute('aria-label', `Route step ${edge.routeStep}, ${edge.transmitter || 'signal'}, ${sign}`);
          btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (hopClickHandler) hopClickHandler(circuit.id, edge.routeStep, edge);
          });
          host.appendChild(btn);
          badgeItems.push({ el: btn, midPoint, circuitId: circuit.id, routeStep: edge.routeStep, sign });
        }
      }
    }

    if (withPulses && pulseSpecs.length) {
      const pGeo = new THREE.SphereGeometry(baseRadius * 1.95, 8, 6);
      const pMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color('#2b241d'),
        transparent: true,
        opacity: 0.96,
        depthTest: !prefs.xrayEdges,
        clippingPlanes: prefs.xrayEdges ? [] : [viewer.slicePlane],
      });
      pulseMesh = new THREE.InstancedMesh(pGeo, pMat, pulseSpecs.length);
      pulseMesh.frustumCulled = false;
      pulseMesh.renderOrder = prefs.xrayEdges ? 53 : 11;
      viewer.overlayGroup.add(pulseMesh);
      pulseCurves = pulseSpecs;
    }

    applyEdgeStylesFromPrefs();
  }

  function resolveCircuitBundle(c, opacityScale = 1.0) {
    const allLabels = [];
    const markerIds = [];
    const nodeCentroids = new Map();
    for (const node of c.nodes || []) {
      const labels = node.match || [];
      allLabels.push(...labels);
      if (node.markerId && !markerIds.includes(node.markerId)) markerIds.push(node.markerId);
      const pt = viewer.getCentroidForLabels(labels, node.markerId || null);
      if (pt) nodeCentroids.set(node.key, pt);
    }
    const edges = (c.edges || []).length
      ? c.edges
      : (c.nodes || []).slice(0, -1).map((n, i) => ({
          from: n.key,
          to: c.nodes[i + 1].key,
          transmitter: 'Unspecified',
          sign: 'unspecified',
          via: null,
          routeStep: i + 1,
          teaching: 'Direction not specified in cited text',
        }));
    return { circuit: c, edges, nodeCentroids, allLabels, markerIds, colorHex: c.color || '#14b8a6', opacityScale };
  }

  function activateCircuitById(id, { preserveCompare = false } = {}) {
    allCircuitsMode = false;
    pulseMode = null;
    if (!preserveCompare) compareIds = [];
    const c = circuits3d.find((x) => x.id === id);
    if (!c) {
      clearCircuit();
      return null;
    }
    activeCircuit = c;
    appState.activeCircuitId = c.id;

    const bundle = resolveCircuitBundle(c, 1.0);
    const res = viewer.applyHighlightSet({
      labels: bundle.allLabels,
      colorHex: bundle.colorHex,
      markerIds: bundle.markerIds,
      focus: true,
      ghost: 0.08,
    });
    buildCircuitEdges([bundle], { withPulses: true, withBadges: true });
    announceSR(
      `Activated circuit ${c.name}: ${res.matchedCount} structures, ${bundle.edges.length} directed edges.`,
    );
    return { circuit: c, matchedCount: res.matchedCount, edgeCount: bundle.edges.length };
  }

  function toggleCompareCircuit(id) {
    if (!id) return [];
    const c = circuits3d.find((x) => x.id === id);
    if (!c) return compareIds;
    allCircuitsMode = false;
    if (compareIds.includes(id)) {
      compareIds = compareIds.filter((x) => x !== id);
    } else if (compareIds.length >= 2) {
      compareIds = [compareIds[1], id];
    } else {
      compareIds = [...compareIds, id];
    }
    if (compareIds.length === 0) {
      clearCircuit();
      return [];
    }
    if (compareIds.length === 1) {
      activateCircuitById(compareIds[0], { preserveCompare: true });
      return compareIds;
    }

    const b1 = resolveCircuitBundle(circuits3d.find((x) => x.id === compareIds[0]), 0.92);
    const b2 = resolveCircuitBundle(circuits3d.find((x) => x.id === compareIds[1]), 0.92);
    const allLabels = [...new Set([...b1.allLabels, ...b2.allLabels])];
    const allMarkers = [...new Set([...b1.markerIds, ...b2.markerIds])];
    activeCircuit = b2.circuit;
    appState.activeCircuitId = b2.circuit.id;
    viewer.applyHighlightSet({
      labels: allLabels,
      colorHex: '#0f766e',
      markerIds: allMarkers,
      focus: true,
      ghost: 0.07,
    });
    buildCircuitEdges([b1, b2], { withPulses: true, withBadges: false });

    // Ring shared nodes between both circuits
    const labels1 = new Set(b1.allLabels.map((l) => l.toLowerCase()));
    const sharedLabels = b2.allLabels.filter((l) => labels1.has(l.toLowerCase()));
    if (sharedLabels.length && tubeGroup) {
      const ringRadius = Math.max(0.008, (viewer.getModelSize() || 1) * 0.022);
      const rMat = new THREE.MeshBasicMaterial({ color: '#f59e0b', transparent: true, opacity: 0.95, depthTest: false });
      const seen = new Set();
      for (const lbl of sharedLabels) {
        if (seen.has(lbl)) continue;
        seen.add(lbl);
        const pt = viewer.getCentroidForLabels([lbl]);
        if (!pt) continue;
        const ring = new THREE.Mesh(new THREE.TorusGeometry(ringRadius, ringRadius * 0.16, 6, 18), rMat);
        ring.position.copy(pt);
        ring.renderOrder = 55;
        tubeGroup.add(ring);
      }
    }
    announceSR(`Comparing ${b1.circuit.name} and ${b2.circuit.name} (${sharedLabels.length} shared structures ringed).`);
    return [...compareIds];
  }

  function setAllCircuitsOverlay(on) {
    allCircuitsMode = Boolean(on);
    compareIds = [];
    pulseMode = null;
    if (!allCircuitsMode) {
      clearCircuit();
      return false;
    }
    activeCircuit = null;
    appState.activeCircuitId = null;
    const bundles = [];
    const allLabels = [];
    const allMarkers = [];
    for (const c of circuits3d) {
      const b = resolveCircuitBundle(c, 0.36);
      bundles.push(b);
      allLabels.push(...b.allLabels);
      allMarkers.push(...b.markerIds);
    }
    viewer.applyHighlightSet({
      labels: [...new Set(allLabels)],
      colorHex: '#64748b',
      markerIds: [...new Set(allMarkers)],
      focus: false,
      ghost: 0.14,
      fly: false,
    });
    // Edges-only mode (no pulses/badges) for smooth software-GL performance
    buildCircuitEdges(bundles, { withPulses: false, withBadges: false });
    announceSR(`Showing all ${circuits3d.length} circuits simultaneously (edges only; schematic routes).`);
    return true;
  }

  function activateCustomPathway({ labels = [], markerIds = [], nodeRefs = [], edges = null, colorHex = '#14b8a6', ghost = 0.08 }) {
    activeCircuit = null;
    allCircuitsMode = false;
    compareIds = [];
    pulseMode = null;
    appState.activeCircuitId = null;

    const nodeCentroids = new Map();
    const synthNodes = [];
    for (let i = 0; i < nodeRefs.length; i++) {
      const ref = nodeRefs[i];
      const pt = viewer.getCentroidForLabels(ref.atlasLabels || [], ref.markerId || null);
      if (pt) {
        const key = `n${i}`;
        nodeCentroids.set(key, pt);
        synthNodes.push({ key, match: ref.atlasLabels || [], markerId: ref.markerId || null });
      }
    }

    const res = viewer.applyHighlightSet({
      labels,
      colorHex,
      markerIds,
      focus: true,
      ghost,
    });

    if (synthNodes.length >= 2) {
      const synthEdges = Array.isArray(edges) && edges.length
        ? edges
        : synthNodes.slice(0, -1).map((n, i) => ({
            from: n.key,
            to: synthNodes[i + 1].key,
            transmitter: 'Unspecified',
            sign: 'unspecified',
            via: null,
            routeStep: i + 1,
            teaching: 'Direction not specified in cited text',
          }));
      buildCircuitEdges(
        [{ circuit: { id: 'custom' }, edges: synthEdges, nodeCentroids, colorHex, opacityScale: 1.0 }],
        { withPulses: true, withBadges: false },
      );
    } else {
      disposeVisuals();
    }
    return res;
  }

  function pulseEdge(circuitId, routeStep) {
    if (!activeCircuit || activeCircuit.id !== circuitId) {
      activateCircuitById(circuitId);
    }
    highlightedEdgeStep = Number(routeStep);
    highlightFlashUntil = performance.now() + 2200;
    applyEdgeStylesFromPrefs();
  }

  function focusEdge(circuitId, routeStep) {
    if (!activeCircuit || activeCircuit.id !== circuitId) {
      activateCircuitById(circuitId);
    }
    const match = edgeRecords.find((r) => r.circuitId === circuitId && Number(r.routeStep) === Number(routeStep));
    if (match) {
      const fromNode = activeCircuit.nodes.find((n) => n.key === match.edge.from);
      const toNode = activeCircuit.nodes.find((n) => n.key === match.edge.to);
      const focusLabels = [...(fromNode?.match || []), ...(toNode?.match || [])];
      const focusMarkers = [fromNode?.markerId, toNode?.markerId].filter(Boolean);
      if (focusLabels.length || focusMarkers.length) {
        viewer.applyHighlightSet({
          labels: focusLabels,
          colorHex: prefs.colorByTransmitter ? getTransmitterColor(match.edge.transmitter) : activeCircuit.color || '#14b8a6',
          markerIds: focusMarkers,
          focus: true,
          ghost: 0.08,
          fly: true,
        });
      }
    }
    pulseEdge(circuitId, routeStep);
  }

  function pulseEdgeSequence(circuitId, mode) {
    if (!activeCircuit || activeCircuit.id !== circuitId) {
      activateCircuitById(circuitId);
    }
    pulseMode = mode === 'hyper' || mode === 'hypo' ? mode : null;
    if (pulseMode) {
      playing = true;
      announceSR(
        pulseMode === 'hyper'
          ? `Simulating hyperactive ${activeCircuit?.name || 'circuit'}: faster amber signal pulses.`
          : `Simulating hypoactive ${activeCircuit?.name || 'circuit'}: dimmed slower signal pulses.`,
      );
    }
    applyEdgeStylesFromPrefs();
    return pulseMode;
  }

  /**
   * Unified per-structure 3D connection overlay (extracted from app.js
   * toggleStructureConnections3d so circuit routes and structure connections
   * share the same engine, dispose semantics, and sign/direction conventions).
   * Supports optional 2-hop BFS expansion capped at 18 total edges.
   */
  function showStructureConnections(conn, anat, { includeTwoHop = false } = {}) {
    clearStructureConnections();
    if (!conn) return { count: 0, capped: false };
    const centerPos =
      viewer.getCentroidForLabels?.(conn.atlasLabels || [], conn.markerId || null) ||
      viewer.getStructureAnchorById?.(anat.id);
    if (!centerPos) {
      announceSR('No 3D anchor is available for this structure yet (schematic placement).');
      return { count: 0, capped: false };
    }

    const size = viewer.getModelSize?.() || 1;
    const group = new THREE.Group();
    group.name = 'structure-connections';
    viewer.overlayGroup.add(group);
    const pulses = [];
    const MAX_TOTAL = 18;
    let capped = false;

    const addConn = (c, dir, hopDepth = 1, fromPos = centerPos) => {
      if (pulses.length >= MAX_TOTAL) { capped = true; return; }
      if (!c.atlasLabel) return;
      const target = viewer.getCentroidForLabels?.([c.atlasLabel], c.markerId || null);
      if (!target || target.distanceToSquared(fromPos) < 1e-8) return;
      const a = dir === 'in' ? target : fromPos;
      const b = dir === 'in' ? fromPos : target;
      const mid = a.clone().add(b).multiplyScalar(0.5);
      mid.y += a.distanceTo(b) * 0.16 + size * 0.02;
      const curve = new THREE.QuadraticBezierCurve3(a.clone(), mid, b.clone());
      const colorHex = dir === 'in' ? 0xd97706 : dir === 'out' ? 0x0f766e : 0x8a7f6d;
      const op = hopDepth === 1 ? 0.85 : 0.36;
      const rad = Math.max(0.0012, size * (hopDepth === 1 ? 0.0017 : 0.0012));

      const tubeMat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: op, depthTest: false });
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 22, rad, 6, false), tubeMat);
      tube.renderOrder = hopDepth === 1 ? 50 : 48;
      group.add(tube);

      const pulseMat = new THREE.MeshBasicMaterial({
        color: dir === 'out' ? 0x2dd4bf : dir === 'in' ? 0xffb84d : 0xb8ab94,
        transparent: hopDepth > 1,
        opacity: hopDepth === 1 ? 1 : 0.55,
        depthTest: false,
      });
      const pulse = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.0024, size * (hopDepth === 1 ? 0.0032 : 0.0022)), 8, 6), pulseMat);
      pulse.renderOrder = 51;
      group.add(pulse);

      const dotMat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: hopDepth === 1 ? 0.95 : 0.45, depthTest: false });
      const dot = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.0032, size * (hopDepth === 1 ? 0.0042 : 0.0028)), 8, 6), dotMat);
      dot.renderOrder = 51;
      dot.position.copy(target);
      group.add(dot);

      // Add small inhibitory stop ring when circuit edge sign is inhibitory
      if (c.sign === 'inhibitory') {
        curve.getTangentAt(0.84, _tangent).normalize();
        const ring = new THREE.Mesh(new THREE.TorusGeometry(rad * 2.5, rad * 0.55, 6, 12), tubeMat);
        ring.position.copy(curve.getPointAt(0.84));
        _quat.setFromUnitVectors(new THREE.Vector3(0, 0, 1), _tangent);
        ring.quaternion.copy(_quat);
        ring.renderOrder = 52;
        group.add(ring);
      }

      pulses.push({ curve, pulse, dir, off: (pulses.length * 0.17) % 1 });
    };

    const inList = (conn.inputs || []).slice(0, 6);
    const outList = (conn.outputs || []).slice(0, 6);
    inList.forEach((c) => addConn(c, 'in', 1, centerPos));
    outList.forEach((c) => addConn(c, 'out', 1, centerPos));

    if (includeTwoHop && (conn.twoHop || []).length) {
      for (const h2 of conn.twoHop) {
        if (pulses.length >= MAX_TOTAL) { capped = true; break; }
        const anchorPos = h2.viaAtlasLabel ? viewer.getCentroidForLabels?.([h2.viaAtlasLabel]) : centerPos;
        if (!anchorPos) continue;
        addConn(h2, h2.dir || 'out', 2, anchorPos);
      }
    }

    if (!pulses.length) {
      viewer.overlayGroup.remove(group);
      announceSR('No connected structures could be located in the 3D atlas for this selection.');
      return { count: 0, capped: false };
    }

    structConnGroup = group;
    structConnPulses = pulses;
    structConnActive = true;
    const msg = capped
      ? `Showing ${pulses.length} connection lines (capped at ${MAX_TOTAL} edges for clarity) around ${conn.centerName}.`
      : `Showing ${pulses.length} connection lines in 3D: gold pulses travel into ${conn.centerName}, teal pulses travel out of it.`;
    announceSR(msg);
    return { count: pulses.length, capped };
  }

  function clearCircuit() {
    activeCircuit = null;
    allCircuitsMode = false;
    compareIds = [];
    pulseMode = null;
    highlightedEdgeStep = null;
    highlightFlashUntil = 0;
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

  /**
   * Return directed circuit edges entering or leaving a given atlas label.
   * Used by structure-medical.js to unify dossier/diagram/hover metadata.
   */
  function getEdgesForStructureLabel(label) {
    const lower = String(label || '').toLowerCase();
    if (!lower) return [];
    const results = [];
    for (const c of circuits3d) {
      const nodeByKey = new Map((c.nodes || []).map((n) => [n.key, n]));
      const matchingKeys = new Set();
      for (const n of c.nodes || []) {
        if ((n.match || []).some((m) => lower === m.toLowerCase() || lower.includes(m.toLowerCase()))) {
          matchingKeys.add(n.key);
        }
      }
      if (!matchingKeys.size) continue;
      for (const e of c.edges || []) {
        const isIn = matchingKeys.has(e.to);
        const isOut = matchingKeys.has(e.from);
        if (!isIn && !isOut) continue;
        const otherNode = nodeByKey.get(isIn ? e.from : e.to);
        results.push({
          circuitId: c.id,
          circuitName: c.name,
          dir: isIn ? 'in' : 'out',
          otherKey: otherNode?.key || '',
          otherLabel: otherNode?.match?.[0] || '',
          markerId: otherNode?.markerId || null,
          transmitter: e.transmitter,
          sign: e.sign,
          via: e.via,
          routeStep: e.routeStep,
          teaching: e.teaching,
        });
      }
    }
    return results;
  }

  function setEdgePrefs(partial = {}) {
    prefs = { ...prefs, ...partial };
    applyEdgeStylesFromPrefs();
    return { ...prefs };
  }

  // Single tick hook drives both circuit pulses, hop badge projection, and structure connections
  viewer.addTickHook((dt, elapsed) => {
    // 1) Circuit pulses + flash expiry
    if (pulseMesh && pulseCurves.length) {
      const activeMotion = playing && !viewer.prefersReducedMotion;
      const modeMult = pulseMode === 'hyper' ? 2.0 : pulseMode === 'hypo' ? 0.45 : 1.0;
      for (let i = 0; i < pulseCurves.length; i++) {
        const item = pulseCurves[i];
        if (activeMotion && item.speedScale > 0) {
          item.phase = (item.phase + dt * 0.26 * speed * item.speedScale * modeMult) % 1.0;
        }
        const matchesFilter = prefs.signFilter === 'all' || item.sign === prefs.signFilter;
        const s = matchesFilter ? (pulseMode === 'hyper' ? 1.25 : pulseMode === 'hypo' ? 0.72 : 1.0) : 0.0;
        item.curve.getPointAt(item.phase, _pos);
        _scale.setScalar(s);
        _mat4.compose(_pos, _quat.identity(), _scale);
        pulseMesh.setMatrixAt(i, _mat4);
      }
      pulseMesh.instanceMatrix.needsUpdate = true;
    }

    if (highlightFlashUntil && performance.now() >= highlightFlashUntil) {
      highlightFlashUntil = 0;
      highlightedEdgeStep = null;
      applyEdgeStylesFromPrefs();
    }

    // 2) Projected DOM hop badges
    if (badgeHost && !badgeHost.hidden && badgeItems.length) {
      for (const b of badgeItems) {
        const matchesFilter = prefs.signFilter === 'all' || b.sign === prefs.signFilter;
        const p = viewer.projectPoint(b.midPoint);
        if (p.behind || !matchesFilter) {
          b.el.style.display = 'none';
        } else {
          b.el.style.display = 'inline-flex';
          b.el.style.left = `${p.x.toFixed(1)}px`;
          b.el.style.top = `${p.y.toFixed(1)}px`;
        }
      }
    }

    // 3) Per-structure connection pulses (unified engine)
    if (structConnActive && structConnPulses.length) {
      const reduced = viewer.prefersReducedMotion;
      for (const p of structConnPulses) {
        let t;
        if (reduced) t = p.dir === 'related' ? 0.5 : 0.85;
        else if (p.dir === 'related') t = 0.5 + 0.5 * Math.sin(elapsed * 1.4 + p.off * 9);
        else t = (elapsed * 0.22 + p.off) % 1;
        p.pulse.position.copy(p.curve.getPoint(t));
      }
    }
  });

  return {
    loadCircuits3D,
    getCircuits: () => circuits3d,
    getActiveCircuit: () => activeCircuit,
    activateCircuitById,
    activateCustomPathway,
    clearCircuit,
    getCircuitsForStructureLabel,
    getEdgesForStructureLabel,
    pulseEdge,
    focusEdge,
    pulseEdgeSequence,
    setAllCircuitsOverlay,
    isAllCircuitsOverlay: () => allCircuitsMode,
    toggleCompareCircuit,
    getCompareIds: () => [...compareIds],
    showStructureConnections,
    clearStructureConnections,
    isStructureConnectionsActive: () => structConnActive,
    setEdgePrefs,
    getEdgePrefs: () => ({ ...prefs }),
    onHopBadgeClick(cb) {
      hopClickHandler = cb;
    },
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
