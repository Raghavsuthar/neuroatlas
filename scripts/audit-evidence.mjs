import fs from 'node:fs';
import path from 'node:path';

/*
 * Evidence audit + site index generator for NeuroAtlas.
 *
 *   node scripts/audit-evidence.mjs           → validates citations & writes:
 *     evidence-audit.json                              (full audit)
 *     content/generated/evidence-index.json            (site-facing index)
 *     public/data/content/generated/evidence-index.json (mirrored copy)
 *   node scripts/audit-evidence.mjs --strict  → exits 1 on unresolved sourceIds
 *
 * The "cite-only" contract: every evidence claim carries `evidence` (level)
 * and `sourceIds` resolved against content/registries/sources.json.
 */

const ROOT = process.cwd();
const STRICT = process.argv.includes('--strict');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

function writeJson(rel, data) {
  const abs = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, `${JSON.stringify(data, null, 2)}\n`);
}

const sources = read('content/registries/sources.json').sources || [];
const sourceById = new Map(sources.map((s) => [s.id, s]));

const disorderFiles = fs.readdirSync(path.join(ROOT, 'content/disorders'))
  .filter((f) => f.endsWith('.json') && f !== 'TEMPLATE.json')
  .sort();
const disorders = disorderFiles.map((f) => ({ file: f, data: read(`content/disorders/${f}`) }));

const circuits = read('public/data/clinical/circuits.json');
const transmitters = read('public/data/clinical/transmitters.json');
const syndromes = read('public/data/clinical/syndromes.json');
const drugs = read('public/data/clinical/drugs.json');
const sensory = (read('content/pathways/sensory-pathways.json').pathways || []);
const functionSystems = (read('public/data/brain-atlas/function-systems.json').systems || []);
const registries = {
  genes: read('content/registries/genes.json').genes || [],
  receptors: read('content/registries/receptors.json').receptors || [],
  treatments: read('content/registries/treatments.json').treatments || [],
  drugs: read('content/registries/drugs.json').drugs || [],
};
const registryIdOf = {
  genes: (x) => x.symbol || x.id,
  receptors: (x) => x.id,
  treatments: (x) => x.id,
  drugs: (x) => x.id,
};

const structureSystems = fs.readdirSync(path.join(ROOT, 'content/structures/systems'))
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => read(`content/structures/systems/${f}`));

/* ── Atlas manifest labels (for label integrity check) ───────────── */
const labels = new Set();
(function walkLabels(v) {
  if (Array.isArray(v)) v.forEach(walkLabels);
  else if (v && typeof v === 'object') {
    if (typeof v.label === 'string') labels.add(v.label);
    Object.values(v).forEach(walkLabels);
  }
})(read('public/data/brain-atlas/models/manifest.json'));
const markers = read('content/markers.json').markers || [];
const markerIds = new Set(markers.map((m) => m.id));

/* ── Collect evidence claims + source refs per scope ─────────────── */
const claims = []; // { scopeKind, scopeId, path, evidence, sourceIds }
const refs = []; // { scopeKind, scopeId, path, ids }

function walkClaim(v, scopeKind, scopeId, keyPath = '') {
  if (Array.isArray(v)) {
    v.forEach((x, i) => walkClaim(x, scopeKind, scopeId, `${keyPath}[${i}]`));
  } else if (v && typeof v === 'object') {
    for (const [k, val] of Object.entries(v)) {
      const p = keyPath ? `${keyPath}.${k}` : k;
      if (k === 'evidence' && typeof val === 'string') {
        const ids = Array.isArray(v.sourceIds) ? v.sourceIds.filter((x) => typeof x === 'string') : [];
        claims.push({ scopeKind, scopeId, path: p, evidence: val, sourceIds: ids });
        if (ids.length) refs.push({ scopeKind, scopeId, path: `${p}.sourceIds`, ids });
      } else if (/sourceIds$/i.test(k) && Array.isArray(val)) {
        // any *SourceIds array without an evidence level on the same object
        // (e.g. guidelineSourceIds, constraint.sourceIds)
        if (k !== 'sourceIds' || typeof v.evidence !== 'string') {
          refs.push({ scopeKind, scopeId, path: p, ids: val.filter((x) => typeof x === 'string') });
        }
      } else if (/sourceId$/i.test(k) && typeof val === 'string') {
        refs.push({ scopeKind, scopeId, path: p, ids: [val] });
      } else {
        walkClaim(val, scopeKind, scopeId, p);
      }
    }
  }
}

