# NeuroAtlas — Task Plan: Whole-Medical-Knowledge Brain Structure Content

## 1. Project Analysis (current state)

**Repository:** `Raghavsuthar/neuroatlas` — "NeuroCircuitry Atlas", an interactive 3D brain / neurocircuitry / clinical psychopharmacology / disorder atlas for psychiatry residents (DNB/MD) and clinicians.

**Stack:** React 19 + TypeScript + Vite + Three.js (v0.160) + Tailwind CSS. Externalized Three.js via CDN importmap.

**Data architecture (source of truth = `/content/`, mirrored to `/public/data/content/`):**
- `content/markers.json` — schematic markers (VTA, dorsal raphe, locus coeruleus, medial raphe) for nuclei the 437-mesh atlas cannot resolve.
- `content/disorders/*.json` — 11 disorders (schizophrenia, MDD, bipolar I/II, GAD, panic, SAD, PTSD, OCD, ADHD, ASD) built on a strict claim-sourced schema (`content/schema/disorder.schema.json`), validated by `scripts/validate-disorders.mjs` and wired into `npm run build`.
- `content/index.json` — disorder registry.
- `content/registries/` — drugs, genes, receptors, treatments, sources.
- `public/data/brain-atlas/` — `brain.glb` (437 TA2-classified meshes, Z-Anatomy/BodyParts3D, CC BY-SA 4.0), `manifest.json`, `functions.json` (one-line function per atlas ID), `function-systems.json` (rule-based colour-by-function, 13 systems), `circuits3d.json` (7 psychiatric circuits), `procedural-fallback.json`.
- `public/data/clinical/` — circuits, transmitters, syndromes, drugs, space-map.
- 12 anatomical systems in the tree view; collapse/solo/opacity/clipping planes/3 lenses (circuit, pathology, chemistry, drug, gene).

**Key design constraints already in place (must be respected):**
- Every factual claim carries `evidence` level + `sourceIds` resolved in `sources.json` ("cite-only" policy).
- `atlasLabels` must match a label in `manifest.json` (or use a `markerId` for schematic nuclei).
- Precision badge: `exact` / `proxy` / `schematic`.
- Educational disclaimer: not a medical device / not a prescribing guide.
- `npm run build` runs `lint:content` (strict) before `vite build`.

**Gap identified:** There is NO per-brain-structure medical knowledge layer. `functions.json` gives only a one-line function per atlas ID. There is no anatomy, histology, development, blood supply, lesion/clinical correlation, or psychiatry content per structure. The user wants comprehensive medical knowledge (anatomy + physiology + psychiatry + whole medical knowledge) for each brain structure.

---

## 2. Goal

Add a detailed, cite-only, structured medical-knowledge layer for every brain structure in the 437-structure atlas, covering:
- **Anatomy:** location, boundaries, parts/subdivisions, cytoarchitecture/histology, development/embryology, relations.
- **Physiology:** function, circuitry/connections, neurotransmitters, blood supply, applied physiology.
- **Psychiatry:** disorder circuit role, symptom domains, relevant findings, treatment targets.
- **Clinical:** lesion signs, eponymous syndromes, imaging, relevant measurements.

Output must follow the existing cite-only pattern (evidence + sourceIds) and be machine-validatable.

---

## 3. Deliverables

| File | Purpose |
|------|---------|
| `PLAN.md` | This plan |
| `content/schema/structure.schema.json` | JSON Schema for one structure's medical content |
| `content/structures/index.json` | Registry of all structures grouped by the 12 atlas systems |
| `content/structures/systems/<system>.json` | Detailed per-structure content (anatomy/physiology/psychiatry/clinical) |
| `content/registries/sources.json` | Add new source references used by structure content |
| `public/data/content/...` | Mirrors of the above (runtime reads from here) |
| `src/structure-detail.js` (optional, later phase) | UI panel to surface structure details on click |

Coverage priority:
- **P1 (write now):** Limbic system, basal ganglia, thalamus/hypothalamus, cortex association/language/executive areas, brainstem monoamine nuclei (VTA/raphe/locus coeruleus as schematic markers), hippocampus, amygdala, cerebellum, corpus callosum, key white-matter tracts.
- **P2 (follow-up):** Remaining cortex gyri/sulci, cranial nerves, vasculature, sinuses, ventricles, meninges — write detailed entries for the named structures.

---

## 4. Execution Order

1. Write `content/schema/structure.schema.json`.
2. Add missing source IDs to `content/registries/sources.json`.
3. Write `content/structures/index.json` (full registry, 12 systems).
4. Write system content files, P1 systems first.
5. Mirror all new/changed files to `public/data/content/`.
6. Add a lightweight structure-detail surface (UI panel) if time permits.
7. Run `npm run lint:content` and `npm run build`.
8. Commit and push to `https://github.com/Raghavsuthar/neuroatlas.git`.

---

## 5. Notes / Risks

- 224 unique labels in `manifest.json` (449 nodes incl. left/right). Writing genuinely detailed content for every one is a large task; I will prioritize clinically/psychiatrically relevant structures and mark the rest with concise, sourced entries rather than omit them.
- Never fabricate Ki values, effect sizes, or doses; every claim needs a `sourceId`.
- Keep the educational disclaimer intact.
- Validate before build (schema + cross-file reference resolution).