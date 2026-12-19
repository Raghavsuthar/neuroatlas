/**
 * Whole-medical-knowledge structure inspector for NeuroAtlas.
 *
 * Loads the flat label -> structure lookup (content/structures/lookup.json) and,
 * on demand, the per-system JSON files (content/structures/systems/<system>.json)
 * that carry the cited anatomy / physiology / psychiatry / clinical content.
 * Follows the same cite-only contract as the disorder engine: every claim shows
 * an evidence badge and resolved source links from sources.json.
 */

import { appState, escHtml } from './state.js';

const CONTENT_BASE = '/data/content';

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
  // normalise: label -> array of stubs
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
  // Prefer exact > proxy > schematic, then first
  const order = { exact: 3, proxy: 2, schematic: 1 };
  const best = stubs.slice().sort((a, b) => (order[b.precision] || 0) - (order[a.precision] || 0))[0];
  const sys = await ensureSystem(best.system);
  return sys.structures.get(best.id) || null;
}

function sourcesDetailsHtml(sourceIds = []) {
  if (!sourceIds || !sourceIds.length) return '';
  const srcMap = sources; // ensured by caller before rendering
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

/**
 * Render the full whole-medical-knowledge HTML for a structure entry.
 * Returns '' when no content exists.
 */
export async function renderStructureMedicalHtml(label) {
  const entry = await getStructureMedical(label);
  if (!entry) return '';
  await ensureSources();
  const blocks = BLOCKS.map((b) => blockHtml(entry[b.key], b.title)).join('');
  const precisionChip = precBadge(entry.precision);
  const markerNote = entry.markerId
    ? `<span class="badge prec-schematic">schematic marker: ${escHtml(entry.markerId)} — no mesh in the 437-structure atlas, calibrated placement only</span>`
    : '';
  const sideLabel = entry.side ? entry.side.charAt(0).toUpperCase() + entry.side.slice(1) : 'Midline';
  return `
    <div class="inspector-section medical-knowledge-section">
      <div class="section-label">Whole Medical Knowledge</div>
      <div class="badge-row" style="margin-bottom:8px">
        ${precBadge(entry.precision)}
        ${markerNote}
        <span class="metric-key">System</span><span class="metric-val">${escHtml(entry.systemLabel)}</span>
        <span class="metric-key">Laterality</span><span class="metric-val">${escHtml(sideLabel)}</span>
      </div>
      ${blocks}
    </div>
  `;
}