for (const { data } of disorders) walkClaim(data, 'disorder', data.id);
for (const c of circuits) walkClaim(c, 'circuit', c.id);
for (const s of sensory) walkClaim(s, 'sensory', s.id);
for (const sys of structureSystems) walkClaim(sys, 'structure', sys.system);
for (const [layer, list] of Object.entries(registries)) {
  for (const item of list) walkClaim(item, 'registry', `${layer}:${registryIdOf[layer](item)}`);
}
for (const t of transmitters) walkClaim(t, 'clinical', `transmitter:${t.id}`);
for (const s of syndromes) walkClaim(s, 'clinical', `syndrome:${s.id}`);
for (const d of drugs) walkClaim(d, 'clinical', `drug:${d.id}`);
for (const fsItem of functionSystems) walkClaim(fsItem, 'functional', fsItem.id);

const unresolved = [];
for (const r of refs) for (const id of r.ids) if (!sourceById.has(id)) unresolved.push({ ...r, missingId: id });

/* ── Per-source usage ─────────────────────────────────────────────── */
const usage = new Map(); // sourceId -> { kinds: {kind: Set(scopeId)}, total }
function addUsage(id, kind, scopeId) {
  if (!usage.has(id)) usage.set(id, { byKind: {} });
  const u = usage.get(id);
  if (!u.byKind[kind]) u.byKind[kind] = new Set();
  u.byKind[kind].add(scopeId);
}
for (const r of refs) {
  if (r.kind === 'ki') continue;
  for (const id of r.ids) addUsage(id, r.scopeKind, r.scopeId);
}
function usageSummary(id) {
  const u = usage.get(id);
  if (!u) return { total: 0 };
  const out = { total: 0 };
  for (const [kind, set] of Object.entries(u.byKind)) {
    out[kind] = [...set].sort();
    out.total += set.size;
  }
  return out;
}
const citedIds = new Set(usage.keys());
const orphanSources = sources.filter((s) => !citedIds.has(s.id)).map((s) => s.id);

/* ── Evidence-level distribution ─────────────────────────────────── */
const LEVEL_ORDER = ['established', 'strong', 'moderate', 'emerging', 'hypothesis', 'anatomy-textbook', 'schematic', 'unsourced'];
const levelCounts = {};
const levelByScope = { disorder: {}, circuit: {}, sensory: {}, structure: {}, clinical: {}, registry: {} };
for (const c of claims) {
  levelCounts[c.evidence] = (levelCounts[c.evidence] || 0) + 1;
  if (!levelByScope[c.scopeKind]) levelByScope[c.scopeKind] = {};
  levelByScope[c.scopeKind][c.evidence] = (levelByScope[c.scopeKind][c.evidence] || 0) + 1;
}
const evidenceLevels = Object.entries(levelCounts)
  .sort((a, b) => {
    const ia = LEVEL_ORDER.indexOf(a[0]);
    const ib = LEVEL_ORDER.indexOf(b[0]);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || b[1] - a[1];
  })
  .map(([level, count]) => ({ level, count }));

/* ── Source type distribution ────────────────────────────────────── */
const typeCounts = {};
for (const s of sources) typeCounts[s.type || 'unknown'] = (typeCounts[s.type || 'unknown'] || 0) + 1;
const sourceTypes = Object.entries(typeCounts)
  .map(([type, count]) => ({ type, count }))
  .sort((a, b) => b.count - a.count);

