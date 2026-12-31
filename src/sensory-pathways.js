/**
 * In-Brain Pathway Explorer — "learn inside the brain"
 *
 * One unified walkthrough engine for:
 *  - the 11 sensory / integrative pathways from the PPT "Your High-Tech Brain:
 *    Follow the 8 Sensory Inputs" (content/pathways/sensory-pathways.json), and
 *  - the 19 psychiatric circuits (public/data/clinical/circuits.json + the 3D
 *    node metadata in circuits3d.json).
 *
 * At every station the explorer pins a numbered sticky note to the structure
 * inside the 3D brain, flies the camera there, opens a floating sticky-note
 * card anchored to the active structure, and lets the learner walk Prev / Next
 * / auto-play, jump to the structure's full medical entry and come back.
 *
 * Other in-brain learning features:
 *  - visited stations are persisted (state.js pathwayProgress) and displayed
 *    on pins, strip buttons and progress counters; reopening resumes at the
 *    first unvisited station;
 *  - "Recall check" hides the answer in both the sticky card and the side
 *    sheet until the learner reveals it (active recall inside the brain);
 *  - Resident depth carries the full teaching detail into the sticky card,
 *    Quick Rev keeps the one-sentence version;
 *  - personal Resident Notes saved for a station's structure appear on its
 *    sticky note (and as their own pinned notes via the app note-pin layer).
 *
 * Cite-only contract for sensory pathways is unchanged (evidence/sourceIds
 * resolved from sources.json). Circuit stations mirror circuits.json hops;
 * unmeshed hops are disclosed as schematic markers/steps, never fabricated.
 */

import {
  appState,
  escHtml,
  announceSR,
  getPathwayProgress,
  recordPathwayStation,
  resetPathwayProgress,
  getResidentNote,
  subscribeState,
} from './state.js';

const ASSET_BASE = import.meta.env?.BASE_URL || '/';
const CONTENT_BASE = `${ASSET_BASE}data/content`;
const PATHWAYS_URL = `${CONTENT_BASE}/pathways/sensory-pathways.json`;
const SOURCES_URL = `${CONTENT_BASE}/registries/sources.json`;
const CIRCUITS_URL = `${ASSET_BASE}data/clinical/circuits.json`;
const CIRCUITS3D_URL = `${ASSET_BASE}data/brain-atlas/circuits3d.json`;
const PLAY_MS = 2600;

// Hops in circuits.json without an atlasLabel map to schematic markers when one
// exists (VTA, raphe nuclei, locus coeruleus); everything else is disclosed as
// a schematic station and anchored to its nearest resolvable neighbour.
const SCHEMATIC_MARKER_RULES = [
  { re: /\bVTA\b|ventral tegmental/i, anchor: 'vta', markerIds: ['vta'] },
  { re: /raphe/i, anchor: 'raphe-drn', markerIds: ['raphe-drn', 'raphe-medial'] },
  { re: /locus coeruleus|\bLC\b/i, anchor: 'lc', markerIds: ['lc'] },
];

async function fetchJsonSafe(url, fallback) {
  try {
    const r = await fetch(url);
    return r.ok ? await r.json() : fallback;
  } catch {
    return fallback;
  }
}

function firstSentence(text) {
  return String(text || '').split(/(?<=[.!?])\s+/)[0] || '';
}

function shortTitle(t) {
  const s = String(t || '');
  return s.length > 28 ? `${s.slice(0, 27)}…` : s;
}

function shortCircuitName(name = '') {
  return (
    String(name)
      .replace(/\s*\([^)]*\)\s*/g, ' ')
      .replace(/\bpathway\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim() || 'Circuit'
  );
}

function actionToType(action = '') {
  const a = String(action).toLowerCase();
  if (/disinhibit/.test(a)) return 'excitatory';
  if (/inhib|brak|shut|dampen|suppress/.test(a)) return 'inhibitory';
  if (/excit|feedback|driv|relay|trigger|release|activat|initiat|arous/.test(a)) return 'excitatory';
  return 'modulatory';
}

function circuitHopRef(hop) {
  if (hop.atlasLabel) {
    return { atlasLabels: [hop.atlasLabel], precision: 'exact' };
  }
  const structure = String(hop.structure || '');
  for (const rule of SCHEMATIC_MARKER_RULES) {
    if (rule.re.test(structure)) {
      return {
        atlasLabels: [],
        markerId: rule.anchor,
        markerIds: rule.markerIds.slice(),
        precision: 'schematic',
      };
    }
  }
  return { atlasLabels: [], markerIds: [], precision: 'schematic' };
}

function normalizeSensory(p, idx) {
  return {
    ...p,
    kind: 'sensory',
    key: `sensory:${p.id}`,
    number: Number.isFinite(Number(p.number)) ? Number(p.number) : idx + 1,
    shortName: p.shortName || p.name,
    color: p.color || '#14b8a6',
    oneLiner: p.oneLiner || '',
    omitted: Array.isArray(p.omitted) ? p.omitted : [],
    steps: (p.steps || []).map((s, i) => ({
      ...s,
      n: s.n ?? i + 1,
      key: s.key || `step-${i + 1}`,
      atlasRef: s.atlasRef || { atlasLabels: [], precision: 'schematic' },
    })),
  };
}

