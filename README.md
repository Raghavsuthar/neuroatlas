# NeuroCircuitry Atlas

Interactive 3D Brain, Neurocircuitry, Clinical Psychopharmacology, and Disorder Atlas for psychiatry residents (DNB/MD) and clinicians.

> **Educational Reference Only:** This application is an educational learning aid and is **not** a medical device, diagnostic instrument, or prescribing guide. Deep-nuclei and tract placements are MNI-registered approximations (~7 mm tolerance). Always verify clinical decisions and dosages against current Indian Psychiatric Society (IPS) Clinical Practice Guidelines, CDSCO/BNF labels, and institutional protocols.

## Features (P1 → P6)

- **P1 — 437-Structure 3D Anatomy & Viewer**
  - Draco-compressed Z-Anatomy / BodyParts3D brain (`brain.glb`, 437 TA2-classified meshes across 12 anatomical systems) with automatic fallback to a 17-structure procedural brain if loading fails, plus custom `.glb` upload / drag-and-drop.
  - Collapsible left 12-system tree with visibility checkboxes, per-system opacity sliders, **Solo**, **Show All / Hide All / Reset**.
  - Live **Sagittal / Coronal / Axial** clipping planes with dark interior cut-cap shading and cut-ring indicator.
  - **Lobe Colors**, **Function Colors**, **Brodmann Areas mode** (52-area functional-group palette, Brodmann-first hover card when enabled, inspector section, `BA 17` / `Brodmann 4` search, `#ba=` deep links, compact legend filter, dock browse list, and schematic sulcus pins for `ba17`/`ba3`/`ba41` with approximate gyrus≠Brodmann disclosure), **Hemisphere Isolation** (Both / Left / Right), Cortex Opacity, Explode spread, Auto-Rotate, and Camera Presets.
  - Debounced keyboard-navigable live search (`/`), Click-to-Inspect with TA2 breadcrumbs, laterality, decussation notes, plain-language function (`"No summary — minor structure"` when absent), Isolate toggle, high-DPI watermarked PNG export, and shareable deep-link hashes (`#s=`, `#c=`, `#d=`).
- **P2 — Animated Directed 3D Psychiatric Circuits**
  - All 19 circuits (83 explicit directed, signed, transmitter-labelled edges) generated deterministically from `public/data/clinical/circuits.json` via `node scripts/build-circuits3d.mjs` (validated via `node scripts/validate-circuits.mjs`), with closed loop closures (CSTC, Papez, DMN, Salience, CEN, CTC) and schematic-marker origins (`vta`, `raphe-drn`, `lc`).
  - Visual channels encode direction & sign: excitatory (solid + arrowhead), inhibitory (solid + arrowhead + stop ring), modulatory/diffuse monoamines (dashed tube, slower pulses, no arrowhead), and unspecified (thin grey). Includes **Colour by transmitter**, **X-ray edges**, **Edge labels** (clickable hop badges), sign filters, **Hyper/Hypo** pulse simulations, **All circuits** edges-only overlay, **Compare 2**, and unified per-structure connections with **2-hop neighbourhood** BFS (capped at 18 edges).
  - *Schematic routes between structure centroids — not tractography; omitted nuclei (e.g., adrenal cortex, RMTg, NBM) are disclosed rather than fabricated.*
- **P3 — Clinical Reference Layer**
  - Searchable dock tabs for **Pathways (Circuits)**, **Transmitters (6)**, **Syndromes (15)**, and **Pharmacology (24 drugs)** with cross-linked navigation chips and Further Reading links.
  - **Strict Cite-Only Ki Policy:** Receptor Ki values are never displayed unless backed by a `kiSourceId`; otherwise rendered as `"Not available (cite-only / unsourced)"`.
  - Interactive **Synaptic Zoom** conceptual schematic modal per receptor target.
