import {
  appState,
  escHtml,
  markCaseCompleted,
  recordPinpointAttempt,
  exportStudyProgressJson,
  importStudyProgressJson,
  announceSR,
} from './state.js';

const CASES_URL = `${import.meta.env?.BASE_URL || '/'}data/clinical/resident-cases.json`;

/* =========================================================================
   18 VERIFIED 3D ANATOMY PINPOINT DRILL PROMPTS
   Every targetLabel matches an exact mesh label in public/data/brain-atlas/models/manifest.json
   ========================================================================= */

const PINPOINT_PROMPTS = [
  // PGY-1 Core Subcortical & Limbic
  {
    id: 'pp-nacc',
    tier: 'PGY-1',
    targetLabels: ['Nucleus accumbens'],
    systemHint: 'Deep Nuclei (Ventral Striatum)',
    prompt: 'Locate the ventral striatal reward hub implicated in aberrant salience, anhedonia, and mesolimbic dopamine signalling.',
    pearl: 'Nucleus accumbens receives VTA dopamine projections and integrates motivational salience with prefrontal and amygdalar inputs.',
    circuitId: 'mesolimbic_pathway',
  },
  {
    id: 'pp-amygdala',
    tier: 'PGY-1',
    targetLabels: ['Basolateral complex'],
    systemHint: 'Deep Nuclei (Amygdala Complex)',
    prompt: 'Click the primary threat-appraisal amygdalar nucleus hyperreactive in PTSD, Panic Disorder, and Social Anxiety.',
    pearl: 'The basolateral amygdala complex receives sensory and contextual input and drives threat conditioning and fear-extinction plasticity.',
    circuitId: 'frontolimbic_circuit',
  },
  {
    id: 'pp-hippocampus',
    tier: 'PGY-1',
    targetLabels: ['Hippocampus'],
    systemHint: 'Cerebral Cortex / Limbic Archicortex',
    prompt: 'Identify the medial temporal memory structure showing volume reduction in chronic MDD, PTSD, and Schizophrenia.',
    pearl: 'Hippocampus provides contextual gating of fear extinction and negative feedback to the HPA stress axis; rich in NMDA, TrkB, and M1 receptors.',
    circuitId: 'hpa_axis',
  },
  {
    id: 'pp-caudate',
    tier: 'PGY-1',
    targetLabels: ['Caudate nucleus'],
    systemHint: 'Deep Nuclei (Dorsal Striatum)',
    prompt: 'Locate the C-shaped dorsal striatal nucleus central to OCD CSTC loops and associative striatal D2 antipsychotic occupancy.',
    pearl: 'Caudate head receives orbitofrontal and anterior cingulate projections and is densely populated with D2 and M4 receptors.',
    circuitId: 'cstc_loop',
  },
  {
    id: 'pp-putamen',
    tier: 'PGY-1',
    targetLabels: ['Putamen'],
    systemHint: 'Deep Nuclei (Dorsal Striatum)',
    prompt: 'Click the lateral lentiform nucleus where excessive nigrostriatal D2 blockade precipitates drug-induced parkinsonism.',
    pearl: 'Putamen mediates motor execution within nigrostriatal and motor CSTC loops; high D2 occupancy here drives rigidity and bradykinesia.',
    circuitId: 'cstc_loop',
  },
  {
    id: 'pp-sn',
    tier: 'PGY-1',
    targetLabels: ['Substantia nigra'],
    systemHint: 'Brainstem (Midbrain)',
    prompt: 'Identify the pigmented midbrain structure originating the nigrostriatal dopaminergic tract.',
    pearl: 'Substantia nigra pars compacta projects to dorsal striatum (caudate/putamen); degeneration causes Parkinson disease while D2 blockade mimics it.',
    circuitId: null,
  },
  // PGY-2 Cortical, Diencephalic & White-Matter Tracts
  {
    id: 'pp-dlpfc',
    tier: 'PGY-2',
    targetLabels: ['Middle frontal gyrus'],
    systemHint: 'Cerebral Cortex (Frontal Lobe — DLPFC proxy)',
    prompt: 'Locate the cortical gyrus housing the Dorsolateral Prefrontal Cortex (DLPFC), primary target for rTMS in MDD and executive control in ADHD.',
    pearl: 'Middle frontal gyrus is the anatomical proxy for DLPFC; hypofrontality here impairs working memory and top-down suppression of limbic distress.',
    circuitId: 'mesocortical_pathway',
  },
  {
    id: 'pp-acc',
    tier: 'PGY-2',
    targetLabels: ['Cingulate gyrus and sulcus (Middle anterior part)', 'Cingulate gyrus and sulcus (Middle posterior part)'],
    systemHint: 'Cerebral Cortex (Limbic Lobe)',
    prompt: 'Click the Anterior/Mid-Cingulate Cortex mediating conflict monitoring, error detection in OCD, and salience switching.',
    pearl: 'Dorsal ACC forms a core node of the Salience Network alongside the anterior insula, while subgenual ACC links strongly to depressive affect.',
    circuitId: 'salience_network',
  },
  {
    id: 'pp-insula',
    tier: 'PGY-2',
    targetLabels: ['Insula (Subcentral gyrus and ant. and post. sulci)', 'Circular sulcus of insula'],
    systemHint: 'Cerebral Cortex (Insular Lobe)',
    prompt: 'Identify the deep cortical lobe integrating interoceptive sensations (palpitations, dyspnea) with threat salience in Panic Disorder.',
    pearl: 'Anterior insula translates visceral bodily states into conscious feeling and recruits autonomic responses via the Salience Network.',
    circuitId: 'salience_network',
  },
  {
    id: 'pp-ofc',
    tier: 'PGY-2',
    targetLabels: ['Orbital gyri', 'Orbital gyri (Frontomarginal gyrus and sulcus)'],
    systemHint: 'Cerebral Cortex (Ventral Frontal Lobe)',
    prompt: 'Locate the ventral prefrontal region governing reward valuation, impulse inhibition, and CSTC error signalling in OCD and Mania.',
    pearl: 'Orbitofrontal cortex lesions or dysfunction cause disinhibition, impaired reversal learning, and compulsive checking loops.',
    circuitId: 'cstc_loop',
  },
  {
    id: 'pp-thalamus',
    tier: 'PGY-2',
    targetLabels: ['Anterior nuclei of thalamus', 'Ventral anterior nucleus', 'Ventral laterodorsal nucleus', 'Ventral lateroventral nucleus', 'Pulvinar'],
    systemHint: 'Diencephalon (Thalamus)',
    prompt: 'Click any Thalamic relay nucleus closing the CSTC sensory-gating and cortico-subcortical feedback loops.',
    pearl: 'Thalamus acts as the sensory and cognitive gating relay; mediodorsal and anterior nuclei connect directly with prefrontal and limbic cortex.',
    circuitId: 'cstc_loop',
  },
  {
    id: 'pp-uncinate',
    tier: 'PGY-2',
    targetLabels: ['Uncinate fasciculus'],
    systemHint: 'White-Matter Tracts',
    prompt: 'Identify the hook-shaped white-matter tract directly connecting the orbitofrontal/vmPFC cortex to the anterior temporal lobe and amygdala.',
    pearl: 'Reduced uncinate fasciculus fractional anisotropy is a replicated DTI finding in Bipolar Disorder, MDD, and Anxiety disorders.',
    circuitId: 'frontolimbic_circuit',
  },
  // DNB Viva Challenge
  {
    id: 'pp-fornix',
    tier: 'DNB Viva',
    targetLabels: ['Fornix'],
    systemHint: 'White-Matter Tracts (Limbic)',
    prompt: 'Viva Challenge: Spot the major C-shaped limbic efferent fiber bundle carrying hippocampal output toward the mammillary bodies (Papez circuit).',
    pearl: 'The fornix links hippocampus to mammillary bodies and septal nuclei; disruption impairs episodic memory consolidation.',
    circuitId: null,
  },
  {
    id: 'pp-gpi',
    tier: 'DNB Viva',
    targetLabels: ['Globus pallidus internal', 'Globus pallidus external'],
    systemHint: 'Deep Nuclei (Pallidum)',
    prompt: 'Viva Challenge: Click the Pallidal output nucleus (GPi or GPe) gating direct vs indirect CSTC pathway drive to the thalamus.',
    pearl: 'GPi provides tonic GABAergic inhibition to the thalamus; direct-pathway striatal activation disinhibits thalamus while indirect pathway increases inhibition.',
    circuitId: 'cstc_loop',
  },
  {
    id: 'pp-stn',
    tier: 'DNB Viva',
    targetLabels: ['Subthalamic nucleus'],
    systemHint: 'Diencephalon / Deep Nuclei',
    prompt: 'Viva Challenge: Locate the glutamatergic diencephalic nucleus of the indirect basal ganglia pathway (also a DBS target in severe OCD/PD).',
    pearl: 'Subthalamic nucleus provides excitatory glutamatergic drive to GPi/SNr to brake unwanted motor and associative programs.',
    circuitId: 'cstc_loop',
  },
  {
    id: 'pp-hypothalamus',
    tier: 'DNB Viva',
    targetLabels: ['Anterior hypothalamus', 'Lateral hypothalamus', 'Posterior hypothalamus', 'Preoptic hypothalamus', 'Tuberal hypothalamus'],
    systemHint: 'Diencephalon (Hypothalamus)',
    prompt: 'Viva Challenge: Click any Hypothalamic division initiating CRH release in the HPA stress axis and regulating sleep/appetite vegetative symptoms.',
    pearl: 'Paraventricular/tuberal hypothalamus drives CRH → pituitary ACTH → cortisol and regulates circadian/orexinergic arousal.',
    circuitId: 'hpa_axis',
  },
  {
    id: 'pp-callosum',
    tier: 'DNB Viva',
    targetLabels: ['Corpus callosum'],
    systemHint: 'White-Matter Tracts (Commissural)',
    prompt: 'Viva Challenge: Identify the largest interhemispheric commissural fiber tract frequently implicated in schizophrenia and ASD connectivity studies.',
    pearl: 'Corpus callosum integrates bilateral frontal, parietal, and temporal processing; microstructural alterations track cognitive processing speed.',
    circuitId: null,
  },
  {
    id: 'pp-pons',
    tier: 'DNB Viva',
    targetLabels: ['Pons'],
    systemHint: 'Brainstem',
    prompt: 'Viva Challenge: Spot the brainstem region housing the Locus Coeruleus (norepinephrine) and pontine raphe nuclei (note: individual nuclei are schematic).',
    pearl: 'Dorsal pons contains the Locus Coeruleus (major central noradrenergic arousal hub) and interacts closely with autonomic panic and PTSD circuits.',
    circuitId: null,
  },
];

