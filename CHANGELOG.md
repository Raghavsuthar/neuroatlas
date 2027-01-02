# Changelog

## Unreleased — Complete Study System (14 chapters, 21 disorders, global search & print)

### Added
- **14 Curriculum Chapters (`content/chapters/chapters.json` + mirrored `public/data/content/chapters/chapters.json`):** generated deterministically by `scripts/build-chapters.mjs` (`content/schema/chapter.schema.json`), mapping **236/236** structures to exactly one primary chapter (0 orphans, 0 duplicates, 11 documented sulcus/limbic overrides).
- **Additive Pathology & Neurology blocks:** enriched **64/64 cortex** and **10/10 deep-grey** structures with cited `pathology` blocks (rendered automatically inside the Inspector via `BLOCKS`).
- **Disorder template v2 & 10 new chapters:** upgraded `disorder.schema.json`, `TEMPLATE.json`, and `validate-disorders.mjs` (`templateVersion`, `status`, `omitted`, `neuropathology`, `coursePrognosis`, `differentials`, legacy warnings). Added **3 full** modules (`parkinsons-disease`, `alzheimers-dementia`, `vascular-cognitive-stroke`, 15 sourced quiz Qs + 6-step tour each) + **7 honest stub** modules (`epilepsy`, `multiple-sclerosis`, `huntingtons-disease`, `tourettes-disorder`, `insomnia-sleep-disorders`, `alcohol-use-disorder`, `borderline-personality-disorder`), registered in `index.json` (**21 total disorders**; bidirectional cross-link `parkinsons-disease` ↔ `parkinsonism`).
- **Study Hub, Chapter View, Global Search & Deep Links (`src/app.js`, `src/state.js`, `src/disorder.js`, `src/resident-lab.js`, `index.html`, `src/styles/atlas.css`):** expanded `Study` dock tab with Global Search aggregator, Continue CTA, 14-chapter strip with completion %, disorder shelf, 3D-visible 7-section Chapter View, Inspector chapter kicker link & auto-derived Disorders-affecting chips, `Differentials` tab, `Copy Link` buttons, chapter-filtered pinpoint drill, DNB Readiness chapter/pathway KPIs, backward-compatible `chapterProgress` + import/export migration, `#chapter=` / `#disorder=` / `#study=home` routes, and `@media print` chapter/disorder sheets.

## Unreleased — Directed, signed, transmitter-labelled 3D circuit network

### Added
- **Unified edge model & generator:** `scripts/build-circuits3d.mjs` (deterministic, idempotent, `--check` mode) and `scripts/validate-circuits.mjs` generate 83 directed edges across all 19 circuits in `public/data/brain-atlas/circuits3d.json` directly from `public/data/clinical/circuits.json` (78/78 clinical hops accounted for, 0 dangling edges; closed loops explicitly closed; `vta`, `raphe-drn`, `lc` wired to existing schematic markers; adrenal cortex, RMTg, NBM disclosed under `omitted`).
- **3D edge renderer (`src/circuits.js`):** exports `TRANSMITTER_COLORS`, renders excitatory (solid + arrowhead), inhibitory (solid + arrowhead + stop torus ring), modulatory/diffuse monoamines (dashed tube, slower pulses, no arrowhead), and unspecified (thin neutral), with staggered loop-phase animation on one shared `InstancedMesh`, clickable DOM route-step hop badges, `pulseEdge`, `focusEdge`, `pulseEdgeSequence` (`hyper`/`hypo`), `setAllCircuitsOverlay`, and `toggleCompareCircuit` (shared nodes ringed). Backwards-compatible with `activateCustomPathway`.
- **Panel sync, controls & prefs (`src/clinical.js`, `index.html`, `src/app.js`, `src/styles/atlas.css`):** hover/click route hops pulse/focus 3D edges, clicking 3D hop badges scrolls & highlights the panel hop, `Edges in 3D` legend with schematic-not-tractography disclosure, hyper/hypo simulation buttons, `Colour by transmitter`, `X-ray edges`, `Edge labels`, sign filters (`All`/`Excitatory +`/`Inhibitory −`/`Modulatory ~`) persisted in `localStorage.circuitEdgePrefs`, `All circuits` overlay, `Compare 2` / Ctrl-click, and transmitter/structure circuit search.
- **Unified structure connections (`src/structure-medical.js`, `src/app.js`, `src/circuits.js`):** extracted per-structure 3D drawing into `circuitEngine.showStructureConnections()`, enriched dossier/diagram/hover cards with circuit-edge signs & transmitters (`arrives Glu (+), leaves GABA (−)`), added inhibitory stop rings, and added depth-2 **2-hop neighbourhood** BFS toggle (capped at 18 total edges).