/* ── Scope summaries ─────────────────────────────────────────────── */
function scopeStats(kind, id) {
  const cs = claims.filter((c) => c.scopeKind === kind && c.scopeId === id);
  const rs = refs.filter((r) => r.scopeKind === kind && r.scopeId === id && r.kind !== 'ki');
  const ev = {};
  for (const c of cs) ev[c.evidence] = (ev[c.evidence] || 0) + 1;
  return {
    claims: cs.length,
    refs: rs.length,
    sourceIds: [...new Set(rs.flatMap((r) => r.ids))],
    evidence: ev,
  };
}

const disorderRows = disorders.map(({ data }) => {
  const st = scopeStats('disorder', data.id);
  const quiz = Array.isArray(data.quiz) ? data.quiz : data.quiz?.items || [];
  const effectSizes = [];
  (function walkEs(v) {
    if (Array.isArray(v)) v.forEach(walkEs);
    else if (v && typeof v === 'object') {
      if (v.effectSize && typeof v.effectSize === 'object') {
        effectSizes.push({
          metric: v.effectSize.metric || null,
          value: v.effectSize.value ?? null,
          sourceId: v.effectSize.sourceId || null,
        });
      }
      Object.values(v).forEach(walkEs);
    }
  })(data);
  const unresolvedHere = unresolved.filter((u) => u.scopeKind === 'disorder' && u.scopeId === data.id).map((u) => u.missingId);
  return {
    id: data.id,
    name: data.name,
    block: data.block || null,
    ...st,
    quizItems: quiz.length,
    quizSourced: quiz.filter((q) => Array.isArray(q.sourceIds) && q.sourceIds.length > 0).length,
    treatments: Array.isArray(data.treatments) ? data.treatments.length : 0,
    guidelines: Array.isArray(data.guidelines) ? data.guidelines.length : 0,
    effectSizes,
    unresolved: [...new Set(unresolvedHere)],
  };
});

const circuitRows = circuits.map((c) => {
  const st = scopeStats('circuit', c.id);
  return {
    id: c.id,
    name: c.name,
    category: c.category || null,
    categoryLabel: c.categoryLabel || null,
    tierCode: c.tierCode || null,
    hops: Array.isArray(c.route) ? c.route.length : 0,
    ...st,
    unresolved: [...new Set(unresolved.filter((u) => u.scopeKind === 'circuit' && u.scopeId === c.id).map((u) => u.missingId))],
  };
});

const sensoryRows = sensory.map((p) => {
  const st = scopeStats('sensory', p.id);
  return {
    id: p.id,
    name: p.name,
    system: p.system || null,
    stations: Array.isArray(p.steps) ? p.steps.length : 0,
    ...st,
    unresolved: [...new Set(unresolved.filter((u) => u.scopeKind === 'sensory' && u.scopeId === p.id).map((u) => u.missingId))],
  };
});

const structureRows = structureSystems.map((sys) => {
  const st = scopeStats('structure', sys.system);
  let entryCount = 0;
  const labelProblems = [];
  for (const stc of sys.structures || []) {
    entryCount++;
    for (const label of stc.atlasLabels || []) if (!labels.has(label)) labelProblems.push({ id: stc.id, label });
    if (typeof stc.markerId === 'string' && !markerIds.has(stc.markerId)) labelProblems.push({ id: stc.id, marker: stc.markerId });
  }
  return {
    id: sys.system,
    label: sys.label || sys.system,
    lastReviewed: sys.lastReviewed || null,
    entries: entryCount,
    ...st,
    unresolved: [...new Set(unresolved.filter((u) => u.scopeKind === 'structure' && u.scopeId === sys.system).map((u) => u.missingId))],
    labelProblems,
  };
});

