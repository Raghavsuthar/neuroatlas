import {
  appState,
  escHtml,
  isStarred,
  recordQuizAnswer,
  clearQuizProgress,
  clearMissedQuizAnswers,
  setDeepHash,
  serializeCameraParam,
  announceSR,
  renderResidentNoteBoxHtml,
  bindResidentNoteInputs,
  recordLastDisorder,
} from './state.js';

const CONTENT_BASE = `${import.meta.env?.BASE_URL || '/'}data/content`;

const DISORDER_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'psychopathology', label: 'Psychopathology' },
  { id: 'neurocircuitry', label: 'Neurocircuitry' },
  { id: 'neurochemistry', label: 'Neurochemistry' },
  { id: 'genetics', label: 'Genetics' },
  { id: 'treatment', label: 'Treatment' },
  { id: 'differentials', label: 'Differentials' },
  { id: 'evidence', label: 'Evidence' },
  { id: 'quiz', label: 'Quiz' },
  { id: 'tour', label: 'Tour' },
];

export function createDisorderEngine({ viewer, circuitEngine, clinicalLayer, onOpenPrint }) {
  let indexLoaded = false;
  let disorderIndex = [];
  let registriesLoaded = false;
  const registries = {
    sources: new Map(),
    receptors: new Map(),
    genes: new Map(),
    drugs: new Map(),
    treatments: new Map(),
  };
  const disorderCache = new Map();

  let currentDisorder = null;
  let currentTab = 'overview';
  let quizFilterWrong = false;
  let tourIndex = -1;

  async function ensureIndex() {
    if (indexLoaded) return disorderIndex;
    const r = await fetch(`${CONTENT_BASE}/index.json`);
    const json = r.ok ? await r.json() : { disorders: [] };
    disorderIndex = json.disorders || [];
    indexLoaded = true;
    return disorderIndex;
  }

  async function ensureRegistries() {
    if (registriesLoaded) return registries;
    const [src, rec, gen, drg, trt] = await Promise.all([
      fetch(`${CONTENT_BASE}/registries/sources.json`).then((r) => (r.ok ? r.json() : { sources: [] })),
      fetch(`${CONTENT_BASE}/registries/receptors.json`).then((r) => (r.ok ? r.json() : { receptors: [] })),
      fetch(`${CONTENT_BASE}/registries/genes.json`).then((r) => (r.ok ? r.json() : { genes: [] })),
      fetch(`${CONTENT_BASE}/registries/drugs.json`).then((r) => (r.ok ? r.json() : { drugs: [] })),
      fetch(`${CONTENT_BASE}/registries/treatments.json`).then((r) => (r.ok ? r.json() : { treatments: [] })),
    ]);
    for (const s of src.sources || []) registries.sources.set(s.id, s);
    for (const r of rec.receptors || []) registries.receptors.set(r.id, r);
    for (const g of gen.genes || []) registries.genes.set(g.symbol, g);
    for (const d of drg.drugs || []) registries.drugs.set(d.id, d);
    for (const t of trt.treatments || []) registries.treatments.set(t.id, t);
    registriesLoaded = true;
    return registries;
  }

  async function loadDisorderData(id) {
    await ensureRegistries();
    if (disorderCache.has(id)) return disorderCache.get(id);
    const r = await fetch(`${CONTENT_BASE}/disorders/${encodeURIComponent(id)}.json`);
    if (!r.ok) throw new Error(`Disorder ${id} not found`);
    const d = await r.json();
    disorderCache.set(id, d);
    return d;
  }

  function evBadge(level) {
    const lv = level || 'unsourced';
    return `<span class="badge ev-${escHtml(lv)}">${escHtml(lv)}</span>`;
  }

  function precBadge(precision) {
    if (!precision) return '';
    return `<span class="badge prec-${escHtml(precision)}">${escHtml(precision)}</span>`;
  }

  function sourcesDetailsHtml(sourceIds = []) {
    if (!sourceIds || !sourceIds.length) return '';
    const rows = sourceIds
      .map((sid) => {
        const s = registries.sources.get(sid);
        if (!s) return `<li>${escHtml(sid)}</li>`;
        return `<li><a href="${escHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escHtml(s.title)}</a>${s.year ? ` (${escHtml(s.year)})` : ''}</li>`;
      })
      .join('');
    return `<details class="source-details"><summary>Sources (${sourceIds.length})</summary><ul class="source-list">${rows}</ul></details>`;
  }

  function claimHtml(claim) {
    if (!claim) return '';
    const isQuick = appState.depth === 'quick';
    const text = isQuick ? String(claim.text || '').split(/(?<=[.!?])\s+/)[0] : claim.text;
    return `
      <p class="inspector-prose">${escHtml(text)}</p>
      <div class="badge-row">
        ${evBadge(claim.evidence)}
        ${claim.lastReviewed ? `<span class="metric-key">Reviewed ${escHtml(claim.lastReviewed)}</span>` : ''}
      </div>
      ${sourcesDetailsHtml(claim.sourceIds)}
    `;
  }

  function atlasRefChips(ref) {
    if (!ref) return '';
    const labels = (ref.atlasLabels || [])
      .map((l) => `<button type="button" class="link-chip" data-atlas-lbl="${escHtml(l)}">${escHtml(l)}</button>`)
      .join('');
    const marker = ref.markerId ? `<span class="badge prec-schematic">schematic marker: ${escHtml(ref.markerId)}</span>` : '';
    return `<div class="badge-row">${precBadge(ref.precision)}${marker}</div><div class="chip-bar">${labels}</div>`;
  }

  /* =======================================================================
     3D LENSES (FINDINGS / CIRCUIT / CHEMISTRY / TREATMENT / GENE)
     ======================================================================= */

  function applyLens(rawLens, targetId = null, { pushHash = true } = {}) {
    if (!currentDisorder) return;
    const lensAlias = { brainFindings: 'findings', circuits: 'circuit', neurochemistry: 'chemistry', treatments: 'treatment', genetics: 'gene' };
    const lens = lensAlias[rawLens] || rawLens;
    appState.activeLens = lens;
    appState.activeLensTarget = targetId;

    const d = currentDisorder;
    const labels = new Set();
    const markers = new Set();
    const nodeRefs = [];
    let colorHex = '#14b8a6';

    if (lens === 'findings') {
      colorHex = '#f59e0b';
      const list = targetId ? (d.brainFindings || []).filter((f) => f.id === targetId) : d.brainFindings || [];
      for (const f of list) {
        (f.where?.atlasLabels || []).forEach((l) => labels.add(l));
        if (f.where?.markerId) markers.add(f.where.markerId);
      }
    } else if (lens === 'circuit') {
      colorHex = '#14b8a6';
      const list = targetId ? (d.circuits || []).filter((c) => c.id === targetId) : (d.circuits || []).slice(0, 1);
      for (const c of list) {
        for (const n of c.nodes || []) {
          (n.atlasLabels || []).forEach((l) => labels.add(l));
          if (n.markerId) markers.add(n.markerId);
          nodeRefs.push(n);
        }
      }
    } else if (lens === 'chemistry') {
      colorHex = '#38bdf8';
      const list = targetId
        ? (d.neurochemistry || []).filter((n) => (n.transmitter || '').toLowerCase() === targetId.toLowerCase())
        : d.neurochemistry || [];
      for (const n of list) {
        for (const w of n.where || []) {
          (w.atlasLabels || []).forEach((l) => labels.add(l));
          if (w.markerId) markers.add(w.markerId);
        }
      }
    } else if (lens === 'treatment') {
      colorHex = '#a78bfa';
      const tIds = targetId ? [targetId] : d.treatments || [];
      for (const tid of tIds) {
        const t = registries.treatments.get(tid);
        if (!t) continue;
        if (t.neuromodulation?.target) {
          (t.neuromodulation.target.atlasLabels || []).forEach((l) => labels.add(l));
        }
        if (t.drugId) {
          const dr = registries.drugs.get(t.drugId);
          for (const rp of dr?.receptorProfile || []) {
            const rec = registries.receptors.get(rp.receptorId);
            for (const ps of rec?.principalSites || []) {
              (ps.where?.atlasLabels || []).forEach((l) => labels.add(l));
              if (ps.where?.markerId) markers.add(ps.where.markerId);
            }
          }
        }
      }
    } else if (lens === 'gene') {
      colorHex = '#2dd4bf';
      const syms = targetId ? [targetId] : (d.genetics?.geneSymbols || []).slice(0, 3);
      for (const sym of syms) {
        const g = registries.genes.get(sym);
        if (!g) continue;
        for (const be of g.brainExpression || []) {
          (be.where?.atlasLabels || []).forEach((l) => labels.add(l));
          if (be.where?.markerId) markers.add(be.where.markerId);
        }
        for (const rid of g.linkedReceptorIds || []) {
          const rec = registries.receptors.get(rid);
          for (const ps of rec?.principalSites || []) {
            (ps.where?.atlasLabels || []).forEach((l) => labels.add(l));
            if (ps.where?.markerId) markers.add(ps.where.markerId);
          }
        }
      }
    }

    circuitEngine.activateCustomPathway({
      labels: [...labels],
      markerIds: [...markers],
      nodeRefs,
      colorHex,
      ghost: 0.08,
    });

    if (pushHash) syncDisorderHash();
    renderDisorderInspector();
  }

  function syncDisorderHash() {
    if (!currentDisorder) return;
    const parts = [`d=${encodeURIComponent(currentDisorder.id)}`];
    if (appState.activeLens) parts.push(`lens=${encodeURIComponent(appState.activeLens)}`);
    if (appState.activeLensTarget) parts.push(`id=${encodeURIComponent(appState.activeLensTarget)}`);
    if (currentTab && currentTab !== 'overview') parts.push(`tab=${encodeURIComponent(currentTab)}`);
    const cam = serializeCameraParam(viewer.getCameraState());
    if (cam) parts.push(cam);
    setDeepHash(`#${parts.join('&')}`);
  }

  /* =======================================================================
     GUIDED TOUR (6-10 STEPS DRIVING CAMERA + LENS + ISOLATION)
     ======================================================================= */

  function renderTourBanner() {
    const banner = document.getElementById('tour-banner');
    if (!banner) return;
    const steps = currentDisorder?.tour || [];
    if (tourIndex < 0 || tourIndex >= steps.length) {
      banner.classList.remove('active');
      return;
    }

    const step = steps[tourIndex];
    banner.classList.add('active');
    banner.innerHTML = `
      <div class="tour-controls">
        <span class="metric-val">${escHtml(currentDisorder.name)} · Step ${tourIndex + 1} / ${steps.length}</span>
        <button type="button" class="mini-btn" id="btn-tour-exit">Exit Tour</button>
      </div>
      <div class="claim-title">${escHtml(step.title)}</div>
      <p class="inspector-prose">${escHtml(step.text)}</p>
      <div class="tour-controls">
        <button type="button" class="mini-btn" id="btn-tour-prev" ${tourIndex === 0 ? 'disabled' : ''}>← Previous</button>
        <button type="button" class="mini-btn active" id="btn-tour-next">${tourIndex === steps.length - 1 ? 'Finish Tour' : 'Next →'}</button>
      </div>
    `;

    // Drive 3D lens & camera
    if (step.focusAtlasLabels?.length) {
      circuitEngine.activateCustomPathway({
        labels: step.focusAtlasLabels,
        markerIds: step.focusMarkerIds || [],
        nodeRefs: [],
        colorHex: '#f59e0b',
        ghost: 0.08,
      });
    } else if (step.lens) {
      applyLens(step.lens, step.lensTarget || null, { pushHash: false });
    }
    if (step.camera) viewer.setCameraPreset(step.camera);

    document.getElementById('btn-tour-exit')?.addEventListener('click', exitTour);
    document.getElementById('btn-tour-prev')?.addEventListener('click', () => {
      if (tourIndex > 0) {
        tourIndex -= 1;
        renderTourBanner();
      }
    });
    document.getElementById('btn-tour-next')?.addEventListener('click', () => {
      if (tourIndex < steps.length - 1) {
        tourIndex += 1;
        renderTourBanner();
      } else {
        exitTour();
      }
    });
  }

  function startTour(stepIdx = 0) {
    if (!currentDisorder?.tour?.length) return;
    tourIndex = stepIdx;
    renderTourBanner();
    announceSR(`Started guided tour for ${currentDisorder.name}.`);
  }

  function exitTour() {
    tourIndex = -1;
    document.getElementById('tour-banner')?.classList.remove('active');
    circuitEngine.clearCircuit();
  }

  /* =======================================================================
     RENDER 9-TAB DISORDER INSPECTOR
     ======================================================================= */

  function renderDisorderInspector() {
    if (!currentDisorder) return;
    const d = currentDisorder;
    appState.inspectorMode = 'disorder';
    appState.activeDisorderId = d.id;
    appState.activeDisorderTab = currentTab;

    const kicker = document.getElementById('inspector-kicker');
    const title = document.getElementById('inspector-title');
    const body = document.getElementById('inspector-body');
    const starBtn = document.getElementById('btn-star-inspector');
    const printBtn = document.getElementById('btn-print-inspector');

    const starKey = `disorder:${d.id}`;
    if (starBtn) {
      starBtn.hidden = false;
      starBtn.dataset.starKey = starKey;
      starBtn.classList.toggle('starred', isStarred(starKey));
    }
    if (printBtn) {
      printBtn.hidden = false;
      printBtn.onclick = () => onOpenPrint?.({ kind: 'disorder', disorder: d, registries });
    }

    kicker.innerHTML = `<span>${escHtml(d.block || 'Disorder')}</span><span aria-hidden="true">·</span><span>ICD-11 ${escHtml(d.icd11?.code || 'N/A')}</span><span aria-hidden="true">·</span><span>DSM-5-TR ${escHtml(d.dsm5tr?.code || 'N/A')}</span>`;
    title.textContent = d.name;

    // 3D Lens Bar + 9 Subtabs
    const lenses = [
      { id: 'circuit', label: 'Circuit Lens' },
      { id: 'findings', label: 'Brain Findings' },
      { id: 'chemistry', label: 'Transmitter Lens' },
      { id: 'treatment', label: 'Treatment Targets' },
      { id: 'gene', label: 'Gene Expression' },
    ];

    const lensBarHtml = `
      <div class="chip-bar" style="margin-bottom:10px">
        ${lenses
          .map(
            (l) =>
              `<button type="button" class="link-chip${appState.activeLens === l.id ? ' primary-chip' : ''}" data-lens-btn="${l.id}">${l.label}</button>`,
          )
          .join('')}
        ${appState.activeLens ? `<button type="button" class="link-chip" id="btn-clear-lens">Clear Lens</button>` : ''}
      </div>
    `;

    const subtabsHtml = `
      <div class="subtabs-bar" role="tablist" aria-label="Disorder sections">
        ${DISORDER_TABS.map(
          (t) =>
            `<button type="button" class="subtab-btn${currentTab === t.id ? ' active' : ''}" role="tab" aria-selected="${
              currentTab === t.id
            }" data-dtab="${t.id}">${t.label}</button>`,
        ).join('')}
      </div>
    `;

    let tabContentHtml = '';

    recordLastDisorder(d.id, currentTab);

    const stubBannerHtml = d.status === 'stub' || (d.omitted || []).length
      ? `<div class="omitted-note" style="margin-bottom:8px"><strong>${d.status === 'stub' ? 'Stub chapter (in progress):' : 'Scope / omitted items:'}</strong> ${escHtml((d.omitted || []).join(' · '))}</div>`
      : '';

    const linkedSynHtml = (d.linkedSyndromeIds || []).length
      ? `<div class="chip-bar" style="margin-top:8px">${d.linkedSyndromeIds.map((sid) => `<button type="button" class="link-chip amber-chip" data-open-syndrome="${escHtml(sid)}">Linked syndrome: ${escHtml(sid)} ↗</button>`).join('')}</div>`
      : '';

    if (currentTab === 'overview') {
      tabContentHtml = `
        ${stubBannerHtml}
        <div class="inspector-section">
          <div class="metric-row">
            <div class="metric-cell">
              <span class="metric-key">ICD-11 Code</span>
              <span class="metric-val">${d.icd11?.url ? `<a href="${escHtml(d.icd11.url)}" target="_blank" rel="noopener noreferrer" style="color:var(--sky-ink)">${escHtml(d.icd11.code)}</a>` : escHtml(d.icd11?.code || 'Not available')}</span>
            </div>
            <div class="metric-cell">
              <span class="metric-key">DSM-5-TR Code</span>
              <span class="metric-val">${d.dsm5tr?.url ? `<a href="${escHtml(d.dsm5tr.url)}" target="_blank" rel="noopener noreferrer" style="color:var(--sky-ink)">${escHtml(d.dsm5tr.code)}</a>` : escHtml(d.dsm5tr?.code || 'Not available')}</span>
            </div>
          </div>
          <div class="chip-bar" style="margin-top:10px">
            <button type="button" class="link-chip primary-chip" id="btn-start-tour-inline">Start Guided Tour (${(d.tour || []).length} steps)</button>
            <button type="button" class="link-chip" id="btn-jump-quiz-inline">Practice Quiz (${(d.quiz || []).length} Qs)</button>
            <button type="button" class="link-chip" id="btn-copy-disorder-link">Copy Link</button>
          </div>
          ${linkedSynHtml}
        </div>
        <div class="inspector-section">
          <div class="section-label">Clinical Overview</div>
          ${(d.overview || []).map((c) => `<div class="claim-block">${claimHtml(c)}</div>`).join('')}
        </div>
        ${
          (d.neuropathology || []).length
            ? `<div class="inspector-section">
                 <div class="section-label">Neuropathology</div>
                 ${d.neuropathology.map((c) => `<div class="claim-block">${claimHtml(c)}</div>`).join('')}
               </div>`
            : ''
        }
        ${
          (d.coursePrognosis || []).length
            ? `<div class="inspector-section">
                 <div class="section-label">Course &amp; Prognosis</div>
                 ${d.coursePrognosis.map((c) => `<div class="claim-block">${claimHtml(c)}</div>`).join('')}
               </div>`
            : ''
        }
        ${
          d.pathway?.length
            ? `<div class="inspector-section">
                 <div class="section-label">Pathophysiological Pathway</div>
                 ${d.pathway
                   .map(
                     (p) => `<div class="claim-block"><div class="claim-title">${escHtml(p.step || p.title || '')}</div>${claimHtml(p.claim)}</div>`,
                   )
                   .join('')}
               </div>`
            : ''
        }
      `;
    } else if (currentTab === 'differentials') {
      const diffs = d.differentials || [];
      tabContentHtml = diffs.length
        ? `<div class="inspector-section">
             <div class="section-label">Differential Diagnoses (${diffs.length})</div>
             ${diffs
               .map(
                 (df) => `<div class="claim-block">
                   <div class="claim-title">${escHtml(df.name)}</div>
                   <p class="inspector-prose">${escHtml(df.keyDistinction)}</p>
                   ${
                     df.linkedId
                       ? `<div class="chip-bar" style="margin-top:6px"><button type="button" class="link-chip" data-diff-link="${escHtml(df.linkedType || 'disorder')}:${escHtml(df.linkedId)}">Open ${escHtml(df.name)} ↗</button></div>`
                       : ''
                   }
                 </div>`,
               )
               .join('')}
           </div>`
        : `<div class="inspector-section"><p class="inspector-prose">Structured differentials have not yet been authored for this legacy disorder module.</p></div>`;
    } else if (currentTab === 'psychopathology') {
      tabContentHtml = (d.symptomDomains || [])
        .map(
          (s) => `
            <div class="claim-block">
              <div class="claim-title">${escHtml(s.name)}</div>
              ${claimHtml(s.description)}
              <div class="chip-bar">
                ${(s.circuitIds || [])
                  .map((cid) => `<button type="button" class="link-chip" data-lens-target="circuit:${escHtml(cid)}">3D Circuit: ${escHtml(cid)}</button>`)
                  .join('')}
                ${(s.brainFindingIds || [])
                  .map((fid) => `<button type="button" class="link-chip" data-lens-target="findings:${escHtml(fid)}">3D Finding</button>`)
                  .join('')}
              </div>
            </div>
          `,
        )
        .join('');
    } else if (currentTab === 'neurocircuitry') {
      const circuitsHtml = (d.circuits || [])
        .map(
          (c) => `
            <div class="claim-block">
              <div class="claim-title">${escHtml(c.name || c.id)}</div>
              ${claimHtml(c.function)}
              ${(c.nodes || []).map((n) => atlasRefChips(n)).join('')}
              <div class="chip-bar">
                <button type="button" class="link-chip primary-chip" data-lens-target="circuit:${escHtml(c.id)}">Show on 3D brain</button>
              </div>
            </div>
          `,
        )
        .join('');

      const findingsHtml = (d.brainFindings || [])
        .map((f) => {
          const eff =
            f.effectSize && f.effectSize.sourceId
              ? `<span class="metric-key">Effect (${escHtml(f.effectSize.metric || 'd')}): ${escHtml(f.effectSize.value)}</span>`
              : '';
          return `
            <div class="claim-block">
              <div class="claim-title">${escHtml(f.finding)} <span class="metric-key">· ${escHtml(f.stage || '')}</span> ${eff}</div>
              ${claimHtml(f.claim)}
              ${atlasRefChips(f.where)}
              <div class="chip-bar">
                <button type="button" class="link-chip" data-lens-target="findings:${escHtml(f.id)}">Highlight Finding</button>
              </div>
            </div>
          `;
        })
        .join('');

      tabContentHtml = `
        <div class="inspector-section"><div class="section-label">Disorder Circuits</div>${circuitsHtml || '<p class="inspector-prose">Not available</p>'}</div>
        <div class="inspector-section"><div class="section-label">Neuroimaging Findings</div>${findingsHtml || '<p class="inspector-prose">Not available</p>'}</div>
      `;
    } else if (currentTab === 'neurochemistry') {
      tabContentHtml = (d.neurochemistry || [])
        .map(
          (nc) => `
            <div class="claim-block">
              <div class="claim-title">${escHtml(nc.transmitter || 'Neurotransmitter')}</div>
              ${claimHtml(nc.claim)}
              ${(nc.where || []).map((w) => atlasRefChips(w)).join('')}
              <div class="chip-bar">
                <button type="button" class="link-chip primary-chip" data-lens-target="chemistry:${escHtml(nc.transmitter || '')}">Show 3D Chemistry Sites</button>
              </div>
            </div>
          `,
        )
        .join('');
    } else if (currentTab === 'genetics') {
      const archHtml = (d.genetics?.architecture || []).map((a) => `<div class="claim-block">${claimHtml(a)}</div>`).join('');
      const genesHtml = (d.genetics?.geneSymbols || [])
        .map((sym) => {
          const g = registries.genes.get(sym);
          if (!g) return `<div class="claim-block"><div class="claim-title">${escHtml(sym)}</div><p class="inspector-prose">Not available</p></div>`;
          const constraintSourceIds = g.constraint
            ? g.constraint.sourceIds || (g.constraint.sourceId ? [g.constraint.sourceId] : [])
            : [];
          const constraintLine = constraintSourceIds.length
            ? `<span class="metric-val">pLI ${escHtml(g.constraint.pLI)} · LOEUF/o/e ${escHtml(g.constraint.oeLoF)}</span>${sourcesDetailsHtml(constraintSourceIds)}`
            : '<span class="metric-key">Constraint metrics: Not available</span>';
          return `
            <div class="claim-block">
              <div class="claim-title">${escHtml(g.symbol)} — ${escHtml(g.name)}</div>
              ${claimHtml(g.function)}
              <div style="margin-top:4px">${constraintLine}</div>
              <div class="chip-bar">
                <button type="button" class="link-chip" data-lens-target="gene:${escHtml(g.symbol)}">Show Brain Expression</button>
              </div>
            </div>
          `;
        })
        .join('');

      tabContentHtml = `
        <div class="inspector-section"><div class="section-label">Genetic Architecture</div>${archHtml}</div>
        <div class="inspector-section"><div class="section-label">Key Linked Genes</div>${genesHtml}</div>
      `;
    } else if (currentTab === 'treatment') {
      const itemsHtml = (d.treatments || [])
        .map((tid) => {
          const t = registries.treatments.get(tid);
          if (!t) return '';
          const dr = t.drugId ? registries.drugs.get(t.drugId) : null;
          const titleText = t.name || dr?.generic || tid;
          return `
            <div class="claim-block">
              <div class="claim-title">${escHtml(titleText)} <span class="metric-key">· ${escHtml(t.kind || '')}${t.indication?.line ? ` · ${escHtml(t.indication.line)}` : ''}</span></div>
              ${t.indication ? `<div class="badge-row">${evBadge(t.indication.evidence)}</div>${sourcesDetailsHtml(t.indication.guidelineSourceIds || [])}` : ''}
              ${t.mechanismLevels?.molecular ? `<div style="margin-top:6px"><span class="metric-key">Molecular:</span>${claimHtml(t.mechanismLevels.molecular)}</div>` : ''}
              ${t.mechanismLevels?.circuit ? `<div style="margin-top:6px"><span class="metric-key">Circuit:</span>${claimHtml(t.mechanismLevels.circuit)}</div>` : ''}
              <div class="chip-bar">
                <button type="button" class="link-chip primary-chip" data-lens-target="treatment:${escHtml(tid)}">Show 3D Target</button>
                ${t.drugId ? `<button type="button" class="link-chip" data-open-drug="${escHtml(t.drugId)}">Open Drug Card</button>` : ''}
              </div>
            </div>
          `;
        })
        .join('');

      tabContentHtml = `<div class="inspector-section"><div class="section-label">Evidence-Based Treatments</div>${itemsHtml || '<p class="inspector-prose">Not available</p>'}</div>`;
    } else if (currentTab === 'evidence') {
      const bioHtml = (d.biomarkers || [])
        .map((b) => `<div class="claim-block"><div class="claim-title">${escHtml(b.name || b.modality || 'Biomarker')}</div>${claimHtml(b.finding)}</div>`)
        .join('');

      // Collect all unique sourceIds referenced in this disorder
      const usedSourceIds = new Set();
      const collect = (obj) => {
        if (!obj || typeof obj !== 'object') return;
        if (Array.isArray(obj.sourceIds)) obj.sourceIds.forEach((s) => usedSourceIds.add(s));
        if (obj.sourceId) usedSourceIds.add(obj.sourceId);
        Object.values(obj).forEach((v) => {
          if (Array.isArray(v)) v.forEach(collect);
          else if (v && typeof v === 'object') collect(v);
        });
      };
      collect(d);

      const bibHtml = [...usedSourceIds]
        .map((sid) => {
          const s = registries.sources.get(sid);
          if (!s) return `<li>${escHtml(sid)}</li>`;
          return `<li><a href="${escHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escHtml(s.title)}</a>${s.year ? ` (${escHtml(s.year)})` : ''}</li>`;
        })
        .join('');

      tabContentHtml = `
        <div class="inspector-section"><div class="section-label">Biomarkers &amp; Translational Evidence</div>${bioHtml || '<p class="inspector-prose">No biomarkers validated for routine clinical diagnosis.</p>'}</div>
        <div class="inspector-section"><div class="section-label">Resolved Bibliography (${usedSourceIds.size} sources)</div><ul class="source-list">${bibHtml}</ul></div>
      `;
    } else if (currentTab === 'quiz') {
      const qs = d.quiz || [];
      const saved = appState.progress.quizAnswers[d.id] || {};
      const answeredCount = Object.keys(saved).length;
      const correctCount = Object.values(saved).filter((x) => x.correct).length;
      const wrongCount = answeredCount - correctCount;

      const visibleQs = quizFilterWrong ? qs.filter((q) => saved[q.id] && !saved[q.id].correct) : qs;

      const qBlocks = visibleQs
        .map((q, idx) => {
          const ans = saved[q.id];
          const choicesHtml = (q.choices || [])
            .map((ch, cIdx) => {
              let cls = 'quiz-choice';
              if (ans) {
                if (cIdx === q.answer) cls += ' correct';
                else if (cIdx === ans.chosen && !ans.correct) cls += ' wrong';
              }
              return `<button type="button" class="${cls}" data-quiz-q="${escHtml(q.id)}" data-quiz-c="${cIdx}" ${ans ? 'disabled' : ''}>${escHtml(ch)}</button>`;
            })
            .join('');

          const fbHtml = ans
            ? `<div style="margin-top:8px">
                 <p class="inspector-prose"><strong>${ans.correct ? 'Correct.' : 'Review:'}</strong> ${escHtml(q.explanation)}</p>
                 ${sourcesDetailsHtml(q.sourceIds)}
               </div>`
            : '';

          return `
            <div class="claim-block">
              <div class="metric-key">Q${idx + 1} · ${escHtml(q.topic || 'Clinical')}</div>
              <div class="claim-title" style="margin-top:2px">${escHtml(q.question)}</div>
              ${choicesHtml}
              ${fbHtml}
            </div>
          `;
        })
        .join('');

      tabContentHtml = `
        <div class="inspector-section">
          <div class="metric-row">
            <div class="metric-cell"><span class="metric-key">Score</span><span class="metric-val">${correctCount} / ${qs.length} (${answeredCount} answered)</span></div>
            <div class="metric-cell"><span class="metric-key">Missed Items</span><span class="metric-val">${wrongCount}</span></div>
          </div>
          <div class="chip-bar" style="margin-top:8px">
            <button type="button" class="link-chip${quizFilterWrong ? ' amber-chip' : ''}" id="btn-quiz-wrong">Review Wrong (${wrongCount})</button>
            <button type="button" class="link-chip" id="btn-quiz-retry-missed">Retry Missed</button>
            <button type="button" class="link-chip" id="btn-quiz-reset">Reset Quiz</button>
          </div>
        </div>
        <div>${qBlocks || '<p class="inspector-prose">No missed questions remaining.</p>'}</div>
      `;
    } else if (currentTab === 'tour') {
      const steps = d.tour || [];
      tabContentHtml = `
        <div class="inspector-section">
          <button type="button" class="link-chip primary-chip" id="btn-start-tour-tab">Start Interactive Guided Tour (${steps.length} steps)</button>
        </div>
        ${steps
          .map(
            (st, i) => `
              <div class="claim-block">
                <div class="claim-title">${escHtml(st.title)}</div>
                <p class="inspector-prose">${escHtml(st.text)}</p>
                <div class="chip-bar">
                  <button type="button" class="link-chip" data-tour-step="${i}">Jump to Step ${i + 1}</button>
                </div>
              </div>
            `,
          )
          .join('')}
      `;
    }

    const noteHtml = renderResidentNoteBoxHtml(`disorder:${d.id}`, d.name);
    body.innerHTML = lensBarHtml + subtabsHtml + tabContentHtml + noteHtml;
    bindResidentNoteInputs(body);

    // Wire events
    body.querySelectorAll('[data-lens-btn]').forEach((btn) => {
      btn.addEventListener('click', () => applyLens(btn.dataset.lensBtn, null, { pushHash: true }));
    });
    document.getElementById('btn-clear-lens')?.addEventListener('click', () => {
      appState.activeLens = null;
      appState.activeLensTarget = null;
      circuitEngine.clearCircuit();
      syncDisorderHash();
      renderDisorderInspector();
    });
    body.querySelectorAll('[data-dtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentTab = btn.dataset.dtab;
        syncDisorderHash();
        renderDisorderInspector();
      });
    });
    body.querySelectorAll('[data-lens-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [lens, target] = btn.dataset.lensTarget.split(':');
        applyLens(lens, target, { pushHash: true });
      });
    });
    body.querySelectorAll('[data-atlas-lbl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hits = viewer.findMeshesByLabels([btn.dataset.atlasLbl]);
        if (hits.length) viewer.selectMesh(hits[0], { focus: true, pushHash: true });
      });
    });
    body.querySelectorAll('[data-open-drug]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await clinicalLayer.ensureLoaded();
        clinicalLayer.renderDetail('drugs', btn.dataset.openDrug, { pushHash: true });
      });
    });
    document.getElementById('btn-start-tour-inline')?.addEventListener('click', () => startTour(0));
    document.getElementById('btn-start-tour-tab')?.addEventListener('click', () => startTour(0));
    document.getElementById('btn-copy-disorder-link')?.addEventListener('click', async (ev) => {
      const url = `${window.location.origin}${window.location.pathname}#disorder=${encodeURIComponent(d.id)}&tab=${encodeURIComponent(currentTab)}`;
      try {
        await navigator.clipboard.writeText(url);
        ev.currentTarget.textContent = 'Copied!';
        setTimeout(() => { if (ev.currentTarget) ev.currentTarget.textContent = 'Copy Link'; }, 1400);
      } catch {
        announceSR(`Share link: ${url}`);
      }
    });
    body.querySelectorAll('[data-open-syndrome]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await clinicalLayer.ensureLoaded();
        clinicalLayer.renderDetail('syndromes', btn.dataset.openSyndrome, { pushHash: true });
      });
    });
    body.querySelectorAll('[data-diff-link]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const [kind, id] = String(btn.dataset.diffLink || '').split(':');
        if (kind === 'syndrome') {
          await clinicalLayer.ensureLoaded();
          clinicalLayer.renderDetail('syndromes', id, { pushHash: true });
        } else if (id) {
          await openDisorder(id, { tab: 'overview', pushHash: true });
        }
      });
    });
    document.getElementById('btn-jump-quiz-inline')?.addEventListener('click', () => {
      currentTab = 'quiz';
      renderDisorderInspector();
    });
    body.querySelectorAll('[data-tour-step]').forEach((btn) => {
      btn.addEventListener('click', () => startTour(Number(btn.dataset.tourStep)));
    });

    // Quiz handlers
    body.querySelectorAll('[data-quiz-q]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const qId = btn.dataset.quizQ;
        const cIdx = Number(btn.dataset.quizC);
        const qObj = (d.quiz || []).find((x) => x.id === qId);
        if (!qObj) return;
        recordQuizAnswer(d.id, qId, cIdx, cIdx === qObj.answer);
        renderDisorderInspector();
      });
    });
    document.getElementById('btn-quiz-wrong')?.addEventListener('click', () => {
      quizFilterWrong = !quizFilterWrong;
      renderDisorderInspector();
    });
    document.getElementById('btn-quiz-retry-missed')?.addEventListener('click', () => {
      clearMissedQuizAnswers(d.id);
      quizFilterWrong = false;
      renderDisorderInspector();
    });
    document.getElementById('btn-quiz-reset')?.addEventListener('click', () => {
      clearQuizProgress(d.id);
      quizFilterWrong = false;
      renderDisorderInspector();
    });
  }

  async function openDisorder(id, { tab = 'overview', lens = null, lensTarget = null, pushHash = true } = {}) {
    try {
      const d = await loadDisorderData(id);
      currentDisorder = d;
      currentTab = tab || 'overview';
      quizFilterWrong = false;
      exitTour();

      document.getElementById('inspector-drawer')?.classList.remove('collapsed');
      appState.inspectorOpen = true;
      document.getElementById('btn-toggle-inspector')?.classList.add('active');

      if (lens) {
        applyLens(lens, lensTarget, { pushHash });
      } else {
        if (pushHash) syncDisorderHash();
        renderDisorderInspector();
      }
      return d;
    } catch (err) {
      console.error('Failed to open disorder:', err);
      return null;
    }
  }

  async function renderDisorderPicker(containerEl, filterQuery = '') {
    const list = await ensureIndex();
    const q = filterQuery.trim().toLowerCase();
    const filtered = list.filter((item) => !q || `${item.name} ${item.block}`.toLowerCase().includes(q));

    containerEl.innerHTML = '';
    if (!filtered.length) {
      containerEl.innerHTML = '<span class="metric-key" style="padding:6px">No matching disorders.</span>';
      return;
    }

    // Group by ICD-11 block
    const groups = new Map();
    for (const item of filtered) {
      if (!groups.has(item.block)) groups.set(item.block, []);
      groups.get(item.block).push(item);
    }

    for (const [block, items] of groups.entries()) {
      const label = document.createElement('span');
      label.className = 'metric-key';
      label.style.padding = '0 4px';
      label.style.whiteSpace = 'nowrap';
      label.textContent = `${block}:`;
      containerEl.appendChild(label);

      for (const item of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        const active = currentDisorder?.id === item.id;
        btn.className = `ctrl-btn${active ? ' is-amber' : ''}`;
        const star = isStarred(`disorder:${item.id}`) ? '★ ' : '';
        btn.textContent = `${star}${item.name}`;
        btn.addEventListener('click', async () => {
          await openDisorder(item.id, { tab: 'overview', pushHash: true });
          renderDisorderPicker(containerEl, filterQuery);
        });
        containerEl.appendChild(btn);
      }
    }
  }

  return {
    ensureIndex,
    getIndex: () => disorderIndex,
    ensureRegistries,
    loadDisorderData,
    openDisorder,
    renderDisorderPicker,
    renderDisorderInspector,
    getCurrentDisorder: () => currentDisorder,
    getRegistries: () => registries,
    getLoadedDisorders: () => [...disorderCache.values()],
    startTour,
    exitTour,
  };
}
