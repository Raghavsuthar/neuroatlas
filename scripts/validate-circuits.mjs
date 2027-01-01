#!/usr/bin/env node
/**
 * scripts/validate-circuits.mjs
 *
 * Strict validator for public/data/brain-atlas/circuits3d.json against
 * public/data/clinical/circuits.json, manifest.json, markers.json, and sources.json.
 * Fails (exit 1) on any dangling edge, orphan node, missing sourceId, invalid sign,
 * invalid markerId, invalid manifest label, or unaccounted clinical route hop.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const VALID_SIGNS = new Set(['excitatory', 'inhibitory', 'modulatory', 'unspecified']);

const clinicalRaw = readJson('public/data/clinical/circuits.json');
const clinicalList = Array.isArray(clinicalRaw) ? clinicalRaw : clinicalRaw.circuits || [];
const clinById = new Map(clinicalList.map((c) => [c.id, c]));

const c3d = readJson('public/data/brain-atlas/circuits3d.json');
const manifest = readJson('public/data/brain-atlas/models/manifest.json');
const markers = readJson('public/data/content/markers.json').markers || [];
const sourcesRaw = readJson('content/registries/sources.json');
const sourceList = Array.isArray(sourcesRaw) ? sourcesRaw : sourcesRaw.sources || [];

const validLabels = new Set((manifest.nodes || []).map((n) => n.label));
const validMarkers = new Set(markers.map((m) => m.id));
const validSources = new Set(sourceList.map((s) => s.id));

const errors = [];
let totalEdges = 0;
let totalHops = 0;
let coveredHops = 0;

for (const c of c3d.circuits || []) {
  const clin = clinById.get(c.id);
  if (!clin) {
    errors.push(`${c.id}: missing from clinical/circuits.json`);
    continue;
  }
  const nodeKeys = new Set();
  const degree = new Map();
  for (const n of c.nodes || []) {
    nodeKeys.add(n.key);
    degree.set(n.key, 0);
    for (const lbl of n.match || []) {
      if (!validLabels.has(lbl)) errors.push(`${c.id}: invalid manifest label "${lbl}" on node "${n.key}"`);
    }
    if (n.markerId && !validMarkers.has(n.markerId)) {
      errors.push(`${c.id}: invalid markerId "${n.markerId}" on node "${n.key}"`);
    }
  }

  const hopSteps = new Set();
  for (const e of c.edges || []) {
    totalEdges++;
    if (!nodeKeys.has(e.from)) errors.push(`${c.id}: dangling edge.from "${e.from}"`);
    if (!nodeKeys.has(e.to)) errors.push(`${c.id}: dangling edge.to "${e.to}"`);
    if (!VALID_SIGNS.has(e.sign)) errors.push(`${c.id}: invalid sign "${e.sign}" on ${e.from}->${e.to}`);
    if (!Array.isArray(e.sourceIds) || !e.sourceIds.length) {
      errors.push(`${c.id}: edge ${e.from}->${e.to} has no sourceIds`);
    } else {
      for (const sid of e.sourceIds) {
        if (!validSources.has(sid)) errors.push(`${c.id}: unknown sourceId "${sid}" on ${e.from}->${e.to}`);
      }
    }
    if (typeof e.routeStep === 'number') hopSteps.add(e.routeStep);
    degree.set(e.from, (degree.get(e.from) || 0) + 1);
    degree.set(e.to, (degree.get(e.to) || 0) + 1);
  }

  for (const [k, d] of degree.entries()) {
    if (d === 0) errors.push(`${c.id}: node "${k}" has 0 edges`);
  }

  const omittedText = (c.omitted || []).join(' ');
  for (const h of clin.route || []) {
    totalHops++;
    const disclosed = new RegExp(`\\bHop\\s+${h.step}\\b`, 'i').test(omittedText);
    if (hopSteps.has(h.step) || disclosed) {
      coveredHops++;
    } else {
      errors.push(`${c.id}: clinical hop ${h.step} ("${h.structure}") neither mapped to an edge nor disclosed in omitted[]`);
    }
  }
}

if (errors.length) {
  console.error(`validate-circuits FAILED (${errors.length} error(s)):`);
  for (const e of errors) console.error(`  ✗ ${e}`);
  process.exit(1);
}

console.log(
  `validate-circuits: OK — ${(c3d.circuits || []).length} circuits, ${totalEdges} edges, ${coveredHops}/${totalHops} clinical hops accounted for, 0 errors.`,
);