function clinicalRows(list, layer) {
  return list.map((item) => {
    const scopeId = `${layer.slice(0, -1)}:${item.id}`;
    const st = scopeStats('clinical', scopeId);
    return {
      id: item.id,
      name: item.name || item.genericName || item.id,
      ...st,
      unresolved: [...new Set(unresolved.filter((u) => u.scopeKind === 'clinical' && u.scopeId === scopeId).map((u) => u.missingId))],
    };
  });
}
const clinicalRowsOut = {
  transmitters: clinicalRows(transmitters, 'transmitters'),
  syndromes: clinicalRows(syndromes, 'syndromes'),
  drugs: clinicalRows(drugs, 'drugs'),
};
const registryRows = {};
const drugGenericById = new Map((registries.drugs || []).map((d) => [d.id, d.generic || d.name || d.id]));
const TX_ACRONYMS = { lai: 'LAI', ect: 'ECT', rtms: 'rTMS', tdcs: 'tDCS', cbt: 'CBT', cbtp: 'CBTp', crt: 'CRT', dbs: 'DBS', vns: 'VNS', cpt: 'CPT', pe: 'PE', emdr: 'EMDR', avh: 'AVH', erp: 'ERP', ocd: 'OCD', gad: 'GAD', sad: 'SAD', asd: 'ASD', adhd: 'ADHD', trs: 'TRS' };
function treatmentDisplayName(item) {
  if (item.drugId && drugGenericById.has(item.drugId)) return drugGenericById.get(item.drugId);
  const stem = String(item.id || '').replace(/^tx-/, '');
  return stem
    .split('-')
    .map((tok) => TX_ACRONYMS[tok.toLowerCase()] || tok.charAt(0).toUpperCase() + tok.slice(1))
    .join(' ');
}
for (const [layer, list] of Object.entries(registries)) {
  registryRows[layer] = list.map((item) => {
    const id = registryIdOf[layer](item);
    const st = scopeStats('registry', `${layer}:${id}`);
    return {
      id,
      name:
        layer === 'treatments'
          ? treatmentDisplayName(item)
          : item.name || item.generic || item.symbol || id,
      ...st,
    };
  });
}

/* ── Summary ─────────────────────────────────────────────────────── */
const sum = (arr, fn) => arr.reduce((n, x) => n + fn(x), 0);
const sourceMeta = {
  total: sources.length,
  cited: citedIds.size,
  orphanCount: orphanSources.length,
  withDoi: sources.filter((s) => s.doi).length,
  withPmid: sources.filter((s) => s.pmid).length,
  withUrl: sources.filter((s) => s.url).length,
  withYear: sources.filter((s) => s.year).length,
  recent: sources.filter((s) => Number(s.year) >= 2020).length,
  byType: typeCounts,
};
const summary = {
  sources: sourceMeta.total,
  sourcesCited: sourceMeta.cited,
  orphanSources: sourceMeta.orphanCount,
  withDoi: sourceMeta.withDoi,
  withPmid: sourceMeta.withPmid,
  withUrl: sourceMeta.withUrl,
  withYear: sourceMeta.withYear,
  recentSources: sourceMeta.recent,
  claims: claims.length,
  citations: refs.filter((r) => r.kind !== 'ki').length,
  uniqueSourcesCited: citedIds.size,
  unresolved: unresolved.length,
  disorders: disorderRows.length,
  quizItems: sum(disorderRows, (d) => d.quizItems),
  quizSourced: sum(disorderRows, (d) => d.quizSourced),
  effectSizes: sum(disorderRows, (d) => d.effectSizes.length),
  circuits: circuitRows.length,
  circuitHops: sum(circuitRows, (c) => c.hops),
  sensoryPathways: sensoryRows.length,
  sensoryStations: sum(sensoryRows, (s) => s.stations),
  structureSystems: structureRows.length,
  structureEntries: sum(structureRows, (s) => s.entries),
  structureClaims: sum(structureRows, (s) => s.claims),
  transmitters: transmitters.length,
  syndromes: syndromes.length,
  drugs: drugs.length,
  drugsWithKi: sum(drugs, (d) => (d.receptorTargets || []).filter((t) => t && (t.kiNm != null || t.ki != null)).length),
  drugsWithKiSource: sum(drugs, (d) => (d.receptorTargets || []).filter((t) => t && (t.kiNm != null || t.ki != null) && (t.kiSourceId || t.sourceId)).length),
  registryGenes: registries.genes.length,
  registryReceptors: registries.receptors.length,
  registryTreatments: registries.treatments.length,
  registryDrugs: registries.drugs.length,
  registryClaims: sum(Object.values(registryRows), (rows) => sum(rows, (r) => r.claims)),
};

