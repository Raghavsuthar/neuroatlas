#!/usr/bin/env node
/**
 * scripts/build-chapters.mjs
 *
 * Deterministically builds content/chapters/chapters.json and mirrors it to
 * public/data/content/chapters/chapters.json.
 *
 * Guarantees:
 *   - Every one of the 236 content structures belongs to EXACTLY ONE primary chapter.
 *   - Zero orphans, zero duplicates across primary structureIds.
 *   - Every atlasLabel exists in public/data/brain-atlas/models/manifest.json.
 *   - Every sourceId exists in content/registries/sources.json.
 *   - Idempotent: running twice produces zero diff.
 *
 * Usage:
 *   node scripts/build-chapters.mjs          # build + mirror + print coverage report
 *   node scripts/build-chapters.mjs --check  # verify existing files match generator
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CHECK_ONLY = process.argv.includes('--check');
const REVIEW_DATE = '2027-01-01';

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

/**
 * Explicit manual overrides for cortex structures whose manifest region is
 * "Telencephalon" (boundary sulci), unsegmented, or anatomically better taught
 * in a different primary chapter (documented per entry).
 */
const PRIMARY_OVERRIDES = {
  // Hippocampus sits in medial temporal lobe anatomically but is core limbic/Papez allocortex.
  hippocampus: { chapter: 'limbic-cingulate', reason: 'Core limbic/Papez allocortex (cross-referenced in Temporal Lobe).' },
  // Circular sulcus encircles the insula directly.
  'circular-sulcus-insula': { chapter: 'insula', reason: 'Boundary sulcus defining the insular cortex perimeter.' },
  // Central sulcus divides frontal (BA 4) from parietal (BA 3,1,2) — placed in Frontal with Parietal cross-ref.
  'central-sulcus': { chapter: 'frontal-lobe', reason: 'Primary landmark bordering motor (BA 4) anteriorly; cross-referenced in Parietal Lobe.' },
  // Lateral (Sylvian) fissure separates temporal lobe below from frontal/parietal/insula above.
  'lateral-sulcus-sylvian': { chapter: 'temporal-lobe', reason: 'Bordering superior temporal gyrus (no dedicated manifest mesh; cross-referenced in Insula).' },
  // Collateral & posterior transverse collateral sulci border parahippocampal/fusiform cortex.
  'collateral-sulcus': { chapter: 'temporal-lobe', reason: 'Inferomedial temporal sulcus (BA 35/36 perirhinal bank; cross-referenced in Limbic).' },
  'posterior-transverse-collateral-sulcus': { chapter: 'temporal-lobe', reason: 'Inferior temporo-occipital transition sulcus on fusiform floor.' },
  // Parieto-occipital sulcus divides parietal (precuneus/BA 7) from occipital (cuneus/BA 18/19).
  'parieto-occipital-sulcus': { chapter: 'parietal-lobe', reason: 'Medial boundary between precuneus and cuneus; cross-referenced in Occipital.' },
  // Subparietal sulcus bounds precuneus vs posterior cingulate.
  'subparietal-sulcus': { chapter: 'parietal-lobe', reason: 'Inferior boundary of precuneus; cross-referenced in Limbic.' },
  // Sulcus intermedius primus of Jensen separates angular & supramarginal gyri (IPL).
  'sulcus-interm-prim-Jensen': { chapter: 'parietal-lobe', reason: 'Divides supramarginal (BA 40) from angular (BA 39) gyri.' },
  // Posterior lateral fissure segment lies within inferior parietal lobule (BA 40).
  'lat-fis-post': { chapter: 'parietal-lobe', reason: 'Posterior ascending ramus bounded by supramarginal gyrus.' },
  // Anterior occipital sulcus marks the temporo-occipital junction anteriorly.
  'anterior-occipital-sulcus': { chapter: 'occipital-visual', reason: 'Anterior boundary of lateral occipital gyri (BA 19).' },
};