- **P4 — Data-Driven Disorder Engine (11 Disorders)**
  - Grouped by ICD-11 block with ICD-11 and DSM-5-TR codes: Schizophrenia, MDD, Bipolar I, Bipolar II, GAD, Panic Disorder, Social Anxiety Disorder, PTSD, OCD, ADHD, and ASD.
  - 9 tabs per disorder: **Overview, Psychopathology, Neurocircuitry, Neurochemistry, Genetics, Treatment, Evidence, Quiz (≥15 sourced items with Review Wrong / Retry Missed), and Guided Tour (6–10 steps driving camera & 3D lenses)**.
  - 5 3D Lenses (Circuit, Brain Findings, Transmitter, Treatment Targets, Gene Expression) with `exact`, `proxy`, and `schematic` precision badges and resolved `sources.json` bibliography.
- **P5 — Learning & DNB Exam Revision**
  - **Dual-Depth Toggle** (`Resident` full clinical detail vs `Quick Rev` concise summaries) — applies to the Inspector, medical-knowledge panel, and the in-brain sticky note.
  - **In-Brain Walkthroughs** for 19 psychiatric circuits and 11 sensory/integrative pathways with pinned sticky notes, active recall, persisted station progress/resume, and personal Resident Notes pinned inside the 3D brain.
  - **Brain → Ion Scale Lab** (`Brain → Ion` button): zoom continuously from the whole brain (17 cm) through cortex tissue, a single neuron, a synapse, membrane channels and the K⁺ selectivity pore down to a single ion (~1 nm), with live simulations (spike raster, voltage traces, vesicle release, channel gating, single-file ion flow), scale rail + true-size width readout, webcam hand-gesture control, and WebXR VR.
  - **Focus Mode** (`F`) dimming non-selected structures.
  - **DNB Exam-Revision Flashcard Mode** auto-generated from disorder quiz items, drug receptor/pearls, and circuits, with **High-Yield Starred Only** filter and `localStorage`-persisted Known/Review progress.
  - **Printable One-Page Summary** (`⎙`) for disorders, drugs, and syndromes.
- **P6 — Trust, Accessibility & Build Validation**
  - Persistent educational disclaimer footer, About/Licences modal, ARIA live announcements, focus rings, 44px mobile touch targets, 375px responsive support, software-WebGL protection, strict content validation, and the **Evidence Hub** audit (below) wired into `npm run build`.

## Architecture & Runtime Data Flow

- **Entry & Modules:** `index.html` loads Three.js (`v0.160.0` + `OrbitControls`, `GLTFLoader`, `DRACOLoader`, `RoomEnvironment`) via CDN importmap (externalized in `vite.config.ts`) and boots `/src/app.js`.
  - `/src/state.js` — Shared state, safe `localStorage` persistence, `#s=`/`#c=`/`#d=` hash codec.
  - `/src/viewer.js` — Three.js scene, Draco `.glb` loader, procedural fallback, slicing, raycasting, labels, PNG export.
  - `/src/circuits.js` — Glowing 3D tracts & instanced traveling signal pulses.
  - `/src/clinical.js` — Lazy-loaded clinical layer & Synaptic Zoom schematic.
  - `/src/disorder.js` — Lazy-loaded 11-disorder engine, 3D lenses, quiz, and guided tours.
  - `/src/revision.js` — DNB flashcards & print summary sheet.
  - `/src/resident-lab.js` — Resident Lab (clinical cases, Pathways Guide, comparison tables, pinpoint drills); guide 3D buttons route into the in-brain walkthrough.
  - `/src/sensory-pathways.js` — Unified in-brain walkthrough engine for the 19 psychiatric circuits and 11 sensory/integrative pathways (sticky pins, anchored card, recall check, progress persistence, circuit pearls).
  - `/src/evidence.js` — Evidence Hub dock tab: searchable source registry, coverage tables, and audit/level legend generated from `/data/content/generated/evidence-index.json`.
  - `/src/scale-lab.js` — Brain → Ion multi-scale lab: 7 zoom levels from the 437-mesh atlas brain down to procedural live simulations (tissue network, cable-model neuron, synapse, membrane, K⁺ pore, hydrated ion), hand-gesture (MediaPipe) and WebXR control; shares the main viewer scene/camera via `src/viewer.js` (`setModelVisible`, `setPickingEnabled`, `cancelCameraTransition`, highlight `fly:false`).
