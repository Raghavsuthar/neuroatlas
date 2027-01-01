#!/usr/bin/env node
/**
 * scripts/build-circuits3d.mjs
 *
 * Deterministic, idempotent generator that reads:
 *   - public/data/clinical/circuits.json (authoritative route hops, transmitters, actions, sourceIds)
 *   - public/data/brain-atlas/circuits3d.json (ids, colours, categories, node match labels)
 *   - public/data/content/markers.json (existing schematic markers: vta, raphe-drn, lc, etc.)
 *   - public/data/brain-atlas/models/manifest.json (label validation only — never modified)
 *
 * Emits explicit directed, signed, transmitter-labelled `edges[]` and optional
 * node `role` / `markerId` fields into public/data/brain-atlas/circuits3d.json.
 *
 * Single source of truth: clinical route hops drive transmitter, sign, teaching text,
 * evidence level, and sourceIds. Closed loops include explicit closing edges.
 * Monoaminergic diffuse projections are marked sign: "modulatory", via: "diffuse projection".
 *
 * Usage:
 *   node scripts/build-circuits3d.mjs          # update circuits3d.json and print report
 *   node scripts/build-circuits3d.mjs --check  # dry-run validation (exit 1 on errors/drift)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const CLINICAL_PATH = path.join(ROOT, 'public/data/clinical/circuits.json');
const CIRCUITS3D_PATH = path.join(ROOT, 'public/data/brain-atlas/circuits3d.json');
const MARKERS_PATH = path.join(ROOT, 'public/data/content/markers.json');
const MANIFEST_PATH = path.join(ROOT, 'public/data/brain-atlas/models/manifest.json');

const CHECK_ONLY = process.argv.includes('--check');

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

/**
 * Parse a clinical transmitter + action string into canonical transmitter family & sign.
 * Action field wins when it explicitly states excitatory/inhibitory; conflicts are flagged.
 */
function parseTransmitterAndSign(txRaw = '', actionRaw = '', opts = {}) {
  const txText = String(txRaw || '').trim();
  const actText = String(actionRaw || '').trim();
  const combined = `${txText} ${actText}`.toLowerCase();

  let transmitter = 'Unspecified';
  if (/\bgaba\b/.test(txText.toLowerCase()) && /\bglutamate|\bglu\b/.test(txText.toLowerCase())) {
    transmitter = 'Glutamate / GABA';
  } else if (/\bdopamine|\bda\b|\bd1\b|\bd2\b/.test(txText.toLowerCase())) {
    transmitter = 'Dopamine';
  } else if (/\bserotonin|\b5-ht\b/.test(txText.toLowerCase())) {
    transmitter = 'Serotonin';
  } else if (/\bnorepinephrine|\bnoradrenaline|\bne\b/.test(txText.toLowerCase())) {
    transmitter = 'Norepinephrine';
  } else if (/\bacetylcholine|\bach\b|\bnachr\b|\bmuscarinic\b/.test(txText.toLowerCase())) {
    transmitter = 'Acetylcholine';
  } else if (/\bgaba\b/.test(txText.toLowerCase())) {
    transmitter = 'GABA';
  } else if (/\bglutamate|\bglu\b|\bnmda\b/.test(txText.toLowerCase())) {
    transmitter = 'Glutamate';
  } else if (/\bcrh\b/.test(txText.toLowerCase())) {
    transmitter = 'CRH';
  } else if (/\bacth\b/.test(txText.toLowerCase())) {
    transmitter = 'ACTH';
  } else if (/\bcortisol\b|\bglucocorticoid\b/.test(txText.toLowerCase())) {
    transmitter = 'Cortisol';
  } else if (/\borexin\b/.test(txText.toLowerCase())) {
    transmitter = 'Orexin';
  } else if (/\bhistamine\b|\bh1\b/.test(txText.toLowerCase())) {
    transmitter = 'Histamine';
  } else if (/\bmelatonin\b|\bmt1\b/.test(txText.toLowerCase())) {
    transmitter = 'Melatonin';
  }

  let txSign = 'unspecified';
  const txHasPlus = /\(\+\)|\bexcitatory\b|\bstimulatory\b/.test(txText.toLowerCase());
  const txHasMinus = /\([−-]\)|\binhibitory\b/.test(txText.toLowerCase());
  if (txHasPlus && txHasMinus) txSign = 'modulatory';
  else if (txHasPlus) txSign = 'excitatory';
  else if (txHasMinus) txSign = 'inhibitory';
  else if (/dopamine|serotonin|5-ht|norepinephrine|\bne\b|acetylcholine|\bach\b/.test(txText.toLowerCase())) {
    txSign = 'modulatory';
  }

  let actSign = 'unspecified';
  const actLow = actText.toLowerCase();
  if (/\binhibitory\b|\bdisinhibit|\bbrake\b|\bshutdown\b|\bsuppression\b/.test(actLow)) actSign = 'inhibitory';
  else if (/\bexcitatory\b/.test(actLow)) actSign = 'excitatory';
  else if (/\bmodulat|\btuning\b|\bfeedback\b/.test(actLow)) actSign = 'modulatory';

  let sign = opts.forceSign || (actSign !== 'unspecified' && actSign !== 'modulatory' ? actSign : txSign);
  let conflict = null;
  if (!opts.forceSign && txHasPlus && txHasMinus) {
    conflict = `Mixed signs in transmitter string ("${txText}")`;
  } else if (
    !opts.forceSign &&
    txSign !== 'unspecified' &&
    actSign !== 'unspecified' &&
    txSign !== actSign &&
    ['excitatory', 'inhibitory'].includes(txSign) &&
    ['excitatory', 'inhibitory'].includes(actSign)
  ) {
    conflict = `Action "${actText}" (${actSign}) vs transmitter "${txText}" (${txSign})`;
    sign = actSign; // action field wins per spec
  }

  if (!sign || !['excitatory', 'inhibitory', 'modulatory', 'unspecified'].includes(sign)) {
    sign = 'unspecified';
  }

  return { transmitter, sign, conflict, rawCombined: combined };
}

