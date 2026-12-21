# NeuroCircuitry Atlas

Interactive 3D Brain, Neurocircuitry, Clinical Psychopharmacology, and Disorder Atlas for psychiatry residents (DNB/MD) and clinicians.

> **Educational Reference Only:** This application is an educational learning aid and is **not** a medical device, diagnostic instrument, or prescribing guide. Deep-nuclei and tract placements are MNI-registered approximations (~7 mm tolerance). Always verify clinical decisions and dosages against current Indian Psychiatric Society (IPS) Clinical Practice Guidelines, CDSCO/BNF labels, and institutional protocols.

## Features (P1 → P6)

- **P1 — 437-Structure 3D Anatomy & Viewer**
  - Draco-compressed Z-Anatomy / BodyParts3D brain (`brain.glb`, 437 TA2-classified meshes across 12 anatomical systems) with automatic fallback to a 17-structure procedural brain if loading fails, plus custom `.glb` upload / drag-and-drop.
  - Collapsible left 12-system tree with visibility checkboxes, per-system opacity sliders, **Solo**, **Show All / Hide All / Reset**.
  - Live **Sagittal / Coronal / Axial** clipping planes with dark interior cut-cap shading and cut-ring indicator.
  - **Lobe Colors**, **Function Colors**, **Hemisphere Isolation** (Both / Left / Right), Cortex Opacity, Explode spread, Auto-Rotate, and Camera Presets.
  - Debounced keyboard-navigable live search (`/`), Click-to-Inspect with TA2 breadcrumbs, laterality, decussation notes, plain-language function (`"No summary — minor structure"` when absent), Isolate toggle, high-DPI watermarked PNG export, and shareable deep-link hashes (`#s=`, `#c=`, `#d=`).
- **P2 — Animated 3D Psychiatric Circuits**
  - 7 circuits mapped from `circuits3d.json` with member isolation, glowing `CatmullRomCurve3` tracts, `InstancedMesh` traveling pulses, play/pause/speed controls, and `prefers-reduced-motion` support.
  - Omitted nuclei (e.g., VTA, Locus Coeruleus, Adrenal Cortex) are explicitly disclosed rather than fabricated.
  - Bi-directional links between the Structure Inspector and Circuit detail cards.
- **P3 — Clinical Reference Layer**
  - Searchable dock tabs for **Pathways (Circuits)**, **Transmitters (6)**, **Syndromes (15)**, and **Pharmacology (24 drugs)** with cross-linked navigation chips and Further Reading links.
  - **Strict Cite-Only Ki Policy:** Receptor Ki values are never displayed unless backed by a `kiSourceId`; otherwise rendered as `"Not available (cite-only / unsourced)"`.
  - Interactive **Synaptic Zoom** conceptual schematic modal per receptor target.
- **P4 — Data-Driven Disorder Engine (11 Disorders)**
  - Grouped by ICD-11 block with ICD-11 and DSM-5-TR codes: Schizophrenia, MDD, Bipolar I, Bipolar II, GAD, Panic Disorder, Social Anxiety Disorder, PTSD, OCD, ADHD, and ASD.
  - 9 tabs per disorder: **Overview, Psychopathology, Neurocircuitry, Neurochemistry, Genetics, Treatment, Evidence, Quiz (≥15 sourced items with Review Wrong / Retry Missed), and Guided Tour (6–10 steps driving camera & 3D lenses)**.
  - 5 3D Lenses (Circuit, Brain Findings, Transmitter, Treatment Targets, Gene Expression) with `exact`, `proxy`, and `schematic` precision badges and resolved `sources.json` bibliography.
- **P5 — Learning & DNB Exam Revision**
  - **Dual-Depth Toggle** (`Resident` full clinical detail vs `Quick Rev` concise summaries).
  - **Focus Mode** (`F`) dimming non-selected structures.
  - **DNB Exam-Revision Flashcard Mode** auto-generated from disorder quiz items, drug receptor/pearls, and circuits, with **High-Yield Starred Only** filter and `localStorage`-persisted Known/Review progress.
  - **Printable One-Page Summary** (`⎙`) for disorders, drugs, and syndromes.
- **P6 — Trust, Accessibility & Build Validation**
  - Persistent educational disclaimer footer, About/Licences modal, ARIA live announcements, focus rings, 44px mobile touch targets, 375px responsive support, software-WebGL protection, and strict content validation wired into `npm run build`.

## Architecture & Runtime Data Flow

- **Entry & Modules:** `index.html` loads Three.js (`v0.160.0` + `OrbitControls`, `GLTFLoader`, `DRACOLoader`, `RoomEnvironment`) via CDN importmap (externalized in `vite.config.ts`) and boots `/src/app.js`.
  - `/src/state.js` — Shared state, safe `localStorage` persistence, `#s=`/`#c=`/`#d=` hash codec.
  - `/src/viewer.js` — Three.js scene, Draco `.glb` loader, procedural fallback, slicing, raycasting, labels, PNG export.
  - `/src/circuits.js` — Glowing 3D tracts & instanced traveling signal pulses.
  - `/src/clinical.js` — Lazy-loaded clinical layer & Synaptic Zoom schematic.
  - `/src/disorder.js` — Lazy-loaded 11-disorder engine, 3D lenses, quiz, and guided tours.
  - `/src/revision.js` — DNB flashcards & print summary sheet.
- **Runtime Data (`/public/data/`):**
  - `/public/data/brain-atlas/` — `models/brain.glb`, `models/manifest.json`, `circuits3d.json`, `functions.json`, `function-systems.json`, `procedural-fallback.json`.
  - `/public/data/clinical/` — `circuits.json`, `transmitters.json`, `syndromes.json`, `drugs.json`, `space-map.json`.
  - `/public/data/content/` — Runtime mirror of `/content/` (`index.json`, `markers.json`, `disorders/*.json`, `registries/*.json`).
  - `/public/vendor/draco/` — Local Draco WASM/JS decoder files.

