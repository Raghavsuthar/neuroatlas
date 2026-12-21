/**
 * Sensory Pathways Explorer — "Your High-Tech Brain: Follow the 8 Sensory Inputs"
 *
 * Loads content/pathways/sensory-pathways.json (mirrored to
 * /data/content/pathways/): 8 sense pathways + neuron FIRE-rule foundation +
 * 2 integrative loops, transcribed/paraphrased from the user-supplied slide.
 * Each step highlights its atlas meshes in 3D (exact/proxy/schematic badge),
 * shows plain-language function, precise location + demarcation, excitatory /
 * inhibitory (slide red = inhibitory) type, transmitter, clinical pearl and
 * psychiatry link. Resident depth = full detail + sources; Quick Rev = plain
 * sentence + location only. Same cite-only contract as disorders/structures.
 */

import { appState, escHtml, announceSR } from './state.js';

const CONTENT_BASE = '/data/content';
const PATHWAYS_URL = `${CONTENT_BASE}/pathways/sensory-pathways.json`;
const SOURCES_URL = `${CONTENT_BASE}/registries/sources.json`;
const PLAY_MS = 2600;

export function createSensoryPathwayExplorer({ viewer, circuitEngine }) {
  let loaded = false;
  let loadingPromise = null;
  let pathways = [];
  let sources = new Map();
  let activePathwayId = null;
  let activeStep = 0;
  let playTimer = null;
  // In-brain sticky notes state
  const anchorCache = new Map(); // pathwayId -> Vector3[]
  let currentAnchor = null;
  let cardEl = null;
  let cardDismissed = false;
  let showAllMode = false;

  // Keep the floating sticky-note card glued to the active structure in 3D
  try {
    viewer.addTickHook?.(() => positionStickyCard());
  } catch { /* viewer without tick hooks — card positions on activate only */ }

  const activePathway = () => pathways.find((p) => p.id === activePathwayId) || null;

  async function ensureLoaded() {
    if (loaded) return pathways;
    if (loadingPromise) return loadingPromise;
    loadingPromise = (async () => {
      try {
        const [pw, src] = await Promise.all([
          fetch(PATHWAYS_URL).then((r) => (r.ok ? r.json() : { pathways: [] })),
          fetch(SOURCES_URL).then((r) => (r.ok ? r.json() : { sources: [] })),
        ]);
        pathways = pw.pathways || [];
        sources = new Map((src.sources || []).map((s) => [s.id, s]));
      } catch (err) {
        console.warn('Could not load sensory pathways:', err);
        pathways = [];
      }
      loaded = true;
      return pathways;
    })();
    return loadingPromise;
  }

  function stopPlay() {
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
    }
  }

  function evBadge(level) {
    return `<span class="badge ev-${escHtml(level || 'unsourced')}">${escHtml(level || 'unsourced')}</span>`;
  }

  function precBadge(precision) {
    if (!precision) return '';
    return `<span class="badge prec-${escHtml(precision)}">${escHtml(precision)}</span>`;
  }

  function typeBadge(type) {
    const t = type || 'excitatory';
    const label = t === 'inhibitory' ? 'inhibitory — brake (red)' : t === 'modulatory' ? 'modulatory — tuning' : 'excitatory — go';
    return `<span class="badge path-type-${escHtml(t)}">${escHtml(label)}</span>`;
  }

  function sourcesDetailsHtml(sourceIds = []) {
    if (!sourceIds.length) return '';
    const rows = sourceIds
      .map((sid) => {
        const s = sources.get(sid);
        if (!s) return `<li>${escHtml(sid)}</li>`;
        return `<li><a href="${escHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escHtml(s.title)}</a>${s.year ? ` (${escHtml(s.year)})` : ''}</li>`;
      })
      .join('');
    return `<details class="source-details"><summary>Sources (${sourceIds.length})</summary><ul class="source-list">${rows}</ul></details>`;
  }

  function labelChipsHtml(step) {
    const labels = step.atlasRef?.atlasLabels || [];
    if (!labels.length) {
      return `<p class="inspector-prose" style="font-size:0.78rem">No mesh for this station in the 437 atlas — schematic step, location described in text. <span class="badge prec-schematic">schematic</span></p>`;
    }
    return `<div class="chip-bar">${labels
      .map((l) => `<button type="button" class="link-chip" data-pathway-label="${escHtml(l)}" title="Open this exact area in the Structure Inspector">${escHtml(l)} ↗</button>`)
      .join('')}</div>`;
  }

  function stepCardHtml(p, step, idx) {
    const isActive = idx === activeStep;
    const isQuick = appState.depth === 'quick';
    const plain = isQuick ? String(step.plain || '').split(/(?<=[.!?])\s+/)[0] : step.plain;
    const residentOnly = isQuick
      ? ''
      : `
      ${step.demarcation ? `<div class="metric-cell" style="margin-top:6px"><span class="metric-key">Demarcation — borders &amp; landmarks</span><span class="inspector-prose">${escHtml(step.demarcation)}</span></div>` : ''}
      ${step.clinicalPearl ? `<div class="pathway-clinical"><span class="metric-key">Ward pearl — lesion / bedside test</span><p class="inspector-prose">${escHtml(step.clinicalPearl)}</p></div>` : ''}
      ${step.psychiatryLink ? `<div class="pathway-psych"><span class="metric-key">Psychiatry link</span><p class="inspector-prose">${escHtml(step.psychiatryLink)}</p></div>` : ''}`;
    return `
      <article class="pathway-step${isActive ? ' pathway-step-active' : ''}" data-step-idx="${idx}" style="--pathway-color:${escHtml(p.color || '#14b8a6')}">
        <button type="button" class="pathway-step-head" data-pathway-step="${idx}" aria-expanded="${isActive}">
          <span class="pathway-step-num">${escHtml(step.n)}</span>
          <span class="pathway-step-title">${escHtml(step.title)}</span>
          <span class="pathway-step-state">${isActive ? '● in 3D' : '▶ show'}</span>
        </button>
        ${isActive ? `
          <div class="pathway-step-body">
            <p class="inspector-prose">${escHtml(plain)}</p>
            <div class="badge-row">
              ${typeBadge(step.type)}
              ${precBadge(step.atlasRef?.precision)}
              ${step.transmitter ? `<span class="badge path-transmitter">${escHtml(step.transmitter)}</span>` : ''}
              ${evBadge(step.evidence)}
            </div>
            ${step.location ? `<div class="metric-cell" style="margin-top:6px"><span class="metric-key">Precise location in this 3D atlas</span><span class="inspector-prose">${escHtml(step.location)}</span></div>` : ''}
            ${residentOnly}
            <div class="section-label" style="margin-top:8px">Highlighted area — click to open its full medical entry</div>
            ${labelChipsHtml(step)}
            ${isQuick ? '' : sourcesDetailsHtml(step.sourceIds || [])}
          </div>` : ''}
      </article>`;
  }

  function renderDetail() {
    const p = activePathway();
    const body = document.getElementById('inspector-body');
    const kicker = document.getElementById('inspector-kicker');
    const title = document.getElementById('inspector-title');
    if (!p || !body) return;
    appState.inspectorMode = 'sensory';
    document.getElementById('inspector-drawer')?.classList.remove('collapsed');
    appState.inspectorOpen = true;
    document.getElementById('btn-toggle-inspector')?.classList.add('active');
    const starBtn = document.getElementById('btn-star-inspector');
    if (starBtn) starBtn.hidden = true;
    const printBtn = document.getElementById('btn-print-inspector');
    if (printBtn) printBtn.hidden = false;

    if (kicker) {
      kicker.innerHTML = `<span>Sensory Pathway ${escHtml(p.number)} · PPT “High-Tech Brain”</span><span aria-hidden="true">·</span><span>${escHtml(p.steps.length)} stations</span>`;
    }
    if (title) title.textContent = p.name;

    const isPlaying = Boolean(playTimer);
    body.innerHTML = `
      <div class="inspector-section">
        <p class="inspector-prose"><strong>Easy version:</strong> ${escHtml(p.oneLiner)}</p>
        ${p.pptFact ? `<p class="inspector-prose pathway-pptfact">${escHtml(p.pptFact)}</p>` : ''}
        ${p.receptor ? `<div class="metric-cell" style="margin-top:6px"><span class="metric-key">Receptor / entry point</span><span class="inspector-prose">${escHtml(p.receptor)}</span></div>` : ''}
        <div class="badge-row" style="margin-top:8px">
          <span class="badge path-type-excitatory">green / colour = excitatory (go)</span>
          <span class="badge path-type-inhibitory">red = inhibitory (brake, GABA)</span>
          <span class="badge path-type-modulatory">modulatory = tuning</span>
        </div>
        <div class="pathway-controls" role="group" aria-label="Pathway walkthrough controls">
          <button type="button" class="ctrl-btn" id="sensory-prev" ${activeStep <= 0 ? 'disabled' : ''}>← Prev station</button>
          <button type="button" class="ctrl-btn is-active" id="sensory-play">${isPlaying ? '⏸ Pause walkthrough' : '▶ Walk me through it'}</button>
          <button type="button" class="ctrl-btn" id="sensory-next" ${activeStep >= p.steps.length - 1 ? 'disabled' : ''}>Next station →</button>
          <button type="button" class="ctrl-btn" id="sensory-showall">Show whole pathway in 3D</button>
          <span class="metric-key">Station ${activeStep + 1} / ${p.steps.length}</span>
        </div>
      </div>
      <div class="pathway-steps">
        ${p.steps.map((s, i) => stepCardHtml(p, s, i)).join('')}
      </div>
      ${p.wardTip ? `<div class="inspector-section pathway-wardtip"><div class="section-label">On the ward — 10-second version</div><p class="inspector-prose">${escHtml(p.wardTip)}</p></div>` : ''}
      ${p.omitted?.length ? `<div class="omitted-note"><strong>Not meshed in this atlas (disclosed, not fabricated):</strong> ${escHtml(p.omitted.join('; '))}</div>` : ''}
      <p class="metric-key" style="margin-top:8px">Educational reference only — pathway stations are teaching simplifications mapped to the nearest segmented meshes. Verify clinical decisions against IPS guidelines.</p>
    `;

    body.querySelectorAll('[data-pathway-step]').forEach((btn) => {
      btn.addEventListener('click', () => activateStep(Number(btn.dataset.pathwayStep)));
    });
    body.querySelectorAll('[data-pathway-label]').forEach((chip) => {
      chip.addEventListener('click', () => jumpToLabel(chip.dataset.pathwayLabel));
    });
    document.getElementById('sensory-prev')?.addEventListener('click', () => activateStep(Math.max(0, activeStep - 1)));
    document.getElementById('sensory-next')?.addEventListener('click', () => activateStep(Math.min(p.steps.length - 1, activeStep + 1)));
    document.getElementById('sensory-showall')?.addEventListener('click', showWholePathway);
    document.getElementById('sensory-play')?.addEventListener('click', togglePlay);
    const printBtn2 = document.getElementById('btn-print-inspector');
    printBtn2?.addEventListener('click', () => {
      document.title = `${p.name} — NeuroAtlas`;
      window.print();
    });
  }

  /* =======================================================================
     IN-BRAIN STICKY NOTES: numbered pins on every station + floating
     station card anchored to the active structure (follows orbit/zoom).
     ======================================================================= */

  function shortTitle(t) {
    const s = String(t || '');
    return s.length > 28 ? `${s.slice(0, 27)}…` : s;
  }

  function computeAnchors(p) {
    if (anchorCache.has(p.id)) return anchorCache.get(p.id);
    const raw = (p.steps || []).map((s) => {
      const ref = s.atlasRef || {};
      try {
        return viewer.getCentroidForLabels(ref.atlasLabels || [], ref.markerId || null);
      } catch {
        return null;
      }
    });
    const anchors = raw.map((v, i) => {
      if (v) return v;
      // schematic station (retina, cochlea…): anchor to nearest resolvable station in this pathway
      for (let d = 1; d < raw.length; d++) {
        if (raw[i - d]) return raw[i - d];
        if (raw[i + d]) return raw[i + d];
      }
      try { return viewer.getModelCenter?.() || null; } catch { return null; }
    });
    anchorCache.set(p.id, anchors);
    return anchors;
  }

  function ensureCardEl() {
    if (cardEl && document.body.contains(cardEl)) return cardEl;
    cardEl = document.createElement('div');
    cardEl.id = 'sticky-station-card';
    cardEl.setAttribute('role', 'dialog');
    cardEl.setAttribute('aria-label', 'Pathway station sticky note');
    document.body.appendChild(cardEl);
    return cardEl;
  }

  function hideStickyCard() {
    if (cardEl) cardEl.style.display = 'none';
  }

  function positionStickyCard() {
    if (!cardEl || cardDismissed || !currentAnchor || typeof viewer.projectPoint !== 'function') return;
    const pr = viewer.projectPoint(currentAnchor);
    if (!pr || pr.behind || pr.x < -40 || pr.x > pr.w + 40 || pr.y < 40 || pr.y > pr.h) {
      cardEl.style.visibility = 'hidden';
      return;
    }
    cardEl.style.visibility = 'visible';
    const left = Math.max(8, Math.min(pr.x + 16, Math.max(8, pr.w - 296)));
    const top = Math.max(64, Math.min(pr.y + 16, Math.max(64, pr.h - 230)));
    cardEl.style.left = `${left}px`;
    cardEl.style.top = `${top}px`;
  }

  function renderStickyCard() {
    const p = activePathway();
    const el = ensureCardEl();
    if (!p || cardDismissed) {
      hideStickyCard();
      return;
    }
    const step = p.steps[activeStep];
    if (!step) {
      hideStickyCard();
      return;
    }
    const isQuick = appState.depth === 'quick';
    const plain = isQuick
      ? String(step.plain || '').split(/(?<=[.!?])\s+/)[0]
      : step.plain;
    const locShort = String(step.location || '').split(/(?<=[.!?])\s+/)[0];
    const firstLabel = (step.atlasRef?.atlasLabels || [])[0] || null;
    el.style.display = 'block';
    el.style.borderTopColor = p.color || '#b45309';
    el.innerHTML = `
      <button type="button" class="sticky-card-close" data-sticky-close aria-label="Hide sticky note">✕</button>
      <div class="sticky-card-head">
        <span class="sticky-card-num" style="background:${escHtml(p.color || '#b45309')}">${escHtml(step.n)}</span>
        <span class="sticky-card-title">${escHtml(step.title)}</span>
      </div>
      <p class="sticky-card-plain">${escHtml(plain)}</p>
      ${locShort ? `<p class="sticky-card-loc"><strong>Here:</strong> ${escHtml(locShort)}</p>` : ''}
      <div class="badge-row">
        ${typeBadge(step.type)}
        ${precBadge(step.atlasRef?.precision)}
        ${step.transmitter ? `<span class="badge path-transmitter">${escHtml(step.transmitter)}</span>` : ''}
      </div>
      <div class="sticky-card-actions">
        <button type="button" class="mini-btn" data-sticky-prev ${activeStep <= 0 ? 'disabled' : ''}>← Prev</button>
        <button type="button" class="mini-btn" data-sticky-next ${activeStep >= p.steps.length - 1 ? 'disabled' : ''}>Next →</button>
        <button type="button" class="mini-btn" data-sticky-learn ${firstLabel ? '' : 'disabled'} title="${firstLabel ? `Learn ${escHtml(firstLabel)} in full` : 'No mesh for this station'}">Learn this structure ↗</button>
      </div>
      <p class="sticky-card-hint">Sticky note — pinned to this structure in 3D. Orbit/zoom and it follows. Click a numbered pin to travel there.</p>
    `;
    el.querySelector('[data-sticky-close]')?.addEventListener('click', () => {
      cardDismissed = true;
      hideStickyCard();
    });
    el.querySelector('[data-sticky-prev]')?.addEventListener('click', () => activateStep(Math.max(0, activeStep - 1)));
    el.querySelector('[data-sticky-next]')?.addEventListener('click', () => activateStep(Math.min(p.steps.length - 1, activeStep + 1)));
    el.querySelector('[data-sticky-learn]')?.addEventListener('click', () => {
      if (firstLabel) jumpToLabel(firstLabel);
    });
    positionStickyCard();
  }

  function refreshPins() {
    const p = activePathway();
    if (!p || typeof viewer.setStickyPins !== 'function') {
      hideStickyCard();
      return;
    }
    const anchors = computeAnchors(p);
    currentAnchor = anchors[activeStep] || null;
    const pins = (p.steps || []).map((s, i) => ({
      id: `${p.id}:${i}`,
      text: i === activeStep ? `${s.n} · ${shortTitle(s.title)}` : `${s.n}`,
      title: `Station ${s.n}: ${s.title} — click to travel here in 3D`,
      pos: anchors[i],
      active: i === activeStep,
      visited: showAllMode ? i !== activeStep : i < activeStep,
      color: p.color || '#14b8a6',
      onClick: () => activateStep(i),
    }));
    viewer.setStickyPins(pins);
    renderStickyCard();
  }

  function jumpToLabel(label) {
    const mesh = (viewer.getAnatomyMeshes() || []).find((m) => m.userData?.anat?.label === label);
    if (mesh) {
      viewer.selectById(String(mesh.userData.anat.id), { focus: true, isolate: false, pushHash: true });
    } else {
      announceSR(`No mesh found for ${label}`);
    }
  }

  function activateStep(idx) {
    const p = activePathway();
    if (!p) return;
    activeStep = Math.max(0, Math.min(p.steps.length - 1, idx));
    const step = p.steps[activeStep];
    const ref = step.atlasRef || {};
    const labels = ref.atlasLabels || [];
    const markerIds = ref.markerId ? [ref.markerId] : [];
    if (labels.length || markerIds.length) {
      circuitEngine.activateCustomPathway({
        labels,
        markerIds,
        nodeRefs: [ref],
        colorHex: p.color || '#14b8a6',
        ghost: 0.08,
      });
    } else {
      circuitEngine.clearCircuit();
    }
    // Only schematic (no-mesh) stations use a whole-brain preset; meshed
    // stations are flown to directly by the highlight above (arrive INSIDE).
    if (!(labels.length || markerIds.length) && step.camera && viewer.setCameraPreset) {
      try { viewer.setCameraPreset(step.camera); } catch { /* preset fallback = home */ }
    }
    showAllMode = false;
    cardDismissed = false;
    announceSR(`Pathway ${p.shortName || p.name}, station ${step.n}: ${step.title}`);
    renderDetail();
    renderStrip();
    refreshPins();
  }

  function showWholePathway() {
    const p = activePathway();
    if (!p) return;
    stopPlay();
    const labels = [];
    const markerIds = [];
    const nodeRefs = [];
    for (const s of p.steps || []) {
      const ref = s.atlasRef || {};
      (ref.atlasLabels || []).forEach((l) => labels.push(l));
      if (ref.markerId) markerIds.push(ref.markerId);
      if ((ref.atlasLabels || []).length || ref.markerId) nodeRefs.push(ref);
    }
    circuitEngine.activateCustomPathway({ labels, markerIds, nodeRefs, colorHex: p.color || '#14b8a6', ghost: 0.08 });
    showAllMode = true;
    cardDismissed = false;
    announceSR(`Showing whole pathway ${p.name} in 3D — numbered sticky pins mark every station`);
    renderDetail();
    refreshPins();
  }

  function togglePlay() {
    const p = activePathway();
    if (!p) return;
    if (playTimer) {
      stopPlay();
      renderDetail();
      return;
    }
    if (activeStep >= p.steps.length - 1) activeStep = 0;
    activateStep(activeStep);
    playTimer = setInterval(() => {
      if (activeStep >= p.steps.length - 1) {
        stopPlay();
        renderDetail();
        return;
      }
      activateStep(activeStep + 1);
    }, PLAY_MS);
    renderDetail();
  }

  async function openPathway(id) {
    await ensureLoaded();
    if (!pathways.some((p) => p.id === id)) return;
    stopPlay();
    activePathwayId = id;
    activeStep = 0;
    showAllMode = false;
    cardDismissed = false;
    anchorCache.delete(id);
    appState.activeSensoryPathwayId = id;
    const p = activePathway();
    const first = p.steps[0];
    const ref = first?.atlasRef || {};
    if ((ref.atlasLabels || []).length || ref.markerId) {
      circuitEngine.activateCustomPathway({
        labels: ref.atlasLabels || [],
        markerIds: ref.markerId ? [ref.markerId] : [],
        nodeRefs: [ref],
        colorHex: p.color || '#14b8a6',
        ghost: 0.08,
      });
    }
    renderStrip();
    renderDetail();
    refreshPins();
  }

  function renderStrip() {
    const strip = document.getElementById('sensory-pathways-strip');
    if (!strip) return;
    strip.innerHTML = '';
    for (const p of pathways) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ctrl-btn${p.id === activePathwayId ? ' is-active' : ''}`;
      btn.title = p.oneLiner || p.name;
      btn.innerHTML = `<span class="swatch-tiny" style="background:${escHtml(p.color || '#14b8a6')}"></span>${escHtml(p.shortName || p.name)}`;
      btn.addEventListener('click', () => openPathway(p.id));
      strip.appendChild(btn);
    }
  }

  async function ensureAndRenderStrip() {
    await ensureLoaded();
    renderStrip();
  }

  function rerenderActive() {
    if (activePathwayId) {
      renderDetail();
      refreshPins();
    }
  }

  function clear() {
    stopPlay();
    activePathwayId = null;
    activeStep = 0;
    showAllMode = false;
    currentAnchor = null;
    try { viewer.clearStickyPins?.(); } catch { /* noop */ }
    hideStickyCard();
    renderStrip();
  }

  return {
    ensureLoaded,
    ensureAndRenderStrip,
    renderStrip,
    openPathway,
    rerenderActive,
    clear,
    getPathways: () => pathways,
    getActive: () => activePathway(),
  };
}
