import * as THREE from 'three';
import { appState, escHtml, debounce, setDepth, toggleStar, isStarred, parseDeepHash, isHashSuppressed, setDeepHash, announceSR, subscribeState, renderResidentNoteBoxHtml, bindResidentNoteInputs, getPathwayProgress, getLastPathwayKey, recordChapterVisit, recordChapterStructureSeen, getChapterProgress } from './state.js';
import { createBrainViewer, CATEGORY_META, BRODMANN_GROUP_COLORS, BRODMANN_GROUP_LABELS } from './viewer.js';
import { createCircuitEngine } from './circuits.js';
import { createClinicalLayer } from './clinical.js';
import { createDisorderEngine } from './disorder.js';
import { createRevisionTools } from './revision.js';
import { createResidentLab } from './resident-lab.js';
import { renderStructureMedicalHtml, renderBrodmannInspectorHtml, getLastStructureConnections, warmConnectionData, getStructureHoverData, getChaptersData, getChapterForStructure, getDisordersAffectingStructure, getAllStructuresMap, getAllLoadedDisorders } from './structure-medical.js';
import { createHandPointer } from './hand-pointer.js';
import { createSensoryPathwayExplorer } from './sensory-pathways.js';
import { createScaleLab } from './scale-lab.js';
import { createEvidenceHub } from './evidence.js';
import { createFunctionalMap } from './functional-map.js';

let viewer;
let circuitEngine;
let clinicalLayer;
let disorderEngine;
let revisionTools;
let residentLab;
let pathwayCatFilter = 'all';
let sensoryExplorer;
let evidenceHub;
let functionalMap;
let scaleLab;
let handPointer;

// Last inspected structure, used to re-render the medical-knowledge panel
// when the Resident / Quick Rev depth toggle changes.
let lastInspectedAnat = null;
let lastInspectedMesh = null;

/* =========================================================================
   IN-BRAIN LEARNING BRIDGES (notes pinned in the brain, walkthrough context)
   ========================================================================= */

function refreshNotePins() {
  if (!viewer?.setNotePins) return;
  const pins = [];
  const notes = appState.progress?.notes || {};
  const meshes = viewer.getAnatomyMeshes ? viewer.getAnatomyMeshes() : [];
  for (const [key, raw] of Object.entries(notes)) {
    const text = String(raw || '').trim();
    if (!text) continue;
    if (key.startsWith('structure:')) {
      const id = key.slice('structure:'.length);
      const mesh = meshes.find((m) => String(m.userData?.anat?.id) === id);
      const pos = viewer.getStructureAnchorById?.(id);
      if (!mesh || !pos) continue;
      const label = mesh.userData.anat.label;
      pins.push({
        id: key,
        text: `✎ ${label.length > 18 ? `${label.slice(0, 17)}…` : label}`,
        title: `${label} — my note: ${text.length > 140 ? `${text.slice(0, 139)}…` : text}`,
        pos,
        onClick: () => viewer.selectById(id, { focus: true, pushHash: true }),
      });
    } else if (key.startsWith('circuits:')) {
      const cid = key.slice('circuits:'.length);
      const pos = sensoryExplorer?.getCircuitAnchor?.(cid);
      const c3d = circuitEngine?.getCircuits?.().find((c) => c.id === cid);
      if (!pos || !c3d) continue;
      pins.push({
        id: key,
        text: `✎ ${c3d.name.length > 16 ? `${c3d.name.slice(0, 15)}…` : c3d.name}`,
        title: `${c3d.name} — my note: ${text.length > 140 ? `${text.slice(0, 139)}…` : text}`,
        pos,
        onClick: async () => {
          await sensoryExplorer?.openCircuit(cid);
          switchDockTab('pathways');
        },
      });
    }
  }
  viewer.setNotePins(pins);
}

/* ── Structure connection lines in 3D (unified in circuitEngine) ── */
let connOverlay = { on: false, btn: null, includeTwoHop: false };

function clearStructureConnections3d(restoreHighlights = true) {
  circuitEngine?.clearStructureConnections?.();
  connOverlay = { on: false, btn: null, includeTwoHop: false };
  void restoreHighlights;
}

/* ── Deep Dive tour (✌️ two-finger point or pinch-hold on a structure) ──
   Opens the structure, switches its 3D connections on, then tours each
   connected structure in signal-flow order (subcortical nuclei first),
   announcing every step. Any manual selection stops the tour. */
let deepDive = { timer: null, queue: [], idx: 0, active: false, advancing: false };

function stopDeepDive(announce = true) {
  if (deepDive.timer) { clearInterval(deepDive.timer); deepDive.timer = null; }
  const was = deepDive.active;
  deepDive.active = false;
  deepDive.queue = [];
  deepDive.idx = 0;
  if (was && announce) announceSR('Deep dive tour stopped.');
}

function applyConnectionsAfterRender(anatLabel, cb) {
  let tries = 0;
  const iv = setInterval(() => {
    const conn = getLastStructureConnections();
    const b = document.querySelector('[data-connections-3d]');
    if (b && conn?.centerLabel === anatLabel) {
      clearInterval(iv);
      if (b.getAttribute('aria-pressed') !== 'true') b.click();
      cb?.(conn);
    } else if (++tries > 18) {
      clearInterval(iv);
      cb?.(conn);
    }
  }, 180);
}

function deepDiveStep() {
  if (!deepDive.active) return;
  if (deepDive.idx >= deepDive.queue.length) {
    stopDeepDive(false);
    announceSR('Deep dive complete — you toured every connected structure. Two-finger point (✌️) any nucleus to dive again.');
    return;
  }
  const item = deepDive.queue[deepDive.idx++];
  const anat = item.mesh.userData.anat;
  deepDive.advancing = true;
  viewer.selectMesh(item.mesh, { focus: true, pushHash: true });
  announceSR(`Deep dive ${deepDive.idx}/${deepDive.queue.length}: ${anat.label} (${item.dir} link).`);
  applyConnectionsAfterRender(anat.label, () => { deepDive.advancing = false; });
  setTimeout(() => { deepDive.advancing = false; }, 1000);
}

function startDeepDive(mesh) {
  if (!mesh) return;
  stopDeepDive(false);
  deepDive.active = true;
  deepDive.advancing = true;
  const anat = mesh.userData.anat;
  viewer.selectMesh(mesh, { focus: true, pushHash: true });
  announceSR(`Deep dive: ${anat.label}. Showing its connections, then touring its connected structures.`);
  applyConnectionsAfterRender(anat.label, (conn) => {
    deepDive.advancing = false;
    if (!deepDive.active) return;
    const seen = new Set([anat.label]);
    const items = [];
    const pushItems = (list, dir) => {
      for (const c of list || []) {
        if (!c.atlasLabel || seen.has(c.atlasLabel)) continue;
        seen.add(c.atlasLabel);
        const m = viewer.findMeshesByLabels([c.atlasLabel])?.[0];
        if (m) items.push({ mesh: m, dir, name: c.name });
      }
    };
    pushItems(conn?.inputs, 'input');
    pushItems(conn?.outputs, 'output');
    const subcortical = new Set(['deep_grey', 'diencephalon', 'brainstem']);
    items.sort((a, b) => Number(subcortical.has(b.mesh.userData.anat.cat)) - Number(subcortical.has(a.mesh.userData.anat.cat)));
    deepDive.queue = items;
    deepDive.idx = 0;
    if (!items.length) {
      announceSR('No meshed connected structures to tour — its connections are listed in the panel.');
      deepDive.active = false;
      return;
    }
    announceSR(`Deep dive tour: ${items.length} connected structures, subcortical first.`);
    deepDive.timer = setInterval(deepDiveStep, 3400);
    setTimeout(deepDiveStep, 1300);
  });
}

function toggleStructureConnections3d(anat, btn, forceOn = false) {
  if (connOverlay.on && !forceOn) {
    clearStructureConnections3d(true);
    btn?.setAttribute('aria-pressed', 'false');
    announceSR('Connection lines hidden.');
    return;
  }
  const conn = getLastStructureConnections();
  if (!conn) return;
  const res = circuitEngine?.showStructureConnections?.(conn, anat, {
    includeTwoHop: Boolean(connOverlay.includeTwoHop),
  });
  if (!res?.count) return;
  connOverlay = { on: true, btn: btn || connOverlay.btn, includeTwoHop: Boolean(connOverlay.includeTwoHop) };
  (btn || connOverlay.btn)?.setAttribute('aria-pressed', 'true');
}

function walkContextBannerHtml(anat) {
  const walk = sensoryExplorer?.getActive?.();
  if (!walk || !walk.steps?.length) return '';
  const label = String(anat?.label || '').toLowerCase();
  const stationIdx = walk.steps.findIndex((s) =>
    (s.atlasRef?.atlasLabels || []).some((l) => String(l).toLowerCase() === label),
  );
  const activeStep = walk.steps[walk.activeStep];
  if (!activeStep) return '';
  const isOnPath = stationIdx >= 0;
  const isActiveStation = stationIdx === walk.activeStep;
  const canAdvance = isActiveStation && walk.activeStep < walk.steps.length - 1;
  const kicker = isOnPath
    ? `In-brain walkthrough · station ${walk.steps[stationIdx].n} of ${walk.steps.length}`
    : `In-brain walkthrough active · station ${walk.activeStep + 1} of ${walk.steps.length}`;
  const sub = isActiveStation
    ? `This is the station “${activeStep.title}” you arrived at inside the brain. Full medical entry below; jump back whenever you are ready to keep walking.`
    : isOnPath
      ? `“${walk.steps[stationIdx].title}” is also a station on this walk.`
      : `Your sticky note stays pinned to “${activeStep.title}” while you inspect this structure.`;
  return `
    <div class="walk-return-banner${isActiveStation ? ' is-current' : ''}" role="note">
      <div class="walk-return-text">
        <span class="walk-return-kicker">${escHtml(kicker)}</span>
        <strong>${escHtml(walk.shortName || walk.name)}</strong>
        <span class="walk-return-sub">${escHtml(sub)}</span>
      </div>
      <div class="walk-return-actions">
        <button type="button" class="link-chip primary-chip" data-walk-return>← Back to walkthrough</button>
        ${canAdvance ? `<button type="button" class="link-chip amber-chip" data-walk-next>Next station →</button>` : ''}
      </div>
    </div>`;
}

async function openCircuitSheet(cid, { pushHash = true } = {}) {
  await clinicalLayer.ensureLoaded();
  const activeWalk = sensoryExplorer?.getActive?.();
  const sameCircuitWalk = activeWalk?.kind === 'circuit' && activeWalk.id === cid;
  if (!sameCircuitWalk) {
    if (activeWalk) sensoryExplorer?.clear();
    circuitEngine.activateCircuitById(cid);
  }
  clinicalLayer.renderDetail('circuits', cid, { pushHash });
  document.getElementById('inspector-drawer')?.classList.remove('collapsed');
  appState.inspectorOpen = true;
  document.getElementById('btn-toggle-inspector')?.classList.add('active');
}

/* =========================================================================
   STRUCTURE CLICK-TO-INSPECT RENDERER (P1 + P2 + RECEPTOR MAP + NOTES)
   ========================================================================= */

/* ── Rich evidence hover card (beside cursor / fingertip) ── */
let hoverCardTimer = null;
let hoverCardLabel = null;

function hideHoverCard() {
  if (hoverCardTimer) { clearTimeout(hoverCardTimer); hoverCardTimer = null; }
  hoverCardLabel = null;
  document.getElementById('hover-tooltip')?.classList.remove('visible');
}

function positionHoverCard(x, y) {
  const el = document.getElementById('hover-tooltip');
  if (!el) return;
  const w = el.offsetWidth || 332;
  const h = el.offsetHeight || 180;
  let tx = x + 16;
  let ty = y + 14;
  if (tx + w > window.innerWidth - 8) tx = x - w - 16;
  if (ty + h > window.innerHeight - 8) ty = y - h - 14;
  tx = Math.max(8, tx);
  ty = Math.max(64, ty);
  el.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
}

function brodmannHoverBlockHtml(bm) {
  if (!bm) return '';
  const isQuick = appState.depth === 'quick';
  const hexOf = (grp) => {
    const num = BRODMANN_GROUP_COLORS[grp];
    return typeof num === 'number' ? `#${num.toString(16).padStart(6, '0')}` : '#6b7280';
  };
  if (bm.isBoundary) {
    const chips = (bm.alsoAreas || [])
      .map((a) => `<span class="hover-card-ba-chip" style="--ba-color:${escHtml(hexOf(a.group))}">BA ${escHtml(a.number)} ${escHtml(a.name.split('(')[0].trim())}</span>`)
      .join('');
    return `
      <div class="hover-card-ba">
        <div class="hover-card-ba-head">
          <span class="hover-card-ba-badge" style="background:#7a6f62">Boundary</span>
          <span class="hover-card-ba-title">${escHtml(bm.gyrus)} — ${escHtml(bm.lobe)}</span>
        </div>
        ${bm.note ? `<p class="hover-card-ba-fn">${escHtml(bm.note)}</p>` : ''}
        ${chips ? `<div class="hover-card-ba-also"><span class="hover-card-ba-lbl">Borders:</span> ${chips}</div>` : ''}
        <div class="hover-card-ba-honesty">approximate — gyrus ≠ Brodmann boundary</div>
      </div>`;
  }
  const hex = hexOf(bm.group);
  const alsoChips = (bm.alsoAreas || [])
    .map((a) => `<span class="hover-card-ba-chip" style="--ba-color:${escHtml(hexOf(a.group))}">BA ${escHtml(a.number)} ${escHtml(a.name.split('(')[0].trim())}</span>`)
    .join('');
  return `
    <div class="hover-card-ba" style="--ba-color:${escHtml(hex)}">
      <div class="hover-card-ba-head">
        <span class="hover-card-ba-badge" style="background:${escHtml(hex)}">BA ${escHtml(bm.number)}</span>
        <span class="hover-card-ba-title">${escHtml(bm.name)}</span>
      </div>
      <div class="hover-card-ba-meta">${escHtml(bm.lobe)} · ${escHtml(bm.gyrus)}${bm.isSchematic ? ' · <span class="badge prec-schematic">schematic marker</span>' : ''}</div>
      <p class="hover-card-ba-fn"><strong>Function:</strong> ${escHtml(bm.functionPlain)}</p>
      ${!isQuick && bm.functionResident ? `<p class="hover-card-ba-res">${escHtml(bm.functionResident)}</p>` : ''}
      ${!isQuick && bm.cytoarchitecture ? `<div class="hover-card-ba-cyto"><strong>Cytoarchitecture:</strong> ${escHtml(bm.cytoarchitecture)}</div>` : ''}
      ${alsoChips ? `<div class="hover-card-ba-also"><span class="hover-card-ba-lbl">Also in this gyrus:</span> ${alsoChips}</div>` : ''}
      ${bm.clinicalPearl ? `<div class="hover-card-ba-pearl"><strong>Exam pearl:</strong> ${escHtml(bm.clinicalPearl)}</div>` : ''}
      <div class="hover-card-ba-honesty">approximate — gyrus ≠ Brodmann boundary</div>
    </div>`;
}