function normalizeCircuit(c, idx, c3d) {
  return {
    kind: 'circuit',
    key: `circuit:${c.id}`,
    id: c.id,
    number: idx + 1,
    name: c.name,
    shortName: shortCircuitName(c.name),
    color: c3d?.color || '#0f766e',
    oneLiner: c.function || c.description || '',
    description: c.description || '',
    categoryLabel: c.categoryLabel || 'Psychiatric Circuit',
    tierCode: c.tierCode || '',
    originToTarget: c.originToTarget || '',
    primaryTransmitter: c.primaryTransmitter || '',
    omitted: Array.isArray(c3d?.omitted) ? c3d.omitted : [],
    brainStructures: Array.isArray(c.brainStructures) ? c.brainStructures : [],
    majorTracts: Array.isArray(c.majorTracts) ? c.majorTracts : [],
    hyperactivityEffect: c.hyperactivityEffect || '',
    hypoactivityEffect: c.hypoactivityEffect || '',
    clinicalPearls: Array.isArray(c.clinicalPearls) ? c.clinicalPearls : [],
    differentialContrast: c.differentialContrast || '',
    mnemonic: c.mnemonic || '',
    steps: (c.route || []).map((hop, i) => ({
      n: hop.step ?? i + 1,
      key: `hop-${hop.step ?? i + 1}`,
      title: hop.structure || `Hop ${i + 1}`,
      plain: hop.role || '',
      location: '',
      demarcation: '',
      clinicalPearl: '',
      psychiatryLink: '',
      transmitter: hop.transmitter || '',
      action: hop.action || '',
      type: actionToType(hop.action || ''),
      atlasRef: circuitHopRef(hop),
      evidence: null,
      sourceIds: [],
    })),
  };
}

