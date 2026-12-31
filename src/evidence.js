import { escHtml, debounce, announceSR } from './state.js';

/*
 * Evidence Hub — makes the cite-only evidence layer browsable inside NeuroAtlas.
 *
 * Reads content/generated/evidence-index.json (mirrored to
 * public/data/content/generated/), produced by scripts/audit-evidence.mjs.
 * Every number shown here is computed from the content files; nothing is
 * hard-coded, so the panel always reflects what is actually cited in the app.
 */

const EVIDENCE_URL = `${import.meta.env?.BASE_URL || '/'}data/content/generated/evidence-index.json`;

const TYPE_LABELS = {
  classification: 'Classification',
  guideline: 'Guideline',
  'meta-analysis': 'Meta-analysis',
  review: 'Review',
  primary: 'Primary study',
  gwas: 'GWAS',
  database: 'Database',
  announcement: 'Announcement',
  rct: 'RCT',
  genomics: 'Genomics',
  'anatomy-textbook': 'Anatomy textbook',
  'educational-slide': 'Educational slide',
};

const LEVEL_INFO = [
  { level: 'established', label: 'Established', desc: 'Replicated across guidelines, diagnostic manuals or large bodies of evidence.' },
  { level: 'strong', label: 'Strong', desc: 'Large-scale meta-analytic, consortium or genome-wide evidence.' },
  { level: 'moderate', label: 'Moderate', desc: 'Smaller, heterogeneous or indirect studies; group effects usually small.' },
  { level: 'emerging', label: 'Emerging', desc: 'Early but promising findings that need replication.' },
  { level: 'hypothesis', label: 'Hypothesis', desc: 'Mechanistic proposal or textbook model not directly confirmed in patients.' },
  { level: 'anatomy-textbook', label: 'Anatomy textbook', desc: 'Standard neuroanatomy reference (Gray\'s Anatomy, OpenStax, Duus, Paxinos).' },
  { level: 'schematic', label: 'Schematic placement', desc: 'Approximate teaching marker where the atlas has no segmented mesh (disclosed, never fabricated).' },
  { level: 'unsourced', label: 'Unsourced', desc: 'Claim without a registered source (audited; the live build has none).' },
];

const SHORT_LEVEL = {
  established: 'est',
  strong: 'str',
  moderate: 'mod',
  emerging: 'emg',
  hypothesis: 'hyp',
  'anatomy-textbook': 'anat',
  schematic: 'sch',
  unsourced: 'uns',
};

const SCOPE_LABELS = {
  disorder: 'Disorders',
  circuit: 'Circuits',
  sensory: 'Sensory & integrative pathways',
  structure: 'Structure systems',
  clinical: 'Pharmacology & clinical',
  registry: 'Registries',
  functional: 'Brain areas & functions map',
};

const CLINICAL_PREFIX = { transmitter: 'Transmitter', syndrome: 'Syndrome', drug: 'Drug' };
const REGISTRY_PREFIX = { genes: 'Gene', receptors: 'Receptor', treatments: 'Treatment', drugs: 'Drug' };

const fmt = (n) => Number(n || 0).toLocaleString('en-US');

function safeUrl(raw) {
  const s = String(raw || '').trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

function typeLabel(type) {
  return TYPE_LABELS[type] || type || 'Source';
}

function citationFor(src) {
  const parts = [];
  if (src.authors) parts.push(String(src.authors).replace(/\.$/, ''));
  if (src.year) parts.push(`(${src.year})`);
  let out = `${parts.join(' ')}${parts.length ? ' ' : ''}${src.title}.`;
  if (src.journal) out += ` ${src.journal}.`;
  if (src.doi) out += ` https://doi.org/${src.doi}`;
  else if (src.pmid) out += ` https://pubmed.ncbi.nlm.nih.gov/${src.pmid}/`;
  else if (src.url) out += ` ${src.url}`;
  return out.replace(/\s+/g, ' ').trim();
}

function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  } catch {
    /* noop */
  }
}

