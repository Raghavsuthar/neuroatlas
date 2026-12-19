import {
  appState,
  escHtml,
  isStarred,
  toggleStar,
  markFlashcardKnown,
  getResidentNote,
  announceSR,
} from './state.js';

export function createRevisionTools({ disorderEngine, clinicalLayer }) {
  let deck = [];
  let deckIndex = 0;
  let revealed = false;
  let filterStarredOnly = false;
  let filterCategory = 'all'; // 'all' | 'quiz' | 'drugs' | 'circuits'
  let deckLoadedDisorders = false;

  async function buildDeck() {
    await Promise.all([clinicalLayer.ensureLoaded(), disorderEngine.ensureIndex(), disorderEngine.ensureRegistries()]);

    // Ensure at least current disorder or core high-yield disorders are loaded for flashcards
    const loadedDisorders = disorderEngine.getLoadedDisorders();
    if (!deckLoadedDisorders) {
      const toLoad = new Set();
      if (disorderEngine.getCurrentDisorder()) toLoad.add(disorderEngine.getCurrentDisorder().id);
      for (const key of appState.progress.starred) {
        if (key.startsWith('disorder:')) toLoad.add(key.slice('disorder:'.length));
      }
      if (toLoad.size === 0) {
        toLoad.add('schizophrenia');
        toLoad.add('mdd');
        toLoad.add('bipolar-1');
      }
      await Promise.allSettled([...toLoad].map((id) => disorderEngine.loadDisorderData(id)));
      deckLoadedDisorders = true;
    }

    const cards = [];
    const allLoadedDisorders = disorderEngine.getLoadedDisorders();

    // 1. Auto-generated flashcards from Disorder Quiz items
    for (const d of allLoadedDisorders) {
      for (const q of d.quiz || []) {
        const answerText = Array.isArray(q.choices) && q.choices[q.answer] !== undefined ? q.choices[q.answer] : '';
        cards.push({
          id: `quiz:${d.id}:${q.id}`,
          starKey: `quiz:${d.id}:${q.id}`,
          parentStarKey: `disorder:${d.id}`,
          category: 'quiz',
          tag: `${d.name} · ${q.topic || 'DNB Quiz'}`,
          front: q.question,
          back: answerText ? `${answerText} — ${q.explanation || ''}` : q.explanation || '',
          sourceIds: q.sourceIds || [],
        });
      }
    }

    // 2. Auto-generated flashcards from Psychotropics (cite-only, zero unsourced Ki)
    const clinData = clinicalLayer.getData();
    for (const drug of clinData.drugs || []) {
      const reg = clinData.regDrugs.get(drug.id);
      const targets = reg?.receptorProfile?.length
        ? reg.receptorProfile.map((rp) => `${rp.receptorId} (${rp.action})`).join(', ')
        : (drug.receptorTargets || []).map((rt) => `${rt.target} (${rt.action})`).join(', ');
      const pearl = drug.clinicalPearls || reg?.mechanism?.[0]?.text || drug.summary || 'Not available';
      cards.push({
        id: `drug:${drug.id}`,
        starKey: `drugs:${drug.id}`,
        parentStarKey: `drugs:${drug.id}`,
        category: 'drugs',
        tag: `Psychopharmacology · ${drug.drugClass || 'Medication'}`,
        front: `What are the primary receptor actions and high-yield clinical pearl for ${drug.genericName}?`,
        back: `Targets: ${targets || 'See drug card'}. Pearl: ${pearl}`,
        sourceIds: reg?.mechanism?.[0]?.sourceIds || [],
      });
    }

    // 3. Auto-generated flashcards from Psychiatric & Neuroanatomical Pathways (routes, states & viva Q&A)
    for (const circ of clinData.circuits || []) {
      const routeSummary = (circ.route || []).length
        ? circ.route.map((h) => `${h.step}. ${h.structure} (${h.transmitter})`).join(' → ')
        : (circ.brainStructures || []).join(', ');
      cards.push({
        id: `circuit:${circ.id}`,
        starKey: `circuits:${circ.id}`,
        parentStarKey: `circuits:${circ.id}`,
        category: 'circuits',
        tag: `Pathway · ${circ.categoryLabel || circ.tierCode || 'Circuit'}`,
        front: `Trace the route and core clinical function of the ${circ.name}.`,
        back: `Route: ${routeSummary}. Function: ${circ.function || circ.description}${circ.mnemonic ? ` | Memory Anchor: ${circ.mnemonic}` : ''}`,
        sourceIds: [],
      });
      if (circ.hyperactivityEffect && circ.hypoactivityEffect) {
        cards.push({
          id: `circuit-state:${circ.id}`,
          starKey: `circuits:${circ.id}`,
          parentStarKey: `circuits:${circ.id}`,
          category: 'circuits',
          tag: `Hyper vs Hypo · ${circ.name}`,
          front: `Contrast excess (hyperactivity) versus reduced/blocked tone (hypoactivity) in the ${circ.name}.`,
          back: `Excess: ${circ.hyperactivityEffect} | Low/Blocked: ${circ.hypoactivityEffect}`,
          sourceIds: [],
        });
      }
      for (let vi = 0; vi < (circ.vivaQuestions || []).length; vi++) {
        const vq = circ.vivaQuestions[vi];
        cards.push({
          id: `circuit-viva:${circ.id}:${vi}`,
          starKey: `circuits:${circ.id}`,
          parentStarKey: `circuits:${circ.id}`,
          category: 'circuits',
          tag: `DNB Viva · ${circ.name}`,
          front: vq.q,
          back: vq.a,
          sourceIds: [],
        });
      }
    }

    deck = cards;
    return deck;
  }

  function getFilteredDeck() {
    return deck.filter((c) => {
      if (filterCategory !== 'all' && c.category !== filterCategory) return false;
      if (filterStarredOnly) {
        return isStarred(c.starKey) || isStarred(c.parentStarKey);
      }
      return true;
    });
  }

  function renderModalContent() {
    const bodyEl = document.getElementById('revision-body');
    if (!bodyEl) return;

    const filtered = getFilteredDeck();
    if (deckIndex >= filtered.length) deckIndex = Math.max(0, filtered.length - 1);
    const knownSet = new Set(appState.progress.knownCards || []);
    const knownCount = filtered.filter((c) => knownSet.has(c.id)).length;
    const card = filtered[deckIndex] || null;

    const filterBar = `
      <div class="chip-bar" style="justify-content:space-between;align-items:center">
        <div class="chip-bar" style="margin-top:0">
          <button type="button" class="link-chip${filterCategory === 'all' ? ' primary-chip' : ''}" data-rev-cat="all">All (${deck.length})</button>
          <button type="button" class="link-chip${filterCategory === 'quiz' ? ' primary-chip' : ''}" data-rev-cat="quiz">Disorder Qs</button>
          <button type="button" class="link-chip${filterCategory === 'drugs' ? ' primary-chip' : ''}" data-rev-cat="drugs">Drugs</button>
          <button type="button" class="link-chip${filterCategory === 'circuits' ? ' primary-chip' : ''}" data-rev-cat="circuits">Circuits</button>
        </div>
        <button type="button" class="link-chip${filterStarredOnly ? ' amber-chip' : ''}" id="btn-rev-starred">★ High-Yield Starred Only</button>
      </div>
      <div class="metric-row">
        <div class="metric-cell"><span class="metric-key">Card Progress</span><span class="metric-val">${filtered.length ? `${deckIndex + 1} / ${filtered.length}` : '0 / 0'}</span></div>
        <div class="metric-cell"><span class="metric-key">Marked Known</span><span class="metric-val">${knownCount} / ${filtered.length}</span></div>
      </div>
    `;

    let stageHtml = '';
    if (!card) {
      stageHtml = `
        <div class="flashcard-stage">
          <p class="inspector-prose">${
            filterStarredOnly
              ? 'No starred items in this filter yet. Star any disorder, drug, circuit, or flashcard using ★ to build your high-yield exam deck.'
              : 'No flashcards available in this category.'
          }</p>
        </div>
      `;
    } else {
      const cardKnown = knownSet.has(card.id);
      const cardStarred = isStarred(card.starKey);
      stageHtml = `
        <div class="flashcard-stage">
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
              <span class="badge ev-strong">${escHtml(card.tag)}</span>
              <div style="display:flex;gap:6px;align-items:center">
                ${cardKnown ? '<span class="badge ev-established">Known</span>' : ''}
                <button type="button" class="mini-btn${cardStarred ? ' active' : ''}" id="btn-card-star" aria-label="Star this flashcard">${cardStarred ? '★ Starred' : '☆ Star'}</button>
              </div>
            </div>
            <div class="flashcard-q">${escHtml(card.front)}</div>
            ${revealed ? `<div class="flashcard-a">${escHtml(card.back)}</div>` : ''}
          </div>
          <div class="chip-bar" style="justify-content:space-between;align-items:center">
            <div class="chip-bar" style="margin-top:0">
              <button type="button" class="link-chip primary-chip" id="btn-card-flip">${revealed ? 'Hide Answer (Space)' : 'Reveal Answer (Space)'}</button>
              ${
                revealed
                  ? `<button type="button" class="link-chip${cardKnown ? ' primary-chip' : ''}" id="btn-card-known">Mark Known</button>
                     <button type="button" class="link-chip amber-chip" id="btn-card-again">Review Again</button>`
                  : ''
              }
            </div>
            <div class="chip-bar" style="margin-top:0">
              <button type="button" class="mini-btn" id="btn-card-prev" ${deckIndex <= 0 ? 'disabled' : ''}>← Prev</button>
              <button type="button" class="mini-btn" id="btn-card-next" ${deckIndex >= filtered.length - 1 ? 'disabled' : ''}>Next →</button>
            </div>
          </div>
        </div>
      `;
    }

    const loadAllBtn = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <span class="metric-key">Tip: Open any disorder or click "Load All 11 Disorders" to include every DNB quiz question.</span>
        <button type="button" class="mini-btn" id="btn-rev-load-all">Load All 11 Disorders</button>
      </div>
    `;

    bodyEl.innerHTML = filterBar + stageHtml + loadAllBtn;

    bodyEl.querySelectorAll('[data-rev-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        filterCategory = btn.dataset.revCat;
        deckIndex = 0;
        revealed = false;
        renderModalContent();
      });
    });

    document.getElementById('btn-rev-starred')?.addEventListener('click', () => {
      filterStarredOnly = !filterStarredOnly;
      deckIndex = 0;
      revealed = false;
      renderModalContent();
    });

    document.getElementById('btn-card-flip')?.addEventListener('click', () => {
      revealed = !revealed;
      renderModalContent();
    });

    document.getElementById('btn-card-star')?.addEventListener('click', () => {
      if (!card) return;
      toggleStar(card.starKey);
      renderModalContent();
    });

    document.getElementById('btn-card-known')?.addEventListener('click', () => {
      if (!card) return;
      markFlashcardKnown(card.id, true);
      if (deckIndex < filtered.length - 1) deckIndex += 1;
      revealed = false;
      renderModalContent();
    });

    document.getElementById('btn-card-again')?.addEventListener('click', () => {
      if (!card) return;
      markFlashcardKnown(card.id, false);
      if (deckIndex < filtered.length - 1) deckIndex += 1;
      revealed = false;
      renderModalContent();
    });

    document.getElementById('btn-card-prev')?.addEventListener('click', () => {
      if (deckIndex > 0) {
        deckIndex -= 1;
        revealed = false;
        renderModalContent();
      }
    });

    document.getElementById('btn-card-next')?.addEventListener('click', () => {
      if (deckIndex < filtered.length - 1) {
        deckIndex += 1;
        revealed = false;
        renderModalContent();
      }
    });

    document.getElementById('btn-rev-load-all')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Loading all 11 disorders…';
      const idx = await disorderEngine.ensureIndex();
      await Promise.allSettled(idx.map((item) => disorderEngine.loadDisorderData(item.id)));
      deckLoadedDisorders = true;
      await buildDeck();
      renderModalContent();
    });
  }

  async function openRevisionModal() {
    const modal = document.getElementById('revision-modal');
    const bodyEl = document.getElementById('revision-body');
    if (!modal || !bodyEl) return;
    bodyEl.innerHTML = '<p class="inspector-prose">Building DNB exam revision deck…</p>';
    modal.classList.add('open');
    await buildDeck();
    deckIndex = 0;
    revealed = false;
    renderModalContent();
    announceSR('Opened DNB exam revision flashcards.');
  }

  function handleRevisionKey(e) {
    const modal = document.getElementById('revision-modal');
    if (!modal?.classList.contains('open')) return false;
    if (e.code === 'Space') {
      e.preventDefault();
      revealed = !revealed;
      renderModalContent();
      return true;
    }
    if (e.key === 'ArrowRight') {
      const filtered = getFilteredDeck();
      if (deckIndex < filtered.length - 1) {
        deckIndex += 1;
        revealed = false;
        renderModalContent();
      }
      return true;
    }
    if (e.key === 'ArrowLeft') {
      if (deckIndex > 0) {
        deckIndex -= 1;
        revealed = false;
        renderModalContent();
      }
      return true;
    }
    return false;
  }

  /* =======================================================================
     PRINTABLE ONE-PAGE REVISION SUMMARY (DISORDER / DRUG / SYNDROME)
     ======================================================================= */

  function openPrintSummary(payload) {
    const sheet = document.getElementById('print-summary-sheet');
    if (!sheet || !payload) return;

    const footerNote =
      '<p style="margin-top:14px;font-size:8pt;color:#475569;border-top:1px solid #cbd5e1;padding-top:6px">NeuroCircuitry Atlas · Educational reference only, not for clinical diagnosis or prescribing. 3D Anatomy: Z-Anatomy / BodyParts3D (CC BY-SA 4.0). Always verify dosing and clinical decisions against current IPS CPG / national prescribing guidelines.</p>';

    if (payload.kind === 'disorder' && payload.disorder) {
      const d = payload.disorder;
      const regs = payload.registries;
      const overview = (d.overview || []).map((c) => `<li>${escHtml(c.text)} <em>[${escHtml(c.evidence)}]</em></li>`).join('');
      const domains = (d.symptomDomains || [])
        .map((s) => `<li><strong>${escHtml(s.name)}:</strong> ${escHtml(s.description?.text || '')}</li>`)
        .join('');
      const circuits = (d.circuits || [])
        .map((c) => `<li><strong>${escHtml(c.name || c.id)}:</strong> ${escHtml(c.function?.text || '')}</li>`)
        .join('');
      const treatments = (d.treatments || [])
        .map((tid) => {
          const t = regs?.treatments?.get(tid);
          if (!t) return '';
          return `<li><strong>${escHtml(t.name || tid)}</strong> (${escHtml(t.indication?.line || t.kind || '')}): ${escHtml(
            t.mechanismLevels?.molecular?.text || t.mechanismLevels?.circuit?.text || '',
          )}</li>`;
        })
        .join('');

      const userNote = getResidentNote(`disorder:${d.id}`);
      sheet.innerHTML = `
        <h1>${escHtml(d.name)} — One-Page Revision Summary</h1>
        <p><strong>Block:</strong> ${escHtml(d.block || '')} · <strong>ICD-11:</strong> ${escHtml(d.icd11?.code || 'N/A')} · <strong>DSM-5-TR:</strong> ${escHtml(d.dsm5tr?.code || 'N/A')}</p>
        <h2>Clinical Overview</h2><ul>${overview}</ul>
        <h2>Psychopathology Domains</h2><ul>${domains}</ul>
        <h2>Key Neurocircuitry</h2><ul>${circuits}</ul>
        <h2>Evidence-Based Treatments</h2><ul>${treatments}</ul>
        ${userNote ? `<h2>My Resident Notes</h2><p>${escHtml(userNote)}</p>` : ''}
        ${footerNote}
      `;
    } else if (payload.kind === 'drugs' && payload.item) {
      const item = payload.item;
      const reg = payload.regDrug;
      const receptors = reg?.receptorProfile?.length
        ? reg.receptorProfile
            .map(
              (rp) =>
                `<li><strong>${escHtml(rp.receptorId)}</strong> (${escHtml(rp.action)})${
                  rp.kiNm !== undefined && rp.kiSourceId ? ` · Ki ${escHtml(rp.kiNm)} nM` : ''
                }: ${escHtml(rp.effect?.text || '')}</li>`,
            )
            .join('')
        : (item.receptorTargets || [])
            .map((rt) => `<li><strong>${escHtml(rt.target)}</strong> (${escHtml(rt.action)}): ${escHtml(rt.clinicalRelevance || '')}</li>`)
            .join('');

      const adverse = reg?.adverseEffects?.length
        ? reg.adverseEffects.map((ae) => `<li><strong>${escHtml(ae.effect)}:</strong> ${escHtml(ae.mechanism?.text || '')}</li>`).join('')
        : (item.commonSideEffects || []).map((se) => `<li>${escHtml(se)}</li>`).join('');

      const monText = reg?.monitoring ? (typeof reg.monitoring === 'object' ? reg.monitoring.text : reg.monitoring) : '';
      const userNote = getResidentNote(`drugs:${item.id}`);
      sheet.innerHTML = `
        <h1>${escHtml(item.genericName || item.name)} — Psychopharmacology Revision Card</h1>
        <p><strong>Class:</strong> ${escHtml(item.drugClass || '')} · <strong>ATC:</strong> ${escHtml(item.atcCode || reg?.atc || 'N/A')}</p>
        <h2>Mechanism &amp; Summary</h2>
        <p>${escHtml(reg?.mechanism?.[0]?.text || item.summary || 'Not available')}</p>
        ${reg?.occupancy?.claim?.text ? `<p><strong>Occupancy Pearl:</strong> ${escHtml(reg.occupancy.claim.text)}</p>` : ''}
        <h2>Receptor Profile (Cite-Only)</h2><ul>${receptors}</ul>
        <h2>Adverse Effects &amp; Monitoring</h2><ul>${adverse}</ul>
        ${monText ? `<p><strong>Monitoring:</strong> ${escHtml(monText)}</p>` : ''}
        ${reg?.indiaNotes ? `<p><strong>India / IPS Context:</strong> ${escHtml(reg.indiaNotes)}</p>` : ''}
        ${item.clinicalPearls ? `<h2>High-Yield Clinical Pearl</h2><p>${escHtml(item.clinicalPearls)}</p>` : ''}
        ${userNote ? `<h2>My Resident Notes</h2><p>${escHtml(userNote)}</p>` : ''}
        ${footerNote}
      `;
    } else if (payload.kind === 'syndromes' && payload.item) {
      const s = payload.item;
      const userNote = getResidentNote(`syndromes:${s.id}`);
      sheet.innerHTML = `
        <h1>${escHtml(s.name)} — Clinical Syndrome Revision Card</h1>
        <p><strong>Category:</strong> ${escHtml(s.category || '')} · <strong>ICD-11:</strong> ${escHtml(s.icd11Code || 'N/A')} · <strong>DSM-5-TR:</strong> ${escHtml(s.dsm5Code || 'N/A')}</p>
        <h2>Summary</h2><p>${escHtml(s.summary || s.clinicalDefinition || '')}</p>
        <h2>Pathophysiological Hallmark</h2><p>${escHtml(s.primaryPathophysiologicalHallmark || '')}</p>
        ${userNote ? `<h2>My Resident Notes</h2><p>${escHtml(userNote)}</p>` : ''}
        ${footerNote}
      `;
    }

    window.print();
  }

  return {
    openRevisionModal,
    openPrintSummary,
    handleRevisionKey,
  };
}