## Unreleased — Brodmann Areas mode (52 areas, grouped colouring & hover card)

### Added
- **Data & mapping:** `public/data/brain-atlas/broadmann.json` (canonical 1–52 catalogue with plain + resident functions, cytoarchitecture, connections, clinical pearls, exam traps, sourceIds, `presentInHuman: false` notes, and approximate flags), `scripts/build-broadmann-mapping.mjs` generator, and `public/data/brain-atlas/broadmann-mapping.json` (all 128 cortex manifest nodes mapped many-to-many with 3 boundary sulci left `primary: null`).
- **Viewer colour mode (`src/viewer.js`):** `BRODMANN_GROUP_COLORS` (11 colourblind-safer functional groups), `setBrodmannColorMode` / `isBroadmannColorMode` / `highlightBroadmannGroup` mutually exclusive with Lobe and Function colour modes, graceful `Promise.allSettled` degradation on fetch failure, `anat.broadmann` attachment (left `null` on fallback meshes), and exact BA search tokens (`BA4`, `BA 4`, `Brodmann 4`, `area 17`).
- **Schematic sulcus pins (`public/data/content/markers.json`):** added `ba17`, `ba3`, and `ba41` pins badged as schematic markers, visible when Brodmann mode or Labels is on.
- **Hover card & Inspector (`src/structure-medical.js`, `src/app.js`, `src/styles/atlas.css`):** Brodmann-first hover card top block (shown **only** when Brodmann colour mode is ON; unchanged when OFF; works automatically with Hand Point), depth-aware hover cache key, `#inspector-brodmann-slot` detailing every BA sharing a gyrus with evidence badges/sources and the honesty line (`"approximate — gyrus ≠ Brodmann boundary"`).
- **UI & navigation (`index.html`, `src/app.js`):** `#btn-broadmann-colors` + interactive `#ba-legend` group filter inside View & Model, `Brodmann (52)` dock tab (`#panel-brodmann`) with searchable lobe-grouped browse list (non-human areas disabled), search auto-enabling Brodmann mode, and `#ba=<id>` deep-link hash support.

## Unreleased — Slim, translucent bottom dock (no longer covers the brain)

### Changed
- **Redesigned expanded dock:** narrower (880 px max), translucent blurred surface, hard height caps (dock ≤ 40vh, panel ≤ 30vh with internal scroll) so most of the 3D brain stays visible while the dock is open; evidence list height reduced to match (no nested double-scroll).
- **Decluttered tab bar:** icon + short labels (Drugs, Study, View) in a single compact row; tab counts preserved; the atlas summary line hides below 1500 px widths so tabs never wrap/clip on typical screens. Collapsed dock still reduces to just the “Expand Dock” strip for a fully clear brain view.
- Verified with CDP measurements + screenshots at 1440×900 (expanded pathways/evidence ≈ 362 px ≈ 40vh worst case, most panels ≈ 140 px; collapsed ≈ 28 px strip), zero runtime errors.

## Unreleased — Site audit fixes & improved hand gestures