const SIDE_EFFECT_CLUSTERS = [
  { id: 'all', label: 'All 21 Receptors', receptors: null },
  { id: 'eps_prl', label: 'EPS & Prolactin', receptors: ['DRD2', 'DRD4', 'SLC6A3'] },
  { id: 'metabolic', label: 'Metabolic & Sedation', receptors: ['HRH1', 'HTR2C', 'HTR2A'] },
  { id: 'antichol', label: 'Anticholinergic / M1-M4', receptors: ['CHRM1', 'CHRM2', 'CHRM3', 'CHRM4'] },
  { id: 'autonomic', label: 'Orthostasis & Arousal', receptors: ['ADRA1A', 'ADRA2A', 'ADRB1'] },
  { id: 'serotonin', label: 'Serotonin & SERT', receptors: ['SLC6A4', 'HTR1A', 'HTR2A', 'HTR2C', 'HTR3A'] },
  { id: 'plasticity', label: 'Glutamate & Plasticity', receptors: ['GRIN2A', 'GRIN2B', 'GRIA1', 'NTRK2'] },
];

const DRUG_COMPARE_PRESETS = [
  { label: 'SGAs: Risp vs Olan vs Arip', ids: ['risperidone', 'olanzapine', 'aripiprazole'] },
  { label: 'TRS & Novel: Cloz vs Xanomeline vs Halo', ids: ['clozapine', 'xanomeline-trospium', 'haloperidol'] },
  { label: 'Depression: Sert vs Mirtaz vs Buprop', ids: ['sertraline', 'mirtazapine', 'bupropion'] },
  { label: 'Bipolar: Lithium vs Valproate vs Lamot', ids: ['lithium', 'divalproex', 'lamotrigine'] },
  { label: 'ADHD: MPH vs Atomox vs Guanfacine', ids: ['methylphenidate', 'atomoxetine', 'guanfacine'] },
];