const CROSS_REFS = {
  'frontal-lobe': ['central-sulcus', 'precentral-gyrus', 'corpus-callosum', 'middle-cerebral-artery', 'anterior-cerebral-artery'],
  'parietal-lobe': ['central-sulcus', 'parieto-occipital-sulcus', 'subparietal-sulcus', 'middle-cerebral-artery'],
  'temporal-lobe': ['hippocampus', 'amygdala', 'lateral-sulcus-sylvian', 'collateral-sulcus', 'middle-cerebral-artery'],
  'occipital-visual': ['parieto-occipital-sulcus', 'posterior-cerebral-artery', 'optic-radiations'],
  'limbic-cingulate': ['amygdala', 'septal-nuclei', 'habenula', 'fornix', 'mamillary-body', 'collateral-sulcus'],
  insula: ['lateral-sulcus-sylvian', 'middle-cerebral-artery', 'cingulate-gyrus-anterior'],
  'deep-grey-thalamus': ['internal-capsule', 'hippocampus', 'substantia-nigra'],
  'brainstem-cranial-nerves': ['cerebellar-peduncles', 'basilar-artery', 'fourth-ventricle'],
  cerebellum: ['pons', 'dentatorubrothalamic-tract', 'superior-cerebellar-peduncle'],
  'white-matter-tracts': ['middle-frontal-gyrus', 'hippocampus', 'thalamus'],
  'ventricles-csf-meninges-vasculature': ['precentral-gyrus', 'hippocampus', 'basal-ganglia'],
};