- **Runtime Data (`/public/data/`):**
  - `/public/data/brain-atlas/` — `models/brain.glb`, `models/manifest.json`, `circuits3d.json`, `functions.json`, `function-systems.json`, `procedural-fallback.json`.
  - `/public/data/clinical/` — `circuits.json`, `transmitters.json`, `syndromes.json`, `drugs.json`, `space-map.json`.
  - `/public/data/content/` — Runtime mirror of `/content/` (`index.json`, `markers.json`, `disorders/*.json`, `registries/*.json`, `structures/systems/*.json`, `generated/evidence-index.json`).
  - `/public/vendor/draco/` — Local Draco WASM/JS decoder files.

## Adding a New Disorder & Validating Content

1. Author a new disorder JSON file in `/content/disorders/<id>.json` conforming to `/content/schema/disorder.schema.json`.
2. Ensure every factual claim, Ki value, effect size, dose, and quiz item references verified `sourceIds` present in `/content/registries/sources.json`, and every `atlasLabels` entry matches a label in `/public/data/brain-atlas/models/manifest.json`.
3. Register the disorder in `/content/index.json` and mirror updated files to `/public/data/content/`.
4. Run strict content validation:
   ```bash
   npm run lint:content
   npm run lint:evidence   # cite-only audit: every sourceId/Ki/guideline ref resolves, no orphan sources
   ```
   `npm run build` automatically executes `npm run lint:content` and `npm run lint:evidence` before `vite build`. Use `npm run audit:evidence` (or `node scripts/audit-evidence.mjs --json`) to regenerate `evidence-audit.json` + `content/generated/evidence-index.json` (mirrored to `public/data/content/generated/`) after any citation change.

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

**Point at a structure — info right beside you (two ways):**

- **Cursor hover:** simply move the mouse onto any structure and hold briefly — a rich evidence card appears right beside the cursor (title + precision badge, system/side/region, **Function**, first cited **Anatomy / Physiology / Psychiatry** claims with evidence badges and review dates, top **Connections** in/out names, and resolved source links, ending with “click for the full entry”). It follows the cursor, flips/clamps at screen edges, hides when you move off the structure or start dragging, and shortens to first sentences in **Quick Rev**.
- **Hand Point (webcam):** press **Hand Point** in the top bar, then point one finger at the structure on screen (e.g. Hippocampus). A ring cursor tracks your fingertip (mirrored, with exponential smoothing against jitter), the same evidence card appears beside your fingertip while you hold the point, and holding still ~1.1 s opens the full inspector entry. **Pinch** (thumb + index) taps instantly — it works on *any* element under your fingertip (quiz answers, connection chips, tabs, Next-station buttons), so whole lessons are hand-driveable. **✌️ Two-finger point + hold** on any structure (e.g. Putamen, GPi, thalamus, hypothalamus) starts a **Deep Dive**: it opens the structure, switches its 3D connection lines on, then tours you step-by-step through each connected structure (subcortical nuclei first, signal-flow order) with spoken step announcements — pinch-hold does the same dive. **Fist-swipe** moves next/previous station during walkthroughs. **Two hands** spread apart/together zoom in/out; thumb up/down zooms, a fist grabs and turns — same gesture set (plus pinch-hold/✌️ dive + fist-swipe scale change) in the Brain → Ion lab, processed locally in your browser (denied/unavailable cameras degrade to a clear message; mouse hover always works). Opening the Brain → Ion lab stops Hand Point (the lab has its own hand control).

Both cards are built from the same cite-only data (`getStructureHoverData`: entry claims + derived connections + resolved `sources.json` links) — nothing is shown without its evidence level and sources.

### Neuron Pathways & Connections — for every structure

