/**
 * Whole-medical-knowledge structure inspector for NeuroAtlas.
 *
 * Loads the flat label -> structure lookup (content/structures/lookup.json) and,
 * on demand, the per-system JSON files (content/structures/systems/<system>.json)
 * that carry the cited anatomy / physiology / psychiatry / clinical content.
 * Follows the same cite-only contract as the disorder engine: every claim shows
 * an evidence badge and resolved source links from sources.json.
 *
 * Connections layer: for every structure (all 209 medical entries, plus labels
 * without a full entry) this module derives its neuron pathway connections from
 * the cited data itself — relatedStructures (+ reverse links), psychiatric
 * circuit route neighbours, sensory pathway station neighbours, white-matter
 * tracts that reference it, and connection statements mined from its own cited
 * anatomy/physiology claims. Direction (input vs output) is classified from the
 * cited wording only; when the cited text does not specify a direction the link
 * is honestly shown as "related" rather than guessed.
 */

import { appState, escHtml } from './state.js';

const ASSET_BASE = import.meta.env?.BASE_URL || '/';
const CONTENT_BASE = `${ASSET_BASE}data/content`;

const LOOKUP_URL = `${CONTENT_BASE}/structures/lookup.json`;
const SOURCES_URL = `${CONTENT_BASE}/registries/sources.json`;

let lookupReady = false;
let lookup = null; // label -> array of structure entry stubs {id, system, ...}
const systemCache = new Map(); // systemId -> { structures: Map<id, entry> }
let sourcesReady = false;
let sources = null; // Map<sourceId, source>

const BLOCKS = [
  { key: 'anatomy', title: 'Anatomy', color: '#7c3aed' },
  { key: 'physiology', title: 'Physiology', color: '#0891b2' },
  { key: 'psychiatry', title: 'Psychiatry', color: '#be185d' },
  { key: 'clinical', title: 'Clinical correlation', color: '#b45309' },
];

function evBadge(level) {
  const lv = level || 'unsourced';
  return `<span class="badge ev-${escHtml(lv)}">${escHtml(lv)}</span>`;
}

function precBadge(precision) {
  if (!precision) return '';
  return `<span class="badge prec-${escHtml(precision)}">${escHtml(precision)}</span>`;
}

async function ensureLookup() {
  if (lookupReady) return lookup;
  let r;
  try {
    r = await fetch(LOOKUP_URL);
  } catch {
    lookupReady = true;
    lookup = {};
    return lookup;
  }
  const json = r.ok ? await r.json() : { lookup: {} };
  lookup = json.lookup || {};
  lookupReady = true;
  return lookup;
}

async function ensureSources() {
  if (sourcesReady) return sources;
  let r;
  try {
    r = await fetch(SOURCES_URL);
  } catch {
    sourcesReady = true;
    sources = new Map();
    return sources;
  }
  const json = r.ok ? await r.json() : { sources: [] };
  sources = new Map((json.sources || []).map((s) => [s.id, s]));
  sourcesReady = true;
  return sources;
}

async function ensureSystem(systemId) {
  if (systemCache.has(systemId)) return systemCache.get(systemId);
  let r;
  try {
    r = await fetch(`${CONTENT_BASE}/structures/systems/${encodeURIComponent(systemId)}.json`);
  } catch {
    systemCache.set(systemId, { structures: new Map() });
    return systemCache.get(systemId);
  }
  const json = r.ok ? await r.json() : { structures: [] };
  const map = new Map((json.structures || []).map((s) => [s.id, s]));
  systemCache.set(systemId, { structures: map });
  return systemCache.get(systemId);
}