### Fixed
- **GitHub Pages workflow failure:** the `configure-pages` enable step failed on token permissions and blocked the whole deployment. Pages is now enabled for the repo and the step is `continue-on-error` so it can never block a deploy again; the site is live at https://raghavsuthar.github.io/neuroatlas/ (verified HTTP 200 + successful Pages run).
- **Hover-cache depth staleness:** `getStructureHoverData` cached by label only, so toggling Resident ↔ Quick Rev kept serving the other depth's truncated card text. Cache key now includes depth.
- (Audit-wide runtime sweep otherwise clean: 30/30 feature checks pass, zero console/runtime errors, zero failed resources.)

### Improved — hand gestures (main atlas + Brain → Ion lab)
- **Exponential fingertip smoothing** (teleport-guarded) for point/grab/pinch cursors — removes MediaPipe jitter without lag.
- **Relaxed pointing classifier:** index-up + middle-folded now counts as point even if ring/pinky are ambiguous (previously required exactly one finger extended).
- **Pinch-to-select:** thumb–index pinch (distance < 0.38 × hand size) taps the structure under the pinch point instantly — no dwell needed; dwell-select still works as the alternative.
- **Two-hand pinch zoom:** with both hands visible, spreading index tips zooms in and bringing them together zooms out (detector now tracks 2 hands; all-hand landmark dots drawn).
- **Pinch any UI element:** fingertip hover highlights interactive DOM targets (buttons, connection chips, quiz answers, tabs) and pinch clicks them — entire lessons (quiz answering, following connection chips, dock tabs, walkthrough Next) are hand-driveable.
- **✌️ Two-finger Deep Dive sign (new):** two-finger point-and-hold on any structure — e.g. Putamen, globus pallidus, caudate, thalamus, hypothalamus, hippocampus — opens it, switches its 3D connection lines on, then auto-tours each connected structure in signal-flow order (subcortical nuclei first) with step announcements. Pinch-hold triggers the same dive; fist-swipe right advances the tour (or next walkthrough station), swipe left stops it. In the Brain → Ion lab, ✌️/pinch-hold dives one scale deeper.
- **Hover cards** now also list the circuits/pathways passing through the pointed structure, and connection-diagram boxes carry circuit/transmitter *via* sublabels.
- Updated gesture guides + lab Help table (pinch + two-hand + dive + swipe rows).

### Verification
- Full CDP audit after changes: 30/30 checks pass, 0 runtime/console errors, 0 failed resources.
- Fake-camera Edge test (headless fake media device): MediaPipe + WASM + model load cleanly in both hand systems (640×480 stream, detector running, guide shows 6 gestures, zero errors) — the earlier permission-denied path also still degrades gracefully.
- Production build (`VITE_BASE_URL=/neuroatlas/`) re-verified.

## Unreleased — GitHub Pages deployment (directly openable site link)

### Added
- **GitHub Pages workflow** (`.github/workflows/pages.yml`): on every push to `main`, builds with `VITE_BASE_URL=/neuroatlas/` and deploys `dist/` via `actions/deploy-pages`, publishing **https://raghavsuthar.github.io/neuroatlas/**. `configure-pages` attempts to enable Pages for the repo.
- **Base-aware runtime paths:** all `/data/...` and `/vendor/draco/` URLs in `src/*.js` now use `import.meta.env.BASE_URL`, and `vite.config.ts` honours `VITE_BASE_URL` — so the identical app runs at a domain root (Vercel/local `/`) and under the `/neuroatlas/` Pages subpath.
- **Dependency fix:** bumped the `esbuild` devDependency pin to `^0.28.0` (Vite 8 requires `^0.27 || ^0.28`; the old `^0.25` pin made a clean `npm install` fail with ERESOLVE) and committed `package-lock.json` for reproducible CI installs.

### Verification
- `npm run build` with `VITE_BASE_URL=/neuroatlas/` succeeds (strict lints + Vite); built HTML references `/neuroatlas/assets/...` and the bundle resolves data/vendor URLs under `/neuroatlas/`; `dist/data/brain-atlas/models/brain.glb` present.
- Previewed the production build locally under the subpath and loaded it in headless Edge (0 runtime errors, brain/data loaded).