async function showHoverCard(anat, x, y) {
  const baModeOn = Boolean(viewer?.isBroadmannColorMode?.());
  const data = await getStructureHoverData(anat.label, anat, viewer?.getBroadmannById?.()).catch(() => null);
  if (!data || hoverCardLabel !== anat.label) return;
  const el = document.getElementById('hover-tooltip');
  if (!el) return;
  const badge = (lv) => (lv ? `<span class="badge ev-${escHtml(lv)}">${escHtml(lv)}</span>` : '');
  const sec = (title, claim) => (claim ? `<div class="hover-card-sec"><span>${escHtml(title)}</span><p>${escHtml(claim.text)}</p><div class="badge-row">${badge(claim.evidence)}${claim.lastReviewed ? `<span class="metric-key">Reviewed ${escHtml(claim.lastReviewed)}</span>` : ''}</div></div>` : '');
  const sideLabel = data.side ? data.side.charAt(0).toUpperCase() + data.side.slice(1) : '';
  const statParts = [];
  if (data.claimCount) statParts.push(`${data.claimCount} claims`);
  if (data.disorderCount) statParts.push(`${data.disorderCount} disorder${data.disorderCount === 1 ? '' : 's'}`);
  if (data.receptorCount) statParts.push(`${data.receptorCount} receptor${data.receptorCount === 1 ? '' : 's'}`);
  if (data.drugCount) statParts.push(`${data.drugCount} drug${data.drugCount === 1 ? '' : 's'}`);
  if (data.caseCount) statParts.push(`${data.caseCount} case${data.caseCount === 1 ? '' : 's'}`);
  const baBlock = baModeOn && data.broadmann ? brodmannHoverBlockHtml(data.broadmann) : '';
  el.innerHTML = `
    ${baBlock}
    <div class="hover-card-title">${escHtml(data.label)}${data.precision ? ` <span class="badge prec-${escHtml(data.precision)}">${escHtml(data.precision)}</span>` : ''}${data.markerId ? ` <span class="badge prec-schematic">marker ${escHtml(data.markerId)}</span>` : ''}</div>
    <div class="hover-card-meta">${escHtml([data.systemLabel, sideLabel, data.region].filter(Boolean).join(' · '))}</div>
    ${statParts.length ? `<div class="hover-card-stats">${statParts.map((p) => `<span>${escHtml(p)}</span>`).join('')}</div>` : ''}
    ${data.functionText ? `<div class="hover-card-sec"><span>Function</span><p>${escHtml(data.functionText)}</p></div>` : ''}
    ${data.mnemonic ? `<div class="hover-card-mnemonic"><strong>Mnemonic:</strong> ${escHtml(data.mnemonic)}</div>` : ''}
    ${data.topEffect ? `<div class="hover-card-eff"><strong>Key finding:</strong> ${escHtml(data.topEffect)}</div>` : ''}
    ${sec('Anatomy', data.anatomy)}
    ${sec('Physiology', data.physiology)}
    ${sec('Psychiatry', data.psychiatry)}
    ${data.inputs.length || data.outputs.length ? `<div class="hover-card-sec"><span>Connections</span><p class="hover-card-conn">${data.inputs.length ? `<strong>← In:</strong> ${escHtml(data.inputs.join(', '))}` : ''}${data.outputs.length ? `<br><strong>Out →</strong> ${escHtml(data.outputs.join(', '))}` : ''}</p></div>` : ''}
    ${data.circuitsThrough?.length || data.pathwaysThrough?.length ? `<div class="hover-card-sec"><span>Circuits through here</span><p class="hover-card-conn">${escHtml([...(data.circuitsThrough || []), ...(data.pathwaysThrough || [])].join(' · '))}</p></div>` : ''}
    <div class="hover-card-foot">Click for full evidence dossier (disorders · receptors/Ki · drugs · circuits · cases · 3D links). Hand Point: ✌️ two-finger point or pinch-hold here to Deep-Dive its connected nuclei.${data.sourceLinks.length ? ` Sources: ${data.sourceLinks.map((s) => (s.url ? `<a href="${escHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escHtml(s.title)}</a>` : escHtml(s.title))).join(' · ')}` : ''}</div>
  `;
  positionHoverCard(x, y);
  el.classList.add('visible');
}

function onHoverPreview(anat, mesh, x = 0, y = 0, buttons = 0) {
  if (!anat || buttons > 0) { hideHoverCard(); return; }
  if (hoverCardLabel === anat.label) { positionHoverCard(x, y); return; }
  hoverCardLabel = anat.label;
  if (hoverCardTimer) clearTimeout(hoverCardTimer);
  hoverCardTimer = setTimeout(() => showHoverCard(anat, x, y), 180);
}

async function renderStructureInspector(anat, mesh) {
  if (appState.pinpointActive && residentLab?.handleStructureClick(anat, mesh)) {
    return;
  }

  lastInspectedAnat = anat;
  lastInspectedMesh = mesh;
  clearStructureConnections3d();

  appState.inspectorMode = 'structure';
  appState.inspectorOpen = true;
  document.getElementById('inspector-drawer')?.classList.remove('collapsed');
  document.getElementById('btn-toggle-inspector')?.classList.add('active');

  const kicker = document.getElementById('inspector-kicker');
  const title = document.getElementById('inspector-title');
  const body = document.getElementById('inspector-body');
  const starBtn = document.getElementById('btn-star-inspector');
  const printBtn = document.getElementById('btn-print-inspector');

  const catMeta = CATEGORY_META[anat.cat] || { label: anat.cat };
  const sideLabel = anat.side ? anat.side.charAt(0).toUpperCase() + anat.side.slice(1) : 'Midline / Unspecified';
  const starKey = `structure:${anat.id}`;

  if (starBtn) {
    starBtn.hidden = false;
    starBtn.dataset.starKey = starKey;
    starBtn.classList.toggle('starred', isStarred(starKey));
  }
  if (printBtn) printBtn.hidden = true;

  kicker.innerHTML = `<span>${escHtml(catMeta.label)}</span><span aria-hidden="true">·</span><span>${escHtml(sideLabel)}</span>${
    anat.region ? `<span aria-hidden="true">·</span><span>${escHtml(anat.region)}</span>` : ''
  }`;
  title.textContent = anat.label;

  const ta2Path = Array.isArray(anat.ta2) && anat.ta2.length ? anat.ta2.join(' › ') : 'Not available';
  const summaryText = anat.summary ? anat.summary : 'No summary — minor structure';
  const isIso = viewer.isIsolated();

  const noteHtml = renderResidentNoteBoxHtml(starKey, anat.label);

  body.innerHTML = `
    ${walkContextBannerHtml(anat)}
    <div class="inspector-section">
      <div class="chip-bar">
        <button type="button" class="link-chip${isIso ? ' amber-chip' : ' primary-chip'}" id="btn-isolate-struct">${
    isIso ? 'Show All Structures' : 'Isolate Structure'
  }</button>
        <button type="button" class="link-chip" id="btn-focus-cam-struct">Focus Camera</button>
      </div>
    </div>
    <div id="inspector-recall-slot"></div>
    <div class="inspector-section">
      <div class="section-label">Plain-Language Function</div>
      <p class="inspector-prose">${escHtml(summaryText)}</p>
    </div>
    <div id="inspector-brodmann-slot"></div>
    <div id="inspector-connections-slot"></div>
    <div id="inspector-medical" class="inspector-medical-host"><p class="inspector-prose metric-key">Loading cited evidence dossier…</p></div>
    <div class="inspector-section">
      <div class="section-label">TA2 Anatomical Classification</div>
      <div class="metric-row">
        <div class="metric-cell"><span class="metric-key">System</span><span class="metric-val">${escHtml(catMeta.label)}</span></div>
        <div class="metric-cell"><span class="metric-key">Laterality</span><span class="metric-val">${escHtml(sideLabel)}</span></div>
      </div>
      <div class="metric-cell" style="margin-top:8px">
        <span class="metric-key">Anatomical Path</span>
        <span class="inspector-prose">${escHtml(ta2Path)}</span>
      </div>
      ${
        anat.decussation
          ? `<div class="omitted-note"><strong>Decussation Note:</strong> ${escHtml(anat.decussation)}</div>`
          : ''
      }
      <div class="metric-cell" style="margin-top:8px">
        <span class="metric-key">Geometry Source</span>
        <span class="metric-val">${escHtml(anat.source || 'Z-Anatomy / BodyParts3D (CC BY-SA 4.0)')}</span>
      </div>
    </div>
    ${noteHtml}
  `;

  bindResidentNoteInputs(body);

  body.querySelector('[data-walk-return]')?.addEventListener('click', () => sensoryExplorer?.resumeActive());
  body.querySelector('[data-walk-next]')?.addEventListener('click', () => sensoryExplorer?.nextStation());

  // Sync structure <select>
  const selectEl = document.getElementById('select-structure');
  if (selectEl) selectEl.value = String(anat.id);

  document.getElementById('btn-isolate-struct')?.addEventListener('click', () => {
    viewer.toggleIsolateSelected();
    renderStructureInspector(anat, mesh);
  });

  document.getElementById('btn-focus-cam-struct')?.addEventListener('click', () => {
    viewer.focusOnMesh(mesh);
  });

  // Brodmann Areas in this gyrus (rendered whenever anat.broadmann is mapped)
  const baSlot = document.getElementById('inspector-brodmann-slot');
  if (baSlot) {
    if (anat.broadmann && viewer.getBroadmannById?.()?.size) {
      const baHtml = await renderBrodmannInspectorHtml(anat, viewer.getBroadmannById(), BRODMANN_GROUP_COLORS);
      if (lastInspectedAnat?.id !== anat.id) return;
      if (baHtml) baSlot.innerHTML = baHtml;
      else baSlot.remove();
    } else {
      baSlot.remove();
    }
  }

  // Chapter kicker link + auto-derived "Disorders affecting this structure" chips
  Promise.all([getChapterForStructure(null, anat.label), getDisordersAffectingStructure(anat.label)])
    .then(([ch, disList]) => {
      if (lastInspectedAnat?.id !== anat.id) return;
      if (ch) {
        const matchSid = (ch.structureIds || []).find((sid) => sid.replace(/-/g, ' ') === anat.label.toLowerCase()) || anat.label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        recordChapterStructureSeen(ch.id, matchSid);
        if (kicker && !kicker.querySelector('[data-open-chapter]')) {
          const span = document.createElement('button');
          span.type = 'button';
          span.className = 'kicker-chapter-link';
          span.dataset.openChapter = ch.id;
          span.textContent = `Chapter ${ch.number}: ${ch.title} ↗`;
          span.addEventListener('click', () => openChapterView(ch.id, { pushHash: true }));
          kicker.appendChild(span);
        }
      }
      if (disList.length && body && !body.querySelector('#sec-struct-disorders')) {
        const sec = document.createElement('div');
        sec.id = 'sec-struct-disorders';
        sec.className = 'inspector-section';
        sec.innerHTML = `
          <div class="section-label">Disorders Affecting This Structure (${disList.length})</div>
          <div class="chip-bar">
            ${disList.map((d) => `<button type="button" class="link-chip${d.status === 'stub' ? '' : ' primary-chip'}" data-struct-open-dis="${escHtml(d.id)}" title="${escHtml(d.finding)}">${escHtml(d.name)}${d.status === 'stub' ? ' (stub)' : ''}</button>`).join('')}
          </div>`;
        sec.querySelectorAll('[data-struct-open-dis]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            await disorderEngine.openDisorder(btn.dataset.structOpenDis, { tab: 'overview', pushHash: true });
            await switchDockTab('disorders');
          });
        });
        const recallAnchor = body.querySelector('.recall-card') || body.querySelector('#inspector-medical');
        if (recallAnchor) recallAnchor.before(sec);
        else body.appendChild(sec);
      }
    })
    .catch(() => {});

  // Unified evidence dossier: shown in BOTH Quick Revision (concise memory hooks)
  // and Resident (full cited claims, effect sizes, Ki values, genetics & sources).
  const medicalEl = document.getElementById('inspector-medical');
  if (medicalEl) {
    const medicalHtml = await renderStructureMedicalHtml(anat.label, anat.summary);
    // Guard against stale async writes if the user clicked another structure quickly.
    if (lastInspectedAnat?.id !== anat.id) return;
    if (medicalHtml) {
      medicalEl.innerHTML = medicalHtml;
      const recallEl = medicalEl.querySelector('.recall-card');
      const recallSlot = document.getElementById('inspector-recall-slot');
      if (recallEl && recallSlot) recallSlot.replaceWith(recallEl);
      else if (recallSlot) recallSlot.remove();

      const connEl = medicalEl.querySelector('.connections-section');
      const slot = document.getElementById('inspector-connections-slot');
      if (connEl && slot) slot.replaceWith(connEl);
      else if (slot) slot.remove();
    } else {
      medicalEl.remove();
      document.getElementById('inspector-recall-slot')?.remove();
      document.getElementById('inspector-connections-slot')?.remove();
    }
  }

  // Smooth jump pills inside the Recall card
  body.querySelectorAll('[data-scroll-sec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = body.querySelector(`#${CSS.escape(btn.dataset.scrollSec)}`);
      if (!target) return;
      if (target.tagName === 'DETAILS') target.open = true;
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  body.querySelectorAll('[data-struct-synapse]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await clinicalLayer.ensureLoaded();
      clinicalLayer.openSynapticZoom(btn.dataset.structSynapse, anat.label);
    });
  });

  body.querySelectorAll('[data-open-circuit]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const cid = btn.dataset.openCircuit;
      circuitEngine.activateCircuitById(cid);
      await clinicalLayer.ensureLoaded();
      clinicalLayer.renderDetail('circuits', cid, { pushHash: true });
      switchDockTab('pathways');
    });
  });

  body.querySelectorAll('[data-walk-circuit]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await sensoryExplorer?.ensureLoaded();
      await sensoryExplorer?.openCircuit(btn.dataset.walkCircuit);
      switchDockTab('pathways');
    });
  });

  body.querySelectorAll('[data-walk-sensory]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await sensoryExplorer?.ensureLoaded();
      await sensoryExplorer?.openPathway(btn.dataset.walkSensory);
      switchDockTab('pathways');
    });
  });

  body.querySelectorAll('[data-open-disorder]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await disorderEngine.openDisorder(btn.dataset.openDisorder, { tab: 'overview', pushHash: true });
      switchDockTab('disorders');
    });
  });

  body.querySelectorAll('[data-open-drug]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await clinicalLayer.ensureLoaded();
      clinicalLayer.renderDetail('drugs', btn.dataset.openDrug, { pushHash: true });
      switchDockTab('drugs');
    });
  });

  body.querySelectorAll('[data-open-syndrome]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await clinicalLayer.ensureLoaded();
      clinicalLayer.renderDetail('syndromes', btn.dataset.openSyndrome, { pushHash: true });
      switchDockTab('syndromes');
    });
  });

  body.querySelectorAll('[data-open-transmitter]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await clinicalLayer.ensureLoaded();
      clinicalLayer.renderDetail('transmitters', btn.dataset.openTransmitter, { pushHash: true });
      switchDockTab('transmitters');
    });
  });

  body.querySelectorAll('[data-open-case]').forEach((btn) => {
    btn.addEventListener('click', () => {
      residentLab?.openResidentLab('cases', { caseId: btn.dataset.openCase });
    });
  });

  body.querySelectorAll('[data-ev-open-source]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await switchDockTab('evidence');
      if (appState.dockCollapsed) toggleDockCollapse(false);
      await evidenceHub?.openSource(btn.dataset.evOpenSource);
    });
  });

  // Connections: jump-to-connected-structure chips + animated 3D connection lines
  body.querySelectorAll('[data-structure-label]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const meshes = viewer.findMeshesByLabels([btn.dataset.structureLabel]);
      if (meshes?.length) viewer.selectMesh(meshes[0], { focus: true, pushHash: true });
      else announceSR(`${btn.dataset.structureLabel} is not meshed in this atlas (schematic or text-only connection).`);
    });
  });
  body.querySelector('[data-connections-3d]')?.addEventListener('click', (e) => {
    toggleStructureConnections3d(anat, e.currentTarget);
  });
  body.querySelector('[data-connections-2hop]')?.addEventListener('click', (e) => {
    const btn = e.currentTarget;
    const next = !connOverlay.includeTwoHop;
    connOverlay.includeTwoHop = next;
    btn.setAttribute('aria-pressed', String(next));
    btn.classList.toggle('primary-chip', next);
    const listWrap = body.querySelector('[data-two-hop-list]');
    if (listWrap) listWrap.hidden = !next;
    // Also draw / refresh 3D connections with 2-hop dimmer edges capped at 18
    const c3dBtn = body.querySelector('[data-connections-3d]');
    toggleStructureConnections3d(anat, c3dBtn, true);
  });
}

