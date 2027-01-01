import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { appState, announceSR, escHtml, setDeepHash, serializeCameraParam } from './state.js';

const ASSET_BASE = import.meta.env?.BASE_URL || '/';
const MODEL_URL = `${ASSET_BASE}data/brain-atlas/models/brain.glb`;
const MANIFEST_URL = `${ASSET_BASE}data/brain-atlas/models/manifest.json`;
const FUNCTIONS_URL = `${ASSET_BASE}data/brain-atlas/functions.json`;
const FUNC_SYS_URL = `${ASSET_BASE}data/brain-atlas/function-systems.json`;
const BROADMANN_URL = `${ASSET_BASE}data/brain-atlas/broadmann.json`;
const BROADMANN_MAP_URL = `${ASSET_BASE}data/brain-atlas/broadmann-mapping.json`;
const MARKERS_URL = `${ASSET_BASE}data/content/markers.json`;
const FALLBACK_URL = `${ASSET_BASE}data/brain-atlas/procedural-fallback.json`;
const DRACO_PATH = `${ASSET_BASE}vendor/draco/`;

export const CATEGORY_META = {
  cortex: { label: 'Cerebral Cortex', color: 0xb88979, roughness: 0.56, defaultOpacity: 0.88 },
  deep_grey: { label: 'Deep Nuclei', color: 0x0f766e, roughness: 0.42, defaultOpacity: 0.96 },
  diencephalon: { label: 'Diencephalon', color: 0x1d5b8a, roughness: 0.44, defaultOpacity: 0.96 },
  tracts: { label: 'White-Matter Tracts', color: 0x8d8274, roughness: 0.48, defaultOpacity: 0.92 },
  white_matter: { label: 'White Matter', color: 0xa69b8d, roughness: 0.52, defaultOpacity: 0.86 },
  ventricles: { label: 'Ventricles', color: 0x3b82b6, roughness: 0.25, defaultOpacity: 0.72 },
  brainstem: { label: 'Brainstem', color: 0xa8866c, roughness: 0.5, defaultOpacity: 0.95 },
  cerebellum: { label: 'Cerebellum', color: 0x9c7260, roughness: 0.58, defaultOpacity: 0.92 },
  arteries: { label: 'Circle of Willis / Arteries', color: 0xb9383c, roughness: 0.35, defaultOpacity: 0.92 },
  veins_sinuses: { label: 'Dural Sinuses / Veins', color: 0x2b5e9c, roughness: 0.38, defaultOpacity: 0.86 },
  meninges_dura: { label: 'Meninges / Dura', color: 0x857b70, roughness: 0.5, defaultOpacity: 0.28 },
  cranial_nerves: { label: 'Cranial Nerves', color: 0xc98f18, roughness: 0.4, defaultOpacity: 0.92 },
};

export const LOBE_COLORS = {
  'Frontal lobe': 0xd97941,
  'Parietal lobe': 0x4a90c9,
  'Temporal lobe': 0x2cb67d,
  'Occipital lobe': 0x9a6ac9,
  'Limbic lobe': 0xe0b341,
  Insula: 0x14b8a6,
};

export const BRODMANN_GROUP_COLORS = {
  motor: 0xcc4e32,
  premotor_fef: 0xd9891e,
  prefrontal: 0xdfbd3e,
  somatosensory: 0x2b8c6b,
  parietal: 0x3d76b8,
  visual: 0x6b4ea8,
  auditory: 0x2ea0bd,
  language: 0xc2467c,
  temporal: 0x6e993a,
  limbic: 0x8f5e3e,
  insular: 0x556b7d,
};

export const BRODMANN_GROUP_LABELS = {
  motor: 'Motor (BA 4, 6)',
  premotor_fef: 'Eye Fields (BA 8)',
  prefrontal: 'Prefrontal / Executive (BA 9–12, 46, 47)',
  somatosensory: 'Somatosensory & Taste (BA 1–3, 5, 43)',
  parietal: 'Parietal Association (BA 7)',
  visual: 'Visual (BA 17–19)',
  auditory: 'Auditory (BA 41, 42, 52)',
  language: 'Language (BA 22, 39, 40, 44, 45)',
  temporal: 'Temporal Association (BA 20, 21, 37, 38)',
  limbic: 'Limbic & Cingulate (BA 23–25, 27–36, 48)',
  insular: 'Insular & Transitional (BA 13–16, 26)',
};