## Unreleased — Point-at-structure evidence cards (cursor hover + hand pointing)

### Added
- **Rich evidence hover card** (`src/app.js` + `src/viewer.js` `onHoverPreview`, data from `getStructureHoverData` in `src/structure-medical.js`): hovering any mesh shows, right beside the cursor, its function, first cited anatomy/physiology/psychiatry claims with evidence badges + review dates, top connection inputs/outputs, and resolved source links. Follows the cursor, flips/clamps at edges, hides on drag-off/mouse-down, shortens in Quick Rev, cached per label.
- **Hand Point mode** (`src/hand-pointer.js`, top-bar button): webcam MediaPipe pointing in the main atlas — ring cursor at the fingertip, evidence card beside it on dwell, hold ~1.1 s to open the full entry; thumb zoom and fist grab-turn included; local-only processing with graceful unavailable-camera messaging; mutually exclusive with the Scale Lab's hand control.
- `src/viewer.js` exposes `pickAt` for hand-mode picking.

### Verification
- `node --check` clean on edited JS; CSS braces balanced; strict content/evidence validators still clean.
- Headless-Edge CDP (0 runtime errors): real mouse-move hover renders the card beside the cursor (screenshot reviewed: Function/Anatomy/Physiology/Psychiatry + badges + Connections), card hides on move-away, Hand Point panel shows the permission-denied fallback and toggles off cleanly.

## Unreleased — Neuron pathways & connections for every brain structure

### Added
- **Connections section in the Structure Inspector (`src/structure-medical.js`)** for all structures: animated vertical flow diagram (gold input pulses → structure → teal output pulses; disabled under reduced-motion), Inputs/Outputs/Related chip lists with cited *via* labels and jump-to-structure chips, mined cited connection statements with evidence badges/sources, and the structure's function-inside summary. Direction is classified only from cited wording; unspecified links remain "related".
- **Derivation from cited data only:** `relatedStructures` + reverse links (all 209 entries), white-matter tracts referencing the structure, psychiatric-circuit route neighbours, and sensory-pathway station neighbours; labels without a full entry still surface pathways through them. Index pre-warmed at startup.
- **`Show connections in 3D`** (`src/app.js`): x-ray animated tubes + travelling pulses in the brain (gold in, teal out; cap 6+6), with clean cleanup on toggle-off/new selection/inspector close/Esc. `src/viewer.js` gains `removeTickHook`.
- Section promoted to just under Plain-Language Function; remains Resident-depth with the rest of Whole Medical Knowledge.

### Verification
- `node --check` clean on edited JS; CSS braces balanced; content/evidence validators still clean.
- Headless-Edge CDP (0 runtime errors): Putamen, Globus pallidus internal, Substantia nigra, Caudate nucleus, Thalamus, Superior frontal gyrus, Corpus callosum, Hippocampus and a mesh-only sulcus all render correct sections (diagram pulses, in/out/related counts, statements); 3D toggle on/off, connected-chip jump, and screenshots reviewed (basal ganglia diagram + x-ray lines visible through cortex).

## Unreleased — Brain → Ion Scale Lab (7 zoom levels, live sims, hands + VR)

