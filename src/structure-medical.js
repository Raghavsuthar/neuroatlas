/**
 * Whole-medical-knowledge & unified evidence dossier for NeuroAtlas structures.
 *
 * Aggregates ALL cite-only evidence data already present in the repository for
 * any clicked (or hovered) brain structure:
 *   1. Structure medical entries (content/structures/systems/*.json — 236 entries
 *      covering 100% of all 237 unique labels in manifest.json + 4 markers)
 *   2. Neuron pathways & connections (derived from relatedStructures, tracts,
 *      circuits, sensory pathways, and cited connection wording)
 *   3. Psychiatric circuits (public/data/clinical/circuits.json — mnemonics,
 *      hyper/hypo effects, clinical pearls, viva Q&A)
 *   4. Sensory & integrative pathways (content/pathways/sensory-pathways.json)
 *   5. Disorder brain findings, neurochemistry, circuit roles & effect sizes
 *      (all 11 content/disorders/*.json files)
 *   6. Receptors, signalling, drugs & cited PDSP Ki values
 *      (content/registries/receptors.json, content/registries/drugs.json,
 *      public/data/clinical/drugs.json, content/registries/treatments.json)
 *   7. Transmitters, risk genes (+ gnomAD pLI/oeLoF), syndromes & resident cases
 *
 * Every factual claim preserves its evidence badge and sourceIds resolved from
 * content/registries/sources.json. Nothing is fabricated or hard-coded.
 */

import { appState, escHtml } from './state.js';

const ASSET_BASE = import.meta.env?.BASE_URL || '/';
const CONTENT_BASE = `${ASSET_BASE}data/content`;
const CLINICAL_BASE = `${ASSET_BASE}data/clinical`;

const LOOKUP_URL = `${CONTENT_BASE}/structures/lookup.json`;
const SOURCES_URL = `${CONTENT_BASE}/registries/sources.json`;

let lookupReady = false;
let lookup = null;
const systemCache = new Map();
let sourcesReady = false;
let sources = null;

let evidenceBundle = null;
let evidenceBundlePromise = null;
let lastConnections = null;

const BLOCKS = [
  { key: 'anatomy', title: 'Anatomy', icon: '◈' },
  { key: 'physiology', title: 'Physiology', icon: '◉' },
  { key: 'pathology', title: 'Pathology & Neurology', icon: '🩺' },
  { key: 'psychiatry', title: 'Psychiatry', icon: '◆' },
  { key: 'clinical', title: 'Clinical & Lesions', icon: '▲' },
];

const RECEPTOR_TO_TARGET_RE = {
  DRD2: /^D2\b/i,
  DRD4: /^D4\b/i,
  HTR1A: /^5-HT1A/i,
  HTR2A: /^5-HT2A/i,
  HTR2C: /^5-HT2C/i,
  HTR3A: /^5-HT3/i,
  SLC6A4: /^SERT/i,
  SLC6A3: /^DAT/i,
  HRH1: /^H1\b/i,
  ADRA1A: /^Alpha-1/i,
  ADRA2A: /^Alpha-2/i,
  CHRM1: /^M1\b|^M1\//i,
  CHRM4: /^M1\/M4|^M4\b/i,
  GRIN2A: /^NMDA/i,
  GRIN2B: /^NMDA/i,
  GRIA1: /^AMPA/i,
};

const EFFECT_METRIC_LABEL = {
  cohens_d: "Cohen's d",
  hedges_g: "Hedges' g",
  percent: '%',
  odds_ratio: 'OR',
};

const DISORDER_ABBR = {
  schizophrenia: 'SCZ',
  mdd: 'MDD',
  'bipolar-1': 'BD-I',
  'bipolar-2': 'BD-II',
  gad: 'GAD',
  panic: 'Panic',
  sad: 'SAD',
  ptsd: 'PTSD',
  ocd: 'OCD',
  adhd: 'ADHD',
  asd: 'ASD',
};

function disorderShort(d) {
  return DISORDER_ABBR[d?.id] || String(d?.name || '').split(' ')[0];
}

const FINDING_LABELS = {
  'volume-reduction': 'Volume ↓',
  'cortical-thinning': 'Thinning',
  'cortical-thickening': 'Thickening',
  hyperactivity: 'Activity ↑',
  hypoactivity: 'Activity ↓',
  'hyper-connectivity': 'Connectivity ↑',
  'hypo-connectivity': 'Connectivity ↓',
  'surface-expansion': 'Surface ↑',
  'surface-reduction': 'Surface ↓',
  enlargement: 'Volume ↑',
};

