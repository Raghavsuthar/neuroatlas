# Changelog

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
