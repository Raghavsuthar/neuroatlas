import {
  appState,
  escHtml,
  isStarred,
  setDeepHash,
  serializeCameraParam,
  announceSR,
  renderResidentNoteBoxHtml,
  bindResidentNoteInputs,
} from './state.js';
import { TRANSMITTER_COLORS } from './circuits.js';

const ASSET_BASE = import.meta.env?.BASE_URL || '/';
const CLINICAL_BASE = `${ASSET_BASE}data/clinical`;
const REGISTRY_BASE = `${ASSET_BASE}data/content/registries`;

const REGISTRY_ID_ALIAS = {
  divalproex: 'valproate',
};

function classifyDrugBucket(drugClass = '') {
  const c = drugClass.toLowerCase();
  if (c.includes('antipsychotic') || c.includes('muscarinic')) return 'antipsychotic';
  if (c.includes('ssri') || c.includes('snri') || c.includes('antidepressant') || c.includes('tricyclic') || c.includes('nmda') || c.includes('serotonin')) return 'antidepressant';
  if (c.includes('mood stabilizer') || c.includes('anticonvulsant') || c.includes('lithium')) return 'mood';
  if (c.includes('benzodiazepine') || c.includes('anxiolytic') || c.includes('antihistamine') || c.includes('beta blocker') || c.includes('alpha-1') || c.includes('sleep') || c.includes('hormone')) return 'anxiolytic';
  return 'adhd_other';
}