function safeUrl(raw) {
  const s = String(raw || '').trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

function sourceUrl(s) {
  if (!s) return '';
  if (s.doi) return `https://doi.org/${s.doi}`;
  if (s.pmid) return `https://pubmed.ncbi.nlm.nih.gov/${s.pmid}/`;
  return safeUrl(s.url);
}

function evBadge(level) {
  const lv = level || 'unsourced';
  return `<span class="badge ev-${escHtml(lv)}">${escHtml(lv)}</span>`;
}

function precBadge(precision) {
  if (!precision) return '';
  return `<span class="badge prec-${escHtml(precision)}">${escHtml(precision)}</span>`;
}

function trunc(text, n) {
  const t = String(text || '');
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

function firstSentence(text) {
  const t = String(text || '').trim();
  if (!t) return '';
  const m = t.match(/^[\s\S]*?[.!?](?=\s|$)/);
  return m ? m[0].trim() : t;
}

function humanizeFinding(raw) {
  if (!raw) return '';
  return FINDING_LABELS[raw] || String(raw).replace(/-/g, ' ');
}

function formatEffectSize(es) {
  if (!es || typeof es.value !== 'number') return '';
  const metric = EFFECT_METRIC_LABEL[es.metric] || es.metric || 'effect';
  const sign = es.value > 0 ? '+' : '';
  return `${metric} ${sign}${es.value}`;
}

async function fetchJson(url, fallback) {
  try {
    const r = await fetch(url, { cache: 'no-cache' });
    return r.ok ? await r.json() : fallback;
  } catch {
    return fallback;
  }
}

async function ensureLookup() {
  if (lookupReady) return lookup;
  const json = await fetchJson(LOOKUP_URL, { lookup: {} });
  lookup = json.lookup || {};
  lookupReady = true;
  return lookup;
}

async function ensureSources() {
  if (sourcesReady) return sources;
  const json = await fetchJson(SOURCES_URL, { sources: [] });
  sources = new Map((json.sources || []).map((s) => [s.id, s]));
  sourcesReady = true;
  return sources;
}

async function ensureSystem(systemId) {
  if (systemCache.has(systemId)) return systemCache.get(systemId);
  const json = await fetchJson(
    `${CONTENT_BASE}/structures/systems/${encodeURIComponent(systemId)}.json`,
    { structures: [] },
  );
  const sysLabel = json.label || systemId;
  const map = new Map((json.structures || []).map((s) => [s.id, { ...s, systemLabel: s.systemLabel || sysLabel }]));
  systemCache.set(systemId, { structures: map });
  return systemCache.get(systemId);
}

/**
 * Resolve a full structure medical-content entry by atlas label (or markerId).
 */
export async function getStructureMedical(label) {
  if (!label) return null;
  await ensureLookup();
  const stubs = lookup[label] || [];
  if (!stubs.length) return null;
  const order = { exact: 3, proxy: 2, schematic: 1 };
  const best = stubs.slice().sort((a, b) => (order[b.precision] || 0) - (order[a.precision] || 0))[0];
  const sys = await ensureSystem(best.system);
  return sys.structures.get(best.id) || null;
}

/* ─────────────── Unified cross-repo evidence loader ─────────────── */

async function ensureEvidenceBundle() {
  if (evidenceBundle) return evidenceBundle;
  if (!evidenceBundlePromise) {
    evidenceBundlePromise = (async () => {
      await Promise.all([ensureLookup(), ensureSources()]);
      const byId = new Map();
      for (const stubs of Object.values(lookup || {})) {
        for (const s of stubs) {
          if (!byId.has(s.id)) byId.set(s.id, s);
        }
      }
      const systemIds = [...new Set([...byId.values()].map((s) => s.system).filter(Boolean))];
      const [
        systems,
        circuits,
        sensory,
        syndromes,
        transmitters,
        clinicalDrugs,
        residentCasesObj,
        regReceptorsObj,
        regDrugsObj,
        regGenesObj,
        disorderIdx,
        circuits3dObj,
      ] = await Promise.all([
        Promise.all(systemIds.map((id) => ensureSystem(id))),
        fetchJson(`${CLINICAL_BASE}/circuits.json`, []),
        fetchJson(`${CONTENT_BASE}/pathways/sensory-pathways.json`, { pathways: [] }),
        fetchJson(`${CLINICAL_BASE}/syndromes.json`, []),
        fetchJson(`${CLINICAL_BASE}/transmitters.json`, []),
        fetchJson(`${CLINICAL_BASE}/drugs.json`, []),
        fetchJson(`${CLINICAL_BASE}/resident-cases.json`, { cases: [] }),
        fetchJson(`${CONTENT_BASE}/registries/receptors.json`, { receptors: [] }),
        fetchJson(`${CONTENT_BASE}/registries/drugs.json`, { drugs: [] }),
        fetchJson(`${CONTENT_BASE}/registries/genes.json`, { genes: [] }),
        fetchJson(`${CONTENT_BASE}/index.json`, { disorders: [] }),
        fetchJson(`${ASSET_BASE}data/brain-atlas/circuits3d.json`, { circuits: [] }),
      ]);

      const disorderIds = (disorderIdx.disorders || []).map((d) => d.id);
      const disorders = (
        await Promise.all(disorderIds.map((id) => fetchJson(`${CONTENT_BASE}/disorders/${id}.json`, null)))
      ).filter(Boolean);

      const reverseRelated = new Map();
      const allEntries = [];
      for (const sys of systems) {
        for (const e of sys.structures.values()) {
          allEntries.push(e);
          for (const rid of e.relatedStructures || []) {
            if (!reverseRelated.has(rid)) reverseRelated.set(rid, []);
            reverseRelated.get(rid).push(e.id);
          }
        }
      }

      const clinicalDrugById = new Map((Array.isArray(clinicalDrugs) ? clinicalDrugs : []).map((d) => [d.id, d]));
      const regDrugList = regDrugsObj.drugs || [];
      const regGenesBySymbol = new Map((regGenesObj.genes || []).map((g) => [g.symbol, g]));

      // Map receptorId -> drugs targeting it (combining registry + PDSP Ki from clinical drugs)
      const drugsByReceptor = new Map();
      for (const rd of regDrugList) {
        const cd = clinicalDrugById.get(rd.id);
        for (const rp of rd.receptorProfile || []) {
          const rid = rp.receptorId;
          if (!rid) continue;
          if (!drugsByReceptor.has(rid)) drugsByReceptor.set(rid, []);
          let kiNm = null;
          let kiSourceId = null;
          const targetRe = RECEPTOR_TO_TARGET_RE[rid];
          if (cd && targetRe) {
            const hit = (cd.receptorTargets || []).find((t) => targetRe.test(t.target) && typeof t.kiNm === 'number' && t.kiSourceId);
            if (hit) {
              kiNm = hit.kiNm;
              kiSourceId = hit.kiSourceId;
            }
          }
          drugsByReceptor.get(rid).push({
            id: rd.id,
            name: rd.generic || cd?.genericName || rd.id,
            classes: rd.classes || [],
            action: rp.action || 'modulator',
            relevance: rp.relevance || 'therapeutic',
            effect: rp.effect || null,
            kiNm,
            kiSourceId,
            hasClinicalDetail: Boolean(cd),
            clinicalPearl: cd?.clinicalPearls || '',
          });
        }
      }
      // Sort drugs per receptor: lowest Ki first, then primary/therapeutic relevance
      for (const list of drugsByReceptor.values()) {
        list.sort((a, b) => {
          const ak = typeof a.kiNm === 'number' ? a.kiNm : Infinity;
          const bk = typeof b.kiNm === 'number' ? b.kiNm : Infinity;
          if (ak !== bk) return ak - bk;
          return a.name.localeCompare(b.name);
        });
      }

      evidenceBundle = {
        byId,
        reverseRelated,
        allEntries,
        circuits: Array.isArray(circuits) ? circuits : [],
        circuits3d: Array.isArray(circuits3dObj?.circuits) ? circuits3dObj.circuits : [],
        sensoryPaths: sensory?.pathways || [],
        syndromes: Array.isArray(syndromes) ? syndromes : [],
        transmitters: Array.isArray(transmitters) ? transmitters : [],
        clinicalDrugs: Array.isArray(clinicalDrugs) ? clinicalDrugs : [],
        clinicalDrugById,
        residentCases: residentCasesObj?.cases || [],
        receptors: regReceptorsObj?.receptors || [],
        regDrugs: regDrugList,
        regGenesBySymbol,
        drugsByReceptor,
        disorders,
      };
      return evidenceBundle;
    })();
  }
  return evidenceBundlePromise;
}

export function warmConnectionData() {
  ensureEvidenceBundle().catch(() => {});
}

export function getLastStructureConnections() {
  return lastConnections;
}

/* ─────────────────────── rendering helpers ─────────────────────── */

function sourcesDetailsHtml(sourceIds = []) {
  const cleanIds = [...new Set((sourceIds || []).filter(Boolean))];
  if (!cleanIds.length) return '';
  const rows = cleanIds
    .map((sid) => {
      const s = sources?.get(sid);
      if (!s) return `<li>${escHtml(sid)}</li>`;
      const url = sourceUrl(s);
      const titleHtml = url
        ? `<a href="${escHtml(url)}" target="_blank" rel="noopener noreferrer">${escHtml(s.title)}</a>`
        : escHtml(s.title);
      return `<li>${titleHtml}${s.year ? ` (${escHtml(s.year)})` : ''} <button type="button" class="ev-jump-inline" data-ev-open-source="${escHtml(sid)}" title="Inspect in Evidence Hub">Evidence</button></li>`;
    })
    .join('');
  return `<details class="source-details"><summary>Sources (${cleanIds.length})</summary><ul class="source-list">${rows}</ul></details>`;
}

function claimHtml(claim, { boldLead = false } = {}) {
  if (!claim) return '';
  const isQuick = appState.depth === 'quick';
  const raw = String(claim.text || '').trim();
  const display = isQuick ? firstSentence(raw) : raw;
  let proseHtml = escHtml(display);
  if (boldLead && !isQuick) {
    const lead = firstSentence(raw);
    if (lead && lead.length < raw.length - 8) {
      proseHtml = `<strong>${escHtml(lead)}</strong> ${escHtml(raw.slice(lead.length).trim())}`;
    }
  }
  const domainChip = claim.domain ? `<span class="domain-chip">${escHtml(claim.domain)}</span>` : '';
  return `
    <p class="inspector-prose">${proseHtml}</p>
    <div class="badge-row">
      ${domainChip}
      ${evBadge(claim.evidence)}
      ${claim.lastReviewed ? `<span class="metric-key">Reviewed ${escHtml(claim.lastReviewed)}</span>` : ''}
    </div>
    ${isQuick ? '' : sourcesDetailsHtml(claim.sourceIds)}
  `;
}

function blockHtml(block, title, icon) {
  if (!block) return '';
  const isQuick = appState.depth === 'quick';
  const summaryP = block.summary ? `<p class="medical-summary-lead">${escHtml(block.summary)}</p>` : '';
  const details = block.details || [];
  const shown = isQuick ? details.slice(0, 1) : details;
  const detailsHtml = shown
    .map((c) => `<div class="medical-claim">${claimHtml(c, { boldLead: true })}</div>`)
    .join('');
  return `
    <details class="medical-block"${isQuick ? '' : ' open'}>
      <summary class="medical-block-head">
        <span><span class="medical-block-icon" aria-hidden="true">${icon || '•'}</span> ${escHtml(title)}</span>
        <span class="medical-block-count">${details.length} cited</span>
      </summary>
      <div class="medical-block-body">
        ${summaryP}
        ${detailsHtml}
      </div>
    </details>
  `;
}

/* ─────────────────────── connections derivation ─────────────────────── */

const GENERIC_WORDS = new Set(['nucleus', 'gyrus', 'lobe', 'tract', 'artery', 'vein', 'system', 'region', 'area', 'white', 'matter', 'of', 'the', 'and', 'left', 'right']);

function nameTokens(name) {
  return String(name || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 6 && !GENERIC_WORDS.has(w));
}

function sentenceHitsName(sentenceLower, name) {
  const n = String(name || '').toLowerCase();
  if (n && sentenceLower.includes(n)) return true;
  return nameTokens(name).some((tok) => new RegExp(`\\b${tok}\\b`).test(sentenceLower));
}

function classifyDirection(sentences, name) {
  for (const { sent } of sentences) {
    const s = sent.toLowerCase();
    if (!sentenceHitsName(s, name)) continue;
    const n = String(name || '').toLowerCase();
    const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const nameRe = esc ? new RegExp(esc) : null;
    const usesFull = nameRe && nameRe.test(s);
    const outPat = /\b(projects?|sends?|output\w*|innervat\w*|efferent\w*|terminat\w* in|drives?|excites?|inhibits?)\b[^.]{0,90}/;
    if (usesFull) {
      const before = s.slice(0, s.indexOf(n));
      const after = s.slice(s.indexOf(n));
      if (outPat.test(before) || /\b(input|afferent|from)\b[^.]{0,30}$/.test(before)) {
        if (/\b(receiv\w*|afferent|input|innervated by)\b/.test(before)) return 'in';
        if (/\b(project\w*|send\w*|output\w*|innervat\w*|efferent\w*|terminat\w*|drives?|excites?|inhibits?)\b/.test(before)) return 'out';
      }
      if (/^\s*(receiv\w*|afferent|inputs?)\b/.test(s)) return 'in';
      if (/\b(receiv\w*|afferent\w*|input from|innervated by)\b/.test(before)) return 'in';
      if (/\b(to|innervat\w*|projects? to)\b[^.]{0,10}$/.test(before)) return 'out';
      if (after.startsWith(' input') || after.startsWith(' afferent')) return 'in';
    } else {
      if (/\b(receiv\w*|afferent|input from)\b/.test(s)) return 'in';
      if (/\b(projects? to|sends?|outputs? to|innervates?|efferent)\b/.test(s) && !/receiv/.test(s)) return 'out';
    }
  }
  return 'related';
}

function sentencesOf(entry) {
  const out = [];
  for (const sec of ['physiology', 'anatomy']) {
    for (const d of entry?.[sec]?.details || []) {
      for (const sent of String(d.text || '').split(/(?<=[.!?])\s+/)) {
        if (sent.trim().length > 25) out.push({ sent: sent.trim(), claim: d });
      }
    }
  }
  return out;
}

function prettyNameFromId(id) {
  return String(id || '')
    .replace(/^marker-/, '')
    .split('-')
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}

function matchesAtlasRef(where, labelSet, markerId) {
  if (!where) return false;
  if (where.markerId && markerId && where.markerId === markerId) return true;
  if ((where.atlasLabels || []).some((l) => labelSet.has(String(l).toLowerCase()))) return true;
  return false;
}

/* ─────────────────── full evidence dossier builder ─────────────────── */

async function buildStructureDossier(entry, label, anatSummary) {
  const data = await ensureEvidenceBundle();
  const sentences = entry ? sentencesOf(entry) : [];
  const atlasLabels = entry?.atlasLabels?.length ? entry.atlasLabels : [label].filter(Boolean);
  const labelSet = new Set(atlasLabels.map((l) => String(l).toLowerCase()));
  if (label) labelSet.add(String(label).toLowerCase());
  const markerId = entry?.markerId || null;

  /* 1) Connections */
  const inputs = [];
  const outputs = [];
  const related = [];
  const seen = new Set();
  const push = (dir, conn) => {
    const key = `${dir}|${String(conn.name || '').toLowerCase()}`;
    if (seen.has(key) || !conn.name) return;
    seen.add(key);
    if (dir === 'in') inputs.push(conn);
    else if (dir === 'out') outputs.push(conn);
    else related.push(conn);
  };
  const resolveStub = (id) => data.byId.get(id) || null;

  const relatedIds = [
    ...(entry?.relatedStructures || []),
    ...(entry ? data.reverseRelated.get(entry.id) || [] : []),
  ];
  for (const rid of [...new Set(relatedIds)]) {
    if (entry && rid === entry.id) continue;
    const stub = resolveStub(rid);
    const name = stub?.label || prettyNameFromId(rid);
    push(classifyDirection(sentences, name), {
      name,
      atlasLabel: stub?.atlasLabels?.[0] || stub?.label || null,
      markerId: stub?.markerId || null,
      via: 'Cited anatomical relationship',
    });
  }

  for (const e of data.allEntries) {
    if (e.system !== 'white-matter-tracts') continue;
    const mentions = entry && (e.relatedStructures || []).includes(entry.id);
    const textHit = !mentions && sentences.some(({ sent }) => sentenceHitsName(sent.toLowerCase(), e.label));
    if (mentions || textHit) {
      push(classifyDirection(sentences, e.label), {
        name: e.label,
        atlasLabel: e.atlasLabels?.[0] || e.label,
        markerId: e.markerId || null,
        via: 'White-matter tract',
      });
    }
  }

  /* 2) Psychiatric circuits — unified directed edges from circuits3d.json first */
  const signShort = (s) => (s === 'excitatory' ? '+' : s === 'inhibitory' ? '−' : s === 'modulatory' ? '~' : '?');
  const txShort = (tx) => {
    const t = String(tx || '').trim();
    if (!t) return '';
    if (t === 'Glutamate') return 'Glu';
    if (t === 'Dopamine') return 'DA';
    if (t === 'Serotonin') return '5-HT';
    if (t === 'Norepinephrine') return 'NE';
    if (t === 'Acetylcholine') return 'ACh';
    return t;
  };

  const entryCircuitIds = new Set(entry?.circuitLinks || []);
  const linkedCircuits = [];
  const seenCircuitIds = new Set();
  const circuitEdgeSignSummary = new Map(); // circuitId -> { inLabels[], outLabels[] }
  const firstHopLabels = new Set([...labelSet]);

  for (const c3d of data.circuits3d || []) {
    const nodeByKey = new Map((c3d.nodes || []).map((n) => [n.key, n]));
    const matchingKeys = new Set();
    for (const n of c3d.nodes || []) {
      if ((n.match || []).some((m) => labelSet.has(String(m).toLowerCase())) || (markerId && n.markerId === markerId)) {
        matchingKeys.add(n.key);
      }
    }
    if (!matchingKeys.size) continue;
    const sum = { inLabels: [], outLabels: [] };
    for (const e of c3d.edges || []) {
      const isIn = matchingKeys.has(e.to);
      const isOut = matchingKeys.has(e.from);
      if (!isIn && !isOut) continue;
      const otherNode = nodeByKey.get(isIn ? e.from : e.to);
      const otherLbl = otherNode?.match?.[0] || null;
      const otherName = otherLbl || otherNode?.key || '';
      const txPart = e.transmitter ? `${txShort(e.transmitter)} (${signShort(e.sign)})` : signShort(e.sign);
      const viaText = [c3d.name, txPart, e.via && e.via !== 'diffuse projection' ? e.via : e.via === 'diffuse projection' ? 'diffuse' : '']
        .filter(Boolean)
        .join(' · ');
      const connItem = {
        name: otherName,
        atlasLabel: otherLbl,
        markerId: otherNode?.markerId || null,
        via: viaText,
        transmitter: e.transmitter || null,
        sign: e.sign || 'unspecified',
        teaching: e.teaching || null,
        circuitId: c3d.id,
        routeStep: e.routeStep ?? null,
        fromCircuitEdge: true,
      };
      if (isIn) {
        push('in', connItem);
        if (otherLbl) firstHopLabels.add(otherLbl.toLowerCase());
        if (sum.inLabels.length < 2) sum.inLabels.push(txPart);
      }
      if (isOut) {
        push('out', connItem);
        if (otherLbl) firstHopLabels.add(otherLbl.toLowerCase());
        if (sum.outLabels.length < 2) sum.outLabels.push(txPart);
      }
    }
    circuitEdgeSignSummary.set(c3d.id, sum);
  }

  for (const c of data.circuits) {
    const route = c.route || [];
    const idx = route.findIndex(
      (h) =>
        (h.atlasLabel && labelSet.has(String(h.atlasLabel).toLowerCase())) ||
        labelSet.has(String(h.structure || '').toLowerCase()),
    );
    const inBrainList = (c.brainStructures || []).some((bs) => labelSet.has(String(bs).toLowerCase()));
    if (!entryCircuitIds.has(c.id) && idx < 0 && !inBrainList && !circuitEdgeSignSummary.has(c.id)) continue;
    if (!seenCircuitIds.has(c.id)) {
      seenCircuitIds.add(c.id);
      linkedCircuits.push(c);
    }
    // Fallback to route neighbours only if no unified circuits3d edge exists for this circuit
    if (idx >= 0 && !circuitEdgeSignSummary.has(c.id)) {
      const prev = route[idx - 1];
      const next = route[idx + 1];
      if (prev) push('in', { name: prev.structure, atlasLabel: prev.atlasLabel || null, via: `${c.name} · ${prev.action || prev.transmitter || 'previous station'}` });
      if (next) push('out', { name: next.structure, atlasLabel: next.atlasLabel || null, via: `${c.name} · ${next.action || next.transmitter || 'next station'}` });
    }
  }

  /* 2b) Two-hop neighbourhood (graph BFS depth 2 over unified circuits3d edges, capped at 12) */
  const twoHop = [];
  const seenTwoHop = new Set([...firstHopLabels]);
  const oneHopEntries = [...inputs, ...outputs].filter((x) => x.atlasLabel).slice(0, 12);
  for (const h1 of oneHopEntries) {
    if (twoHop.length >= 12) break;
    const h1Low = String(h1.atlasLabel).toLowerCase();
    for (const c3d of data.circuits3d || []) {
      if (twoHop.length >= 12) break;
      const nodeByKey = new Map((c3d.nodes || []).map((n) => [n.key, n]));
      const h1Keys = new Set(
        (c3d.nodes || [])
          .filter((n) => (n.match || []).some((m) => m.toLowerCase() === h1Low))
          .map((n) => n.key),
      );
      if (!h1Keys.size) continue;
      for (const e of c3d.edges || []) {
        if (twoHop.length >= 12) break;
        const isOut = h1Keys.has(e.from);
        const isIn = h1Keys.has(e.to);
        if (!isOut && !isIn) continue;
        const n2 = nodeByKey.get(isOut ? e.to : e.from);
        const n2Lbl = n2?.match?.[0];
        if (!n2Lbl) continue;
        const n2Low = n2Lbl.toLowerCase();
        if (seenTwoHop.has(n2Low)) continue;
        seenTwoHop.add(n2Low);
        twoHop.push({
          name: n2Lbl,
          atlasLabel: n2Lbl,
          markerId: n2?.markerId || null,
          viaAtlasLabel: h1.atlasLabel,
          via: `via ${h1.name} (${txShort(e.transmitter)} ${signShort(e.sign)})`,
          dir: isOut ? 'out' : 'in',
          transmitter: e.transmitter || null,
          sign: e.sign || 'unspecified',
        });
      }
    }
  }

  /* 3) Sensory & integrative pathways (full station teaching notes) */
  const pathwayStations = [];
  for (const p of data.sensoryPaths) {
    const steps = p.steps || [];
    steps.forEach((s, idx) => {
      const match =
        (s.atlasRef?.atlasLabels || []).some((l) => labelSet.has(String(l).toLowerCase())) ||
        (markerId && s.atlasRef?.markerId === markerId);
      if (!match) return;
      pathwayStations.push({ pathway: p, step: s, stepIndex: idx, totalSteps: steps.length });
      const prev = steps[idx - 1];
      const next = steps[idx + 1];
      if (prev) push('in', { name: prev.atlasRef?.atlasLabels?.[0] || trunc(prev.title, 42), atlasLabel: prev.atlasRef?.atlasLabels?.[0] || null, markerId: prev.atlasRef?.markerId || null, via: `${p.shortName || p.name} · previous station` });
      if (next) push('out', { name: next.atlasRef?.atlasLabels?.[0] || trunc(next.title, 42), atlasLabel: next.atlasRef?.atlasLabels?.[0] || null, markerId: next.atlasRef?.markerId || null, via: `${p.shortName || p.name} · next station` });
    });
  }

  /* 4) Mined directional sentences */
  const statementsIn = [];
  const statementsOut = [];
  const seenClaims = new Set();
  for (const { sent, claim } of sentences) {
    const s = sent.toLowerCase();
    const isIn = /\b(receiv\w*|afferent\w*|inputs? from|innervated by|driven by)\b/.test(s);
    const isOut = /\b(projects? to|sends? .{0,40}\bto\b|outputs? to|innervates?\b|efferent\w*)\b/.test(s);
    const key = `${claim.id || sent.slice(0, 40)}|${isIn ? 'in' : 'out'}`;
    if (seenClaims.has(key)) continue;
    if (isIn && statementsIn.length < 3) { statementsIn.push({ text: sent, claim }); seenClaims.add(key); }
    else if (isOut && statementsOut.length < 3) { statementsOut.push({ text: sent, claim }); seenClaims.add(key); }
  }

  /* 5) Disorder brain findings, neurochemistry, circuit roles & genetics */
  const disorderFindings = [];
  const disorderNeurochem = [];
  const disorderCircuits = [];
  const linkedDisorderMap = new Map();
  const explicitDisorderIds = new Set(entry?.disorderLinks || []);

  for (const d of data.disorders) {
    let touched = explicitDisorderIds.has(d.id);
    for (const bf of d.brainFindings || []) {
      if (matchesAtlasRef(bf.where, labelSet, markerId)) {
        touched = true;
        disorderFindings.push({ disorder: d, finding: bf });
      }
    }
    for (const nc of d.neurochemistry || []) {
      const hitWhere = (nc.where || []).find((w) => matchesAtlasRef(w, labelSet, markerId));
      if (hitWhere) {
        touched = true;
        disorderNeurochem.push({ disorder: d, nc, precision: hitWhere.precision });
      }
    }
    for (const dc of d.circuits || []) {
      const hitNode = (dc.nodes || []).find((n) => matchesAtlasRef(n, labelSet, markerId));
      if (hitNode) {
        touched = true;
        disorderCircuits.push({ disorder: d, circuit: dc, precision: hitNode.precision });
      }
    }
    if (touched) linkedDisorderMap.set(d.id, d);
  }

  // Risk genes linked via matched disorders (deduplicated)
  const linkedGenes = [];
  const seenGeneSyms = new Set();
  for (const d of linkedDisorderMap.values()) {
    for (const sym of d.genetics?.geneSymbols || []) {
      if (seenGeneSyms.has(sym)) continue;
      const g = data.regGenesBySymbol.get(sym);
      if (g) {
        seenGeneSyms.add(sym);
        linkedGenes.push({ gene: g, disorders: [d.name] });
      }
    }
  }
  // Attach all matched disorder names per gene
  for (const item of linkedGenes) {
    item.disorders = [...linkedDisorderMap.values()]
      .filter((d) => (d.genetics?.geneSymbols || []).includes(item.gene.symbol))
      .map((d) => d.name);
  }

  /* 6) Receptors expressed here + drugs acting on them (with cited PDSP Ki) */
  const receptorEvidence = [];
  const uniqueDrugIds = new Set();
  for (const r of data.receptors) {
    const site = (r.principalSites || []).find((ps) => matchesAtlasRef(ps.where, labelSet, markerId));
    if (!site) continue;
    const drugs = data.drugsByReceptor.get(r.id) || [];
    drugs.forEach((dr) => uniqueDrugIds.add(dr.id));
    receptorEvidence.push({ receptor: r, site, drugs });
  }

  /* 7) Linked transmitters & clinical syndromes */
  const txIds = new Set();
  linkedCircuits.forEach((c) => (c.linkedTransmitters || []).forEach((id) => txIds.add(id)));
  disorderNeurochem.forEach((x) => { if (x.nc.transmitter) txIds.add(String(x.nc.transmitter).toLowerCase()); });
  const linkedTransmitters = data.transmitters.filter((t) => txIds.has(t.id));

  const circuitIdSet = new Set(linkedCircuits.map((c) => c.id));
  const linkedSyndromes = data.syndromes.filter((s) => (s.linkedCircuits || []).some((cid) => circuitIdSet.has(cid)));

  /* 8) Resident clinical case rounds highlighting this structure */
  const linkedCases = data.residentCases.filter((rc) =>
    (rc.highlightLabels || []).some((l) => labelSet.has(String(l).toLowerCase())),
  );

  /* 9) Tally total cited claims & unique sources across ALL layers */
  const allSourceIds = new Set();
  let totalClaims = 0;
  const addSrc = (arr) => (arr || []).forEach((id) => { if (id) allSourceIds.add(id); });
  if (entry) {
    for (const b of BLOCKS) {
      for (const c of entry[b.key]?.details || []) {
        totalClaims++;
        addSrc(c.sourceIds);
      }
    }
  }
  for (const x of disorderFindings) { totalClaims++; addSrc(x.finding.claim?.sourceIds); if (x.finding.effectSize?.sourceId) allSourceIds.add(x.finding.effectSize.sourceId); }
  for (const x of disorderNeurochem) { totalClaims++; addSrc(x.nc.claim?.sourceIds); }
  for (const x of receptorEvidence) {
    totalClaims += 2;
    addSrc(x.receptor.signalling?.sourceIds);
    addSrc(x.site.claim?.sourceIds);
    x.drugs.forEach((dr) => { if (dr.kiSourceId) allSourceIds.add(dr.kiSourceId); });
  }
  for (const c of linkedCircuits) addSrc(c.sourceIds);
  for (const x of linkedGenes) {
    totalClaims++;
    addSrc(x.gene.function?.sourceIds);
    if (x.gene.constraint?.sourceId) allSourceIds.add(x.gene.constraint.sourceId);
  }

  const functionText =
    entry?.physiology?.summary || entry?.anatomy?.summary || anatSummary || 'No summary — minor structure';

  const connections = {
    centerName: entry?.label || label,
    centerLabel: label,
    atlasLabels,
    markerId,
    exact: Boolean(entry),
    functionText,
    inputs,
    outputs,
    related,
    twoHop,
    statementsIn,
    statementsOut,
    circuitsThrough: linkedCircuits.map((c) => {
      const s = circuitEdgeSignSummary.get(c.id);
      const parts = [];
      if (s?.inLabels?.length) parts.push(`arrives ${s.inLabels.join(', ')}`);
      if (s?.outLabels?.length) parts.push(`leaves ${s.outLabels.join(', ')}`);
      return { id: c.id, name: c.name, signSummary: parts.join(', ') };
    }),
    pathwaysThrough: pathwayStations.map((ps) => ({ id: ps.pathway.id, name: ps.pathway.shortName || ps.pathway.name })),
    hasAny: Boolean(
      inputs.length || outputs.length || related.length ||
      statementsIn.length || statementsOut.length ||
      linkedCircuits.length || pathwayStations.length,
    ),
  };

  return {
    entry,
    label,
    connections,
    linkedCircuits,
    pathwayStations,
    disorderFindings,
    disorderNeurochem,
    disorderCircuits,
    linkedDisorders: [...linkedDisorderMap.values()],
    linkedGenes,
    receptorEvidence,
    uniqueDrugCount: uniqueDrugIds.size,
    linkedTransmitters,
    linkedSyndromes,
    linkedCases,
    totalClaims,
    totalSources: allSourceIds.size,
  };
}

/* ─────────────────────── HTML builders ─────────────────────── */

function recallStripHtml(d) {
  const coreJob = firstSentence(d.entry?.physiology?.summary || d.entry?.anatomy?.summary || d.connections.functionText);
  const topMnemonic = d.linkedCircuits.find((c) => c.mnemonic)?.mnemonic || '';
  const clinHook = firstSentence(d.entry?.clinical?.summary || '');
  const effPills = d.disorderFindings
    .filter((x) => x.finding.effectSize && typeof x.finding.effectSize.value === 'number')
    .slice(0, 4)
    .map(
      (x) => {
        const es = x.finding.effectSize;
        const shortM = es.metric === 'cohens_d' ? 'd' : es.metric === 'hedges_g' ? 'g' : (EFFECT_METRIC_LABEL[es.metric] || es.metric);
        const sign = es.value > 0 ? '+' : '';
        return `<button type="button" class="recall-eff-pill" data-open-disorder="${escHtml(x.disorder.id)}" title="${escHtml(x.disorder.name)}: ${escHtml(humanizeFinding(x.finding.finding))} (${escHtml(formatEffectSize(es))})"><strong>${escHtml(disorderShort(x.disorder))}</strong> ${escHtml(shortM)} ${sign}${es.value}</button>`;
      },
    )
    .join('');

  const jump = (target, label, count) =>
    count > 0 ? `<button type="button" class="recall-jump-pill" data-scroll-sec="${escHtml(target)}">${escHtml(label)} <span>${count}</span></button>` : '';

  const inNames = d.connections.inputs.slice(0, 2).map((c) => c.name).join(', ');
  const outNames = d.connections.outputs.slice(0, 2).map((c) => c.name).join(', ');

  return `
    <div class="inspector-section recall-card" id="sec-recall">
      <div class="recall-card-top">
        <span class="recall-kicker">At-a-Glance Recall</span>
        <span class="recall-stats-chip">${d.totalClaims} claims · ${d.totalSources} sources</span>
      </div>
      <p class="recall-core-job">${escHtml(coreJob)}</p>
      ${inNames || outNames ? `<div class="recall-flow">${inNames ? `<span class="recall-in">← ${escHtml(inNames)}</span>` : ''}<span class="recall-hub">${escHtml(trunc(d.connections.centerName, 26))}</span>${outNames ? `<span class="recall-out">${escHtml(outNames)} →</span>` : ''}</div>` : ''}
      ${topMnemonic ? `<div class="recall-hook"><strong>Mnemonic:</strong> ${escHtml(topMnemonic)}</div>` : clinHook ? `<div class="recall-hook recall-hook-clin"><strong>Clinical hook:</strong> ${escHtml(clinHook)}</div>` : ''}
      ${effPills ? `<div class="recall-eff-row">${effPills}</div>` : ''}
      <div class="recall-jump-bar" role="navigation" aria-label="Jump to structure evidence section">
        ${jump('sec-connections', 'Pathways', d.connections.inputs.length + d.connections.outputs.length + d.connections.related.length)}
        ${jump('sec-circuits', 'Circuits', d.linkedCircuits.length)}
        ${jump('sec-sensory', 'Sensory', d.pathwayStations.length)}
        ${jump('sec-disorders', 'Findings', d.disorderFindings.length + d.disorderNeurochem.length)}
        ${jump('sec-receptors-drugs', 'Receptors/Drugs', d.receptorEvidence.length)}
        ${jump('sec-syndromes-cases', 'Cases & Syndromes', d.linkedSyndromes.length + d.linkedCases.length)}
        ${jump('sec-genes-tx', 'Genes/Tx', d.linkedGenes.length + d.linkedTransmitters.length)}
        ${d.entry ? `<button type="button" class="recall-jump-pill" data-scroll-sec="sec-medical">Full Medical <span>4</span></button>` : ''}
      </div>
    </div>
  `;
}

function connSignGlyph(sign) {
  if (sign === 'excitatory') return '+';
  if (sign === 'inhibitory') return '−';
  if (sign === 'modulatory') return '~';
  return '';
}

function connChipHtml(c) {
  const sg = connSignGlyph(c.sign);
  const sgBadge = sg ? `<span class="conn-sign-pill sign-${escHtml(c.sign)}" title="${escHtml(c.sign)}">${sg}</span>` : '';
  const inner = `<span class="conn-chip-name">${sgBadge}${escHtml(c.name)}</span>${c.via ? `<span class="conn-chip-via">${escHtml(c.via)}</span>` : ''}`;
  if (c.atlasLabel) {
    return `<button type="button" class="link-chip conn-chip" data-structure-label="${escHtml(c.atlasLabel)}" title="Jump to ${escHtml(c.name)} in the brain">${inner}</button>`;
  }
  return `<span class="conn-chip conn-chip-static" title="${escHtml(c.via || '')}">${inner}</span>`;
}

function connectionsDiagramHtml(conn) {
  const ins = conn.inputs.slice(0, 5);
  const outs = conn.outputs.slice(0, 5);
  if (!ins.length && !outs.length) return '';
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const rowH = 44;
  const cy = 30 + ins.length * rowH + 34;
  const H = cy + 40 + outs.length * rowH + 26;
  const cx = 180;
  const parts = [];
  parts.push(`<text x="16" y="16" font-size="10.5" font-weight="700" fill="#92400e">● INPUTS — signals arriving here</text>`);
  ins.forEach((c, i) => {
    const y = 24 + i * rowH;
    const off = (i - (ins.length - 1) / 2) * 22;
    const d = `M ${cx + off} ${y + 38} C ${cx + off} ${y + 58}, ${cx} ${cy - 52}, ${cx} ${cy - 32}`;
    const sg = connSignGlyph(c.sign);
    parts.push(`<path d="${d}" fill="none" stroke="#d97706" stroke-width="1.8" opacity="0.7"${c.sign === 'modulatory' ? ' stroke-dasharray="4 3"' : ''}/>`);
    if (!reduced) parts.push(`<circle r="3.6" fill="#d97706"><animateMotion dur="${2 + i * 0.3}s" repeatCount="indefinite" path="${d}"/></circle>`);
    parts.push(`<rect x="16" y="${y}" width="328" height="38" rx="7" fill="#fffdf7" stroke="#d97706" stroke-width="1.2"/>`);
    parts.push(`<text x="26" y="${y + 17}" font-size="12" font-weight="600" fill="#3a2f22">${sg ? `[${sg}] ` : ''}${escHtml(trunc(c.name, 41))}</text>`);
    if (c.via && !String(c.via).startsWith('Cited anatomical')) parts.push(`<text x="26" y="${y + 31}" font-size="9" fill="#8a7a5f">${escHtml(trunc(c.via, 52))}</text>`);
  });
  parts.push(`<rect x="36" y="${cy - 32}" width="288" height="64" rx="11" fill="#7c3aed"/>`);
  parts.push(`<text x="${cx}" y="${cy - 7}" text-anchor="middle" font-size="14" font-weight="700" fill="#ffffff">${escHtml(trunc(conn.centerName, 34))}</text>`);
  parts.push(`<text x="${cx}" y="${cy + 13}" text-anchor="middle" font-size="10" fill="#e9d5ff">integrates inputs → sends outputs</text>`);
  const oy = cy + 40;
  parts.push(`<text x="16" y="${oy + 2}" font-size="10.5" font-weight="700" fill="#115e59">● OUTPUTS — signals leaving here</text>`);
  outs.forEach((c, i) => {
    const y = oy + 10 + i * rowH;
    const off = (i - (outs.length - 1) / 2) * 22;
    const d = `M ${cx} ${cy + 32} C ${cx} ${cy + 52}, ${cx + off} ${y - 22}, ${cx + off} ${y}`;
    const sg = connSignGlyph(c.sign);
    parts.push(`<path d="${d}" fill="none" stroke="#0f766e" stroke-width="1.8" opacity="0.7"${c.sign === 'modulatory' ? ' stroke-dasharray="4 3"' : ''}/>`);
    if (!reduced) parts.push(`<circle r="3.6" fill="#0f766e"><animateMotion dur="${2.3 + i * 0.3}s" repeatCount="indefinite" path="${d}"/></circle>`);
    parts.push(`<rect x="16" y="${y}" width="328" height="38" rx="7" fill="#fffdf7" stroke="#0f766e" stroke-width="1.2"/>`);
    parts.push(`<text x="26" y="${y + 17}" font-size="12" font-weight="600" fill="#3a2f22">${sg ? `[${sg}] ` : ''}${escHtml(trunc(c.name, 41))}</text>`);
    if (c.via && !String(c.via).startsWith('Cited anatomical')) parts.push(`<text x="26" y="${y + 31}" font-size="9" fill="#5f7a72">${escHtml(trunc(c.via, 52))}</text>`);
  });
  return `<div class="conn-diagram-wrap" role="img" aria-label="Connections diagram for ${escHtml(conn.centerName)}"><svg viewBox="0 0 360 ${H}" class="conn-diagram" preserveAspectRatio="xMidYMid meet">${parts.join('')}</svg></div>`;
}

function connectionsSectionHtml(conn) {
  if (!conn.hasAny) return '';
  const isQuick = appState.depth === 'quick';
  const col = (title, items, cls) => items.length ? `
    <div class="conn-col">
      <div class="section-label ${cls}">${escHtml(title)} (${items.length})</div>
      <div class="chip-bar">${items.map(connChipHtml).join('')}</div>
    </div>` : '';
  const statements = [...conn.statementsIn.map((s) => ({ ...s, dir: 'in' })), ...conn.statementsOut.map((s) => ({ ...s, dir: 'out' }))];
  const has3d = [...conn.inputs, ...conn.outputs, ...conn.related].some((c) => c.atlasLabel);
  const twoHop = conn.twoHop || [];
  return `
    <div class="inspector-section connections-section" id="sec-connections">
      <div class="section-label">Signal Flow &amp; Connections — ${escHtml(conn.centerName)}</div>
      ${connectionsDiagramHtml(conn)}
      <div class="conn-cols">
        ${col('Inputs ← arriving here', conn.inputs, 'conn-in')}
        ${col('Outputs → leaving here', conn.outputs, 'conn-out')}
      </div>
      ${!isQuick && conn.related.length ? `<div class="section-label" style="margin-top:8px">Related structures (direction unspecified in source) (${conn.related.length})</div><div class="chip-bar">${conn.related.map(connChipHtml).join('')}</div>` : ''}
      ${!isQuick && statements.length ? `
        <details class="ev-sub-details" style="margin-top:8px">
          <summary>Cited connection statements (${statements.length})</summary>
          ${statements.map((s) => `<div class="medical-claim"><span class="badge ${s.dir === 'in' ? 'ev-moderate' : 'ev-strong'}">${s.dir === 'in' ? 'input →' : '→ output'}</span> ${claimHtml({ ...s.claim, text: s.text })}</div>`).join('')}
        </details>
      ` : ''}
      ${has3d ? `<div class="chip-bar" style="margin-top:8px"><button type="button" class="link-chip primary-chip" data-connections-3d aria-pressed="false">Show connections in 3D</button>${twoHop.length ? `<button type="button" class="link-chip" data-connections-2hop aria-pressed="false" title="Expand 2-hop circuit neighbourhood (capped at 18 total edges)">2-hop neighbourhood (${twoHop.length})</button>` : ''}<span class="metric-key">Gold pulses in · teal pulses out.</span></div>` : ''}
      ${twoHop.length ? `<div class="two-hop-wrap" data-two-hop-list hidden><div class="section-label" style="margin-top:8px">2-hop circuit neighbourhood (capped at 18 total edges in 3D)</div><div class="chip-bar">${twoHop.map(connChipHtml).join('')}</div></div>` : ''}
    </div>
  `;
}

function circuitsStudyHtml(circuits) {
  if (!circuits.length) return '';
  const isQuick = appState.depth === 'quick';
  const cards = circuits
    .map((c, idx) => {
      const pearl = (c.clinicalPearls || [])[0] || '';
      const viva = (c.vivaQuestions || [])[0] || null;
      return `
        <details class="ev-learn-card"${!isQuick && idx === 0 ? ' open' : ''}>
          <summary class="ev-learn-head">
            <span class="ev-learn-title">${escHtml(c.name)}</span>
            <span class="ev-learn-tag">${escHtml(c.primaryTransmitter || 'Circuit')}</span>
          </summary>
          <div class="ev-learn-body">
            ${c.originToTarget ? `<div class="ev-route-line">${escHtml(c.originToTarget)}</div>` : ''}
            ${c.mnemonic ? `<div class="ev-mnemonic-box"><strong>Mnemonic:</strong> ${escHtml(c.mnemonic)}</div>` : ''}
            <div class="ev-duo-grid">
              ${c.hyperactivityEffect ? `<div class="ev-duo-cell ev-hyper"><span class="ev-duo-lbl">↑ Hyperactive</span><p>${escHtml(isQuick ? firstSentence(c.hyperactivityEffect) : c.hyperactivityEffect)}</p></div>` : ''}
              ${c.hypoactivityEffect ? `<div class="ev-duo-cell ev-hypo"><span class="ev-duo-lbl">↓ Hypoactive</span><p>${escHtml(isQuick ? firstSentence(c.hypoactivityEffect) : c.hypoactivityEffect)}</p></div>` : ''}
            </div>
            ${!isQuick && pearl ? `<div class="ev-pearl-line"><strong>Clinical pearl:</strong> ${escHtml(pearl)}</div>` : ''}
            ${!isQuick && viva ? `<details class="source-details"><summary>Viva check: ${escHtml(trunc(viva.q || viva.question || '', 68))}</summary><p class="inspector-prose" style="margin-top:4px">${escHtml(viva.a || viva.answer || '')}</p></details>` : ''}
            <div class="chip-bar" style="margin-top:6px">
              <button type="button" class="link-chip primary-chip" data-walk-circuit="${escHtml(c.id)}">Walk in 3D</button>
              <button type="button" class="link-chip" data-open-circuit="${escHtml(c.id)}">Open Circuit Sheet</button>
            </div>
            ${!isQuick ? sourcesDetailsHtml(c.sourceIds) : ''}
          </div>
        </details>
      `;
    })
    .join('');
  return `
    <div class="inspector-section" id="sec-circuits">
      <div class="section-label">High-Yield Circuits &amp; Mnemonics (${circuits.length})</div>
      <div class="ev-card-stack">${cards}</div>
    </div>
  `;
}

function sensoryStationsHtml(stations) {
  if (!stations.length) return '';
  const isQuick = appState.depth === 'quick';
  const cards = stations
    .map(({ pathway, step, totalSteps }) => `
      <div class="ev-learn-card ev-learn-static">
        <div class="ev-learn-head">
          <span class="ev-learn-title">${escHtml(pathway.shortName || pathway.name)} · Station ${escHtml(step.n)}/${totalSteps}</span>
          <button type="button" class="link-chip primary-chip" data-walk-sensory="${escHtml(pathway.id)}">Walk 3D</button>
        </div>
        <div class="ev-learn-body">
          <div class="claim-title">${escHtml(step.title)}</div>
          <p class="inspector-prose">${escHtml(isQuick ? firstSentence(step.plain || pathway.oneLiner) : step.plain || pathway.oneLiner)}</p>
          ${!isQuick && pathway.wardTip ? `<div class="ev-pearl-line"><strong>Ward tip:</strong> ${escHtml(pathway.wardTip)}</div>` : ''}
        </div>
      </div>
    `)
    .join('');
  return `
    <div class="inspector-section" id="sec-sensory">
      <div class="section-label">Sensory &amp; Integrative Pathways (${stations.length})</div>
      <div class="ev-card-stack">${cards}</div>
    </div>
  `;
}

function disorderEvidenceHtml(findings, neurochem, disorders) {
  if (!findings.length && !neurochem.length && !disorders.length) return '';
  const isQuick = appState.depth === 'quick';
  const findingCards = findings
    .map(({ disorder, finding }) => {
      const es = finding.effectSize ? formatEffectSize(finding.effectSize) : '';
      return `
        <div class="ev-finding-card">
          <div class="ev-finding-head">
            <button type="button" class="link-chip primary-chip" data-open-disorder="${escHtml(disorder.id)}">${escHtml(disorder.name)}</button>
            <span class="ev-tag-chip">${escHtml(humanizeFinding(finding.finding))}</span>
            ${finding.stage ? `<span class="metric-key">${escHtml(finding.stage)}</span>` : ''}
            ${es ? `<span class="ev-eff-badge" title="Measured numeric effect size (${escHtml(finding.effectSize.sourceId || '')})">${escHtml(es)}</span>` : ''}
          </div>
          ${finding.claim ? `<div class="ev-finding-claim">${claimHtml(finding.claim)}</div>` : ''}
        </div>
      `;
    })
    .join('');

  const ncCards = neurochem
    .map(({ disorder, nc }) => `
      <div class="ev-finding-card ev-nc-card">
        <div class="ev-finding-head">
          <button type="button" class="link-chip" data-open-disorder="${escHtml(disorder.id)}">${escHtml(disorder.name)}</button>
          <span class="ev-tag-chip ev-tag-nc">${escHtml(nc.transmitter || 'Transmitter')}</span>
        </div>
        ${nc.alteration ? `<p class="ev-nc-alt">${escHtml(nc.alteration)}</p>` : ''}
        ${!isQuick && nc.claim ? `<div class="ev-finding-claim">${claimHtml(nc.claim)}</div>` : ''}
      </div>
    `)
    .join('');

  // Disorders linked via entry.disorderLinks or circuit nodes even without a direct brainFinding here
  const findingDisorderIds = new Set([...findings.map((x) => x.disorder.id), ...neurochem.map((x) => x.disorder.id)]);
  const extraDisorders = disorders.filter((d) => !findingDisorderIds.has(d.id));
  const extraHtml = extraDisorders.length
    ? `<div class="ev-extra-row"><span class="metric-key">Also implicated in:</span><div class="chip-bar">${extraDisorders
        .map((d) => `<button type="button" class="link-chip" data-open-disorder="${escHtml(d.id)}">${escHtml(d.name)}</button>`)
        .join('')}</div></div>`
    : '';

  return `
    <div class="inspector-section" id="sec-disorders">
      <div class="section-label">Disorder Brain Findings &amp; Effect Sizes (${findings.length + neurochem.length})</div>
      <div class="ev-card-stack">
        ${findingCards}
        ${ncCards}
      </div>
      ${extraHtml}
    </div>
  `;
}

function receptorsAndDrugsHtml(receptorEvidence, centerLabel, totalDrugCount) {
  if (!receptorEvidence.length) return '';
  const isQuick = appState.depth === 'quick';
  const rows = receptorEvidence
    .map(({ receptor, site, drugs }) => {
      const shownDrugs = drugs.slice(0, isQuick ? 4 : 10);
      const drugChips = shownDrugs
        .map((dr) => {
          const kiText = typeof dr.kiNm === 'number' && dr.kiSourceId ? ` · Ki ${dr.kiNm} nM` : '';
          const title = `${dr.name} (${dr.action})${kiText}${dr.kiSourceId ? ` [PDSP]` : ''}`;
          return dr.hasClinicalDetail
            ? `<button type="button" class="ev-drug-chip" data-open-drug="${escHtml(dr.id)}" title="${escHtml(title)}"><strong>${escHtml(dr.name)}</strong> <span class="ev-drug-act">${escHtml(dr.action)}</span>${kiText ? `<span class="ev-drug-ki">${escHtml(kiText)}</span>` : ''}</button>`
            : `<span class="ev-drug-chip ev-drug-static" title="${escHtml(title)}"><strong>${escHtml(dr.name)}</strong> <span class="ev-drug-act">${escHtml(dr.action)}</span></span>`;
        })
        .join('');
      const moreCount = drugs.length - shownDrugs.length;
      return `
        <details class="ev-learn-card"${!isQuick ? ' open' : ''}>
          <summary class="ev-learn-head">
            <span class="ev-learn-title">${escHtml(receptor.id)} · ${escHtml(receptor.name)}</span>
            <span class="ev-learn-tag">${escHtml(drugs.length)} drug${drugs.length === 1 ? '' : 's'}</span>
          </summary>
          <div class="ev-learn-body">
            <div class="ev-rec-meta">
              <span>${escHtml(receptor.family)}</span>
              <button type="button" class="link-chip" data-struct-synapse="${escHtml(receptor.id)}" title="Open synaptic zoom for ${escHtml(receptor.id)} at ${escHtml(centerLabel)}">Synaptic Zoom</button>
            </div>
            ${receptor.signalling ? `<div class="ev-rec-claim"><span class="ev-sub-lbl">Signalling</span> ${claimHtml(receptor.signalling)}</div>` : ''}
            ${site.claim ? `<div class="ev-rec-claim"><span class="ev-sub-lbl">Here</span> ${claimHtml(site.claim)}</div>` : ''}
            ${shownDrugs.length ? `<div class="ev-drug-wrap"><span class="ev-sub-lbl">Drugs targeting ${escHtml(receptor.id)} (lowest Ki first, PDSP-cited)</span><div class="chip-bar">${drugChips}${moreCount > 0 ? `<span class="metric-key">+${moreCount} more</span>` : ''}</div></div>` : ''}
          </div>
        </details>
      `;
    })
    .join('');

  return `
    <div class="inspector-section" id="sec-receptors-drugs">
      <div class="section-label">Receptors → Signalling → Drugs (${receptorEvidence.length} receptors · ${totalDrugCount} drugs)</div>
      <div class="ev-card-stack">${rows}</div>
    </div>
  `;
}

function syndromesAndCasesHtml(syndromes, cases) {
  if (!syndromes.length && !cases.length) return '';
  const isQuick = appState.depth === 'quick';
  const caseCards = cases
    .map(
      (rc) => `
      <div class="ev-finding-card ev-case-card">
        <div class="ev-finding-head">
          <strong class="claim-title" style="margin:0">${escHtml(rc.title)}</strong>
          <span class="ev-tag-chip">${escHtml(rc.difficulty || 'Case')}</span>
        </div>
        ${!isQuick && rc.vignette ? `<p class="inspector-prose">${escHtml(trunc(firstSentence(rc.vignette), 150))}</p>` : ''}
        <div class="chip-bar" style="margin-top:4px">
          <button type="button" class="link-chip amber-chip" data-open-case="${escHtml(rc.id)}">Practice Case in Resident Lab →</button>
        </div>
      </div>`,
    )
    .join('');

  const synChips = syndromes
    .map(
      (s) =>
        `<button type="button" class="link-chip" data-open-syndrome="${escHtml(s.id)}" title="${escHtml(s.primaryPathophysiologicalHallmark || s.name)}">${escHtml(s.name)}${s.icd11Code ? ` <span class="metric-key">${escHtml(s.icd11Code)}</span>` : ''}</button>`,
    )
    .join('');

  return `
    <div class="inspector-section" id="sec-syndromes-cases">
      <div class="section-label">Clinical Syndromes &amp; Resident Cases (${syndromes.length + cases.length})</div>
      ${caseCards ? `<div class="ev-card-stack">${caseCards}</div>` : ''}
      ${synChips ? `<div style="margin-top:${cases.length ? '8px' : '0'}"><span class="ev-sub-lbl">Linked clinical syndromes</span><div class="chip-bar" style="margin-top:4px">${synChips}</div></div>` : ''}
    </div>
  `;
}

function genesAndTransmittersHtml(genes, transmitters) {
  if (!genes.length && !transmitters.length) return '';
  const isQuick = appState.depth === 'quick';
  const txChips = transmitters
    .map(
      (t) => `<button type="button" class="link-chip primary-chip" data-open-transmitter="${escHtml(t.id)}">${escHtml(t.name)}</button>`,
    )
    .join('');

  const geneRows = genes
    .slice(0, isQuick ? 6 : 16)
    .map(({ gene, disorders }) => {
      const constraintTxt =
        gene.constraint && typeof gene.constraint.pLI === 'number'
          ? `pLI ${gene.constraint.pLI.toFixed(2)} · oeLoF ${Number(gene.constraint.oeLoF).toFixed(2)}`
          : '';
      return `
        <div class="ev-gene-row">
          <div class="ev-gene-head">
            <strong class="ev-gene-sym">${escHtml(gene.symbol)}</strong>
            <span class="metric-key">${escHtml(gene.variantClass || '')}</span>
            ${constraintTxt ? `<span class="ev-eff-badge ev-eff-muted" title="gnomAD v4 loss-of-function constraint">${escHtml(constraintTxt)}</span>` : ''}
            <span class="metric-key">${escHtml(disorders.join(', '))}</span>
          </div>
          ${!isQuick && gene.function ? `<div class="ev-finding-claim">${claimHtml(gene.function)}</div>` : ''}
        </div>
      `;
    })
    .join('');

  return `
    <div class="inspector-section" id="sec-genes-tx">
      <div class="section-label">Neurotransmitters &amp; Linked Genetics (${transmitters.length} NT · ${genes.length} genes)</div>
      ${txChips ? `<div class="chip-bar" style="margin-bottom:${genes.length ? '8px' : '0'}">${txChips}</div>` : ''}
      ${geneRows ? `<details class="ev-sub-details"${!isQuick ? ' open' : ''}><summary>Linked disorder risk genes (${genes.length}) — gnomAD constraint</summary><div class="ev-card-stack" style="margin-top:6px">${geneRows}</div></details>` : ''}
    </div>
  `;
}

/* ─────────────────────── public hover preview ─────────────────────── */

const hoverCache = new Map();

/**
 * Compact, evidence-based hover preview: core function, precision, top cited
 * anatomy/physiology/psychiatry claim, mnemonic, counts of disorders/receptors/
 * drugs/cases, and top input/output connections.
 */
const BA_SCHEMATIC_IDS = new Set(['BA17', 'BA3', 'BA41']);

function buildBrodmannCardData(anat, broadmannById) {
  const bm = anat?.broadmann;
  if (!bm || !broadmannById || !broadmannById.size) return null;
  const primaryId = bm.primary || null;
  const primaryArea = primaryId ? broadmannById.get(primaryId) : null;
  const alsoIds = (bm.also || []).filter((id) => id && id !== primaryId);
  const alsoAreas = alsoIds
    .map((id) => broadmannById.get(id))
    .filter(Boolean)
    .map((a) => ({
      id: a.id,
      number: a.number,
      name: a.name,
      lobe: a.lobe,
      gyrus: a.gyrus,
      group: a.group,
      functionPlain: a.functionPlain,
      functionResident: a.functionResident,
      cytoarchitecture: a.cytoarchitecture,
      clinicalPearl: a.clinicalPearl,
      mnemonic: a.mnemonic,
      examTrap: a.examTrap,
      mappingConfidence: a.mappingConfidence || null,
      isSchematic: BA_SCHEMATIC_IDS.has(a.id),
      evidence: a.evidence,
      sourceIds: a.sourceIds || [],
    }));
  if (!primaryArea) {
    if (!alsoAreas.length) return null;
    return {
      isBoundary: true,
      note: bm.note || '',
      id: null,
      number: null,
      name: 'Boundary sulcus',
      lobe: anat.region || '',
      gyrus: anat.label || '',
      group: null,
      alsoAreas,
    };
  }
  return {
    isBoundary: false,
    note: bm.note || '',
    id: primaryArea.id,
    number: primaryArea.number,
    name: primaryArea.name,
    lobe: primaryArea.lobe,
    gyrus: primaryArea.gyrus,
    group: primaryArea.group,
    sideNote: primaryArea.sideNote || '',
    functionPlain: primaryArea.functionPlain,
    functionResident: primaryArea.functionResident,
    cytoarchitecture: primaryArea.cytoarchitecture,
    connectionsIn: primaryArea.connectionsIn || [],
    connectionsOut: primaryArea.connectionsOut || [],
    clinicalPearl: primaryArea.clinicalPearl,
    mnemonic: primaryArea.mnemonic,
    examTrap: primaryArea.examTrap,
    mappingConfidence: primaryArea.mappingConfidence || null,
    isSchematic: BA_SCHEMATIC_IDS.has(primaryArea.id),
    evidence: primaryArea.evidence,
    sourceIds: primaryArea.sourceIds || [],
    alsoAreas,
  };
}

/**
 * Render the "Brodmann Areas in this gyrus" inspector section using the exact
 * same evidence badge and source-list helpers as the medical dossier.
 */
export async function renderBrodmannInspectorHtml(anat, broadmannById, groupColors = {}) {
  const bm = anat?.broadmann;
  if (!bm || !broadmannById || !broadmannById.size) return '';
  await ensureSources();
  const orderedIds = [bm.primary, ...(bm.also || [])].filter(Boolean);
  const seen = new Set();
  const uniqueAreas = orderedIds
    .filter((id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return broadmannById.has(id);
    })
    .map((id) => ({ area: broadmannById.get(id), isPrimary: id === bm.primary }));
  if (!uniqueAreas.length) return '';

  const colorHexOf = (grp) => {
    const num = groupColors?.[grp];
    return typeof num === 'number' ? `#${num.toString(16).padStart(6, '0')}` : '#6b7280';
  };

  const cardsHtml = uniqueAreas
    .map(({ area, isPrimary }) => {
      const hex = colorHexOf(area.group);
      const isSchematic = BA_SCHEMATIC_IDS.has(area.id);
      const inOut =
        (area.connectionsIn?.length || area.connectionsOut?.length)
          ? `<div class="ba-insp-conn">${area.connectionsIn?.length ? `<div><strong>← In:</strong> ${escHtml(area.connectionsIn.join(' · '))}</div>` : ''}${area.connectionsOut?.length ? `<div><strong>Out →</strong> ${escHtml(area.connectionsOut.join(' · '))}</div>` : ''}</div>`
          : '';
      return `
        <div class="ba-insp-card${isPrimary ? ' is-primary' : ''}" style="--ba-color:${escHtml(hex)}">
          <div class="ba-insp-head">
            <span class="ba-badge" style="background:${escHtml(hex)}">BA ${escHtml(area.number)}</span>
            <strong class="ba-insp-name">${escHtml(area.name)}</strong>
            ${isPrimary ? '<span class="ba-role-chip">primary</span>' : '<span class="ba-role-chip ba-role-also">also</span>'}
            ${isSchematic ? '<span class="badge prec-schematic">schematic marker</span>' : ''}
            ${area.mappingConfidence === 'approximate' ? '<span class="badge ev-moderate">approximate</span>' : ''}
          </div>
          <div class="ba-insp-meta">${escHtml(area.lobe)} · ${escHtml(area.gyrus)}${area.sideNote ? ` · ${escHtml(area.sideNote)}` : ''}</div>
          <p class="inspector-prose" style="margin:4px 0"><strong>Function:</strong> ${escHtml(area.functionPlain)}</p>
          ${appState.depth !== 'quick' && area.functionResident ? `<p class="inspector-prose ba-insp-res">${escHtml(area.functionResident)}</p>` : ''}
          ${area.cytoarchitecture ? `<div class="ba-insp-detail"><strong>Cytoarchitecture:</strong> ${escHtml(area.cytoarchitecture)}</div>` : ''}
          ${inOut}
          ${area.clinicalPearl ? `<div class="ba-insp-pearl"><strong>Clinical pearl:</strong> ${escHtml(area.clinicalPearl)}</div>` : ''}
          ${area.examTrap ? `<div class="ba-insp-trap"><strong>Exam trap:</strong> ${escHtml(area.examTrap)}</div>` : ''}
          ${area.mnemonic ? `<div class="ev-mnemonic-box" style="margin-top:4px"><strong>Mnemonic:</strong> ${escHtml(area.mnemonic)}</div>` : ''}
          <div class="badge-row" style="margin-top:5px">${evBadge(area.evidence)}</div>
          ${sourcesDetailsHtml(area.sourceIds)}
        </div>`;
    })
    .join('');

  return `
    <div class="inspector-section ba-inspector-section" id="sec-brodmann">
      <div class="section-label">Brodmann Areas in This Gyrus (${uniqueAreas.length})</div>
      ${bm.note ? `<p class="inspector-prose metric-key" style="margin-bottom:6px">${escHtml(bm.note)}</p>` : ''}
      <div class="ev-card-stack">${cardsHtml}</div>
      <p class="ba-honesty-note">Colouring follows the gyrus — real Brodmann borders cut across gyri; treat edges as approximate.</p>
    </div>
  `;
}

export async function getStructureHoverData(label, anat, broadmannById = null) {
  if (!label) return null;
  const primaryBaId = anat?.broadmann?.primary || (anat?.broadmann?.also?.[0] ? `also-${anat.broadmann.also[0]}` : 'none');
  const cacheKey = `${label}|${appState.depth}|${primaryBaId}`;
  if (hoverCache.has(cacheKey)) return hoverCache.get(cacheKey);
  await ensureSources();
  const entry = await getStructureMedical(label);
  const dossier = await buildStructureDossier(entry, label, anat?.summary || '');
  const isQuick = appState.depth === 'quick';
  const clip = (text) => {
    const t = String(text || '');
    if (isQuick) return firstSentence(t);
    return t.length > 260 ? `${t.slice(0, 257)}…` : t;
  };
  const claimOf = (sec) => {
    const d = entry?.[sec]?.details?.[0];
    if (!d) return null;
    return { text: clip(d.text), evidence: d.evidence, sourceIds: d.sourceIds || [], lastReviewed: d.lastReviewed || null };
  };
  const anatomy = claimOf('anatomy');
  const physiology = claimOf('physiology');
  const psychiatry = claimOf('psychiatry');
  const seenSrc = new Set();
  const sourceLinks = [];
  for (const c of [anatomy, physiology, psychiatry]) {
    for (const sid of c?.sourceIds || []) {
      if (seenSrc.has(sid)) continue;
      seenSrc.add(sid);
      const s = sources?.get(sid);
      if (s) sourceLinks.push({ id: sid, title: s.title, url: sourceUrl(s) });
    }
  }
  const topEff = dossier.disorderFindings.find((x) => x.finding.effectSize);
  const broadmann = buildBrodmannCardData(anat, broadmannById);
  const data = {
    label: entry?.label || label,
    precision: entry?.precision || null,
    markerId: entry?.markerId || null,
    systemLabel: entry?.systemLabel || '',
    side: entry?.side || anat?.side || '',
    region: anat?.region || '',
    functionText: entry?.physiology?.summary || anat?.summary || '',
    anatomy,
    physiology,
    psychiatry,
    broadmann,
    mnemonic: dossier.linkedCircuits.find((c) => c.mnemonic)?.mnemonic || '',
    topEffect: topEff ? `${topEff.disorder.name}: ${formatEffectSize(topEff.finding.effectSize)}` : '',
    disorderCount: dossier.linkedDisorders.length,
    receptorCount: dossier.receptorEvidence.length,
    drugCount: dossier.uniqueDrugCount,
    claimCount: dossier.totalClaims,
    caseCount: dossier.linkedCases.length,
    inputs: dossier.connections.inputs.slice(0, 3).map((c) => c.name),
    outputs: dossier.connections.outputs.slice(0, 3).map((c) => c.name),
    circuitsThrough: (dossier.connections.circuitsThrough || []).slice(0, 3).map((c) => (c.signSummary ? `${c.name}: ${c.signSummary}` : c.name)),
    pathwaysThrough: (dossier.connections.pathwaysThrough || []).slice(0, 2).map((c) => c.name),
    hasEntry: Boolean(entry),
    sourceLinks: sourceLinks.slice(0, 4),
    sourceCount: dossier.totalSources,
  };
  hoverCache.set(cacheKey, data);
  return data;
}

/* ─────────────────────── main structure dossier HTML ─────────────────────── */

/**
 * Render the complete, easy-to-remember evidence dossier HTML for a structure:
 *   - Recall snapshot card (promoted directly under Plain-Language Function)
 *   - Signal flow & connections diagram (+ 3D pulse toggle)
 *   - High-yield circuits & mnemonics
 *   - Sensory & integrative pathway stations
 *   - Disorder brain findings, effect sizes & neurochemistry
 *   - Receptors → signalling → drugs (with cited PDSP Ki)
 *   - Clinical syndromes & resident case rounds
 *   - Neurotransmitters & linked disorder risk genes (gnomAD constraints)
 *   - Whole Medical Knowledge (Anatomy / Physiology / Psychiatry / Clinical)
 */
export async function renderStructureMedicalHtml(label, anatSummary) {
  const entry = await getStructureMedical(label);
  await ensureSources();
  const d = await buildStructureDossier(entry, label, anatSummary);
  lastConnections = d.connections;

  const hasAnything = Boolean(
    entry || d.connections.hasAny || d.disorderFindings.length || d.receptorEvidence.length ||
    d.linkedCircuits.length || d.pathwayStations.length || d.linkedCases.length,
  );
  if (!hasAnything) return '';

  const recallHtml = recallStripHtml(d);
  const connectionsHtml = connectionsSectionHtml(d.connections);
  const circuitsHtml = circuitsStudyHtml(d.linkedCircuits);
  const sensoryHtml = sensoryStationsHtml(d.pathwayStations);
  const disordersHtml = disorderEvidenceHtml(d.disorderFindings, d.disorderNeurochem, d.linkedDisorders);
  const receptorsHtml = receptorsAndDrugsHtml(d.receptorEvidence, d.connections.centerName, d.uniqueDrugCount);
  const synCasesHtml = syndromesAndCasesHtml(d.linkedSyndromes, d.linkedCases);
  const genesTxHtml = genesAndTransmittersHtml(d.linkedGenes, d.linkedTransmitters);

  const sideLabel = entry?.side ? entry.side.charAt(0).toUpperCase() + entry.side.slice(1) : 'Midline';
  const synHtml = entry?.synonyms?.length ? `<div class="metric-key" style="margin-bottom:6px"><strong>Also known as:</strong> ${escHtml(entry.synonyms.join(' · '))}</div>` : '';
  const blocks = entry ? BLOCKS.map((b) => blockHtml(entry[b.key], b.title, b.icon)).join('') : '';
  const headerBadges = entry
    ? `${precBadge(entry.precision)}${entry.markerId ? `<span class="badge prec-schematic">schematic marker: ${escHtml(entry.markerId)}</span>` : ''}<span class="metric-key">System</span><span class="metric-val">${escHtml(entry.systemLabel || entry.system)}</span><span class="metric-key">Laterality</span><span class="metric-val">${escHtml(sideLabel)}</span>`
    : `<span class="metric-key">Derived from cross-linked pathways, disorders, and receptors referencing this label.</span>`;

  const medicalHtml = entry
    ? `
      <div class="inspector-section medical-knowledge-section" id="sec-medical">
        <div class="section-label">Whole Medical Knowledge — Anatomy · Physiology · Psychiatry · Clinical</div>
        <div class="badge-row" style="margin-bottom:6px">${headerBadges}</div>
        ${synHtml}
        ${blocks}
      </div>
    `
    : '';

  return `
    ${recallHtml}
    ${connectionsHtml}
    ${circuitsHtml}
    ${sensoryHtml}
    ${disordersHtml}
    ${receptorsHtml}
    ${synCasesHtml}
    ${genesTxHtml}
    ${medicalHtml}
  `;
}

let chaptersCache = null;
export async function getChaptersData() {
  if (chaptersCache) return chaptersCache;
  chaptersCache = await fetchJson(`${CONTENT_BASE}/chapters/chapters.json`, { chapters: [] });
  return chaptersCache;
}

export async function getChapterForStructure(structureId, label) {
  const data = await getChaptersData();
  const chapters = data.chapters || [];
  if (structureId) {
    const byId = chapters.find((ch) => (ch.structureIds || []).includes(structureId));
    if (byId) return byId;
  }
  if (label) {
    const low = String(label).toLowerCase();
    const byLbl = chapters.find((ch) => (ch.atlasLabels || []).some((l) => l.toLowerCase() === low));
    if (byLbl) return byLbl;
  }
  return null;
}

export async function getDisordersAffectingStructure(label) {
  const bundle = await ensureEvidenceBundle();
  const low = String(label || '').toLowerCase();
  if (!low) return [];
  const results = [];
  for (const d of bundle.disorders || []) {
    const hit = (d.brainFindings || []).find((bf) =>
      (bf.where?.atlasLabels || []).some((l) => l.toLowerCase() === low || low.includes(l.toLowerCase())),
    );
    if (hit) {
      results.push({
        id: d.id,
        name: d.name,
        finding: humanizeFinding(hit.finding),
        status: d.status || 'full',
      });
    }
  }
  return results;
}

export async function getAllStructuresMap() {
  const bundle = await ensureEvidenceBundle();
  const map = new Map();
  for (const e of bundle.allEntries || []) map.set(e.id, e);
  return map;
}

export async function getAllLoadedDisorders() {
  const bundle = await ensureEvidenceBundle();
  return bundle.disorders || [];
}