/* =========================================================================
   ENTITY JUMP ROUTER (USED BY DASHBOARD, BOOKMARKS, NOTES, CASE ROUNDS)
   ========================================================================= */

async function jumpToEntityKey(rawKey) {
  if (!rawKey) return;
  const sep = rawKey.indexOf(':');
  if (sep < 1) return;
  const prefix = rawKey.slice(0, sep);
  const id = rawKey.slice(sep + 1);

  if (prefix === 'chapter') {
    await openChapterView(id, { pushHash: true });
    await switchDockTab('study');
  } else if (prefix === 'structure') {
    viewer.selectById(id, { focus: true, isolate: false, pushHash: true });
  } else if (prefix === 'disorder') {
    await disorderEngine.openDisorder(id, { tab: 'overview', pushHash: true });
    switchDockTab('disorders');
  } else if (prefix === 'disorder-quiz') {
    await disorderEngine.openDisorder(id, { tab: 'quiz', pushHash: true });
    switchDockTab('disorders');
  } else if (prefix === 'circuits-walk') {
    await sensoryExplorer?.ensureLoaded();
    const opened = await sensoryExplorer?.openCircuit(id);
    if (!opened) announceSR(`Circuit ${id} was not found.`);
    switchDockTab('pathways');
    if (appState.dockCollapsed) toggleDockCollapse(false);
  } else if (prefix === 'circuits') {
    await openCircuitSheet(id, { pushHash: true });
    switchDockTab('pathways');
  } else if (prefix === 'evidence' || prefix === 'evidence-hub') {
    await switchDockTab('evidence');
    if (prefix === 'evidence') await evidenceHub?.openSource(id);
    if (appState.dockCollapsed) toggleDockCollapse(false);
  } else if (['transmitters', 'syndromes', 'drugs'].includes(prefix)) {
    await clinicalLayer.ensureLoaded();
    clinicalLayer.renderDetail(prefix, id, { pushHash: true });
    document.getElementById('inspector-drawer')?.classList.remove('collapsed');
    appState.inspectorOpen = true;
    document.getElementById('btn-toggle-inspector')?.classList.add('active');
    switchDockTab(prefix);
  }
}

/* =========================================================================
   LEFT 12-SYSTEM VISIBILITY TREE & CLIPPING SLICE CONTROLS
   ========================================================================= */

function buildSystemsTree(categoriesMeta) {
  const container = document.getElementById('systems-tree-list');
  if (!container) return;

  const sysState = viewer.getSystemState();
  const counts = {};
  for (const m of viewer.getAnatomyMeshes()) {
    const c = m.userData.anat.cat;
    counts[c] = (counts[c] || 0) + 1;
  }

  const orderedKeys = Object.keys(CATEGORY_META).filter((k) => counts[k] > 0 || (categoriesMeta && categoriesMeta[k]));

  container.innerHTML = '';
  for (const catId of orderedKeys) {
    const meta = CATEGORY_META[catId] || { label: catId, defaultOpacity: 0.9 };
    const st = sysState[catId] || { visible: true, opacity: meta.defaultOpacity };
    const count = counts[catId] || (categoriesMeta && categoriesMeta[catId]?.count) || 0;

    const row = document.createElement('div');
    row.className = 'sys-row';
    row.innerHTML = `
      <div class="sys-row-top">
        <label class="sys-check-label">
          <input type="checkbox" data-sys-vis="${escHtml(catId)}" ${st.visible ? 'checked' : ''} />
          <span class="swatch-tiny" style="background:#${meta.color.toString(16).padStart(6, '0')}"></span>
          <span class="sys-name" title="${escHtml(meta.label)}">${escHtml(meta.label)}</span>
          <span class="sys-count">${count}</span>
        </label>
        <button type="button" class="mini-btn" data-sys-solo="${escHtml(catId)}" aria-label="Solo ${escHtml(meta.label)}">Solo</button>
      </div>
      <div class="sys-opacity-row">
        <span class="metric-key">α</span>
        <input type="range" min="0.05" max="1" step="0.05" value="${st.opacity.toFixed(2)}" data-sys-op="${escHtml(catId)}" aria-label="${escHtml(meta.label)} opacity" />
        <span class="sys-count" data-sys-opval="${escHtml(catId)}">${Math.round(st.opacity * 100)}%</span>
      </div>
    `;
    container.appendChild(row);
  }

  container.querySelectorAll('[data-sys-vis]').forEach((chk) => {
    chk.addEventListener('change', () => {
      viewer.setSystemVisible(chk.dataset.sysVis, chk.checked);
    });
  });

  container.querySelectorAll('[data-sys-solo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      viewer.soloSystem(btn.dataset.sysSolo);
      buildSystemsTree(categoriesMeta);
    });
  });

  container.querySelectorAll('[data-sys-op]').forEach((rng) => {
    rng.addEventListener('input', () => {
      const val = parseFloat(rng.value);
      const cat = rng.dataset.sysOp;
      viewer.setSystemOpacity(cat, val);
      const lbl = container.querySelector(`[data-sys-opval="${cat}"]`);
      if (lbl) lbl.textContent = `${Math.round(val * 100)}%`;
      if (cat === 'cortex') {
        const s = document.getElementById('slider-cortex');
        const v = document.getElementById('val-cortex');
        if (s) s.value = val.toFixed(2);
        if (v) v.textContent = `${Math.round(val * 100)}%`;
      }
    });
  });
}

function populateStructureSelect() {
  const selectEl = document.getElementById('select-structure');
  if (!selectEl) return;
  selectEl.innerHTML = '<option value="">Jump to structure…</option>';
  const sorted = [...viewer.getAnatomyMeshes()].sort((a, b) =>
    a.userData.anat.label.localeCompare(b.userData.anat.label),
  );
  for (const m of sorted) {
    const a = m.userData.anat;
    const opt = document.createElement('option');
    opt.value = String(a.id);
    opt.textContent = a.side ? `${a.label} (${a.side})` : a.label;
    selectEl.appendChild(opt);
  }
}

/* =========================================================================
   BOTTOM DOCK TABS
   ========================================================================= */

let circuitCompareMode = false;