export function createResidentLab({ viewer, circuitEngine, clinicalLayer, disorderEngine, onJumpEntity }) {
  let activeTab = 'cases'; // 'cases' | 'compare' | 'receptors' | 'dashboard'
  let casesData = [];
  let casesLoaded = false;

  // Case Runner state
  let caseFilterDiff = 'all';
  let activeCaseId = null;
  let caseAnswers = {}; // caseId -> { loc?: number, dx?: number, mgmt?: number }

  // Drug Comparator state
  let compareIds = ['risperidone', 'olanzapine', 'aripiprazole'];

  // Receptor Lookup state
  let receptorCluster = 'all';
  let receptorQuery = '';

  // Pathways Guide state
  let pathwayCat = 'all';
  let pathwayQuery = '';
  let pathwayViewMode = 'cards'; // 'cards' | 'table'

  // 3D Anatomy Pinpoint Drill state
  let drillTier = 'all'; // 'all' | 'PGY-1' | 'PGY-2' | 'DNB Viva'
  let drillQueue = [...PINPOINT_PROMPTS];
  let drillIndex = 0;
  let drillStreak = 0;
  let drillFeedback = null; // { ok, clickedLabel, revealed }

  async function ensureCases() {
    if (casesLoaded) return casesData;
    try {
      const r = await fetch(CASES_URL);
      if (r.ok) {
        const json = await r.json();
        casesData = json.cases || [];
      }
    } catch (err) {
      console.warn('Could not load resident-cases.json:', err);
      casesData = [];
    }
    casesLoaded = true;
    return casesData;
  }

  /* =======================================================================
     3D ANATOMY PINPOINT DRILL ("SPOT THE STRUCTURE" — LIVE ON 3D CANVAS)
     ======================================================================= */

  function startPinpointDrill(tier = 'all', filterLabels = null) {
    drillTier = tier;
    let pool = tier === 'all' ? [...PINPOINT_PROMPTS] : PINPOINT_PROMPTS.filter((p) => p.tier === tier);
    if (Array.isArray(filterLabels) && filterLabels.length) {
      const want = new Set(filterLabels.map((l) => String(l).toLowerCase()));
      const filtered = pool.filter((p) => (p.targetLabels || []).some((t) => want.has(t.toLowerCase())));
      if (filtered.length) pool = filtered;
    }
    drillQueue = pool;
    drillIndex = 0;
    drillStreak = 0;
    drillFeedback = null;
    appState.pinpointActive = true;

    // Close modal so resident has unobstructed 3D brain viewport
    document.getElementById('resident-lab-modal')?.classList.remove('open');
    // Dim cortex to 28% automatically for PGY-1 subcortical visibility
    if (tier === 'PGY-1' || tier === 'all') {
      viewer.setCortexOpacity(0.26);
      const s = document.getElementById('slider-cortex');
      const v = document.getElementById('val-cortex');
      if (s) s.value = '0.26';
      if (v) v.textContent = '26%';
    }
    circuitEngine.clearCircuit();
    viewer.clearSelection();
    renderPinpointBanner();
    announceSR(
      Array.isArray(filterLabels) && filterLabels.length
        ? `Started chapter pinpoint drill (${drillQueue.length} structures). Click the target on the 3D brain.`
        : 'Started 3D Anatomy Pinpoint Drill. Click the target structure on the 3D brain.',
    );
  }

  function stopPinpointDrill() {
    appState.pinpointActive = false;
    drillFeedback = null;
    const banner = document.getElementById('pinpoint-banner');
    banner?.classList.remove('active');
    circuitEngine.clearCircuit();
  }

  function handleStructureClick(anat) {
    if (!appState.pinpointActive) return false;
    const promptObj = drillQueue[drillIndex];
    if (!promptObj) return false;

    const clickedLabel = String(anat.label || '').toLowerCase();
    const isMatch = promptObj.targetLabels.some(
      (t) => clickedLabel === t.toLowerCase() || clickedLabel.includes(t.toLowerCase()),
    );

    recordPinpointAttempt(promptObj.id, isMatch);
    if (isMatch) {
      drillStreak += 1;
      drillFeedback = { ok: true, clickedLabel: anat.label, revealed: false };
      viewer.applyHighlightSet({ labels: promptObj.targetLabels, colorHex: '#14b8a6', focus: true, ghost: 0.08 });
      announceSR(`Correct! ${anat.label}.`);
    } else {
      drillStreak = 0;
      drillFeedback = { ok: false, clickedLabel: anat.label, revealed: false };
      announceSR(`You clicked ${anat.label}. Try again or click Reveal Target.`);
    }
    renderPinpointBanner();
    return true;
  }

  function renderPinpointBanner() {
    const banner = document.getElementById('pinpoint-banner');
    if (!banner) return;
    if (!appState.pinpointActive || !drillQueue.length) {
      banner.classList.remove('active');
      return;
    }

    const item = drillQueue[drillIndex];
    const stats = appState.progress.pinpointStats;
    const acc = stats.attempts > 0 ? Math.round((stats.correct / stats.attempts) * 100) : 0;

    let feedbackHtml = '';
    if (drillFeedback) {
      if (drillFeedback.ok) {
        feedbackHtml = `
          <div class="pinpoint-fb is-ok">
            <strong>Correct — ${escHtml(drillFeedback.clickedLabel)}</strong>
            <p class="inspector-prose" style="margin-top:4px">${escHtml(item.pearl)}</p>
          </div>
        `;
      } else if (drillFeedback.revealed) {
        feedbackHtml = `
          <div class="pinpoint-fb is-hint">
            <strong>Target Revealed: ${escHtml(item.targetLabels[0])}</strong>
            <p class="inspector-prose" style="margin-top:4px">${escHtml(item.pearl)}</p>
          </div>
        `;
      } else {
        feedbackHtml = `
          <div class="pinpoint-fb is-miss">
            <strong>Clicked: ${escHtml(drillFeedback.clickedLabel)}</strong> — Not the target structure. Rotate, slice, or dim cortex and try again.
          </div>
        `;
      }
    }

    banner.classList.add('active');
    banner.innerHTML = `
      <div class="tour-controls">
        <span class="metric-val">3D Pinpoint Drill · ${escHtml(item.tier)} · ${drillIndex + 1} / ${drillQueue.length} · Streak ${drillStreak} · Accuracy ${acc}%</span>
        <button type="button" class="mini-btn" id="btn-pp-exit">Exit Drill</button>
      </div>
      <div class="chip-bar" style="margin-top:0">
        <button type="button" class="mini-btn${drillTier === 'all' ? ' active' : ''}" data-pp-tier="all">All (18)</button>
        <button type="button" class="mini-btn${drillTier === 'PGY-1' ? ' active' : ''}" data-pp-tier="PGY-1">PGY-1 Core</button>
        <button type="button" class="mini-btn${drillTier === 'PGY-2' ? ' active' : ''}" data-pp-tier="PGY-2">PGY-2 Cortical</button>
        <button type="button" class="mini-btn${drillTier === 'DNB Viva' ? ' active' : ''}" data-pp-tier="DNB Viva">DNB Viva</button>
      </div>
      <div class="claim-title">${escHtml(item.prompt)}</div>
      <div id="pp-hint-text" class="metric-key" hidden>Hint: ${escHtml(item.systemHint)}</div>
      ${feedbackHtml}
      <div class="tour-controls" style="flex-wrap:wrap">
        <div class="chip-bar" style="margin-top:0">
          <button type="button" class="mini-btn" id="btn-pp-hint">Hint</button>
          <button type="button" class="mini-btn" id="btn-pp-dim">Dim Cortex (15%)</button>
          <button type="button" class="mini-btn" id="btn-pp-reveal">Reveal on 3D</button>
        </div>
        <div class="chip-bar" style="margin-top:0">
          <button type="button" class="mini-btn" id="btn-pp-prev" ${drillIndex === 0 ? 'disabled' : ''}>← Prev</button>
          <button type="button" class="mini-btn active" id="btn-pp-next">${drillIndex === drillQueue.length - 1 ? 'Restart' : 'Next Target →'}</button>
        </div>
      </div>
    `;

    banner.querySelectorAll('[data-pp-tier]').forEach((btn) => {
      btn.addEventListener('click', () => startPinpointDrill(btn.dataset.ppTier));
    });
    document.getElementById('btn-pp-exit')?.addEventListener('click', stopPinpointDrill);
    document.getElementById('btn-pp-hint')?.addEventListener('click', () => {
      const h = document.getElementById('pp-hint-text');
      if (h) h.hidden = false;
    });
    document.getElementById('btn-pp-dim')?.addEventListener('click', () => {
      viewer.setCortexOpacity(0.15);
      const s = document.getElementById('slider-cortex');
      const v = document.getElementById('val-cortex');
      if (s) s.value = '0.15';
      if (v) v.textContent = '15%';
    });
    document.getElementById('btn-pp-reveal')?.addEventListener('click', () => {
      drillFeedback = { ok: false, clickedLabel: '', revealed: true };
      viewer.applyHighlightSet({ labels: item.targetLabels, colorHex: '#f59e0b', focus: true, ghost: 0.08 });
      renderPinpointBanner();
    });
    document.getElementById('btn-pp-prev')?.addEventListener('click', () => {
      if (drillIndex > 0) {
        drillIndex -= 1;
        drillFeedback = null;
        circuitEngine.clearCircuit();
        renderPinpointBanner();
      }
    });
    document.getElementById('btn-pp-next')?.addEventListener('click', () => {
      drillIndex = (drillIndex + 1) % drillQueue.length;
      drillFeedback = null;
      circuitEngine.clearCircuit();
      viewer.clearSelection();
      renderPinpointBanner();
    });
  }

  /* =======================================================================
     RESIDENT LAB MODAL (CASES / DRUG COMPARATOR / RECEPTOR MAP / READINESS)
     ======================================================================= */

  async function openResidentLab(tab = 'cases', opts = {}) {
    activeTab = tab;
    if (opts.caseId) {
      activeCaseId = opts.caseId;
      caseFilterDiff = 'all';
    }
    if (opts.compareDrugId) {
      if (!compareIds.includes(opts.compareDrugId)) {
        compareIds = [opts.compareDrugId, compareIds[0], compareIds[1]].filter(Boolean).slice(0, 3);
      }
    }
    const modal = document.getElementById('resident-lab-modal');
    const body = document.getElementById('resident-lab-body');
    if (!modal || !body) return;

    modal.classList.add('open');
    body.innerHTML = '<p class="inspector-prose">Loading Resident Study Lab…</p>';

    await Promise.all([clinicalLayer.ensureLoaded(), disorderEngine.ensureIndex(), disorderEngine.ensureRegistries(), ensureCases()]);
    renderLabModal();
    announceSR('Opened Resident Study Lab.');
  }

  function renderCasesTab() {
    const completedSet = new Set(appState.progress.completedCases || []);
    const filtered =
      caseFilterDiff === 'all' ? casesData : casesData.filter((c) => c.difficulty === caseFilterDiff);

    if (!activeCaseId || !filtered.some((c) => c.id === activeCaseId)) {
      activeCaseId = filtered[0]?.id || null;
    }
    const cur = casesData.find((c) => c.id === activeCaseId) || null;
    const ans = cur ? caseAnswers[cur.id] || {} : {};

    const listHtml = filtered
      .map((c) => {
        const done = completedSet.has(c.id);
        const sel = c.id === activeCaseId;
        return `
          <button type="button" class="case-list-item${sel ? ' active' : ''}" data-case-pick="${escHtml(c.id)}">
            <span class="case-item-title">${done ? '✓ ' : ''}${escHtml(c.title)}</span>
            <span class="metric-key">${escHtml(c.setting)}</span>
          </button>
        `;
      })
      .join('');

    let detailHtml = '<p class="inspector-prose">Select a clinical case vignette to begin ward-round reasoning.</p>';
    if (cur) {
      const renderStepMcq = (stepKey, stepNum, heading, prompt, choices, correctIdx, rationale) => {
        const chosen = ans[stepKey];
        const answered = chosen !== undefined;
        const buttons = choices
          .map((ch, idx) => {
            let cls = 'quiz-choice';
            if (answered) {
              if (idx === correctIdx) cls += ' correct';
              else if (idx === chosen) cls += ' wrong';
            }
            return `<button type="button" class="${cls}" data-case-step="${stepKey}" data-case-choice="${idx}" ${
              answered ? 'disabled' : ''
            }>${escHtml(ch)}</button>`;
          })
          .join('');
        const fb = answered
          ? `<p class="inspector-prose" style="margin-top:8px"><strong>${
              chosen === correctIdx ? 'Correct.' : 'Review:'
            }</strong> ${escHtml(rationale)}</p>`
          : '';
        return `
          <div class="claim-block">
            <div class="metric-key">Step ${stepNum} · ${escHtml(heading)}</div>
            <div class="claim-title" style="margin-top:2px">${escHtml(prompt)}</div>
            ${buttons}
            ${fb}
          </div>
        `;
      };

      const allDone = ans.loc !== undefined && ans.dx !== undefined && ans.mgmt !== undefined;
      if (allDone && !completedSet.has(cur.id)) {
        markCaseCompleted(cur.id);
      }

      detailHtml = `
        <div class="case-detail-pane">
          <div class="inspector-kicker" style="margin-bottom:4px">
            <span>${escHtml(cur.setting)}</span><span aria-hidden="true">·</span><span>${
        completedSet.has(cur.id) ? 'Completed' : 'In Progress'
      }</span>
          </div>
          <h3 class="inspector-title" style="margin-bottom:10px">${escHtml(cur.title)}</h3>
          <div class="claim-block">
            <div class="metric-key">Step 1 · Clinical Vignette &amp; MSE</div>
            <p class="inspector-prose" style="margin-top:4px">${escHtml(cur.vignette)}</p>
            <p class="inspector-prose" style="margin-top:6px"><strong>MSE:</strong> ${escHtml(cur.mse)}</p>
            <div class="chip-bar" style="margin-top:8px">
              <button type="button" class="link-chip primary-chip" id="btn-case-show-3d">Visualize Circuit on 3D Brain</button>
              <button type="button" class="link-chip" id="btn-case-open-disorder">Open Linked Disorder Module</button>
            </div>
          </div>
          ${renderStepMcq('loc', 2, 'Neurocircuitry Localization', cur.localizationPrompt, cur.localizationChoices, cur.localizationAnswer, cur.localizationRationale)}
          ${renderStepMcq('dx', 3, 'Diagnosis & Differential', cur.diagnosisPrompt, cur.diagnosisChoices, cur.diagnosisAnswer, cur.diagnosisRationale)}
          ${renderStepMcq('mgmt', 4, 'Mechanism-Based Management & Monitoring', cur.managementPrompt, cur.managementChoices, cur.managementAnswer, cur.managementRationale)}
          <div class="claim-block">
            <div class="section-label">High-Yield DNB Viva Pearls</div>
            <ul class="source-list">${(cur.vivaPearls || []).map((p) => `<li class="inspector-prose">• ${escHtml(p)}</li>`).join('')}</ul>
            <div class="chip-bar" style="margin-top:8px">
              ${(cur.linkedDrugIds || [])
                .map((did) => `<button type="button" class="link-chip" data-case-drug="${escHtml(did)}">Drug Card: ${escHtml(did)}</button>`)
                .join('')}
              <button type="button" class="link-chip amber-chip" id="btn-case-compare-drugs">Compare Case Drugs</button>
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="chip-bar" style="justify-content:space-between;align-items:center;margin-top:0">
        <div class="chip-bar" style="margin-top:0">
          ${['all', 'PGY-1', 'PGY-2', 'DNB Exam']
            .map(
              (d) =>
                `<button type="button" class="link-chip${caseFilterDiff === d ? ' primary-chip' : ''}" data-case-diff="${d}">${
                  d === 'all' ? `All Cases (${casesData.length})` : d
                }</button>`,
            )
            .join('')}
        </div>
        <span class="metric-val">${completedSet.size} / ${casesData.length} Completed</span>
      </div>
      <div class="lab-split-grid">
        <div class="case-sidebar">${listHtml}</div>
        <div class="case-main">${detailHtml}</div>
      </div>
    `;
  }

  function renderDrugComparatorTab() {
    const clinData = clinicalLayer.getData();
    const allDrugs = clinData.drugs || [];

    const selectorsHtml = [0, 1, 2]
      .map((slot) => {
        const currentId = compareIds[slot] || '';
        const options = [
          slot === 2 ? '<option value="">— None (2-drug view) —</option>' : '',
          ...allDrugs.map(
            (d) =>
              `<option value="${escHtml(d.id)}"${d.id === currentId ? ' selected' : ''}>${escHtml(
                d.genericName || d.id,
              )} (${escHtml((d.drugClass || '').split(';')[0])})</option>`,
          ),
        ].join('');
        return `
          <label class="compare-sel-wrap">
            <span class="metric-key">Agent ${slot + 1}</span>
            <select class="select-input" style="max-width:100%;width:100%" data-cmp-slot="${slot}">${options}</select>
          </label>
        `;
      })
      .join('');

    const presetsHtml = DRUG_COMPARE_PRESETS.map(
      (p, i) => `<button type="button" class="link-chip" data-cmp-preset="${i}">${escHtml(p.label)}</button>`,
    ).join('');

    const selectedDrugs = compareIds
      .filter(Boolean)
      .map((id) => ({
        id,
        clin: allDrugs.find((x) => x.id === id),
        reg: clinicalLayer.getRegDrug(id),
      }))
      .filter((x) => x.clin || x.reg);

    // Union of all receptor IDs across selected drugs
    const unionReceptors = [];
    const seenRec = new Set();
    for (const d of selectedDrugs) {
      for (const rp of d.reg?.receptorProfile || []) {
        if (!seenRec.has(rp.receptorId)) {
          seenRec.add(rp.receptorId);
          unionReceptors.push(rp.receptorId);
        }
      }
    }

    const colHeaders = selectedDrugs
      .map(
        (d) => `
          <th>
            <div style="font-weight:700;color:var(--text-primary)">${escHtml(d.clin?.genericName || d.reg?.generic || d.id)}</div>
            <div class="metric-key" style="font-weight:400">${escHtml(d.clin?.drugClass || d.reg?.classes?.[0] || '')} · ATC ${escHtml(
          d.clin?.atcCode || d.reg?.atc || 'N/A',
        )}</div>
            <div class="chip-bar" style="margin-top:6px">
              <button type="button" class="mini-btn" data-cmp-open="${escHtml(d.id)}">Full Card</button>
              <button type="button" class="mini-btn" data-cmp-3d="${escHtml(d.id)}">3D Sites</button>
            </div>
          </th>
        `,
      )
      .join('');

    const mechRow = selectedDrugs
      .map((d) => `<td>${escHtml(d.reg?.mechanism?.[0]?.text || d.clin?.summary || 'Not available')}</td>`)
      .join('');

    const occRow = selectedDrugs
      .map((d) => `<td>${escHtml(d.reg?.occupancy?.claim?.text || 'Not specified in cited registry')}</td>`)
      .join('');

    const receptorRows = unionReceptors
      .map((rid) => {
        const recObj = clinData.regReceptors.get(rid);
        const cells = selectedDrugs
          .map((d) => {
            const rp = (d.reg?.receptorProfile || []).find((x) => x.receptorId === rid);
            if (!rp) return '<td class="metric-key">—</td>';
            const badgeCls =
              rp.relevance === 'therapeutic' ? 'ev-established' : rp.relevance === 'adverse' ? 'prec-schematic' : 'ev-moderate';
            return `
              <td>
                <div style="display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin-bottom:4px">
                  <span class="badge ${badgeCls}">${escHtml(rp.action)}</span>
                  ${rp.relevance ? `<span class="metric-key">${escHtml(rp.relevance)}</span>` : ''}
                </div>
                <div style="font-size:0.77rem;color:var(--text-secondary)">${escHtml(rp.effect?.text || '')}</div>
              </td>
            `;
          })
          .join('');
        return `
          <tr>
            <th scope="row">
              <div>${escHtml(rid)}</div>
              <div class="metric-key" style="font-weight:400">${escHtml(recObj?.name || '')}</div>
              <button type="button" class="mini-btn" style="margin-top:4px" data-cmp-synapse="${escHtml(rid)}">Synapse</button>
            </th>
            ${cells}
          </tr>
        `;
      })
      .join('');

    const aeRow = selectedDrugs
      .map((d) => {
        if (d.reg?.adverseEffects?.length) {
          return `<td><ul class="source-list">${d.reg.adverseEffects
            .map((ae) => `<li><strong>${escHtml(ae.effect)}:</strong> ${escHtml(ae.mechanism?.text || '')}</li>`)
            .join('')}</ul></td>`;
        }
        return `<td>${escHtml((d.clin?.commonSideEffects || []).join(', ') || 'Not available')}</td>`;
      })
      .join('');

    const monRow = selectedDrugs
      .map((d) => {
        const m = d.reg?.monitoring;
        const text = typeof m === 'object' ? m.text : m;
        return `<td>${escHtml(text || 'Consult IPS CPG / BNF monitoring guidance')}</td>`;
      })
      .join('');

    return `
      <div class="chip-bar" style="margin-top:0">${presetsHtml}</div>
      <div class="compare-selectors">${selectorsHtml}</div>
      <div class="omitted-note" style="margin-top:0">Cite-only policy: Receptor roles reflect cited pharmacology profiles from IPS CPG / IUPHAR / NICE. Unsourced numeric Ki or dose numbers are intentionally withheld.</div>
      <div class="matrix-scroll">
        <table class="compare-table">
          <thead>
            <tr><th style="width:155px">Dimension</th>${colHeaders}</tr>
          </thead>
          <tbody>
            <tr><th scope="row">Core Mechanism</th>${mechRow}</tr>
            <tr><th scope="row">Receptor Occupancy</th>${occRow}</tr>
            ${receptorRows || '<tr><th scope="row">Receptor Profile</th><td colspan="3" class="metric-key">Select drugs with cited receptor registry entries to compare molecular actions.</td></tr>'}
            <tr><th scope="row">Adverse Effects &amp; Mechanism</th>${aeRow}</tr>
            <tr><th scope="row">Clinical Monitoring</th>${monRow}</tr>
          </tbody>
        </table>
      </div>
    `;
  }

  function renderReceptorLookupTab() {
    const clinData = clinicalLayer.getData();
    const cluster = SIDE_EFFECT_CLUSTERS.find((c) => c.id === receptorCluster) || SIDE_EFFECT_CLUSTERS[0];
    const q = receptorQuery.trim().toLowerCase();

    const receptors = [...clinData.regReceptors.values()].filter((r) => {
      if (cluster.receptors && !cluster.receptors.includes(r.id)) return false;
      if (!q) return true;
      const sites = (r.principalSites || []).flatMap((p) => p.where?.atlasLabels || []).join(' ');
      return `${r.id} ${r.name} ${r.family} ${r.signalling?.text || ''} ${sites}`.toLowerCase().includes(q);
    });

    const clusterBtns = SIDE_EFFECT_CLUSTERS.map(
      (c) =>
        `<button type="button" class="link-chip${receptorCluster === c.id ? ' primary-chip' : ''}" data-rec-cluster="${c.id}">${escHtml(
          c.label,
        )}</button>`,
    ).join('');

    const cardsHtml = receptors
      .map((rec) => {
        const drugsActing = [];
        for (const d of clinData.regDrugs.values()) {
          const rp = (d.receptorProfile || []).find((x) => x.receptorId === rec.id);
          if (rp) drugsActing.push({ id: d.id, name: d.generic, action: rp.action, relevance: rp.relevance });
        }
        const sites = [...new Set((rec.principalSites || []).flatMap((p) => p.where?.atlasLabels || []))];
        return `
          <div class="receptor-card">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
              <div>
                <div class="claim-title">${escHtml(rec.name)} <span class="metric-val" style="color:var(--turquoise-ink)">${escHtml(rec.id)}</span></div>
                <div class="metric-key">${escHtml(rec.family || 'Receptor')} · Sites: ${escHtml(sites.join(', ') || 'Diffuse / schematic')}</div>
              </div>
              <div class="chip-bar" style="margin-top:0">
                ${sites.length ? `<button type="button" class="mini-btn" data-rl-3d="${escHtml(rec.id)}">3D Sites</button>` : ''}
                <button type="button" class="mini-btn active" data-rl-syn="${escHtml(rec.id)}">Synaptic Zoom</button>
              </div>
            </div>
            <p class="inspector-prose" style="margin-top:6px">${escHtml(rec.signalling?.text || '')}</p>
            ${
              drugsActing.length
                ? `<div class="chip-bar" style="margin-top:8px">${drugsActing
                    .map(
                      (ad) =>
                        `<button type="button" class="link-chip" data-rl-drug="${escHtml(ad.id)}">${escHtml(ad.name)} · ${escHtml(
                          ad.action,
                        )} (${escHtml(ad.relevance || 'target')})</button>`,
                    )
                    .join('')}</div>`
                : '<div class="metric-key" style="margin-top:6px">No cited registry drugs currently mapped directly.</div>'
            }
          </div>
        `;
      })
      .join('');

    return `
      <div class="dock-filter-row" style="justify-content:space-between">
        <div class="chip-bar" style="margin-top:0">${clusterBtns}</div>
        <input type="search" id="input-rec-search" class="dock-search" placeholder="Search receptor, brain site, GPCR…" value="${escHtml(
          receptorQuery,
        )}" aria-label="Search receptors" />
      </div>
      <div class="receptor-grid">${cardsHtml || '<p class="inspector-prose">No matching receptors.</p>'}</div>
    `;
  }

  function renderDashboardTab() {
    const disIndex = disorderEngine.getIndex ? disorderEngine.getIndex() : [];
    const quizStore = appState.progress.quizAnswers || {};
    let totalAnswered = 0;
    let totalCorrect = 0;
    for (const dMap of Object.values(quizStore)) {
      for (const ans of Object.values(dMap || {})) {
        totalAnswered += 1;
        if (ans.correct) totalCorrect += 1;
      }
    }
    const quizAcc = totalAnswered ? `${Math.round((totalCorrect / totalAnswered) * 100)}%` : '—';
    const ps = appState.progress.pinpointStats;
    const ppAcc = ps.attempts ? `${Math.round((ps.correct / ps.attempts) * 100)}%` : '—';
    const noteEntries = Object.entries(appState.progress.notes || {});
    const starred = appState.progress.starred || [];

    const disorderRows = disIndex
      .map((d) => {
        const dAns = quizStore[d.id] || {};
        const count = Object.keys(dAns).length;
        const corr = Object.values(dAns).filter((x) => x.correct).length;
        const pct = Math.min(100, Math.round((count / 15) * 100));
        return `
          <tr>
            <td><strong>${escHtml(d.name)}</strong><div class="metric-key">${escHtml(d.block)}</div></td>
            <td class="metric-val">${count} answered · ${corr} correct</td>
            <td style="width:140px">
              <div class="loader-track"><div class="loader-fill" style="width:${pct}%"></div></div>
            </td>
            <td style="text-align:right">
              <button type="button" class="mini-btn" data-dash-quiz="${escHtml(d.id)}">Open Quiz</button>
            </td>
          </tr>
        `;
      })
      .join('');

    const notesHtml = noteEntries.length
      ? noteEntries
          .map(
            ([key, text]) => `
              <div class="claim-block">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                  <span class="metric-val" style="color:var(--turquoise-ink)">${escHtml(key)}</span>
                  <button type="button" class="mini-btn" data-dash-jump="${escHtml(key)}">Open</button>
                </div>
                <p class="inspector-prose" style="margin-top:4px">${escHtml(text)}</p>
              </div>
            `,
          )
          .join('')
      : '<p class="inspector-prose">No personal notes saved yet. Open any structure, drug, circuit, or disorder and expand "My Resident Notes" to save viva pearls.</p>';

    const starredHtml = starred.length
      ? `<div class="chip-bar">${starred
          .map((k) => `<button type="button" class="link-chip amber-chip" data-dash-jump="${escHtml(k)}">★ ${escHtml(k)}</button>`)
          .join('')}</div>`
      : '<p class="inspector-prose">No starred high-yield bookmarks yet.</p>';

    const chProg = appState.progress.chapterProgress || {};
    const chVisited = Object.keys(chProg).filter((k) => chProg[k]?.visitedAt).length;
    const pwKeys = Object.keys(appState.progress.pathwayProgress || {}).length;

    return `
      <div class="dash-kpi-grid">
        <div class="dash-kpi"><span class="metric-key">Chapters Visited</span><span class="dash-kpi-val">${chVisited} / 14</span></div>
        <div class="dash-kpi"><span class="metric-key">Quiz Questions Answered</span><span class="dash-kpi-val">${totalAnswered} <small>(${quizAcc})</small></span></div>
        <div class="dash-kpi"><span class="metric-key">Clinical Case Rounds</span><span class="dash-kpi-val">${appState.progress.completedCases.length} / ${casesData.length}</span></div>
        <div class="dash-kpi"><span class="metric-key">3D Pinpoint Mastered</span><span class="dash-kpi-val">${ps.masteredIds.length} / ${PINPOINT_PROMPTS.length} <small>(${ppAcc})</small></span></div>
        <div class="dash-kpi"><span class="metric-key">Pathways Started</span><span class="dash-kpi-val">${pwKeys} / 30</span></div>
        <div class="dash-kpi"><span class="metric-key">Flashcards Known / Notes</span><span class="dash-kpi-val">${appState.progress.knownCards.length} · ${noteEntries.length} notes</span></div>
      </div>

      <div class="chip-bar" style="justify-content:space-between;align-items:center">
        <button type="button" class="link-chip primary-chip" id="btn-dash-start-pinpoint">Launch 3D Anatomy Pinpoint Drill</button>
        <div class="chip-bar" style="margin-top:0">
          <button type="button" class="mini-btn" id="btn-export-progress">Export Study Backup (.json)</button>
          <label class="mini-btn file-btn" style="display:inline-flex;align-items:center">
            Import Backup
            <input type="file" id="input-import-progress" accept=".json" aria-label="Import study progress JSON" />
          </label>
        </div>
      </div>

      <div>
        <div class="section-label">Disorder Quiz Mastery (${disIndex.length} ICD-11 Modules)</div>
        <div class="matrix-scroll">
          <table class="compare-table">
            <tbody>${disorderRows}</tbody>
          </table>
        </div>
      </div>

      <div>
        <div class="section-label">High-Yield Starred Bookmarks (${starred.length})</div>
        ${starredHtml}
      </div>

      <div>
        <div class="section-label">My Resident Notebook (${noteEntries.length})</div>
        ${notesHtml}
      </div>
    `;
  }

  function renderPathwaysGuideTab() {
    const circuits = clinicalLayer.getData().circuits || [];
    const c3dMap = new Map(circuitEngine.getCircuits().map((c) => [c.id, c]));
    const q = pathwayQuery.trim().toLowerCase();
    const filtered = circuits.filter((c) => {
      if (pathwayCat !== 'all' && c.category !== pathwayCat) return false;
      if (!q) return true;
      const hay = `${c.name} ${c.primaryTransmitter || ''} ${c.originToTarget || ''} ${c.function || ''} ${c.hyperactivityEffect || ''} ${c.hypoactivityEffect || ''} ${c.mnemonic || ''} ${(c.linkedSyndromes || []).join(' ')} ${(c.linkedDrugs || []).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });

    const catButtons = [
      ['all', `All (${circuits.length})`],
      ['dopamine_motor', 'Dopamine & Motor'],
      ['monoamines_ach', 'Monoamines & ACh'],
      ['limbic_stress', 'Limbic & Stress'],
      ['networks_tracts', 'Networks & Loops'],
    ]
      .map(
        ([k, lbl]) =>
          `<button type="button" class="mini-btn${pathwayCat === k ? ' active' : ''}" data-pg-cat="${k}">${lbl}</button>`,
      )
      .join('');

    let bodyHtml = '';
    if (!filtered.length) {
      bodyHtml = '<p class="inspector-prose">No pathways match your filter.</p>';
    } else if (pathwayViewMode === 'table') {
      const rows = filtered
        .map((c) => {
          const c3d = c3dMap.get(c.id);
          return `
            <tr>
              <td>
                <div style="display:flex;align-items:center;gap:6px">
                  <span class="swatch-tiny" style="background:${escHtml(c3d?.color || '#0f766e')}"></span>
                  <strong>${escHtml(c.name)}</strong>
                </div>
                <div class="metric-key" style="margin-top:2px">${escHtml(c.categoryLabel || '')}</div>
              </td>
              <td><code>${escHtml(c.originToTarget || '—')}</code><div class="metric-key" style="margin-top:4px">${escHtml(c.primaryTransmitter || '')}</div></td>
              <td><span class="pg-state-label-hi">▲</span> ${escHtml(c.hyperactivityEffect || '—')}</td>
              <td><span class="pg-state-label-lo">▼</span> ${escHtml(c.hypoactivityEffect || '—')}</td>
              <td>
                <div style="display:flex;flex-direction:column;gap:4px">
                  ${c3d ? `<button type="button" class="mini-btn active" data-pg-3d="${escHtml(c.id)}">3D View</button>` : ''}
                  <button type="button" class="mini-btn" data-pg-open="${escHtml(c.id)}">Full Sheet</button>
                </div>
              </td>
            </tr>
          `;
        })
        .join('');
      bodyHtml = `
        <div class="matrix-scroll" style="max-height:58vh">
          <table class="compare-table">
            <thead>
              <tr>
                <th style="min-width:190px">Pathway</th>
                <th style="min-width:200px">Route &amp; Primary Signals</th>
                <th style="min-width:185px">Hyperactive / Excess</th>
                <th style="min-width:185px">Hypoactive / Blockade</th>
                <th style="min-width:96px">Explore</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    } else {
      bodyHtml = `<div class="pathway-guide-cards" style="max-height:58vh;overflow-y:auto;padding-right:4px">
        ${filtered
          .map((c) => {
            const c3d = c3dMap.get(c.id);
            return `
              <article class="pg-card">
                <div class="pg-card-head">
                  <span class="swatch-tiny" style="background:${escHtml(c3d?.color || '#0f766e')};margin-top:5px"></span>
                  <div>
                    <div class="pg-card-title">${escHtml(c.name)}</div>
                    <div class="pg-card-cat">${escHtml(c.categoryLabel || '')} · ${escHtml(c.primaryTransmitter || '')}</div>
                  </div>
                </div>
                <div class="pg-card-route">${escHtml(c.originToTarget || '')}</div>
                <p class="inspector-prose">${escHtml(c.function || '')}</p>
                <div class="pg-state-row">
                  <div><span class="pg-state-label-hi">▲ Excess:</span> ${escHtml((c.hyperactivityEffect || '').slice(0, 130))}${(c.hyperactivityEffect || '').length > 130 ? '…' : ''}</div>
                  <div><span class="pg-state-label-lo">▼ Low / Blocked:</span> ${escHtml((c.hypoactivityEffect || '').slice(0, 130))}${(c.hypoactivityEffect || '').length > 130 ? '…' : ''}</div>
                </div>
                ${c.mnemonic ? `<div class="pathway-mnemonic" style="font-size:0.74rem;padding:6px 9px">${escHtml(c.mnemonic)}</div>` : ''}
                <div class="chip-bar" style="margin-top:auto">
                  ${c3d ? `<button type="button" class="link-chip primary-chip" data-pg-3d="${escHtml(c.id)}">Show on 3D Brain</button>` : ''}
                  <button type="button" class="link-chip" data-pg-open="${escHtml(c.id)}">Full Study Sheet (${(c.route || []).length} hops)</button>
                </div>
              </article>
            `;
          })
          .join('')}
      </div>`;
    }

    return `
      <div class="dock-filter-row" style="flex-wrap:wrap;gap:8px;margin-bottom:10px">
        <input type="search" id="input-pg-search" class="dock-search" style="min-width:220px" placeholder="Search pathway, transmitter, drug, or syndrome…" value="${escHtml(pathwayQuery)}" aria-label="Search pathways guide" />
        <div style="display:flex;gap:4px;flex-wrap:wrap">${catButtons}</div>
        <div style="display:flex;gap:4px;margin-left:auto" role="group" aria-label="Pathways view mode">
          <button type="button" class="mini-btn${pathwayViewMode === 'cards' ? ' active' : ''}" data-pg-view="cards">Cards</button>
          <button type="button" class="mini-btn${pathwayViewMode === 'table' ? ' active' : ''}" data-pg-view="table">Master Table</button>
        </div>
      </div>
      ${bodyHtml}
    `;
  }

  function renderLabModal() {
    const body = document.getElementById('resident-lab-body');
    if (!body) return;

    const tabsHtml = `
      <div class="subtabs-bar" role="tablist" aria-label="Resident Study Lab sections" style="margin-bottom:4px">
        <button type="button" class="subtab-btn${activeTab === 'pathways' ? ' active' : ''}" data-lab-tab="pathways">Pathways Guide (19)</button>
        <button type="button" class="subtab-btn${activeTab === 'cases' ? ' active' : ''}" data-lab-tab="cases">Clinical Case Rounds (10)</button>
        <button type="button" class="subtab-btn${activeTab === 'compare' ? ' active' : ''}" data-lab-tab="compare">Drug Comparator (39)</button>
        <button type="button" class="subtab-btn${activeTab === 'receptors' ? ' active' : ''}" data-lab-tab="receptors">Receptor → Side-Effect Map</button>
        <button type="button" class="subtab-btn${activeTab === 'dashboard' ? ' active' : ''}" data-lab-tab="dashboard">DNB Readiness &amp; Notebook</button>
        <button type="button" class="subtab-btn" id="btn-lab-launch-drill" style="margin-left:auto;color:var(--amber-ink)">3D Pinpoint Drill ↗</button>
      </div>
    `;

    let contentHtml = '';
    if (activeTab === 'pathways') contentHtml = renderPathwaysGuideTab();
    else if (activeTab === 'cases') contentHtml = renderCasesTab();
    else if (activeTab === 'compare') contentHtml = renderDrugComparatorTab();
    else if (activeTab === 'receptors') contentHtml = renderReceptorLookupTab();
    else contentHtml = renderDashboardTab();

    body.innerHTML = tabsHtml + contentHtml;

    // Tab switching
    body.querySelectorAll('[data-lab-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.labTab;
        renderLabModal();
      });
    });
    document.getElementById('btn-lab-launch-drill')?.addEventListener('click', () => startPinpointDrill('all'));

    // Pathways Guide handlers
    body.querySelectorAll('[data-pg-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pathwayCat = btn.dataset.pgCat;
        renderLabModal();
      });
    });
    body.querySelectorAll('[data-pg-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pathwayViewMode = btn.dataset.pgView;
        renderLabModal();
      });
    });
    const pgInp = document.getElementById('input-pg-search');
    pgInp?.addEventListener('input', () => {
      pathwayQuery = pgInp.value;
      const pos = pgInp.selectionStart;
      renderLabModal();
      const next = document.getElementById('input-pg-search');
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });
    body.querySelectorAll('[data-pg-3d]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('resident-lab-modal')?.classList.remove('open');
        // Note: data-pg-3d maps to dataset['pg-3d'] (camelCase only applies before letters)
        const circuitId = btn.getAttribute('data-pg-3d');
        if (!circuitId) return;
        // Launch the in-brain station walkthrough (pins + sticky notes in 3D)
        onJumpEntity?.(`circuits-walk:${circuitId}`);
      });
    });
    body.querySelectorAll('[data-pg-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('resident-lab-modal')?.classList.remove('open');
        onJumpEntity?.(`circuits:${btn.dataset.pgOpen}`);
      });
    });

    // Cases tab handlers
    body.querySelectorAll('[data-case-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        caseFilterDiff = btn.dataset.caseDiff;
        renderLabModal();
      });
    });
    body.querySelectorAll('[data-case-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeCaseId = btn.dataset.casePick;
        renderLabModal();
      });
    });
    body.querySelectorAll('[data-case-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!activeCaseId) return;
        if (!caseAnswers[activeCaseId]) caseAnswers[activeCaseId] = {};
        caseAnswers[activeCaseId][btn.dataset.caseStep] = Number(btn.dataset.caseChoice);
        renderLabModal();
      });
    });
    document.getElementById('btn-case-show-3d')?.addEventListener('click', () => {
      const cur = casesData.find((c) => c.id === activeCaseId);
      if (!cur) return;
      document.getElementById('resident-lab-modal')?.classList.remove('open');
      if (cur.circuit3dId) circuitEngine.activateCircuitById(cur.circuit3dId);
      else if (cur.highlightLabels?.length) {
        circuitEngine.activateCustomPathway({ labels: cur.highlightLabels, colorHex: '#f59e0b', ghost: 0.08 });
      }
    });
    document.getElementById('btn-case-open-disorder')?.addEventListener('click', () => {
      const cur = casesData.find((c) => c.id === activeCaseId);
      if (!cur?.disorderId) return;
      document.getElementById('resident-lab-modal')?.classList.remove('open');
      onJumpEntity?.(`disorder:${cur.disorderId}`);
    });
    body.querySelectorAll('[data-case-drug]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('resident-lab-modal')?.classList.remove('open');
        onJumpEntity?.(`drugs:${btn.dataset.caseDrug}`);
      });
    });
    document.getElementById('btn-case-compare-drugs')?.addEventListener('click', () => {
      const cur = casesData.find((c) => c.id === activeCaseId);
      if (cur?.linkedDrugIds?.length) {
        compareIds = cur.linkedDrugIds.slice(0, 3);
        activeTab = 'compare';
        renderLabModal();
      }
    });

    // Drug comparator handlers
    body.querySelectorAll('[data-cmp-slot]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const slot = Number(sel.dataset.cmpSlot);
        compareIds[slot] = sel.value || '';
        renderLabModal();
      });
    });
    body.querySelectorAll('[data-cmp-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = DRUG_COMPARE_PRESETS[Number(btn.dataset.cmpPreset)];
        if (p) {
          compareIds = [...p.ids];
          renderLabModal();
        }
      });
    });
    body.querySelectorAll('[data-cmp-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('resident-lab-modal')?.classList.remove('open');
        onJumpEntity?.(`drugs:${btn.dataset.cmpOpen}`);
      });
    });
    body.querySelectorAll('[data-cmp-3d]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('resident-lab-modal')?.classList.remove('open');
        clinicalLayer.showDrugSitesOn3D(btn.dataset.cmp3d);
      });
    });
    body.querySelectorAll('[data-cmp-synapse]').forEach((btn) => {
      btn.addEventListener('click', () => {
        clinicalLayer.openSynapticZoom(btn.dataset.cmpSynapse);
      });
    });

    // Receptor lookup handlers
    body.querySelectorAll('[data-rec-cluster]').forEach((btn) => {
      btn.addEventListener('click', () => {
        receptorCluster = btn.dataset.recCluster;
        renderLabModal();
      });
    });
    const recInp = document.getElementById('input-rec-search');
    recInp?.addEventListener('input', () => {
      receptorQuery = recInp.value;
      const pos = recInp.selectionStart;
      renderLabModal();
      const nextInp = document.getElementById('input-rec-search');
      if (nextInp) {
        nextInp.focus();
        nextInp.setSelectionRange(pos, pos);
      }
    });
    body.querySelectorAll('[data-rl-3d]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('resident-lab-modal')?.classList.remove('open');
        clinicalLayer.showReceptorSitesOn3D(btn.dataset.rl3d);
      });
    });
    body.querySelectorAll('[data-rl-syn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        clinicalLayer.openSynapticZoom(btn.dataset.rlSyn);
      });
    });
    body.querySelectorAll('[data-rl-drug]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('resident-lab-modal')?.classList.remove('open');
        onJumpEntity?.(`drugs:${btn.dataset.rlDrug}`);
      });
    });

    // Dashboard handlers
    document.getElementById('btn-dash-start-pinpoint')?.addEventListener('click', () => startPinpointDrill('all'));
    body.querySelectorAll('[data-dash-quiz]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('resident-lab-modal')?.classList.remove('open');
        onJumpEntity?.(`disorder-quiz:${btn.dataset.dashQuiz}`);
      });
    });
    body.querySelectorAll('[data-dash-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('resident-lab-modal')?.classList.remove('open');
        onJumpEntity?.(btn.dataset.dashJump);
      });
    });
    document.getElementById('btn-export-progress')?.addEventListener('click', () => {
      const blob = new Blob([exportStudyProgressJson()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `neurocircuitry-resident-progress-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      announceSR('Exported resident study backup JSON.');
    });
    document.getElementById('input-import-progress')?.addEventListener('change', async (e) => {
      const file = e.currentTarget.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        importStudyProgressJson(text);
        renderLabModal();
        announceSR('Imported resident study backup successfully.');
      } catch {
        announceSR('Could not import study backup: invalid JSON file.');
      }
    });
  }

  return {
    openResidentLab,
    startPinpointDrill,
    stopPinpointDrill,
    handleStructureClick,
  };
}