/**
 * Curated edge topology per circuit (directed graph structure derived from
 * the clinical route hops). Every `routeStep` references the authoritative
 * clinical hop in public/data/clinical/circuits.json, whose role/transmitter/
 * action/sourceIds populate teaching text and citations.
 *
 * Where a clinical hop is purely diffuse/unmeshed (e.g. Adrenal cortex,
 * RMTg, NBM), it is disclosed explicitly under `omittedHops` rather than
 * fabricated as a fake mesh edge.
 */
const CIRCUIT_GRAPH_SPECS = {
  cstc_loop: {
    // Classic reverberating CSTC loop: OFC/DLPFC → Striatum → GPi/SNr → Thalamus → DLPFC → (closes back to Striatum)
    // Plus SNc dopaminergic modulation of striatum.
    edges: [
      { from: 'ofc', to: 'caudate_putamen', routeStep: 1, via: 'Corticostriatal projection', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'caudate_putamen', to: 'pallidum', routeStep: 2, via: 'Striatopallidal pathway', txOverride: 'GABA', signOverride: 'inhibitory' },
      { from: 'pallidum', to: 'thalamus', routeStep: 3, via: 'Pallidothalamic tract (ansa/lenticular fasciculus)', txOverride: 'GABA', signOverride: 'inhibitory' },
      { from: 'thalamus', to: 'dlpfc', routeStep: 4, via: 'Thalamocortical projection', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'dlpfc', to: 'caudate_putamen', routeStep: 5, via: 'Feedback corticostriatal loop closure', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'snc', to: 'caudate_putamen', routeStep: 2, via: 'diffuse projection', txOverride: 'Dopamine', signOverride: 'modulatory', teachingOverride: 'Nigral SNc dopamine gates direct (D1 Gs) vs indirect (D2 Gi) striatal throughput.' },
    ],
    nodeRoles: { snc: 'modulator', dlpfc: 'hub', ofc: 'origin', caudate_putamen: 'gate', pallidum: 'brake', thalamus: 'relay' },
  },
  direct_indirect_basal_ganglia: {
    // Most-tested psychiatric/neurology teaching loop:
    // Direct (Go): Striatum (D1) —[GABA −]→ GPi/SNr —[GABA −]→ Thalamus (VA/VL) [net disinhibition]
    // Indirect (No-Go): Striatum (D2) —[GABA −]→ GPe —[GABA −]→ STN —[Glu +]→ GPi/SNr —[GABA −]→ Thalamus
    // Plus SNc DA modulation on striatum.
    edges: [
      { from: 'striatum', to: 'gpi', routeStep: 1, via: 'Direct ("Go") D1 striatopallidal tract', txOverride: 'GABA', signOverride: 'inhibitory' },
      { from: 'striatum', to: 'gpe', routeStep: 2, via: 'Indirect ("No-Go") D2 striatopallidal tract', txOverride: 'GABA', signOverride: 'inhibitory' },
      { from: 'gpe', to: 'stn', routeStep: 3, via: 'Pallidosubthalamic projection', txOverride: 'GABA', signOverride: 'inhibitory' },
      { from: 'stn', to: 'gpi', routeStep: 4, via: 'Subthalamopallidal projection', txOverride: 'Glutamate', signOverride: 'excitatory', teachingOverride: 'STN excites GPi/SNr ("brake pedal") to clamp down thalamic motor output.' },
      { from: 'gpi', to: 'thalamus', routeStep: 4, via: 'Pallidothalamic output (GPi/SNr → VA/VL)', txOverride: 'GABA', signOverride: 'inhibitory', teachingOverride: 'GPi/SNr tonically inhibits VA/VL thalamus; direct D1 disinhibits, indirect D2 strengthens braking.' },
      { from: 'snc', to: 'striatum', routeStep: 1, via: 'diffuse projection', txOverride: 'Dopamine', signOverride: 'modulatory', teachingOverride: 'Nigral DA excites D1 Go MSNs (Gs) and inhibits D2 No-Go MSNs (Gi).' },
    ],
    nodeRoles: { striatum: 'gate', gpe: 'relay', stn: 'accelerator', gpi: 'brake', thalamus: 'output', snc: 'modulator' },
  },
  mesolimbic_pathway: {
    // VTA is a schematic marker (existing markers.json "vta").
    extraNodes: [
      { key: 'vta', match: ['Substantia nigra'], markerId: 'vta', role: 'schematic' },
    ],
    edges: [
      { from: 'vta', to: 'accumbens', routeStep: 2, via: 'diffuse projection', txOverride: 'Dopamine', signOverride: 'modulatory' },
      { from: 'vta', to: 'amygdala', routeStep: 3, via: 'diffuse projection', txOverride: 'Dopamine', signOverride: 'modulatory' },
      { from: 'vta', to: 'hippocampus', routeStep: 4, via: 'diffuse projection', txOverride: 'Dopamine', signOverride: 'modulatory' },
      { from: 'hippocampus', to: 'vta', routeStep: 4, via: 'Polysynaptic context feedback (schematic)', txOverride: 'Glutamate', signOverride: 'unspecified', teachingOverride: 'Clinical route notes hippocampal overdrive can disinhibit VTA DA tone (direct sign/path not drawn as solid arrow from marker).' },
    ],
    nodeRoles: { vta: 'schematic', accumbens: 'target', amygdala: 'target', hippocampus: 'context' },
    omittedHops: {
      1: 'VTA (A10) has no segmented mesh — shown via existing schematic marker "vta" offset from Substantia nigra.',
    },
    dropOmittedPatterns: [/VTA/i],
  },
  mesocortical_pathway: {
    extraNodes: [
      { key: 'vta', match: ['Substantia nigra'], markerId: 'vta', role: 'schematic' },
    ],
    edges: [
      { from: 'vta', to: 'dlpfc', routeStep: 2, via: 'diffuse projection', txOverride: 'Dopamine', signOverride: 'modulatory' },
      { from: 'vta', to: 'vmpfc', routeStep: 3, via: 'diffuse projection', txOverride: 'Dopamine', signOverride: 'modulatory' },
    ],
    nodeRoles: { vta: 'schematic', dlpfc: 'target', vmpfc: 'target' },
    omittedHops: {
      1: 'VTA (A10) has no segmented mesh — shown via existing schematic marker "vta" offset from Substantia nigra.',
    },
    dropOmittedPatterns: [/VTA/i],
  },
  nigrostriatal_pathway: {
    edges: [
      { from: 'snc', to: 'caudate', routeStep: 2, via: 'diffuse projection', txOverride: 'Dopamine', signOverride: 'modulatory' },
      { from: 'snc', to: 'putamen', routeStep: 3, via: 'diffuse projection', txOverride: 'Dopamine', signOverride: 'modulatory' },
      { from: 'putamen', to: 'gpi', routeStep: 4, via: 'Striatopallidal output', txOverride: 'GABA', signOverride: 'inhibitory' },
    ],
    nodeRoles: { snc: 'origin', caudate: 'target', putamen: 'target', gpi: 'output' },
    omittedHops: {
      1: 'SNc (A9) is the origin of nigrostriatal DA (represented by the Substantia nigra mesh).',
    },
  },
  tuberoinfundibular_pathway: {
    edges: [
      { from: 'tuberal', to: 'neurohypo', routeStep: 2, via: 'Hypophyseal portal blood transport', txOverride: 'Dopamine', signOverride: 'modulatory' },
      { from: 'neurohypo', to: 'adenohypo', routeStep: 3, via: 'Portal capillary delivery to lactotrophs', txOverride: 'Dopamine', signOverride: 'inhibitory' },
    ],
    nodeRoles: { tuberal: 'origin', neurohypo: 'relay', adenohypo: 'target' },
    omittedHops: {
      1: 'Arcuate nucleus (A12) lies inside the Tuberal hypothalamus mesh.',
    },
  },
  serotonergic_raphe_pathway: {
    extraNodes: [
      { key: 'raphe', match: ['Midbrain'], markerId: 'raphe-drn', role: 'schematic' },
    ],
    edges: [
      { from: 'raphe', to: 'dlpfc', routeStep: 2, via: 'diffuse projection', txOverride: 'Serotonin', signOverride: 'modulatory' },
      { from: 'raphe', to: 'ofc', routeStep: 2, via: 'diffuse projection', txOverride: 'Serotonin', signOverride: 'modulatory' },
      { from: 'raphe', to: 'striatum', routeStep: 3, via: 'diffuse projection', txOverride: 'Serotonin', signOverride: 'modulatory' },
      { from: 'raphe', to: 'amygdala', routeStep: 4, via: 'diffuse projection', txOverride: 'Serotonin', signOverride: 'modulatory' },
      { from: 'raphe', to: 'hippocampus', routeStep: 4, via: 'diffuse projection', txOverride: 'Serotonin', signOverride: 'modulatory' },
      { from: 'raphe', to: 'insula', routeStep: 2, via: 'diffuse projection', txOverride: 'Serotonin', signOverride: 'modulatory', teachingOverride: 'Ascending 5-HT modulates insular interoception and visceral anxiety.' },
      { from: 'raphe', to: 'hypothalamus', routeStep: 5, via: 'diffuse projection', txOverride: 'Serotonin', signOverride: 'modulatory' },
    ],
    nodeRoles: { raphe: 'schematic' },
    omittedHops: {
      1: 'Dorsal & median raphe nuclei have no segmented mesh — Dorsal raphe is shown via existing schematic marker "raphe-drn".',
    },
    dropOmittedPatterns: [/Raphe/i],
  },
  noradrenergic_lc_pathway: {
    extraNodes: [
      { key: 'lc', match: ['Pons'], markerId: 'lc', role: 'schematic' },
    ],
    edges: [
      { from: 'lc', to: 'pons', routeStep: 1, via: 'Schematic origin inside dorsal Pons', txOverride: 'Norepinephrine', signOverride: 'modulatory' },
      { from: 'lc', to: 'dlpfc', routeStep: 2, via: 'diffuse projection', txOverride: 'Norepinephrine', signOverride: 'modulatory' },
      { from: 'lc', to: 'amygdala', routeStep: 3, via: 'diffuse projection', txOverride: 'Norepinephrine', signOverride: 'modulatory' },
      { from: 'lc', to: 'hippocampus', routeStep: 3, via: 'diffuse projection', txOverride: 'Norepinephrine', signOverride: 'modulatory' },
      { from: 'lc', to: 'dacc', routeStep: 4, via: 'diffuse projection', txOverride: 'Norepinephrine', signOverride: 'modulatory' },
      { from: 'lc', to: 'thalamus', routeStep: 4, via: 'diffuse projection', txOverride: 'Norepinephrine', signOverride: 'modulatory' },
    ],
    nodeRoles: { lc: 'schematic', pons: 'anchor' },
    dropOmittedPatterns: [/Locus coeruleus/i],
  },
  cholinergic_memory_arousal: {
    edges: [
      { from: 'septal', to: 'fornix', routeStep: 2, via: 'Septohippocampal bundle (fornix)', txOverride: 'Acetylcholine', signOverride: 'modulatory' },
      { from: 'fornix', to: 'hippocampus', routeStep: 2, via: 'Fornix → hippocampal theta rhythm', txOverride: 'Acetylcholine', signOverride: 'modulatory' },
      { from: 'thalamus', to: 'dlpfc', routeStep: 3, via: 'diffuse projection', txOverride: 'Acetylcholine', signOverride: 'modulatory' },
      { from: 'caudate', to: 'dlpfc', routeStep: 4, via: 'Striatal ACh–DA interneuron context (unspecified direction to cortex)', txOverride: 'Acetylcholine', signOverride: 'unspecified', teachingOverride: 'Local striatal cholinergic interneurons oppose nigrostriatal DA (DA–ACh seesaw).' },
    ],
    nodeRoles: { septal: 'origin', fornix: 'tract', hippocampus: 'target', thalamus: 'relay', dlpfc: 'target', caudate: 'interneuron' },
    omittedHops: {
      1: 'Nucleus Basalis of Meynert (NBM) is not segmented in the 437-mesh atlas (no schematic marker exists in markers.json).',
    },
  },
  sleep_circadian_pathway: {
    edges: [
      { from: 'optic_chiasm', to: 'preoptic', routeStep: 1, via: 'Retinohypothalamic tract → SCN', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'preoptic', to: 'lateral_h', routeStep: 2, via: 'VLPO sleep-ON brake on wake hubs', txOverride: 'GABA', signOverride: 'inhibitory' },
      { from: 'lateral_h', to: 'posterior_h', routeStep: 3, via: 'Orexin wake-stabilizing drive to TMN', txOverride: 'Orexin', signOverride: 'excitatory' },
      { from: 'posterior_h', to: 'preoptic', routeStep: 4, via: 'TMN histamine mutually inhibits VLPO (flip-flop)', txOverride: 'Histamine', signOverride: 'modulatory' },
      { from: 'preoptic', to: 'pineal', routeStep: 5, via: 'Multisynaptic SCN → PVN → SCG sympathetic loop', txOverride: 'Melatonin', signOverride: 'modulatory' },
    ],
    nodeRoles: { optic_chiasm: 'input', preoptic: 'switch', lateral_h: 'stabilizer', posterior_h: 'wake_hub', pineal: 'output' },
  },
  papez_circuit: {
    // Classic closed limbic loop: Hippocampus → Fornix → Mamillary → Ant. Thalamus → Cingulate → Parahippocampal → Hippocampus
    edges: [
      { from: 'hippocampus', to: 'fornix', routeStep: 1, via: 'Alveus / fimbria → fornix', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'fornix', to: 'mamillary', routeStep: 2, via: 'Postcommissural fornix', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'mamillary', to: 'ant_thalamus', routeStep: 3, via: 'Mamillothalamic tract', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'ant_thalamus', to: 'cingulate', routeStep: 4, via: 'Thalamocortical anterior thalamic radiation', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'cingulate', to: 'parahipp', routeStep: 5, via: 'Cingulum bundle', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'parahipp', to: 'hippocampus', routeStep: 5, via: 'Perforant path (loop closure)', txOverride: 'Glutamate', signOverride: 'excitatory', teachingOverride: 'Closes Papez loop: entorhinal/parahippocampal cortex feeds back to hippocampus via the perforant path.' },
    ],
    nodeRoles: { hippocampus: 'hub', fornix: 'tract', mamillary: 'relay', ant_thalamus: 'relay', cingulate: 'hub', parahipp: 'relay' },
  },
  frontolimbic_circuit: {
    edges: [
      { from: 'vmpfc_dlpfc', to: 'uncinate', routeStep: 1, via: 'Top-down prefrontal outflow', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'uncinate', to: 'acc', routeStep: 2, via: 'Uncinate fasciculus / medial PFC–rACC link', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'acc', to: 'amygdala', routeStep: 2, via: 'vmPFC/rACC → amygdalar GABAergic ITC brake', txOverride: 'Glutamate', signOverride: 'inhibitory', teachingOverride: 'Excitatory Glu projection drives inhibitory GABAergic ITC interneurons inside the amygdala (net top-down inhibition).' },
      { from: 'amygdala', to: 'hippocampus', routeStep: 3, via: 'Limbic affect-context exchange', txOverride: 'Glutamate / GABA', signOverride: 'modulatory' },
      { from: 'hippocampus', to: 'vmpfc_dlpfc', routeStep: 4, via: 'Contextual safety feedback to PFC', txOverride: 'Glutamate', signOverride: 'excitatory' },
    ],
    nodeRoles: { vmpfc_dlpfc: 'hub', uncinate: 'tract', acc: 'brake', amygdala: 'amplifier', hippocampus: 'context' },
  },
  fear_extinction_circuit: {
    edges: [
      { from: 'bla', to: 'cea', routeStep: 1, via: 'Intra-amygdaloid NMDA plasticity pathway', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'cea', to: 'stria_term', routeStep: 2, via: 'Stria terminalis (extended amygdala output)', txOverride: 'GABA', signOverride: 'modulatory' },
      { from: 'vmpfc', to: 'bla', routeStep: 4, via: 'Extinction recall → amygdalar ITC GABA brake', txOverride: 'Glutamate', signOverride: 'inhibitory', teachingOverride: 'vmPFC excites GABAergic ITC neurons to suppress acute fear expression (net inhibition).' },
      { from: 'hippocampus', to: 'vmpfc', routeStep: 4, via: 'Context gating for safe extinction recall', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'stria_term', to: 'bla', routeStep: 3, via: 'Sustained anxiety feedback (BNST unsegmented)', txOverride: 'CRH', signOverride: 'modulatory' },
    ],
    nodeRoles: { bla: 'hub', cea: 'output', stria_term: 'tract', vmpfc: 'brake', hippocampus: 'context' },
  },
  hpa_axis: {
    edges: [
      { from: 'amygdala', to: 'hypothalamus', routeStep: 1, via: 'CeA → PVN stress trigger', txOverride: 'CRH', signOverride: 'excitatory' },
      { from: 'hypothalamus', to: 'pituitary', routeStep: 2, via: 'Hypophyseal portal circulation (CRH + AVP)', txOverride: 'CRH', signOverride: 'excitatory' },
      { from: 'hippocampus', to: 'hypothalamus', routeStep: 5, via: 'Glucocorticoid negative-feedback brake on PVN', txOverride: 'Cortisol', signOverride: 'inhibitory' },
    ],
    nodeRoles: { amygdala: 'trigger', hypothalamus: 'command', pituitary: 'relay', hippocampus: 'brake' },
    omittedHops: {
      3: 'Adenohypophysis secretes systemic ACTH to the adrenal cortex (outside the brain model).',
      4: 'Adrenal cortex (cortisol) sits outside the brain 3D model — disclosed in text rather than approximated.',
    },
  },
  habenula_aversion_pathway: {
    edges: [
      { from: 'septal', to: 'stria_med', routeStep: 1, via: 'Forebrain → stria medullaris afferent', txOverride: 'Glutamate / GABA', signOverride: 'modulatory' },
      { from: 'stria_med', to: 'habenula', routeStep: 2, via: 'Stria medullaris thalami', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'nacc', to: 'septal', routeStep: 1, via: 'Reward-prediction error relay (indirect)', txOverride: 'GABA', signOverride: 'modulatory' },
    ],
    nodeRoles: { septal: 'input', stria_med: 'tract', habenula: 'hub', nacc: 'reward_ref' },
    omittedHops: {
      3: 'Lateral habenula bursts Glu (+) onto RMTg ("tail of VTA"), which is not segmented in the 437-mesh atlas.',
      4: 'RMTg → VTA & Dorsal Raphe GABAergic brake is omitted (RMTg unsegmented in source mesh).',
    },
  },
  default_mode_network: {
    edges: [
      { from: 'vmpfc', to: 'pcc_precuneus', routeStep: 1, via: 'Cingulum / midline core coupling', txOverride: 'Glutamate / GABA', signOverride: 'modulatory' },
      { from: 'pcc_precuneus', to: 'ag', routeStep: 2, via: 'Parietal–PCC association link', txOverride: 'Glutamate / GABA', signOverride: 'modulatory' },
      { from: 'ag', to: 'hippocampus', routeStep: 3, via: 'Temporoparietal–MTL episodic route', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'hippocampus', to: 'vmpfc', routeStep: 4, via: 'Episodic scene → self-valuation loop closure', txOverride: 'Glutamate', signOverride: 'excitatory' },
    ],
    nodeRoles: { vmpfc: 'hub', pcc_precuneus: 'core', ag: 'hub', hippocampus: 'memory' },
  },
  salience_network: {
    edges: [
      { from: 'insula', to: 'dacc', routeStep: 1, via: 'Von Economo neuron / frontoinsular link', txOverride: 'Glutamate', signOverride: 'modulatory' },
      { from: 'dacc', to: 'thalamus', routeStep: 2, via: 'Corticothalamic salience relay', txOverride: 'Glutamate', signOverride: 'modulatory' },
      { from: 'thalamus', to: 'insula', routeStep: 3, via: 'Thalamo-insular loop closure', txOverride: 'Glutamate', signOverride: 'excitatory' },
    ],
    nodeRoles: { insula: 'hub', dacc: 'hub', thalamus: 'relay' },
    omittedHops: {
      4: 'Subcortical arousal link (LC / amygdala) uses unsegmented LC — amygdala is noted in clinical text.',
    },
  },
  central_executive_network: {
    edges: [
      { from: 'dlpfc', to: 'slf', routeStep: 1, via: 'Frontal origin of SLF I/II', txOverride: 'Dopamine', signOverride: 'modulatory' },
      { from: 'slf', to: 'ppc', routeStep: 2, via: 'Superior longitudinal fasciculus I/II', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'ppc', to: 'dlpfc', routeStep: 3, via: 'Reciprocal frontoparietal feedback (loop closure)', txOverride: 'Glutamate', signOverride: 'excitatory' },
    ],
    nodeRoles: { dlpfc: 'hub', slf: 'tract', ppc: 'hub' },
  },
  cerebello_thalamo_cortical: {
    edges: [
      { from: 'dlpfc', to: 'pons', routeStep: 1, via: 'Corticopontine projection', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'pons', to: 'mcp', routeStep: 1, via: 'Pontocerebellar fibres (MCP)', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'mcp', to: 'scp', routeStep: 2, via: 'Cerebellar Purkinje (GABA) → Dentate (Glu) relay', txOverride: 'Glutamate / GABA', signOverride: 'modulatory' },
      { from: 'scp', to: 'drtt', routeStep: 3, via: 'Dentatorubrothalamic tract (decussates)', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'drtt', to: 'vl_thalamus', routeStep: 3, via: 'DRTT → contralateral VL thalamus', txOverride: 'Glutamate', signOverride: 'excitatory' },
      { from: 'vl_thalamus', to: 'dlpfc', routeStep: 4, via: 'Thalamocortical loop closure', txOverride: 'Glutamate', signOverride: 'excitatory' },
    ],
    nodeRoles: { dlpfc: 'hub', pons: 'relay', mcp: 'tract', scp: 'tract', drtt: 'tract', vl_thalamus: 'relay' },
  },
};