function renderPathwaysDock() {
  const strip = document.getElementById('pathways-strip');
  const omittedEl = document.getElementById('pathways-omitted-line');
  if (!strip) return;

  const circuits = circuitEngine.getCircuits();
  const clinCircuits = clinicalLayer.getData().circuits || [];
  const clinById = new Map(clinCircuits.map((x) => [x.id, x]));
  const active = circuitEngine.getActiveCircuit();
  const compareIds = circuitEngine.getCompareIds?.() || [];
  const activeWalk = sensoryExplorer?.getActive?.();
  const walkCircuitId = activeWalk?.kind === 'circuit' ? activeWalk.id : null;
  const q = (document.getElementById('search-pathways')?.value || '').trim().toLowerCase();

  const matches = (c, meta) => {
    const cat = meta?.category || c.category || '';
    if (pathwayCatFilter !== 'all' && cat !== pathwayCatFilter) return false;
    if (!q) return true;
    const nodeNames = (c.nodes || []).flatMap((n) => [n.key || '', ...(n.match || [])]).join(' ');
    const edgeTx = (c.edges || []).map((e) => `${e.transmitter || ''} ${e.sign || ''} ${e.via || ''}`).join(' ');
    const hay = `${c.name} ${meta?.primaryTransmitter || ''} ${meta?.originToTarget || ''} ${c.function || ''} ${(meta?.linkedSyndromes || []).join(' ')} ${nodeNames} ${edgeTx}`.toLowerCase();
    return hay.includes(q);
  };

  strip.innerHTML = '';
  let renderedCount = 0;

  for (const c of circuits) {
    const meta = clinById.get(c.id);
    if (!matches(c, meta)) continue;
    renderedCount++;
    const btn = document.createElement('button');
    btn.type = 'button';
    const isActiveWalk = walkCircuitId === c.id;
    const isCompared = compareIds.includes(c.id);
    btn.className = `ctrl-btn${isCompared || isActiveWalk || (!walkCircuitId && active?.id === c.id) ? ' is-active' : ''}`;
    const visited = getPathwayProgress(`circuit:${c.id}`);
    const total = (meta?.route || []).length || (c.nodes || []).length;
    const pill = visited.length
      ? `<span class="walk-pill" title="${visited.length}/${total} stations visited">${visited.length}/${total}${visited.length >= total ? ' ✓' : ''}</span>`
      : '';
    btn.innerHTML = `<span class="swatch-tiny" style="background:${escHtml(c.color || '#0f766e')}"></span>${escHtml(c.name)}${pill}`;
    btn.title = 'Click to walk in 3D · Ctrl-click (or Compare 2) to overlay two circuits';
    btn.addEventListener('click', async (ev) => {
      if (circuitCompareMode || ev.ctrlKey || ev.metaKey) {
        circuitEngine.toggleCompareCircuit?.(c.id);
        renderPathwaysDock();
        return;
      }
      document.getElementById('btn-all-circuits')?.classList.remove('is-active');
      document.getElementById('btn-all-circuits')?.setAttribute('aria-pressed', 'false');
      if (sensoryExplorer) {
        await sensoryExplorer.openCircuit(c.id);
        return;
      }
      circuitEngine.activateCircuitById(c.id);
      renderPathwaysDock();
      await clinicalLayer.ensureLoaded();
      clinicalLayer.renderDetail('circuits', c.id, { pushHash: true });
      document.getElementById('inspector-drawer')?.classList.remove('collapsed');
      appState.inspectorOpen = true;
      document.getElementById('btn-toggle-inspector')?.classList.add('active');
    });
    strip.appendChild(btn);
  }

  const ids3d = new Set(circuits.map((c) => c.id));
  for (const cc of clinCircuits) {
    if (ids3d.has(cc.id)) continue;
    if (!matches(cc, cc)) continue;
    renderedCount++;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ctrl-btn${appState.activeClinical?.layer === 'circuits' && appState.activeClinical?.id === cc.id ? ' is-active' : ''}`;
    btn.textContent = cc.name;
    btn.addEventListener('click', () => {
      clinicalLayer.renderDetail('circuits', cc.id, { pushHash: true });
      document.getElementById('inspector-drawer')?.classList.remove('collapsed');
      appState.inspectorOpen = true;
      document.getElementById('btn-toggle-inspector')?.classList.add('active');
    });
    strip.appendChild(btn);
  }

  if (!renderedCount) {
    strip.innerHTML = '<span class="metric-key" style="padding:6px">No matching pathways.</span>';
  }

  if (omittedEl) {
    const omittedList = activeWalk?.omitted?.length ? activeWalk.omitted : active?.omitted;
    if (omittedList?.length) {
      omittedEl.hidden = false;
      omittedEl.textContent = `Omitted — not in source 3D model: ${omittedList.join('; ')}`;
    } else {
      omittedEl.hidden = true;
    }
  }
}

/* =========================================================================
   BRODMANN AREAS — TOGGLE SYNC, GROUP LEGEND & 52-ROW BROWSE LIST
   ========================================================================= */

let activeBaGroup = null;
let baBrowseQuery = '';

function baGroupHex(grp) {
  const num = BRODMANN_GROUP_COLORS[grp];
  return typeof num === 'number' ? `#${num.toString(16).padStart(6, '0')}` : '#6b7280';
}

function updateBrodmannLegendActiveState(legendEl) {
  legendEl.querySelectorAll('[data-ba-group]').forEach((btn) => {
    const isAct = activeBaGroup === btn.dataset.baGroup;
    btn.classList.toggle('is-active', isAct);
    btn.setAttribute('aria-pressed', String(isAct));
  });
  const clearBtn = legendEl.querySelector('[data-ba-group-clear]');
  if (clearBtn) clearBtn.hidden = !activeBaGroup;
}

function renderBrodmannLegend() {
  const legendEl = document.getElementById('ba-legend');
  if (!legendEl) return;
  const on = Boolean(viewer?.isBroadmannColorMode?.());
  legendEl.hidden = !on;
  if (!on) return;

  if (!legendEl.dataset.baLegendBound) {
    legendEl.dataset.baLegendBound = '1';
    legendEl.addEventListener('click', (e) => {
      const clearHit = e.target.closest?.('[data-ba-group-clear]');
      if (clearHit) {
        activeBaGroup = null;
        viewer?.clearHighlights?.();
        updateBrodmannLegendActiveState(legendEl);
        return;
      }
      const btn = e.target.closest?.('[data-ba-group]');
      if (!btn) return;
      const grp = btn.dataset.baGroup;
      if (activeBaGroup === grp) {
        activeBaGroup = null;
        viewer?.clearHighlights?.();
      } else {
        activeBaGroup = grp;
        viewer?.highlightBroadmannGroup?.(grp);
      }
      updateBrodmannLegendActiveState(legendEl);
    });
  }

  if (!legendEl.querySelector('.ba-legend-chips')) {
    const chips = Object.entries(BRODMANN_GROUP_LABELS)
      .map(([grp, label]) => {
        const hex = baGroupHex(grp);
        const isAct = activeBaGroup === grp;
        return `<button type="button" class="ba-legend-chip${isAct ? ' is-active' : ''}" data-ba-group="${escHtml(grp)}" aria-pressed="${isAct}" title="Highlight ${escHtml(label)}"><span class="ba-legend-dot" style="background:${escHtml(hex)}" aria-hidden="true"></span><span>${escHtml(label)}</span></button>`;
      })
      .join('');

    legendEl.innerHTML = `
      <div class="ba-legend-head">
        <span>Brodmann Groups (click to isolate)</span>
        <button type="button" class="mini-btn" data-ba-group-clear${activeBaGroup ? '' : ' hidden'}>Show All</button>
        <span class="ba-honesty-inline">Approximate — gyrus ≠ BA boundary</span>
      </div>
      <div class="ba-legend-chips">${chips}</div>
    `;
    return;
  }

  updateBrodmannLegendActiveState(legendEl);
}

function syncBrodmannUi() {
  const supported = Boolean(viewer?.hasBroadmannSupport?.());
  const on = Boolean(viewer?.isBroadmannColorMode?.());
  const baBtn = document.getElementById('btn-broadmann-colors');
  const baDockBtn = document.getElementById('btn-dock-ba-mode');
  const statusEl = document.getElementById('ba-dock-status');
  for (const b of [baBtn, baDockBtn]) {
    if (!b) continue;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', String(on));
    b.disabled = !supported;
    if (!supported) {
      b.title = 'Not available for fallback or custom model';
    } else {
      b.title = 'Colour cortex by approximate Brodmann area functional groups';
    }
  }
  if (baDockBtn) baDockBtn.textContent = !supported ? 'Brodmann (Unavailable)' : on ? 'Brodmann Colours: ON' : 'Brodmann Colours';
  if (statusEl && !supported) {
    statusEl.textContent = 'Not available for fallback model — load the Z-Anatomy 437-mesh atlas to use Brodmann mode.';
  } else if (statusEl) {
    statusEl.textContent = 'Approximate — gyrus ≠ Brodmann boundary. Hover any gyrus in Brodmann mode for its BA card.';
  }
  renderBrodmannLegend();
}

function renderBrodmannBrowseList() {
  const listEl = document.getElementById('ba-browse-list');
  if (!listEl) return;
  const data = viewer?.getBroadmannData?.();
  if (!data?.areas?.length || !viewer?.hasBroadmannSupport?.()) {
    listEl.innerHTML = '<p class="metric-key" style="padding:6px">Brodmann data is not available for the fallback model.</p>';
    return;
  }

  const q = baBrowseQuery.trim().toLowerCase();
  const lobeOrder = ['Frontal lobe', 'Parietal lobe', 'Temporal lobe', 'Occipital lobe', 'Limbic lobe', 'Insula'];
  const groups = new Map();
  for (const a of data.areas) {
    if (q) {
      const hay = `ba${a.number} ba ${a.number} brodmann ${a.number} ${a.name} ${a.lobe} ${a.gyrus} ${a.functionPlain}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    const lobe = a.lobe || 'Other';
    if (!groups.has(lobe)) groups.set(lobe, []);
    groups.get(lobe).push(a);
  }

  const sortedLobes = [...groups.keys()].sort((a, b) => {
    const ia = lobeOrder.indexOf(a);
    const ib = lobeOrder.indexOf(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a.localeCompare(b);
  });

  if (!sortedLobes.length) {
    listEl.innerHTML = `<p class="metric-key" style="padding:6px">No Brodmann area matches “${escHtml(baBrowseQuery.trim())}”.</p>`;
    return;
  }

  listEl.innerHTML = sortedLobes
    .map((lobe) => {
      const rows = groups
        .get(lobe)
        .slice()
        .sort((a, b) => a.number - b.number)
        .map((a) => {
          const hex = baGroupHex(a.group);
          const disabled = a.presentInHuman === false || !a.anchorLabels?.length;
          const note = a.presentInHuman === false ? 'Not mapped in human Brodmann 1909 diagram' : a.mappingConfidence === 'approximate' ? 'approximate' : '';
          return `
            <button
              type="button"
              class="ba-row${disabled ? ' is-disabled' : ''}"
              data-ba-pick="${escHtml(a.id)}"
              ${disabled ? 'disabled' : ''}
              title="${escHtml(disabled ? (a.sideNote || note) : `${a.id}: ${a.name} (${a.gyrus})`)}"
            >
              <span class="ba-row-num" style="background:${escHtml(disabled ? '#8c8378' : hex)}">${escHtml(a.number)}</span>
              <span class="ba-row-name">${escHtml(a.name)}</span>
              ${note ? `<span class="ba-row-note">${escHtml(note)}</span>` : ''}
            </button>`;
        })
        .join('');
      return `
        <div class="ba-lobe-group">
          <div class="ba-lobe-head">${escHtml(lobe)} (${groups.get(lobe).length})</div>
          <div class="ba-lobe-rows">${rows}</div>
        </div>`;
    })
    .join('');

  listEl.querySelectorAll('[data-ba-pick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const baId = btn.dataset.baPick;
      const area = viewer.getBroadmannById?.()?.get(baId);
      if (!area) return;
      activeBaGroup = null;
      viewer.clearHighlights();
      viewer.setBrodmannColorMode(true);
      document.getElementById('btn-lobe-colors')?.classList.remove('is-active');
      document.getElementById('btn-func-colors')?.classList.remove('is-active');
      functionalMap?.clearActiveState();
      functionalMap?.syncColorButton();
      functionalMap?.renderLegend();
      syncBrodmannUi();
      const firstLabel = area.anchorLabels?.[0];
      if (firstLabel) {
        const meshes = viewer.findMeshesByLabels([firstLabel]);
        if (meshes?.length) {
          viewer.selectById(meshes[0].userData.anat.id, { focus: true, isolate: false, pushHash: false });
          try {
            history.replaceState(null, '', `#ba=${encodeURIComponent(baId)}`);
          } catch {
            window.location.hash = `#ba=${encodeURIComponent(baId)}`;
          }
        }
      }
      announceSR(`Selected ${baId} (${area.name}).`);
    });
  });
}

/* =========================================================================
   STUDY HUB, 14 REGION CHAPTERS & GLOBAL SEARCH AGGREGATOR
   ========================================================================= */

let activeChapterId = null;
let fnSystemsCache = null;

async function ensureFnSystems() {
  if (fnSystemsCache) return fnSystemsCache;
  try {
    const r = await fetch(`${import.meta.env?.BASE_URL || '/'}data/brain-atlas/function-systems.json`);
    const j = r.ok ? await r.json() : { systems: [] };
    fnSystemsCache = new Map((j.systems || j || []).map((s) => [s.id, s]));
  } catch {
    fnSystemsCache = new Map();
  }
  return fnSystemsCache;
}

function chapterPct(ch) {
  const prog = getChapterProgress(ch.id);
  const total = (ch.structureIds || []).length;
  if (!total) return prog.visitedAt ? 100 : 0;
  return Math.min(100, Math.round((prog.structuresSeen.length / total) * 100));
}

function printChapterHtml(ch, structs, fnList, disList, circList) {
  const sheet = document.getElementById('print-summary-sheet');
  if (!sheet) return;
  const rows = structs
    .map((s) => `<tr><td><strong>${escHtml(s.label)}</strong></td><td>${escHtml(s.side || 'bilateral')}</td><td>${escHtml((s.pathology?.summary || s.anatomy?.summary || '').slice(0, 160))}</td></tr>`)
    .join('');
  const disRows = disList
    .map((d) => `<tr><td>${escHtml(d.name)}</td><td>${escHtml(d.icd11?.code || 'N/A')}</td><td>${escHtml(d.block || '')}</td></tr>`)
    .join('');
  sheet.innerHTML = `
    <h1>Chapter ${escHtml(ch.number)}: ${escHtml(ch.title)}</h1>
    <p><em>${escHtml(ch.oneLiner)}</em></p>
    <h2>1. Overview &amp; Blood Supply</h2>
    <p>${escHtml(ch.overviewClaim?.text || '')} <small>[${escHtml(ch.overviewClaim?.evidence || '')}]</small></p>
    ${ch.vascularNote?.text ? `<p><strong>Blood supply:</strong> ${escHtml(ch.vascularNote.text)}</p>` : ''}
    ${rows ? `<h2>2. Structures (${structs.length})</h2><table><thead><tr><th>Structure</th><th>Side</th><th>Pathology / Anatomy Summary</th></tr></thead><tbody>${rows}</tbody></table>` : ''}
    ${fnList.length ? `<h2>3. Functions &amp; Lesion Hooks</h2><ul>${fnList.map((f) => `<li><strong>${escHtml(f.name || f.id)}:</strong> ${escHtml(f.coreFunction || '')} — <em>Lesion:</em> ${escHtml(f.lesionHook || '')}</li>`).join('')}</ul>` : ''}
    ${disRows ? `<h2>4. Disorders Affecting This Region (${disList.length})</h2><table><thead><tr><th>Disorder</th><th>ICD-11</th><th>Block</th></tr></thead><tbody>${disRows}</tbody></table>` : ''}
    ${circList.length ? `<h2>5. Circuits Through Here</h2><ul>${circList.map((c) => `<li>${escHtml(c.name)}</li>`).join('')}</ul>` : ''}
    <footer>Educational reference — schematic/approximate placements (~7 mm MNI tolerance). ${escHtml(window.location.origin + window.location.pathname)}#chapter=${escHtml(ch.id)}</footer>
  `;
  document.body.classList.add('printing-sheet');
  window.print();
  setTimeout(() => document.body.classList.remove('printing-sheet'), 500);
}