function detectSoftwareGl() {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function foldText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function createBrainViewer({ mountEl, labelsLayerEl, onSelectStructure, onModelStatus, onHoverPreview }) {
  const isSoftwareGl = detectSoftwareGl();
  if (isSoftwareGl) document.body.classList.add('software-gl');
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
    });
  } catch {
    document.getElementById('webgl-fallback')?.classList.add('visible');
    throw new Error('WebGL renderer unavailable');
  }

  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.localClippingEnabled = true;
  mountEl.appendChild(renderer.domElement);

  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    document.getElementById('webgl-fallback')?.classList.add('visible');
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    document.getElementById('webgl-fallback')?.classList.remove('visible');
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xefe8da);
  scene.fog = new THREE.FogExp2(0xefe8da, 0.026);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.01, 100);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.065;
  controls.enablePan = true;
  controls.autoRotate = false;
  controls.autoRotateSpeed = 0.85;

  // Warm archival studio 3-point + hemisphere lighting rig
  scene.add(new THREE.HemisphereLight(0xfffaf0, 0x8f7d69, 1.05));
  const keyLight = new THREE.DirectionalLight(0xfff8ec, 1.3);
  keyLight.position.set(4.5, 5.5, 4.2);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x7ab8b0, 0.55);
  rimLight.position.set(-4.6, 2.4, -4.2);
  scene.add(rimLight);

  const fillLight = new THREE.DirectionalLight(0xf3e8d6, 0.65);
  fillLight.position.set(-2.5, -3.0, 3.0);
  scene.add(fillLight);

  // Live clipping plane shared across all materials
  const slicePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e9);

  // Scene hierarchy
  const modelRoot = new THREE.Group();
  const overlayGroup = new THREE.Group();
  const markerGroup = new THREE.Group();
  scene.add(modelRoot, overlayGroup, markerGroup);

  // Subtle solid cut-cap visual plane indicator when slicing
  const cutCapPlaneGeo = new THREE.RingGeometry(0.95, 1.0, 72);
  const cutCapPlaneMat = new THREE.MeshBasicMaterial({
    color: 0x0f766e,
    transparent: true,
    opacity: 0.32,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const cutCapRing = new THREE.Mesh(cutCapPlaneGeo, cutCapPlaneMat);
  cutCapRing.visible = false;
  scene.add(cutCapRing);

  // Data registries
  let manifest = null;
  let functionsMap = {};
  let funcSystems = null;
  let broadmannData = null;
  let broadmannById = new Map();
  let broadmannMapping = null;
  let markerDefs = [];
  let anatomyMeshes = [];
  let searchEntries = [];
  let isProceduralFallback = false;
  let modelCenter = new THREE.Vector3(0, 0, 0);
  let modelSize = 3.2;
  let sliceBounds = { x: [-1.5, 1.5], y: [-1.5, 1.5], z: [-1.8, 1.8] };
  let homePos = new THREE.Vector3(3.6, 1.1, 2.9);
  let homeTarget = new THREE.Vector3(0, 0, 0);

  // Viewer mode state
  const systemState = {}; // catId -> { visible: true, opacity: number }
  for (const [k, meta] of Object.entries(CATEGORY_META)) {
    systemState[k] = { visible: k !== 'meninges_dura', opacity: meta.defaultOpacity };
  }

  let hemisphereMode = 'both';
  let lobeColorMode = false;
  let funcColorMode = false;
  let broadmannColorMode = false;
  let labelsVisible = false;
  let explodeTarget = 0;
  let explodeCurrent = 0;
  let sliceMode = 'off'; // 'off' | 'x' | 'z' | 'y'
  let sliceT = 0.5;
  let selectedMesh = null;
  let hoveredMesh = null;
  let pickingEnabled = true; // Scale Lab disables atlas picking while active
  let loopPaused = false; // Scale Lab VR drives its own XR animation loop
  let isolatedSet = null; // Set<Mesh> or null
  let highlightMap = new Map(); // Mesh -> { colorHex, emissiveHex, opacity }
  let ghostOpacity = 0.08;
  let circuitFocusSet = null; // Set<Mesh> or null
  let camTransition = null;
  let tickHooks = [];

  // Shared PBR material caches
  const baseMats = new Map();
  const lobeMats = new Map();
  const funcMats = new Map();
  const broadmannMats = new Map();
  const backCapMats = new Map();
  const dynamicMats = new Set();

  function makeTissueMaterial(hexColor, roughness = 0.5, opacity = 1, isPhysical = false) {
    const opts = {
      color: hexColor,
      roughness,
      metalness: 0.04,
      transparent: opacity < 0.99,
      opacity,
      depthWrite: opacity >= 0.45,
      side: THREE.DoubleSide,
      clippingPlanes: [slicePlane],
      clipShadows: true,
    };
    const mat = isPhysical
      ? new THREE.MeshPhysicalMaterial({ ...opts, clearcoat: 0.16, clearcoatRoughness: 0.42 })
      : new THREE.MeshStandardMaterial(opts);

    // Solid cut-cap shading on clipped interior backfaces
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `
        if (!gl_FrontFacing) {
          gl_FragColor.rgb = mix(gl_FragColor.rgb * 0.52, vec3(0.32, 0.27, 0.22), 0.38);
        }
        #include <dithering_fragment>
        `,
      );
    };
    return mat;
  }

  function getBaseMat(cat) {
    if (!baseMats.has(cat)) {
      const meta = CATEGORY_META[cat] || { color: 0x94a3b8, roughness: 0.5, defaultOpacity: 0.9 };
      const st = systemState[cat] || { opacity: meta.defaultOpacity };
      baseMats.set(cat, makeTissueMaterial(meta.color, meta.roughness, st.opacity, cat === 'cortex' || cat === 'meninges_dura'));
    }
    return baseMats.get(cat);
  }

  function getLobeMat(region) {
    const key = region;
    if (!lobeMats.has(key)) {
      const op = systemState.cortex ? systemState.cortex.opacity : 0.88;
      lobeMats.set(key, makeTissueMaterial(LOBE_COLORS[region] || 0x94a3b8, 0.5, op, true));
    }
    return lobeMats.get(key);
  }

  function getFuncMat(sysId) {
    if (!funcMats.has(sysId)) {
      const found = (funcSystems?.systems || []).find((s) => s.id === sysId);
      const col = found ? new THREE.Color(found.color).getHex() : 0x64748b;
      funcMats.set(sysId, makeTissueMaterial(col, 0.48, 0.92, false));
    }
    return funcMats.get(sysId);
  }

  function getBroadmannMat(group) {
    if (!broadmannMats.has(group)) {
      const col = BRODMANN_GROUP_COLORS[group] || 0x8a7f6d;
      const op = systemState.cortex ? systemState.cortex.opacity : 0.88;
      broadmannMats.set(group, makeTissueMaterial(col, 0.48, op, true));
    }
    return broadmannMats.get(group);
  }

  const selectMat = makeTissueMaterial(0xb45309, 0.3, 1.0, false);
  selectMat.emissive = new THREE.Color(0x92400e);
  selectMat.emissiveIntensity = 0.42;

  const hoverMat = makeTissueMaterial(0x0f766e, 0.32, 1.0, false);
  hoverMat.emissive = new THREE.Color(0x0c5953);
  hoverMat.emissiveIntensity = 0.35;

  const ghostMat = new THREE.MeshPhysicalMaterial({
    color: 0x9c8e7c,
    roughness: 0.52,
    metalness: 0.02,
    transparent: true,
    opacity: 0.11,
    depthWrite: false,
    side: THREE.DoubleSide,
    clippingPlanes: [slicePlane],
  });

  function resolveFunctionSystem(anat) {
    if (!funcSystems) return null;
    const inScope = new Set(funcSystems.appliesToCategories || []);
    if (!inScope.has(anat.cat)) return null;
    if (anat.inManifest === false) return 'other';
    const override = funcSystems.categoryOverrides || {};
    if (override[anat.cat]) return override[anat.cat];
    const hay = `${anat.label} ${functionsMap[String(anat.id)] || ''}`.toLowerCase();
    for (const r of funcSystems.rules || []) {
      if ((r.any || []).some((p) => hay.includes(p.toLowerCase()))) return r.system;
    }
    return 'other';
  }

  function getCustomHighlightMat(colorHex) {
    const key = String(colorHex);
    if (!backCapMats.has(key)) {
      const col = new THREE.Color(colorHex);
      const m = makeTissueMaterial(col.getHex(), 0.32, 0.98, false);
      m.emissive = col.clone().multiplyScalar(0.55);
      m.emissiveIntensity = 0.72;
      backCapMats.set(key, m);
    }
    return backCapMats.get(key);
  }

  function refreshMaterialsAndVisibility() {
    ghostMat.opacity = ghostOpacity;

    // Sync base material opacities from systemState
    for (const [cat, mat] of baseMats.entries()) {
      const op = systemState[cat]?.opacity ?? 0.9;
      mat.opacity = op;
      mat.transparent = op < 0.99;
      mat.depthWrite = op >= 0.45;
    }
    for (const mat of lobeMats.values()) {
      const op = systemState.cortex?.opacity ?? 0.88;
      mat.opacity = op;
      mat.transparent = op < 0.99;
      mat.depthWrite = op >= 0.45;
    }

    const focusActive = appState.focusMode && (selectedMesh || circuitFocusSet || highlightMap.size > 0);

    for (const mesh of anatomyMeshes) {
      const anat = mesh.userData.anat;
      const sys = systemState[anat.cat] || { visible: true, opacity: 0.9 };

      // Hemisphere filter
      let hemiOk = true;
      if (hemisphereMode === 'left') hemiOk = anat.side !== 'right';
      else if (hemisphereMode === 'right') hemiOk = anat.side !== 'left';

      let visible = sys.visible && hemiOk;
      if (isolatedSet) visible = visible && isolatedSet.has(mesh);

      // Circuit/highlight members stay visible even if their category was dimmed
      const isHighlighted = highlightMap.has(mesh);
      const isCircuitMember = circuitFocusSet && circuitFocusSet.has(mesh);
      if ((isHighlighted || isCircuitMember) && hemiOk && !isolatedSet) {
        visible = true;
      }

      mesh.visible = visible;
      if (!visible) continue;

      if (mesh === selectedMesh) {
        mesh.material = selectMat;
        mesh.renderOrder = 8;
      } else if (mesh === hoveredMesh) {
        mesh.material = hoverMat;
        mesh.renderOrder = 7;
      } else if (isHighlighted) {
        const hl = highlightMap.get(mesh);
        mesh.material = getCustomHighlightMat(hl.colorHex || '#14b8a6');
        mesh.renderOrder = 6;
      } else if (circuitFocusSet) {
        mesh.material = isCircuitMember ? getCustomHighlightMat('#14b8a6') : ghostMat;
        mesh.renderOrder = isCircuitMember ? 6 : 1;
      } else if (focusActive) {
        mesh.material = ghostMat;
        mesh.renderOrder = 1;
      } else if (funcColorMode && anat.funcSystem) {
        mesh.material = getFuncMat(anat.funcSystem);
        mesh.renderOrder = 3;
      } else if (broadmannColorMode && anat.broadmann?.primary) {
        const baArea = broadmannById.get(anat.broadmann.primary);
        const grp = baArea?.group;
        if (grp && BRODMANN_GROUP_COLORS[grp]) {
          mesh.material = getBroadmannMat(grp);
          mesh.renderOrder = 4;
        } else {
          mesh.material = getBaseMat(anat.cat);
          mesh.renderOrder = anat.cat === 'cortex' || anat.cat === 'meninges_dura' ? 5 : 3;
        }
      } else if (lobeColorMode && anat.cat === 'cortex' && LOBE_COLORS[anat.region]) {
        mesh.material = getLobeMat(anat.region);
        mesh.renderOrder = 4;
      } else {
        mesh.material = getBaseMat(anat.cat);
        mesh.renderOrder = anat.cat === 'cortex' || anat.cat === 'meninges_dura' ? 5 : 3;
      }
    }
  }

  function applySlicePlane() {
    if (sliceMode === 'off') {
      slicePlane.normal.set(0, 1, 0);
      slicePlane.constant = 1e9;
      cutCapRing.visible = false;
      return;
    }

    const normals = {
      x: new THREE.Vector3(1, 0, 0),
      y: new THREE.Vector3(0, 1, 0),
      z: new THREE.Vector3(0, 0, 1),
    };
    const [lo, hi] = sliceBounds[sliceMode];
    const pad = (hi - lo) * 0.02;
    const coord = hi + pad - sliceT * (hi - lo + pad * 2);
    slicePlane.normal.copy(normals[sliceMode]);
    slicePlane.constant = -coord;

    // Position subtle reference cut-ring at active slice coordinate
    cutCapRing.visible = true;
    const radius = modelSize * 0.44;
    cutCapRing.scale.setScalar(radius);
    cutCapRing.position.copy(modelCenter);
    cutCapRing.rotation.set(0, 0, 0);
    if (sliceMode === 'x') {
      cutCapRing.position.x = coord;
      cutCapRing.rotation.y = Math.PI / 2;
    } else if (sliceMode === 'y') {
      cutCapRing.position.y = coord;
      cutCapRing.rotation.x = Math.PI / 2;
    } else {
      cutCapRing.position.z = coord;
    }
  }

  function frameModel(rootObj) {
    const bbox = new THREE.Box3().setFromObject(rootObj);
    const center = bbox.getCenter(new THREE.Vector3());
    const size = bbox.getSize(new THREE.Vector3()).length() || 3.2;

    modelCenter.copy(center);
    modelSize = size;
    sliceBounds = {
      x: [bbox.min.x, bbox.max.x],
      y: [bbox.min.y, bbox.max.y],
      z: [bbox.min.z, bbox.max.z],
    };

    const dir = new THREE.Vector3(0.58, 0.28, 0.92).normalize();
    homeTarget.copy(center);
    homePos.copy(center).addScaledVector(dir, size * 1.32);

    camera.position.copy(homePos);
    controls.target.copy(homeTarget);
    camera.near = Math.max(0.001, size / 800);
    camera.far = size * 80;
    controls.minDistance = size * 0.35;
    controls.maxDistance = size * 4.2;
    camera.updateProjectionMatrix();
    controls.update();

    // Store per-mesh base positions and radial direction for smooth Explode spread
    const meshBox = new THREE.Box3();
    const meshCenter = new THREE.Vector3();
    for (const m of anatomyMeshes) {
      meshBox.setFromObject(m);
      meshBox.getCenter(meshCenter);
      m.userData.basePos = m.position.clone();
      m.userData.worldCenter = meshCenter.clone();
      m.userData.explodeDir = meshCenter.clone().sub(center);
      if (m.userData.explodeDir.lengthSq() < 1e-6) {
        m.userData.explodeDir.set(0, 0.1, 0);
      }
      m.userData.explodeDir.normalize();
    }
  }

  /* =======================================================================
     PROCEDURAL FALLBACK BRAIN (ONLY USED IF brain.glb FAILS TO LOAD)
     ======================================================================= */

  async function buildProceduralFallback() {
    isProceduralFallback = true;
    modelRoot.clear();
    anatomyMeshes = [];
    searchEntries = [];

    let data = { structures: [] };
    try {
      const r = await fetch(FALLBACK_URL);
      if (r.ok) data = await r.json();
    } catch {
      /* fallback empty */
    }

    // Translucent procedural hemispheres
    for (const side of [-1, 1]) {
      const geo = new THREE.SphereGeometry(1, 48, 36);
      const pos = geo.attributes.position;
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        let x = v.x * 0.72;
        let y = v.y * 1.02;
        let z = v.z * 1.52;
        const medial = side > 0 ? -v.x : v.x;
        if (medial > 0) x *= 1 - 0.74 * Math.pow(medial, 1.3);
        const fold = (1 - Math.abs(Math.sin(x * 7 + z * 5) * Math.cos(y * 7))) * 0.032;
        x += side * 0.6 + (v.x * fold);
        y += 0.2 + (v.y * fold);
        z += v.z * fold;
        pos.setXYZ(i, x, y, z);
      }
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, getBaseMat('cortex'));
      const sideStr = side < 0 ? 'left' : 'right';
      mesh.userData.anat = {
        id: side < 0 ? 'cortex_left' : 'cortex_right',
        label: side < 0 ? 'Left cerebral hemisphere' : 'Right cerebral hemisphere',
        cat: 'cortex',
        side: sideStr,
        region: 'Frontal lobe',
        ta2: ['Brain', 'Cerebrum', 'Telencephalon'],
        summary: 'Procedural translucent cortical shell fallback.',
        inManifest: true,
        broadmann: null,
      };
      modelRoot.add(mesh);
      anatomyMeshes.push(mesh);
    }

    // Add 17 procedural structures
    for (const s of data.structures || []) {
      const sides = s.bilateral ? [-1, 1] : [0];
      for (const sd of sides) {
        const geo = new THREE.SphereGeometry(1, 20, 16);
        geo.scale(s.scale[0] || 0.14, s.scale[1] || 0.14, s.scale[2] || 0.14);
        const mesh = new THREE.Mesh(geo, getBaseMat(s.category || 'deep_grey'));
        mesh.position.set((sd || 1) * s.pos[0], s.pos[1], s.pos[2]);
        const sideLabel = sd < 0 ? 'left' : sd > 0 ? 'right' : 'midline';
        const anat = {
          id: sd === 0 ? s.id : `${s.id}_${sd < 0 ? 'l' : 'r'}`,
          label: s.name,
          abbr: s.abbr,
          cat: s.category || 'deep_grey',
          side: sideLabel,
          region: s.region || '',
          ta2: ['Brain', s.region || 'Subcortical'],
          summary: s.summary,
          inManifest: true,
        };
        mesh.userData.anat = anat;
        modelRoot.add(mesh);
        anatomyMeshes.push(mesh);
      }
    }

    rebuildSearchIndex();
    // Make cortex translucent by default in procedural fallback so internal nuclei shine through
    systemState.cortex.opacity = 0.18;
    frameModel(modelRoot);
    refreshMaterialsAndVisibility();
    onModelStatus?.({
      mode: 'procedural',
      label: 'Procedural Fallback (17 nuclei)',
      count: anatomyMeshes.length,
      categories: manifest?.categories || null,
    });
  }

  function rebuildSearchIndex() {
    searchEntries = anatomyMeshes.map((mesh) => {
      const a = mesh.userData.anat;
      const catLabel = (CATEGORY_META[a.cat] || {}).label || a.cat;
      let baText = '';
      let baPrimary = null;
      let baAllIds = [];
      if (a.broadmann) {
        const ids = [a.broadmann.primary, ...(a.broadmann.also || [])].filter(Boolean);
        baAllIds = ids.map((id) => String(id).toLowerCase());
        if (a.broadmann.primary) baPrimary = String(a.broadmann.primary).toLowerCase();
        baText = ids
          .map((id) => {
            const area = broadmannById.get(id);
            const num = area ? area.number : String(id).replace(/^BA/i, '');
            return `${id} ba ${num} brodmann ${num} area ${num} ${area?.name || ''}`;
          })
          .join(' ');
      }
      return {
        mesh,
        id: String(a.id),
        label: a.label,
        side: a.side,
        cat: a.cat,
        catLabel,
        region: a.region || '',
        baPrimary,
        baAllIds,
        labelFold: foldText(a.label),
        hayFold: foldText(`${a.label} ${a.abbr || ''} ${a.region || ''} ${a.parent || ''} ${catLabel} ${a.side || ''} ${baText}`),
      };
    });
  }

  /* =======================================================================
     LOAD 437-STRUCTURE DRACO GLB + MANIFEST + FUNCTIONS + MARKERS
     ======================================================================= */

  async function loadPrimaryAtlas(onProgress) {
    const [mRes, fRes, fsRes, mkRes, baRes, bamRes] = await Promise.allSettled([
      fetch(MANIFEST_URL).then((r) => (r.ok ? r.json() : null)),
      fetch(FUNCTIONS_URL).then((r) => (r.ok ? r.json() : {})),
      fetch(FUNC_SYS_URL).then((r) => (r.ok ? r.json() : null)),
      fetch(MARKERS_URL).then((r) => (r.ok ? r.json() : { markers: [] })),
      fetch(BROADMANN_URL).then((r) => (r.ok ? r.json() : null)),
      fetch(BROADMANN_MAP_URL).then((r) => (r.ok ? r.json() : null)),
    ]);

    manifest = mRes.status === 'fulfilled' ? mRes.value : null;
    functionsMap = fRes.status === 'fulfilled' && fRes.value ? fRes.value : {};
    funcSystems = fsRes.status === 'fulfilled' ? fsRes.value : null;
    markerDefs = mkRes.status === 'fulfilled' && mkRes.value ? mkRes.value.markers || [] : [];

    broadmannData = baRes.status === 'fulfilled' && baRes.value ? baRes.value : null;
    broadmannMapping = bamRes.status === 'fulfilled' && bamRes.value ? bamRes.value : null;
    broadmannById = new Map();
    if (broadmannData?.areas) {
      for (const area of broadmannData.areas) broadmannById.set(area.id, area);
    } else {
      console.warn('Brodmann data (broadmann.json) unavailable — Brodmann mode degraded silently.');
    }
    if (!broadmannMapping?.meshIdToAreas) {
      console.warn('Brodmann mapping (broadmann-mapping.json) unavailable — Brodmann mode degraded silently.');
    }

    const manifestById = new Map();
    if (manifest?.nodes) {
      for (const n of manifest.nodes) manifestById.set(n.id, n);
    }

    onProgress?.(22, 'Loading Draco 437-structure brain model…');

    const manager = new THREE.LoadingManager();
    const draco = new DRACOLoader(manager);
    draco.setDecoderPath(DRACO_PATH);
    const loader = new GLTFLoader(manager);
    loader.setDRACOLoader(draco);

    try {
      const gltf = await new Promise((resolve, reject) => {
        loader.load(
          MODEL_URL,
          resolve,
          (xhr) => {
            if (xhr.total > 0) {
              const pct = 22 + Math.round((xhr.loaded / xhr.total) * 68);
              onProgress?.(Math.min(92, pct), `Decoding 3D anatomy (${Math.round((xhr.loaded / xhr.total) * 100)}%)…`);
            }
          },
          reject,
        );
      });

      isProceduralFallback = false;
      modelRoot.clear();
      anatomyMeshes = [];

      const sceneObj = gltf.scene;
      sceneObj.traverse((obj) => {
        if (!obj.isMesh) return;
        let cur = obj;
        let extra = null;
        while (cur) {
          if (cur.userData && cur.userData.bx_id !== undefined) {
            extra = cur.userData;
            break;
          }
          cur = cur.parent;
        }

        const id = extra ? extra.bx_id : obj.name;
        const rec = extra ? manifestById.get(extra.bx_id) : null;
        const cat = (extra && extra.bx_cat) || (rec && rec.category) || 'cortex';
        const anat = {
          id,
          label: (extra && extra.bx_label) || (rec && rec.label) || obj.name || 'Unnamed structure',
          side: (extra && extra.bx_side) || (rec && rec.side) || '',
          cat,
          region: (extra && extra.bx_region) || (rec && rec.region) || '',
          parent: (extra && extra.bx_parent) || (rec && rec.parent) || '',
          decussation: (extra && extra.bx_decussation) || (rec && rec.decussation) || '',
          ta2: (rec && rec.ta2) || [],
          source: (extra && extra.bx_source) || (rec && rec.source) || 'Z-Anatomy / BodyParts3D',
          inManifest: Boolean(rec),
        };
        anat.funcSystem = resolveFunctionSystem(anat);
        anat.summary = functionsMap[String(id)] || null;
        anat.broadmann = cat === 'cortex' ? broadmannMapping?.meshIdToAreas?.[String(id)] || null : null;

        obj.material = getBaseMat(cat);
        obj.userData.anat = anat;
        anatomyMeshes.push(obj);
      });

      modelRoot.add(sceneObj);
      rebuildSearchIndex();
      frameModel(modelRoot);
      refreshMaterialsAndVisibility();
      draco.dispose();

      onProgress?.(100, 'Ready');
      onModelStatus?.({
        mode: 'glb',
        label: `Z-Anatomy 437-Mesh Atlas`,
        count: manifest?.nodes?.length || anatomyMeshes.length,
        categories: manifest?.categories || null,
      });
    } catch (err) {
      console.warn('Primary Draco brain.glb failed, switching to procedural fallback:', err);
      draco.dispose();
      onProgress?.(85, 'Loading procedural fallback brain…');
      await buildProceduralFallback();
      onProgress?.(100, 'Ready (Fallback)');
    }
  }

  async function loadCustomGlbBuffer(arrayBuffer, filename) {
    const draco = new DRACOLoader();
    draco.setDecoderPath(DRACO_PATH);
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);

    return new Promise((resolve, reject) => {
      loader.parse(
        arrayBuffer,
        '',
        (gltf) => {
          isProceduralFallback = false;
          modelRoot.clear();
          anatomyMeshes = [];
          let idx = 0;
          gltf.scene.traverse((obj) => {
            if (!obj.isMesh) return;
            idx += 1;
            const label = obj.name || `Mesh ${idx}`;
            const lower = label.toLowerCase();
            const side = lower.includes('.l') || lower.includes('left') ? 'left' : lower.includes('.r') || lower.includes('right') ? 'right' : '';
            const anat = {
              id: `custom_${idx}`,
              label,
              side,
              cat: 'cortex',
              region: '',
              ta2: ['Custom GLB'],
              source: filename,
              inManifest: false,
              summary: null,
            };
            obj.material = getBaseMat('cortex');
            obj.userData.anat = anat;
            anatomyMeshes.push(obj);
          });
          modelRoot.add(gltf.scene);
          rebuildSearchIndex();
          frameModel(modelRoot);
          refreshMaterialsAndVisibility();
          draco.dispose();
          onModelStatus?.({ mode: 'custom', label: filename, count: anatomyMeshes.length, categories: null });
          resolve();
        },
        (e) => {
          draco.dispose();
          reject(e);
        },
      );
    });
  }

  /* =======================================================================
     SCHEMATIC MARKERS (FROM content/markers.json)
     ======================================================================= */

  const markerScreenItems = [];

  function clearSchematicMarkers() {
    while (markerGroup.children.length) {
      const obj = markerGroup.children.pop();
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) obj.material.dispose();
    }
    markerScreenItems.length = 0;
    rebuildLabelsDom();
  }

  function resolveMarkerPosition(markerDef) {
    const anchorMeshes = findMeshesByLabels([markerDef.anchorAtlasLabel]);
    if (!anchorMeshes.length) return modelCenter.clone();
    const box = new THREE.Box3();
    for (const m of anchorMeshes) box.expandByObject(m);
    const pt = box.getCenter(new THREE.Vector3());
    const off = markerDef.offset || [0, 0, 0];
    pt.x += off[0];
    pt.y += off[1];
    pt.z += off[2];
    return pt;
  }

  function showSchematicMarkers(markerIds = [], colorHex = '#fb7185') {
    clearSchematicMarkers();
    if (!markerIds.length) return [];

    const shown = [];
    const radius = Math.max(0.005, modelSize * 0.022);
    for (const mid of markerIds) {
      const def = markerDefs.find((m) => m.id === mid);
      if (!def) continue;
      const pos = resolveMarkerPosition(def);
      const geo = new THREE.OctahedronGeometry(radius, 1);
      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: 0.8,
        roughness: 0.25,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      mesh.userData.markerId = def.id;
      mesh.userData.markerLabel = def.label;
      mesh.renderOrder = 10;
      markerGroup.add(mesh);
      markerScreenItems.push({ id: def.id, label: def.label, pos, note: def.note });
      shown.push(def);
    }
    rebuildLabelsDom();
    return shown;
  }

  /* =======================================================================
     MESH LOOKUP & HIGHLIGHTING API (FOR CIRCUITS, CLINICAL, DISORDER LENSES)
     ======================================================================= */

  function findMeshesByLabels(labels = []) {
    if (!labels || !labels.length) return [];
    const wanted = labels.map((l) => l.toLowerCase());
    return anatomyMeshes.filter((m) => {
      const lbl = (m.userData.anat.label || '').toLowerCase();
      return wanted.some((w) => lbl === w || lbl.includes(w));
    });
  }

  function getCentroidForLabels(labels = [], markerId = null) {
    if (markerId) {
      const def = markerDefs.find((m) => m.id === markerId);
      if (def) return resolveMarkerPosition(def);
    }
    const meshes = findMeshesByLabels(labels);
    if (!meshes.length) return null;
    const box = new THREE.Box3();
    for (const m of meshes) box.expandByObject(m);
    return box.getCenter(new THREE.Vector3());
  }

  function getStructureAnchorById(id) {
    const mesh = anatomyMeshes.find((m) => String(m.userData.anat?.id) === String(id));
    if (!mesh) return null;
    if (mesh.userData.worldCenter) return mesh.userData.worldCenter.clone();
    const box = new THREE.Box3().setFromObject(mesh);
    return box.getCenter(new THREE.Vector3());
  }

  function applyHighlightSet({ labels = [], colorHex = '#14b8a6', markerIds = [], focus = true, ghost = 0.09, fly = true } = {}) {
    highlightMap.clear();
    const matched = findMeshesByLabels(labels);
    for (const m of matched) {
      highlightMap.set(m, { colorHex });
    }
    ghostOpacity = ghost;
    circuitFocusSet = focus && matched.length ? new Set(matched) : null;
    const shownMarkers = showSchematicMarkers(markerIds, '#fb7185');
    refreshMaterialsAndVisibility();

    if (matched.length && fly) {
      const box = new THREE.Box3();
      for (const m of matched) box.expandByObject(m);
      const center = box.getCenter(new THREE.Vector3());
      const dist = Math.max(modelSize * 0.85, box.getSize(new THREE.Vector3()).length() * 2.1);
      const dir = camera.position.clone().sub(controls.target).normalize();
      if (dir.lengthSq() < 0.01) dir.set(0.5, 0.25, 0.85).normalize();
      flyCameraTo(center.clone().addScaledVector(dir, dist), center);
    } else if (shownMarkers.length && fly) {
      // Schematic-only station (e.g. VTA / raphe / locus coeruleus): arrive at the
      // marker itself rather than leaving the camera at the whole-brain view.
      const center = resolveMarkerPosition(shownMarkers[0]).clone();
      const dist = Math.max(modelSize * 0.85, modelSize * 0.42);
      const dir = camera.position.clone().sub(controls.target).normalize();
      if (dir.lengthSq() < 0.01) dir.set(0.5, 0.25, 0.85).normalize();
      flyCameraTo(center.clone().addScaledVector(dir, dist), center);
    }
    return { matchedCount: matched.length, markers: shownMarkers };
  }

  function clearHighlights() {
    highlightMap.clear();
    circuitFocusSet = null;
    isolatedSet = null;
    clearSchematicMarkers();
    refreshMaterialsAndVisibility();
  }

  /* =======================================================================
     CAMERA PRESETS, FLY-TO, AND SCREENSHOT EXPORT
     ======================================================================= */

  function flyCameraTo(posVec, targetVec) {
    camTransition = {
      pos: posVec instanceof THREE.Vector3 ? posVec.clone() : new THREE.Vector3(...posVec),
      target: targetVec instanceof THREE.Vector3 ? targetVec.clone() : new THREE.Vector3(...targetVec),
    };
  }

  function setCameraPreset(presetName) {
    const dirs = {
      lateral: [1, 0.1, 0.08],
      medial: [-1, 0.1, 0.08],
      dorsal: [0, 1, 0.06],
      anterior: [0.05, 0.12, 1],
      posterior: [-0.45, 0.28, -0.9],
      front: [0.05, 0.12, 1],
      side: [1, 0.12, 0.08],
      top: [0, 1, 0.08],
      home: [0.58, 0.28, 0.92],
      reset: [0.58, 0.28, 0.92],
    };
    const v = new THREE.Vector3(...(dirs[presetName] || dirs.reset)).normalize();
    flyCameraTo(modelCenter.clone().addScaledVector(v, modelSize * 1.32), modelCenter);
  }

  function focusOnMesh(mesh) {
    if (!mesh) return;
    const box = new THREE.Box3().setFromObject(mesh);
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(modelSize * 0.42, box.getSize(new THREE.Vector3()).length() * 2.4);
    const dir = camera.position.clone().sub(controls.target).normalize();
    if (dir.lengthSq() < 0.01) dir.set(0.55, 0.3, 0.85).normalize();
    flyCameraTo(center.clone().addScaledVector(dir, radius), center);
  }

  function getCameraState() {
    return {
      pos: [camera.position.x, camera.position.y, camera.position.z],
      tgt: [controls.target.x, controls.target.y, controls.target.z],
    };
  }

  function restoreCamera(cam) {
    if (!cam || !cam.pos || !cam.tgt) return;
    flyCameraTo(cam.pos, cam.tgt);
  }

  function captureScreenshot() {
    // Synchronous render right before reading WebGL buffer
    renderer.render(scene, camera);
    const srcCanvas = renderer.domElement;
    const out = document.createElement('canvas');
    out.width = srcCanvas.width;
    out.height = srcCanvas.height;
    const ctx = out.getContext('2d');
    ctx.drawImage(srcCanvas, 0, 0);

    // Attribution watermark strip
    const scale = Math.max(1, out.width / 1280);
    const pad = Math.round(14 * scale);
    const fontSize = Math.round(13 * scale);
    ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
    const wm = 'NeuroCircuitry Atlas · 3D Anatomy: Z-Anatomy / BodyParts3D (CC BY-SA 4.0) · Educational Reference Only';
    const tw = ctx.measureText(wm).width;
    const bx = out.width - tw - pad * 2.4;
    const by = out.height - fontSize - pad * 2.2;
    ctx.fillStyle = 'rgba(252, 249, 243, 0.9)';
    ctx.fillRect(bx, by, tw + pad * 1.6, fontSize + pad * 1.2);
    ctx.strokeStyle = 'rgba(120, 99, 75, 0.3)';
    ctx.strokeRect(bx, by, tw + pad * 1.6, fontSize + pad * 1.2);
    ctx.fillStyle = '#2b241d';
    ctx.textBaseline = 'top';
    ctx.fillText(wm, bx + pad * 0.8, by + pad * 0.55);

    const link = document.createElement('a');
    link.download = `neurocircuitry-atlas-${Date.now()}.png`;
    link.href = out.toDataURL('image/png');
    link.click();
    announceSR('Saved high-DPI PNG screenshot.');
  }

  /* =======================================================================
     RAYCASTING, HOVER TOOLTIP & PROJECTED LABELS
     ======================================================================= */

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const tooltipEl = document.getElementById('hover-tooltip');
  const tooltipNameEl = document.getElementById('tooltip-name');
  const tooltipMetaEl = document.getElementById('tooltip-meta');

  let downPos = { x: 0, y: 0 };
  let lastHoverMs = 0;

  controls.addEventListener('start', () => {
    camTransition = null;
  });

  function pickAt(clientX, clientY) {
    if (!pickingEnabled) return null;
    const rect = renderer.domElement.getBoundingClientRect();
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);
    const candidates = anatomyMeshes.filter((m) => m.visible);
    const hits = raycaster.intersectObjects(candidates, false);
    if (!hits.length) return null;

    // Respect clipping plane: skip hit points on clipped-away side
    for (const hit of hits) {
      if (sliceMode !== 'off' && slicePlane.distanceToPoint(hit.point) < -1e-4) continue;
      return hit.object;
    }
    return null;
  }

  renderer.domElement.addEventListener('pointerdown', (e) => {
    downPos.x = e.clientX;
    downPos.y = e.clientY;
  });

  renderer.domElement.addEventListener('pointerup', (e) => {
    if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
    const hit = pickAt(e.clientX, e.clientY);
    if (hit) {
      selectMesh(hit, { focus: false, pushHash: true });
    }
  });

  renderer.domElement.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const now = performance.now();
    if (now - lastHoverMs < 36) return;
    lastHoverMs = now;

    const hit = pickAt(e.clientX, e.clientY);
    if (hit !== hoveredMesh) {
      hoveredMesh = hit;
      renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
      refreshMaterialsAndVisibility();
    }

    if (onHoverPreview) {
      // Rich evidence hover card is rendered by the app (beside the cursor).
      onHoverPreview(hit ? hit.userData.anat : null, hit, e.clientX, e.clientY, e.buttons);
      return;
    }

    if (hit && tooltipEl) {
      const a = hit.userData.anat;
      const sideText = a.side ? ` (${a.side})` : '';
      const catLabel = (CATEGORY_META[a.cat] || {}).label || a.cat;
      tooltipNameEl.textContent = `${a.label}${sideText}`;
      tooltipMetaEl.textContent = `${catLabel}${a.region ? ` · ${a.region}` : ''}`;
      const tx = Math.min(e.clientX + 14, window.innerWidth - 270);
      const ty = Math.max(e.clientY - 10, 72);
      tooltipEl.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
      tooltipEl.classList.add('visible');
    } else if (tooltipEl) {
      tooltipEl.classList.remove('visible');
    }
  });

  renderer.domElement.addEventListener('pointerleave', () => {
    if (onHoverPreview) onHoverPreview(null, null, 0, 0, 0);
    tooltipEl?.classList.remove('visible');
    if (hoveredMesh) {
      hoveredMesh = null;
      refreshMaterialsAndVisibility();
    }
  });

  function selectMesh(mesh, { focus = false, pushHash = true } = {}) {
    selectedMesh = mesh;
    appState.selectedStructureId = mesh ? String(mesh.userData.anat.id) : null;
    refreshMaterialsAndVisibility();
    rebuildLabelsDom();

    if (mesh) {
      if (focus) focusOnMesh(mesh);
      if (pushHash) {
        const isoPart = isolatedSet ? '&iso=1' : '';
        const camPart = serializeCameraParam(getCameraState());
        setDeepHash(`#s=${encodeURIComponent(mesh.userData.anat.id)}${isoPart}${camPart ? `&${camPart}` : ''}`);
      }
      announceSR(`Selected ${mesh.userData.anat.label}`);
      onSelectStructure?.(mesh.userData.anat, mesh);
    }
  }

  function selectById(id, { focus = true, isolate = false, pushHash = true } = {}) {
    const target = anatomyMeshes.find((m) => String(m.userData.anat.id) === String(id));
    if (!target) return false;
    // Ensure its system is visible
    const cat = target.userData.anat.cat;
    if (systemState[cat]) systemState[cat].visible = true;
    isolatedSet = isolate ? new Set([target]) : null;
    selectMesh(target, { focus, pushHash });
    return true;
  }

  function toggleIsolateSelected() {
    if (!selectedMesh) return false;
    if (isolatedSet && isolatedSet.has(selectedMesh) && isolatedSet.size === 1) {
      isolatedSet = null;
    } else {
      isolatedSet = new Set([selectedMesh]);
    }
    refreshMaterialsAndVisibility();
    return Boolean(isolatedSet);
  }

  // Projected DOM Labels (for selected structure, schematic markers, or key structures when Labels=On)
  const labelDomEntries = [];

  // In-brain sticky pins (pathway stations): [{ id, text, pos:Vector3, active, visited, color, onClick }]
  let stickyPins = [];
  // Personal Resident Notes pinned in the brain: [{ id, text, title, pos:Vector3, onClick }]
  let notePins = [];

  function setStickyPins(pins) {
    stickyPins = Array.isArray(pins) ? pins : [];
    rebuildLabelsDom();
  }

  function setNotePins(pins) {
    notePins = Array.isArray(pins) ? pins : [];
    rebuildLabelsDom();
  }

  const baMarkerIds = ['ba17', 'ba3', 'ba41'];
  const baMarkerGroup = new THREE.Group();
  baMarkerGroup.name = 'brodmann-schematic-markers';
  scene.add(baMarkerGroup);
  let baMarkerScreenItems = [];

  function syncBrodmannMarkers() {
    while (baMarkerGroup.children.length) {
      const child = baMarkerGroup.children.pop();
      child.geometry?.dispose?.();
      child.material?.dispose?.();
    }
    baMarkerScreenItems = [];
    const show = (broadmannColorMode || labelsVisible) && !isProceduralFallback && Boolean(broadmannData);
    if (!show) return;
    const radius = Math.max(0.004, modelSize * 0.017);
    for (const mid of baMarkerIds) {
      const def = markerDefs.find((m) => m.id === mid);
      if (!def) continue;
      const pos = resolveMarkerPosition(def);
      const areaId = mid.toUpperCase();
      const grp = broadmannById.get(areaId)?.group;
      const colorHex = (grp && BRODMANN_GROUP_COLORS[grp]) || 0xd97706;
      const geo = new THREE.OctahedronGeometry(radius, 1);
      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: 0.72,
        roughness: 0.28,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      mesh.renderOrder = 10;
      baMarkerGroup.add(mesh);
      baMarkerScreenItems.push({ id: def.id, areaId, label: def.label, pos, note: def.note, anchorLabel: def.anchorAtlasLabel });
    }
  }

  function rebuildLabelsDom() {
    labelsLayerEl.innerHTML = '';
    labelDomEntries.length = 0;

    // Always show schematic markers when active
    for (const mk of markerScreenItems) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pin-label is-schematic';
      btn.textContent = mk.label;
      btn.title = mk.note;
      labelsLayerEl.appendChild(btn);
      labelDomEntries.push({ el: btn, pos: mk.pos, always: true });
    }

    // Brodmann schematic marker pins (ba17, ba3, ba41) — shown only when Brodmann mode or Labels is ON
    for (const mk of baMarkerScreenItems) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pin-label is-schematic is-ba-schematic';
      btn.textContent = mk.label;
      btn.title = `${mk.note} (click to inspect ${mk.anchorLabel})`;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const meshes = findMeshesByLabels([mk.anchorLabel]);
        if (meshes.length) selectMesh(meshes[0], { focus: true, pushHash: true });
      });
      labelsLayerEl.appendChild(btn);
      labelDomEntries.push({ el: btn, pos: mk.pos, always: true });
    }

    // In-brain sticky pins for the active pathway walkthrough (always when set)
    for (const pin of stickyPins) {
      if (!pin || !pin.pos) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pin-label is-sticky${pin.active ? ' is-sticky-active' : ''}${pin.visited ? ' is-sticky-visited' : ''}`;
      if (pin.color) btn.style.borderColor = pin.color;
      btn.textContent = pin.text || '';
      btn.title = pin.title || pin.text || '';
      btn.setAttribute('aria-label', pin.title || pin.text || 'Pathway station');
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (typeof pin.onClick === 'function') pin.onClick();
      });
      labelsLayerEl.appendChild(btn);
      labelDomEntries.push({ el: btn, pos: pin.pos, always: true });
    }

    // Personal Resident Notes surfaced as sticky notes inside the brain
    for (const pin of notePins) {
      if (!pin || !pin.pos) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pin-label is-note-pin';
      btn.textContent = pin.text || 'Note';
      btn.title = pin.title || pin.text || 'My resident note';
      btn.setAttribute('aria-label', pin.title || pin.text || 'My resident note');
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (typeof pin.onClick === 'function') pin.onClick();
      });
      labelsLayerEl.appendChild(btn);
      labelDomEntries.push({ el: btn, pos: pin.pos, always: true });
    }

    if (!labelsVisible) return;

    // Limit projected pins to up to 24 visible prominent structures + selected so screen never clutters
    const pool = [];
    if (selectedMesh && selectedMesh.visible) pool.push(selectedMesh);
    for (const m of anatomyMeshes) {
      if (pool.length >= 24) break;
      if (!m.visible || m === selectedMesh) continue;
      if (highlightMap.size > 0 && !highlightMap.has(m)) continue;
      if (circuitFocusSet && !circuitFocusSet.has(m)) continue;
      if (m.userData.anat.side === 'left' && anatomyMeshes.length > 60) continue; // avoid bilateral clutter
      pool.push(m);
    }

    for (const m of pool) {
      const a = m.userData.anat;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pin-label${m === selectedMesh ? ' is-selected' : ''}`;
      btn.textContent = a.abbr || (a.label.length > 26 ? `${a.label.slice(0, 25)}…` : a.label);
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        selectMesh(m, { focus: true, pushHash: true });
      });
      labelsLayerEl.appendChild(btn);
      labelDomEntries.push({ el: btn, mesh: m, always: false });
    }
  }

  const _proj = new THREE.Vector3();
  function updateProjectedLabels() {
    if (!labelDomEntries.length) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (const item of labelDomEntries) {
      if (item.mesh) {
        if (!item.mesh.visible) {
          item.el.style.display = 'none';
          continue;
        }
        _proj.copy(item.mesh.userData.worldCenter || modelCenter);
        if (explodeCurrent > 0.001 && item.mesh.userData.explodeDir) {
          _proj.addScaledVector(item.mesh.userData.explodeDir, explodeCurrent * modelSize * 0.22);
        }
      } else {
        _proj.copy(item.pos);
      }
      _proj.project(camera);
      if (_proj.z > 1) {
        item.el.style.display = 'none';
        continue;
      }
      const sx = (_proj.x * 0.5 + 0.5) * w;
      const sy = (-_proj.y * 0.5 + 0.5) * h;
      if (sx < 16 || sx > w - 16 || sy < 66 || sy > h - 140) {
        item.el.style.display = 'none';
        continue;
      }
      item.el.style.display = 'block';
      item.el.style.left = `${sx.toFixed(1)}px`;
      item.el.style.top = `${sy.toFixed(1)}px`;
    }
  }

  // Project a world Vector3 to screen px (for externally-anchored sticky cards)
  function projectPoint(vec3) {
    if (!vec3) return { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight, behind: true };
    _proj.copy(vec3).project(camera);
    return {
      x: (_proj.x * 0.5 + 0.5) * window.innerWidth,
      y: (-_proj.y * 0.5 + 0.5) * window.innerHeight,
      w: window.innerWidth,
      h: window.innerHeight,
      behind: _proj.z > 1,
    };
  }

  /* =======================================================================
     RENDER LOOP (ZERO-GC, SOFTWARE-WEBGL SAFE PACING)
     ======================================================================= */

  const clock = new THREE.Clock();
  let frameId = 0;

  function afterDraw(cb) {
    const gl = renderer.getContext();
    if (gl && typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 6);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 6);
    } else {
      frameId = window.setTimeout(cb, 80);
    }
  }

  function tick() {
    if (loopPaused) {
      frameId = requestAnimationFrame(tick);
      return;
    }
    const dt = Math.min(clock.getDelta(), 0.08);
    const elapsed = clock.getElapsedTime();

    // Damped camera fly-to
    if (camTransition) {
      const k = 6.5;
      camera.position.x = THREE.MathUtils.damp(camera.position.x, camTransition.pos.x, k, dt);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, camTransition.pos.y, k, dt);
      camera.position.z = THREE.MathUtils.damp(camera.position.z, camTransition.pos.z, k, dt);
      controls.target.x = THREE.MathUtils.damp(controls.target.x, camTransition.target.x, k, dt);
      controls.target.y = THREE.MathUtils.damp(controls.target.y, camTransition.target.y, k, dt);
      controls.target.z = THREE.MathUtils.damp(controls.target.z, camTransition.target.z, k, dt);
      if (
        camera.position.distanceToSquared(camTransition.pos) < 1e-4 * modelSize &&
        controls.target.distanceToSquared(camTransition.target) < 1e-4 * modelSize
      ) {
        camTransition = null;
      }
    }

    // Smooth Explode spread
    const prevExp = explodeCurrent;
    explodeCurrent = THREE.MathUtils.damp(explodeCurrent, explodeTarget, 7.5, dt);
    if (Math.abs(explodeCurrent - prevExp) > 1e-4) {
      const shiftScale = explodeCurrent * modelSize * 0.22;
      for (const m of anatomyMeshes) {
        if (!m.userData.basePos || !m.userData.explodeDir) continue;
        m.position.copy(m.userData.basePos).addScaledVector(m.userData.explodeDir, shiftScale);
      }
    }

    // Run registered animation hooks (circuits pulse engine)
    for (const fn of tickHooks) fn(dt, elapsed);

    controls.update();
    updateProjectedLabels();
    renderer.render(scene, camera);

    if (isSoftwareGl) afterDraw(tick);
    else frameId = requestAnimationFrame(tick);
  }

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
  });

  tick();

  return {
    scene,
    camera,
    controls,
    renderer,
    overlayGroup,
    slicePlane,
    prefersReducedMotion,
    isSoftwareGl,
    getModelRoot: () => modelRoot,
    setModelVisible(v) {
      modelRoot.visible = Boolean(v);
      if (!v) tooltipEl?.classList.remove('visible');
    },
    setPickingEnabled(on) {
      pickingEnabled = Boolean(on);
      if (!pickingEnabled) {
        hoveredMesh = null;
        tooltipEl?.classList.remove('visible');
        onHoverPreview?.(null, null, 0, 0, 0);
        renderer.domElement.style.cursor = '';
      }
    },
    setLoopPaused(v) {
      loopPaused = Boolean(v);
    },
    loadPrimaryAtlas,
    loadCustomGlbBuffer,
    getAnatomyMeshes: () => anatomyMeshes,
    getManifest: () => manifest,
    getMarkerDefs: () => markerDefs,
    getModelSize: () => modelSize,
    getModelCenter: () => modelCenter,
    isProcedural: () => isProceduralFallback,
    getSystemState: () => systemState,
    setSystemVisible(cat, visible) {
      if (!systemState[cat]) systemState[cat] = { visible: true, opacity: 0.9 };
      systemState[cat].visible = visible;
      refreshMaterialsAndVisibility();
    },
    setSystemOpacity(cat, opacity) {
      if (!systemState[cat]) systemState[cat] = { visible: true, opacity };
      systemState[cat].opacity = opacity;
      refreshMaterialsAndVisibility();
    },
    soloSystem(cat) {
      for (const k of Object.keys(systemState)) {
        systemState[k].visible = k === cat;
      }
      refreshMaterialsAndVisibility();
    },
    resetSystems() {
      for (const [k, meta] of Object.entries(CATEGORY_META)) {
        systemState[k] = { visible: k !== 'meninges_dura', opacity: meta.defaultOpacity };
      }
      isolatedSet = null;
      refreshMaterialsAndVisibility();
    },
    setCortexOpacity(v) {
      systemState.cortex.opacity = v;
      refreshMaterialsAndVisibility();
    },
    setHemisphere(mode) {
      hemisphereMode = mode;
      refreshMaterialsAndVisibility();
    },
    setLobeColorMode(on) {
      lobeColorMode = Boolean(on);
      if (lobeColorMode) {
        funcColorMode = false;
        broadmannColorMode = false;
      }
      syncBrodmannMarkers();
      refreshMaterialsAndVisibility();
      rebuildLabelsDom();
    },
    setFuncColorMode(on) {
      funcColorMode = Boolean(on);
      if (funcColorMode) {
        lobeColorMode = false;
        broadmannColorMode = false;
      }
      syncBrodmannMarkers();
      refreshMaterialsAndVisibility();
      rebuildLabelsDom();
    },
    setBrodmannColorMode(on) {
      const canEnable = Boolean(broadmannData && broadmannMapping && !isProceduralFallback);
      broadmannColorMode = Boolean(on) && canEnable;
      if (broadmannColorMode) {
        lobeColorMode = false;
        funcColorMode = false;
      }
      syncBrodmannMarkers();
      refreshMaterialsAndVisibility();
      rebuildLabelsDom();
      return broadmannColorMode;
    },
    isBroadmannColorMode: () => broadmannColorMode,
    getBroadmannData: () => broadmannData,
    getBroadmannMap: () => broadmannMapping,
    getBroadmannById: () => broadmannById,
    hasBroadmannSupport: () => Boolean(broadmannData && broadmannMapping && !isProceduralFallback),
    highlightBroadmannGroup(groupId) {
      highlightMap.clear();
      circuitFocusSet = null;
      isolatedSet = null;
      if (!groupId || !broadmannData) {
        refreshMaterialsAndVisibility();
        return 0;
      }
      const colHex = BRODMANN_GROUP_COLORS[groupId] ? `#${BRODMANN_GROUP_COLORS[groupId].toString(16).padStart(6, '0')}` : '#0f766e';
      const set = new Set();
      let count = 0;
      for (const mesh of anatomyMeshes) {
        const primary = mesh.userData.anat?.broadmann?.primary;
        if (!primary) continue;
        const area = broadmannById.get(primary);
        if (area?.group === groupId) {
          set.add(mesh);
          highlightMap.set(mesh, { colorHex: colHex });
          count++;
        }
      }
      circuitFocusSet = set;
      refreshMaterialsAndVisibility();
      return count;
    },
    setExplode(t) {
      explodeTarget = t;
    },
    setSlice(mode, t) {
      if (mode !== undefined) sliceMode = mode;
      if (t !== undefined) sliceT = t;
      applySlicePlane();
    },
    setAutoRotate(on) {
      controls.autoRotate = Boolean(on) && !isSoftwareGl;
    },
    setLabelsVisible(on) {
      labelsVisible = Boolean(on);
      syncBrodmannMarkers();
      rebuildLabelsDom();
    },
    setFocusMode(on) {
      appState.focusMode = Boolean(on);
      refreshMaterialsAndVisibility();
    },
    setCameraPreset,
    cancelCameraTransition() {
      camTransition = null;
    },
    getCameraState,
    restoreCamera,
    focusOnMesh,
    selectById,
    selectMesh,
    getSelectedMesh: () => selectedMesh,
    isIsolated: () => Boolean(isolatedSet),
    toggleIsolateSelected,
    clearSelection() {
      selectedMesh = null;
      isolatedSet = null;
      appState.selectedStructureId = null;
      refreshMaterialsAndVisibility();
      rebuildLabelsDom();
    },
    searchStructures(query, limit = 18) {
      const q = foldText(query);
      if (!q) return [];
      const baQuery = q.match(/^(?:ba|brodmann(?:\s+area)?|area)\s*(\d{1,2})$/i);
      const wantedBa = baQuery ? `ba${baQuery[1]}` : null;
      const baPrimaryHits = [];
      const baSecondaryHits = [];
      const exactPrefix = [];
      const contains = [];
      for (const e of searchEntries) {
        if (wantedBa && e.baPrimary === wantedBa) baPrimaryHits.push(e);
        else if (wantedBa && e.baAllIds?.includes(wantedBa)) baSecondaryHits.push(e);
        else if (e.labelFold.startsWith(q)) exactPrefix.push(e);
        else if (e.hayFold.includes(q)) contains.push(e);
      }
      return [...baPrimaryHits, ...baSecondaryHits, ...exactPrefix, ...contains].slice(0, limit);
    },
    findMeshesByLabels,
    pickAt: (clientX, clientY) => pickAt(clientX, clientY),
    getCentroidForLabels,
    getStructureAnchorById,
    projectPoint,
    setStickyPins,
    clearStickyPins() {
      setStickyPins([]);
    },
    setNotePins,
    applyHighlightSet,
    clearHighlights,
    getFuncSystems: () => funcSystems,
    getFunctionsMap: () => functionsMap,
    isFuncColorMode: () => funcColorMode,
    highlightFuncSystem(sysId) {
      highlightMap.clear();
      circuitFocusSet = null;
      isolatedSet = null;
      if (!sysId || !funcSystems) {
        refreshMaterialsAndVisibility();
        return 0;
      }
      const sysMeta = (funcSystems.systems || []).find((s) => s.id === sysId);
      const colHex = sysMeta?.color || '#0f766e';
      const set = new Set();
      let count = 0;
      for (const mesh of anatomyMeshes) {
        if (mesh.userData.anat?.funcSystem === sysId) {
          set.add(mesh);
          highlightMap.set(mesh, { colorHex: colHex });
          count++;
        }
      }
      circuitFocusSet = set;
      refreshMaterialsAndVisibility();
      return count;
    },
    showSchematicMarkers,
    clearSchematicMarkers,
    captureScreenshot,
    addTickHook(fn) {
      tickHooks.push(fn);
    },
    removeTickHook(fn) {
      const i = tickHooks.indexOf(fn);
      if (i >= 0) tickHooks.splice(i, 1);
    },
    dispose() {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      dynamicMats.forEach((m) => m.dispose());
      renderer.dispose();
    },
  };
}