## Adding a New Disorder & Validating Content

1. Author a new disorder JSON file in `/content/disorders/<id>.json` conforming to `/content/schema/disorder.schema.json`.
2. Ensure every factual claim, Ki value, effect size, dose, and quiz item references verified `sourceIds` present in `/content/registries/sources.json`, and every `atlasLabels` entry matches a label in `/public/data/brain-atlas/models/manifest.json`.
3. Register the disorder in `/content/index.json` and mirror updated files to `/public/data/content/`.
4. Run strict content validation:
   ```bash
   npm run lint:content
   ```
   `npm run build` automatically executes `npm run lint:content` before `vite build`.

## Brain Structure Medical Knowledge Layer (new)

A whole-medical-knowledge reference for the 437-structure atlas lives under `/content/structures/`, mirrored to `/public/data/content/structures/`. It is organized by the 11 anatomical systems used by the viewer tree:

- `/content/structures/index.json` — registry of all structures (system, category, side, precision, markerId, disorder/circuit links).
- `/content/structures/schema/structure.schema.json` — JSON Schema contract for one structure.
- `/content/structures/systems/<system>.json` — detailed anatomy, physiology, psychiatry and clinical correlation for each structure.

Each structure entry follows the same cite-only pattern as disorders: every claim carries an `evidence` level and `sourceIds` resolved in `/content/registries/sources.json`, a `precision` badge (`exact` / `proxy` / `schematic`), and `atlasLabels` matching a label in `/public/data/brain-atlas/models/manifest.json` (or a `markerId` from `/content/markers.json` for nuclei without a mesh, e.g. VTA, dorsal raphe, medial raphe, locus coeruleus).

Covered knowledge domains per structure:
- **Anatomy:** location, boundaries, parts/subdivisions, cytoarchitecture/histology, development, TA2 classification.
- **Physiology:** function, circuitry/connections, neurotransmitters, blood supply, applied physiology.
- **Psychiatry:** disorder circuit role, symptom domains, imaging/genetic findings, treatment targets.
- **Clinical:** lesion signs, eponymous syndromes, imaging biomarkers, relevant measurements.

Coverage: 209 structures across cortex, deep grey / basal ganglia, diencephalon (thalamus & hypothalamus), brainstem (incl. schematic VTA / raphe / locus coeruleus), cerebellum, white-matter tracts, ventricular system, cranial nerves, arteries, and dural venous sinuses & meninges.

Structures not separately meshed in the source atlas (e.g. glossopharyngeal nerve, Sylvian fissure as a discrete mesh) are flagged with empty `atlasLabels` / `schematic` precision rather than guessed.

### Surface in the UI

Click any 3D mesh (or use `/` live search) to open the Structure Inspector. In **Resident** depth, a "Whole Medical Knowledge" section appears below the plain-language function, showing cited anatomy, physiology, psychiatry and clinical correlation with evidence badges and source links. Switch to **Quick Rev** (`F` / depth toggle) to hide the detailed citations and keep the concise summary. The Resident ↔ Quick Rev toggle re-renders the panel instantly.

## Sensory Pathways Explorer — “Follow the 8 Sensory Inputs” (new)

Integrated from the teaching slide *Your High-Tech Brain — Follow the 8 Sensory Inputs* (Rev 28; pathway sequence/counts paraphrased, artwork not reproduced):

- **Data:** `content/pathways/sensory-pathways.json` (schema: `content/schema/pathway.schema.json`), mirrored to `/public/data/content/pathways/`. 11 pathways, 60 stations: neuron FIRE-rule foundation, 1 Sight (+ Visual Processing System V1→V2/V4/MT→face/place/word/dorsal streams), 2 Smell, 3 Taste, 4 Touch/Pain, 5 Hearing, 6 Balance & Acceleration, 7 Joint Position (proprioception), 8 Facial Expressions, plus integrative Executive–Motor–Reward and Cerebellar Learning loops from the slide centre.
- **Per station:** plain-language function, precise atlas location, demarcation/borders, excitatory (go) vs inhibitory (red brake, GABA) vs modulatory tag per the slide's colour rule, transmitter, ward pearl (lesion/bedside test) and psychiatry link — all cite-only (`evidence` + `sourceIds`).
- **Precision badges:** `exact` mesh label exists · `proxy` nearest segmented neighbour (e.g. fusiform face area → lateral occipitotemporal gyrus) · `schematic` no mesh (retina, cochlea, solitary nucleus, VTA marker…) — disclosed, never fabricated.
- **UI:** Pathways dock → second strip “8 Senses”. Click a sense → step-by-step walkthrough in the inspector; each station highlights its exact meshes in 3D with pulses and camera move. Use Prev/Next, ▶ auto-walk, “Show whole pathway”, or click a station’s area chip to open that structure’s full medical entry. Resident depth shows demarcation/pearls/sources; Quick Rev shows the one-sentence version.

## Licences & Attribution

- **3D Brain Geometry (`brain.glb`, `manifest.json`)**: Derived from Z-Anatomy and BodyParts3D (DBCLS), licensed under **CC BY-SA 4.0** (see `DATA_LICENSES.md`).
- **Clinical & Disorder Educational Content (`/content`, `/public/data`)**: Adapted from NeuroMap Brain 3D, licensed under **CC BY-SA 4.0**.
- **Application Source Code & Google Draco Decoder**: Licensed under **Apache License 2.0** (see `LICENSE-APACHE-2.0.txt` and `THIRD-PARTY-NOTICES.md`).
- **Three.js**: Licensed under the **MIT License**.