export function createClinicalLayer({
  viewer,
  circuitEngine,
  onNavigateDisorder,
  onOpenPrint,
  onCompareDrug,
  onOpenPathwayGuide,
  onWalkCircuit,
  onResumeWalkthrough,
  onClearOverlay,
  getActiveWalkthrough,
}) {
  let loaded = false;
  let loadingPromise = null;
  let drugClassFilter = 'all';

  const data = {
    circuits: [],
    transmitters: [],
    syndromes: [],
    drugs: [],
    spaceMap: {},
    regDrugs: new Map(),
    regReceptors: new Map(),
    regSources: new Map(),
  };

  async function ensureLoaded() {
    if (loaded) return data;
    if (loadingPromise) return loadingPromise;

    loadingPromise = (async () => {
      const [c, t, s, d, sm, rd, rr, rs] = await Promise.all([
        fetch(`${CLINICAL_BASE}/circuits.json`).then((r) => (r.ok ? r.json() : [])),
        fetch(`${CLINICAL_BASE}/transmitters.json`).then((r) => (r.ok ? r.json() : [])),
        fetch(`${CLINICAL_BASE}/syndromes.json`).then((r) => (r.ok ? r.json() : [])),
        fetch(`${CLINICAL_BASE}/drugs.json`).then((r) => (r.ok ? r.json() : [])),
        fetch(`${CLINICAL_BASE}/space-map.json`).then((r) => (r.ok ? r.json() : {})),
        fetch(`${REGISTRY_BASE}/drugs.json`).then((r) => (r.ok ? r.json() : { drugs: [] })),
        fetch(`${REGISTRY_BASE}/receptors.json`).then((r) => (r.ok ? r.json() : { receptors: [] })),
        fetch(`${REGISTRY_BASE}/sources.json`).then((r) => (r.ok ? r.json() : { sources: [] })),
      ]);

      data.circuits = c || [];
      data.transmitters = t || [];
      data.syndromes = s || [];
      data.spaceMap = sm || {};
      for (const x of rd.drugs || []) data.regDrugs.set(x.id, x);
      for (const x of rr.receptors || []) data.regReceptors.set(x.id, x);
      for (const x of rs.sources || []) data.regSources.set(x.id, x);

      // Merge clinical drugs + all 36 cited registry drugs without duplicating divalproex/valproate
      const mergedDrugs = [...(d || [])];
      const existingIds = new Set(mergedDrugs.map((x) => x.id));
      for (const reg of rd.drugs || []) {
        if (existingIds.has(reg.id)) continue;
        if (reg.id === 'valproate' && existingIds.has('divalproex')) continue;
        mergedDrugs.push({
          id: reg.id,
          genericName: reg.generic,
          drugClass: (reg.classes || []).join('; ') || 'Psychotropic',
          atcCode: reg.atc || 'N/A',
          summary: reg.mechanism?.[0]?.text || '',
          receptorTargets: [],
          commonSideEffects: (reg.adverseEffects || []).map((ae) => ae.effect),
          linkedCircuits: [],
          linkedSyndromes: [],
          fromCitedRegistry: true,
        });
      }
      mergedDrugs.sort((a, b) => (a.genericName || a.id).localeCompare(b.genericName || b.id));
      data.drugs = mergedDrugs;

      loaded = true;
      return data;
    })();

    return loadingPromise;
  }

  function getRegDrug(id) {
    return data.regDrugs.get(id) || data.regDrugs.get(REGISTRY_ID_ALIAS[id]) || null;
  }

  function findItem(layer, id) {
    if (layer === 'drugs' && id === 'valproate') {
      return (data.drugs || []).find((x) => x.id === 'valproate' || x.id === 'divalproex') || null;
    }
    const list = data[layer] || [];
    return list.find((x) => x.id === id) || null;
  }

  function labelFor(layer, id) {
    const item = findItem(layer, id);
    if (!item) return id;
    return item.genericName || item.name || id;
  }

  function getReceptorsForStructureLabel(label) {
    const lower = String(label || '').toLowerCase();
    if (!lower) return [];
    const matched = [];
    for (const rec of data.regReceptors.values()) {
      const hit = (rec.principalSites || []).some((ps) =>
        (ps.where?.atlasLabels || []).some((lbl) => lower === lbl.toLowerCase() || lower.includes(lbl.toLowerCase())),
      );
      if (hit) matched.push(rec);
    }
    return matched;
  }

  function resolveSourcesHtml(sourceIds = []) {
    if (!sourceIds || !sourceIds.length) return '';
    const items = sourceIds
      .map((sid) => {
        const src = data.regSources.get(sid);
        if (!src) return `<li>${escHtml(sid)}</li>`;
        return `<li><a href="${escHtml(src.url)}" target="_blank" rel="noopener noreferrer">${escHtml(src.title)}</a>${src.year ? ` (${escHtml(src.year)})` : ''}</li>`;
      })
      .join('');
    return `<details class="source-details"><summary>Sources (${sourceIds.length})</summary><ul class="source-list">${items}</ul></details>`;
  }

  function evBadge(level) {
    const lv = level || 'unsourced';
    return `<span class="badge ev-${escHtml(lv)}">${escHtml(lv)}</span>`;
  }

  function renderCrossChips(ids = [], targetLayer) {
    if (!ids || !ids.length) return '<span class="inspector-prose">Not available</span>';
    return `<div class="chip-bar">${ids
      .map(
        (id) =>
          `<button type="button" class="link-chip" data-clin-nav="${escHtml(targetLayer)}:${escHtml(id)}">${escHtml(
            labelFor(targetLayer, id),
          )}</button>`,
      )
      .join('')}</div>`;
  }

  function showDrugSitesOn3D(drugId) {
    const clinDrug = findItem('drugs', drugId);
    const regDrug = getRegDrug(drugId);
    const labels = new Set();
    const markers = new Set();

    const receptorIds = new Set();
    if (regDrug?.receptorProfile) {
      for (const rp of regDrug.receptorProfile) receptorIds.add(rp.receptorId);
    }
    if (clinDrug?.receptorTargets && data.spaceMap.drugTargets) {
      for (const rt of clinDrug.receptorTargets) {
        const mapped = data.spaceMap.drugTargets[rt.target];
        if (mapped?.receptors) mapped.receptors.forEach((r) => receptorIds.add(r));
      }
    }

    for (const rid of receptorIds) {
      const rec = data.regReceptors.get(rid);
      if (!rec) continue;
      for (const site of rec.principalSites || []) {
        (site.where?.atlasLabels || []).forEach((l) => labels.add(l));
        if (site.where?.markerId) markers.add(site.where.markerId);
      }
    }

    if (labels.size || markers.size) {
      circuitEngine.activateCustomPathway({
        labels: [...labels],
        markerIds: [...markers],
        nodeRefs: [],
        colorHex: '#f59e0b',
        ghost: 0.08,
      });
      announceSR(`Highlighted ${labels.size} target receptor regions for ${clinDrug?.genericName || drugId}.`);
    } else if (clinDrug?.linkedCircuits?.length) {
      circuitEngine.activateCircuitById(clinDrug.linkedCircuits[0]);
    }
  }

  function showReceptorSitesOn3D(receptorId) {
    const rec = data.regReceptors.get(receptorId);
    if (!rec) return 0;
    const labels = [...new Set((rec.principalSites || []).flatMap((p) => p.where?.atlasLabels || []))];
    const markers = [...new Set((rec.principalSites || []).map((p) => p.where?.markerId).filter(Boolean))];
    circuitEngine.activateCustomPathway({ labels, markerIds: markers, nodeRefs: [], colorHex: '#f59e0b', ghost: 0.08 });
    announceSR(`Highlighted ${labels.length} anatomical sites for ${rec.name}.`);
    return labels.length;
  }

  function openSynapticZoom(receptorId, drugName = '') {
    const modal = document.getElementById('synapse-modal');
    const titleEl = document.getElementById('synapse-title');
    const bodyEl = document.getElementById('synapse-body');
    if (!modal || !titleEl || !bodyEl) return;

    const rec = data.regReceptors.get(receptorId);
    const recName = rec ? rec.name : receptorId || 'Synaptic Receptor Target';
    const family = rec?.family || 'Receptor / Transporter';
    const signalling = rec?.signalling?.text || 'Intracellular signalling cascade modulates postsynaptic excitability and plasticity.';
    const sites = (rec?.principalSites || []).flatMap((p) => p.where?.atlasLabels || []).slice(0, 4);

    // Find drugs acting on this receptor for rapid resident cross-reference
    const actingDrugs = [];
    for (const d of data.regDrugs.values()) {
      const rp = (d.receptorProfile || []).find((x) => x.receptorId === receptorId);
      if (rp) actingDrugs.push({ id: d.id, name: d.generic, action: rp.action, relevance: rp.relevance });
    }

    titleEl.textContent = drugName ? `${drugName} → ${recName}` : `${recName} — Synaptic Zoom`;
    bodyEl.innerHTML = `
      <svg viewBox="0 0 600 220" width="100%" role="img" aria-label="Conceptual synaptic schematic for ${escHtml(recName)}" style="background:#f6f1e8;border-radius:10px;border:1px solid rgba(120,99,75,0.28)">
        <defs>
          <marker id="synArrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#0f766e" />
          </marker>
        </defs>
        <rect x="20" y="24" width="122" height="172" rx="12" fill="#fcf9f3" stroke="#1d5b8a" stroke-width="1.5"/>
        <text x="81" y="50" text-anchor="middle" fill="#16466b" font-size="11" font-weight="700">1. Presynaptic</text>
        <circle cx="64" cy="96" r="11" fill="#0f766e" fill-opacity="0.22" stroke="#0f766e"/>
        <circle cx="98" cy="112" r="11" fill="#0f766e" fill-opacity="0.22" stroke="#0f766e"/>
        <circle cx="76" cy="140" r="11" fill="#0f766e" fill-opacity="0.22" stroke="#0f766e"/>
        <text x="81" y="176" text-anchor="middle" fill="#4a3f33" font-size="10">Vesicular release</text>

        <line x1="146" y1="110" x2="188" y2="110" stroke="#0f766e" stroke-width="2" marker-end="url(#synArrow)"/>

        <rect x="194" y="24" width="136" height="172" rx="12" fill="#fcf9f3" stroke="#b45309" stroke-width="1.5"/>
        <text x="262" y="50" text-anchor="middle" fill="#8f4207" font-size="11" font-weight="700">2. Receptor Target</text>
        <rect x="224" y="80" width="76" height="44" rx="8" fill="#b45309" fill-opacity="0.14" stroke="#b45309"/>
        <text x="262" y="106" text-anchor="middle" fill="#2b241d" font-size="11" font-weight="700">${escHtml(receptorId || 'Target')}</text>
        <text x="262" y="150" text-anchor="middle" fill="#4a3f33" font-size="10">${escHtml(family)}</text>
        <text x="262" y="174" text-anchor="middle" fill="#6c5e4e" font-size="9">${escHtml(drugName || 'Modulation site')}</text>

        <line x1="334" y1="110" x2="376" y2="110" stroke="#0f766e" stroke-width="2" marker-end="url(#synArrow)"/>

        <rect x="382" y="24" width="198" height="172" rx="12" fill="#fcf9f3" stroke="#0f766e" stroke-width="1.5"/>
        <text x="481" y="50" text-anchor="middle" fill="#0c5953" font-size="11" font-weight="700">3. Signalling &amp; Circuit</text>
        <foreignObject x="394" y="64" width="174" height="122">
          <div xmlns="http://www.w3.org/1999/xhtml" style="font-size:10.5px;color:#4a3f33;line-height:1.45;font-family:Plus Jakarta Sans,sans-serif">
            <div style="margin-bottom:6px">${escHtml(signalling.slice(0, 145))}${signalling.length > 145 ? '…' : ''}</div>
            <div style="color:#6c5e4e;font-size:9.5px">Atlas sites: ${escHtml(sites.join(', ') || 'See receptor card')}</div>
          </div>
        </foreignObject>
      </svg>
      <p class="inspector-prose">${escHtml(signalling)}</p>
      ${rec?.signalling ? `<div class="badge-row">${evBadge(rec.signalling.evidence)}</div>${resolveSourcesHtml(rec.signalling.sourceIds)}` : ''}
      ${
        actingDrugs.length
          ? `<div>
               <div class="section-label">Cited Drugs Acting on ${escHtml(receptorId)} (${actingDrugs.length})</div>
               <div class="chip-bar">${actingDrugs
                 .map(
                   (ad) =>
                     `<button type="button" class="link-chip" data-syn-drug-jump="${escHtml(ad.id)}">${escHtml(ad.name)} · ${escHtml(ad.action)}</button>`,
                 )
                 .join('')}</div>
             </div>`
          : ''
      }
      <div class="omitted-note">Conceptual teaching schematic — not to scale, not scan-derived, and not cell-resolved. Binding site occupancy does not equate directly to clinical efficacy or dosing.</div>
    `;
    modal.classList.add('open');

    bodyEl.querySelectorAll('[data-syn-drug-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        modal.classList.remove('open');
        renderDetail('drugs', btn.dataset.synDrugJump, { pushHash: true });
        document.getElementById('inspector-drawer')?.classList.remove('collapsed');
        appState.inspectorOpen = true;
      });
    });
  }

  function renderDetail(layer, id, { pushHash = true } = {}) {
    const item = findItem(layer, id);
    if (!item) return false;

    appState.inspectorMode = 'clinical';
    appState.activeClinical = { layer, id: item.id };

    if (pushHash) {
      const cam = serializeCameraParam(viewer.getCameraState());
      setDeepHash(`#c=${encodeURIComponent(layer)}:${encodeURIComponent(item.id)}${cam ? `&${cam}` : ''}`);
    }

    const kicker = document.getElementById('inspector-kicker');
    const title = document.getElementById('inspector-title');
    const body = document.getElementById('inspector-body');
    const starBtn = document.getElementById('btn-star-inspector');
    const printBtn = document.getElementById('btn-print-inspector');

    const starKey = `${layer}:${item.id}`;
    if (starBtn) {
      starBtn.hidden = false;
      starBtn.dataset.starKey = starKey;
      starBtn.classList.toggle('starred', isStarred(starKey));
    }
    if (printBtn) {
      printBtn.hidden = layer !== 'drugs' && layer !== 'syndromes';
      printBtn.onclick = () => onOpenPrint?.({ kind: layer, item, regDrug: getRegDrug(item.id) });
    }

    const isQuick = appState.depth === 'quick';
    const noteHtml = renderResidentNoteBoxHtml(starKey, item.genericName || item.name);

    if (layer === 'circuits') {
      const c3d = circuitEngine.getCircuits().find((c) => c.id === item.id);
      const activeWalk = getActiveWalkthrough?.();
      const isWalking = Boolean(activeWalk && activeWalk.kind === 'circuit' && activeWalk.id === item.id);
      const walkBannerHtml = isWalking
        ? `
        <div class="walk-return-banner is-current" role="note">
          <div class="walk-return-text">
            <span class="walk-return-kicker">In-brain walkthrough active</span>
            <strong>${escHtml(activeWalk.shortName || activeWalk.name)}</strong>
            <span class="walk-return-sub">Station ${activeWalk.activeStep + 1} of ${activeWalk.steps.length} is highlighted inside the brain — your sticky note stays pinned.</span>
          </div>
          <div class="walk-return-actions">
            <button type="button" class="link-chip primary-chip" data-clin-walk-resume>← Back to in-brain walkthrough</button>
          </div>
        </div>`
        : '';
      kicker.innerHTML = `<span>${escHtml(item.categoryLabel || 'Psychiatric Pathway')}</span><span aria-hidden="true">·</span><span>${escHtml(item.tierCode || 'Circuit')}</span>`;
      title.textContent = item.name;
      const omittedHtml = c3d?.omitted?.length
        ? `<div class="omitted-note"><strong>Omitted — not in source 3D model:</strong> ${escHtml(c3d.omitted.join('; '))}. Disclosed in text rather than approximated.</div>`
        : '';

      const edgePrefs = circuitEngine.getEdgePrefs?.() || {};
      const txLegendChips = edgePrefs.colorByTransmitter
        ? `<div class="edge-legend-tx">${['Glutamate', 'GABA', 'Dopamine', 'Serotonin', 'Norepinephrine', 'Acetylcholine']
            .map((tx) => `<span class="edge-tx-chip"><span class="edge-tx-dot" style="background:${escHtml(TRANSMITTER_COLORS[tx] || '#78716c')}"></span>${escHtml(tx)}</span>`)
            .join('')}</div>`
        : '';
      const edgeLegendHtml = c3d
        ? `
          <div class="circuit-edge-legend" role="note" aria-label="3D edge sign and transmitter legend">
            <div class="edge-legend-title">Edges in 3D</div>
            <div class="edge-legend-items">
              <span class="edge-legend-sample"><i class="edge-line is-exc"></i>Excitatory (+)</span>
              <span class="edge-legend-sample"><i class="edge-line is-inh"></i>Inhibitory (− stop ring)</span>
              <span class="edge-legend-sample"><i class="edge-line is-mod"></i>Modulatory / diffuse (~ dashed)</span>
              <span class="edge-legend-sample"><i class="edge-line is-unsp"></i>Direction unspecified</span>
            </div>
            ${txLegendChips}
            <p class="edge-legend-note">Schematic straight-line routes between centroids — not tractography; real fibres curve through white matter (see tract chips).</p>
          </div>`
        : '';

      const routeHtml = (item.route || []).length
        ? `
          <div class="inspector-section">
            <div class="section-label">Step-by-Step Signal Route (${item.route.length} Hops)</div>
            ${edgeLegendHtml}
            <ol class="pathway-route">
              ${item.route
                .map(
                  (hop) => `
                <li class="pathway-hop" data-route-step="${escHtml(hop.step)}" data-circuit-id="${escHtml(item.id)}" tabindex="0" title="Hover to pulse edge ${escHtml(hop.step)} · Click to focus in 3D">
                  <span class="hop-num">${escHtml(hop.step)}</span>
                  <div class="hop-body">
                    <div class="hop-head">
                      ${
                        hop.atlasLabel
                          ? `<button type="button" class="hop-link" data-jump-label="${escHtml(hop.atlasLabel)}" title="Jump to ${escHtml(hop.atlasLabel)} on 3D brain">${escHtml(hop.structure)} ↗</button>`
                          : `<span class="hop-title">${escHtml(hop.structure)}</span>`
                      }
                    </div>
                    <div class="hop-meta">${escHtml(hop.transmitter || '')}${hop.action ? ` · ${escHtml(hop.action)}` : ''}</div>
                    <p class="inspector-prose">${escHtml(hop.role || '')}</p>
                  </div>
                </li>`,
                )
                .join('')}
            </ol>
          </div>`
        : '';

      const statesHtml =
        item.hyperactivityEffect || item.hypoactivityEffect
          ? `
          <div class="inspector-section">
            <div class="section-label">Clinical States — Hyper vs Hypo Activity</div>
            <div class="state-grid">
              <div class="state-card state-hyper">
                <div class="state-card-head">▲ Hyperactive / Excess</div>
                <p class="inspector-prose">${escHtml(item.hyperactivityEffect || 'Not specified')}</p>
                ${c3d ? `<button type="button" class="link-chip amber-chip" data-pulse-seq="hyper" data-circuit-id="${escHtml(item.id)}" style="margin-top:6px">Show hyperactive route</button>` : ''}
              </div>
              <div class="state-card state-hypo">
                <div class="state-card-head">▼ Hypoactive / Blockade</div>
                <p class="inspector-prose">${escHtml(item.hypoactivityEffect || 'Not specified')}</p>
                ${c3d ? `<button type="button" class="link-chip" data-pulse-seq="hypo" data-circuit-id="${escHtml(item.id)}" style="margin-top:6px">Show hypoactive route</button>` : ''}
              </div>
            </div>
          </div>`
          : '';

      const tractsHtml = (item.majorTracts || []).length
        ? `
          <div class="inspector-section">
            <div class="section-label">White-Matter Carrier Tracts (Click for 3D)</div>
            <div class="chip-bar">
              ${item.majorTracts
                .map((tr) =>
                  tr.atlasLabel
                    ? `<button type="button" class="link-chip" data-jump-label="${escHtml(tr.atlasLabel)}">${escHtml(tr.name)} ↗</button>`
                    : `<span class="metric-key">${escHtml(tr.name)}</span>`,
                )
                .join('')}
            </div>
          </div>`
        : '';

      const drugMechsHtml = (item.drugMechanisms || []).length
        ? `
          <div class="inspector-section">
            <div class="section-label">How Medications Modulate This Pathway</div>
            <div class="pathway-drug-list">
              ${item.drugMechanisms
                .map(
                  (dm) => `
                <div class="claim-block">
                  <button type="button" class="link-chip primary-chip" data-clin-nav="drugs:${escHtml(dm.drugId)}" style="margin-bottom:5px">${escHtml(labelFor('drugs', dm.drugId))}</button>
                  <p class="inspector-prose">${escHtml(dm.mechanism)}</p>
                </div>`,
                )
                .join('')}
            </div>
          </div>`
        : '';

      const pearlsHtml =
        (item.clinicalPearls || []).length || item.mnemonic || item.differentialContrast
          ? `
          <div class="inspector-section">
            <div class="section-label">Resident High-Yield Pearls &amp; Memory Anchor</div>
            ${
              item.mnemonic
                ? `<div class="pathway-mnemonic"><strong>Memory Anchor:</strong> ${escHtml(item.mnemonic)}</div>`
                : ''
            }
            ${
              (item.clinicalPearls || []).length
                ? `<ul class="source-list" style="margin-top:8px">${item.clinicalPearls
                    .map((p) => `<li class="inspector-prose">• ${escHtml(p)}</li>`)
                    .join('')}</ul>`
                : ''
            }
            ${
              item.differentialContrast
                ? `<div class="pathway-contrast"><strong>Contrast:</strong> ${escHtml(item.differentialContrast)}</div>`
                : ''
            }
          </div>`
          : '';

      const vivaHtml = (item.vivaQuestions || []).length
        ? `
          <div class="inspector-section">
            <div class="section-label">Active-Recall Viva Check</div>
            <div class="pathway-viva-list">
              ${item.vivaQuestions
                .map(
                  (vq, idx) => `
                <details class="pathway-viva">
                  <summary><span class="viva-tag">Q${idx + 1}</span> ${escHtml(vq.q)}</summary>
                  <p class="inspector-prose viva-answer">${escHtml(vq.a)}</p>
                </details>`,
                )
                .join('')}
            </div>
          </div>`
        : '';

      body.innerHTML = `
        ${walkBannerHtml}
        <div class="inspector-section">
          <div class="chip-bar">
            ${c3d ? `<button type="button" class="link-chip primary-chip" id="btn-walk-circuit-3d">▶ Walk this circuit in the brain (sticky notes)</button>` : ''}
            ${c3d ? `<button type="button" class="link-chip" id="btn-show-circuit-3d">Whole-circuit overlay</button>` : ''}
            <button type="button" class="link-chip" id="btn-clear-3d-hl">Reset Overlay</button>
            <button type="button" class="link-chip amber-chip" id="btn-open-all-pathways">All 19 Pathways Guide ↗</button>
          </div>
          ${item.originToTarget ? `<div class="pathway-flow-strip">${escHtml(item.originToTarget)}</div>` : ''}
          ${item.primaryTransmitter ? `<div class="metric-key" style="margin-top:6px">Primary Signals: <strong style="color:var(--text-primary)">${escHtml(item.primaryTransmitter)}</strong></div>` : ''}
          ${omittedHtml}
        </div>
        <div class="inspector-section">
          <div class="section-label">Core Function &amp; Overview</div>
          <p class="inspector-prose">${escHtml(item.function)}</p>
          ${!isQuick ? `<p class="inspector-prose" style="margin-top:8px">${escHtml(item.description)}</p>` : ''}
        </div>
        ${routeHtml}
        ${statesHtml}
        ${tractsHtml}
        ${!isQuick ? drugMechsHtml : ''}
        ${!isQuick ? pearlsHtml : ''}
        ${!isQuick ? vivaHtml : ''}
        <div class="inspector-section">
          <div class="section-label">Member Brain Structures</div>
          <div class="chip-bar">
            ${(item.brainStructures || [])
              .map((s) => `<button type="button" class="link-chip" data-jump-label="${escHtml(s)}">${escHtml(s)}</button>`)
              .join('')}
          </div>
        </div>
        <div class="inspector-section">
          <div class="section-label">Linked Transmitters</div>
          ${renderCrossChips(item.linkedTransmitters, 'transmitters')}
        </div>
        <div class="inspector-section">
          <div class="section-label">Linked Syndromes</div>
          ${renderCrossChips(item.linkedSyndromes, 'syndromes')}
        </div>
        <div class="inspector-section">
          <div class="section-label">Linked Psychotropics</div>
          ${renderCrossChips(item.linkedDrugs, 'drugs')}
        </div>
        ${(item.sourceIds || []).length ? `<div class="inspector-section">${resolveSourcesHtml(item.sourceIds)}</div>` : ''}
        ${noteHtml}
      `;

      const clearOverlay = () => {
        if (onClearOverlay) onClearOverlay();
        else circuitEngine.clearCircuit();
      };
      document.getElementById('btn-walk-circuit-3d')?.addEventListener('click', () => {
        if (onWalkCircuit) onWalkCircuit(item.id);
        else circuitEngine.activateCircuitById(item.id);
      });
      document.getElementById('btn-show-circuit-3d')?.addEventListener('click', () => {
        clearOverlay();
        circuitEngine.activateCircuitById(item.id);
        renderDetail('circuits', item.id, { pushHash: false });
      });
      document.getElementById('btn-clear-3d-hl')?.addEventListener('click', () => {
        clearOverlay();
        renderDetail('circuits', item.id, { pushHash: false });
      });
      document.getElementById('btn-open-all-pathways')?.addEventListener('click', () => onOpenPathwayGuide?.(item.id));
      body.querySelectorAll('[data-clin-walk-resume]').forEach((btn) => {
        btn.addEventListener('click', () => onResumeWalkthrough?.());
      });
      body.querySelectorAll('.pathway-hop[data-route-step]').forEach((li) => {
        const cid = li.dataset.circuitId;
        const step = Number(li.dataset.routeStep);
        const flashHop = () => {
          body.querySelectorAll('.pathway-hop.is-active-hop').forEach((el) => el.classList.remove('is-active-hop'));
          li.classList.add('is-active-hop');
          setTimeout(() => li.classList.remove('is-active-hop'), 2000);
        };
        li.addEventListener('mouseenter', () => {
          if (c3d) circuitEngine.pulseEdge?.(cid, step);
        });
        li.addEventListener('focus', () => {
          if (c3d) circuitEngine.pulseEdge?.(cid, step);
        });
        li.addEventListener('click', (ev) => {
          flashHop();
          if (ev.target.closest?.('button')) return;
          if (c3d) circuitEngine.focusEdge?.(cid, step);
        });
      });
      body.querySelectorAll('[data-pulse-seq]').forEach((btn) => {
        btn.addEventListener('click', () => {
          circuitEngine.pulseEdgeSequence?.(btn.dataset.circuitId, btn.dataset.pulseSeq);
          const playBtn = document.getElementById('btn-circuit-play');
          if (playBtn) playBtn.textContent = 'Pause Pulse';
        });
      });
    } else if (layer === 'transmitters') {
      kicker.innerHTML = `<span>Neurotransmitter System</span><span aria-hidden="true">·</span><span>${escHtml(item.symbol || '')}</span>`;
      title.textContent = item.name;
      const subtypesMap = (data.spaceMap.subtypeReceptors || {})[item.id] || {};
      const subtypesHtml = (item.receptorSubtypes || [])
        .map((st) => {
          const mapInfo = subtypesMap[st.name];
          const recId = mapInfo?.receptors?.[0] || null;
          return `
            <div class="claim-block">
              <div class="claim-title">${escHtml(st.name)} <span class="metric-key">· ${escHtml(st.mechanism)}</span></div>
              <p class="inspector-prose">${escHtml(st.primaryFunction)}</p>
              ${!isQuick ? `<p class="metric-key" style="margin-top:4px">Sites: ${escHtml(st.brainLocations)}</p>` : ''}
              <div class="chip-bar">
                ${recId ? `<button type="button" class="link-chip primary-chip" data-show-receptor="${escHtml(recId)}">Show 3D sites</button>` : ''}
                ${recId ? `<button type="button" class="link-chip" data-synapse-rec="${escHtml(recId)}">Synaptic Zoom</button>` : ''}
              </div>
            </div>
          `;
        })
        .join('');

      body.innerHTML = `
        <div class="inspector-section">
          <div class="section-label">Overview</div>
          <p class="inspector-prose">${escHtml(item.description)}</p>
        </div>
        <div class="inspector-section">
          <div class="section-label">Receptor Subtypes</div>
          ${subtypesHtml}
        </div>
        <div class="inspector-section">
          <div class="section-label">Major Pathways</div>
          <ul class="source-list">${(item.majorPathways || []).map((p) => `<li class="inspector-prose">• ${escHtml(p)}</li>`).join('')}</ul>
        </div>
        <div class="inspector-section">
          <div class="section-label">Linked Circuits</div>
          ${renderCrossChips(item.linkedCircuits, 'circuits')}
        </div>
        <div class="inspector-section">
          <div class="section-label">Linked Drugs</div>
          ${renderCrossChips(item.linkedDrugs, 'drugs')}
        </div>
        ${noteHtml}
      `;
    } else if (layer === 'syndromes') {
      kicker.innerHTML = `<span>${escHtml(item.category || 'Clinical Syndrome')}</span><span aria-hidden="true">·</span><span>ICD-11 ${escHtml(item.icd11Code || 'N/A')}</span>`;
      title.textContent = item.name;
      const disorderMap = {
        mdd: 'mdd',
        bipolar1: 'bipolar-1',
        schizophrenia: 'schizophrenia',
        gad: 'gad',
        panic_disorder: 'panic',
        ocd: 'ocd',
        ptsd: 'ptsd',
        adhd: 'adhd',
        social_anxiety: 'sad',
        parkinsonism: 'parkinsons-disease',
        insomnia: 'insomnia-sleep-disorders',
        aud: 'alcohol-use-disorder',
        bpd: 'borderline-personality-disorder',
      };
      const deepDisorderId = item.linkedDisorderId || disorderMap[item.id] || null;
      const sourcesHtml = (item.sources || [])
        .map((s) => `<li><a href="${escHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escHtml(s.name)}</a></li>`)
        .join('');

      body.innerHTML = `
        <div class="inspector-section">
          <div class="metric-row">
            <div class="metric-cell"><span class="metric-key">ICD-11</span><span class="metric-val">${escHtml(item.icd11Code || 'Not available')}</span></div>
            <div class="metric-cell"><span class="metric-key">DSM-5-TR</span><span class="metric-val">${escHtml(item.dsm5Code || 'Not available')}</span></div>
          </div>
          <div class="chip-bar" style="margin-top:10px">
            ${deepDisorderId ? `<button type="button" class="link-chip primary-chip" id="btn-open-full-disorder">Open Full Disorder Module &amp; Quiz</button>` : ''}
            ${item.linkedCircuits?.length ? `<button type="button" class="link-chip" id="btn-show-syn-circuit">Highlight Primary Circuit</button>` : ''}
          </div>
        </div>
        <div class="inspector-section">
          <div class="section-label">Clinical Summary</div>
          <p class="inspector-prose">${escHtml(item.summary || item.clinicalDefinition)}</p>
        </div>
        <div class="inspector-section">
          <div class="section-label">Primary Pathophysiological Hallmark</div>
          <p class="inspector-prose">${escHtml(item.primaryPathophysiologicalHallmark)}</p>
        </div>
        <div class="inspector-section">
          <div class="section-label">Linked Circuits</div>
          ${renderCrossChips(item.linkedCircuits, 'circuits')}
        </div>
        <div class="inspector-section">
          <div class="section-label">Linked Transmitters</div>
          ${renderCrossChips(item.linkedTransmitters, 'transmitters')}
        </div>
        <div class="inspector-section">
          <div class="section-label">Linked Psychotropics</div>
          ${renderCrossChips(item.linkedDrugs, 'drugs')}
        </div>
        ${sourcesHtml ? `<div class="inspector-section"><div class="section-label">Further Reading</div><ul class="source-list">${sourcesHtml}</ul></div>` : ''}
        ${noteHtml}
      `;

      document.getElementById('btn-open-full-disorder')?.addEventListener('click', () => onNavigateDisorder?.(deepDisorderId));
      document.getElementById('btn-show-syn-circuit')?.addEventListener('click', () => {
        if (item.linkedCircuits?.[0]) circuitEngine.activateCircuitById(item.linkedCircuits[0]);
      });
    } else if (layer === 'drugs') {
      const reg = getRegDrug(item.id);
      const brandLine = reg?.brand?.length ? ` · Brand: ${reg.brand.join(', ')}` : '';
      kicker.innerHTML = `<span>${escHtml(item.drugClass || reg?.classes?.[0] || 'Psychotropic')}</span><span aria-hidden="true">·</span><span>ATC ${escHtml(item.atcCode || reg?.atc || 'N/A')}${escHtml(brandLine)}</span>`;
      title.textContent = item.genericName || reg?.generic || item.id;

      // Cite-only receptor profile: NEVER show Ki values without a kiSourceId!
      // Clinical Ki rows are PDSP-cited via kiSourceId and mapped onto registry
      // receptor profiles through space-map drugTargets when both exist.
      const kiByReceptor = new Map();
      for (const rt of item.receptorTargets || []) {
        if (rt.kiNm === undefined || rt.kiNm === null || !rt.kiSourceId) continue;
        const mapped = (data.spaceMap.drugTargets || {})[rt.target];
        for (const recId of mapped?.receptors || []) {
          if (!kiByReceptor.has(recId)) {
            kiByReceptor.set(recId, { kiNm: rt.kiNm, sourceId: rt.kiSourceId, target: rt.target });
          }
        }
      }
      let receptorProfileHtml = '';
      if (reg?.receptorProfile?.length) {
        receptorProfileHtml = reg.receptorProfile
          .map((rp) => {
            const rec = data.regReceptors.get(rp.receptorId);
            const ownKi = rp.kiNm !== undefined && rp.kiNm !== null && rp.kiSourceId;
            const mappedKi = !ownKi ? kiByReceptor.get(rp.receptorId) : null;
            const kiSourceIds = ownKi ? [rp.kiSourceId] : mappedKi ? [mappedKi.sourceId] : [];
            const kiDisplay = ownKi
              ? `Ki: ${escHtml(rp.kiNm)} nM`
              : mappedKi
                ? `Ki: ${escHtml(mappedKi.kiNm)} nM`
                : 'Ki: Not available (cite-only)';
            const relLabel = rp.relevance ? ` · Role: ${rp.relevance}` : '';
            return `
              <div class="claim-block">
                <div class="claim-title">${escHtml(rec?.name || rp.receptorId)} <span class="metric-key">· ${escHtml(rp.action)}${escHtml(relLabel)} · ${kiDisplay}</span></div>
                ${resolveSourcesHtml(kiSourceIds)}
                <p class="inspector-prose">${escHtml(rp.effect?.text || '')}</p>
                <div class="badge-row">${evBadge(rp.effect?.evidence)}</div>
                ${resolveSourcesHtml(rp.effect?.sourceIds || [])}
                <div class="chip-bar">
                  <button type="button" class="link-chip" data-show-receptor="${escHtml(rp.receptorId)}">3D Sites</button>
                  <button type="button" class="link-chip" data-synapse-rec="${escHtml(rp.receptorId)}" data-synapse-drug="${escHtml(item.genericName)}">Synaptic Zoom</button>
                </div>
              </div>
            `;
          })
          .join('');
      } else {
        receptorProfileHtml = (item.receptorTargets || [])
          .map((rt) => {
            const mapped = (data.spaceMap.drugTargets || {})[rt.target];
            const recId = mapped?.receptors?.[0] || null;
            const hasKi = rt.kiSourceId && rt.kiNm !== undefined && rt.kiNm !== null;
            const kiText = hasKi
              ? `Ki: ${escHtml(rt.kiNm)} nM`
              : `Affinity: ${escHtml(rt.affinityRating || 'Not available')} · Ki: Not available (unsourced)`;
            return `
              <div class="claim-block">
                <div class="claim-title">${escHtml(rt.target)} <span class="metric-key">· ${escHtml(rt.action)}</span></div>
                <p class="metric-key">${kiText}</p>
                ${hasKi ? resolveSourcesHtml([rt.kiSourceId]) : ''}
                <p class="inspector-prose" style="margin-top:4px">${escHtml(rt.clinicalRelevance || '')}</p>
                ${recId ? `<div class="chip-bar"><button type="button" class="link-chip" data-synapse-rec="${escHtml(recId)}" data-synapse-drug="${escHtml(item.genericName)}">Synaptic Zoom</button></div>` : ''}
              </div>
            `;
          })
          .join('');
      }

      const mechanismHtml = reg?.mechanism?.length
        ? reg.mechanism
            .map(
              (m) => `
                <p class="inspector-prose">${escHtml(m.text)}</p>
                <div class="badge-row">${evBadge(m.evidence)}</div>
                ${resolveSourcesHtml(m.sourceIds)}
              `,
            )
            .join('')
        : `<p class="inspector-prose">${escHtml(item.summary || 'Not available')}</p>`;

      const occupancyHtml = reg?.occupancy?.claim
        ? `<div class="inspector-section">
             <div class="section-label">Receptor Occupancy Pearl (${escHtml(reg.occupancy.receptorId || 'Target')})</div>
             <p class="inspector-prose">${escHtml(reg.occupancy.claim.text)}</p>
             <div class="badge-row">${evBadge(reg.occupancy.claim.evidence)}</div>
             ${resolveSourcesHtml(reg.occupancy.claim.sourceIds || [])}
           </div>`
        : '';

      const doseText = reg?.doseRange?.sourceId
        ? `${escHtml(reg.doseRange.text || reg.doseRange.typical || 'See cited guideline')} ${resolveSourcesHtml([reg.doseRange.sourceId])}`
        : '<span class="inspector-prose">Numeric dose ranges require a verified prescribing guideline source (consult IPS CPG / BNF / CDSCO label).</span>';

      // Properly unpack monitoring object ({ text, evidence, sourceIds }) or plain string
      let monitoringHtml = '';
      if (reg?.monitoring) {
        if (typeof reg.monitoring === 'object') {
          monitoringHtml = `
            <div style="margin-top:10px">
              <div class="metric-key" style="margin-bottom:3px">Clinical Monitoring Checklist</div>
              <p class="inspector-prose">${escHtml(reg.monitoring.text || '')}</p>
              <div class="badge-row">${evBadge(reg.monitoring.evidence)}</div>
              ${resolveSourcesHtml(reg.monitoring.sourceIds || [])}
            </div>
          `;
        } else {
          monitoringHtml = `<p class="inspector-prose" style="margin-top:8px"><strong>Monitoring:</strong> ${escHtml(reg.monitoring)}</p>`;
        }
      }

      const adverseHtml = reg?.adverseEffects?.length
        ? reg.adverseEffects
            .map(
              (ae) => `
                <div class="claim-block">
                  <div class="claim-title">${escHtml(ae.effect)}${ae.receptorIds?.length ? ` <span class="metric-key">· ${escHtml(ae.receptorIds.join(', '))}</span>` : ''}</div>
                  <p class="inspector-prose">${escHtml(ae.mechanism?.text || '')}</p>
                  <div class="badge-row">${evBadge(ae.mechanism?.evidence)}</div>
                  ${resolveSourcesHtml(ae.mechanism?.sourceIds || [])}
                </div>
              `,
            )
            .join('')
        : `<ul class="source-list">${(item.commonSideEffects || []).map((se) => `<li class="inspector-prose">• ${escHtml(se)}</li>`).join('')}</ul>`;

      const sourcesHtml = (item.sources || [])
        .map((s) => `<li><a href="${escHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escHtml(s.name)}</a></li>`)
        .join('');

      body.innerHTML = `
        <div class="inspector-section">
          <div class="chip-bar">
            <button type="button" class="link-chip primary-chip" id="btn-show-drug-3d">Show Target Sites on 3D Brain</button>
            <button type="button" class="link-chip" id="btn-compare-this-drug">Compare Side-by-Side</button>
            <button type="button" class="link-chip" id="btn-clear-3d-hl">Reset 3D overlay</button>
          </div>
          <p class="metric-key" style="margin-top:6px">Target-site overlay shows receptor binding locations only (not a map of efficacy or dosing).</p>
        </div>
        <div class="inspector-section">
          <div class="section-label">Mechanism &amp; Summary</div>
          ${mechanismHtml}
        </div>
        ${occupancyHtml}
        <div class="inspector-section">
          <div class="section-label">Receptor Profile (Cite-Only)</div>
          ${receptorProfileHtml || '<p class="inspector-prose">Not available</p>'}
        </div>
        ${
          !isQuick
            ? `<div class="inspector-section">
                 <div class="section-label">Dosing &amp; Monitoring Reference</div>
                 ${doseText}
                 ${monitoringHtml}
                 ${reg?.indiaNotes ? `<p class="inspector-prose" style="margin-top:8px"><strong>India / IPS Context:</strong> ${escHtml(reg.indiaNotes)}</p>` : ''}
               </div>`
            : ''
        }
        <div class="inspector-section">
          <div class="section-label">Key Adverse Effects &amp; Receptor Mechanisms</div>
          ${adverseHtml}
          ${item.blackBoxWarnings?.length ? `<div class="omitted-note"><strong>Boxed Warning:</strong> ${escHtml(item.blackBoxWarnings.join(' '))}</div>` : ''}
        </div>
        ${item.clinicalPearls ? `<div class="inspector-section"><div class="section-label">Clinical Pearl</div><p class="inspector-prose">${escHtml(item.clinicalPearls)}</p></div>` : ''}
        ${
          item.linkedSyndromes?.length
            ? `<div class="inspector-section"><div class="section-label">Linked Syndromes</div>${renderCrossChips(item.linkedSyndromes, 'syndromes')}</div>`
            : ''
        }
        ${
          item.linkedCircuits?.length
            ? `<div class="inspector-section"><div class="section-label">Linked Circuits</div>${renderCrossChips(item.linkedCircuits, 'circuits')}</div>`
            : ''
        }
        ${sourcesHtml ? `<div class="inspector-section"><div class="section-label">Further Reading</div><ul class="source-list">${sourcesHtml}</ul></div>` : ''}
        ${noteHtml}
      `;

      document.getElementById('btn-show-drug-3d')?.addEventListener('click', () => showDrugSitesOn3D(item.id));
      document.getElementById('btn-compare-this-drug')?.addEventListener('click', () => onCompareDrug?.(item.id));
      document.getElementById('btn-clear-3d-hl')?.addEventListener('click', () => circuitEngine.clearCircuit());
    }

    bindResidentNoteInputs(body);

    // Wire cross-navigation chips inside inspector
    body.querySelectorAll('[data-clin-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [targetLayer, targetId] = btn.dataset.clinNav.split(':');
        renderDetail(targetLayer, targetId, { pushHash: true });
      });
    });

    body.querySelectorAll('[data-jump-label]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lbl = btn.dataset.jumpLabel;
        const hits = viewer.findMeshesByLabels([lbl]);
        if (hits.length) {
          viewer.selectMesh(hits[0], { focus: true, pushHash: true });
        } else {
          announceSR(`${lbl} is not segmented as an individual mesh in this model.`);
        }
      });
    });

    body.querySelectorAll('[data-show-receptor]').forEach((btn) => {
      btn.addEventListener('click', () => {
        showReceptorSitesOn3D(btn.dataset.showReceptor);
      });
    });

    body.querySelectorAll('[data-synapse-rec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openSynapticZoom(btn.dataset.synapseRec, btn.dataset.synapseDrug || '');
      });
    });

    return true;
  }

  function setDrugClassFilter(bucket) {
    drugClassFilter = bucket || 'all';
  }

  function renderDockList(layer, containerEl, filterQuery = '') {
    const q = filterQuery.trim().toLowerCase();
    const list = (data[layer] || []).filter((item) => {
      if (layer === 'drugs' && drugClassFilter !== 'all') {
        if (classifyDrugBucket(item.drugClass) !== drugClassFilter) return false;
      }
      if (!q) return true;
      const hay = `${item.name || ''} ${item.genericName || ''} ${item.drugClass || ''} ${item.category || ''} ${item.symbol || ''}`.toLowerCase();
      return hay.includes(q);
    });

    containerEl.innerHTML = '';
    if (!list.length) {
      containerEl.innerHTML = '<span class="metric-key" style="padding:6px">No matching entries.</span>';
      return;
    }

    for (const item of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isSelected = appState.activeClinical?.layer === layer && appState.activeClinical?.id === item.id;
      btn.className = `ctrl-btn${isSelected ? ' is-active' : ''}`;
      const label = item.genericName || item.name;
      const starMark = isStarred(`${layer}:${item.id}`) ? '★ ' : '';
      btn.textContent = `${starMark}${label}`;
      btn.addEventListener('click', () => {
        renderDetail(layer, item.id, { pushHash: true });
        document.getElementById('inspector-drawer')?.classList.remove('collapsed');
        appState.inspectorOpen = true;
        document.getElementById('btn-toggle-inspector')?.classList.add('active');
        if (layer === 'circuits') {
          circuitEngine.activateCircuitById(item.id);
        }
        renderDockList(layer, containerEl, filterQuery);
      });
      containerEl.appendChild(btn);
    }
  }

  return {
    ensureLoaded,
    getData: () => data,
    getRegDrug,
    getReceptorsForStructureLabel,
    renderDetail,
    renderDockList,
    setDrugClassFilter,
    openSynapticZoom,
    showDrugSitesOn3D,
    showReceptorSitesOn3D,
  };
}