### Added
- **Brain → Ion Scale Lab (`src/scale-lab.js`, top-bar `Brain → Ion` button)** — feature-port of the reference app *Brain to Ion* (see README comparison table): continuous zoom 17 cm → ~1 nm across Whole brain / Cortex tissue / Neuron / Synapse / Membrane / Channel pore / Ion, with right scale rail, interpolated true-size width readout (cm/mm/µm/nm/Å), portal fades, click-to-inspect info cards with facts + resolved citations, hover tooltips, projected labels, caption narration, and per-level oscilloscope scopes.
- **Whole-brain level** reuses the 437-mesh atlas: *Open the brain* (explode), *See-through* (cortex opacity + meninges off), *Colour by lobe*, and *Watch it work* sequences (See a face / Move the right hand / Hear and repeat a word from `sensory-pathways.json` stations; Store a memory from the Papez circuit) with step captions.
- **Live cellular simulations:** 130-neuron integrate-and-fire cortical slice (6 layers, spike raster, *Send a wave of input*, *Block inhibition*, click-to-inject); cable-model pyramidal neuron (dendrite click inputs, threshold, travelling axon spike, voltage colouring, soma trace, *Fire a spike / Send a weak input*); synapse release animation (Ca²⁺ → vesicle fusion → glutamate particles → spine PSP, 3-trace timing scope); membrane with lipid bilayer + stylized Nav1.7/Kv1.2/AMPA channels (PDB 6J8J/2R9R/3KG2 represented, disclosed not atomistic) and *Run an action potential* ion flows; K⁺ selectivity pore (single-file queue, *Offer a sodium ion* rejection demo, counters); hydrated single ion switchable K⁺/Na⁺/Cl⁻/Ca²⁺ with radii scope.
- **Webcam hand control** (MediaPipe HandLandmarker via jsDelivr, GPU→CPU fallback, local-only): 👍 zoom in, 👎 zoom out, ✊ grab-and-turn, ☝️ point-and-hold dwell select with ring cursor; camera preview, landmark dots, gesture guide and mode captions; graceful errors when camera/model unavailable.
- **WebXR VR** when `immersive-vr` is supported: in-headset stage, pinch-pull dolly, pinch-tap select, clean pause/restore of the main loop.

### Changed
- `src/viewer.js`: exposes `renderer`, `setModelVisible`, `setPickingEnabled`, `setLoopPaused`, `cancelCameraTransition`, and `applyHighlightSet(..., { fly })` (lab sequences highlight without flying the camera) — all backwards-compatible.
- Lab is immersive: main top bar/dock/drawers/footer hidden via `body.lab-active`; camera, cortex opacity, lobe mode, explode and highlights restored exactly on close. Keys: ↑↓←→ scale, Space main action, R reset, Esc close.

### Verification
- `node --check` clean; `validate-disorders --strict` and `audit-evidence --strict` clean; CSS braces balanced.
- Headless-Edge CDP (0 runtime errors): all 7 levels via rail, brain open/glass/lobe + sequence captions advancing (`1/8 · Optic nerve…`), tissue wave/block, neuron fire + soma click info, synapse spike, membrane action potential, pore Na⁺ offer, ion switching, keyboard ↑/Space/R/Esc, hands panel (permission-denied path), VR button hidden without XR, help dialog; desktop + 375px mobile screenshots reviewed (no horizontal overflow).

## Unreleased — Evidence audit & Evidence Hub (93 sources, 2,048 citations, 0 unresolved)