const CHAPTER_DEFS = [
  {
    id: 'foundations-neuron',
    number: 0,
    title: 'Foundations & Cellular Neuroanatomy',
    icon: '⚛️',
    color: '#57534e',
    kind: 'foundations',
    lobeRegion: null,
    oneLiner: 'From cortical layers, pyramidal neurons, and synapses down to membrane channels and ion flow.',
    overviewClaim: {
      id: 'ch0-ov',
      text: 'Clinical localization relies on understanding how cortical cytoarchitecture (six-layer neocortex vs three-layer allocortex), glial support, action-potential propagation, and chemical neurotransmission assemble into large-scale brain networks.',
      evidence: 'anatomy-textbook',
      sourceIds: ['openstax-a-p', 'duus-neuroanatomy'],
      lastReviewed: REVIEW_DATE,
    },
    functionSystemIds: ['other', 'tracts'],
    circuitIds: ['cstc_loop', 'papez_circuit'],
    tractIds: [],
    vascularNote: {
      id: 'ch0-vasc',
      text: 'The brain consumes roughly 20% of resting cardiac output and oxygen despite representing ~2% of body mass, making neurons exquisitely vulnerable to hypoperfusion within minutes.',
      evidence: 'anatomy-textbook',
      sourceIds: ['openstax-a-p'],
      lastReviewed: REVIEW_DATE,
    },
    camera: 'reset',
    tourRef: 'scale-lab',
  },
  {
    id: 'frontal-lobe',
    number: 1,
    title: 'Frontal Lobe',
    icon: '🧭',
    color: '#d97941',
    kind: 'region',
    lobeRegion: 'Frontal lobe',
    oneLiner: 'Motor execution, speech production (Broca), working memory, executive gating, and orbitofrontal value.',
    overviewClaim: {
      id: 'ch1-ov',
      text: 'The frontal lobe encompasses primary motor (BA 4), premotor/SMA (BA 6), frontal eye fields (BA 8), dorsolateral prefrontal (BA 9/46), Broca area (BA 44/45), and orbitofrontal/frontopolar cortex (BA 10–11, 47). It drives voluntary action, language output, cognitive control, and reward-guided inhibition.',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy', 'openstax-a-p'],
      lastReviewed: REVIEW_DATE,
    },
    functionSystemIds: ['motor', 'executive', 'language'],
    circuitIds: ['cstc_loop', 'mesocortical_pathway', 'frontolimbic_circuit', 'central_executive_network', 'cerebello_thalamo_cortical'],
    tractIds: ['superior-longitudinal-fasciculus-i', 'superior-longitudinal-fasciculus-ii', 'uncinate-fasciculus', 'corpus-callosum'],
    vascularNote: {
      id: 'ch1-vasc',
      text: 'ACA supplies medial frontal cortex (leg/foot motor strip, SMA, medial PFC); MCA superior division supplies lateral frontal cortex (face/arm motor strip, DLPFC, Broca area).',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy'],
      lastReviewed: REVIEW_DATE,
    },
    camera: 'lateral',
    tourRef: null,
  },
  {
    id: 'parietal-lobe',
    number: 2,
    title: 'Parietal Lobe',
    icon: '✋',
    color: '#4a90c9',
    kind: 'region',
    lobeRegion: 'Parietal lobe',
    oneLiner: 'Somatosensory perception, body schema, visuospatial attention, calculation, and phonological integration.',
    overviewClaim: {
      id: 'ch2-ov',
      text: 'Posterior to the central sulcus, the parietal lobe houses primary somatosensory cortex (BA 3,1,2), superior parietal visuospatial association (BA 5/7), precuneus (core DMN hub), supramarginal gyrus (BA 40), and angular gyrus (BA 39).',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy', 'openstax-a-p'],
      lastReviewed: REVIEW_DATE,
    },
    functionSystemIds: ['somatosensory', 'language', 'executive'],
    circuitIds: ['default_mode_network', 'central_executive_network'],
    tractIds: ['superior-longitudinal-fasciculus-i', 'superior-longitudinal-fasciculus-ii'],
    vascularNote: {
      id: 'ch2-vasc',
      text: 'ACA supplies the medial paracentral leg strip and precuneus; MCA supplies the lateral postcentral gyrus (face/arm) and inferior parietal lobule (angular/supramarginal gyri).',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy'],
      lastReviewed: REVIEW_DATE,
    },
    camera: 'dorsal',
    tourRef: null,
  },
  {
    id: 'temporal-lobe',
    number: 3,
    title: 'Temporal Lobe',
    icon: '👂',
    color: '#2cb67d',
    kind: 'region',
    lobeRegion: 'Temporal lobe',
    oneLiner: 'Primary audition (Heschl), language comprehension (Wernicke), semantic memory, and ventral visual object recognition.',
    overviewClaim: {
      id: 'ch3-ov',
      text: 'Lying inferior to the Sylvian fissure, the temporal lobe integrates primary auditory cortex (BA 41/42), Wernicke area (dominant posterior BA 22), middle/inferior temporal semantic and ventral-stream object cortex (BA 20/21/37), and the temporal pole (BA 38).',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy', 'openstax-a-p'],
      lastReviewed: REVIEW_DATE,
    },
    functionSystemIds: ['audition', 'language', 'memory', 'vision'],
    circuitIds: ['mesolimbic_pathway', 'default_mode_network', 'fear_extinction_circuit'],
    tractIds: ['uncinate-fasciculus'],
    vascularNote: {
      id: 'ch3-vasc',
      text: 'MCA inferior division supplies lateral superior and middle temporal gyri (including Wernicke area); PCA supplies the inferior/medial occipitotemporal (fusiform/parahippocampal) surface.',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy'],
      lastReviewed: REVIEW_DATE,
    },
    camera: 'lateral',
    tourRef: null,
  },
  {
    id: 'occipital-visual',
    number: 4,
    title: 'Occipital Lobe & Visual System',
    icon: '👁️',
    color: '#9a6ac9',
    kind: 'region',
    lobeRegion: 'Occipital lobe',
    oneLiner: 'Retinotopic primary visual cortex (V1/BA 17), extrastriate colour/motion streams, and cortical visual syndromes.',
    overviewClaim: {
      id: 'ch4-ov',
      text: 'The occipital lobe centers on striate cortex (V1, BA 17) buried along the calcarine sulcus banks, surrounded by prestriate V2 (BA 18) and visual association areas V3/V4/V5 (BA 19) feeding dorsal ("where/action") and ventral ("what/recognition") streams.',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy', 'openstax-a-p'],
      lastReviewed: REVIEW_DATE,
    },
    functionSystemIds: ['vision'],
    circuitIds: [],
    tractIds: [],
    vascularNote: {
      id: 'ch4-vasc',
      text: 'PCA (calcarine branch) supplies V1 and cuneus/lingual cortex; dual MCA/PCA watershed perfusion at the occipital pole classically explains macular sparing in PCA stroke.',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy'],
      lastReviewed: REVIEW_DATE,
    },
    camera: 'posterior',
    tourRef: null,
  },
  {
    id: 'limbic-cingulate',
    number: 5,
    title: 'Limbic Lobe, Cingulate & Hippocampus',
    icon: '💛',
    color: '#e0b341',
    kind: 'region',
    lobeRegion: 'Limbic lobe',
    oneLiner: 'Conflict monitoring (dACC), affective valuation (sgACC/PCC), Papez loop, and episodic memory consolidation.',
    overviewClaim: {
      id: 'ch5-ov',
      text: 'The medial limbic ring links anterior/dorsal cingulate (BA 24/25/32), posterior cingulate (BA 23/31), and the hippocampal formation (three-layer allocortex) into core emotion-regulation, salience, default-mode, and declarative memory circuits.',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy', 'paxinos-human-brain-atlas'],
      lastReviewed: REVIEW_DATE,
    },
    functionSystemIds: ['emotion', 'memory'],
    circuitIds: ['papez_circuit', 'frontolimbic_circuit', 'fear_extinction_circuit', 'hpa_axis', 'default_mode_network', 'salience_network'],
    tractIds: ['fornix', 'cingulum'],
    vascularNote: {
      id: 'ch5-vasc',
      text: 'ACA pericallosal and callosomarginal branches supply cingulate cortex; PCA and anterior choroidal branches supply the hippocampal formation (CA1 Sommer sector is uniquely hypoxia-sensitive).',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy'],
      lastReviewed: REVIEW_DATE,
    },
    camera: 'medial',
    tourRef: null,
  },
  {
    id: 'insula',
    number: 6,
    title: 'Insula & Salience Hub',
    icon: '🫧',
    color: '#14b8a6',
    kind: 'region',
    lobeRegion: 'Insula',
    oneLiner: 'Interoception, visceral pain, taste, disgust, craving, and switching between default-mode and executive networks.',
    overviewClaim: {
      id: 'ch6-ov',
      text: 'Tucked deep inside the lateral (Sylvian) fissure, the insular cortex integrates autonomic, visceral, gustatory, and pain states (via posterior→anterior gradients) and partners with dACC to anchor the Salience Network.',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy', 'paxinos-human-brain-atlas'],
      lastReviewed: REVIEW_DATE,
    },
    functionSystemIds: ['emotion', 'somatosensory', 'arousal'],
    circuitIds: ['salience_network', 'serotonergic_raphe_pathway'],
    tractIds: ['uncinate-fasciculus'],
    vascularNote: {
      id: 'ch6-vasc',
      text: 'Supplied predominantly by M2 insular branches of the middle cerebral artery traversing the Sylvian fissure.',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42'],
      lastReviewed: REVIEW_DATE,
    },
    camera: 'lateral',
    tourRef: null,
  },
  {
    id: 'deep-grey-thalamus',
    number: 7,
    title: 'Basal Ganglia, Amygdala & Diencephalon',
    icon: '⚙️',
    color: '#0f766e',
    kind: 'system',
    lobeRegion: null,
    oneLiner: 'Striatum, pallidum, STN, substantia nigra, amygdala, thalamus, hypothalamus, and epithalamus.',
    overviewClaim: {
      id: 'ch7-ov',
      text: 'Deep subcortical grey nuclei and the diencephalon form the action-selection gate (direct/indirect basal ganglia), threat amplifier (amygdala), cortical sensory/cognitive relay (thalamus), neuroendocrine clock/homeostasis hub (hypothalamus), and anti-reward brake (habenula).',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy', 'paxinos-human-brain-atlas'],
      lastReviewed: REVIEW_DATE,
    },
    functionSystemIds: ['motor', 'reward', 'emotion', 'arousal', 'memory'],
    circuitIds: ['cstc_loop', 'direct_indirect_basal_ganglia', 'nigrostriatal_pathway', 'mesolimbic_pathway', 'tuberoinfundibular_pathway', 'sleep_circadian_pathway', 'hpa_axis', 'habenula_aversion_pathway'],
    tractIds: ['stria-terminalis', 'stria-medullaris-thalami'],
    vascularNote: {
      id: 'ch7-vasc',
      text: 'Lenticulostriate (MCA/ACA) perforators supply striatum and internal capsule (hypertensive lacunar/hemorrhagic strokes); thalamoperforators (PCA/PCom) supply thalamus; paramedian/tuberothalamic branches explain acute thalamic amnesia and coma.',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy'],
      lastReviewed: REVIEW_DATE,
    },
    camera: 'anterior',
    tourRef: null,
  },
  {
    id: 'brainstem-cranial-nerves',
    number: 8,
    title: 'Brainstem & Cranial Nerves',
    icon: '🧬',
    color: '#8b5cf6',
    kind: 'system',
    lobeRegion: null,
    oneLiner: 'Midbrain, pons, medulla, vital autonomic centres, monoamine origins, and cranial nerves I–XII.',
    overviewClaim: {
      id: 'ch8-ov',
      text: 'The brainstem carries ascending/descending long tracts, houses cranial nerve nuclei III–XII, sustains respiration/circulation/arousal, and contains the monoamine nuclei (SNc, VTA, raphe, locus coeruleus) whose diffuse projections drive psychiatric therapeutics.',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy', 'openstax-a-p'],
      lastReviewed: REVIEW_DATE,
    },
    functionSystemIds: ['arousal', 'motor', 'somatosensory', 'audition'],
    circuitIds: ['noradrenergic_lc_pathway', 'serotonergic_raphe_pathway', 'cerebello_thalamo_cortical'],
    tractIds: [],
    vascularNote: {
      id: 'ch8-vasc',
      text: 'Supplied by vertebrobasilar paramedian, short circumferential, and long circumferential branches (PICA, AICA, SCA). Alternating ("crossed") cranial-nerve + contralateral long-tract deficits localize cleanly to brainstem stroke syndromes.',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy'],
      lastReviewed: REVIEW_DATE,
    },
    camera: 'anterior',
    tourRef: null,
  },
  {
    id: 'cerebellum',
    number: 9,
    title: 'Cerebellum & Motor/Cognitive Timing',
    icon: '🌿',
    color: '#b45309',
    kind: 'system',
    lobeRegion: null,
    oneLiner: 'Deep nuclei, vermis/hemispheres, peduncles, ataxia syndromes, and cognitive dysmetria.',
    overviewClaim: {
      id: 'ch9-ov',
      text: 'The cerebellum coordinates posture, gaze, motor smoothness, and timing of thought/emotion through Purkinje-cell GABAergic inhibition of deep nuclei and crossed dentatorubrothalamic projections to frontal cortex.',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy'],
      lastReviewed: REVIEW_DATE,
    },
    functionSystemIds: ['coordination', 'motor'],
    circuitIds: ['cerebello_thalamo_cortical'],
    tractIds: [],
    vascularNote: {
      id: 'ch9-vasc',
      text: 'Supplied by SCA (superior surface/dentate), AICA (anterior-inferior/flocculus), and PICA (inferior/vermis). Posterior-fossa swelling risks acute hydrocephalus and brainstem compression.',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy'],
      lastReviewed: REVIEW_DATE,
    },
    camera: 'posterior',
    tourRef: null,
  },
  {
    id: 'white-matter-tracts',
    number: 10,
    title: 'White-Matter Tracts & Connectomics',
    icon: '🧵',
    color: '#64748b',
    kind: 'system',
    lobeRegion: null,
    oneLiner: 'Projection, commissural, and association bundles wiring hubs together (disconnection syndromes).',
    overviewClaim: {
      id: 'ch10-ov',
      text: 'Large-scale myelinated tracts link cortical lobes and subcortical hubs: projection fibres (corona radiata/internal capsule), commissures (corpus callosum), and association bundles (SLF, uncinate, cingulum, fornix).',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy'],
      lastReviewed: REVIEW_DATE,
    },
    functionSystemIds: ['tracts', 'executive', 'language', 'memory'],
    circuitIds: ['papez_circuit', 'frontolimbic_circuit', 'central_executive_network', 'cholinergic_memory_arousal'],
    tractIds: [],
    vascularNote: {
      id: 'ch10-vasc',
      text: 'Periventricular deep white matter and internal capsule lie in arterial end-zones sensitive to small-vessel lipohyalinosis, causing lacunar infarcts and vascular cognitive impairment.',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy'],
      lastReviewed: REVIEW_DATE,
    },
    camera: 'lateral',
    tourRef: null,
  },
  {
    id: 'ventricles-csf-meninges-vasculature',
    number: 11,
    title: 'Ventricles, CSF, Meninges & Vasculature',
    icon: '💧',
    color: '#2563eb',
    kind: 'system',
    lobeRegion: null,
    oneLiner: 'CSF flow, hydrocephalus, dural folds/sinuses, Circle of Willis, and stroke territories.',
    overviewClaim: {
      id: 'ch11-ov',
      text: 'CSF circulates from choroid plexus through lateral, third, aqueduct, and fourth ventricles into subarachnoid cisterns and arachnoid granulations; arterial supply originates from internal carotid and vertebrobasilar systems anastomosing at the Circle of Willis.',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'openstax-a-p', 'duus-neuroanatomy'],
      lastReviewed: REVIEW_DATE,
    },
    functionSystemIds: ['csf'],
    circuitIds: [],
    tractIds: [],
    vascularNote: {
      id: 'ch11-vasc',
      text: 'Anterior (ICA → ACA/MCA) and posterior (vertebral/basilar → PCA) circulations meet via ACom and PCom; dural venous sinus thrombosis presents with raised ICP, headache, and hemorrhagic venous infarction.',
      evidence: 'anatomy-textbook',
      sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy'],
      lastReviewed: REVIEW_DATE,
    },
    camera: 'anterior',
    tourRef: null,
  },
  {
    id: 'circuits-networks',
    number: 12,
    title: 'Large-Scale Circuits & Networks',
    icon: '🔁',
    color: '#0284c7',
    kind: 'synthesis',
    lobeRegion: null,
    oneLiner: 'Synthesis of all 19 directed psychiatric circuits and 11 sensory/integrative pathways in 3D.',
    overviewClaim: {
      id: 'ch12-ov',
      text: 'Psychiatric and neurologic syndromes emerge from dysregulated loops rather than isolated lesions — CSTC, direct/indirect basal ganglia, monoamine projections, Papez/frontolimbic circuits, HPA axis, and triple networks (DMN, Salience, CEN).',
      evidence: 'strong',
      sourceIds: ['duus-neuroanatomy', 'ocd-neurocircuit-taxonomy-2021', 'enigma-cross-disorder-2020'],
      lastReviewed: REVIEW_DATE,
    },
    functionSystemIds: ['executive', 'emotion', 'reward', 'motor'],
    circuitIds: [
      'cstc_loop', 'direct_indirect_basal_ganglia', 'mesolimbic_pathway', 'mesocortical_pathway',
      'nigrostriatal_pathway', 'tuberoinfundibular_pathway', 'serotonergic_raphe_pathway',
      'noradrenergic_lc_pathway', 'cholinergic_memory_arousal', 'sleep_circadian_pathway',
      'papez_circuit', 'frontolimbic_circuit', 'fear_extinction_circuit', 'hpa_axis',
      'habenula_aversion_pathway', 'default_mode_network', 'salience_network',
      'central_executive_network', 'cerebello_thalamo_cortical',
    ],
    tractIds: [],
    vascularNote: {
      id: 'ch12-vasc',
      text: 'White-matter watershed or strategic single infarcts (e.g., caudate, anterior/paramedian thalamus, genu of internal capsule) can disrupt entire distributed circuits.',
      evidence: 'anatomy-textbook',
      sourceIds: ['duus-neuroanatomy'],
      lastReviewed: REVIEW_DATE,
    },
    camera: 'reset',
    tourRef: null,
  },
  {
    id: 'neurochemistry-pharmacology',
    number: 13,
    title: 'Neurochemistry & Psychopharmacology',
    icon: '💊',
    color: '#9333ea',
    kind: 'synthesis',
    lobeRegion: null,
    oneLiner: 'Transmitter synthesis/degradation, 21 receptors, PDSP Ki profiles, and receptor→side-effect maps.',
    overviewClaim: {
      id: 'ch13-ov',
      text: 'Psychotropics act by shifting receptor occupancy and downstream signalling across dopamine, serotonin, norepinephrine, acetylcholine, glutamate, and GABA systems — explaining both therapeutic efficacy and receptor-mediated adverse effects.',
      evidence: 'established',
      sourceIds: ['iuphar', 'pdsp', 'nord-farde-2011'],
      lastReviewed: REVIEW_DATE,
    },
    functionSystemIds: ['reward', 'arousal', 'emotion'],
    circuitIds: ['mesolimbic_pathway', 'mesocortical_pathway', 'nigrostriatal_pathway', 'tuberoinfundibular_pathway', 'serotonergic_raphe_pathway', 'noradrenergic_lc_pathway', 'cholinergic_memory_arousal'],
    tractIds: [],
    vascularNote: {
      id: 'ch13-vasc',
      text: 'Blood–brain barrier permeability and P-glycoprotein efflux govern CNS exposure; median eminence and pineal lie outside the BBB, enabling direct portal/hormonal signalling.',
      evidence: 'anatomy-textbook',
      sourceIds: ['openstax-a-p', 'iuphar'],
      lastReviewed: REVIEW_DATE,
    },
    camera: 'reset',
    tourRef: null,
  },
];