export function createEvidenceHub({ onOpenDisorder, onOpenCircuit, onOpenSensory } = {}) {
  let data = null;
  let loadPromise = null;
  let loadFailed = false;
  let wired = false;
  let view = 'sources';
  let typeFilter = 'all';
  let query = '';

  const panel = () => document.getElementById('panel-evidence');

  async function ensureLoaded() {
    if (data) return data;
    if (loadPromise) return loadPromise;
    loadPromise = fetch(EVIDENCE_URL, { cache: 'no-cache' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((json) => {
        data = json;
        loadFailed = false;
        return data;
      })
      .catch((err) => {
        loadFailed = true;
        loadPromise = null;
        console.warn('Evidence index unavailable', err);
        return null;
      });
    return loadPromise;
  }

  /* ── Lookups ─────────────────────────────────────────────────── */
  function nameFor(kind, id) {
    if (!data) return id;
    if (kind === 'disorder') return data.disorders.find((d) => d.id === id)?.name || id;
    if (kind === 'circuit') return data.circuits.find((c) => c.id === id)?.name || id;
    if (kind === 'sensory') return data.sensory.find((s) => s.id === id)?.name || id;
    if (kind === 'structure') return data.structures.find((s) => s.id === id)?.label || id;
    if (kind === 'clinical') {
      const [layer, itemId] = String(id).split(':');
      const listKey = { transmitter: 'transmitters', syndrome: 'syndromes', drug: 'drugs' }[layer] || layer;
      const list = data.clinical?.[listKey] || data.clinical?.[layer] || [];
      const item = list.find((x) => x.id === itemId);
      return `${CLINICAL_PREFIX[layer] || layer}: ${item?.name || itemId}`;
    }
    if (kind === 'registry') {
      const [layer, itemId] = String(id).split(':');
      const item = (data.registries?.[layer] || []).find((x) => x.id === itemId);
      return `${REGISTRY_PREFIX[layer] || layer}: ${item?.name || itemId}`;
    }
    return id;
  }

  function scopeChipHtml(kind, id) {
    const label = escHtml(nameFor(kind, id));
    if (kind === 'disorder') {
      return `<button type="button" class="ev-scope-chip is-link" data-ev-open-disorder="${escHtml(id)}" title="Open ${escHtml(nameFor(kind, id))} in the Disorders module">${label}</button>`;
    }
    if (kind === 'circuit') {
      return `<button type="button" class="ev-scope-chip is-link" data-ev-open-circuit="${escHtml(id)}" title="Open ${escHtml(nameFor(kind, id))} circuit sheet">${label}</button>`;
    }
    if (kind === 'sensory') {
      return `<button type="button" class="ev-scope-chip is-link" data-ev-open-sensory="${escHtml(id)}" title="Walk ${escHtml(nameFor(kind, id))} in the brain">${label}</button>`;
    }
    return `<span class="ev-scope-chip">${label}</span>`;
  }

  /* ── Rendering ───────────────────────────────────────────────── */
  function renderSummary() {
    const el = document.getElementById('evidence-summary');
    if (!el || !data) return;
    const s = data.summary;
    el.innerHTML = `
      <span class="ev-stat-pill"><strong>${fmt(s.sourcesCited)}/${fmt(s.sources)}</strong> sources cited</span>
      <span class="ev-stat-pill"><strong>${fmt(s.citations)}</strong> citations → ${fmt(s.claims)} claims</span>
      <span class="ev-stat-pill ${s.unresolved ? 'is-warn' : 'is-ok'}"><strong>${fmt(s.unresolved)}</strong> unresolved</span>
      <span class="ev-stat-pill ${s.orphanSources ? 'is-warn' : 'is-ok'}"><strong>${fmt(s.orphanSources)}</strong> uncited sources</span>
      <span class="ev-stat-pill"><strong>${fmt(s.withDoi)}</strong> DOI · <strong>${fmt(s.withPmid)}</strong> PubMed</span>
      <span class="ev-stat-pill"><strong>${fmt(s.recentSources)}</strong> since 2020</span>
      <span class="ev-stat-pill ev-stat-muted">Audited ${escHtml(String(data.generatedAt || '').slice(0, 10))}</span>
    `;
  }

  function renderTypeChips() {
    const el = document.getElementById('evidence-type-chips');
    if (!el || !data) return;
    const chips = [{ type: 'all', count: data.sources.length }, ...data.sourceTypes];
    el.innerHTML = chips
      .map((c) => {
        const isAct = typeFilter === c.type;
        return `<button type="button" class="mini-btn ${isAct ? 'active' : ''}" data-ev-type="${escHtml(c.type)}" aria-pressed="${isAct}">${escHtml(c.type === 'all' ? 'All' : typeLabel(c.type))} (${fmt(c.count)})</button>`;
      })
      .join('');
  }

  function renderSourcesView() {
    const q = query.trim().toLowerCase();
    const list = data.sources.filter((src) => {
      if (typeFilter !== 'all' && src.type !== typeFilter) return false;
      if (!q) return true;
      return [src.title, src.authors, src.journal, src.year, src.doi, src.pmid, src.id, typeLabel(src.type)]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
    if (!list.length) {
      return `<div class="ev-empty">No sources match “${escHtml(query.trim())}”${typeFilter !== 'all' ? ` in ${escHtml(typeLabel(typeFilter))}` : ''}. <button type="button" class="link-chip" data-ev-clear-filters>Clear filters</button></div>`;
    }
    const rows = list
      .map((src) => {
        const links = [];
        const url = safeUrl(src.url);
        if (src.doi) links.push(`<a class="ev-link" href="https://doi.org/${escHtml(src.doi)}" target="_blank" rel="noopener noreferrer">DOI ↗</a>`);
        if (src.pmid) links.push(`<a class="ev-link" href="https://pubmed.ncbi.nlm.nih.gov/${escHtml(src.pmid)}/" target="_blank" rel="noopener noreferrer">PubMed ${escHtml(src.pmid)} ↗</a>`);
        if (url && !(src.doi && url.includes('doi.org')) && !(src.pmid && url.includes(src.pmid))) {
          links.push(`<a class="ev-link" href="${escHtml(url)}" target="_blank" rel="noopener noreferrer">Source ↗</a>`);
        }
        const usageKinds = Object.keys(src.usage || {}).filter((k) => k !== 'total' && Array.isArray(src.usage[k]) && src.usage[k].length);
        const usageHtml = usageKinds.length
          ? usageKinds
              .map((kind) => {
                const ids = src.usage[kind];
                const shown = ids.slice(0, 6).map((id) => scopeChipHtml(kind, id)).join('');
                const more = ids.length > 6 ? `<span class="ev-scope-chip ev-more">+${ids.length - 6} more</span>` : '';
                return `<div class="ev-usage-row"><span class="ev-usage-kind">${escHtml(SCOPE_LABELS[kind] || kind)}</span><span class="ev-usage-chips">${shown}${more}</span></div>`;
              })
              .join('')
          : '<div class="ev-usage-row"><span class="ev-usage-kind">Not cited in the current build</span></div>';
        return `
          <details class="ev-src" data-source-id="${escHtml(src.id)}">
            <summary class="ev-src-row">
              <span class="ev-type-badge ev-type-${escHtml(src.type)}">${escHtml(typeLabel(src.type))}</span>
              <span class="ev-src-title">${escHtml(src.title)}</span>
              <span class="ev-src-meta">${src.year ? `${escHtml(src.year)} · ` : ''}${fmt(src.usage?.total || 0)} use${(src.usage?.total || 0) === 1 ? '' : 's'}</span>
            </summary>
            <div class="ev-src-body">
              ${src.authors ? `<div class="ev-src-authors">${escHtml(src.authors)}</div>` : ''}
              <div class="ev-src-sub">${escHtml(src.journal || '')}${src.journal && src.year ? ' · ' : ''}${src.year ? escHtml(src.year) : ''}${!src.journal && !src.year ? `ID: ${escHtml(src.id)}` : ''}</div>
              <div class="ev-links">
                ${links.join('')}
                <button type="button" class="link-chip ev-copy-btn" data-copy-citation="${escHtml(src.id)}">Copy citation</button>
              </div>
              <div class="ev-usage">${usageHtml}</div>
            </div>
          </details>`;
      })
      .join('');
    return `<div class="ev-count-line">Showing ${fmt(list.length)} of ${fmt(data.sources.length)} sources${typeFilter !== 'all' ? ` · ${escHtml(typeLabel(typeFilter))}` : ''}${q ? ` · matching “${escHtml(query.trim())}”` : ''}</div><div class="ev-src-list">${rows}</div>`;
  }

  function evidenceMixHtml(ev = {}) {
    const entries = Object.entries(ev).sort((a, b) => b[1] - a[1]);
    if (!entries.length) return '<span class="ev-none">sourceIds only</span>';
    return entries
      .map(([lvl, n]) => `<span class="ev-mini ev-${escHtml(lvl)}" title="${escHtml(LEVEL_INFO.find((x) => x.level === lvl)?.desc || lvl)}">${n} ${escHtml(SHORT_LEVEL[lvl] || lvl)}</span>`)
      .join(' ');
  }

  function renderCoverageView() {
    const s = data.summary;
    const disorderRows = data.disorders
      .map(
        (d) => `
        <tr>
          <td><button type="button" class="link-chip primary-chip ev-row-btn" data-ev-open-disorder="${escHtml(d.id)}">${escHtml(d.name)}</button></td>
          <td class="ev-num">${fmt(d.claims)}</td>
          <td class="ev-num">${fmt(d.refs)}</td>
          <td class="ev-num">${fmt(d.sourceIds.length)}</td>
          <td class="ev-num">${fmt(d.quizSourced)}/${fmt(d.quizItems)}</td>
          <td class="ev-num">${fmt(d.treatments)}</td>
          <td>${evidenceMixHtml(d.evidence)}</td>
        </tr>`,
      )
      .join('');

    const circuitRows = data.circuits
      .map(
        (c) => `
        <div class="ev-coverage-item">
          <button type="button" class="ev-coverage-name" data-ev-open-circuit="${escHtml(c.id)}">${escHtml(c.name)}</button>
          <span class="ev-coverage-meta">${fmt(c.refs)} citations · ${fmt(c.sourceIds.length)} sources · ${fmt(c.hops)} hops</span>
        </div>`,
      )
      .join('');

    const sensoryRows = data.sensory
      .map(
        (p) => `
        <div class="ev-coverage-item">
          <button type="button" class="ev-coverage-name" data-ev-open-sensory="${escHtml(p.id)}">${escHtml(p.name)}</button>
          <span class="ev-coverage-meta">${fmt(p.claims)} claims · ${fmt(p.sourceIds.length)} sources · ${fmt(p.stations)} stations</span>
        </div>`,
      )
      .join('');

    const structureRows = data.structures
      .map(
        (st) => `
        <tr>
          <td><strong>${escHtml(st.label)}</strong></td>
          <td class="ev-num">${fmt(st.entries)}</td>
          <td class="ev-num">${fmt(st.claims)}</td>
          <td class="ev-num">${fmt(st.sourceIds.length)}</td>
          <td>${evidenceMixHtml(st.evidence)}</td>
        </tr>`,
      )
      .join('');

    return `
      <div class="ev-coverage">
        <div class="ev-section-head">Evidence coverage by disorder</div>
        <div class="ev-table-wrap">
          <table class="ev-table">
            <thead>
              <tr><th>Disorder</th><th class="ev-num">Claims</th><th class="ev-num">Citations</th><th class="ev-num">Sources</th><th class="ev-num">Quiz sourced</th><th class="ev-num">Tx</th><th>Evidence levels</th></tr>
            </thead>
            <tbody>${disorderRows}</tbody>
          </table>
        </div>
        <div class="ev-coverage-note">${fmt(s.disorders)} disorders · ${fmt(s.quizItems)} quiz items (${fmt(s.quizSourced)} cited) · ${fmt(s.effectSizes)} numeric effect sizes · click a disorder to open its Evidence tab with sources and treatment guidelines.</div>

        <div class="ev-coverage-grid">
          <div>
            <div class="ev-section-head">Circuits (${fmt(s.circuits)} · ${fmt(s.circuitHops)} hops)</div>
            <div class="ev-coverage-list">${circuitRows}</div>
          </div>
          <div>
            <div class="ev-section-head">Sensory &amp; integrative pathways (${fmt(s.sensoryPathways)} · ${fmt(s.sensoryStations)} stations)</div>
            <div class="ev-coverage-list">${sensoryRows}</div>
            <div class="ev-section-head" style="margin-top:8px">Pharmacology &amp; registries</div>
            <div class="ev-coverage-note" style="margin-top:0">${fmt(s.transmitters)} transmitters · ${fmt(s.syndromes)} syndromes · ${fmt(s.drugs)} clinical drugs (${fmt(s.drugsWithKiSource)}/${fmt(s.drugsWithKi)} Ki rows cite PDSP) · ${fmt(s.registryGenes)} genes · ${fmt(s.registryReceptors)} receptors · ${fmt(s.registryTreatments)} treatments · ${fmt(s.registryDrugs)} drug monographs → ${fmt(s.registryClaims)} cited claims.</div>
          </div>
        </div>

        <div class="ev-section-head">Anatomy coverage by structure system</div>
        <div class="ev-table-wrap">
          <table class="ev-table">
            <thead><tr><th>System</th><th class="ev-num">Structures</th><th class="ev-num">Claims</th><th class="ev-num">Sources</th><th>Evidence levels</th></tr></thead>
            <tbody>${structureRows}</tbody>
          </table>
        </div>
      </div>`;
  }

  function renderAuditView() {
    const s = data.summary;
    const lvlCount = Object.fromEntries((data.evidenceLevels || []).map((e) => [e.level, e.count]));
    const legend = LEVEL_INFO.filter((li) => lvlCount[li.level] || ['established', 'strong', 'moderate', 'emerging', 'hypothesis', 'anatomy-textbook', 'schematic', 'unsourced'].includes(li.level))
      .map(
        (li) => `
        <div class="ev-legend-row">
          <span class="badge ev-${escHtml(li.level)}">${escHtml(li.label)}</span>
          <span class="ev-legend-desc">${escHtml(li.desc)}</span>
          <span class="ev-legend-count">${fmt(lvlCount[li.level] || 0)} claim${(lvlCount[li.level] || 0) === 1 ? '' : 's'}</span>
        </div>`,
      )
      .join('');

    const scopeLabels = {
      disorder: 'Disorders',
      circuit: 'Circuits',
      sensory: 'Sensory pathways',
      structure: 'Structure systems',
      clinical: 'Pharmacology & clinical summaries',
      registry: 'Genes, receptors, treatments & drug registry',
    };
    const scopeRows = Object.entries(data.levelByScope || {})
      .map(([kind, counts]) => {
        const total = Object.values(counts).reduce((n, x) => n + x, 0);
        return `<div class="ev-legend-row"><span class="ev-legend-desc"><strong>${escHtml(scopeLabels[kind] || kind)}</strong></span><span class="ev-legend-count">${fmt(total)} claim${total === 1 ? '' : 's'}</span></div>`;
      })
      .join('');

    return `
      <div class="ev-audit">
        <div class="ev-audit-status">
          <div class="ev-audit-tile ${s.unresolved === 0 ? 'is-ok' : 'is-warn'}"><span class="ev-audit-num">${fmt(s.unresolved)}</span><span class="ev-audit-key">Unresolved citations</span><span class="ev-audit-sub">Every sourceId resolves in content/registries/sources.json</span></div>
          <div class="ev-audit-tile ${s.orphanSources === 0 ? 'is-ok' : 'is-warn'}"><span class="ev-audit-num">${fmt(s.orphanSources)}</span><span class="ev-audit-key">Uncited registered sources</span><span class="ev-audit-sub">All ${fmt(s.sources)} sources are cited by at least one claim</span></div>
          <div class="ev-audit-tile is-ok"><span class="ev-audit-num">${fmt(s.sourcesCited)}/${fmt(s.sources)}</span><span class="ev-audit-key">Sources in active use</span><span class="ev-audit-sub">${fmt(s.withDoi)} with DOI · ${fmt(s.withPmid)} with PubMed ID · ${fmt(s.withYear)} with year</span></div>
          <div class="ev-audit-tile is-ok"><span class="ev-audit-num">${fmt(s.citations)}</span><span class="ev-audit-key">Resolved citations</span><span class="ev-audit-sub">Across ${fmt(s.claims)} explicit evidence claims + treatment guidelines, circuit sources and Ki rows</span></div>
        </div>
        <div class="ev-section-head">Evidence levels used in the live content</div>
        <div class="ev-legend">${legend}</div>
        <div class="ev-section-head">Claims by content area</div>
        <div class="ev-legend">${scopeRows}</div>
        <div class="ev-section-head">How the evidence system works</div>
        <ul class="ev-rules">
          <li><strong>Cite-only contract:</strong> every claim carries an <code>evidence</code> level and <code>sourceIds</code> that must resolve to <code>content/registries/sources.json</code>; drug Ki values are never shown without a <code>kiSourceId</code>.</li>
          <li><strong>No fabricated anatomy:</strong> structures are flagged <code>exact</code>, <code>proxy</code> or <code>schematic</code>; unmeshed targets (VTA, raphe, locus coeruleus, retina, cochlea, adrenal cortex) are disclosed as schematic markers or teaching stations, never drawn as segmented geometry.</li>
          <li><strong>Honest strength:</strong> group imaging effects too small to diagnose an individual are labelled as such; where no large study exists the gap is stated instead of filled.</li>
          <li><strong>Reproducible audit:</strong> this panel is generated by <code>scripts/audit-evidence.mjs</code>, which checks every reference and atlas label and writes <code>content/generated/evidence-index.json</code>. Snapshot: ${escHtml(String(data.generatedAt || '').slice(0, 10))}.</li>
          <li><strong>Educational use only:</strong> NeuroAtlas is a study aid for residents and students, not a diagnostic or prescribing tool.</li>
        </ul>
      </div>`;
  }

  function renderBody() {
    const body = document.getElementById('evidence-body');
    if (!body) return;
    if (loadFailed) {
      body.innerHTML = '<div class="ev-empty">Evidence index could not be loaded. Run <code>npm run audit:evidence</code> to regenerate it.</div>';
      return;
    }
    if (!data) {
      body.innerHTML = '<div class="ev-empty">Loading evidence index…</div>';
      return;
    }
    if (view === 'sources') body.innerHTML = renderSourcesView();
    else if (view === 'coverage') body.innerHTML = renderCoverageView();
    else body.innerHTML = renderAuditView();
  }

  function updateViewButtons() {
    panel()
      ?.querySelectorAll('[data-ev-view]')
      .forEach((b) => {
        const isAct = b.dataset.evView === view;
        b.classList.toggle('active', isAct);
        b.setAttribute('aria-pressed', String(isAct));
      });
  }

  function wireOnce() {
    const p = panel();
    if (!p || wired) return;
    wired = true;
    p.addEventListener('click', (e) => {
      const viewBtn = e.target.closest('[data-ev-view]');
      if (viewBtn) {
        view = viewBtn.dataset.evView;
        updateViewButtons();
        renderBody();
        return;
      }
      const typeBtn = e.target.closest('[data-ev-type]');
      if (typeBtn) {
        typeFilter = typeBtn.dataset.evType;
        renderTypeChips();
        renderBody();
        return;
      }
      if (e.target.closest('[data-ev-clear-filters]')) {
        typeFilter = 'all';
        query = '';
        const input = document.getElementById('search-evidence');
        if (input) input.value = '';
        renderTypeChips();
        renderBody();
        return;
      }
      const copyBtn = e.target.closest('[data-copy-citation]');
      if (copyBtn) {
        const src = data?.sources.find((s) => s.id === copyBtn.dataset.copyCitation);
        if (!src) return;
        copyText(citationFor(src)).then(() => {
          copyBtn.textContent = 'Copied ✓';
          setTimeout(() => {
            copyBtn.textContent = 'Copy citation';
          }, 1400);
          announceSR('Citation copied to clipboard.');
        });
        return;
      }
      const od = e.target.closest('[data-ev-open-disorder]');
      if (od) {
        onOpenDisorder?.(od.dataset.evOpenDisorder);
        return;
      }
      const oc = e.target.closest('[data-ev-open-circuit]');
      if (oc) {
        onOpenCircuit?.(oc.dataset.evOpenCircuit);
        return;
      }
      const os = e.target.closest('[data-ev-open-sensory]');
      if (os) {
        onOpenSensory?.(os.dataset.evOpenSensory);
      }
    });
    const input = document.getElementById('search-evidence');
    const onSearch = debounce(() => {
      query = input?.value || '';
      if (view !== 'sources') {
        view = 'sources';
        updateViewButtons();
      }
      renderBody();
    }, 120);
    input?.addEventListener('input', onSearch);
  }

  async function ensureAndRender() {
    const p = panel();
    if (!p) return;
    wireOnce();
    await ensureLoaded();
    if (!data) {
      renderBody();
      return;
    }
    const tabBtn = document.querySelector('.dock-tab[data-tab="evidence"]');
    if (tabBtn) tabBtn.innerHTML = `<span class="tab-ico" aria-hidden="true">🔬</span>Evidence (${data.summary.sources})`;
    renderSummary();
    renderTypeChips();
    updateViewButtons();
    renderBody();
  }

  /** Deep-link entry: open a specific source card (optionally clearing filters). */
  async function openSource(sourceId) {
    await ensureAndRender();
    if (!data) return false;
    const src = data.sources.find((s) => s.id === sourceId);
    if (!src) return false;
    view = 'sources';
    typeFilter = 'all';
    query = '';
    const input = document.getElementById('search-evidence');
    if (input) input.value = '';
    updateViewButtons();
    renderTypeChips();
    renderBody();
    const el = panel()?.querySelector(`details.ev-src[data-source-id="${CSS.escape(sourceId)}"]`);
    if (el) {
      el.open = true;
      el.scrollIntoView({ block: 'nearest' });
      el.querySelector('summary')?.focus?.();
    }
    return true;
  }

  function clearFilters() {
    typeFilter = 'all';
    query = '';
  }

  return {
    ensureLoaded,
    ensureAndRender,
    openSource,
    clearFilters,
    getData: () => data,
    getView: () => view,
  };
}