async function openChapterView(chapterId, { pushHash = true } = {}) {
  const chaptersData = await getChaptersData();
  const ch = (chaptersData.chapters || []).find((x) => x.id === chapterId);
  if (!ch) return false;

  activeChapterId = ch.id;
  appState.inspectorMode = 'chapter';
  appState.inspectorOpen = true;
  recordChapterVisit(ch.id);

  if (pushHash) setDeepHash(`#chapter=${encodeURIComponent(ch.id)}`);

  document.getElementById('inspector-drawer')?.classList.remove('collapsed');
  document.getElementById('btn-toggle-inspector')?.classList.add('active');

  const kicker = document.getElementById('inspector-kicker');
  const title = document.getElementById('inspector-title');
  const body = document.getElementById('inspector-body');
  const starBtn = document.getElementById('btn-star-inspector');
  const printBtn = document.getElementById('btn-print-inspector');

  const starKey = `chapter:${ch.id}`;
  if (starBtn) {
    starBtn.hidden = false;
    starBtn.dataset.starKey = starKey;
    starBtn.classList.toggle('starred', isStarred(starKey));
  }
  if (printBtn) printBtn.hidden = true;

  if (kicker) kicker.innerHTML = `<span>Chapter ${escHtml(ch.number)}</span><span aria-hidden="true">·</span><span>${escHtml(ch.kind || 'region')}</span>`;
  if (title) title.textContent = ch.title;

  const [structMap, allDisorders, fnMap] = await Promise.all([
    getAllStructuresMap(),
    getAllLoadedDisorders(),
    ensureFnSystems(),
  ]);
  await clinicalLayer.ensureLoaded();
  const clinCircuits = clinicalLayer.getData().circuits || [];
  const clinCircMap = new Map(clinCircuits.map((c) => [c.id, c]));

  const isQuick = appState.depth === 'quick';
  const prog = getChapterProgress(ch.id);
  const seenSet = new Set(prog.structuresSeen || []);

  const structs = (ch.structureIds || []).map((id) => structMap.get(id)).filter(Boolean);
  const fnList = (ch.functionSystemIds || []).map((id) => fnMap.get(id)).filter(Boolean);
  const circList = (ch.circuitIds || []).map((id) => clinCircMap.get(id)).filter(Boolean);

  // Runtime auto-derivation of disorders whose brainFindings intersect chapter atlasLabels
  const chLabelLow = new Set((ch.atlasLabels || []).map((l) => l.toLowerCase()));
  const disList = allDisorders.filter((d) =>
    (d.brainFindings || []).some((bf) =>
      (bf.where?.atlasLabels || []).some((l) => chLabelLow.has(l.toLowerCase())),
    ),
  );

  // Show chapter in 3D without breaking picking or hiding the brain
  const showChapterIn3d = () => {
    viewer.setAutoRotate?.(false);
    document.getElementById('btn-autorotate')?.classList.remove('is-active');
    if (ch.lobeRegion) {
      viewer.setLobeColorMode(true);
      document.getElementById('btn-lobe-colors')?.classList.add('is-active');
      document.getElementById('btn-func-colors')?.classList.remove('is-active');
      syncBrodmannUi();
    } else if ((ch.atlasLabels || []).length) {
      viewer.applyHighlightSet({ labels: ch.atlasLabels, colorHex: ch.color || '#0f766e', focus: true, ghost: 0.1 });
    }
    if (ch.camera) viewer.setCameraPreset?.(ch.camera);
  };
  showChapterIn3d();

  const structCards = structs.length
    ? structs
        .map((s) => {
          const seen = seenSet.has(s.id);
          const oneLine = s.anatomy?.summary || s.physiology?.summary || '';
          const firstLbl = s.atlasLabels?.[0] || s.label;
          return `
            <button type="button" class="chapter-struct-row${seen ? ' is-seen' : ''}" data-ch-struct-id="${escHtml(s.id)}" data-ch-struct-label="${escHtml(firstLbl)}">
              <span class="chapter-struct-head">
                <strong>${seen ? '✓ ' : ''}${escHtml(s.label)}</strong>
                <span class="metric-key">${escHtml(s.side || 'bilateral')}</span>
              </span>
              ${!isQuick && oneLine ? `<span class="chapter-struct-sub">${escHtml(oneLine.slice(0, 120))}${oneLine.length > 120 ? '…' : ''}</span>` : ''}
            </button>`;
        })
        .join('')
    : `<p class="inspector-prose">Synthesis chapter — explore cross-referenced tools below (3D circuits, Brain → Ion Scale Lab, or transmitter registries).</p>`;

  const fnHtml = fnList.length
    ? fnList
        .map(
          (f) => `
          <div class="claim-block">
            <div class="claim-title">${escHtml(f.name || f.id)} ${f.yeoNetwork ? `<span class="metric-key">· ${escHtml(f.yeoNetwork)}</span>` : ''}</div>
            <p class="inspector-prose">${escHtml(f.coreFunction || '')}</p>
            ${!isQuick && f.lesionHook ? `<p class="metric-key" style="margin-top:4px"><strong>Lesion:</strong> ${escHtml(f.lesionHook)}</p>` : ''}
            ${f.mnemonic ? `<p class="metric-key" style="margin-top:3px"><strong>Mnemonic:</strong> ${escHtml(f.mnemonic)}</p>` : ''}
          </div>`,
        )
        .join('')
    : '<p class="inspector-prose">No linked functional systems.</p>';

  const pathItems = [];
  for (const s of structs) {
    const pDetails = s.pathology?.details || [];
    const cDetails = s.clinical?.details || [];
    const pick = pDetails[0] || cDetails[0];
    if (pick) pathItems.push({ label: s.label, claim: pick });
  }
  const pathShown = isQuick ? pathItems.slice(0, 6) : pathItems;
  const pathHtml = pathShown.length
    ? pathShown
        .map(
          (x) => `<div class="claim-block"><div class="claim-title">${escHtml(x.label)} <span class="badge ev-${escHtml(x.claim.evidence || 'anatomy-textbook')}">${escHtml(x.claim.evidence || 'anatomy-textbook')}</span></div><p class="inspector-prose">${escHtml(x.claim.text)}</p></div>`,
        )
        .join('')
    : '<p class="inspector-prose">See linked circuits and disorders below for clinical pathology.</p>';

  const disHtml = disList.length
    ? `<div class="chip-bar">${disList.map((d) => `<button type="button" class="link-chip${d.status === 'stub' ? '' : ' primary-chip'}" data-ch-open-dis="${escHtml(d.id)}">${escHtml(d.name)}${d.status === 'stub' ? ' (stub)' : ''}</button>`).join('')}</div>`
    : '<p class="inspector-prose">No disorder brain findings directly anchored to this chapter\'s meshes.</p>';

  const circHtml = circList.length
    ? `<div class="chip-bar">${circList.map((c) => `<button type="button" class="link-chip" data-ch-open-circ="${escHtml(c.id)}">${escHtml(c.name)} ↗</button>`).join('')}</div>`
    : '<p class="inspector-prose">No primary clinical circuits traverse this chapter.</p>';

  const pct = chapterPct(ch);
  const vivaHooks = fnList.filter((f) => f.mnemonic || f.lesionHook);

  body.innerHTML = `
    <div class="inspector-section chapter-hero" style="border-left:4px solid ${escHtml(ch.color)}">
      <p class="inspector-prose" style="font-weight:600">${escHtml(ch.oneLiner)}</p>
      <div class="metric-row" style="margin-top:8px">
        <div class="metric-cell"><span class="metric-key">Structures</span><span class="metric-val">${structs.length}</span></div>
        <div class="metric-cell"><span class="metric-key">Completion</span><span class="metric-val">${pct}%</span></div>
        <div class="metric-cell"><span class="metric-key">Disorders</span><span class="metric-val">${disList.length}</span></div>
      </div>
      <div class="chip-bar" style="margin-top:10px">
        <button type="button" class="link-chip primary-chip" id="btn-ch-show-3d">Show in 3D</button>
        ${ch.atlasLabels?.length ? `<button type="button" class="link-chip amber-chip" id="btn-ch-drill">Chapter Pinpoint Drill</button>` : ''}
        <button type="button" class="link-chip" id="btn-ch-print">Print Chapter</button>
        <button type="button" class="link-chip" id="btn-ch-copy-link">Copy Link</button>
      </div>
    </div>

    <div class="inspector-section">
      <div class="section-label">1. Map &amp; Neighbours (Boundaries · Blood Supply)</div>
      <p class="inspector-prose">${escHtml(ch.overviewClaim?.text || '')}</p>
      <div class="badge-row" style="margin-top:4px"><span class="badge ev-${escHtml(ch.overviewClaim?.evidence || 'anatomy-textbook')}">${escHtml(ch.overviewClaim?.evidence || 'anatomy-textbook')}</span></div>
      ${ch.vascularNote?.text ? `<div class="claim-block" style="margin-top:8px"><div class="claim-title">Blood Supply &amp; Vascular Territory</div><p class="inspector-prose">${escHtml(ch.vascularNote.text)}</p></div>` : ''}
    </div>

    <div class="inspector-section">
      <div class="section-label">2. Structures in This Chapter (${structs.length})</div>
      <div class="chapter-struct-list">${structCards}</div>
    </div>

    <div class="inspector-section">
      <div class="section-label">3. Functions &amp; Connections</div>
      ${fnHtml}
    </div>

    <div class="inspector-section">
      <div class="section-label">4. Pathology &amp; Neurology (${pathItems.length})</div>
      ${pathHtml}
    </div>

    <div class="inspector-section">
      <div class="section-label">5. Psychiatry &amp; Disorders Affecting This Region (${disList.length})</div>
      ${disHtml}
    </div>

    <div class="inspector-section">
      <div class="section-label">6. Circuits Through Here (${circList.length})</div>
      ${circHtml}
    </div>

    <div class="inspector-section">
      <div class="section-label">7. Viva &amp; Recall</div>
      ${vivaHooks.length ? vivaHooks.map((f) => `<div class="claim-block"><div class="claim-title">${escHtml(f.name || f.id)}</div><p class="inspector-prose">${escHtml(f.mnemonic || f.lesionHook || '')}</p></div>`).join('') : '<p class="inspector-prose">Use the Chapter Pinpoint Drill above or Resident Notes below to lock recall.</p>'}
    </div>
    ${renderResidentNoteBoxHtml(`chapter:${ch.id}`, ch.title)}
  `;

  bindResidentNoteInputs(body);
  document.getElementById('btn-ch-show-3d')?.addEventListener('click', showChapterIn3d);
  document.getElementById('btn-ch-drill')?.addEventListener('click', () => {
    residentLab.startPinpointDrill('all', ch.atlasLabels || []);
  });
  document.getElementById('btn-ch-print')?.addEventListener('click', () => {
    printChapterHtml(ch, structs, fnList, disList, circList);
  });
  document.getElementById('btn-ch-copy-link')?.addEventListener('click', async (ev) => {
    const url = `${window.location.origin}${window.location.pathname}#chapter=${encodeURIComponent(ch.id)}`;
    try {
      await navigator.clipboard.writeText(url);
      ev.currentTarget.textContent = 'Copied!';
      setTimeout(() => { if (ev.currentTarget) ev.currentTarget.textContent = 'Copy Link'; }, 1400);
    } catch {
      announceSR(`Share link: ${url}`);
    }
  });
  body.querySelectorAll('[data-ch-struct-label]').forEach((btn) => {
    btn.addEventListener('click', () => {
      recordChapterStructureSeen(ch.id, btn.dataset.chStructId);
      const hits = viewer.findMeshesByLabels([btn.dataset.chStructLabel]);
      if (hits?.length) viewer.selectMesh(hits[0], { focus: true, pushHash: true });
      else announceSR(`${btn.dataset.chStructLabel} is not segmented as an individual mesh in this atlas.`);
    });
  });
  body.querySelectorAll('[data-ch-open-dis]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await disorderEngine.openDisorder(btn.dataset.chOpenDis, { tab: 'overview', pushHash: true });
      await switchDockTab('disorders');
    });
  });
  body.querySelectorAll('[data-ch-open-circ]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const cid = btn.dataset.chOpenCirc;
      circuitEngine.activateCircuitById(cid);
      await clinicalLayer.ensureLoaded();
      clinicalLayer.renderDetail('circuits', cid, { pushHash: true });
      await switchDockTab('pathways');
    });
  });

  renderStudyHub();
  announceSR(`Opened chapter ${ch.number}: ${ch.title} (${structs.length} structures, ${disList.length} disorders).`);
  return true;
}

async function renderStudyHub() {
  const chStrip = document.getElementById('study-chapters-strip');
  const disShelf = document.getElementById('study-disorders-shelf');
  const contBtn = document.getElementById('btn-study-continue');
  if (!chStrip && !disShelf) return;

  const [chaptersData, disIdx] = await Promise.all([
    getChaptersData(),
    disorderEngine.ensureIndex(),
  ]);
  const chapters = chaptersData.chapters || [];

  if (chStrip) {
    chStrip.innerHTML = chapters
      .map((ch) => {
        const pct = chapterPct(ch);
        return `<button type="button" class="ctrl-btn chapter-hub-btn${activeChapterId === ch.id ? ' is-active' : ''}" data-hub-chapter="${escHtml(ch.id)}" title="${escHtml(ch.oneLiner)}"><span class="swatch-tiny" style="background:${escHtml(ch.color)}"></span><span>${escHtml(ch.number)}. ${escHtml(ch.title)}</span><span class="walk-pill">${pct}%</span></button>`;
      })
      .join('');
    chStrip.querySelectorAll('[data-hub-chapter]').forEach((btn) => {
      btn.addEventListener('click', () => openChapterView(btn.dataset.hubChapter, { pushHash: true }));
    });
  }

  if (disShelf) {
    disShelf.innerHTML = (disIdx || [])
      .map((d) => `<button type="button" class="ctrl-btn" data-hub-disorder="${escHtml(d.id)}" title="${escHtml(d.block || '')}">${escHtml(d.name)}${d.status === 'stub' ? ' <span class="walk-pill">stub</span>' : ''}</button>`)
      .join('');
    disShelf.querySelectorAll('[data-hub-disorder]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await disorderEngine.openDisorder(btn.dataset.hubDisorder, { tab: 'overview', pushHash: true });
        await switchDockTab('disorders');
      });
    });
  }

  if (contBtn) {
    const lastCh = appState.progress.lastChapterId;
    const lastDis = appState.progress.lastDisorderId;
    const lastPw = getLastPathwayKey();
    if (lastCh) {
      const ch = chapters.find((c) => c.id === lastCh);
      contBtn.hidden = false;
      contBtn.textContent = `Continue: Ch ${ch?.number ?? ''} ${ch?.title || lastCh} →`;
      contBtn.onclick = () => openChapterView(lastCh, { pushHash: true });
    } else if (lastDis) {
      const d = (disIdx || []).find((x) => x.id === lastDis);
      contBtn.hidden = false;
      contBtn.textContent = `Continue: ${d?.name || lastDis} →`;
      contBtn.onclick = () => disorderEngine.openDisorder(lastDis, { tab: appState.progress.disorderLastTab || 'overview', pushHash: true });
    } else if (lastPw) {
      contBtn.hidden = false;
      contBtn.textContent = 'Continue Pathway →';
      contBtn.onclick = () => sensoryExplorer?.resumeActive?.();
    } else {
      contBtn.hidden = true;
    }
  }
}