function main() {
  const sysDir = path.join(ROOT, 'public/data/content/structures/systems');
  const sysFiles = fs.readdirSync(sysDir).filter((f) => f.endsWith('.json')).sort();
  const manifest = readJson('public/data/brain-atlas/models/manifest.json');
  const sourcesJson = readJson('content/registries/sources.json');
  const fnSysJson = readJson('public/data/brain-atlas/function-systems.json');
  const circuitsJson = readJson('public/data/clinical/circuits.json');
  const disordersIdx = readJson('public/data/content/index.json');

  const validSources = new Set((sourcesJson.sources || sourcesJson).map((s) => s.id));
  const validFnIds = new Set((fnSysJson.systems || fnSysJson).map((s) => s.id));
  const validCircuitIds = new Set((Array.isArray(circuitsJson) ? circuitsJson : circuitsJson.circuits || []).map((c) => c.id));
  const manifestLabels = new Set((manifest.nodes || []).map((n) => n.label));
  const regionByLabel = new Map();
  for (const n of manifest.nodes || []) {
    if (!regionByLabel.has(n.label)) regionByLabel.set(n.label, new Set());
    regionByLabel.get(n.label).add(n.region);
  }

  // Load all 236 structures
  const allStructures = [];
  const structById = new Map();
  for (const f of sysFiles) {
    const j = JSON.parse(fs.readFileSync(path.join(sysDir, f), 'utf8'));
    for (const s of j.structures || []) {
      allStructures.push({ ...s, _file: f });
      structById.set(s.id, { ...s, _file: f });
    }
  }

  // Assign each structure to EXACTLY ONE primary chapter
  const chapterMap = new Map(CHAPTER_DEFS.map((d) => [d.id, { ...d, structureIds: [], atlasLabelSet: new Set() }]));
  const assigned = new Map(); // structId -> chapterId
  const orphans = [];

  for (const s of allStructures) {
    let chId = null;
    if (PRIMARY_OVERRIDES[s.id]) {
      chId = PRIMARY_OVERRIDES[s.id].chapter;
    } else if (s.system === 'deep-grey' || s.system === 'diencephalon') {
      chId = 'deep-grey-thalamus';
    } else if (s.system === 'brainstem' || s.system === 'cranial-nerves') {
      chId = 'brainstem-cranial-nerves';
    } else if (s.system === 'cerebellum') {
      chId = 'cerebellum';
    } else if (s.system === 'white-matter-tracts') {
      chId = 'white-matter-tracts';
    } else if (['ventricular-system', 'meninges-dura', 'arteries', 'veins-sinuses'].includes(s.system)) {
      chId = 'ventricles-csf-meninges-vasculature';
    } else if (s.system === 'cortex') {
      const regions = new Set();
      for (const l of s.atlasLabels || []) {
        for (const r of regionByLabel.get(l) || []) regions.add(r);
      }
      if (regions.has('Frontal lobe')) chId = 'frontal-lobe';
      else if (regions.has('Parietal lobe')) chId = 'parietal-lobe';
      else if (regions.has('Temporal lobe')) chId = 'temporal-lobe';
      else if (regions.has('Occipital lobe')) chId = 'occipital-visual';
      else if (regions.has('Limbic lobe')) chId = 'limbic-cingulate';
      else if (regions.has('Insula')) chId = 'insula';
    }

    if (!chId || !chapterMap.has(chId)) {
      orphans.push(`${s.id} (${s.system})`);
      continue;
    }
    if (assigned.has(s.id)) {
      throw new Error(`DUPLICATE assignment for structure ${s.id}: ${assigned.get(s.id)} vs ${chId}`);
    }
    assigned.set(s.id, chId);
    const ch = chapterMap.get(chId);
    ch.structureIds.push(s.id);
    for (const lbl of s.atlasLabels || []) {
      if (manifestLabels.has(lbl)) ch.atlasLabelSet.add(lbl);
    }
  }

  // Also include any manifest cortex node whose label wasn't matched via structureIds for lobe chapters
  for (const n of manifest.nodes || []) {
    if (n.category === 'cortex') {
      const target = CHAPTER_DEFS.find((d) => d.lobeRegion === n.region);
      if (target) chapterMap.get(target.id).atlasLabelSet.add(n.label);
    }
  }

  if (orphans.length) {
    console.error(`ORPHAN STRUCTURES (${orphans.length}):\n  ${orphans.join('\n  ')}`);
    process.exit(1);
  }
  if (assigned.size !== allStructures.length) {
    console.error(`COVERAGE MISMATCH: assigned ${assigned.size} != total ${allStructures.length}`);
    process.exit(1);
  }

  // Validate sourceIds, functionSystemIds, circuitIds; attach disorderIds from loaded findings
  const disorders = (disordersIdx.disorders || []).map((d) => ({
    ...d,
    data: readJson(`public/data/content/disorders/${d.id}.json`),
  }));

  const chaptersOut = [];
  const errors = [];

  for (const def of CHAPTER_DEFS) {
    const ch = chapterMap.get(def.id);
    for (const sid of ch.overviewClaim.sourceIds || []) {
      if (!validSources.has(sid)) errors.push(`${ch.id}.overviewClaim unknown sourceId ${sid}`);
    }
    for (const sid of ch.vascularNote?.sourceIds || []) {
      if (!validSources.has(sid)) errors.push(`${ch.id}.vascularNote unknown sourceId ${sid}`);
    }
    for (const fid of ch.functionSystemIds || []) {
      if (!validFnIds.has(fid)) errors.push(`${ch.id} unknown functionSystemId ${fid}`);
    }
    for (const cid of ch.circuitIds || []) {
      if (!validCircuitIds.has(cid)) errors.push(`${ch.id} unknown circuitId ${cid}`);
    }

    const atlasLabels = [...ch.atlasLabelSet].sort();
    const labelSetLower = new Set(atlasLabels.map((l) => l.toLowerCase()));
    const disorderIds = [];
    for (const d of disorders) {
      const hit = (d.data.brainFindings || []).some((bf) =>
        (bf.where?.atlasLabels || []).some((l) => labelSetLower.has(l.toLowerCase())),
      );
      if (hit) disorderIds.push(d.id);
    }

    const crossRefs = (CROSS_REFS[ch.id] || []).filter((id) => structById.has(id) && !ch.structureIds.includes(id));

    chaptersOut.push({
      id: ch.id,
      number: ch.number,
      title: ch.title,
      icon: ch.icon,
      color: ch.color,
      kind: ch.kind,
      lobeRegion: ch.lobeRegion,
      oneLiner: ch.oneLiner,
      overviewClaim: ch.overviewClaim,
      structureIds: ch.structureIds.sort(),
      crossRefStructureIds: crossRefs,
      atlasLabels,
      functionSystemIds: ch.functionSystemIds,
      circuitIds: ch.circuitIds,
      disorderIds,
      tractIds: (ch.tractIds || []).filter((id) => structById.has(id)),
      vascularNote: ch.vascularNote,
      camera: ch.camera,
      tourRef: ch.tourRef,
    });
  }

  if (errors.length) {
    console.error(`ERRORS (${errors.length}):\n  ${errors.join('\n  ')}`);
    process.exit(1);
  }

  const outJson = {
    version: '1.0.0',
    lastReviewed: REVIEW_DATE,
    _note: 'Generated deterministically by scripts/build-chapters.mjs. Every one of the 236 content structures belongs to exactly one primary chapter (zero orphans, zero duplicates). Note: disorderIds are initial build-time index snapshots; the UI also derives disorders dynamically from loaded brainFindings.',
    chapters: chaptersOut,
  };
  const serialized = `${JSON.stringify(outJson, null, 2)}\n`;

  console.log(`Chapters built: ${chaptersOut.length} · Primary structures mapped: ${assigned.size}/${allStructures.length} (0 orphans, 0 duplicates)`);
  for (const ch of chaptersOut) {
    console.log(
      `  [${String(ch.number).padStart(2)}] ${ch.id.padEnd(36)} structs=${String(ch.structureIds.length).padStart(2)} labels=${String(ch.atlasLabels.length).padStart(2)} circuits=${String(ch.circuitIds.length).padStart(2)} disorders=${String(ch.disorderIds.length).padStart(2)}`,
    );
  }
  console.log(`\nOverrides applied (${Object.keys(PRIMARY_OVERRIDES).length}):`);
  for (const [id, o] of Object.entries(PRIMARY_OVERRIDES)) {
    console.log(`  - ${id} -> ${o.chapter}: ${o.reason}`);
  }

  const canonicalPath = path.join(ROOT, 'content/chapters/chapters.json');
  const mirrorPath = path.join(ROOT, 'public/data/content/chapters/chapters.json');

  if (CHECK_ONLY) {
    const cOld = fs.existsSync(canonicalPath) ? fs.readFileSync(canonicalPath, 'utf8') : '';
    const mOld = fs.existsSync(mirrorPath) ? fs.readFileSync(mirrorPath, 'utf8') : '';
    if (cOld !== serialized || mOld !== serialized) {
      console.error('--check FAILED: chapters.json out of sync.');
      process.exit(1);
    }
    console.log('--check PASSED (idempotent).');
    return;
  }

  fs.mkdirSync(path.dirname(canonicalPath), { recursive: true });
  fs.mkdirSync(path.dirname(mirrorPath), { recursive: true });
  fs.writeFileSync(canonicalPath, serialized, 'utf8');
  fs.writeFileSync(mirrorPath, serialized, 'utf8');
  console.log('\nWrote content/chapters/chapters.json and mirrored public/data/content/chapters/chapters.json');
}

main();