/**
 * Resolve a full structure medical-content entry by atlas label (or markerId).
 * Returns the entry object or null when no detailed content exists for this label.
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

function sourcesDetailsHtml(sourceIds = []) {
  if (!sourceIds || !sourceIds.length) return '';
  const srcMap = sources;
  const rows = sourceIds
    .map((sid) => {
      const s = srcMap.get(sid);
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

function blockHtml(block, title) {
  if (!block) return '';
  const summaryP = block.summary ? `<p class="inspector-prose">${escHtml(block.summary)}</p>` : '';
  const detailsHtml = (block.details || [])
    .map((c) => `<div class="medical-claim">${claimHtml(c)}</div>`)
    .join('');
  return `
    <div class="medical-block">
      <div class="section-label">${escHtml(title)}</div>
      ${summaryP}
      ${detailsHtml}
    </div>
  `;
}

/* ─────────────────────── connections derivation ─────────────────────── */

let connData = null;
let connDataPromise = null;
let lastConnections = null;
export function getLastStructureConnections() {
  return lastConnections;
}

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
    const inPat = /\b(receiv\w*|afferent\w*|inputs?|innervated by|driven by)\b[^.]{0,90}/;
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

async function ensureConnectionData() {
  if (connData) return connData;
  if (!connDataPromise) {
    connDataPromise = (async () => {
      await ensureLookup();
      const byId = new Map();
      for (const stubs of Object.values(lookup || {})) {
        for (const s of stubs) {
          if (!byId.has(s.id)) byId.set(s.id, s);
        }
      }
      // load every system once so reverse related/tract links can be indexed
      const systemIds = [...new Set([...byId.values()].map((s) => s.system).filter(Boolean))];
      const systems = await Promise.all(systemIds.map((id) => ensureSystem(id)));
      const reverseRelated = new Map(); // entryId -> [entryId...]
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
      const [circuits, sensory] = await Promise.all([
        fetch(`${ASSET_BASE}data/clinical/circuits.json`, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : [])).catch(() => []),
        fetch(`${ASSET_BASE}data/content/pathways/sensory-pathways.json`, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      connData = {
        byId,
        reverseRelated,
        allEntries,
        circuits: Array.isArray(circuits) ? circuits : [],
        sensoryPaths: sensory?.pathways || [],
      };
      return connData;
    })();
  }
  return connDataPromise;
}

function prettyNameFromId(id) {
  return String(id || '')
    .replace(/^marker-/, '')
    .split('-')
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}

/** Fire-and-forget pre-warm so the first structure selection renders connections instantly. */
export function warmConnectionData() {
  ensureConnectionData().catch(() => {});
}

async function buildConnections(entry, label, anatSummary) {
  const data = await ensureConnectionData();
  const sentences = entry ? sentencesOf(entry) : [];
  const atlasLabels = entry?.atlasLabels?.length ? entry.atlasLabels : [label].filter(Boolean);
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

  // 1) relatedStructures (+ reverse) with direction classified from cited text
  const relatedIds = [
    ...(entry?.relatedStructures || []),
    ...(entry ? data.reverseRelated.get(entry.id) || [] : []),
  ];
  for (const rid of [...new Set(relatedIds)]) {
    if (entry && rid === entry.id) continue;
    const stub = resolveStub(rid);
    const name = stub?.label || prettyNameFromId(rid);
    const dir = classifyDirection(sentences, name);
    push(dir, {
      name,
      atlasLabel: stub?.atlasLabels?.[0] || stub?.label || null,
      markerId: stub?.markerId || null,
      via: 'Cited anatomical relationship',
    });
  }

  // 2) white-matter tracts referencing this structure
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

  // 3) psychiatric circuit route neighbours (previous hop in, next hop out)
  const circuitsThrough = [];
  const circuitIds = new Set(entry?.circuitLinks || []);
  for (const c of data.circuits) {
    const route = c.route || [];
    const idx = route.findIndex((h) => (h.atlasLabel && atlasLabels.includes(h.atlasLabel)) || h.structure === label || (c.brainStructures || []).includes(label) && h.structure === label);
    const inCircuit = circuitIds.has(c.id) || idx >= 0;
    if (!inCircuit) continue;
    circuitsThrough.push({ id: c.id, name: c.name });
    if (idx < 0) continue;
    const prev = route[idx - 1];
    const next = route[idx + 1];
    if (prev) push('in', { name: prev.structure, atlasLabel: prev.atlasLabel || null, via: `${c.name} · ${prev.action || prev.transmitter || 'previous station'}` });
    if (next) push('out', { name: next.structure, atlasLabel: next.atlasLabel || null, via: `${c.name} · ${next.action || next.transmitter || 'next station'}` });
  }

  // 4) sensory / integrative pathway station neighbours
  const pathwaysThrough = [];
  for (const p of data.sensoryPaths) {
    const steps = p.steps || [];
    const idx = steps.findIndex((s) => (s.atlasRef?.atlasLabels || []).some((l) => atlasLabels.includes(l)));
    if (idx < 0) continue;
    pathwaysThrough.push({ id: p.id, name: p.name });
    const prev = steps[idx - 1];
    const next = steps[idx + 1];
    if (prev) push('in', { name: prev.atlasRef?.atlasLabels?.[0] || trunc(prev.title, 42), atlasLabel: prev.atlasRef?.atlasLabels?.[0] || null, markerId: prev.atlasRef?.markerId || null, via: `${p.name} · previous station: ${trunc(prev.title, 48)}` });
    if (next) push('out', { name: next.atlasRef?.atlasLabels?.[0] || trunc(next.title, 42), atlasLabel: next.atlasRef?.atlasLabels?.[0] || null, markerId: next.atlasRef?.markerId || null, via: `${p.name} · next station: ${trunc(next.title, 48)}` });
  }

  // 5) connection statements mined from this entry's own cited claims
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

  const functionText =
    entry?.physiology?.summary || entry?.anatomy?.summary || anatSummary || 'No summary — minor structure';
  return {
    centerName: entry?.label || label,
    centerLabel: label,
    atlasLabels,
    markerId: entry?.markerId || null,
    exact: Boolean(entry),
    functionText,
    inputs,
    outputs,
    related,
    statementsIn,
    statementsOut,
    circuitsThrough,
    pathwaysThrough,
    hasAny: Boolean(inputs.length || outputs.length || related.length || statementsIn.length || statementsOut.length || circuitsThrough.length || pathwaysThrough.length),
  };
}

function trunc(text, n) {
  const t = String(text || '');
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

function connChipHtml(c) {
  const inner = `<span class="conn-chip-name">${escHtml(c.name)}</span>${c.via ? `<span class="conn-chip-via">${escHtml(c.via)}</span>` : ''}`;
  if (c.atlasLabel) {
    return `<button type="button" class="link-chip conn-chip" data-structure-label="${escHtml(c.atlasLabel)}" title="Jump to ${escHtml(c.name)} in the brain (label: ${escHtml(c.atlasLabel)})">${inner}</button>`;
  }
  return `<span class="conn-chip conn-chip-static" title="${escHtml(c.via || '')}">${inner}</span>`;
}

function connectionsDiagramHtml(conn) {
  const ins = conn.inputs.slice(0, 5);
  const outs = conn.outputs.slice(0, 5);
  if (!ins.length && !outs.length) return '';
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // Vertical flow for the narrow inspector: inputs on top → this structure → outputs below.
  const rowH = 36;
  const cy = 30 + ins.length * rowH + 34;
  const H = cy + 40 + outs.length * rowH + 26;
  const cx = 180;
  const parts = [];
  parts.push(`<text x="16" y="16" font-size="10.5" font-weight="700" fill="#92400e">● INPUTS — signals arriving here</text>`);
  ins.forEach((c, i) => {
    const y = 24 + i * rowH;
    const off = (i - (ins.length - 1) / 2) * 22;
    const d = `M ${cx + off} ${y + 30} C ${cx + off} ${y + 52}, ${cx} ${cy - 52}, ${cx} ${cy - 32}`;
    parts.push(`<path d="${d}" fill="none" stroke="#d97706" stroke-width="1.8" opacity="0.7"/>`);
    if (!reduced) parts.push(`<circle r="3.6" fill="#d97706"><animateMotion dur="${2 + i * 0.3}s" repeatCount="indefinite" path="${d}"/></circle>`);
    parts.push(`<rect x="16" y="${y}" width="328" height="30" rx="7" fill="#fffdf7" stroke="#d97706" stroke-width="1.2"/>`);
    parts.push(`<text x="26" y="${y + 19}" font-size="12" font-weight="600" fill="#3a2f22">${escHtml(trunc(c.name, 44))}</text>`);
  });
  parts.push(`<rect x="36" y="${cy - 32}" width="288" height="64" rx="11" fill="#7c3aed"/>`);
  parts.push(`<text x="${cx}" y="${cy - 7}" text-anchor="middle" font-size="14" font-weight="700" fill="#ffffff">${escHtml(trunc(conn.centerName, 34))}</text>`);
  parts.push(`<text x="${cx}" y="${cy + 13}" text-anchor="middle" font-size="10" fill="#e9d5ff">computes here — “function inside” below</text>`);
  const oy = cy + 40;
  parts.push(`<text x="16" y="${oy + 2}" font-size="10.5" font-weight="700" fill="#115e59">● OUTPUTS — signals leaving here</text>`);
  outs.forEach((c, i) => {
    const y = oy + 10 + i * rowH;
    const off = (i - (outs.length - 1) / 2) * 22;
    const d = `M ${cx} ${cy + 32} C ${cx} ${cy + 52}, ${cx + off} ${y - 22}, ${cx + off} ${y}`;
    parts.push(`<path d="${d}" fill="none" stroke="#0f766e" stroke-width="1.8" opacity="0.7"/>`);
    if (!reduced) parts.push(`<circle r="3.6" fill="#0f766e"><animateMotion dur="${2.3 + i * 0.3}s" repeatCount="indefinite" path="${d}"/></circle>`);
    parts.push(`<rect x="16" y="${y}" width="328" height="30" rx="7" fill="#fffdf7" stroke="#0f766e" stroke-width="1.2"/>`);
    parts.push(`<text x="26" y="${y + 19}" font-size="12" font-weight="600" fill="#3a2f22">${escHtml(trunc(c.name, 44))}</text>`);
  });
  return `<div class="conn-diagram-wrap" role="img" aria-label="Connections diagram for ${escHtml(conn.centerName)}: inputs at the top, this structure in the middle, outputs below"><svg viewBox="0 0 360 ${H}" class="conn-diagram" preserveAspectRatio="xMidYMid meet">${parts.join('')}</svg></div>`;
}

function connectionsSectionHtml(conn) {
  if (!conn.hasAny) return '';
  const col = (title, items, cls) => items.length ? `
    <div class="conn-col">
      <div class="section-label ${cls}">${escHtml(title)} (${items.length})</div>
      <div class="chip-bar">${items.map(connChipHtml).join('')}</div>
    </div>` : '';
  const statements = [...conn.statementsIn.map((s) => ({ ...s, dir: 'in' })), ...conn.statementsOut.map((s) => ({ ...s, dir: 'out' }))];
  const has3d = [...conn.inputs, ...conn.outputs, ...conn.related].some((c) => c.atlasLabel);
  return `
    <div class="inspector-section connections-section">
      <div class="section-label">Neuron Pathways &amp; Connections — ${escHtml(conn.centerName)}</div>
      <ol class="conn-steps">
        <li><strong>Structure:</strong> ${escHtml(conn.centerName)}${conn.exact ? ' (full cited anatomy below)' : ' (connections derived from pathways through this label)'}</li>
        <li><strong>Function inside:</strong> ${escHtml(conn.functionText)}</li>
        <li><strong>Signal flow:</strong> inputs arrive (gold), are computed here, then outputs leave (teal). Direction is classified only from the cited wording; unclassified links stay “related”.</li>
      </ol>
      ${connectionsDiagramHtml(conn)}
      <div class="conn-cols">
        ${col('Inputs — signals arriving here', conn.inputs, 'conn-in')}
        ${col('Outputs — signals leaving here', conn.outputs, 'conn-out')}
      </div>
      ${conn.related.length ? `<div class="section-label" style="margin-top:8px">Related structures (direction not specified in cited text) (${conn.related.length})</div><div class="chip-bar">${conn.related.map(connChipHtml).join('')}</div>` : ''}
      ${statements.length ? `
        <div class="section-label" style="margin-top:8px">Connection statements (cited)</div>
        ${statements.map((s) => `<div class="medical-claim"><span class="badge ${s.dir === 'in' ? 'ev-moderate' : 'ev-strong'}" title="${s.dir === 'in' ? 'Input to this structure' : 'Output from this structure'}">${s.dir === 'in' ? 'input →' : '→ output'}</span> ${claimHtml({ ...s.claim, text: s.text })}</div>`).join('')}
      ` : ''}
      ${has3d ? `<div class="chip-bar" style="margin-top:8px"><button type="button" class="link-chip primary-chip" data-connections-3d aria-pressed="false" title="Draw animated connection lines in the 3D brain: gold into this structure, teal out of it">Show connections in 3D</button><span class="metric-key">Pulses travel in the signal direction; click-off restores the plain brain.</span></div>` : ''}
    </div>
  `;
}

const hoverCache = new Map();

/**
 * Compact, evidence-based hover preview for a structure: function (physiology
 * summary), first cited anatomy + physiology (+ psychiatry) claims with badges
 * and resolved source links, and its top input/output connection names.
 * Cached per label; used by the cursor hover card and hand-pointing.
 */
export async function getStructureHoverData(label, anat) {
  if (!label) return null;
  const cacheKey = `${label}|${appState.depth}`;
  if (hoverCache.has(cacheKey)) return hoverCache.get(cacheKey);
  await ensureSources();
  const entry = await getStructureMedical(label);
  const conn = await buildConnections(entry, label, anat?.summary || '');
  const isQuick = appState.depth === 'quick';
  const clip = (text) => {
    const t = String(text || '');
    if (isQuick) return t.split(/(?<=[.!?])\s+/)[0];
    return t.length > 280 ? `${t.slice(0, 277)}…` : t;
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
      if (s) sourceLinks.push({ id: sid, title: s.title, url: s.doi ? `https://doi.org/${s.doi}` : s.url || '' });
    }
  }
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
    inputs: conn.inputs.slice(0, 3).map((c) => c.name),
    outputs: conn.outputs.slice(0, 3).map((c) => c.name),
    hasEntry: Boolean(entry),
    sourceLinks: sourceLinks.slice(0, 4),
    sourceCount: seenSrc.size,
  };
  hoverCache.set(cacheKey, data);
  return data;
}

/**
 * Render the full whole-medical-knowledge HTML for a structure entry, preceded
 * by the neuron pathways & connections section. Returns '' when neither an
 * entry nor any connections exist for this label.
 */
export async function renderStructureMedicalHtml(label, anatSummary) {
  const entry = await getStructureMedical(label);
  await ensureSources();
  const conn = await buildConnections(entry, label, anatSummary);
  lastConnections = conn;
  if (!entry && !conn.hasAny) return '';
  const blocks = entry ? BLOCKS.map((b) => blockHtml(entry[b.key], b.title)).join('') : '';
  const connectionsHtml = connectionsSectionHtml(conn);
  const sideLabel = entry?.side ? entry.side.charAt(0).toUpperCase() + entry.side.slice(1) : 'Midline';
  const headerBadges = entry
    ? `${precBadge(entry.precision)}${entry.markerId ? `<span class="badge prec-schematic">schematic marker: ${escHtml(entry.markerId)} — no mesh in the 437-structure atlas, calibrated placement only</span>` : ''}<span class="metric-key">System</span><span class="metric-val">${escHtml(entry.systemLabel)}</span><span class="metric-key">Laterality</span><span class="metric-val">${escHtml(sideLabel)}</span>`
    : `<span class="metric-key">No full medical-knowledge entry for this mesh yet — connections below are derived from the cited circuits/pathways that pass through this label.</span>`;
  return `
    ${connectionsHtml}
    <div class="inspector-section medical-knowledge-section">
      <div class="section-label">Whole Medical Knowledge</div>
      <div class="badge-row" style="margin-bottom:8px">
        ${headerBadges}
      </div>
      ${blocks}
    </div>
  `;
}