/* ── Site-facing source list ─────────────────────────────────────── */
const indexSources = sources.map((s) => ({
  id: s.id,
  type: s.type || 'unknown',
  title: s.title,
  authors: s.authors || null,
  year: s.year || null,
  journal: s.journal || null,
  url: s.url || null,
  doi: s.doi || null,
  pmid: s.pmid || null,
  usage: usageSummary(s.id),
})).sort((a, b) => Number(b.year || 0) - Number(a.year || 0) || a.title.localeCompare(b.title));

const audit = {
  generatedAt: new Date().toISOString(),
  strict: STRICT,
  summary,
  evidenceLevels,
  levelByScope,
  sourceTypes,
  references: {
    total: refs.length,
    uniqueResolved: citedIds.size,
    unresolvedCount: unresolved.length,
    unresolved: unresolved.slice(0, 100),
    orphanCount: orphanSources.length,
    orphanIds: orphanSources,
  },
  labelIntegrity: {
    checkedLabels: labels.size,
    checkedMarkers: markerIds.size,
    problems: structureRows.flatMap((s) => s.labelProblems),
  },
  disorders: { count: disorderRows.length, rows: disorderRows },
  circuits: circuitRows,
  sensory: sensoryRows,
  structures: structureRows,
  clinical: clinicalRowsOut,
  registries: registryRows,
};

const index = {
  generatedAt: audit.generatedAt,
  summary,
  evidenceLevels,
  levelByScope,
  sourceTypes,
  sources: indexSources,
  disorders: disorderRows.map((d) => ({
    id: d.id, name: d.name, block: d.block, claims: d.claims, refs: d.refs,
    sourceIds: d.sourceIds, evidence: d.evidence, quizItems: d.quizItems,
    quizSourced: d.quizSourced, treatments: d.treatments, guidelines: d.guidelines,
    effectSizes: d.effectSizes.length,
  })),
  circuits: circuitRows.map((c) => ({
    id: c.id, name: c.name, categoryLabel: c.categoryLabel, tierCode: c.tierCode,
    hops: c.hops, claims: c.claims, refs: c.refs, sourceIds: c.sourceIds, evidence: c.evidence,
  })),
  sensory: sensoryRows.map((s) => ({
    id: s.id, name: s.name, stations: s.stations, claims: s.claims, refs: s.refs, sourceIds: s.sourceIds, evidence: s.evidence,
  })),
  structures: structureRows.map((s) => ({
    id: s.id, label: s.label, entries: s.entries, claims: s.claims, refs: s.refs, sourceIds: s.sourceIds, evidence: s.evidence,
  })),
  clinical: {
    transmitters: clinicalRowsOut.transmitters.map((t) => ({ id: t.id, name: t.name, claims: t.claims, refs: t.refs, sourceIds: t.sourceIds })),
    syndromes: clinicalRowsOut.syndromes.map((t) => ({ id: t.id, name: t.name, claims: t.claims, refs: t.refs, sourceIds: t.sourceIds })),
    drugs: clinicalRowsOut.drugs.map((t) => ({ id: t.id, name: t.name, claims: t.claims, refs: t.refs, sourceIds: t.sourceIds })),
  },
  registries: {
    genes: registryRows.genes.map((t) => ({ id: t.id, name: t.name, claims: t.claims, refs: t.refs, sourceIds: t.sourceIds })),
    receptors: registryRows.receptors.map((t) => ({ id: t.id, name: t.name, claims: t.claims, refs: t.refs, sourceIds: t.sourceIds })),
    treatments: registryRows.treatments.map((t) => ({ id: t.id, name: t.name, claims: t.claims, refs: t.refs, sourceIds: t.sourceIds })),
    drugs: registryRows.drugs.map((t) => ({ id: t.id, name: t.name, claims: t.claims, refs: t.refs, sourceIds: t.sourceIds })),
  },
  audit: {
    unresolvedCount: unresolved.length,
    orphanCount: orphanSources.length,
    orphanIds: orphanSources,
  },
};

