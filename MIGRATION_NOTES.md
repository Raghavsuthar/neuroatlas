# Migration Notes — Legacy NeuroCircuitry Atlas → Runtime JSON

This document records the migration of legacy hard-coded JS objects (`STRUCTURES`, `PATHWAYS`, `SYNDROMES`, `MEDICATIONS`) from the original single-file `index.html` into runtime JSON files under `/public/data/`, merged by ID with the NeuroMap Brain 3D datasets without losing any existing entries.

## 1. Legacy 17-Structure Procedural Geometry (`STRUCTURES`)
- **Destination:** `/public/data/brain-atlas/procedural-fallback.json`
- **Role:** Used automatically if `/data/brain-atlas/models/brain.glb` fails to load (graceful fallback).
- **Primary Model:** Replaced at runtime by the 437-mesh Draco-compressed Z-Anatomy / BodyParts3D model (`/public/data/brain-atlas/models/brain.glb` + `manifest.json`).
- **Omitted Brainstem Nuclei Conflict:** Legacy procedural geometry placed synthetic spheres for `vta`, `raphe`, and `locus_coeruleus`. In the 437-mesh atlas, these nuclei are not individually segmented; per P2/P4 rules they are **never fabricated as segmented meshes** — instead they are listed under `omitted` in `circuits3d.json` or displayed via `/data/content/markers.json` with an explicit `schematic` precision badge.

## 2. Circuits / Pathways (`PATHWAYS` → `/public/data/clinical/circuits.json` + `circuits3d.json`)

| Legacy ID | NeuroMap Match / Action | Notes / Conflicts |
|---|---|---|
| `mesolimbic` | Merged into `mesolimbic_reward` | Covered in both `circuits.json` & `circuits3d.json` (VTA listed as omitted). |
| `mesocortical` | Merged into `mesocortical_dlpfc` | Covered in both `circuits.json` & `circuits3d.json` (VTA listed as omitted). |
| `nigrostriatal` | **Added** as `nigrostriatal_pathway` | Not present in NeuroMap 7-circuit set; added to `clinical/circuits.json` for EPS/parkinsonism reference. |
| `tuberoinfundibular` | **Added** as `tuberoinfundibular_pathway` | Not present in NeuroMap 7-circuit set; added to `clinical/circuits.json` for hyperprolactinemia reference. |
| `serotonergic` | Covered by `transmitters.json` (`serotonin`) + `frontolimbic_affect` / `amygdala_fear` | No data loss; full raphe projections preserved under Transmitters tab. |
| `noradrenergic` | Covered by `transmitters.json` (`norepinephrine`) + `amygdala_fear` | LC explicitly disclosed as omitted/schematic in 3D. |
| `cstc_ocd` | Merged into `cstc_ocd` | Exact ID match in `circuits.json` & `circuits3d.json`. |

## 3. Clinical Syndromes (`SYNDROMES` → `/public/data/clinical/syndromes.json`)

| Legacy ID | NeuroMap Match / Action | Notes / Conflicts |
|---|---|---|
| `schizophrenia` | Merged into `schizophrenia` (+ full disorder module) | Preserved; upgraded with ICD-11 `6A20`, DSM-5-TR `295.90`, 9 tabs, quiz & tour. |
| `mdd` | Merged into `mdd` (+ full disorder module) | Preserved; upgraded with ICD-11 `6A70/6A71` and full disorder engine. |
| `ocd` | Merged into `ocd` (+ full disorder module) | Preserved; upgraded with CSTC 3D circuit & full disorder engine. |
| `gad` | Merged into `gad` (+ full disorder module) | Preserved; upgraded with amygdala-prefrontal 3D lenses. |
| `parkinsonism` | **Added** as `parkinsonism` | Drug-induced parkinsonism / nigrostriatal D2 blockade syndrome not in NeuroMap's 14 syndromes; preserved in `clinical/syndromes.json` (ICD-11 `8A02.0`, qualitative text only). |

## 4. Psychotropic Medications (`MEDICATIONS` → `/public/data/clinical/drugs.json` + `/content/registries/drugs.json`)

| Legacy ID | NeuroMap Match / Action | Notes / Conflicts |
|---|---|---|
| `haloperidol` | Merged into `haloperidol` | Present in both clinical & cited registry. |
| `risperidone` | Merged into `risperidone` | Present in both clinical & cited registry. |
| `clozapine` | Merged into `clozapine` | Present in both clinical & cited registry. |
| `aripiprazole` | Merged into `aripiprazole` | Present in both clinical & cited registry. |
| `fluoxetine` | Merged into `fluoxetine` | Present in both clinical & cited registry. |
| `venlafaxine` | Merged into `venlafaxine` | Present in both clinical & cited registry. |
| `lithium` | Merged into `lithium` | Present in both clinical & cited registry. |
| `methylphenidate` | Merged into `methylphenidate` | Present in both clinical & cited registry. |
| `lorazepam` | **Added** as `lorazepam` | Not in NeuroMap 22-drug list; added to `clinical/drugs.json` (ATC `N05BA06`, qualitative GABA-A PAM profile, zero unsourced numeric Ki/doses). |
| `guanfacine` | **Added** as `guanfacine` | Not in NeuroMap 22-drug list; added to `clinical/drugs.json` (ATC `C02AC02`, qualitative α2A agonist profile for ADHD/PFC, zero unsourced numeric Ki/doses). |

## 5. Citation & Ki Policy Conflict Resolution
- **Conflict Identified:** NeuroMap's `public/clinical/drugs.json` contains raw numeric `kiNm` fields without a `kiSourceId`.
- **Resolution:** In `src/clinical.js`, numeric `kiNm` values are **strictly gated** on the presence of a verified `kiSourceId`. Where a drug is present in the cited registry (`/content/registries/drugs.json`), cited receptor actions and source-backed claims are displayed; otherwise qualitative affinity ratings are shown alongside `"Ki: Not available (unsourced)"`. Similarly, numeric dose ranges are only rendered when backed by a `sourceId`.