Selecting **any** brain structure (e.g. Putamen → basal ganglia) now opens with a **Neuron Pathways & Connections** section directly under Plain-Language Function, answering three questions in order: **1) Structure** — what/where it is (full cited anatomy below), **2) Function inside** — what it computes (its cited physiology summary), **3) Signal flow** — who talks to it and whom it talks to:

- **Animated vertical flow diagram** (inspector-friendly): input structures on top with gold pulses travelling down into the structure box ("computes here"), output structures below with teal pulses leaving. Pulses are disabled under `prefers-reduced-motion`.
- **Inputs / Outputs / Related lists** with cited *via* labels (circuit, pathway station, tract, or "cited anatomical relationship"); connected names are clickable chips that jump the 3D selection to that structure.
- **Cited connection statements** mined from the structure's own anatomy/physiology claims, classified input/output from the cited wording only, each with evidence badge + source links. Links whose direction the cited text does not specify stay honestly labelled **Related** — never guessed.
- **Show connections in 3D**: x-ray animated lines in the brain itself (cap 6 in + 6 out) — gold pulses travel *into* the selected structure, teal pulses travel *out*; drawn through the cortex (depth-tested off) so deep nuclei like the basal ganglia remain visible. Toggle off (or pick another structure / close inspector / Esc) removes them cleanly.
- **Coverage:** all 209 medical entries (every one carries `relatedStructures`) plus reverse related links, white-matter tracts referencing the structure, psychiatric-circuit route neighbours (previous hop = input, next hop = output), and sensory-pathway station neighbours. Labels without a full medical entry still show whatever pathways/circuits pass through them, with an honest "no full entry yet" note. The index pre-warms at startup (`warmConnectionData`) so the first click is instant.

## In-Brain Learning Walkthroughs — 19 Psychiatric Circuits + 11 Sensory/Integrative Pathways

A single learning loop stays **inside the 3D brain**: arrive at a structure, read the sticky note pinned to it, recall the answer, save your own note there, and step to the next station.

- **Two pathway families, one engine (`/src/sensory-pathways.js`):**
  - 19 psychiatric circuits from `/public/data/clinical/circuits.json` + `/public/data/brain-atlas/circuits3d.json` (route hops become stations; unmeshed hops map to schematic markers for VTA / raphe nuclei / locus coeruleus or are disclosed as schematic stations and anchored to the nearest resolvable station).
  - 11 sensory & integrative pathways from `content/pathways/sensory-pathways.json` (schema: `content/schema/pathway.schema.json`), mirrored to `/public/data/content/pathways/`: neuron FIRE-rule foundation, 1 Sight (+ Visual Processing streams), 2 Smell, 3 Taste, 4 Touch/Pain, 5 Hearing, 6 Balance & Acceleration, 7 Joint Position (proprioception), 8 Facial Expressions, plus Executive–Motor–Reward and Cerebellar Learning loops (60 stations; adapted/paraphrased from the teaching slide *Your High-Tech Brain — Follow the 8 Sensory Inputs*, artwork not reproduced). All stations are cite-only (`evidence` + `sourceIds` resolved in `content/registries/sources.json`).