writeJson('evidence-audit.json', audit);
writeJson('content/generated/evidence-index.json', index);
writeJson('public/data/content/generated/evidence-index.json', index);

const brief = {
  generatedAt: audit.generatedAt,
  sources: `${sourceMeta.cited}/${sourceMeta.total} cited (${sourceMeta.withDoi} DOI, ${sourceMeta.withPmid} PMID, ${sourceMeta.recent} since 2020)`,
  claims: summary.claims,
  citations: summary.citations,
  unresolved: unresolved.length,
  orphanSources: orphanSources.length,
  levels: Object.fromEntries(evidenceLevels.map((e) => [e.level, e.count])),
  disorders: `${summary.disorders} disorders · ${summary.quizItems} quiz (${summary.quizSourced} sourced) · ${summary.effectSizes} effect sizes`,
  circuits: `${summary.circuits} circuits · ${summary.circuitHops} hops · ${sum(circuitRows, (c) => c.refs)} refs`,
  sensory: `${summary.sensoryPathways} pathways · ${summary.sensoryStations} stations`,
  structures: `${summary.structureSystems} systems · ${summary.structureEntries} entries · ${summary.structureClaims} claims`,
  clinical: `transmitters ${summary.transmitters} · syndromes ${summary.syndromes} · drugs ${summary.drugs} (Ki rows sourced ${summary.drugsWithKiSource}/${summary.drugsWithKi})`,
  registries: `genes ${summary.registryGenes} · receptors ${summary.registryReceptors} · treatments ${summary.registryTreatments} · drug registry ${summary.registryDrugs} · claims ${summary.registryClaims}`,
  labelProblems: audit.labelIntegrity.problems.length,
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(brief, null, 2));
} else {
  console.log(`Evidence audit — ${summary.sources} sources, ${summary.claims} claims, ${summary.citations} citations`);
  console.log(`  cited sources: ${summary.sourcesCited}/${summary.sources} · unresolved refs: ${summary.unresolved} · orphan sources: ${summary.orphanSources}`);
  console.log(`  levels: ${evidenceLevels.map((e) => `${e.level}=${e.count}`).join(' ')}`);
  console.log(`  disorders: ${brief.disorders}`);
  console.log(`  circuits: ${brief.circuits}`);
  console.log(`  sensory: ${brief.sensory}`);
  console.log(`  structures: ${brief.structures}`);
  console.log(`  clinical: ${brief.clinical}`);
  console.log(`  registries: ${brief.registries}`);
  if (audit.labelIntegrity.problems.length) console.log(`  label problems: ${audit.labelIntegrity.problems.length}`);
  console.log('  wrote evidence-audit.json + content/generated/evidence-index.json (+ mirrored public copy)');
}

if (STRICT && (unresolved.length || audit.labelIntegrity.problems.length)) {
  console.error('Strict audit failed: unresolved sourceIds or atlas label problems found.');
  process.exit(1);
}