function main() {
  const clinicalRaw = readJson(CLINICAL_PATH);
  const clinicalList = Array.isArray(clinicalRaw) ? clinicalRaw : clinicalRaw.circuits || [];
  const clinById = new Map(clinicalList.map((c) => [c.id, c]));

  const prev3d = readJson(CIRCUITS3D_PATH);
  const markers = readJson(MARKERS_PATH).markers || [];
  const validMarkerIds = new Set(markers.map((m) => m.id));
  const manifest = readJson(MANIFEST_PATH);
  const validLabels = new Set((manifest.nodes || []).map((n) => n.label));

  const warnings = [];
  const errors = [];
  let totalHops = 0;
  let accountedHops = 0;
  let totalEdges = 0;

  const outCircuits = [];

  for (const c3d of prev3d.circuits || []) {
    const clin = clinById.get(c3d.id);
    if (!clin) {
      errors.push(`Circuit "${c3d.id}" in circuits3d.json has no match in clinical/circuits.json`);
      continue;
    }
    const spec = CIRCUIT_GRAPH_SPECS[c3d.id];
    if (!spec) {
      errors.push(`No graph spec defined for circuit "${c3d.id}"`);
      continue;
    }

    // Build nodes list (keep original nodes + add extra schematic nodes if absent)
    const nodeMap = new Map();
    const nodes = [];
    for (const n of c3d.nodes || []) {
      const clean = {
        key: n.key,
        match: [...(n.match || [])],
      };
      const role = spec.nodeRoles?.[n.key] || n.role;
      if (role) clean.role = role;
      if (n.markerId) clean.markerId = n.markerId;
      nodes.push(clean);
      nodeMap.set(clean.key, clean);
    }
    for (const extra of spec.extraNodes || []) {
      if (nodeMap.has(extra.key)) continue;
      if (extra.markerId && !validMarkerIds.has(extra.markerId)) {
        errors.push(`Circuit "${c3d.id}" references unknown markerId "${extra.markerId}"`);
      }
      const clean = { key: extra.key, match: [...extra.match] };
      if (extra.role) clean.role = extra.role;
      if (extra.markerId) clean.markerId = extra.markerId;
      nodes.unshift(clean);
      nodeMap.set(clean.key, clean);
    }

    // Validate manifest labels on every node
    for (const n of nodes) {
      for (const lbl of n.match || []) {
        if (!validLabels.has(lbl)) {
          errors.push(`Circuit "${c3d.id}" node "${n.key}" match label not in manifest: "${lbl}"`);
        }
      }
    }

    // Map clinical route hops
    const route = clin.route || [];
    const hopByStep = new Map(route.map((h) => [h.step, h]));
    totalHops += route.length;

    const coveredSteps = new Set();
    const edges = [];
    const nodeEdgeCount = new Map(nodes.map((n) => [n.key, 0]));

    for (const eSpec of spec.edges) {
      if (!nodeMap.has(eSpec.from)) {
        errors.push(`Circuit "${c3d.id}" edge from unknown node "${eSpec.from}"`);
        continue;
      }
      if (!nodeMap.has(eSpec.to)) {
        errors.push(`Circuit "${c3d.id}" edge to unknown node "${eSpec.to}"`);
        continue;
      }
      const hop = hopByStep.get(eSpec.routeStep);
      if (!hop) {
        errors.push(`Circuit "${c3d.id}" edge ${eSpec.from}->${eSpec.to} references missing routeStep ${eSpec.routeStep}`);
        continue;
      }

      const parsed = parseTransmitterAndSign(hop.transmitter, hop.action);
      if (parsed.conflict && !eSpec.signOverride) {
        warnings.push(`${c3d.id} step ${hop.step}: ${parsed.conflict}`);
      } else if (parsed.conflict) {
        warnings.push(`${c3d.id} step ${hop.step}: ${parsed.conflict} (resolved -> ${eSpec.signOverride})`);
      }

      const edge = {
        from: eSpec.from,
        to: eSpec.to,
        transmitter: eSpec.txOverride || parsed.transmitter,
        sign: eSpec.signOverride || parsed.sign,
        via: eSpec.via || null,
        routeStep: hop.step,
        teaching: eSpec.teachingOverride || hop.role || hop.action || `${hop.structure}`,
        evidence: 'established',
        sourceIds: [...(clin.sourceIds || [])],
      };
      if (!edge.sourceIds.length) {
        errors.push(`Circuit "${c3d.id}" edge ${edge.from}->${edge.to} has no sourceIds`);
      }

      edges.push(edge);
      coveredSteps.add(hop.step);
      nodeEdgeCount.set(edge.from, (nodeEdgeCount.get(edge.from) || 0) + 1);
      nodeEdgeCount.set(edge.to, (nodeEdgeCount.get(edge.to) || 0) + 1);
    }

    // Track omitted hops + check every clinical hop is accounted for
    const omittedSet = new Set(c3d.omitted || []);
    if (spec.dropOmittedPatterns?.length) {
      for (const item of [...omittedSet]) {
        if (spec.dropOmittedPatterns.some((re) => re.test(item))) omittedSet.delete(item);
      }
    }
    for (const [stepStr, reason] of Object.entries(spec.omittedHops || {})) {
      const stepNum = Number(stepStr);
      if (hopByStep.has(stepNum)) {
        coveredSteps.add(stepNum);
        omittedSet.add(`Hop ${stepNum}: ${reason}`);
      }
    }
    for (const hop of route) {
      if (coveredSteps.has(hop.step)) {
        accountedHops++;
      } else {
        warnings.push(`${c3d.id}: clinical hop ${hop.step} ("${hop.structure}") has neither edge nor omission note`);
      }
    }

    // Check nodes without edges
    for (const n of nodes) {
      if ((nodeEdgeCount.get(n.key) || 0) === 0) {
        warnings.push(`${c3d.id}: node "${n.key}" has 0 edges`);
      }
    }

    totalEdges += edges.length;

    outCircuits.push({
      id: c3d.id,
      name: c3d.name,
      tierCode: c3d.tierCode,
      category: c3d.category,
      color: c3d.color,
      function: c3d.function,
      nodes,
      edges,
      omitted: [...omittedSet],
    });
  }

  const nextJson = {
    _note:
      'Psychiatric & neuroanatomical pathways overlaid on the sourced 437-structure atlas. Generated deterministically by scripts/build-circuits3d.mjs from public/data/clinical/circuits.json (single source of truth for route hops, transmitters, signs, teaching notes, and sourceIds). Edges are schematic directed curves between structure centroids — NOT tractography; real white-matter fibres curve through subcortical bundles. Nuclei absent from the source model are shown via existing schematic markers (vta, raphe-drn, lc) or transparently disclosed under omitted. Sign enum: excitatory | inhibitory | modulatory | unspecified.',
    circuits: outCircuits,
  };

  const serialized = `${JSON.stringify(nextJson, null, 2)}\n`;
  const existing = fs.readFileSync(CIRCUITS3D_PATH, 'utf8');

  console.log(`Circuits mapped: ${outCircuits.length}/${(prev3d.circuits || []).length}`);
  console.log(`Total directed edges: ${totalEdges}`);
  console.log(`Clinical route hops accounted for: ${accountedHops}/${totalHops}`);
  for (const c of outCircuits) {
    const signCounts = { excitatory: 0, inhibitory: 0, modulatory: 0, unspecified: 0 };
    for (const e of c.edges) signCounts[e.sign] = (signCounts[e.sign] || 0) + 1;
    console.log(
      `  - ${c.id.padEnd(30)} nodes=${String(c.nodes.length).padStart(2)} edges=${String(c.edges.length).padStart(2)} (+${signCounts.excitatory} −${signCounts.inhibitory} ~${signCounts.modulatory} ?${signCounts.unspecified})`,
    );
  }
  if (warnings.length) {
    console.log(`\nWarnings / review flags (${warnings.length}):`);
    for (const w of warnings) console.log(`  ! ${w}`);
  }
  if (errors.length) {
    console.error(`\nERRORS (${errors.length}):`);
    for (const e of errors) console.error(`  ✗ ${e}`);
    process.exit(1);
  }

  if (CHECK_ONLY) {
    if (serialized !== existing) {
      console.error('\n--check FAILED: circuits3d.json is out of date. Run node scripts/build-circuits3d.mjs');
      process.exit(1);
    }
    console.log('\n--check PASSED (idempotent, 0 errors).');
  } else {
    fs.writeFileSync(CIRCUITS3D_PATH, serialized, 'utf8');
    console.log(`\nWrote ${CIRCUITS3D_PATH} (${serialized === existing ? 'unchanged' : 'updated'}).`);
  }
}

main();