### Added
- **Evidence audit pipeline (`scripts/audit-evidence.mjs`, `npm run audit:evidence` / `lint:evidence --strict`)**: walks disorders, circuits, sensory pathways, structure systems, clinical data (transmitters/syndromes/drugs) and registries (genes/receptors/treatments/drug registry), collecting every `*SourceId(s)` reference; fails on unresolved refs or atlas-label problems; writes `evidence-audit.json` + `content/generated/evidence-index.json` (mirrored to `public/data/content/generated/`) and is wired into `npm run build`.
- **Evidence Hub dock tab (`src/evidence.js`, `index.html` #panel-evidence)**: summary tiles (93/93 cited, 2,048 citations → 1,747 claims, 0 unresolved/uncited, 54 DOI · 58 PubMed), searchable/filterable source cards with DOI/PubMed/publisher links, Copy citation, and per-source usage chips that deep-link to disorders (Evidence tab), circuit sheets and sensory walkthroughs; Coverage view (per-disorder/circuit/pathway/system tables, 176/176 quiz sourced, 51/51 Ki cited) and Audit & levels view (audit tiles, evidence-level legend incl. `schematic`, claims by area, cite-only rules). Deep links: `#ev=<sourceId>` and `evidence:<id>` entity keys (`src/state.js` hash codec + app router).

### Changed (citation-gap closures from the audit)
- **Drugs:** PDSP (`kiSourceId: "pdsp"`) added to all 51 clinical Ki rows in `public/data/clinical/drugs.json`; `src/clinical.js` now renders those Ki values on registry receptor profiles (mapped via `space-map.json` drugTargets) with a PDSP Sources link, and on fallback clinical targets — haloperidol correctly stays "Ki: Not available (cite-only)" (no Ki row in the data).
- **Circuits:** topical `sourceIds` added to all 19 circuits in `public/data/clinical/circuits.json` (73 citations), rendered as a Sources section on the circuit clinical sheet.
- **Guidelines/consortia/registries:** `ips-cpg-2025` co-cited on 19 treatment indications; gene `constraint.sourceIds` now [`gnomad-browser`, `karczewski-2020-constraint`] on 15 genes (rendered by `src/disorder.js`); ASD cites `enigma-asd-group`, ADHD overview cites `enigma-toolbox`, MDD gains a brain-age biomarker (`mdd-bm-brainage`, ENIGMA mega-analysis, brain-PAD +1.08 y, d=0.14) citing `enigma-mdd-aging-2021`; all 254 anatomy-textbook structure claims cite `braininfo-neurolog`, 167 also cite `nih-neuroanatomy` (all mirrored to `public/data/content/`).
- **Schematic disclosures:** 4 brainstem marker-placement claims reclassified `unsourced → schematic` with `.ev-schematic` styling; inline SVG favicon added (no more favicon 404).

### Verification
- `node scripts/audit-evidence.mjs --strict`: 93/93 sources cited, 0 unresolved, 0 orphans; `node scripts/validate-disorders.mjs --strict`: 0 errors/0 warnings; `node --check` clean on edited JS; CSS braces balanced.
- Headless-Edge CDP runtime checks (0 runtime errors): Evidence tab sources/search/type filters/empty state, Coverage + Audit views, deep link `#ev=pdsp`, usage-chip navigation to disorder Evidence tab / circuit sheet / sensory walkthrough, MDD brain-age biomarker, gene constraint citations, and drug Ki rendering (sertraline/clonazepam show PDSP-cited Ki; haloperidol stays cite-only).

## Unreleased — Learn inside the 3D brain: unified walkthrough, recall, progress, note pins

### Added
- **Unified in-brain walkthrough engine (`src/sensory-pathways.js`)** for both the 19 psychiatric circuits (`circuits.json` route hops + `circuits3d.json` colors/omissions) and the 11 sensory/integrative pathways (PPT "High-Tech Brain" dataset). Each station pins a numbered sticky note to its structure in 3D, flies the camera to the highlighted meshes (or to the schematic marker for VTA / raphe / locus coeruleus), and anchors a floating sticky-note card that follows orbit/zoom.
- **Sticky-card Resident depth:** full plain-language role, location, circuit pearl (best-matching clinical pearl per hop), hyper/hypo state effects, demarcation/psychiatry/evidence; Quick Rev keeps the one-sentence version. Notes are owned and the card clamps/flips to avoid the bottom dock and inspector drawer.
- **Active recall inside the brain:** Recall check hides answers in both the sticky note and active station sheet until Reveal answer; persists station-to-station and resets on pathway open/clear.
- **Persisted walkthrough progress & resume:** `pathwayProgress` / `lastPathwayKey` in the study-progress store (+ import/export), progress pills on dock strips and pins, auto-resume at first unvisited station, and per-pathway Reset progress.
- **Personal Resident Notes pinned inside the brain:** structure and circuit notes render as amber note pins (visible even with anatomy Labels off); clicking a note pin reopens the structure or circuit walkthrough. Resident note box explains the behaviour.
- **No dead ends:** structure entries opened from a station show a "Back to walkthrough / Next station" banner; circuit clinical sheets keep the active walkthrough pins/card with a return banner and offer "Walk this circuit in the brain (sticky notes)" plus Whole-circuit overlay. Pathways Guide 3D buttons now launch the walkthrough (also fixes `data-pg-3d` dataset key lookup).

### Changed
- Pathways dock circuit buttons launch the in-brain walkthrough instead of only static tubes; active circuit/sensory state, omitted-nuclei line and progress are unified in the dock. ESC, Reset Overlay and `btn-circuit-clear` clear walkthrough pins/card as well as the 3D overlay.
- Depth toggle refreshes the sticky card even when a structure or clinical sheet is open in the inspector.
- `src/viewer.js` gains `setNotePins`, `getCentroidForLabels`, `getStructureAnchorById`, and schematic-only highlight sets now move the camera to the marker.
- README rewritten for the unified in-brain learning loop.

## v2.0.0 — NeuroMap Brain 3D Feature & Dataset Upgrade (P1 → P6)

### Added
- **P1 — 437-Mesh 12-System Anatomy & Viewer**
  - Integrated Draco-compressed 437-mesh `brain.glb` + `manifest.json` + local `/vendor/draco/` decoders with graceful fallback to the 17-structure procedural brain (`procedural-fallback.json`).
  - Added collapsible left 12-system visibility tree with per-system opacity sliders, Solo, Show All, Hide All, and Reset.
  - Added real-time Sagittal / Coronal / Axial clipping planes with interior backface cut-cap shading and cut-ring indicator.
  - Added Lobe Color mode, Function Color mode, debounced keyboard-navigable live search (`/`), structure Isolate mode, TA2 hierarchy & decussation inspector, watermarked high-DPI PNG screenshot export, and shareable `#s=` / `#c=` / `#d=` deep-link URLs with camera state.
- **P2 — Animated 3D Psychiatric Circuits**
  - Added 7 psychiatric circuits driven by `circuits3d.json` with glowing `CatmullRomCurve3` tubes, `InstancedMesh` traveling pulses, play/pause, speed slider, and `prefers-reduced-motion` support.
  - Added transparent omitted-nuclei notices (VTA, Locus Coeruleus, Adrenal Cortex) and bi-directional Structure ↔ Circuit links.
- **P3 — Clinical Reference Layer**
  - Ported and merged Circuits (9 total), Transmitters (6), Syndromes (15), and Psychotropics (24) under `/public/data/clinical/` with search, cross-linked chips, Further Reading, and Synaptic Zoom schematic modal.
  - Enforced strict cite-only Ki policy (blocking unsourced Ki numbers in drug cards).
- **P4 — 11-Disorder Data-Driven Engine**
  - Ported all 11 disorders grouped by ICD-11 block with 9 tabs (Overview, Psychopathology, Neurocircuitry, Neurochemistry, Genetics, Treatment, Evidence, ≥15-item Quiz with Review Wrong / Retry Missed, and 6–10 step Guided Tours).
  - Added 5 3D Lenses with `exact` / `proxy` / `schematic` badges and resolved `sources.json` bibliography.
- **P5 — DNB Exam Revision & Learning Tools**
  - Added Dual-Depth toggle (`Resident` ↔ `Quick Rev`), Focus Mode (`F`), safe `localStorage` progress store, `?` keyboard-shortcuts modal, Exam-Revision Flashcard deck with High-Yield Starred filter, and Printable One-Page Summaries.
- **P6 — Compliance, Accessibility & Content Linting**
  - Added persistent educational disclaimer footer, About/Licences modal, ARIA live announcements, 375px mobile layout with 44px touch targets, and wired `npm run lint:content` (`validate-disorders.mjs --strict`) into `npm run build`.

### Changed
- Refactored monolithic inline `index.html` script into clean ES modules under `/src/` (`state.js`, `viewer.js`, `circuits.js`, `clinical.js`, `disorder.js`, `revision.js`, `app.js`, `styles/atlas.css`) while keeping Three.js externalized via CDN importmap.
- Migrated all legacy inline `STRUCTURES`, `PATHWAYS`, `SYNDROMES`, and `MEDICATIONS` records into runtime JSON files (documented in `MIGRATION_NOTES.md`).