export function createSensoryPathwayExplorer({ viewer, circuitEngine, onOpenCircuitSheet, onChange }) {
  let loaded = false;
  let loadingPromise = null;
  const itemsByKey = new Map();
  let sensoryItems = [];
  let circuitItems = [];
  let sources = new Map();

  let activeKey = null;
  let activeStep = 0;
  let playTimer = null;

  // In-brain sticky notes state
  const anchorCache = new Map(); // item key -> Vector3[]
  let currentAnchor = null;
  let cardEl = null;
  let cardDismissed = false;
  let showAllMode = false;

  // Active recall inside the brain: answers hidden until revealed
  let recallMode = false;
  let recallRevealed = false;

  // Keep the floating sticky-note card glued to the active structure in 3D
  try {
    viewer.addTickHook?.(() => positionStickyCard());
  } catch {
    /* viewer without tick hooks — card positions on activate only */
  }

  const activeItem = () => (activeKey ? itemsByKey.get(activeKey) || null : null);

  async function ensureLoaded() {
    if (loaded) return;
    if (loadingPromise) return loadingPromise;
    loadingPromise = (async () => {
      const [pw, src, clin, c3d] = await Promise.all([
        fetchJsonSafe(PATHWAYS_URL, { pathways: [] }),
        fetchJsonSafe(SOURCES_URL, { sources: [] }),
        fetchJsonSafe(CIRCUITS_URL, []),
        fetchJsonSafe(CIRCUITS3D_URL, { circuits: [] }),
      ]);
      sources = new Map((src.sources || []).map((s) => [s.id, s]));
      sensoryItems = (pw.pathways || []).map(normalizeSensory);
      const c3dById = new Map((c3d.circuits || []).map((c) => [c.id, c]));
      circuitItems = (Array.isArray(clin) ? clin : []).map((c, i) => normalizeCircuit(c, i, c3dById.get(c.id)));
      itemsByKey.clear();
      for (const it of [...sensoryItems, ...circuitItems]) itemsByKey.set(it.key, it);
      loaded = true;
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

  function actionBadge(step) {
    const t = step.type || 'excitatory';
    return `<span class="badge path-type-${escHtml(t)}">${escHtml(step.action || t)}</span>`;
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

  function firstLabelOf(step) {
    return (step.atlasRef?.atlasLabels || [])[0] || null;
  }

  function markerIdsOf(step) {
    const ref = step.atlasRef || {};
    if (Array.isArray(ref.markerIds) && ref.markerIds.length) return ref.markerIds.slice();
    return ref.markerId ? [ref.markerId] : [];
  }

  function findMeshForLabel(label) {
    if (!label) return null;
    if (typeof viewer.findMeshesByLabels === 'function') {
      const hits = viewer.findMeshesByLabels([label]);
      if (hits.length) return hits[0];
    }
    return (viewer.getAnatomyMeshes() || []).find((m) => m.userData?.anat?.label === label) || null;
  }

  function jumpToLabel(label) {
    const mesh = findMeshForLabel(label);
    if (mesh) {
      viewer.selectById(String(mesh.userData.anat.id), { focus: true, isolate: false, pushHash: true });
    } else {
      announceSR(`No individual mesh found for ${label} in this atlas.`);
    }
  }

  function labelChipsHtml(step) {
    const labels = step.atlasRef?.atlasLabels || [];
    const markers = markerIdsOf(step);
    if (!labels.length && !markers.length) {
      return `<p class="inspector-prose" style="font-size:0.78rem">No mesh for this station in this atlas — schematic step, location described in text. <span class="badge prec-schematic">schematic</span></p>`;
    }
    const chips = labels
      .map((l) => `<button type="button" class="link-chip" data-pathway-label="${escHtml(l)}" title="Open this exact area in the Structure Inspector">${escHtml(l)} ↗</button>`)
      .join('');
    if (!labels.length) {
      return `<p class="inspector-prose" style="font-size:0.78rem">Schematic station — shown as a marker (${escHtml(markers.join(', '))}), no individual mesh exists in this atlas. <span class="badge prec-schematic">schematic</span></p>`;
    }
    return `<div class="chip-bar">${chips}</div>`;
  }

  /* =======================================================================
     ANCHORS, PEARLS & STICKY CARD HELPERS
     ======================================================================= */

  function computeAnchors(item) {
    if (anchorCache.has(item.key)) return anchorCache.get(item.key);
    const raw = (item.steps || []).map((s) => {
      const ref = s.atlasRef || {};
      try {
        return viewer.getCentroidForLabels(ref.atlasLabels || [], ref.markerId || null);
      } catch {
        return null;
      }
    });
    const anchors = raw.map((v, i) => {
      if (v) return v;
      // Schematic station (retina, cochlea, adrenal cortex…): anchor to nearest
      // resolvable station in this walk so the pin lands inside the brain.
      for (let d = 1; d < raw.length; d++) {
        if (raw[i - d]) return raw[i - d];
        if (raw[i + d]) return raw[i + d];
      }
      try {
        return viewer.getModelCenter?.() || null;
      } catch {
        return null;
      }
    });
    anchorCache.set(item.key, anchors);
    return anchors;
  }

  function circuitPearlForStep(item, step) {
    const pearls = item.clinicalPearls || [];
    if (!pearls.length) return '';
    const hay = `${step.title} ${(step.atlasRef?.atlasLabels || []).join(' ')}`.toLowerCase();
    const stop = new Set(['with', 'from', 'that', 'this', 'into', 'part', 'nuclei', 'nucleus', 'cortex', 'pathway', 'output', 'input']);
    const tokens = hay.split(/[^a-z0-9]+/).filter((t) => t.length >= 4 && !stop.has(t));
    const hit = pearls.find((p) => {
      const lp = String(p).toLowerCase();
      return tokens.some((t) => lp.includes(t));
    });
    return hit || pearls[0];
  }

  function visitedCountOf(item) {
    const visited = getPathwayProgress(item.key);
    return item.steps.filter((s) => visited.includes(s.n)).length;
  }

  function progressText(item) {
    const count = visitedCountOf(item);
    return `${count}/${item.steps.length} visited`;
  }

  /* =======================================================================
     IN-BRAIN STICKY NOTES: numbered pins on every station + floating
     station card anchored to the active structure (follows orbit/zoom).
     ======================================================================= */

  function ensureCardEl() {
    if (cardEl && document.body.contains(cardEl)) return cardEl;
    cardEl = document.createElement('div');
    cardEl.id = 'sticky-station-card';
    cardEl.setAttribute('role', 'dialog');
    cardEl.setAttribute('aria-label', 'In-brain station sticky note');
    document.body.appendChild(cardEl);
    return cardEl;
  }

  function hideStickyCard() {
    if (cardEl) cardEl.style.display = 'none';
  }

  function positionStickyCard() {
    if (!cardEl || cardDismissed || !currentAnchor || typeof viewer.projectPoint !== 'function') return;
    const pr = viewer.projectPoint(currentAnchor);
    if (!pr || pr.behind || pr.x < -60 || pr.x > pr.w + 60 || pr.y < 30 || pr.y > pr.h + 20) {
      cardEl.style.visibility = 'hidden';
      return;
    }
    cardEl.style.visibility = 'visible';
    const pad = 10;
    const headerH = 64;
    // Never let the sticky note run under the bottom dock or the open inspector.
    let bottomLimit = pr.h - 12;
    const dock = document.getElementById('bottom-dock-wrap');
    const dockRect = dock?.getBoundingClientRect();
    if (dockRect && dockRect.height > 0 && dockRect.top > headerH + 120 && dockRect.top < pr.h - 24) {
      bottomLimit = Math.min(bottomLimit, dockRect.top - 10);
    }
    let rightLimit = pr.w - pad;
    const inspEl = document.getElementById('inspector-drawer');
    const inspRect = inspEl?.getBoundingClientRect();
    if (inspRect && !inspEl.classList.contains('collapsed') && inspRect.width > 0 && inspRect.left > pr.w * 0.45) {
      rightLimit = Math.min(rightLimit, inspRect.left - 8);
    }
    const maxH = Math.max(120, Math.min(540, Math.round(bottomLimit - headerH)));
    cardEl.style.maxHeight = `${maxH}px`;
    const cardW = cardEl.offsetWidth || 280;
    const cardH = cardEl.offsetHeight || 230;
    const maxLeft = Math.max(pad, rightLimit - cardW);
    let left = pr.x + 16;
    if (left > maxLeft) {
      const flippedLeft = pr.x - cardW - 16;
      left = flippedLeft >= pad ? flippedLeft : maxLeft;
    }
    left = Math.max(pad, Math.min(left, maxLeft));
    let top = pr.y + 16;
    if (top + cardH > bottomLimit) top = pr.y - cardH - 16;
    top = Math.max(headerH, Math.min(top, Math.max(headerH, bottomLimit - cardH)));
    cardEl.style.left = `${Math.round(left)}px`;
    cardEl.style.top = `${Math.round(top)}px`;
  }

  function stickyResidentHtml(item, step, firstLabel) {
    if (item.kind === 'circuit') {
      const pearl = circuitPearlForStep(item, step);
      const pearlHtml = pearl ? `<p class="sticky-card-pearl"><strong>Circuit pearl:</strong> ${escHtml(pearl)}</p>` : '';
      const statesHtml =
        item.hyperactivityEffect || item.hypoactivityEffect
          ? `<details class="sticky-card-more">
               <summary>Resident detail — hyper / hypo states</summary>
               ${item.hyperactivityEffect ? `<p><strong>▲ Excess:</strong> ${escHtml(item.hyperactivityEffect)}</p>` : ''}
               ${item.hypoactivityEffect ? `<p><strong>▼ Deficit:</strong> ${escHtml(item.hypoactivityEffect)}</p>` : ''}
             </details>`
          : '';
      return `${pearlHtml}${statesHtml}`;
    }
    const pearl = step.clinicalPearl ? `<p class="sticky-card-pearl"><strong>Ward pearl:</strong> ${escHtml(step.clinicalPearl)}</p>` : '';
    const more =
      step.demarcation || step.psychiatryLink
        ? `<details class="sticky-card-more">
             <summary>Resident detail — borders${step.psychiatryLink ? ' &amp; psychiatry' : ''}</summary>
             ${step.demarcation ? `<p><strong>Borders:</strong> ${escHtml(step.demarcation)}</p>` : ''}
             ${step.psychiatryLink ? `<p><strong>Psychiatry:</strong> ${escHtml(step.psychiatryLink)}</p>` : ''}
             ${step.evidence ? `<p><strong>Evidence:</strong> ${escHtml(step.evidence)}</p>` : ''}
           </details>`
        : '';
    return `${pearl}${more}`;
  }

  function renderStickyCard() {
    const item = activeItem();
    const el = ensureCardEl();
    if (!item || cardDismissed) {
      hideStickyCard();
      return;
    }
    const step = item.steps[activeStep];
    if (!step) {
      hideStickyCard();
      return;
    }
    const isQuick = appState.depth === 'quick';
    const isCircuit = item.kind === 'circuit';
    const answerHidden = recallMode && !recallRevealed;
    const plain = isQuick ? firstSentence(step.plain) : step.plain;
    const loc = isQuick ? firstSentence(step.location) : step.location;
    const firstLabel = firstLabelOf(step);
    const mesh = findMeshForLabel(firstLabel);
    const structureKey = mesh ? `structure:${mesh.userData.anat.id}` : null;
    const note = structureKey ? getResidentNote(structureKey) : '';
    const visitedNote = visitedCountOf(item) >= item.steps.length ? ' · complete ✓' : '';

    const answerHtml = `
      ${plain ? `<p class="sticky-card-plain">${escHtml(plain)}</p>` : ''}
      ${loc ? `<p class="sticky-card-loc"><strong>Here:</strong> ${escHtml(loc)}</p>` : ''}
      <div class="badge-row">
        ${isCircuit ? actionBadge(step) : typeBadge(step.type)}
        ${precBadge(step.atlasRef?.precision)}
        ${step.transmitter ? `<span class="badge path-transmitter">${escHtml(step.transmitter)}</span>` : ''}
      </div>
      ${!isQuick ? stickyResidentHtml(item, step, firstLabel) : ''}
    `;

    el.style.display = 'block';
    el.style.borderTopColor = item.color || '#b45309';
    el.innerHTML = `
      <button type="button" class="sticky-card-close" data-sticky-close aria-label="Hide sticky note">✕</button>
      <div class="sticky-card-head">
        <span class="sticky-card-num" style="background:${escHtml(item.color || '#b45309')}">${escHtml(step.n)}</span>
        <span class="sticky-card-title">${escHtml(step.title)}</span>
      </div>
      ${recallMode ? `<p class="sticky-card-recall">Active recall — say ${isCircuit ? 'what this station does in the circuit' : 'what happens here and where it sits'} out loud, then reveal.</p>` : ''}
      ${
        answerHidden
          ? `<div class="sticky-card-actions"><button type="button" class="mini-btn is-reveal" data-sticky-reveal>Reveal answer</button></div>`
          : answerHtml
      }
      ${note ? `<p class="sticky-card-note"><strong>My note:</strong> ${escHtml(note)}</p>` : ''}
      <div class="sticky-card-actions">
        <button type="button" class="mini-btn" data-sticky-prev ${activeStep <= 0 ? 'disabled' : ''}>← Prev</button>
        <button type="button" class="mini-btn" data-sticky-next ${activeStep >= item.steps.length - 1 ? 'disabled' : ''}>Next →</button>
        <button type="button" class="mini-btn" data-sticky-learn ${firstLabel ? '' : 'disabled'} title="${firstLabel ? `Learn ${escHtml(firstLabel)} in full` : 'Schematic station — no individual mesh to open'}">Learn this structure ↗</button>
      </div>
      <div class="sticky-card-foot">
        <button type="button" class="sticky-link-btn" data-sticky-recall aria-pressed="${recallMode}">${recallMode ? 'Exit recall check' : 'Recall check'}</button>
        <span class="sticky-card-progress">Station ${activeStep + 1}/${item.steps.length} · ${escHtml(progressText(item))}${visitedNote}</span>
      </div>
      <p class="sticky-card-hint">Sticky note — pinned to this structure in 3D. Orbit/zoom and it follows. Click a numbered pin to travel${isCircuit ? '; open the full clinical sheet from the side panel' : ''}.</p>
    `;
    el.querySelector('[data-sticky-close]')?.addEventListener('click', () => {
      cardDismissed = true;
      hideStickyCard();
    });
    el.querySelector('[data-sticky-prev]')?.addEventListener('click', () => activateStep(Math.max(0, activeStep - 1)));
    el.querySelector('[data-sticky-next]')?.addEventListener('click', () => activateStep(Math.min(item.steps.length - 1, activeStep + 1)));
    el.querySelector('[data-sticky-learn]')?.addEventListener('click', () => {
      if (firstLabel) jumpToLabel(firstLabel);
    });
    el.querySelector('[data-sticky-reveal]')?.addEventListener('click', revealRecall);
    el.querySelector('[data-sticky-recall]')?.addEventListener('click', toggleRecallMode);
    positionStickyCard();
  }

  function refreshPins() {
    const item = activeItem();
    if (!item || typeof viewer.setStickyPins !== 'function') {
      hideStickyCard();
      return;
    }
    const anchors = computeAnchors(item);
    currentAnchor = anchors[activeStep] || null;
    const visitedNums = new Set(getPathwayProgress(item.key));
    const pins = (item.steps || []).map((s, i) => ({
      id: `${item.key}:${i}`,
      text: i === activeStep ? `${s.n} · ${shortTitle(s.title)}` : `${s.n}`,
      title: `Station ${s.n}: ${s.title} — click to travel here in 3D`,
      pos: anchors[i],
      active: i === activeStep,
      visited: i !== activeStep && (showAllMode || visitedNums.has(s.n)),
      color: item.color || '#14b8a6',
      onClick: () => activateStep(i),
    }));
    viewer.setStickyPins(pins);
    renderStickyCard();
  }

  function toggleRecallMode() {
    recallMode = !recallMode;
    recallRevealed = false;
    announceSR(recallMode ? 'Recall check on: answers hidden until you reveal them.' : 'Recall check off.');
    if (appState.inspectorMode === 'sensory') renderDetail();
    renderStickyCard();
  }

  function revealRecall() {
    if (!recallMode || recallRevealed) return;
    recallRevealed = true;
    announceSR('Answer revealed.');
    if (appState.inspectorMode === 'sensory') renderDetail();
    renderStickyCard();
  }

  /* =======================================================================
     SIDE-PANEL LEARNING SHEET (inspector drawer)
     ======================================================================= */

  function stepCardHtml(item, step, idx, visitedNums) {
    const isActive = idx === activeStep;
    const isQuick = appState.depth === 'quick';
    const isCircuit = item.kind === 'circuit';
    const isVisited = visitedNums.has(step.n);
    const answerHidden = isActive && recallMode && !recallRevealed;
    const plain = isQuick ? firstSentence(step.plain) : step.plain;
    const locText = isQuick ? firstSentence(step.location) : step.location;
    let residentOnly = '';
    if (!isQuick && isCircuit) {
      const pearl = circuitPearlForStep(item, step);
      if (pearl) {
        residentOnly = `<div class="pathway-clinical"><span class="metric-key">Resident pearl — ${escHtml(item.shortName)}</span><p class="inspector-prose">${escHtml(pearl)}</p></div>`;
      }
    } else if (!isQuick && !isCircuit) {
      residentOnly = `
        ${step.demarcation ? `<div class="metric-cell" style="margin-top:6px"><span class="metric-key">Demarcation — borders &amp; landmarks</span><span class="inspector-prose">${escHtml(step.demarcation)}</span></div>` : ''}
        ${step.clinicalPearl ? `<div class="pathway-clinical"><span class="metric-key">Ward pearl — lesion / bedside test</span><p class="inspector-prose">${escHtml(step.clinicalPearl)}</p></div>` : ''}
        ${step.psychiatryLink ? `<div class="pathway-psych"><span class="metric-key">Psychiatry link</span><p class="inspector-prose">${escHtml(step.psychiatryLink)}</p></div>` : ''}`;
    }
    return `
      <article class="pathway-step${isActive ? ' pathway-step-active' : ''}" data-step-idx="${idx}" style="--pathway-color:${escHtml(item.color || '#14b8a6')}">
        <button type="button" class="pathway-step-head" data-pathway-step="${idx}" aria-expanded="${isActive}">
          <span class="pathway-step-num">${escHtml(step.n)}</span>
          <span class="pathway-step-title">${escHtml(step.title)}${isVisited && !isActive ? ' <span class="step-visited-tick" title="Visited station">✓</span>' : ''}</span>
          <span class="pathway-step-state">${isActive ? '● in 3D' : isVisited ? '✓ visited' : '▶ show'}</span>
        </button>
        ${
          isActive
            ? `<div class="pathway-step-body">
                ${
                  answerHidden
                    ? `<p class="walk-recall-prompt">Answer hidden for active recall. Say ${isCircuit ? 'what this station does in the circuit' : 'what happens here and where it sits'} out loud, then reveal.</p>
                       <div class="chip-bar"><button type="button" class="link-chip primary-chip" data-pathway-reveal>Reveal answer</button></div>`
                    : `<p class="inspector-prose">${escHtml(plain)}</p>
                       <div class="badge-row">
                         ${isCircuit ? actionBadge(step) : typeBadge(step.type)}
                         ${precBadge(step.atlasRef?.precision)}
                         ${step.transmitter ? `<span class="badge path-transmitter">${escHtml(step.transmitter)}</span>` : ''}
                         ${!isCircuit ? evBadge(step.evidence) : ''}
                       </div>
                       ${!isCircuit && locText ? `<div class="metric-cell" style="margin-top:6px"><span class="metric-key">Precise location in this 3D atlas</span><span class="inspector-prose">${escHtml(locText)}</span></div>` : ''}
                       ${residentOnly}
                       <div class="section-label" style="margin-top:8px">${isCircuit ? 'Atlas station in 3D — click to inspect' : 'Highlighted area — click to open its full medical entry'}</div>
                       ${labelChipsHtml(step)}
                       ${!isQuick && !isCircuit ? sourcesDetailsHtml(step.sourceIds || []) : ''}`
                }
              </div>`
            : ''
        }
      </article>`;
  }

  function circuitResidentSectionsHtml(item, isQuick) {
    if (isQuick) return '';
    const states =
      item.hyperactivityEffect || item.hypoactivityEffect
        ? `
        <div class="inspector-section">
          <div class="section-label">Clinical States — Hyper vs Hypo Activity</div>
          <div class="state-grid">
            <div class="state-card state-hyper">
              <div class="state-card-head">▲ Hyperactive / Excess</div>
              <p class="inspector-prose">${escHtml(item.hyperactivityEffect || 'Not specified')}</p>
            </div>
            <div class="state-card state-hypo">
              <div class="state-card-head">▼ Hypoactive / Blockade</div>
              <p class="inspector-prose">${escHtml(item.hypoactivityEffect || 'Not specified')}</p>
            </div>
          </div>
        </div>`
        : '';
    const mnemonic = item.mnemonic
      ? `<div class="inspector-section"><div class="pathway-mnemonic"><strong>Memory Anchor:</strong> ${escHtml(item.mnemonic)}</div></div>`
      : '';
    const pearls =
      item.clinicalPearls.length || item.differentialContrast
        ? `
        <div class="inspector-section">
          <div class="section-label">Resident High-Yield Pearls</div>
          ${
            item.clinicalPearls.length
              ? `<ul class="source-list">${item.clinicalPearls.map((p) => `<li class="inspector-prose">• ${escHtml(p)}</li>`).join('')}</ul>`
              : ''
          }
          ${item.differentialContrast ? `<div class="pathway-contrast"><strong>Contrast:</strong> ${escHtml(item.differentialContrast)}</div>` : ''}
        </div>`
        : '';
    return `${states}${mnemonic}${pearls}`;
  }

  function circuitExtraSectionsHtml(item, isQuick) {
    const memberChips = (item.brainStructures || [])
      .map((s) => `<button type="button" class="link-chip" data-pathway-label="${escHtml(s)}">${escHtml(s)}</button>`)
      .join('');
    const tracts = !isQuick && (item.majorTracts || []).length
      ? `<div class="inspector-section">
           <div class="section-label">White-Matter Carrier Tracts</div>
           <div class="chip-bar">${item.majorTracts
             .map((tr) =>
               tr.atlasLabel
                 ? `<button type="button" class="link-chip" data-pathway-label="${escHtml(tr.atlasLabel)}">${escHtml(tr.name)} ↗</button>`
                 : `<span class="metric-key">${escHtml(tr.name)}</span>`,
             )
             .join('')}</div>
         </div>`
      : '';
    return `
      ${memberChips ? `<div class="inspector-section"><div class="section-label">Member Brain Structures (click to inspect)</div><div class="chip-bar">${memberChips}</div></div>` : ''}
      ${tracts}
      <div class="inspector-section">
        <button type="button" class="link-chip primary-chip" data-open-circuit-sheet>Full clinical sheet — drugs, viva, linked syndromes ↗</button>
      </div>
    `;
  }

  function renderDetail() {
    const item = activeItem();
    const body = document.getElementById('inspector-body');
    const kicker = document.getElementById('inspector-kicker');
    const title = document.getElementById('inspector-title');
    if (!item || !body) return;
    appState.inspectorMode = 'sensory';
    appState.inspectorOpen = true;
    document.getElementById('inspector-drawer')?.classList.remove('collapsed');
    document.getElementById('btn-toggle-inspector')?.classList.add('active');
    const starBtn = document.getElementById('btn-star-inspector');
    if (starBtn) starBtn.hidden = true;
    const printBtn = document.getElementById('btn-print-inspector');
    if (printBtn) printBtn.hidden = false;

    const isQuick = appState.depth === 'quick';
    const isCircuit = item.kind === 'circuit';
    const visited = getPathwayProgress(item.key);
    const visitedNums = new Set(visited);
    const visitedCount = item.steps.filter((s) => visitedNums.has(s.n)).length;
    const isPlaying = Boolean(playTimer);

    if (kicker) {
      kicker.innerHTML = isCircuit
        ? `<span>Psychiatric Circuit ${escHtml(item.number)} · ${escHtml(item.categoryLabel)}</span><span aria-hidden="true">·</span><span>${escHtml(item.tierCode || 'Circuit')}</span><span aria-hidden="true">·</span><span>${item.steps.length} hops</span>`
        : `<span>Sensory Pathway ${escHtml(item.number)} · PPT “High-Tech Brain”</span><span aria-hidden="true">·</span><span>${item.steps.length} stations</span>`;
    }
    if (title) title.textContent = item.name;

    const introHtml = isCircuit
      ? `
        ${item.originToTarget ? `<div class="pathway-flow-strip">${escHtml(item.originToTarget)}</div>` : ''}
        ${item.primaryTransmitter ? `<div class="metric-key" style="margin-top:6px">Primary signals: <strong style="color:var(--text-primary)">${escHtml(item.primaryTransmitter)}</strong></div>` : ''}
        ${!isQuick && item.description ? `<p class="inspector-prose" style="margin-top:8px">${escHtml(item.description)}</p>` : ''}`
      : `
        ${item.pptFact ? `<p class="inspector-prose pathway-pptfact">${escHtml(item.pptFact)}</p>` : ''}
        ${item.receptor ? `<div class="metric-cell" style="margin-top:6px"><span class="metric-key">Receptor / entry point</span><span class="inspector-prose">${escHtml(item.receptor)}</span></div>` : ''}`;

    const legendHtml = isCircuit
      ? `<span class="badge path-type-excitatory">drive / go</span>
         <span class="badge path-type-inhibitory">brake / inhibitory</span>
         <span class="badge path-type-modulatory">tuning / gating</span>`
      : `<span class="badge path-type-excitatory">green / colour = excitatory (go)</span>
         <span class="badge path-type-inhibitory">red = inhibitory (brake, GABA)</span>
         <span class="badge path-type-modulatory">modulatory = tuning</span>`;

    body.innerHTML = `
      <div class="inspector-section">
        <p class="inspector-prose"><strong>Easy version:</strong> ${escHtml(item.oneLiner)}</p>
        ${introHtml}
        <div class="badge-row" style="margin-top:8px">${legendHtml}</div>
        <div class="pathway-controls" role="group" aria-label="In-brain walkthrough controls">
          <button type="button" class="ctrl-btn" id="sensory-prev" ${activeStep <= 0 ? 'disabled' : ''}>← Prev station</button>
          <button type="button" class="ctrl-btn is-active" id="sensory-play">${isPlaying ? '⏸ Pause walkthrough' : '▶ Walk me through it'}</button>
          <button type="button" class="ctrl-btn" id="sensory-next" ${activeStep >= item.steps.length - 1 ? 'disabled' : ''}>Next station →</button>
          <button type="button" class="ctrl-btn" id="sensory-showall">Show whole ${isCircuit ? 'circuit' : 'pathway'} in 3D</button>
          <button type="button" class="ctrl-btn${recallMode ? ' is-active' : ''}" id="sensory-recall" aria-pressed="${recallMode}">${recallMode ? '✎ Exit recall check' : '✎ Recall check'}</button>
          ${visitedCount ? `<button type="button" class="ctrl-btn" id="pathway-reset-progress" title="Clear visited stations for this ${isCircuit ? 'circuit' : 'pathway'}">↺ Reset progress</button>` : ''}
          ${isCircuit ? `<button type="button" class="ctrl-btn" data-open-circuit-sheet>Full clinical sheet ↗</button>` : ''}
          <span class="metric-key">Station ${activeStep + 1} / ${item.steps.length} · ${escHtml(progressText(item))}</span>
        </div>
        ${recallMode ? `<p class="walk-recall-hint">Recall check is on: answers stay hidden in the sticky note and here until you reveal them.</p>` : ''}
      </div>
      <div class="pathway-steps">
        ${item.steps.map((s, i) => stepCardHtml(item, s, i, visitedNums)).join('')}
      </div>
      ${isCircuit
        ? `${circuitResidentSectionsHtml(item, isQuick)}${circuitExtraSectionsHtml(item, isQuick)}`
        : `${item.wardTip ? `<div class="inspector-section pathway-wardtip"><div class="section-label">On the ward — 10-second version</div><p class="inspector-prose">${escHtml(item.wardTip)}</p></div>` : ''}`}
      ${item.omitted?.length ? `<div class="omitted-note"><strong>Not meshed in this atlas (disclosed, not fabricated):</strong> ${escHtml(item.omitted.join('; '))}</div>` : ''}
      <p class="metric-key" style="margin-top:8px">Educational reference only — ${isCircuit ? 'circuit hops are teaching simplifications mapped to the nearest segmented meshes; schematic stations are markers, not segmented nuclei.' : 'pathway stations are teaching simplifications mapped to the nearest segmented meshes.'} Verify clinical decisions against IPS guidelines.</p>
    `;

    body.querySelectorAll('[data-pathway-step]').forEach((btn) => {
      btn.addEventListener('click', () => activateStep(Number(btn.dataset.pathwayStep)));
    });
    body.querySelectorAll('[data-pathway-label]').forEach((chip) => {
      chip.addEventListener('click', () => jumpToLabel(chip.dataset.pathwayLabel));
    });
    body.querySelectorAll('[data-pathway-reveal]').forEach((btn) => {
      btn.addEventListener('click', revealRecall);
    });
    body.querySelectorAll('[data-open-circuit-sheet]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (isCircuit) onOpenCircuitSheet?.(item.id);
      });
    });
    document.getElementById('sensory-prev')?.addEventListener('click', () => activateStep(Math.max(0, activeStep - 1)));
    document.getElementById('sensory-next')?.addEventListener('click', () => activateStep(Math.min(item.steps.length - 1, activeStep + 1)));
    document.getElementById('sensory-showall')?.addEventListener('click', showWholePathway);
    document.getElementById('sensory-play')?.addEventListener('click', togglePlay);
    document.getElementById('sensory-recall')?.addEventListener('click', toggleRecallMode);
    document.getElementById('pathway-reset-progress')?.addEventListener('click', () => {
      resetPathwayProgress(item.key);
      announceSR(`Progress reset for ${item.name}.`);
      renderStrip();
      renderDetail();
      refreshPins();
      onChange?.();
    });
    if (printBtn) {
      printBtn.onclick = () => {
        document.title = `${item.name} — NeuroAtlas`;
        window.print();
      };
    }
  }

  /* =======================================================================
     WALKTHROUGH ENGINE
     ======================================================================= */

  function activateStep(idx, { announceText = null } = {}) {
    const item = activeItem();
    if (!item || !item.steps.length) return;
    activeStep = Math.max(0, Math.min(item.steps.length - 1, idx));
    recallRevealed = false;
    const step = item.steps[activeStep];
    const ref = step.atlasRef || {};
    const labels = ref.atlasLabels || [];
    const markerIds = markerIdsOf(step);
    if (labels.length || markerIds.length) {
      circuitEngine.activateCustomPathway({
        labels,
        markerIds,
        nodeRefs: [ref],
        colorHex: item.color || '#14b8a6',
        ghost: 0.08,
      });
    } else {
      circuitEngine.clearCircuit();
    }
    // Only schematic (no-mesh) stations use a whole-brain preset; meshed
    // stations are flown to directly by the highlight above (arrive INSIDE).
    if (!(labels.length || markerIds.length) && step.camera && viewer.setCameraPreset) {
      try {
        viewer.setCameraPreset(step.camera);
      } catch {
        /* preset fallback = home */
      }
    }
    showAllMode = false;
    cardDismissed = false;
    recordPathwayStation(item.key, step.n);
    const prefix = item.kind === 'circuit' ? 'Circuit' : 'Pathway';
    announceSR(announceText || `${prefix} ${item.shortName || item.name}, station ${step.n}: ${step.title}`);
    renderDetail();
    renderStrip();
    refreshPins();
    onChange?.();
  }

  function showWholePathway() {
    const item = activeItem();
    if (!item) return;
    stopPlay();
    const labels = [];
    const markerIds = [];
    const seenMarkers = new Set();
    const nodeRefs = [];
    for (const s of item.steps || []) {
      const ref = s.atlasRef || {};
      (ref.atlasLabels || []).forEach((l) => labels.push(l));
      for (const mid of markerIdsOf(s)) {
        if (!seenMarkers.has(mid)) {
          seenMarkers.add(mid);
          markerIds.push(mid);
        }
      }
      if ((ref.atlasLabels || []).length || markerIdsOf(s).length) nodeRefs.push(ref);
    }
    circuitEngine.activateCustomPathway({
      labels,
      markerIds,
      nodeRefs,
      colorHex: item.color || '#14b8a6',
      ghost: 0.08,
    });
    showAllMode = true;
    recallRevealed = false;
    cardDismissed = false;
    recordPathwayStation(item.key, item.steps[activeStep]?.n);
    announceSR(`Showing whole ${item.kind === 'circuit' ? 'circuit' : 'pathway'} ${item.name} in 3D — numbered sticky pins mark every station`);
    renderDetail();
    refreshPins();
    onChange?.();
  }

  function togglePlay() {
    const item = activeItem();
    if (!item) return;
    if (playTimer) {
      stopPlay();
      renderDetail();
      return;
    }
    if (activeStep >= item.steps.length - 1) activeStep = 0;
    activateStep(activeStep);
    playTimer = setInterval(() => {
      if (activeStep >= item.steps.length - 1) {
        stopPlay();
        renderDetail();
        return;
      }
      activateStep(activeStep + 1);
    }, PLAY_MS);
    renderDetail();
  }

  async function openItem(key, { resume = true, stepIndex = null } = {}) {
    await ensureLoaded();
    const item = itemsByKey.get(key);
    if (!item) return false;
    stopPlay();
    const previousKey = activeKey;
    activeKey = key;
    showAllMode = false;
    cardDismissed = false;
    recallMode = false;
    recallRevealed = false;
    anchorCache.delete(key);
    appState.activeSensoryPathwayId = item.kind === 'sensory' ? item.id : null;

    const visited = getPathwayProgress(key);
    let idx = 0;
    if (Number.isInteger(stepIndex)) idx = stepIndex;
    else if (resume && visited.length && visited.length < item.steps.length) {
      const firstUnvisited = item.steps.findIndex((s) => !visited.includes(s.n));
      idx = firstUnvisited >= 0 ? firstUnvisited : 0;
    }
    activeStep = Math.max(0, Math.min(item.steps.length - 1, idx));
    const resumed = previousKey !== key && visited.length > 0 && activeStep > 0;
    renderStrip();
    activateStep(activeStep, {
      announceText: resumed
        ? `Resumed ${item.kind === 'circuit' ? 'circuit' : 'pathway'} ${item.shortName || item.name} at station ${item.steps[activeStep]?.n}: ${item.steps[activeStep]?.title}`
        : null,
    });
    return true;
  }

  async function openPathway(id, opts) {
    return openItem(`sensory:${id}`, opts);
  }

  async function openCircuit(id, opts) {
    return openItem(`circuit:${id}`, opts);
  }

  function resumeActive() {
    const item = activeItem();
    if (!item) return false;
    cardDismissed = false;
    activateStep(activeStep, { announceText: `Back to ${item.name}, station ${item.steps[activeStep]?.n}: ${item.steps[activeStep]?.title}` });
    return true;
  }

  function nextStation() {
    const item = activeItem();
    if (!item) return false;
    if (activeStep >= item.steps.length - 1) {
      announceSR('This is the last station of the walkthrough.');
      return false;
    }
    activateStep(activeStep + 1);
    return true;
  }

  function prevStation() {
    const item = activeItem();
    if (!item) return false;
    if (activeStep <= 0) {
      announceSR('This is the first station of the walkthrough.');
      return false;
    }
    activateStep(activeStep - 1);
    return true;
  }

  function renderStrip() {
    const strip = document.getElementById('sensory-pathways-strip');
    if (!strip) return;
    strip.innerHTML = '';
    if (!sensoryItems.length) {
      strip.innerHTML = '<span class="metric-key" style="padding:6px">Sensory pathways unavailable.</span>';
      return;
    }
    for (const item of sensoryItems) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ctrl-btn${item.key === activeKey ? ' is-active' : ''}`;
      btn.title = item.oneLiner || item.name;
      const count = visitedCountOf(item);
      const pill = count ? `<span class="walk-pill" title="${count}/${item.steps.length} stations visited">${count}/${item.steps.length}${count >= item.steps.length ? ' ✓' : ''}</span>` : '';
      btn.innerHTML = `<span class="swatch-tiny" style="background:${escHtml(item.color || '#14b8a6')}"></span>${escHtml(item.shortName || item.name)}${pill}`;
      btn.addEventListener('click', () => openPathway(item.id));
      strip.appendChild(btn);
    }
  }

  async function ensureAndRenderStrip() {
    await ensureLoaded();
    renderStrip();
  }

  function refreshOverlay() {
    if (activeKey) refreshPins();
  }

  function rerenderActive() {
    if (!activeKey) return;
    if (appState.inspectorMode === 'sensory') renderDetail();
    refreshPins();
  }

  function clear() {
    stopPlay();
    activeKey = null;
    activeStep = 0;
    showAllMode = false;
    recallMode = false;
    recallRevealed = false;
    cardDismissed = false;
    currentAnchor = null;
    appState.activeSensoryPathwayId = null;
    try {
      viewer.clearStickyPins?.();
    } catch {
      /* noop */
    }
    hideStickyCard();
    renderStrip();
    onChange?.();
  }

  // Keep the sticky card in sync when a Resident Note on the active structure is edited
  subscribeState((topic) => {
    if (topic === 'notes' && activeKey) renderStickyCard();
  });

  return {
    ensureLoaded,
    ensureAndRenderStrip,
    renderStrip,
    openPathway,
    openCircuit,
    resumeActive,
    nextStation,
    prevStation,
    rerenderActive,
    refreshOverlay,
    clear,
    getPathways: () => sensoryItems,
    getCircuits: () => circuitItems,
    getActive: () => {
      const item = activeItem();
      if (!item) return null;
      return { ...item, activeStep };
    },
    getCircuitAnchor: (id) => {
      const item = itemsByKey.get(`circuit:${id}`);
      if (!item) return null;
      return computeAnchors(item).find(Boolean) || null;
    },
  };
}