function wireGlobalStudySearch() {
  const input = document.getElementById('search-global-study');
  const box = document.getElementById('study-global-results');
  if (!input || !box) return;

  const runSearch = debounce(async () => {
    const q = (input.value || '').trim().toLowerCase();
    if (!q || q.length < 2) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    const [chaptersData, disIdx] = await Promise.all([getChaptersData(), disorderEngine.ensureIndex()]);
    await clinicalLayer.ensureLoaded();
    const clin = clinicalLayer.getData();

    const chHits = (chaptersData.chapters || [])
      .filter((c) => `${c.title} ${c.oneLiner}`.toLowerCase().includes(q))
      .slice(0, 8);
    const structHits = (viewer.searchStructures?.(q, 8) || []).slice(0, 8);
    const disHits = (disIdx || [])
      .filter((d) => `${d.name} ${d.block || ''} ${d.id}`.toLowerCase().includes(q))
      .slice(0, 8);
    const circHits = (circuitEngine.getCircuits?.() || [])
      .filter((c) => `${c.name} ${c.function || ''} ${(c.edges || []).map((e) => e.transmitter).join(' ')}`.toLowerCase().includes(q))
      .slice(0, 8);
    const drugHits = (clin.drugs || [])
      .filter((d) => `${d.genericName || d.name} ${d.class || ''} ${d.mechanism || ''} ${d.clinicalPearls || ''} ${(d.receptorTargets || []).map((t) => t.target).join(' ')}`.toLowerCase().includes(q))
      .slice(0, 8);
    const synHits = (clin.syndromes || [])
      .filter((s) => `${s.name || ''} ${s.summary || ''} ${s.clinicalDefinition || ''} ${(s.linkedTransmitters || []).join(' ')}`.toLowerCase().includes(q))
      .slice(0, 8);
    const txHits = (clin.transmitters || [])
      .filter((t) => `${t.name} ${t.symbol || ''}`.toLowerCase().includes(q))
      .slice(0, 8);

    const groupHtml = (title, items, btnFn) =>
      items.length ? `<div class="gs-group"><span class="gs-label">${escHtml(title)}</span><div class="chip-bar">${items.map(btnFn).join('')}</div></div>` : '';

    const html =
      groupHtml('Chapters', chHits, (c) => `<button type="button" class="link-chip primary-chip" data-gs="chapter:${escHtml(c.id)}">Ch ${escHtml(c.number)}: ${escHtml(c.title)}</button>`) +
      groupHtml('Structures', structHits, (s) => `<button type="button" class="link-chip" data-gs="struct:${escHtml(s.id)}">${escHtml(s.label)}</button>`) +
      groupHtml('Disorders', disHits, (d) => `<button type="button" class="link-chip amber-chip" data-gs="disorder:${escHtml(d.id)}">${escHtml(d.name)}</button>`) +
      groupHtml('Syndromes', synHits, (s) => `<button type="button" class="link-chip" data-gs="syndrome:${escHtml(s.id)}">${escHtml(s.name)}</button>`) +
      groupHtml('Circuits', circHits, (c) => `<button type="button" class="link-chip" data-gs="circuit:${escHtml(c.id)}">${escHtml(c.name)}</button>`) +
      groupHtml('Drugs', drugHits, (d) => `<button type="button" class="link-chip" data-gs="drug:${escHtml(d.id)}">${escHtml(d.genericName || d.name)}</button>`) +
      groupHtml('Transmitters', txHits, (t) => `<button type="button" class="link-chip" data-gs="tx:${escHtml(t.id)}">${escHtml(t.name)}</button>`);

    box.hidden = false;
    box.innerHTML = html || `<p class="metric-key" style="padding:4px">No matches for “${escHtml(q)}”.</p>`;
    box.querySelectorAll('[data-gs]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const [kind, id] = btn.dataset.gs.split(':');
        if (kind === 'chapter') await openChapterView(id, { pushHash: true });
        else if (kind === 'struct') viewer.selectById(id, { focus: true, pushHash: true });
        else if (kind === 'disorder') await disorderEngine.openDisorder(id, { tab: 'overview', pushHash: true });
        else if (kind === 'syndrome') clinicalLayer.renderDetail('syndromes', id, { pushHash: true });
        else if (kind === 'circuit') {
          circuitEngine.activateCircuitById(id);
          await clinicalLayer.ensureLoaded();
          clinicalLayer.renderDetail('circuits', id, { pushHash: true });
        } else if (kind === 'drug') clinicalLayer.renderDetail('drugs', id, { pushHash: true });
        else if (kind === 'tx') clinicalLayer.renderDetail('transmitters', id, { pushHash: true });
      });
    });
  }, 140);

  input.addEventListener('input', runSearch);
}

async function switchDockTab(tabId) {
  appState.dockTab = tabId;
  document.querySelectorAll('.dock-tab').forEach((b) => {
    const isAct = b.dataset.tab === tabId;
    b.classList.toggle('active', isAct);
    b.setAttribute('aria-selected', String(isAct));
  });
  document.querySelectorAll('.dock-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `panel-${tabId}`);
  });

  if (appState.dockCollapsed) toggleDockCollapse(false);

  if (tabId === 'pathways') {
    await clinicalLayer.ensureLoaded();
    renderPathwaysDock();
    sensoryExplorer?.ensureAndRenderStrip();
  } else if (tabId === 'transmitters' || tabId === 'syndromes' || tabId === 'drugs') {
    await clinicalLayer.ensureLoaded();
    const listEl = document.getElementById(`${tabId}-strip`);
    const q = document.getElementById(`search-${tabId}`)?.value || '';
    if (listEl) clinicalLayer.renderDockList(tabId, listEl, q);
  } else if (tabId === 'disorders') {
    const listEl = document.getElementById('disorders-strip');
    const q = document.getElementById('search-disorders')?.value || '';
    if (listEl) await disorderEngine.renderDisorderPicker(listEl, q);
  } else if (tabId === 'evidence') {
    await evidenceHub?.ensureAndRender();
  } else if (tabId === 'functions') {
    functionalMap?.renderAll();
  } else if (tabId === 'brodmann') {
    renderBrodmannBrowseList();
    syncBrodmannUi();
  } else if (tabId === 'study') {
    await renderStudyHub();
  }
}

function toggleDockCollapse(forceVal) {
  appState.dockCollapsed = forceVal !== undefined ? forceVal : !appState.dockCollapsed;
  const wrap = document.getElementById('bottom-dock-wrap');
  const btn = document.getElementById('dock-collapse-btn');
  wrap?.classList.toggle('dock-collapsed', appState.dockCollapsed);
  if (btn) {
    btn.setAttribute('aria-expanded', String(!appState.dockCollapsed));
    btn.textContent = appState.dockCollapsed ? '▲ Expand Dock (H)' : '▼ Hide Dock (H)';
  }
}

/* =========================================================================
   TOP LIVE STRUCTURE SEARCH WITH KEYBOARD NAVIGATION
   ========================================================================= */

function wireTopSearch() {
  const input = document.getElementById('top-search-input');
  const pop = document.getElementById('search-results-pop');
  if (!input || !pop) return;

  let results = [];
  let activeIdx = -1;
  let lastQuery = '';

  function renderPop() {
    if (!results.length) {
      pop.classList.remove('open');
      pop.innerHTML = '';
      return;
    }
    pop.classList.add('open');
    pop.innerHTML = results
      .map(
        (r, i) => `
          <button type="button" class="search-opt${i === activeIdx ? ' active' : ''}" role="option" data-sidx="${i}">
            <span class="search-opt-name">${escHtml(r.label)}${r.side ? ` (${escHtml(r.side)})` : ''}${r.baPrimary ? ` <span class="search-ba-tag">${escHtml(r.baPrimary.toUpperCase())}</span>` : ''}</span>
            <span class="search-opt-meta">${escHtml(r.catLabel)}${r.region ? ` · ${escHtml(r.region)}` : ''}</span>
          </button>
        `,
      )
      .join('');

    pop.querySelectorAll('[data-sidx]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        pickResult(Number(btn.dataset.sidx));
      });
    });
  }

  function pickResult(idx) {
    const item = results[idx];
    if (!item) return;
    const isBaQuery = /^(?:ba|brodmann(?:\s+area)?|area)\s*\d{1,2}$/i.test(lastQuery);
    if (isBaQuery && viewer.hasBroadmannSupport?.() && !viewer.isBroadmannColorMode?.()) {
      viewer.setBrodmannColorMode(true);
      syncBrodmannUi();
      functionalMap?.clearActiveState();
      functionalMap?.syncColorButton();
      functionalMap?.renderLegend();
    }
    viewer.selectById(item.id, { focus: true, isolate: false, pushHash: true });
    input.value = '';
    lastQuery = '';
    results = [];
    activeIdx = -1;
    renderPop();
  }

  const runSearch = debounce(() => {
    const q = input.value.trim();
    lastQuery = q;
    results = q ? viewer.searchStructures(q, 16) : [];
    activeIdx = results.length ? 0 : -1;
    renderPop();
  }, 140);

  input.addEventListener('input', runSearch);
  input.addEventListener('keydown', (e) => {
    if (!results.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIdx = (activeIdx + 1) % results.length;
      renderPop();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIdx = (activeIdx - 1 + results.length) % results.length;
      renderPop();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIdx >= 0) pickResult(activeIdx);
    } else if (e.key === 'Escape') {
      results = [];
      renderPop();
      input.blur();
    }
  });
  input.addEventListener('blur', () => {
    setTimeout(() => pop.classList.remove('open'), 150);
  });
}

/* =========================================================================
   DEEP-LINK HASH ROUTER (#s= / #c= / #d= / #ba=)
   ========================================================================= */

async function applyCurrentHash() {
  if (isHashSuppressed()) return;
  const rawParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
  if (rawParams.has('ba')) {
    const baRaw = (rawParams.get('ba') || '').trim().toUpperCase();
    const baId = /^BA\d{1,2}$/.test(baRaw) ? baRaw : /^(\d{1,2})$/.test(baRaw) ? `BA${baRaw}` : '';
    const area = baId ? viewer.getBroadmannById?.()?.get(baId) : null;
    if (area && viewer.hasBroadmannSupport?.()) {
      viewer.setBrodmannColorMode(true);
      syncBrodmannUi();
      const firstLabel = area.anchorLabels?.[0];
      if (firstLabel) {
        const meshes = viewer.findMeshesByLabels([firstLabel]);
        if (meshes?.length) viewer.selectMesh(meshes[0], { focus: true, pushHash: false });
      }
      return;
    }
  }
  const parsed = parseDeepHash(window.location.hash);
  if (!parsed) return;

  if (parsed.kind === 'chapter' && parsed.chapterId) {
    await switchDockTab('study');
    await openChapterView(parsed.chapterId, { pushHash: false });
    if (parsed.cam) viewer.restoreCamera(parsed.cam);
  } else if (parsed.kind === 'study') {
    await switchDockTab('study');
    if (parsed.cam) viewer.restoreCamera(parsed.cam);
  } else if (parsed.kind === 'structure' && parsed.structureId) {
    viewer.selectById(parsed.structureId, { focus: !parsed.cam, isolate: parsed.isolated, pushHash: false });
    if (parsed.cam) viewer.restoreCamera(parsed.cam);
  } else if (parsed.kind === 'clinical' && parsed.layer && parsed.id) {
    if (parsed.layer === 'circuits') {
      await openCircuitSheet(parsed.id, { pushHash: false });
      switchDockTab('pathways');
    } else {
      await clinicalLayer.ensureLoaded();
      clinicalLayer.renderDetail(parsed.layer, parsed.id, { pushHash: false });
      document.getElementById('inspector-drawer')?.classList.remove('collapsed');
      appState.inspectorOpen = true;
      document.getElementById('btn-toggle-inspector')?.classList.add('active');
      if (['transmitters', 'syndromes', 'drugs'].includes(parsed.layer)) {
        switchDockTab(parsed.layer);
      }
    }
    if (parsed.cam) viewer.restoreCamera(parsed.cam);
  } else if (parsed.kind === 'disorder' && parsed.disorderId) {
    await disorderEngine.openDisorder(parsed.disorderId, {
      tab: parsed.tab || 'overview',
      lens: parsed.lens || null,
      lensTarget: parsed.lensTarget || null,
      pushHash: false,
    });
    switchDockTab('disorders');
    if (parsed.cam) viewer.restoreCamera(parsed.cam);
  } else if (parsed.kind === 'evidence') {
    await switchDockTab('evidence');
    if (parsed.sourceId) await evidenceHub?.openSource(parsed.sourceId);
    if (appState.dockCollapsed) toggleDockCollapse(false);
    if (parsed.cam) viewer.restoreCamera(parsed.cam);
  }
}

/* =========================================================================
   MODALS & GLOBAL KEYBOARD SHORTCUTS
   ========================================================================= */

function closeAllModals() {
  document.querySelectorAll('.modal-backdrop.open').forEach((m) => m.classList.remove('open'));
}

function wireModalsAndShortcuts() {
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.classList.remove('open');
    });
    backdrop.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => backdrop.classList.remove('open'));
    });
  });

  document.getElementById('btn-shortcuts')?.addEventListener('click', () => {
    document.getElementById('shortcuts-modal')?.classList.add('open');
  });
  document.getElementById('btn-footer-shortcuts')?.addEventListener('click', () => {
    document.getElementById('shortcuts-modal')?.classList.add('open');
  });
  document.getElementById('btn-footer-about')?.addEventListener('click', () => {
    document.getElementById('about-modal')?.classList.add('open');
  });

  window.addEventListener('keydown', (e) => {
    if (revisionTools?.handleRevisionKey(e)) return;

    const tag = (e.target?.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select';

    if (e.key === 'Escape') {
      if (document.querySelector('.modal-backdrop.open')) {
        closeAllModals();
        return;
      }
      if (appState.pinpointActive) {
        residentLab?.stopPinpointDrill();
        return;
      }
      circuitEngine?.clearCircuit();
      stopDeepDive(false);
      clearStructureConnections3d();
      sensoryExplorer?.clear();
      viewer?.clearSelection();
      document.getElementById('inspector-drawer')?.classList.add('collapsed');
      appState.inspectorOpen = false;
      document.getElementById('btn-toggle-inspector')?.classList.remove('active');
      renderPathwaysDock();
      return;
    }

    if (typing) return;

    if (e.key === '?') {
      e.preventDefault();
      document.getElementById('shortcuts-modal')?.classList.toggle('open');
    } else if (e.key === '/') {
      e.preventDefault();
      document.getElementById('top-search-input')?.focus();
    } else if (e.key === 'h' || e.key === 'H') {
      toggleDockCollapse();
    } else if (e.key === 'l' || e.key === 'L') {
      document.getElementById('btn-labels')?.click();
    } else if (e.key === 'f' || e.key === 'F') {
      document.getElementById('btn-focus-mode')?.click();
    } else if (e.key === 'r' || e.key === 'R') {
      viewer?.setCameraPreset('reset');
    } else if (e.key === 'k' || e.key === 'K') {
      residentLab?.openResidentLab('cases');
    } else if (e.key === 'p' || e.key === 'P') {
      residentLab?.startPinpointDrill('all');
    }
  });
}

/* =========================================================================
   BOOTSTRAP APPLICATION
   ========================================================================= */