- **In-brain sticky notes:** every station is a numbered pin pinned to its structure in 3D (visited pins dim/check, active pin expands, "Show whole pathway/circuit" reveals all). A floating sticky-note card stays glued to the active structure while you orbit/zoom and flips/clamps to avoid the dock and inspector.
- **Resident vs Quick Rev in the card:** Resident depth shows the full teaching detail in the note (plain-language role, precise atlas location for sensory stations, circuit pearl, hyper/hypo state effects, demarcation/borders, psychiatry link, evidence). Quick Rev keeps the one-sentence version.
- **Active recall inside the brain:** **Recall check** hides the answer in both the sticky note and the side sheet (say the role/location out loud, then **Reveal answer**); it persists as you move station-to-station until you exit recall check.
- **Progress & resume:** visited stations persist in `localStorage` (`pathwayProgress`, `lastPathwayKey`), show as `n/total` progress pills on the dock strips and on pins, and reopening a partial pathway resumes at its first unvisited station. **Reset progress** clears a walk; import/export study progress keeps the fields.
- **Personal Resident Notes pinned in the brain:** notes saved on a structure (`structure:<meshId>`) or circuit (`circuits:<id>`) appear as amber note pins inside the brain (shown even when anatomy Labels are off); clicking a note pin reopens that structure or circuit walk.
- **No dead ends:** jumping to a station's structure opens its full medical entry with a **Back to walkthrough / Next station** banner; for circuits, the walkthrough's **Full clinical sheet** keeps the walkthrough pins/card alive with a return banner. Dock circuit buttons launch the walkthrough (the clinical sheet's **Whole-circuit overlay** remains available for the static tubes view).
- **Precision & disclosure:** `exact` mesh label exists · `proxy` nearest segmented neighbour · `schematic` marker/no mesh (VTA, raphe, locus coeruleus, retina, cochlea, adrenal cortex…) — disclosed, never fabricated as segmented geometry. The clinical sheet still carries the source model's omitted-nuclei note.
- **Controls:** Prev / Next, ▶ auto-walk, Show whole pathway/circuit, Recall check, Full clinical sheet (circuits), or click a station's area chip to open its full structure entry. The Pathways Guide's **3D View / Show on 3D Brain** buttons launch the same in-brain walkthrough.

## Evidence Hub & Cite-Only Audit — 93 Sources, 2,048 Citations, 0 Unresolved

Every factual claim in NeuroAtlas is auditable from inside the app. The **Evidence (93)** dock tab (`/src/evidence.js`) reads the generated `content/generated/evidence-index.json` (mirrored to `public/data/content/generated/evidence-index.json`) produced by `scripts/audit-evidence.mjs`:

- **Sources view:** all 93 registered sources, searchable by author/title/journal/DOI/PMID and filterable by publication type (guideline, meta-analysis, GWAS, database, anatomy textbook…). Each card shows DOI (`https://doi.org/…`), PubMed and publisher links, a **Copy citation** button, and usage chips showing exactly which disorders, circuits, sensory pathways, structure systems, clinical items and registry entries cite it — chips deep-link into the relevant sheet/walkthrough.
- **Coverage view:** per-disorder claims/citations/source counts, quiz sourcing (176/176), treatment counts and evidence-level mix; per-circuit and per-sensory-pathway citation counts; per-structure-system coverage (209 entries, 934 claims); and pharmacology summary (51/51 Ki rows cite PDSP).
- **Audit & levels view:** live audit status tiles (unresolved citations, uncited sources), the evidence-level legend (`established` 283 · `strong` 677 · `moderate` 434 · `emerging` 25 · `hypothesis` 58 · `anatomy-textbook` 266 · `schematic` 4 · `unsourced` 0), claims by content area, and the cite-only rules below.
- **Deep links:** `#ev=<sourceId>` opens the Evidence tab on that source card; entity jumps use `evidence:<sourceId>` / `evidence-hub` keys.

**Cite-only contract (enforced by `node scripts/audit-evidence.mjs --strict`, wired into `npm run build` as `lint:evidence`):**

- Every claim carries an `evidence` level and `sourceIds` that resolve in `content/registries/sources.json`; any `*SourceId(s)` key is audited (including `guidelineSourceIds`, gene `constraint.sourceIds`, and drug `kiSourceId`).
- **No orphan sources:** all 93 registered sources are cited by at least one claim. Recent gap closures: PDSP cited on all 51 clinical Ki rows (values now render on drug sheets, mapped onto registry receptor profiles via `space-map.json` `drugTargets`); the 19 psychiatric circuits now each carry topical `sourceIds` rendered as a Sources section on the circuit clinical sheet; the 2025 IPS CPG update (`ips-cpg-2025`) is cited alongside IPS guidelines on schizophrenia/bipolar/MDD/OCD treatment indications; gene gnomAD constraint metrics cite both the gnomAD browser and Karczewski et al. 2020; ENIGMA-ASD and brain-age (`enigma-mdd-aging-2021`: brain-PAD +1.08 years, Cohen's d 0.14) findings are attributed in the ASD/MDD sheets; anatomy claims cite NeuroNames (`braininfo-neurolog`) and NIH Neuroanatomy dissection resources.
- **Honest precision:** the four brainstem schematic-marker disclosures (VTA, dorsal/medial raphe, locus coeruleus) are labelled `evidence: "schematic"` (styled `.ev-schematic`) instead of `unsourced`, matching their `precision: "schematic"` placement — approximate teaching markers are disclosed, never drawn as segmented geometry.
- **Reproducible outputs:** `evidence-audit.json` (full audit) and `content/generated/evidence-index.json` (site-facing index) are regenerated on every audit run.

## Brain → Ion Scale Lab — Whole Brain (17 cm) to Single Ion (~1 nm)

A detailed analysis of the reference app *Brain to Ion* (`3d-brain-rho.vercel.app`) drove this module. Feature-by-feature outcome:

| Reference feature | NeuroAtlas status before | Now in the Scale Lab (`Brain → Ion` button, `src/scale-lab.js`) |
|---|---|---|
| Continuous zoom brain → tissue → neuron → synapse → membrane → pore → ion, right-side scale rail, live true-size width readout (cm/mm/µm/nm/Å) | Single-scale atlas zoom only | ✅ 7-level rail; scrolling in at the brain dives to tissue, scrolling out climbs back; width readout interpolates with zoom |
| Whole-brain actions: *Open the brain*, *See-through*, *Colour by lobe* | Explode / cortex opacity / lobe colours existed scattered in View controls | ✅ Same-named actions in the lab dock, wired to the atlas (`setExplode`, cortex opacity + meninges hide, `setLobeColorMode`) |
| *Watch it work*: See a face / Move the right hand / Hear and repeat a word / Store a memory (animated region sequences + captions) | Sensory/circuit walkthroughs existed separately | ✅ Lab sequences highlight atlas stations from `sensory-pathways.json` (sight, hearing, executive–motor) and the Papez circuit hop-by-hop with narrated captions + progress (`1/8 · …`) |
| Cortex tissue: live 420-neuron network, 6 layer labels, spike-raster oscilloscope, *Send a wave*, *Block inhibition* | Absent (static synaptic SVG only) | ✅ 130-neuron integrate-and-fire slice over 6 backdrop strata; wave + block-inhibition actions; live spike-raster scope; click a cell to inject current |
| Neuron: voltage-coloured pyramidal cell (Hodgkin–Huxley, 640 compartments), click branch to send input, *Fire a spike / Send a weak input*, soma voltage trace | Absent | ✅ Procedural pyramidal neuron (apical/basal dendrites, spines, hillock, myelinated axon, bouton) with a simplified cable model: voltage emissive colouring (gold rest / bright spike / blue below rest), click-to-inject, threshold + travelling axon wave, soma trace scope |
| Synapse cut-open: vesicles, mitochondrion, spine, PSD, astrocyte; Ca²⁺→glutamate→voltage order scope | Absent | ✅ Animated release: calcium rush → vesicle fusion → glutamate particles across the 20 nm gap → spine flash; 3-trace timing scope; *Send a spike* / *Send glutamate* |
| Membrane: lipid bilayer + real PDB channels (Nav1.7 6J8J, Kv 2R9R, GluA2 3KG2), ion concentrations/asymmetries | Absent | ✅ Bilayer of instanced lipid heads + three stylized channels representing those PDB structures (disclosed as teaching models, not atomistic); *Run an action potential* drives Na⁺ in / K⁺ out with a live membrane-voltage trace |
| Channel pore: selectivity filter, single-file K⁺, water shell exchange | Absent | ✅ 4-subunit pore (one ghosted), gold filter rings, single-file K⁺ queue, waters at the mouth; *Offer a sodium ion* is rejected at the filter (~1,000:1 selectivity) with live counters |
| Ion: single hydrated ion, ion legend (Na⁺/K⁺/Cl⁻/Ca²⁺/glutamate colours) | Absent | ✅ Rotating hydrated ion with first hydration shell; switch K⁺/Na⁺/Cl⁻/Ca²⁺ (protons, electrons, radius, shell facts) + ionic-radii scope chart |
| Click part → info card with facts; hover tooltip; projected labels toggle; caption narration; loading→explore | Inspector already deeper; no hover-info at cellular scales | ✅ Lab info card (title, kicker, body, facts table, resolved source links), hover tooltips, projected labels with toggle, caption line synced to screen readers |
| Keyboard: ↑↓ scale, Space main action, R reset, Shift+drag pan | Partial (other shortcuts) | ✅ All implemented inside the lab (capture-phase; Esc closes and restores the atlas exactly) |
| Webcam hand control (MediaPipe HandLandmarker): 👍 go in, 👎 go out, ✊ grab-turn, ☝️ point-and-hold dwell select with ring cursor, camera preview + gesture guide, local-only processing | Absent | ✅ Same gestures via `@mediapipe/tasks-vision` (GPU→CPU fallback; graceful error when camera is denied/unavailable); preview + landmark dots + guide; video never leaves the device |
| WebXR VR: pinch/pull dolly, pinch select, in-headset panel when `immersive-vr` is supported | Absent | ✅ *Enter VR* button appears only when WebXR immersive-vr is supported; stage scaled/positioned in-headset, pinch-pull moves the stage, pinch-tap selects parts; main loop pauses cleanly and restores on exit |
| Portal-style transitions between scales | Cut jumps | ✅ 180 ms fade-through-scale transition + preserved viewing direction when zooming between levels |

**Honesty disclosures (lab Help dialog):** sub-brain scenes are stylized live teaching simulations at consistent relative scale (simplified cable/integrate-and-fire models); channel shapes represent the measured PDB structures but are not atomistic models; hand-tracking video is processed locally. The lab hides the main atlas chrome while open and restores camera, cortex opacity, lobe colours, explode and highlights exactly on close. Educational reference only.

## Deployment — open the live site

GitHub itself only stores the source code; use one of these deployments:

- **GitHub Pages (automatic):** the `Deploy NeuroAtlas to GitHub Pages` Actions workflow (`.github/workflows/pages.yml`) builds the Vite app with base path `/neuroatlas/` on every push to `main` and publishes it at:

  **https://raghavsuthar.github.io/neuroatlas/**

  All runtime data/asset URLs are base-aware (`import.meta.env.BASE_URL`), so the same build also works at a domain root. If Pages is not enabled yet, the workflow’s `configure-pages` step attempts to enable it; otherwise enable **Settings → Pages → Source: GitHub Actions** once.
- **Vercel:** import `Raghavsuthar/neuroatlas` at vercel.com/new — `vercel.json` already sets framework/build/output (`npm run build` → `dist`), so the defaults deploy as-is at the domain root.
- **Locally:** `npm install && npm run dev`, then open http://localhost:3000 (do not just double-click `index.html`; it needs Vite/a server for modules and data).

## Licences & Attribution

- **3D Brain Geometry (`brain.glb`, `manifest.json`)**: Derived from Z-Anatomy and BodyParts3D (DBCLS), licensed under **CC BY-SA 4.0** (see `DATA_LICENSES.md`).
- **Clinical & Disorder Educational Content (`/content`, `/public/data`)**: Adapted from NeuroMap Brain 3D, licensed under **CC BY-SA 4.0**.
- **Application Source Code & Google Draco Decoder**: Licensed under **Apache License 2.0** (see `LICENSE-APACHE-2.0.txt` and `THIRD-PARTY-NOTICES.md`).
- **Three.js**: Licensed under the **MIT License**.
