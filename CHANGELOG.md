# Changelog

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