async function init() {
  const mountEl = document.getElementById('viewport-container');
  const labelsLayerEl = document.getElementById('labels-layer');
  const loaderEl = document.getElementById('atlas-loader');
  const loaderFill = document.getElementById('loader-fill');
  const loaderMsg = document.getElementById('loader-msg');
  const loaderPct = document.getElementById('loader-pct');

  let categoriesMeta = null;

  try {
    viewer = createBrainViewer({
      mountEl,
      labelsLayerEl,
      onSelectStructure: (anat, mesh) => renderStructureInspector(anat, mesh),
      onHoverPreview: (anat, mesh, x, y, buttons) => onHoverPreview(anat, mesh, x, y, buttons),
      onModelStatus: ({ label, count, categories }) => {
        categoriesMeta = categories;
        const summaryEl = document.getElementById('dock-summary');
        if (summaryEl) {
          summaryEl.innerHTML = `<strong>${escHtml(label)}</strong> · ${escHtml(count)} meshes`;
        }
        const sysSub = document.getElementById('systems-count-sub');
        if (sysSub) sysSub.textContent = `${count} meshes`;
        buildSystemsTree(categoriesMeta);
        populateStructureSelect();
      },
    });
  } catch (err) {
    console.error('WebGL initialization failed:', err);
    loaderEl?.classList.add('done');
    return;
  }

  circuitEngine = createCircuitEngine(viewer);
  clinicalLayer = createClinicalLayer({
    viewer,
    circuitEngine,
    onNavigateDisorder: async (disorderId) => {
      await disorderEngine.openDisorder(disorderId, { tab: 'overview', pushHash: true });
      switchDockTab('disorders');
    },
    onOpenPrint: (payload) => revisionTools.openPrintSummary(payload),
    onCompareDrug: (drugId) => residentLab.openResidentLab('compare', { compareDrugId: drugId }),
    onOpenPathwayGuide: () => residentLab.openResidentLab('pathways'),
    onWalkCircuit: async (circuitId) => {
      await sensoryExplorer?.ensureLoaded();
      const opened = await sensoryExplorer?.openCircuit(circuitId);
      if (opened) {
        await switchDockTab('pathways');
        if (appState.dockCollapsed) toggleDockCollapse(false);
      }
    },
    onResumeWalkthrough: () => sensoryExplorer?.resumeActive(),
    onClearOverlay: () => {
      circuitEngine?.clearCircuit();
      sensoryExplorer?.clear();
      renderPathwaysDock();
    },
    getActiveWalkthrough: () => sensoryExplorer?.getActive?.() || null,
  });
  disorderEngine = createDisorderEngine({
    viewer,
    circuitEngine,
    clinicalLayer,
    onOpenPrint: (payload) => revisionTools.openPrintSummary(payload),
  });
  revisionTools = createRevisionTools({ disorderEngine, clinicalLayer });
  residentLab = createResidentLab({
    viewer,
    circuitEngine,
    clinicalLayer,
    disorderEngine,
    onJumpEntity: jumpToEntityKey,
  });
  sensoryExplorer = createSensoryPathwayExplorer({
    viewer,
    circuitEngine,
    onOpenCircuitSheet: (circuitId) => openCircuitSheet(circuitId, { pushHash: true }),
    onChange: () => renderPathwaysDock(),
  });
  evidenceHub = createEvidenceHub({
    onOpenDisorder: async (disorderId) => {
      await disorderEngine.openDisorder(disorderId, { tab: 'evidence', pushHash: true });
      await switchDockTab('disorders');
    },
    onOpenCircuit: async (circuitId) => {
      await openCircuitSheet(circuitId, { pushHash: true });
      await switchDockTab('pathways');
    },
    onOpenSensory: async (pathwayId) => {
      await sensoryExplorer.ensureLoaded();
      const opened = await sensoryExplorer.openPathway(pathwayId);
      if (opened) {
        await switchDockTab('pathways');
        if (appState.dockCollapsed) toggleDockCollapse(false);
      }
    },
  });
  functionalMap = createFunctionalMap({
    viewer,
    onSelectStructure: (id) => {
      viewer.clearHighlights();
      functionalMap?.clearActiveState();
      viewer.selectById(id, { focus: true, isolate: false, pushHash: true });
    },
    onOpenSource: async (sourceId) => {
      await switchDockTab('evidence');
      if (appState.dockCollapsed) toggleDockCollapse(false);
      await evidenceHub?.openSource(sourceId);
    },
    onSyncFuncBtn: (on) => {
      const fb = document.getElementById('btn-func-colors');
      const lb = document.getElementById('btn-lobe-colors');
      if (fb) fb.classList.toggle('is-active', Boolean(on));
      if (on && lb) lb.classList.remove('is-active');
      syncBrodmannUi();
    },
  });

  scaleLab = createScaleLab({
    viewer,
    onOpenInAtlas: (anatId) => {
      if (!anatId) return;
      viewer.selectById(anatId, { focus: true, pushHash: true });
    },
  });
  document.getElementById('btn-scale-lab')?.addEventListener('click', () => {
    if (scaleLab.isActive()) scaleLab.close();
    else { handPointer?.stop(); scaleLab.open(); }
  });
  handPointer = createHandPointer({
    viewer,
    onHoverPreview: (anat, mesh, x, y, buttons) => onHoverPreview(anat, mesh, x, y, buttons),
    onSelectMesh: (mesh) => {
      if (!deepDive.advancing) stopDeepDive(false);
      viewer.selectMesh(mesh, { focus: true, pushHash: true });
    },
    // Pinch-hold OR ✌️ two-finger point-hold: Deep-Dive this structure.
    onPinchHold: (mesh) => startDeepDive(mesh),
    onDeepDive: (mesh) => startDeepDive(mesh),
    onStop: () => stopDeepDive(false),
    // Fist swipe: advance the deep-dive tour, else walk pathway stations.
    onSwipe: (dir) => {
      if (deepDive.active) {
        if (dir === 'next') deepDiveStep();
        else stopDeepDive(true);
        return;
      }
      const walk = sensoryExplorer?.getActive?.();
      if (walk) {
        const ok = dir === 'next' ? sensoryExplorer.nextStation() : sensoryExplorer.prevStation();
        if (ok) announceSR(dir === 'next' ? 'Next station.' : 'Previous station.');
      } else {
        announceSR('Swipe works during a pathway walkthrough or a Deep Dive tour.');
      }
    },
    isBlocked: () => Boolean(scaleLab?.isActive()),
  });
  document.getElementById('btn-hand-pointer')?.addEventListener('click', () => {
    handPointer.toggle().catch?.(() => {});
  });

  warmConnectionData();

  // Initial panel state
  const leftDrawer = document.getElementById('left-drawer');
  const inspectorDrawer = document.getElementById('inspector-drawer');
  if (!appState.systemsOpen) leftDrawer?.classList.add('collapsed');
  if (!appState.inspectorOpen) inspectorDrawer?.classList.add('collapsed');
  document.getElementById('btn-toggle-systems')?.classList.toggle('active', appState.systemsOpen);
  document.getElementById('btn-toggle-inspector')?.classList.toggle('active', appState.inspectorOpen);

  // Sync Depth Toggle button label
  const depthBtn = document.getElementById('btn-depth-toggle');
  function syncDepthButton() {
    if (!depthBtn) return;
    depthBtn.textContent = appState.depth === 'quick' ? 'Quick Rev' : 'Resident';
    depthBtn.classList.toggle('amber-active', appState.depth === 'quick');
    depthBtn.title = 'Toggle Dual-Depth mode: Full Resident detail vs Quick-revision summary';
  }
  syncDepthButton();

  depthBtn?.addEventListener('click', () => {
    setDepth(appState.depth === 'resident' ? 'quick' : 'resident');
    syncDepthButton();
    if (appState.inspectorMode === 'disorder') disorderEngine.renderDisorderInspector();
    else if (appState.inspectorMode === 'clinical' && appState.activeClinical) {
      clinicalLayer.renderDetail(appState.activeClinical.layer, appState.activeClinical.id, { pushHash: false });
    } else if (appState.inspectorMode === 'structure' && lastInspectedAnat) {
      renderStructureInspector(lastInspectedAnat, lastInspectedMesh);
    } else if (appState.inspectorMode === 'sensory') {
      sensoryExplorer?.rerenderActive();
    }
    // Keep the in-brain sticky note / station sheet in step with the depth
    // even while a structure or clinical sheet is open in the inspector.
    if (appState.inspectorMode !== 'sensory') sensoryExplorer?.refreshOverlay();
  });

  // Top Bar Controls
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-preset]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      viewer.setCameraPreset(btn.dataset.preset);
    });
  });

  document.getElementById('btn-toggle-systems')?.addEventListener('click', (e) => {
    appState.systemsOpen = !appState.systemsOpen;
    leftDrawer?.classList.toggle('collapsed', !appState.systemsOpen);
    e.currentTarget.classList.toggle('active', appState.systemsOpen);
  });

  document.getElementById('btn-close-systems')?.addEventListener('click', () => {
    appState.systemsOpen = false;
    leftDrawer?.classList.add('collapsed');
    document.getElementById('btn-toggle-systems')?.classList.remove('active');
  });

  document.getElementById('btn-toggle-inspector')?.addEventListener('click', (e) => {
    appState.inspectorOpen = !appState.inspectorOpen;
    inspectorDrawer?.classList.toggle('collapsed', !appState.inspectorOpen);
    e.currentTarget.classList.toggle('active', appState.inspectorOpen);
  });

  document.getElementById('btn-close-inspector')?.addEventListener('click', () => {
    stopDeepDive(false);
    clearStructureConnections3d();
    appState.inspectorOpen = false;
    inspectorDrawer?.classList.add('collapsed');
    document.getElementById('btn-toggle-inspector')?.classList.remove('active');
  });

  document.getElementById('btn-star-inspector')?.addEventListener('click', (e) => {
    const key = e.currentTarget.dataset.starKey;
    if (!key) return;
    const nowStarred = toggleStar(key);
    e.currentTarget.classList.toggle('starred', nowStarred);
    announceSR(nowStarred ? 'Added to High-Yield Starred list.' : 'Removed from Starred list.');
  });

  document.getElementById('btn-labels')?.addEventListener('click', (e) => {
    const next = !e.currentTarget.classList.contains('active');
    e.currentTarget.classList.toggle('active', next);
    viewer.setLabelsVisible(next);
  });

  document.getElementById('btn-focus-mode')?.addEventListener('click', (e) => {
    const next = !appState.focusMode;
    viewer.setFocusMode(next);
    e.currentTarget.classList.toggle('amber-active', next);
    announceSR(next ? 'Focus mode enabled.' : 'Focus mode disabled.');
  });

  document.getElementById('btn-resident-lab')?.addEventListener('click', () => {
    residentLab.openResidentLab('cases');
  });

  document.getElementById('btn-revision')?.addEventListener('click', () => {
    revisionTools.openRevisionModal();
  });

  document.getElementById('btn-screenshot')?.addEventListener('click', () => {
    viewer.captureScreenshot();
  });

  // Resident Study Hub Dock Panel Launchers
  document.getElementById('btn-dock-pathways-guide')?.addEventListener('click', () => residentLab.openResidentLab('pathways'));
  document.getElementById('btn-dock-cases')?.addEventListener('click', () => residentLab.openResidentLab('cases'));
  document.getElementById('btn-dock-pinpoint')?.addEventListener('click', () => residentLab.startPinpointDrill('all'));
  document.getElementById('btn-dock-compare')?.addEventListener('click', () => residentLab.openResidentLab('compare'));
  document.getElementById('btn-dock-receptors')?.addEventListener('click', () => residentLab.openResidentLab('receptors'));
  document.getElementById('btn-dock-flashcards')?.addEventListener('click', () => revisionTools.openRevisionModal());
  document.getElementById('btn-dock-dashboard')?.addEventListener('click', () => residentLab.openResidentLab('dashboard'));

  // Pathways Dock Search, Category Filter & Guide Launcher
  document.getElementById('btn-open-pathways-guide')?.addEventListener('click', () => residentLab.openResidentLab('pathways'));
  document.getElementById('search-pathways')?.addEventListener(
    'input',
    debounce(() => renderPathwaysDock(), 120),
  );
  document.querySelectorAll('[data-pathway-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pathwayCatFilter = btn.dataset.pathwayCat || 'all';
      document.querySelectorAll('[data-pathway-cat]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      renderPathwaysDock();
    });
  });

  // Left Drawer Global System Buttons + Slicing Controls
  document.getElementById('btn-sys-show-all')?.addEventListener('click', () => {
    for (const k of Object.keys(CATEGORY_META)) viewer.setSystemVisible(k, true);
    buildSystemsTree(categoriesMeta);
  });
  document.getElementById('btn-sys-hide-all')?.addEventListener('click', () => {
    for (const k of Object.keys(CATEGORY_META)) viewer.setSystemVisible(k, false);
    buildSystemsTree(categoriesMeta);
  });
  document.getElementById('btn-sys-reset')?.addEventListener('click', () => {
    viewer.resetSystems();
    buildSystemsTree(categoriesMeta);
  });

  const sliceSlider = document.getElementById('slider-slice');
  const sliceVal = document.getElementById('val-slice');
  document.querySelectorAll('[data-slice-axis]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const axis = btn.dataset.sliceAxis;
      document.querySelectorAll('[data-slice-axis]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const t = parseFloat(sliceSlider?.value || '0.5');
      viewer.setSlice(axis, t);
      if (sliceSlider) sliceSlider.disabled = axis === 'off';
    });
  });

  sliceSlider?.addEventListener('input', () => {
    const t = parseFloat(sliceSlider.value);
    if (sliceVal) sliceVal.textContent = `${Math.round(t * 100)}%`;
    viewer.setSlice(undefined, t);
  });

  // Bottom Dock Tabs & Collapse
  document.getElementById('dock-collapse-btn')?.addEventListener('click', () => toggleDockCollapse());
  document.querySelectorAll('.dock-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchDockTab(btn.dataset.tab));
  });

  // Pathways Playback Controls
  const playBtn = document.getElementById('btn-circuit-play');
  if (playBtn) {
    playBtn.textContent = circuitEngine.isPlaying() ? 'Pause Pulse' : 'Play Pulse';
    playBtn.addEventListener('click', () => {
      const next = !circuitEngine.isPlaying();
      circuitEngine.setPlaying(next);
      playBtn.textContent = next ? 'Pause Pulse' : 'Play Pulse';
      playBtn.classList.toggle('is-active', next);
    });
  }

  document.getElementById('slider-pulse-speed')?.addEventListener('input', (e) => {
    const v = parseFloat(e.currentTarget.value);
    circuitEngine.setSpeed(v);
    const out = document.getElementById('val-pulse-speed');
    if (out) out.textContent = `${v.toFixed(1)}×`;
  });

  document.getElementById('btn-circuit-clear')?.addEventListener('click', () => {
    circuitEngine.clearCircuit();
    sensoryExplorer?.clear();
    circuitCompareMode = false;
    document.getElementById('btn-all-circuits')?.classList.remove('is-active');
    document.getElementById('btn-all-circuits')?.setAttribute('aria-pressed', 'false');
    document.getElementById('btn-compare-circuits')?.classList.remove('is-active');
    document.getElementById('btn-compare-circuits')?.setAttribute('aria-pressed', 'false');
    renderPathwaysDock();
  });

  // Circuit Edge Visual Prefs (persisted across reloads; Reset Overlay keeps them)
  const EDGE_PREFS_KEY = 'circuitEdgePrefs';
  const loadEdgePrefs = () => {
    try {
      const raw = JSON.parse(localStorage.getItem(EDGE_PREFS_KEY) || '{}');
      return {
        colorByTransmitter: Boolean(raw.colorByTransmitter),
        xrayEdges: Boolean(raw.xrayEdges),
        showEdgeLabels: raw.showEdgeLabels !== undefined ? Boolean(raw.showEdgeLabels) : true,
        signFilter: ['all', 'excitatory', 'inhibitory', 'modulatory'].includes(raw.signFilter) ? raw.signFilter : 'all',
      };
    } catch {
      return { colorByTransmitter: false, xrayEdges: false, showEdgeLabels: true, signFilter: 'all' };
    }
  };
  const saveEdgePrefs = (p) => {
    try {
      localStorage.setItem(EDGE_PREFS_KEY, JSON.stringify(p));
    } catch {
      /* ignore storage quota */
    }
  };
  const syncEdgePrefButtons = () => {
    const p = circuitEngine.getEdgePrefs();
    const txBtn = document.getElementById('btn-edge-tx-color');
    const xrBtn = document.getElementById('btn-edge-xray');
    const lbBtn = document.getElementById('btn-edge-labels');
    if (txBtn) { txBtn.classList.toggle('is-active', p.colorByTransmitter); txBtn.setAttribute('aria-pressed', String(p.colorByTransmitter)); }
    if (xrBtn) { xrBtn.classList.toggle('is-active', p.xrayEdges); xrBtn.setAttribute('aria-pressed', String(p.xrayEdges)); }
    if (lbBtn) { lbBtn.classList.toggle('is-active', p.showEdgeLabels); lbBtn.setAttribute('aria-pressed', String(p.showEdgeLabels)); }
    document.querySelectorAll('[data-edge-sign]').forEach((b) => {
      const act = b.dataset.edgeSign === p.signFilter;
      b.classList.toggle('active', act);
      b.setAttribute('aria-pressed', String(act));
    });
  };
  const applyAndRefreshEdgePrefs = (patch) => {
    const next = circuitEngine.setEdgePrefs(patch);
    saveEdgePrefs(next);
    syncEdgePrefButtons();
    if (appState.activeClinical?.layer === 'circuits' && appState.activeClinical?.id) {
      clinicalLayer.renderDetail('circuits', appState.activeClinical.id, { pushHash: false });
    }
  };

  circuitEngine.setEdgePrefs(loadEdgePrefs());
  syncEdgePrefButtons();

  document.getElementById('btn-edge-tx-color')?.addEventListener('click', () => {
    applyAndRefreshEdgePrefs({ colorByTransmitter: !circuitEngine.getEdgePrefs().colorByTransmitter });
  });
  document.getElementById('btn-edge-xray')?.addEventListener('click', () => {
    applyAndRefreshEdgePrefs({ xrayEdges: !circuitEngine.getEdgePrefs().xrayEdges });
  });
  document.getElementById('btn-edge-labels')?.addEventListener('click', () => {
    applyAndRefreshEdgePrefs({ showEdgeLabels: !circuitEngine.getEdgePrefs().showEdgeLabels });
  });
  document.querySelectorAll('[data-edge-sign]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyAndRefreshEdgePrefs({ signFilter: btn.dataset.edgeSign || 'all' });
    });
  });

  document.getElementById('btn-all-circuits')?.addEventListener('click', (e) => {
    const next = !circuitEngine.isAllCircuitsOverlay();
    circuitCompareMode = false;
    document.getElementById('btn-compare-circuits')?.classList.remove('is-active');
    document.getElementById('btn-compare-circuits')?.setAttribute('aria-pressed', 'false');
    sensoryExplorer?.clear();
    circuitEngine.setAllCircuitsOverlay(next);
    e.currentTarget.classList.toggle('is-active', next);
    e.currentTarget.setAttribute('aria-pressed', String(next));
    renderPathwaysDock();
  });

  document.getElementById('btn-compare-circuits')?.addEventListener('click', (e) => {
    circuitCompareMode = !circuitCompareMode;
    e.currentTarget.classList.toggle('is-active', circuitCompareMode);
    e.currentTarget.setAttribute('aria-pressed', String(circuitCompareMode));
    if (circuitCompareMode) {
      document.getElementById('btn-all-circuits')?.classList.remove('is-active');
      document.getElementById('btn-all-circuits')?.setAttribute('aria-pressed', 'false');
      announceSR('Compare mode ON — click two circuits to overlay them together.');
    }
  });

  // Reverse sync: clicking a 3D hop badge opens/scrolls the circuit inspector to that hop
  circuitEngine.onHopBadgeClick(async (circuitId, routeStep) => {
    await clinicalLayer.ensureLoaded();
    clinicalLayer.renderDetail('circuits', circuitId, { pushHash: false });
    document.getElementById('inspector-drawer')?.classList.remove('collapsed');
    appState.inspectorOpen = true;
    document.getElementById('btn-toggle-inspector')?.classList.add('active');
    setTimeout(() => {
      const hopEl = document.querySelector(`.pathway-hop[data-circuit-id="${circuitId}"][data-route-step="${routeStep}"]`);
      if (hopEl) {
        hopEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        hopEl.classList.add('is-active-hop');
        setTimeout(() => hopEl.classList.remove('is-active-hop'), 2000);
      }
    }, 60);
  });

  // Drug Class Filter Buttons inside Pharmacology Dock
  document.querySelectorAll('[data-drug-class]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      document.querySelectorAll('[data-drug-class]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      await clinicalLayer.ensureLoaded();
      clinicalLayer.setDrugClassFilter(btn.dataset.drugClass);
      const listEl = document.getElementById('drugs-strip');
      const q = document.getElementById('search-drugs')?.value || '';
      if (listEl) clinicalLayer.renderDockList('drugs', listEl, q);
    });
  });
  document.getElementById('btn-open-drug-compare-inline')?.addEventListener('click', () => {
    residentLab.openResidentLab('compare');
  });

  // Clinical & Disorder Dock Live Filters
  for (const layer of ['transmitters', 'syndromes', 'drugs']) {
    const inp = document.getElementById(`search-${layer}`);
    inp?.addEventListener(
      'input',
      debounce(() => {
        const listEl = document.getElementById(`${layer}-strip`);
        if (listEl) clinicalLayer.renderDockList(layer, listEl, inp.value);
      }, 120),
    );
  }
  const disInp = document.getElementById('search-disorders');
  disInp?.addEventListener(
    'input',
    debounce(() => {
      const listEl = document.getElementById('disorders-strip');
      if (listEl) disorderEngine.renderDisorderPicker(listEl, disInp.value);
    }, 120),
  );

  // View & Model Controls
  document.getElementById('slider-cortex')?.addEventListener('input', (e) => {
    const v = parseFloat(e.currentTarget.value);
    viewer.setCortexOpacity(v);
    const out = document.getElementById('val-cortex');
    if (out) out.textContent = `${Math.round(v * 100)}%`;
  });

  document.getElementById('slider-explode')?.addEventListener('input', (e) => {
    const v = parseFloat(e.currentTarget.value);
    viewer.setExplode(v);
    const out = document.getElementById('val-explode');
    if (out) out.textContent = `${Math.round(v * 100)}%`;
  });

  for (const h of ['both', 'left', 'right']) {
    document.getElementById(`hemi-${h}`)?.addEventListener('click', () => {
      for (const x of ['both', 'left', 'right']) {
        document.getElementById(`hemi-${x}`)?.classList.toggle('is-active', x === h);
      }
      viewer.setHemisphere(h);
    });
  }

  const lobeBtn = document.getElementById('btn-lobe-colors');
  const funcBtn = document.getElementById('btn-func-colors');
  const baBtn = document.getElementById('btn-broadmann-colors');
  const baDockBtn = document.getElementById('btn-dock-ba-mode');
  const baSearchInput = document.getElementById('search-brodmann');

  baSearchInput?.addEventListener(
    'input',
    debounce(() => {
      baBrowseQuery = baSearchInput.value || '';
      renderBrodmannBrowseList();
    }, 100),
  );

  function toggleBrodmannMode() {
    if (!viewer.hasBroadmannSupport?.()) {
      announceSR('Brodmann Areas mode is not available for the fallback or custom model.');
      syncBrodmannUi();
      return;
    }
    const next = !viewer.isBroadmannColorMode?.();
    activeBaGroup = null;
    viewer.clearHighlights();
    const enabled = viewer.setBrodmannColorMode(next);
    if (enabled) {
      lobeBtn?.classList.remove('is-active');
      funcBtn?.classList.remove('is-active');
    }
    functionalMap?.clearActiveState();
    functionalMap?.syncColorButton();
    functionalMap?.renderLegend();
    syncBrodmannUi();
    announceSR(enabled ? 'Brodmann Areas colour mode enabled. Hover any cortical gyrus to see its Brodmann card.' : 'Brodmann Areas colour mode turned off.');
  }

  lobeBtn?.addEventListener('click', () => {
    const next = !lobeBtn.classList.contains('is-active');
    lobeBtn.classList.toggle('is-active', next);
    if (next) {
      funcBtn?.classList.remove('is-active');
      activeBaGroup = null;
    }
    viewer.setLobeColorMode(next);
    functionalMap?.clearActiveState();
    functionalMap?.syncColorButton();
    functionalMap?.renderLegend();
    syncBrodmannUi();
  });
  funcBtn?.addEventListener('click', () => {
    const next = !funcBtn.classList.contains('is-active');
    funcBtn.classList.toggle('is-active', next);
    if (next) {
      lobeBtn?.classList.remove('is-active');
      activeBaGroup = null;
    }
    viewer.setFuncColorMode(next);
    functionalMap?.clearActiveState();
    functionalMap?.syncColorButton();
    functionalMap?.renderLegend();
    syncBrodmannUi();
  });
  baBtn?.addEventListener('click', toggleBrodmannMode);
  baDockBtn?.addEventListener('click', toggleBrodmannMode);
  syncBrodmannUi();

  document.getElementById('btn-autorotate')?.addEventListener('click', (e) => {
    const next = !e.currentTarget.classList.contains('is-active');
    e.currentTarget.classList.toggle('is-active', next);
    viewer.setAutoRotate(next);
  });

  document.getElementById('select-structure')?.addEventListener('change', (e) => {
    if (e.currentTarget.value) {
      viewer.selectById(e.currentTarget.value, { focus: true, isolate: false, pushHash: true });
    }
  });

  // Custom .glb File Upload & Drag-and-Drop
  async function handleGlbFile(file) {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      await viewer.loadCustomGlbBuffer(buf, file.name);
      announceSR(`Loaded custom 3D model ${file.name}`);
    } catch (err) {
      console.error('Custom GLB parse error:', err);
      announceSR('Failed to parse custom GLB file.');
    }
  }

  document.getElementById('input-glb')?.addEventListener('change', (e) => {
    handleGlbFile(e.currentTarget.files?.[0]);
  });

  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f && /\.glb$/i.test(f.name)) handleGlbFile(f);
  });

  wireTopSearch();
  wireGlobalStudySearch();
  wireModalsAndShortcuts();

  subscribeState((topic) => {
    if (topic === 'star') {
      if (['transmitters', 'syndromes', 'drugs'].includes(appState.dockTab)) {
        const listEl = document.getElementById(`${appState.dockTab}-strip`);
        const q = document.getElementById(`search-${appState.dockTab}`)?.value || '';
        if (listEl) clinicalLayer.renderDockList(appState.dockTab, listEl, q);
      } else if (appState.dockTab === 'disorders') {
        const listEl = document.getElementById('disorders-strip');
        const q = document.getElementById('search-disorders')?.value || '';
        if (listEl) disorderEngine.renderDisorderPicker(listEl, q);
      }
    }
    if (topic === 'chapter' || topic === 'all') renderStudyHub();
    if (topic === 'notes' || topic === 'all') refreshNotePins();
    if (topic === 'all') {
      sensoryExplorer?.renderStrip();
      renderPathwaysDock();
      sensoryExplorer?.refreshOverlay();
    }
  });

  // Load Primary 437-Mesh Draco Atlas, 3D Circuits, and Clinical Receptors in parallel
  await Promise.all([
    viewer.loadPrimaryAtlas((pct, msg) => {
      if (loaderFill) loaderFill.style.width = `${pct}%`;
      if (loaderMsg) loaderMsg.textContent = msg;
      if (loaderPct) loaderPct.textContent = `${pct}%`;
    }),
    circuitEngine.loadCircuits3D(),
    clinicalLayer.ensureLoaded(),
  ]);

  // In-brain walkthrough data + personal Resident Notes pinned inside the brain
  await sensoryExplorer.ensureLoaded();
  refreshNotePins();
  syncBrodmannUi();

  loaderEl?.classList.add('done');

  await switchDockTab('pathways');
  await applyCurrentHash();
  window.addEventListener('hashchange', applyCurrentHash);
}

init();
