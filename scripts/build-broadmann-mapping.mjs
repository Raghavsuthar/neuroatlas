#!/usr/bin/env node
/**
 * Build public/data/brain-atlas/broadmann-mapping.json from
 * public/data/brain-atlas/models/manifest.json + public/data/brain-atlas/broadmann.json.
 *
 * Step 1: Collects candidate Brodmann areas per cortex label from broadmann.json anchorLabels.
 * Step 2: Applies curated primary + secondary ("also") assignments for multi-area gyri
 *         and boundary sulci so every one of the 128 cortex manifest nodes is accounted for
 *         honestly (boundary sulci with no single owner use primary: null + also: [...]).
 *
 * Usage: node scripts/build-broadmann-mapping.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const writeJson = (p, data) => fs.writeFileSync(path.join(ROOT, p), `${JSON.stringify(data, null, 2)}\n`);

const manifest = readJson('public/data/brain-atlas/models/manifest.json');
const broadmann = readJson('public/data/brain-atlas/broadmann.json');
const validBaIds = new Set(broadmann.areas.map((a) => a.id));

// Automatic proposals derived strictly from broadmann.json anchorLabels
const proposedByLabel = new Map();
for (const area of broadmann.areas) {
  if (area.presentInHuman === false) continue;
  for (const label of area.anchorLabels || []) {
    if (!proposedByLabel.has(label)) proposedByLabel.set(label, []);
    proposedByLabel.get(label).push(area.id);
  }
}

// Curated primary / also overrides (verified against manifest.json labels and anatomy)
const CURATED = {
  'Precentral gyrus': { primary: 'BA4', also: ['BA6'] },
  'Postcentral gyrus': { primary: 'BA3', also: ['BA1', 'BA2'], note: 'BA 3 sits on the anterior/posterior central-sulcus bank; BA 1 on the crown; BA 2 on the posterior slope. Schematic marker ba3 marks the buried BA 3 bank.' },
  'Paracentral gyrus and sulcus': { primary: 'BA4', also: ['BA6', 'BA3', 'BA1', 'BA2'], note: 'Medial continuation of both precentral (BA 4/6 leg motor) and postcentral (BA 3/1/2 leg sensory) cortex.' },
  'Middle frontal gyrus': { primary: 'BA9', also: ['BA46', 'BA8'], note: 'DLPFC spans BA 9 and BA 46; posterior margin near SFS contains frontal eye fields (BA 8).' },
  'Superior frontal gyrus': { primary: 'BA6', also: ['BA8', 'BA9'], note: 'Posterior/medial wall houses SMA (BA 6); middle/anterior spans BA 8 (FEF margin) and medial BA 9.' },
  'Transverse frontopolar gyrus and sulcus': { primary: 'BA10', also: ['BA9'] },
  'Orbital gyri': { primary: 'BA11', also: ['BA47', 'BA10'] },
  'Orbital gyri (Frontomarginal gyrus and sulcus)': { primary: 'BA10', also: ['BA11'] },
  'Straight gyrus (Gyrus rectus)': { primary: 'BA11', also: ['BA12', 'BA25'], note: 'Medial orbital gyrus; BA 12 nomenclature differs between Brodmann 1909 and modern Walker 47/12.' },
  'Orbital sulci (H-shaped orbital sulci)': { primary: 'BA11', also: ['BA47'] },
  'Orbital sulci (Lateral Orbital sulcus)': { primary: 'BA47', also: ['BA11'] },
  'Olfactory sulcus': { primary: 'BA11', also: ['BA12'], note: 'Groove separating gyrus rectus from medial orbital gyrus.' },
  'Opercular part of inferior frontal gyrus': { primary: 'BA44', also: ['BA6'], note: 'Left hemisphere = posterior Broca area (expressive speech).' },
  'Triangular part of inferior frontal gyrus': { primary: 'BA45', also: ['BA44', 'BA47'], note: 'Left hemisphere = anterior Broca area.' },
  'Orbital part of inferior frontal gyrus': { primary: 'BA47', also: ['BA45', 'BA11'] },
  'Superior frontal sulcus': { primary: 'BA8', also: ['BA9', 'BA6'], note: 'Boundary sulcus; junction with superior precentral sulcus marks human frontal eye field (BA 8).' },
  'Inferior frontal sulcus': { primary: 'BA46', also: ['BA9', 'BA44', 'BA45'], note: 'Boundary sulcus separating middle frontal (DLPFC) from inferior frontal (Broca) gyri.' },
  'Precentral sulcus (Superior part)': { primary: 'BA6', also: ['BA8'], note: 'Separates premotor/FEF cortex (BA 6/8) from primary motor cortex (BA 4).' },
  'Precentral sulcus (inferior part)': { primary: 'BA6', also: ['BA44'], note: 'Separates ventral premotor / posterior Broca (BA 6/44) from ventral primary motor cortex (BA 4).' },
  'Paracentral sulcus': { primary: 'BA6', also: ['BA4'], note: 'Anterior medial boundary of the paracentral lobule (SMA margin).' },

  // Boundary sulci with no single primary area
  'Central sulcus': { primary: null, also: ['BA4', 'BA3'], note: 'Boundary sulcus: anterior bank = primary motor (BA 4); posterior bank = primary somatosensory (BA 3b).' },
  'Parieto-occipital sulcus': { primary: null, also: ['BA7', 'BA18', 'BA19'], note: 'Boundary sulcus dividing parietal lobe (BA 7) from occipital lobe (BA 18/19).' },
  'Circular sulcus of insula': { primary: null, also: ['BA13'], note: 'Boundary groove encircling the insular cortex (broadly labelled BA 13–16 in modern atlases).' },

  // Parietal lobe
  'Superior parietal lobule': { primary: 'BA7', also: ['BA5'], note: 'Anterior edge is BA 5 (somatosensory association); main/posterior lobule is BA 7 (visuospatial).' },
  'Precuneus': { primary: 'BA7', also: ['BA31'], note: 'Medial BA 7 (visuospatial/DMN), bordering posterior cingulate BA 31.' },
  'Intraparietal sulcus': { primary: 'BA7', also: ['BA39', 'BA40'], note: 'Sulcus dividing superior (BA 7) and inferior (BA 39/40) parietal lobules.' },
  'Postcentral sulcus': { primary: 'BA2', also: ['BA5', 'BA40'], note: 'Boundary sulcus directly posterior to postcentral gyrus (BA 2).' },
  'Subparietal sulcus': { primary: 'BA31', also: ['BA7'], note: 'Boundary sulcus between precuneus (BA 7) and dorsal posterior cingulate (BA 31).' },
  'Angular gyrus': { primary: 'BA39', also: ['BA40'] },
  'Supramarginal gyrus': { primary: 'BA40', also: ['BA39'] },
  'Sulcus interm prim-Jensen': { primary: 'BA39', also: ['BA40'], note: 'Small sulcus separating supramarginal (BA 40) and angular (BA 39) gyri.' },

  // Occipital lobe
  'Calcarine sulcus': { primary: 'BA17', also: ['BA18'], note: 'BA 17 (V1 / striate cortex) lines both upper and lower banks inside the calcarine sulcus. Schematic marker ba17 marks the buried bank.' },
  'Cuneus': { primary: 'BA18', also: ['BA17', 'BA19'], note: 'Ventral rim bordering calcarine sulcus belongs to BA 17 (lower visual field); outer body is BA 18/19.' },
  'Lingual gyrus': { primary: 'BA18', also: ['BA17', 'BA19'], note: 'Superior rim bordering calcarine sulcus belongs to BA 17 (upper visual field); body is BA 18/19.' },
  'Occipital pole': { primary: 'BA17', also: ['BA18'], note: 'Macular/foveal V1 tip transitioning into V2 (BA 18).' },
  'Lateral occipital gyrus (Middle occipital gyrus)': { primary: 'BA19', also: ['BA18'] },
  'Superior occipital gyri': { primary: 'BA19', also: ['BA18'] },
  'Inferior occipital gyrus and sulcus': { primary: 'BA19', also: ['BA18', 'BA37'] },
  'Anterior occipital sulcus': { primary: 'BA19', also: ['BA37'], note: 'Approximate lateral occipital/temporal junction near motion area V5/MT.' },
  'Transverse occipital sulcus': { primary: 'BA19', also: ['BA18'] },
  'Lunate sulcus': { primary: 'BA19', also: ['BA18', 'BA17'], note: 'Variable occipital sulcus approximating the lateral V1/V2/V3 margin.' },

  // Temporal lobe & auditory/language
  'Transverse temporal gyri': { primary: 'BA41', also: ['BA42', 'BA52'], note: 'Heschl gyri buried in Sylvian fissure: anterior = BA 41 (A1, schematic marker ba41); posterior = BA 42; medial junction = BA 52.' },
  'Temporal plane': { primary: 'BA42', also: ['BA22', 'BA52'], note: 'Planum temporale behind Heschl gyrus; typically larger on the left (Wernicke network).' },
  'Superior temporal gyrus (Lateral part)': { primary: 'BA22', also: ['BA42'], note: 'Dominant posterior STG = Wernicke receptive language area.' },
  'Superior temporal sulcus': { primary: 'BA22', also: ['BA21'], note: 'Boundary sulcus between STG (BA 22) and MTG (BA 21); social/gaze/audiovisual integration.' },
  'Middle temporal gyrus': { primary: 'BA21', also: ['BA37', 'BA22'] },
  'Inferior temporal gyrus': { primary: 'BA20', also: ['BA37'] },
  'Inferior temporal sulcus': { primary: 'BA20', also: ['BA21'] },
  'Lateral occipitotemporal gyrus': { primary: 'BA37', also: ['BA20', 'BA19'], note: 'Fusiform gyrus: right FFA (faces), left VWFA (written words).' },
  'Occipitotemporal sulcus (Lateral part)': { primary: 'BA20', also: ['BA37'] },
  'Medial occipitotemporal gyrus (Parahippocampal)': { primary: 'BA28', also: ['BA36', 'BA35', 'BA27', 'BA34', 'BA37', 'BA48'], note: 'Spans entorhinal (BA 28/34), perirhinal (BA 35/36), subicular borders (BA 27/48), and posterior parahippocampal cortex.' },
  'Collateral sulcus': { primary: 'BA35', also: ['BA36', 'BA28'], note: 'Medial bank/fundus houses perirhinal cortex (BA 35/36) — early Braak tauopathy site.' },
  'Posterior transverse collateral sulcus': { primary: 'BA37', also: ['BA19', 'BA36'] },
  'Temporal pole': { primary: 'BA38', also: ['BA20', 'BA21'] },

  // Sylvian fissure rami (boundary grooves)
  'Lat Fis-ant-Horizont': { primary: 'BA45', also: ['BA47'], note: 'Anterior horizontal ramus separating pars orbitalis (BA 47) from pars triangularis (BA 45).' },
  'Lat Fis-ant-Vertical': { primary: 'BA44', also: ['BA45'], note: 'Anterior ascending ramus separating pars triangularis (BA 45) from pars opercularis (BA 44).' },
  'Lat Fis-post': { primary: 'BA40', also: ['BA22', 'BA41'], note: 'Posterior Sylvian fissure separating temporal auditory cortex (BA 22/41) from parietal operculum (BA 40).' },

  // Insula & subcentral operculum
  'Insula (Subcentral gyrus and ant. and post. sulci)': { primary: 'BA13', also: ['BA43', 'BA14'], note: 'Modern human atlases treat insula broadly as BA 13–16 (originally monkey labels); subcentral operculum corresponds to gustatory BA 43.' },

  // Limbic & cingulate
  'Cingulate gyrus and sulcus (Middle anterior part)': { primary: 'BA24', also: ['BA32', 'BA25', 'BA33'], note: 'Spans anterior/midcingulate cortex (BA 24/32); subgenual BA 25 and callosal strip BA 33 have no separate mesh.' },
  'Cingulate gyrus and sulcus (Middle posterior part)': { primary: 'BA24', also: ['BA23', 'BA31'], note: 'Midcingulate transition between anterior BA 24 and posterior BA 23/31.' },
  'Cingulate gyrus and sulcus (Posterior dorsal part)': { primary: 'BA31', also: ['BA23'], note: 'Dorsal posterior cingulate cortex (DMN hub).' },
  'Cingulate gyrus (Posteroventral part)': { primary: 'BA23', also: ['BA29', 'BA30', 'BA26'], note: 'Includes ventral PCC (BA 23) and buried retrosplenial/ectosplenial areas (BA 29, 30, 26) around the splenium.' },
  'Cingulate sulcus (Marginal part)': { primary: 'BA31', also: ['BA7', 'BA4'], note: 'Pars marginalis separating paracentral lobule from precuneus ("bracket sign" on axial MRI).' },
  'Hippocampus': { primary: 'BA28', also: ['BA27', 'BA34', 'BA48'], note: 'Hippocampal allocortex (CA1–CA3, DG) is not a classic neocortical Brodmann area; linked here to its entorhinal/subicular gateway areas (BA 28, 27, 34, 48).' },
};

const cortexNodes = manifest.nodes.filter((n) => n.category === 'cortex');
const meshIdToAreas = {};
const unmapped = [];

for (const node of cortexNodes) {
  const curated = CURATED[node.label];
  if (curated) {
    if (curated.primary && !validBaIds.has(curated.primary)) {
      throw new Error(`Invalid primary BA ${curated.primary} for ${node.label}`);
    }
    for (const a of curated.also || []) {
      if (!validBaIds.has(a)) throw new Error(`Invalid also BA ${a} for ${node.label}`);
    }
    meshIdToAreas[String(node.id)] = {
      primary: curated.primary,
      also: curated.also || [],
      ...(curated.note ? { note: curated.note } : {}),
    };
  } else {
    const prop = proposedByLabel.get(node.label) || [];
    if (prop.length) {
      meshIdToAreas[String(node.id)] = { primary: prop[0], also: prop.slice(1) };
    } else {
      unmapped.push({ id: node.id, label: node.label });
    }
  }
}

const out = {
  version: '1.0.0',
  generatedBy: 'scripts/build-broadmann-mapping.mjs',
  lastReviewed: '2027-01-01',
  notes: 'Maps all 128 cortex-category manifest node IDs (64 unique labels x left/right) to primary and secondary ("also") Brodmann areas. Boundary sulci with no single owner (Central sulcus, Parieto-occipital sulcus, Circular sulcus of insula) use primary: null with also: [...] and keep base tissue material. Non-cortex meshes (deep nuclei, tracts, brainstem, cerebellum, vessels, ventricles, cranial nerves, meninges) are intentionally omitted. Both hemispheres receive the same structural mapping; lateralisation notes (Broca BA 44/45, Wernicke BA 22, FFA/VWFA BA 37) live in broadmann.json. Approximate teaching mapping only — real cytoarchitectonic borders cut across gyri.',
  totalCortexNodes: cortexNodes.length,
  mappedNodes: Object.keys(meshIdToAreas).length,
  meshIdToAreas,
};

writeJson('public/data/brain-atlas/broadmann-mapping.json', out);

console.log({
  totalCortexNodes: cortexNodes.length,
  mappedNodes: Object.keys(meshIdToAreas).length,
  unmappedCount: unmapped.length,
  unmapped,
  nullPrimaryCount: Object.values(meshIdToAreas).filter((v) => v.primary === null).length,
});
if (unmapped.length) process.exit(1);
