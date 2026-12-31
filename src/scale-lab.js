import * as THREE from 'three';
import { escHtml, announceSR } from './state.js';
import { openWebcamStream, describeCameraError, loadHandLandmarker } from './hand-pointer.js';

/*
 * Brain → Ion Scale Lab
 * ---------------------------------------------------------------------------
 * Multi-scale zoom journey inspired by https://3d-brain-rho.vercel.app/
 * ("Brain to Ion"): whole brain (17 cm) → cortex tissue → single neuron →
 * synapse → membrane channels → K+ selectivity pore → single ion (~1 nm).
 *
 * The whole-brain level reuses the main 437-mesh atlas in the shared viewer
 * scene; deeper levels are procedural live teaching simulations added to the
 * same scene (simplified cable / integrate-and-fire models, stylized channel
 * proteins representing PDB 6J8J / 2R9R / 3KG2 — disclosed in Help, never
 * presented as atomistic or patient data). Controls: scroll/pinch zoom
 * through levels, scale rail, arrow keys, Space = main action, R = reset,
 * plus optional webcam hand gestures (MediaPipe HandLandmarker, local only)
 * and WebXR VR when a headset is available.
 */

const LEVELS = [
  { id: 'brain', name: 'Whole brain', width: 0.17, dist: 6.2, az: 0.75, pol: 1.12, bg: 0xefe8da },
  { id: 'tissue', name: 'Cortex tissue', width: 0.0026, dist: 7.6, az: 0.65, pol: 1.22, bg: 0x241a10 },
  { id: 'neuron', name: 'Neuron', width: 0.00012, dist: 6.9, az: 0.8, pol: 1.15, bg: 0x1d150c },
  { id: 'synapse', name: 'Synapse', width: 2.2e-6, dist: 7.0, az: 0.7, pol: 1.2, bg: 0x171008 },
  { id: 'membrane', name: 'Membrane', width: 2.4e-7, dist: 6.0, az: 0.7, pol: 1.05, bg: 0x120d08 },
  { id: 'pore', name: 'Channel pore', width: 4.4e-8, dist: 6.1, az: 0.75, pol: 1.1, bg: 0x0d0a06 },
  { id: 'ion', name: 'Ion', width: 4.4e-9, dist: 5.6, az: 0.7, pol: 1.05, bg: 0x0a0806 },
];

const PART_INFO = {
  brain: { t: 'The whole brain', k: 'About 17 cm long', b: 'One living adult brain, measured by MRI — the fold pattern is real. Select any part to learn what it does, open the brain, make it see-through, colour it by lobe, or watch everyday functions run region by region below. Scroll in to dive from 17 cm toward a single ion.', f: [['Neurons', 'about 86 billion'], ['Weight', 'about 1.3–1.4 kg'], ['Power', 'about 20 watts']], sourceIds: ['gray-anatomy-42', 'openstax-a-p'] },
  'brain-structure': { t: '', k: '', b: 'Atlas structure. The compact card here is an orientation aid — the full medical entry (anatomy, physiology, psychiatry, clinical correlation, citations) opens in the main atlas.', f: [], sourceIds: [] },
  layers: { t: 'Six cortical layers', k: 'About 2.6 mm deep', b: 'The cortex is a sheet with six layers. Gold cells excite their neighbours; blue-green cells calm them. Click any neuron to inject current, or send a wave across the slice and watch the spike raster below.', f: [['Shown here', '130 neurons (a small live sample)'], ['Real density', 'tens of thousands per mm³'], ['Model', 'integrate-and-fire network']], sourceIds: ['gray-anatomy-42', 'duus-neuroanatomy'] },
  pyramidal: { t: 'Excitatory neuron', k: 'Gold · sends the signal on', b: 'When its voltage crosses threshold it fires a spike and excites its neighbours — but only if enough input arrives together. Far inputs fade on the way, so they need company.', f: [['Resting voltage', 'about −65 mV (this model)']], sourceIds: ['openstax-a-p', 'iuphar'] },
  interneuron: { t: 'Inhibitory neuron', k: 'Blue-green · calms the network', b: 'It fires too, but its effect on neighbours is negative: it subtracts from their voltage. Block inhibition (dock action) and watch excitation run unchecked — a teaching model of seizure-like spread.', f: [['Effect', 'subtracts ≈7 mV per spike (this model)']], sourceIds: ['iuphar', 'openstax-a-p'] },
  soma: { t: 'Cell body', k: 'Soma', b: 'It holds the nucleus, makes most of the cell’s proteins, and adds up the voltage arriving from all branches. If the sum crosses threshold (about −52 mV here), a spike starts at the axon hillock. The trace below is its live voltage.', f: [['Width', 'about 20–25 µm'], ['Resting voltage', 'about −65 mV']], sourceIds: ['openstax-a-p', 'duus-neuroanatomy'] },
  dendrite: { t: 'Dendrite', k: 'Input branch', b: 'Your click sent input here. The voltage rise spreads toward the cell body and fades on the way — far inputs count less, so a single weak input rarely fires the cell, but inputs arriving together do.', f: [['Spike needs', 'enough coincident input to reach ≈ −52 mV']], sourceIds: ['openstax-a-p'] },
  axon: { t: 'Axon', k: 'Output cable', b: 'The first segment (initial segment) has the most sodium channels, so spikes start there. Then the spike renews itself node to node and travels to every terminal without fading.', f: [['Colour here', 'bright = spike, gold = rest, blue = below rest']], sourceIds: ['openstax-a-p', 'duus-neuroanatomy'] },
  myelin: { t: 'Myelin', k: 'Insulation', b: 'A glial cell wraps the axon in many layers of fatty membrane. The spike then renews itself only at the bare gaps (nodes of Ranvier), jumping from node to node — much faster than an unmyelinated fibre.', f: [['Speed with myelin', 'up to about 100 m/s'], ['Speed without', 'about 0.5–2 m/s']], sourceIds: ['duus-neuroanatomy', 'openstax-a-p'] },
  bouton: { t: 'Axon terminal', k: 'Sending side', b: 'The spike arrives here and opens voltage-gated calcium channels. Calcium is the signal to release docked vesicles (teal trace in the scope below).', f: [], sourceIds: ['iuphar', 'openstax-a-p'] },
  vesicle: { t: 'Synaptic vesicle', k: 'Transmitter packet', b: 'A small sac filled with glutamate. A few sit docked at the membrane, ready. Calcium makes them fuse and empty into the gap within a millisecond.', f: [['Glutamate inside', 'about 1,500–3,000 molecules'], ['After release', 'the membrane is recycled']], sourceIds: ['iuphar'] },
  spine: { t: 'Dendritic spine', k: 'Receiving side', b: 'A small bud on the dendrite. Glutamate from the gap opens receptors opposite it; the resulting voltage rise (gold trace) spreads into the cell. Spines grow when a synapse strengthens and shrink when it weakens — part of how learning happens.', f: [['Gap crossed', 'about 20 nm']], sourceIds: ['openstax-a-p', 'iuphar'] },
  psd: { t: 'Postsynaptic density', k: 'Protein scaffold', b: 'A dense protein mat under the receiving membrane that anchors AMPA receptors directly opposite the release site, so glutamate finds them within microseconds.', f: [], sourceIds: ['iuphar'] },
  mito: { t: 'Mitochondrion', k: 'Power supply', b: 'It makes ATP, the fuel of the cell. Its folded inner membrane (cristae) gives more working surface. Synapses use much of the brain’s energy — pumping ions back after every spike is expensive.', f: [], sourceIds: ['openstax-a-p'] },
  astrocyte: { t: 'Astrocyte process', k: 'Clean-up', b: 'Transporters on this glial foot remove glutamate from the gap within a few milliseconds, so the next signal starts from silence and neighbouring synapses don’t cross-talk.', f: [], sourceIds: ['duus-neuroanatomy'] },
  gap: { t: 'The synaptic gap', k: 'About 20 nm', b: 'The sending and receiving cells do not touch. A spike → calcium enters → a vesicle fuses → glutamate crosses this 20 nm gap → receptors open. Watch the order in the scope: calcium (teal), glutamate (green), then voltage (gold).', f: [['Delay', 'under 1 ms']], sourceIds: ['openstax-a-p'] },
  lipid: { t: 'Lipid bilayer', k: 'Insulator, 4–5 nm thick', b: 'Each molecule has a water-loving head and two water-avoiding tails; tails hide inside, so a sheet forms by itself and moves like a fluid. Charged ions cannot cross the fat — they must use protein channels. The cell keeps sodium outside and potassium inside; that difference is its battery.', f: [['Na⁺ outside / inside', '145 / 12 mM'], ['K⁺ outside / inside', '4 / 140 mM']], sourceIds: ['openstax-a-p', 'iuphar'] },
  nav: { t: 'Sodium channel · Nav1.7', k: 'Opens first', b: 'Its voltage sensor feels the membrane depolarize, a pore opens, and sodium rushes in — the voltage rises more, so more channels open: that chain reaction is the upstroke of the spike. After about 1 ms a small lid blocks the pore. Stylized model of the measured human Nav1.7 structure (PDB 6J8J).', f: [['Opens within', 'less than 1 ms'], ['Blocked by', 'pufferfish toxin, local anaesthetics']], sourceIds: ['iuphar'] },
  kv: { t: 'Potassium channel · Kv1.2', k: 'Opens second', b: 'It senses the same voltage but opens more slowly. Potassium leaves the cell and brings the voltage back down — this delayed exit ends the spike. Stylized model of the measured Kv1.2/2.1 structure (PDB 2R9R).', f: [['Next', 'go deeper to enter this pore']], sourceIds: ['iuphar'] },
  ampa: { t: 'AMPA receptor', k: 'Glutamate-gated channel', b: 'It opens when glutamate binds to the large part outside the cell. The small rise that it causes can start a spike. Stylized model of the measured GluA2 structure (PDB 3KG2).', f: [['Structure', 'PDB 3KG2, GluA2']], sourceIds: ['iuphar'] },
  subunit: { t: 'Channel subunit', k: 'One of four chains', b: 'Potassium channels are built from four identical subunits arranged around a central pore. One chain is shown ghosted here so you can see inside — in the real protein all four are present.', f: [['Atoms', 'crystal structure 2R9R']], sourceIds: ['iuphar'] },
  filter: { t: 'Selectivity filter', k: 'The narrowest part', b: 'Only as wide as one potassium ion. Rings of oxygen atoms (stacked gold rings) replace the water that the ion must leave behind, paying its “hydration debt”. Sodium is too small to be paid back efficiently, so it stays out: K⁺ passes about 1,000 times more readily than Na⁺. Ions move through in single file.', f: [['Rate', 'up to about 100 million ions per second'], ['Selectivity', 'K⁺ over Na⁺ by about 1,000 to 1']], sourceIds: ['iuphar', 'openstax-a-p'] },
  potassium: { t: 'Potassium ion, K⁺', k: 'Queueing single-file', b: 'The main positive ion inside cells. When it leaves through its channels, the voltage falls and the cell rests again. Here ions line up one behind another — they cannot overtake in the filter.', f: [['Ionic radius', '1.38 Å']], sourceIds: ['openstax-a-p'] },
  sodium: { t: 'Sodium ion, Na⁺', k: 'The impostor', b: 'The main positive ion outside cells. At this pore it arrives still wrapped in its water shell, which the filter cannot repay — try “Offer a sodium ion” below and watch it rejected.', f: [['Ionic radius', '1.02 Å'], ['Ions in blood', 'about 145 mM']], sourceIds: ['openstax-a-p'] },
  water: { t: 'Water molecules', k: 'The hydration shell', b: 'Around every ion, water molecules turn to face it and form a shell. To enter the selectivity filter, potassium must shed this shell — the filter’s oxygen rings take its place. That energy swap is what makes the pore selective.', f: [['K⁺ shell', 'about 6–8 molecules at 2.8 Å']], sourceIds: ['openstax-a-p'] },
  pore: { t: 'Channel pore', k: 'Single-file queue', b: 'Ions in the pore cannot pass each other. When one leaves at the bottom, the whole queue shuffles forward — knock-on conduction. Pause the flow and offer a sodium ion to see why this pore chooses potassium.', f: [], sourceIds: ['iuphar'] },
  ion: { t: 'A single ion', k: 'Less than 1 nanometre', b: 'This is the smallest step of a thought. An ion is an atom that lost or gained electrons, so it carries charge; water molecules turn to face it and form a shell. All brain signalling — every spike, every synapse — is these ions moving through protein pores.', f: [['Switch ion', 'use the dock buttons below']], sourceIds: ['openstax-a-p'] },
};

const IONS = {
  K: { label: 'K⁺', name: 'Potassium, K⁺', color: 0xb58cf0, protons: 19, electrons: 18, radius: 1.38, shellN: 7, shellD: '2.8 Å', note: 'The main positive ion inside cells. When it leaves through its channels, the voltage falls and the cell rests again.' },
  Na: { label: 'Na⁺', name: 'Sodium, Na⁺', color: 0xf2b134, protons: 11, electrons: 10, radius: 1.02, shellN: 6, shellD: '2.4 Å', note: 'The main positive ion outside cells. When it rushes in through sodium channels, the voltage rises — that is the upstroke of a spike.' },
  Cl: { label: 'Cl⁻', name: 'Chloride, Cl⁻', color: 0x3f8fa0, protons: 17, electrons: 18, radius: 1.81, shellN: 7, shellD: '3.2 Å', note: 'The main negative ion outside cells. When it enters through GABA receptors, it pulls the voltage down and calms the cell (inhibition).' },
  Ca: { label: 'Ca²⁺', name: 'Calcium, Ca²⁺', color: 0x5fd08a, protons: 20, electrons: 18, radius: 1.0, shellN: 7, shellD: '2.4 Å', note: 'Rare outside signalling moments, calcium is a potent trigger: at a synapse terminal its entry is the signal that releases vesicles.' },
};

function fmtWidth(m) {
  const units = [[0.01, 'cm', 0.01], [0.001, 'mm', 0.001], [1e-6, 'µm', 1e-6], [1e-9, 'nm', 1e-9], [0, 'Å', 1e-10]];
  const [min, suffix, scale] = units.find((u) => m >= u[0]);
  const n = m / scale;
  const v = n >= 100 ? Math.round(n / 5) * 5 : n >= 10 ? Math.round(n) : n.toFixed(1);
  return `${v} ${suffix}`;
}

const std = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05, ...opts });
function tag(obj, part, extra = {}) {
  obj.userData.labPart = part;
  Object.assign(obj.userData, extra);
  return obj;
}
function seg(a, b, r0, r1, material) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(r1, r0, len, 10);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  return mesh;
}
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

/* ─────────────────────────── level builders ─────────────────────────── */

function buildTissue() {
  const group = new THREE.Group();
  const info = { group, actions: [], labels: [], scopeTitle: 'Spikes, last 2.5 s', scopeNote: 'Each dot is one spike. Height is depth in the cortex.' };
  const bandCols = [0xd8c49a, 0xcdb283, 0xc2a878, 0xbfae86, 0xd0bd94, 0xc6b088];
  const bandY = [];
  for (let i = 0; i < 6; i++) {
    const y = 1.15 - i * 0.46;
    bandY.push(y);
    // backdrop strata only — neurons live in front of them, fully visible
    const slab = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.44, 0.07), std(bandCols[i], { roughness: 0.9 }));
    slab.position.set(0, y, -1.18);
    tag(slab, 'layers');
    group.add(slab);
  }
  const rand = (a, b) => a + Math.random() * (b - a);
  const neurons = [];
  const somaGeo = new THREE.SphereGeometry(1, 12, 10);
  for (let i = 0; i < 130; i++) {
    const layer = Math.min(5, Math.floor(Math.pow(Math.random(), 0.8) * 6));
    const exc = Math.random() > 0.22;
    const r = rand(0.1, 0.165);
    const mat = std(exc ? 0xd99a35 : 0x2fa8a0, { roughness: 0.5 });
    mat.emissive = new THREE.Color(exc ? 0xcf8a2a : 0x1d7a72);
    mat.emissiveIntensity = 0.08;
    const soma = new THREE.Mesh(somaGeo, mat);
    soma.scale.setScalar(r);
    const x = rand(-3.0, 3.0), z = rand(-0.95, 0.95), y = bandY[layer] + rand(-0.13, 0.13);
    soma.position.set(x, y, z);
    const dend = seg(V3(x, y + r * 0.5, z), V3(x + rand(-0.06, 0.06), y + r + 0.1, z), r * 0.3, r * 0.08, mat);
    const g = new THREE.Group();
    g.add(soma, dend);
    tag(soma, exc ? 'pyramidal' : 'interneuron', { neuron: neurons.length });
    tag(dend, exc ? 'pyramidal' : 'interneuron', { neuron: neurons.length });
    group.add(g);
    neurons.push({ mat, exc, layer, x, y, z, v: -65 + rand(-3, 3), input: 0, lastSpike: -9, pending: 0 });
  }
  for (const n of neurons) {
    n.neighbors = neurons.filter((m) => m !== n && (m.x - n.x) ** 2 + (m.y - n.y) ** 2 < 1.35).slice(0, 10);
  }
  let tNow = 0;
  const events = [];
  const scheduled = [];
  let inhibBlocked = false;
  const excite = (n, amt) => { n.pending += amt; };
  info.actions = [
    { id: 'wave', label: 'Send a wave of input', run: () => {
      for (const n of neurons) scheduled.push({ at: tNow + (n.x + 3.6) * 0.16, n, amt: 26 });
      info.say?.('A wave of input sweeps left → right. Watch excitation recruit its neighbours.', 4);
    } },
    { id: 'block', label: 'Block inhibition', on: () => inhibBlocked, run: () => {
      inhibBlocked = !inhibBlocked;
      for (const n of neurons) if (!n.exc) { n.mat.emissiveIntensity = inhibBlocked ? 0.0 : 0.08; n.mat.color.set(inhibBlocked ? 0x5a6b68 : 0x2fa8a0); }
      info.say?.(inhibBlocked ? 'Inhibitory neurons silenced — excitation now spreads unchecked.' : 'Inhibition restored — the network settles.', 4);
    } },
  ];
  info.labels = bandY.map((y, i) => ({ t: `Layer ${i + 1}`, p: V3(-3.65, y, -1.0) }));
  info.clickPart = (part, ud) => {
    if (ud.neuron !== undefined && neurons[ud.neuron]) {
      excite(neurons[ud.neuron], 24);
      info.say?.('Input injected into one cell. Alone it usually fades — neighbours must agree.', 3);
      return true;
    }
    return false;
  };
  info.update = (dt) => {
    tNow += dt;
    for (let i = scheduled.length - 1; i >= 0; i--) {
      if (scheduled[i].at <= tNow) { excite(scheduled[i].n, scheduled[i].amt); scheduled.splice(i, 1); }
    }
    for (const n of neurons) {
      n.v += ((-65 - n.v) * 0.14 * dt * 60 * 0.016 + (Math.random() - 0.5) * 0.5) + n.pending;
      n.pending = 0;
      const canFire = !inhibBlocked || n.exc;
      if (canFire && n.v > -50 && tNow - n.lastSpike > 0.35) {
        n.v = -76; n.lastSpike = tNow;
        events.push({ t: tNow, depth: n.layer / 5, exc: n.exc });
        if (events.length > 900) events.splice(0, events.length - 900);
        for (const nb of n.neighbors) excite(nb, n.exc ? 5.5 : -7);
      } else if (n.v < -76) n.v = -76;
      const since = tNow - n.lastSpike;
      n.mat.emissiveIntensity = since < 0.14 ? 1.6 : 0.08 + Math.max(0, (n.v + 65)) * 0.012;
    }
    // ambient spontaneous input keeps the slice alive
    if (Math.random() < dt * 2.2) excite(neurons[Math.floor(Math.random() * neurons.length)], 21);
  };
  info.drawScope = (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#17110e'; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,.08)';
    for (let i = 1; i < 6; i++) { g.beginPath(); g.moveTo(0, (h * i) / 6); g.lineTo(w, (h * i) / 6); g.stroke(); }
    for (const e of events) {
      const x = w * (1 - (tNow - e.t) / 2.5);
      if (x < 0) continue;
      g.fillStyle = e.exc ? '#e8a94a' : '#55c6c6';
      g.fillRect(x, 4 + e.depth * (h - 8), 2, 2);
    }
  };
  info.defaultInfo = 'layers';
  return info;
}

function buildNeuron(reducedMotion) {
  const group = new THREE.Group();
  const info = { group, actions: [], labels: [], scopeTitle: 'Voltage at the cell body', scopeNote: 'Gold trace: cell body. Dashed line: threshold about −52 mV.' };
  const baseCol = new THREE.MeshStandardMaterial({ color: 0xb87a2a, roughness: 0.5, emissive: 0x000000 });
  const segs = []; // {mat, node: () => voltage}
  const dynMat = () => {
    const m = baseCol.clone();
    return m;
  };
  // soma
  const somaMat = dynMat();
  const soma = new THREE.Mesh(new THREE.SphereGeometry(0.34, 24, 18), somaMat);
  soma.position.set(0, 0, 0);
  tag(soma, 'soma');
  group.add(soma);
  // dendrite branches: {pts, node}
  const branches = [];
  const mkBranch = (pts, r0) => {
    const node = { v: -65, pulse: 0 };
    branches.push(node);
    pts.forEach((p, i) => {
      if (i === 0) return;
      const m = dynMat();
      const mesh = seg(pts[i - 1], p, r0 * (1 - i * 0.18), r0 * (1 - (i + 1) * 0.18), m);
      tag(mesh, 'dendrite', { branch: branches.length - 1 });
      group.add(mesh);
      segs.push({ mat: m, get: () => node.v });
    });
    // spines
    for (const p of pts.slice(1)) {
      const sp = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), std(0xcf9546));
      sp.position.copy(p).add(V3(0.05, 0.05, 0.04));
      tag(sp, 'dendrite', { branch: branches.length - 1 });
      group.add(sp);
    }
    return node;
  };
  mkBranch([V3(0, 0.28, 0), V3(0.05, 0.75, 0.02), V3(-0.04, 1.25, 0.06), V3(0.08, 1.75, 0.02)], 0.11);
  mkBranch([V3(0.02, 1.1, 0.04), V3(0.45, 1.5, 0.18), V3(0.8, 1.8, 0.3)], 0.07);
  mkBranch([V3(-0.02, 1.3, 0.05), V3(-0.5, 1.65, -0.15), V3(-0.85, 1.95, -0.2)], 0.07);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.4;
    mkBranch([V3(Math.cos(a) * 0.15, -0.18, Math.sin(a) * 0.15), V3(Math.cos(a) * 0.55, -0.5, Math.sin(a) * 0.55), V3(Math.cos(a) * 0.8, -0.62, Math.sin(a) * 0.8)], 0.07);
  }
  // axon hillock + tube
  const hill = seg(V3(0.22, -0.12, 0), V3(0.62, -0.3, 0.05), 0.16, 0.09, dynMat());
  tag(hill, 'axon');
  group.add(hill);
  const axonCurve = new THREE.CatmullRomCurve3([V3(0.6, -0.3, 0.05), V3(1.2, -0.55, 0.1), V3(1.85, -0.95, 0.22), V3(2.5, -1.35, 0.3)]);
  const axonMat = dynMat();
  const axonMesh = new THREE.Mesh(new THREE.TubeGeometry(axonCurve, 32, 0.065, 10), axonMat);
  tag(axonMesh, 'axon');
  group.add(axonMesh);
  segs.push({ mat: axonMat, get: () => axonV });
  // myelin segments
  const myelinMat = std(0xdfe3ea, { roughness: 0.35 });
  for (const [u0, u1] of [[0.06, 0.3], [0.4, 0.64], [0.74, 0.96]]) {
    const pts = axonCurve.getPoints(24);
    const i0 = Math.floor(u0 * 24), i1 = Math.floor(u1 * 24);
    const my = seg(pts[i0], pts[i1], 0.115, 0.115, myelinMat);
    tag(my, 'myelin');
    group.add(my);
  }
  // bouton
  const bouton = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), std(0xb8693a));
  bouton.position.set(2.62, -1.42, 0.32);
  tag(bouton, 'bouton');
  group.add(bouton);
  for (let i = 0; i < 3; i++) {
    const ves = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), std(0x8ef08e));
    ves.position.copy(bouton.position).add(V3(-0.05 + i * 0.05, 0.03 - i * 0.02, 0.04 * i));
    tag(ves, 'vesicle');
    group.add(ves);
  }
  info.labels = [
    { t: 'Cell body', p: V3(-0.55, 0.1, 0) },
    { t: 'Dendrites receive', p: V3(-0.7, 1.55, 0) },
    { t: 'Spike starts here', p: V3(0.62, -0.02, 0.12) },
    { t: 'Axon: output', p: V3(2.45, -1.1, 0.3) },
  ];
  let somaV = -65, axonV = -65, spikeStart = -99, lastSpike = -99, tNow = 0, sinceFire = 0;
  const trace = [];
  const inject = (node, amt) => { node.pulse += amt; };
  const fire = () => {
    if (tNow - lastSpike < 0.4) return;
    lastSpike = tNow; spikeStart = tNow;
    info.say?.('Spike! It starts at the axon hillock and runs to the terminal without fading.', 3.5);
  };
  info.actions = [
    { id: 'fire', label: 'Fire a spike', run: () => { somaV += 34; } },
    { id: 'weak', label: 'Send a weak input', run: () => {
      for (let i = 0; i < 3; i++) inject(branches[Math.floor(Math.random() * branches.length)], 9);
      info.say?.('Weak inputs arrive — watch the cell body voltage barely move. One alone cannot reach threshold.', 4);
    } },
  ];
  info.clickPart = (part, ud) => {
    if (part === 'dendrite' && ud.branch !== undefined && branches[ud.branch]) {
      inject(branches[ud.branch], 17);
      info.say?.('Input sent down that branch. It fades toward the soma — add more, together, to fire.', 3);
      return true;
    }
    if (part === 'soma') { somaV += 12; return true; }
    return false;
  };
  const colFor = (v) => {
    if (v > -50) return { e: 0xffc94d, i: 0.95 };
    if (v < -72) return { e: 0x3d66b8, i: 0.55 };
    return { e: 0x000000, i: 0 };
  };
  info.update = (dt) => {
    tNow += dt;
    sinceFire += dt;
    if (!reducedMotion && sinceFire > 13) { sinceFire = 0; somaV += 34; }
    let drive = 0;
    for (const b of branches) {
      b.pulse *= Math.exp(-dt * 2.2);
      b.v += ((-65 - b.v) * dt * 3) + b.pulse * dt * 26;
      b.v = Math.max(-82, Math.min(20, b.v));
      drive += (b.v + 65) * 0.011;
    }
    somaV += ((-65 - somaV) * dt * 3.2) + drive * dt * 60 * 0.55;
    if (somaV > -52 && tNow - lastSpike > 0.4) { lastSpike = tNow; spikeStart = tNow; info.say?.('Threshold crossed — spike fired!', 2.5); }
    // axon wave: bright band travelling along
    const wavePos = (tNow - spikeStart) * 14;
    axonV = -65 - Math.exp(-Math.max(0, tNow - spikeStart) * 3) * 8;
    const cSoma = colFor(somaV);
    somaMat.emissive.setHex(cSoma.e); somaMat.emissiveIntensity = cSoma.i;
    for (const s of segs) {
      const v = s.get === undefined ? -65 : s.get();
      const c = s.mat === axonMat ? (wavePos > 0 && wavePos < 42 ? { e: 0xffd76a, i: 0.9 } : { e: 0x000000, i: 0 }) : colFor(v);
      s.mat.emissive.setHex(c.e); s.mat.emissiveIntensity = c.i;
    }
    trace.push({ t: tNow, v: somaV });
    while (trace.length && trace[0].t < tNow - 3) trace.shift();
  };
  info.drawScope = (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#14100c'; g.fillRect(0, 0, w, h);
    const Y = (v) => h * (1 - (v + 80) / 130);
    g.strokeStyle = 'rgba(255,255,255,.18)'; g.setLineDash([4, 4]);
    g.beginPath(); g.moveTo(0, Y(-52)); g.lineTo(w, Y(-52)); g.stroke();
    g.setLineDash([]);
    g.strokeStyle = '#f0b24e'; g.lineWidth = 1.8; g.beginPath();
    trace.forEach((p, i) => {
      const x = (w * (p.t - (tNow - 3))) / 3;
      if (i === 0) g.moveTo(x, Y(p.v)); else g.lineTo(x, Y(p.v));
    });
    g.stroke();
    g.fillStyle = 'rgba(255,255,255,.55)'; g.font = '10px system-ui';
    g.fillText('threshold −52 mV', 6, Y(-52) - 4);
  };
  info.defaultInfo = 'soma';
  return info;
}

function buildSynapse() {
  const group = new THREE.Group();
  const info = { group, actions: [], labels: [], scopeTitle: 'What rises, and in which order', scopeNote: 'Teal: calcium in. Green: glutamate in the gap. Gold: voltage in the spine.' };
  const boutonMat = std(0xc98a5b, { transparent: true, opacity: 0.38, roughness: 0.45 });
  const bouton = new THREE.Mesh(new THREE.SphereGeometry(1.02, 28, 20), boutonMat);
  bouton.scale.set(1.15, 0.82, 0.95);
  bouton.position.set(-0.2, 0.92, 0);
  tag(bouton, 'bouton');
  group.add(bouton);
  const mito = new THREE.Mesh(new THREE.SphereGeometry(0.46, 18, 12), std(0xa8442f, { roughness: 0.45 }));
  mito.scale.set(1.7, 0.72, 0.8);
  mito.position.set(-0.85, 1.28, -0.25);
  tag(mito, 'mito');
  group.add(mito);
  for (let i = 0; i < 3; i++) {
    const cr = new THREE.Mesh(new THREE.TorusGeometry(0.16 - i * 0.03, 0.035, 8, 18), std(0xe08a66));
    cr.position.copy(mito.position).add(V3(-0.25 + i * 0.28, 0, 0.18));
    cr.rotation.x = Math.PI / 2.4;
    tag(cr, 'mito');
    group.add(cr);
  }
  const vesicles = [];
  const vesGeo = new THREE.SphereGeometry(0.115, 12, 10);
  const vesMat = std(0x9cf08a, { roughness: 0.35, emissive: 0x1d4d1d, emissiveIntensity: 0.25 });
  for (let i = 0; i < 11; i++) {
    const v = new THREE.Mesh(vesGeo, vesMat);
    const a = Math.random() * Math.PI * 2, rr = Math.random() * 0.6;
    v.position.set(-0.2 + Math.cos(a) * rr * 1.45, 0.78 + Math.random() * 0.8, Math.sin(a) * rr * 0.85);
    tag(v, 'vesicle');
    group.add(v); vesicles.push(v);
  }
  const docked = [];
  for (let i = 0; i < 3; i++) {
    const v = new THREE.Mesh(vesGeo, vesMat.clone());
    v.position.set(-0.55 + i * 0.45, 0.2, 0.08 - i * 0.05);
    tag(v, 'vesicle');
    group.add(v); docked.push(v);
  }
  // spine (receiving)
  const spineMat = std(0x3d8f86, { roughness: 0.5, emissive: 0x0b3d38, emissiveIntensity: 0.25 });
  const spineHead = new THREE.Mesh(new THREE.SphereGeometry(0.62, 24, 18), spineMat);
  spineHead.scale.set(1, 0.82, 0.9);
  spineHead.position.set(0.32, -1.02, 0);
  tag(spineHead, 'spine');
  group.add(spineHead);
  const stalk = seg(V3(0.32, -1.35, 0), V3(0.5, -2.1, 0.1), 0.2, 0.26, spineMat);
  tag(stalk, 'spine');
  group.add(stalk);
  const psd = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.38, 0.1, 20), std(0x8d7fc0, { roughness: 0.6 }));
  psd.position.set(0.3, -0.48, 0);
  tag(psd, 'psd');
  group.add(psd);
  const astro = new THREE.Mesh(new THREE.SphereGeometry(0.7, 18, 12), std(0xe3d3a8, { roughness: 0.7, transparent: true, opacity: 0.85 }));
  astro.scale.set(1.05, 0.3, 0.6);
  astro.position.set(1.85, -0.55, -0.4);
  tag(astro, 'astrocyte');
  group.add(astro);
  const gapMesh = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.62, 1.2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  gapMesh.position.set(0.1, -0.05, 0);
  tag(gapMesh, 'gap');
  group.add(gapMesh);
  // particles
  const N = 160;
  const pGeo = new THREE.BufferGeometry();
  const pPos = new Float32Array(N * 3).fill(999);
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  const caPts = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: 0x4fe0b0, size: 0.075, transparent: true, opacity: 0.95 }));
  group.add(caPts);
  const gluGeo = new THREE.BufferGeometry();
  const gPos = new Float32Array(N * 3).fill(999);
  gluGeo.setAttribute('position', new THREE.BufferAttribute(gPos, 3));
  const gluPts = new THREE.Points(gluGeo, new THREE.PointsMaterial({ color: 0x9cf08e, size: 0.07, transparent: true, opacity: 0.95 }));
  group.add(gluPts);
  const caSeeds = Array.from({ length: N }, () => ({ x: -0.7 + Math.random() * 1.1, y: 1.8 + Math.random() * 0.4, z: (Math.random() - 0.5) * 0.8, tx: -0.55 + Math.random() * 1.1, ty: 0.34, tz: (Math.random() - 0.5) * 0.5, off: Math.random() * 0.25 }));
  const gluSeeds = Array.from({ length: N }, (_, i) => ({ x: docked[i % 3].position.x + (Math.random() - 0.5) * 0.2, y: 0.3, z: docked[i % 3].position.z, tx: 0.3 + (Math.random() - 0.5) * 0.7, ty: -0.42, tz: (Math.random() - 0.5) * 0.6, off: Math.random() * 0.35 }));
  let tNow = 0, runT0 = -99, mode = 'idle';
  const buf = []; // [ca, glu, psp]
  const signals = (t) => {
    const since = t - runT0;
    if (since < 0 || mode === 'idle') return [0.02, 0.02, 0.03];
    const ca = Math.exp(-Math.pow((since - 0.22) * 5, 2));
    const glu = Math.exp(-Math.pow((since - 0.62) * 3.2, 2));
    const psp = since > 0.7 ? Math.exp(-(since - 0.7) * 1.5) * Math.min(1, (since - 0.7) * 5) : 0.02;
    return [ca, glu, Math.max(0.03, psp)];
  };
  const startRun = (m) => {
    mode = m; runT0 = tNow;
    docked.forEach((v) => { v.scale.set(1, 1, 1); v.material.opacity = 1; v.material.transparent = false; });
    info.say?.(m === 'spike' ? 'Spike arrives: calcium floods in, a vesicle fuses, glutamate crosses…' : 'Glutamate released directly into the gap…', 3.5);
  };
  info.actions = [
    { id: 'spike', label: 'Send a spike', run: () => startRun('spike') },
    { id: 'glutamate', label: 'Send glutamate', run: () => startRun('glutamate') },
  ];
  info.labels = [
    { t: 'Vesicles', p: V3(-1.35, 1.35, 0.2) },
    { t: 'Gap, 20 nm', p: V3(1.15, 0.05, 0) },
    { t: 'Receptors', p: V3(-0.75, -0.5, 0.2) },
    { t: 'Spine: receives', p: V3(1.25, -1.15, 0) },
    { t: 'Mitochondrion', p: V3(-1.6, 0.75, -0.3) },
  ];
  info.update = (dt) => {
    tNow += dt;
    const since = tNow - runT0;
    const active = since < 2.6 && mode !== 'idle';
    // calcium particles rush to docked vesicles
    caSeeds.forEach((s, i) => {
      if (!active || mode !== 'spike') { pPos[i * 3 + 1] = 999; return; }
      const p = THREE.MathUtils.clamp((since - s.off) / 0.35, 0, 1);
      const e = p * p;
      pPos[i * 3] = s.x + (s.tx - s.x) * e;
      pPos[i * 3 + 1] = s.y + (s.ty - s.y) * e;
      pPos[i * 3 + 2] = s.z + (s.tz - s.z) * e;
      if (p >= 1) pPos[i * 3 + 1] = 999;
    });
    pGeo.attributes.position.needsUpdate = true;
    const gluStart = mode === 'spike' ? 0.38 : 0.05;
    gluSeeds.forEach((s, i) => {
      if (!active || since < gluStart) { gPos[i * 3 + 1] = 999; return; }
      const p = THREE.MathUtils.clamp((since - gluStart - s.off) / 0.55, 0, 1);
      const e = 1 - Math.pow(1 - p, 2);
      gPos[i * 3] = s.x + (s.tx - s.x) * e + Math.sin(tNow * 9 + i) * 0.03 * (1 - p);
      gPos[i * 3 + 1] = s.y + (s.ty - s.y) * e;
      gPos[i * 3 + 2] = s.z + (s.tz - s.z) * e;
      if (p >= 1) gPos[i * 3 + 1] = 999;
    });
    gluGeo.attributes.position.needsUpdate = true;
    if (active && mode === 'spike' && since > 0.38 && since < 0.62) {
      const k = (since - 0.38) / 0.24;
      docked.forEach((v, i) => { const kk = THREE.MathUtils.clamp(k * 1.4 - i * 0.15, 0, 1); v.scale.set(1 + kk * 0.7, 1 - kk * 0.75, 1 + kk * 0.7); });
    }
    const [ca, glu, psp] = signals(tNow);
    spineMat.emissiveIntensity = 0.25 + psp * 1.5;
    psd.material.emissive = new THREE.Color(0x4a3d80);
    psd.material.emissiveIntensity = 0.2 + psp * 1.2;
    buf.push([ca, glu, psp]);
    if (buf.length > 420) buf.shift();
  };
  info.drawScope = (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#14100c'; g.fillRect(0, 0, w, h);
    const cols = ['#4fe0b0', '#8ef08e', '#f0b24e'];
    cols.forEach((c, ci) => {
      g.strokeStyle = c; g.lineWidth = 1.6; g.beginPath();
      buf.forEach((row, i) => {
        const x = (w * i) / 419, y = h * (0.94 - 0.86 * Math.min(1, row[ci]));
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      });
      g.stroke();
    });
  };
  info.defaultInfo = 'gap';
  return info;
}

function makeChannel(x, color, hgt, part, dome = false) {
  const g = new THREE.Group();
  const mat = std(color, { roughness: 0.45 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, hgt, 10), mat);
    col.position.set(Math.cos(a) * 0.17, 0, Math.sin(a) * 0.17);
    tag(col, part);
    g.add(col);
  }
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.2, 0.22, 14, 1, true), mat);
  top.position.y = hgt / 2 + 0.08;
  tag(top, part);
  g.add(top);
  if (dome) {
    const d = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat);
    d.position.y = hgt / 2 + 0.16;
    tag(d, part);
    g.add(d);
  }
  const bot = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.07, 8, 16), mat);
  bot.rotation.x = Math.PI / 2;
  bot.position.y = -hgt / 2;
  tag(bot, part);
  g.add(bot);
  g.position.x = x;
  return g;
}

function buildMembrane() {
  const group = new THREE.Group();
  const info = { group, actions: [], labels: [], scopeTitle: 'Membrane voltage', scopeNote: 'Gold: Na⁺ rushes in (upstroke). Violet: K⁺ leaves (reset). Dashed: rest ≈ −65 mV.' };
  const slab = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.3, 2.6), std(0xcbb27a, { transparent: true, opacity: 0.16, roughness: 0.9 }));
  tag(slab, 'lipid');
  group.add(slab);
  const headGeo = new THREE.SphereGeometry(0.06, 8, 6);
  const heads = new THREE.InstancedMesh(headGeo, std(0xd8b36a, { roughness: 0.6 }), 30 * 12 * 2);
  tag(heads, 'lipid');
  {
    const m4 = new THREE.Matrix4();
    let k = 0;
    for (const sy of [1, -1]) for (let ix = 0; ix < 30; ix++) for (let iz = 0; iz < 12; iz++) {
      m4.makeTranslation(-3.7 + ix * 0.255, sy * 0.19, -1.3 + iz * 0.235);
      heads.setMatrixAt(k++, m4);
    }
  }
  group.add(heads);
  const nav = makeChannel(-1.35, 0xe8a94a, 1.05, 'nav');
  const kv = makeChannel(0, 0x9b7ed9, 0.95, 'kv');
  const ampa = makeChannel(1.35, 0x7fb069, 1.1, 'ampa', true);
  group.add(nav, kv, ampa);
  // ion pools
  const ionGeo = new THREE.SphereGeometry(0.075, 10, 8);
  const pools = { Na: [], K: [], Cl: [] };
  const mkPool = (kind, color, n, yRange) => {
    const mat = std(color, { roughness: 0.35, emissive: color, emissiveIntensity: 0.25 });
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(ionGeo, mat);
      m.position.set((Math.random() - 0.5) * 6.8, yRange[0] + Math.random() * (yRange[1] - yRange[0]), (Math.random() - 0.5) * 2.1);
      m.userData.home = m.position.clone();
      m.userData.kind = kind;
      m.userData.ph = Math.random() * 9;
      tag(m, kind === 'Na' ? 'sodium' : kind === 'K' ? 'potassium' : 'lipid');
      group.add(m);
      pools[kind].push(m);
    }
  };
  mkPool('Na', 0xf2b134, 22, [0.7, 2.1]);
  mkPool('K', 0xb58cf0, 22, [-2.1, -0.7]);
  mkPool('Cl', 0x3f8fa0, 10, [0.6, 1.9]);
  // a few K above too (intracellular side is below in this stylized cut)
  const runners = [];
  let vm = -65, tNow = 0, runT0 = -99, running = false;
  const trace = [];
  const vmAt = (s) => {
    if (!running) return -65 + Math.sin(tNow * 0.8) * 1.5;
    if (s < 0.5) return -65 + 105 * (s / 0.5) ** 1.5;
    if (s < 1.6) return 40 - 112 * ((s - 0.5) / 1.1);
    return -72 + 7 * Math.min(1, (s - 1.6) / 0.8);
  };
  info.actions = [
    { id: 'ap', label: 'Run an action potential', on: () => running && tNow - runT0 < 3.2, run: () => {
      if (running && tNow - runT0 < 3.2) return;
      running = true; runT0 = tNow;
      runners.length = 0;
      const na = pools.Na.slice(0, 8), kk = pools.K.slice(0, 8);
      na.forEach((m, i) => runners.push({ m, kind: 'Na', delay: i * 0.05, home: m.userData.home.clone() }));
      kk.forEach((m, i) => runners.push({ m, kind: 'K', delay: 0.6 + i * 0.09, home: m.userData.home.clone() }));
      info.say?.('Depolarization: sodium channels open first, voltage rockets up — then potassium channels open and reset it.', 4);
    } },
  ];
  info.labels = [
    { t: 'Na⁺ outside · 145 mM', p: V3(-3.1, 1.75, 0), plain: true },
    { t: 'Lipid bilayer', p: V3(3.15, 0.35, 0) },
    { t: 'K⁺ inside · 140 mM', p: V3(-3.1, -1.75, 0), plain: true },
  ];
  info.update = (dt) => {
    tNow += dt;
    const s = tNow - runT0;
    if (running && s > 3.4) { running = false; runners.forEach((r) => r.m.position.copy(r.home)); runners.length = 0; }
    vm = vmAt(s);
    trace.push({ t: tNow, v: vm });
    while (trace.length && trace[0].t < tNow - 3) trace.shift();
    heads.position.y = Math.sin(tNow * 0.9) * 0.012;
    slab.position.y = Math.sin(tNow * 0.9) * 0.012;
    const byHome = new Map(runners.map((r) => [r.m, r]));
    for (const kind of ['Na', 'K', 'Cl']) {
      for (const m of pools[kind]) {
        const r = byHome.get(m);
        const home = m.userData.home;
        const jx = Math.sin(tNow * 1.7 + m.userData.ph) * 0.05, jy = Math.cos(tNow * 1.3 + m.userData.ph * 2) * 0.05;
        if (!r) { m.position.set(home.x + jx, home.y + jy, home.z); continue; }
        const p = THREE.MathUtils.clamp((s - r.delay) / 0.5, 0, 1);
        const chX = r.kind === 'Na' ? -1.35 : 0;
        const fromY = r.kind === 'Na' ? 0.85 : -0.85;
        const toY = r.kind === 'Na' ? -0.85 : 0.85;
        if (p <= 0) { m.position.set(home.x + jx, home.y + jy, home.z); continue; }
        const gather = Math.min(1, p * 2);
        const midX = home.x + (chX - home.x) * gather;
        const midY = home.y + (fromY - home.y) * gather;
        const through = THREE.MathUtils.clamp((p - 0.35) / 0.65, 0, 1);
        m.position.set(midX + (chX - midX) * through, midY + (toY - midY) * through, home.z * (1 - through * 0.6));
      }
    }
  };
  info.drawScope = (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#14100c'; g.fillRect(0, 0, w, h);
    const Y = (v) => h * (1 - (v + 85) / 140);
    g.strokeStyle = 'rgba(255,255,255,.18)'; g.setLineDash([4, 4]);
    g.beginPath(); g.moveTo(0, Y(-65)); g.lineTo(w, Y(-65)); g.stroke(); g.setLineDash([]);
    g.strokeStyle = '#f3ede2'; g.lineWidth = 1.8; g.beginPath();
    trace.forEach((p, i) => {
      const x = (w * (p.t - (tNow - 3))) / 3;
      if (i === 0) g.moveTo(x, Y(p.v)); else g.lineTo(x, Y(p.v));
    });
    g.stroke();
    g.fillStyle = 'rgba(255,255,255,.55)'; g.font = '10px system-ui';
    g.fillText('-65 mV rest', 6, Y(-65) - 4);
  };
  info.defaultInfo = 'lipid';
  return info;
}

function buildPore() {
  const group = new THREE.Group();
  const info = { group, actions: [], labels: [], scopeTitle: 'Ions through the pore', scopeNote: 'Potassium passes one by one. Sodium is refused at the filter.' };
  const subCols = [0x9b7ed9, 0x8a68c9, 0x7760b5, 0x65509c];
  [[-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]].forEach(([x, z], i) => {
    const ghost = i === 3;
    const sub = new THREE.Mesh(new THREE.BoxGeometry(0.62, 2.7, 0.62), std(subCols[i], { transparent: ghost, opacity: ghost ? 0.16 : 1, roughness: 0.5 }));
    sub.position.set(x, 0, z);
    sub.rotation.y = Math.PI / 4;
    tag(sub, 'subunit');
    group.add(sub);
  });
  for (let i = 0; i < 5; i++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.05, 8, 20), std(0xe8a94a, { emissive: 0x6e4510, emissiveIntensity: 0.7 }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 1.05 - i * 0.17;
    tag(ring, 'filter');
    group.add(ring);
  }
  const lumen = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 3.1, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0xf3ede2, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false }));
  tag(lumen, 'pore');
  group.add(lumen);
  // K+ queue single file
  const kMat = std(0xb58cf0, { emissive: 0x4a2d80, emissiveIntensity: 0.7 });
  const kGeo = new THREE.SphereGeometry(0.17, 16, 12);
  const kIons = [];
  for (let i = 0; i < 7; i++) {
    const m = new THREE.Mesh(kGeo, kMat);
    tag(m, 'potassium');
    group.add(m);
    kIons.push(m);
  }
  // waters near the mouth
  const waters = [];
  const oMat = std(0xd64541), hMat = std(0xf5f0e6);
  for (let i = 0; i < 10; i++) {
    const w = new THREE.Group();
    const o = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), oMat);
    const h1 = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), hMat); h1.position.set(0.11, 0.06, 0);
    const h2 = h1.clone(); h2.position.set(-0.05, 0.12, 0.05);
    w.add(o, h1, h2);
    const a = (i / 10) * Math.PI * 2;
    w.position.set(Math.cos(a) * 0.55, 1.45 + (i % 3) * 0.22, Math.sin(a) * 0.55);
    tag(o, 'water');
    group.add(w);
    waters.push({ g: w, home: w.position.clone(), ph: i * 1.7 });
  }
  // Na+ test ion
  const naMat = std(0xf2b134, { emissive: 0x7a5210, emissiveIntensity: 0.7 });
  const na = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), naMat);
  na.position.set(0.95, 1.7, 0.3);
  tag(na, 'sodium');
  group.add(na);
  let flowing = true, flowOff = 0, tNow = 0, naT0 = -99, naMode = 'idle', naCounted = false;
  let kThrough = 0, naRejected = 0;
  const trackEvents = [];
  info.actions = [
    { id: 'flow', label: 'Pause K⁺ flow', on: () => flowing, run: () => {
      flowing = !flowing;
      info.say?.(flowing ? 'Flow resumed — ions shuffle forward in single file.' : 'Flow paused. The queue holds its breath…', 3);
    } },
    { id: 'offerna', label: 'Offer a sodium ion', on: () => naMode !== 'idle', run: () => {
      if (naMode !== 'idle') return;
      naMode = 'offer'; naT0 = tNow;
      info.say?.('A sodium ion approaches the filter, still wearing its water shell…', 3);
    } },
  ];
  info.labels = [
    { t: 'Selectivity filter', p: V3(0.75, 0.85, 0.2) },
    { t: 'K⁺, single file', p: V3(-0.85, 0.1, 0) },
    { t: 'One subunit ghosted', p: V3(0.95, -0.9, 0.3), plain: true },
  ];
  info.update = (dt) => {
    tNow += dt;
    if (flowing) {
      const prev = Math.floor(flowOff / 0.52);
      flowOff += dt * 0.55;
      const now = Math.floor(flowOff / 0.52);
      if (now > prev) { kThrough++; trackEvents.push({ t: tNow, k: true }); }
    }
    kIons.forEach((m, i) => {
      const span = 3.4, spacing = 0.52;
      let y = 1.7 - ((flowOff + i * spacing) % span);
      if (y < -1.7) y += span;
      m.position.set(Math.sin(tNow * 2 + i) * 0.03, y, Math.cos(tNow * 1.7 + i) * 0.03);
    });
    for (const w of waters) {
      const near = 1 - THREE.MathUtils.clamp(Math.abs(w.home.y - 1.1) / 0.8, 0, 1);
      const push = flowing ? near * 0.16 : 0;
      w.g.position.set(w.home.x * (1 + push), w.home.y + Math.sin(tNow * 2 + w.ph) * 0.04, w.home.z * (1 + push));
      w.g.rotation.y = tNow * 0.4 + w.ph;
    }
    if (naMode === 'offer') {
      const s = tNow - naT0;
      if (s < 0.8) {
        const p = s / 0.8;
        na.position.x = 0.95 + (0.1 - 0.95) * p;
        na.position.z = 0.3 + (0.05 - 0.3) * p;
        na.position.y = 1.7 + (1.32 - 1.7) * p + Math.sin(tNow * 30) * 0.01;
      } else if (s < 1.3) {
        na.position.y = 1.32 + Math.sin(tNow * 34) * 0.035;
        na.position.x = 0.1 + Math.sin(tNow * 27) * 0.03;
        if (!naCounted) { naCounted = true; naRejected++; trackEvents.push({ t: tNow, k: false }); info.say?.('Rejected: the filter cannot repay sodium’s hydration shell. K⁺ passes ~1,000× more readily.', 4); }
      } else if (s < 2.2) {
        const p = (s - 1.3) / 0.9;
        na.position.x = 0.1 + (0.95 - 0.1) * p;
        na.position.y = 1.32 + (1.7 - 1.32) * p;
        na.position.z = 0.05 + (0.3 - 0.05) * p;
      } else { naMode = 'idle'; naCounted = false; }
    }
    while (trackEvents.length && trackEvents[0].t < tNow - 12) trackEvents.shift();
  };
  info.drawScope = (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#14100c'; g.fillRect(0, 0, w, h);
    g.font = '13px system-ui';
    g.fillStyle = '#d9c8ff';
    g.fillText(`K⁺ through: ${kThrough}`, 12, 32);
    g.fillStyle = '#ffd98a';
    g.fillText(`Na⁺ rejected: ${naRejected}`, 12, 56);
    g.fillStyle = 'rgba(255,255,255,.5)'; g.font = '10px system-ui';
    g.fillText(flowing ? 'flowing' : 'paused', 12, 76);
    // tick strip
    for (const e of trackEvents) {
      const x = w - ((tNow - e.t) / 12) * w;
      g.fillStyle = e.k ? '#b58cf0' : '#f2b134';
      g.fillRect(x, e.k ? 64 : 80, 3, 3);
    }
  };
  info.defaultInfo = 'filter';
  return info;
}

function buildIon() {
  const group = new THREE.Group();
  const info = { group, actions: [], labels: [], scopeTitle: 'Ionic radii', scopeNote: 'Bars: crystal ionic radius in ångströms. The highlighted bar is on screen.' };
  const spin = new THREE.Group();
  group.add(spin);
  const ionMat = std(0xb58cf0, { emissive: 0x3d2566, emissiveIntensity: 0.8, roughness: 0.3 });
  const ionMesh = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 24), ionMat);
  tag(ionMesh, 'ion');
  spin.add(ionMesh);
  const shell = new THREE.Group();
  spin.add(shell);
  const oMat = std(0xd64541, { roughness: 0.4 });
  const hMat = std(0xf5f0e6, { roughness: 0.4 });
  let current = 'K';
  const rebuildShell = (ion) => {
    shell.clear();
    for (let i = 0; i < ion.shellN; i++) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / ion.shellN);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      const dir = V3(Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta));
      const w = new THREE.Group();
      const o = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 10), oMat);
      o.position.copy(dir).multiplyScalar(1.16);
      tag(o, 'water');
      const h1 = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), hMat);
      h1.position.copy(dir).multiplyScalar(1.2).add(V3(0.12, 0.07, 0.04));
      const h2 = h1.clone();
      h2.position.copy(dir).multiplyScalar(1.2).add(V3(-0.05, 0.12, -0.07));
      w.add(o, h1, h2);
      shell.add(w);
    }
  };
  rebuildShell(IONS.K);
  const setIon = (key) => {
    current = key;
    const ion = IONS[key];
    ionMat.color.setHex(ion.color);
    ionMat.emissive.setHex(ion.color).multiplyScalar(0.35);
    ionMesh.scale.setScalar(0.62 + ion.radius * 0.35);
    rebuildShell(ion);
    info.showPart?.('ion', { dynamic: { t: `A single ion — ${ion.name}`, b: `${ion.note} Shown: ${ion.protons} protons, ${ion.electrons} electrons, crystal radius ${ion.radius} Å, with a hydration shell of ${ion.shellN} waters (first shell ≈${ion.shellD} away).` } });
    info.say?.(`${ion.name}: ${ion.protons} protons, ${ion.electrons} electrons.`, 3);
  };
  info.actions = Object.entries(IONS).map(([key, ion]) => ({
    id: `ion-${key}`, label: ion.label, group: 'Ion', on: () => current === key, run: () => setIon(key),
  }));
  info.actions.push({ id: 'sodium-offer', label: 'Offer a sodium ion', group: 'Ion', run: () => setIon('Na') });
  info.labels = [
    { t: 'Ion', p: V3(-0.95, 0.45, 0) },
    { t: 'Water shell', p: V3(1.3, 0.55, 0.3) },
  ];
  let tNow = 0;
  info.update = (dt) => {
    tNow += dt;
    spin.rotation.y += dt * 0.25;
    spin.rotation.x = Math.sin(tNow * 0.4) * 0.18;
    ionMesh.material.emissiveIntensity = 0.7 + Math.sin(tNow * 2) * 0.15;
  };
  info.drawScope = (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#14100c'; g.fillRect(0, 0, w, h);
    const entries = Object.entries(IONS);
    const bw = w / entries.length;
    entries.forEach(([key, ion], i) => {
      const bh = (ion.radius / 2) * (h - 34);
      g.fillStyle = key === current ? `#${ion.color.toString(16).padStart(6, '0')}` : 'rgba(255,255,255,.25)';
      g.fillRect(i * bw + bw * 0.22, h - 18 - bh, bw * 0.55, bh);
      g.fillStyle = 'rgba(255,255,255,.7)'; g.font = '10px system-ui';
      g.fillText(ion.label, i * bw + bw * 0.3, h - 5);
    });
  };
  info.defaultInfo = 'ion';
  info.onEnter = () => {};
  info.setIon = setIon;
  return info;
}

/* ─────────────────────────── lab factory ─────────────────────────── */

export function createScaleLab({ viewer, onOpenInAtlas } = {}) {
  const root = document.getElementById('scale-lab');
  const railEl = document.getElementById('lab-rail');
  const infoEl = document.getElementById('lab-info');
  const dockEl = document.getElementById('lab-dock');
  const captionEl = document.getElementById('lab-caption');
  const widthEl = document.getElementById('lab-width');
  const labelsEl = document.getElementById('lab-labels');
  const tipEl = document.getElementById('lab-tip');
  const scopeEl = document.getElementById('lab-scope');
  const scopeTitleEl = document.getElementById('lab-scope-title');
  const scopeNoteEl = document.getElementById('lab-scope-note');
  const scopeCanvas = document.getElementById('lab-scope-canvas');
  const fadeEl = document.getElementById('lab-fade');
  const btnHands = document.getElementById('lab-b-hands');
  const btnVR = document.getElementById('lab-b-vr');
  const btnLabels = document.getElementById('lab-b-labels');
  const reducedMotion = viewer?.prefersReducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let active = false;
  let levelIdx = 0;
  let built = {}; // id -> builder result
  let labRoot = null;
  let sources = null;
  let saved = null;
  let labelsOn = true;
  let transitionUntil = 0;
  let lastAutoAt = 0;
  let sayUntil = 0;
  let seq = null; // brain watch-it-work runner
  let brainState = { open: 0, openTarget: 0, glass: false, lobe: false };
  let scopeTimer = 0;
  let vr = null;
  let hands = null;

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const tmpV = new THREE.Vector3();

  function ensureSources() {
    if (sources) return sources;
    sources = new Map();
    fetch(`${import.meta.env?.BASE_URL || '/'}data/content/registries/sources.json`, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        for (const s of (j?.sources || [])) sources.set(s.id, s);
      })
      .catch(() => {});
    return sources;
  }

  function sourcesHtml(ids = []) {
    const items = ids.map((id) => {
      const s = sources?.get(id);
      if (!s) return `<li>${escHtml(id)}</li>`;
      const href = s.doi ? `https://doi.org/${s.doi}` : s.url || '';
      return `<li>${href ? `<a href="${escHtml(href)}" target="_blank" rel="noopener noreferrer">${escHtml(s.title)}</a>` : escHtml(s.title)}${s.year ? ` (${escHtml(s.year)})` : ''}</li>`;
    }).join('');
    return items ? `<details class="source-details"><summary>Sources (${ids.length})</summary><ul class="source-list">${items}</ul></details>` : '';
  }

  function say(text, secs = 4) {
    if (!captionEl) return;
    captionEl.textContent = text;
    sayUntil = performance.now() + secs * 1000;
    announceSR(text);
  }

  function showPart(partId, extra = {}) {
    const base = PART_INFO[partId] || PART_INFO.brain;
    const dyn = extra.dynamic || {};
    const t = dyn.t || base.t;
    const b = dyn.b || base.b;
    const k = dyn.k || base.k;
    const f = dyn.f || base.f;
    infoEl.innerHTML = `
      <div class="lab-info-kicker">${escHtml(k)}</div>
      <h3>${escHtml(t)}</h3>
      <p>${escHtml(b)}</p>
      ${f.length ? `<dl class="lab-facts">${f.map(([kk, vv]) => `<div><dt>${escHtml(kk)}</dt><dd>${escHtml(vv)}</dd></div>`).join('')}</dl>` : ''}
      ${sourcesHtml(base.sourceIds)}
      ${extra.atlasId ? `<button type="button" class="mini-btn active lab-open-atlas" data-lab-open-atlas="${escHtml(extra.atlasId)}">Open full entry in atlas ↗</button>` : ''}
    `;
    infoEl.querySelector('[data-lab-open-atlas]')?.addEventListener('click', () => {
      const id = extra.atlasId;
      close({ keepSilent: true });
      onOpenInAtlas?.(id);
    });
  }

  function currentBuilt() {
    return built[LEVELS[levelIdx].id] || null;
  }

  function renderRail() {
    railEl.innerHTML = LEVELS.map((l, i) => `
      <button type="button" class="lab-rail-btn${i === levelIdx ? ' active' : ''}" data-lab-level="${i}" ${i === levelIdx ? 'aria-current="step"' : ''} title="${escHtml(l.name)}">
        <span class="lab-rail-name">${escHtml(l.name)}</span><span class="lab-rail-w">${escHtml(fmtWidth(l.width))}</span>
      </button>`).join('');
    railEl.querySelectorAll('[data-lab-level]').forEach((b) => b.addEventListener('click', () => goTo(Number(b.dataset.labLevel))));
  }

  function renderDock() {
    const lvl = LEVELS[levelIdx];
    let actions = [];
    if (lvl.id === 'brain') actions = brainActions();
    else actions = currentBuilt()?.actions || [];
    let lastGroup = null;
    dockEl.innerHTML = actions.map((a) => {
      const head = a.group && a.group !== lastGroup ? `<span class="lab-dock-group">${escHtml(a.group)}</span>` : '';
      lastGroup = a.group || lastGroup;
      const on = (() => { try { return a.on?.(); } catch { return false; } })();
      return `${head}<button type="button" class="mini-btn${on ? ' active' : ''}" data-lab-action="${escHtml(a.id)}" aria-pressed="${on}">${escHtml(a.label)}</button>`;
    }).join('') || '<span class="lab-dock-none">Click a part to inspect it.</span>';
    dockEl.querySelectorAll('[data-lab-action]').forEach((b) => b.addEventListener('click', () => runAction(b.dataset.labAction)));
  }

  function refreshDockStates() {
    if (!active) return;
    const lvl = LEVELS[levelIdx];
    const actions = lvl.id === 'brain' ? brainActions() : currentBuilt()?.actions || [];
    dockEl.querySelectorAll('[data-lab-action]').forEach((b) => {
      const a = actions.find((x) => x.id === b.dataset.labAction);
      if (!a) return;
      let on = false;
      try { on = a.on?.(); } catch {}
      b.classList.toggle('active', Boolean(on));
      b.setAttribute('aria-pressed', String(Boolean(on)));
    });
  }

  function brainActions() {
    return [
      { id: 'open', label: 'Open the brain', group: 'Views', on: () => brainState.openTarget > 0, run: () => {
        brainState.openTarget = brainState.openTarget > 0 ? 0 : 1;
        say(brainState.openTarget ? 'Opened: structures separate so deep nuclei are revealed.' : 'Closed back into one continuous brain.', 3);
        renderDock();
      } },
      { id: 'glass', label: 'See-through', group: 'Views', on: () => brainState.glass, run: () => {
        brainState.glass = !brainState.glass;
        viewer.setCortexOpacity(brainState.glass ? 0.1 : 0.9);
        viewer.setSystemVisible('meninges_dura', !brainState.glass);
        say(brainState.glass ? 'See-through cortex: deep grey nuclei and tracts remain.' : 'Cortex opaque again.', 3);
        renderDock();
      } },
      { id: 'lobe', label: 'Colour by lobe', group: 'Views', on: () => brainState.lobe, run: () => {
        brainState.lobe = !brainState.lobe;
        viewer.setLobeColorMode(brainState.lobe);
        renderDock();
      } },
      { id: 'seq-see-face', label: 'See a face', group: 'Watch it work', on: () => seq?.id === 'seq-see-face', run: () => toggleSequence('see-face') },
      { id: 'seq-move-hand', label: 'Move the right hand', group: 'Watch it work', on: () => seq?.id === 'seq-move-hand', run: () => toggleSequence('move-hand') },
      { id: 'seq-hear-repeat', label: 'Hear and repeat a word', group: 'Watch it work', on: () => seq?.id === 'seq-hear-repeat', run: () => toggleSequence('hear-repeat') },
      { id: 'seq-store-memory', label: 'Store a memory', group: 'Watch it work', on: () => seq?.id === 'seq-store-memory', run: () => toggleSequence('store-memory') },
    ];
  }

  function runAction(id) {
    const lvl = LEVELS[levelIdx];
    const actions = lvl.id === 'brain' ? brainActions() : currentBuilt()?.actions || [];
    const a = actions.find((x) => x.id === id);
    if (!a) return;
    try { a.run?.(); } catch (e) { console.warn('lab action failed', e); }
    refreshDockStates();
  }

  /* ── Watch-it-work sequences (brain level) ── */
  let seqDataPromise = null;
  async function loadSequences() {
    if (!seqDataPromise) {
      seqDataPromise = (async () => {
        const [sens, circ] = await Promise.all([
          fetch(`${import.meta.env?.BASE_URL || '/'}data/content/pathways/sensory-pathways.json`, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
          fetch(`${import.meta.env?.BASE_URL || '/'}data/clinical/circuits.json`, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        ]);
        const byId = {};
        for (const p of sens?.pathways || []) {
          byId[p.id] = (p.steps || []).map((s) => ({ title: s.title, labels: s.atlasRef?.atlasLabels || [] })).filter((s) => s.labels.length);
        }
        const papez = (Array.isArray(circ) ? circ : []).find((c) => c.id === 'papez_circuit');
        byId['papez_circuit'] = (papez?.route || []).map((h) => ({ title: `${h.structure} — ${h.action || ''}`, labels: h.atlasLabel ? [h.atlasLabel] : [] })).filter((s) => s.labels.length);
        return byId;
      })();
    }
    return seqDataPromise;
  }
  const SEQ_DEFS = {
    'see-face': { path: 'sensory-sight', color: '#f59e0b', colorHex: '#f59e0b' },
    'move-hand': { path: 'integrative-executive-motor-reward', color: '#0f766e', colorHex: '#0f766e' },
    'hear-repeat': { path: 'sensory-hearing', color: '#2563eb', colorHex: '#2563eb' },
    'store-memory': { path: 'papez_circuit', color: '#7c3aed', colorHex: '#7c3aed' },
  };
  async function toggleSequence(key) {
    const defId = `seq-${key}`;
    if (seq?.id === defId) { stopSequence(true); renderDock(); return; }
    stopSequence(false);
    const data = await loadSequences();
    const steps = data[SEQ_DEFS[key].path];
    if (!steps?.length) { say('That pathway data is unavailable right now.', 3); return; }
    seq = { id: defId, key, steps, idx: -1, nextAt: performance.now() + 60, def: SEQ_DEFS[key] };
    renderDock();
  }
  function stopSequence(manual) {
    if (seq) viewer.clearHighlights?.();
    seq = null;
    if (manual) say('Sequence stopped.', 2);
  }
  function stepSequence(now) {
    if (!seq || now < seq.nextAt) return;
    seq.idx++;
    if (seq.idx >= seq.steps.length) {
      viewer.clearHighlights?.();
      say('Done — that is one everyday function, region by region. Pick another below, or scroll in to dive deeper.', 5);
      seq = null;
      renderDock();
      return;
    }
    const step = seq.steps[seq.idx];
    viewer.applyHighlightSet?.({ labels: step.labels, colorHex: seq.def.colorHex, ghost: 0.08, focus: false, fly: false });
    say(`${seq.idx + 1}/${seq.steps.length} · ${step.title}`, 1.6);
    seq.nextAt = now + 1600;
  }

  /* ── level construction / switching ── */
  function ensureBuilt(id) {
    if (built[id]) return built[id];
    let b = null;
    if (id === 'tissue') b = buildTissue();
    else if (id === 'neuron') b = buildNeuron(reducedMotion);
    else if (id === 'synapse') b = buildSynapse();
    else if (id === 'membrane') b = buildMembrane();
    else if (id === 'pore') b = buildPore();
    else if (id === 'ion') b = buildIon();
    if (b) {
      b.say = say;
      b.showPart = (part, extra) => showPart(part, extra);
      b.group.visible = false;
      labRoot.add(b.group);
      built[id] = b;
    }
    return b;
  }

  function levelDist(idx) {
    if (idx === 0) {
      const s = viewer.getModelSize?.() || 0;
      return s > 0 ? s * 1.15 : 2.2;
    }
    return LEVELS[idx].dist;
  }

  function setCameraForLevel(idx, preserveDir = false) {
    viewer.cancelCameraTransition?.();
    const lvl = LEVELS[idx];
    let target = V3(0, 0, 0);
    if (idx === 0) {
      try {
        const c = viewer.getModelCenter?.();
        if (c) {
          target = c.clone ? c.clone() : V3(c.x || 0, c.y || 0, c.z || 0);
          // bbox centre is dragged down by the long cranial vessels; bias up toward the cerebrum
          target.y += (viewer.getModelSize?.() || 0) * 0.16;
        }
      } catch {}
    }
    let dir;
    if (preserveDir) {
      dir = viewer.camera.position.clone().sub(viewer.controls.target).normalize();
    } else {
      const az = lvl.az, pol = lvl.pol;
      dir = V3(Math.sin(pol) * Math.sin(az), Math.cos(pol), Math.sin(pol) * Math.cos(az));
    }
    viewer.controls.target.copy(target);
    viewer.camera.position.copy(target).addScaledVector(dir, levelDist(idx));
    viewer.camera.lookAt(target);
  }

  function goTo(idx, opts = {}) {
    idx = THREE.MathUtils.clamp(idx, 0, LEVELS.length - 1);
    if (idx === levelIdx && built[LEVELS[idx].id]) { renderRail(); return; }
    const prev = LEVELS[levelIdx];
    stopSequence(false);
    fadeEl.classList.add('on');
    transitionUntil = performance.now() + 240;
    setTimeout(() => {
      levelIdx = idx;
      const lvl = LEVELS[idx];
      // visibility swap
      viewer.setModelVisible(idx === 0);
      for (const [id, b] of Object.entries(built)) b.group.visible = id === lvl.id;
      if (idx > 0) ensureBuilt(lvl.id)?.group && (built[lvl.id].group.visible = true);
      const b = currentBuilt();
      if (b) b.group.visible = true;
      // scene mood
      viewer.scene.background = new THREE.Color(lvl.bg);
      viewer.scene.fog = idx === 0 ? new THREE.FogExp2(0xefe8da, 0.026) : new THREE.FogExp2(lvl.bg, 0.012);
      // camera (saved atlas camera is restored on close(), not on lab level changes)
      if (idx === 0 || !saved?.cam) {
        setCameraForLevel(idx, opts.preserveDir);
      } else {
        setCameraForLevel(idx, opts.preserveDir);
      }
      // per-level zoom limits: close enough at the brain dives into tissue;
      // far enough at any deeper level climbs back out
      viewer.controls.minDistance = levelDist(idx) * 0.16;
      viewer.controls.maxDistance = levelDist(idx) * 1.8;
      // UI
      renderRail();
      renderDock();
      const defPart = idx === 0 ? 'brain' : (b?.defaultInfo || 'brain');
      showPart(defPart);
      scopeEl.hidden = idx === 0 || !b?.scopeTitle;
      if (b?.scopeTitle) { scopeTitleEl.textContent = b.scopeTitle; scopeNoteEl.textContent = b.scopeNote || ''; }
      rebuildLabels();
      updateWidth();
      if (b?.onEnter) { try { b.onEnter(); } catch {} }
      say(`${lvl.name} — ${fmtWidth(lvl.width)} across. ${opts.hint || ''}`.trim(), 3.5);
      fadeEl.classList.remove('on');
    }, 190);
  }

  function updateWidth() {
    if (!active) return;
    const lvl = LEVELS[levelIdx];
    const dist = viewer.camera.position.distanceTo(viewer.controls.target);
    let w = lvl.width * (dist / levelDist(levelIdx));
    const prevW = levelIdx > 0 ? LEVELS[levelIdx - 1].width : Infinity;
    const nextW = levelIdx < LEVELS.length - 1 ? LEVELS[levelIdx + 1].width : 0;
    w = THREE.MathUtils.clamp(w, nextW * 0.7 || lvl.width * 0.3, Math.min(prevW * 1.3, lvl.width * 3.2));
    widthEl.textContent = `${fmtWidth(w)} across · ${lvl.name}`;
  }

  function rebuildLabels() {
    labelsEl.innerHTML = '';
    if (!labelsOn) return;
    let defs = [];
    const lvl = LEVELS[levelIdx];
    if (lvl.id === 'brain') {
      const labelDefs = [
        { t: 'Frontal lobe', candidates: ['Superior frontal gyrus', 'Middle frontal gyrus'] },
        { t: 'Temporal lobe', candidates: ['Inferior temporal gyrus'] },
        { t: 'Parietal lobe', candidates: ['Superior parietal lobule', 'Precuneus'] },
        { t: 'Occipital lobe', candidates: ['Lingual gyrus', 'Cuneus'] },
        { t: 'Cerebellum', candidates: ['Tonsil of cerebellum'] },
        { t: 'Hippocampus', candidates: ['Hippocampus'] },
      ];
      for (const d of labelDefs) {
        const c = viewer.getCentroidForLabels?.(d.candidates);
        if (c) defs.push({ t: d.t, p: c.clone() });
      }
    } else {
      defs = currentBuilt()?.labels || [];
    }
    for (const d of defs) {
      const el = document.createElement('span');
      el.className = `lab-label${d.plain ? ' plain' : ''}`;
      el.textContent = d.t;
      el._p = d.p;
      labelsEl.appendChild(el);
    }
  }

  function updateLabels() {
    if (!labelsOn || !active) return;
    const w = window.innerWidth, h = window.innerHeight;
    const lvl = LEVELS[levelIdx];
    const b = currentBuilt();
    for (const el of labelsEl.children) {
      tmpV.copy(el._p);
      if (lvl.id !== 'brain' && b?.group) b.group.localToWorld(tmpV);
      const dist = tmpV.distanceTo(viewer.camera.position);
      tmpV.project(viewer.camera);
      if (tmpV.z > 1 || tmpV.x < -1.05 || tmpV.x > 1.05 || tmpV.y < -1.05 || tmpV.y > 1.05) { el.style.display = 'none'; continue; }
      el.style.display = '';
      const x = (tmpV.x * 0.5 + 0.5) * w;
      const y = (-tmpV.y * 0.5 + 0.5) * h;
      el.style.opacity = String(THREE.MathUtils.clamp(1.6 - dist / 7, 0.25, 1));
      el.style.transform = `translate(-50%,-130%) translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
    }
  }

  /* ── picking (lab surfaces) ── */
  function castAt(clientX, clientY) {
    const rect = viewer.renderer.domElement.getBoundingClientRect();
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, viewer.camera);
    const lvl = LEVELS[levelIdx];
    if (lvl.id === 'brain') {
      const hits = raycaster.intersectObjects(viewer.getAnatomyMeshes().filter((m) => m.visible), false);
      return hits[0] || null;
    }
    const b = currentBuilt();
    if (!b) return null;
    const hits = raycaster.intersectObject(b.group, true);
    return hits[0] || null;
  }

  function partFromHit(hit) {
    let o = hit?.object;
    while (o) {
      if (o.userData?.labPart) return { part: o.userData.labPart, ud: o.userData, obj: o };
      o = o.parent;
    }
    return null;
  }

  function selectAt(clientX, clientY) {
    const hit = castAt(clientX, clientY);
    if (!hit) return false;
    const lvl = LEVELS[levelIdx];
    if (lvl.id === 'brain') {
      const anat = hit.object.userData?.anat;
      if (!anat) return false;
      showPart('brain-structure', {
        atlasId: anat.id,
        dynamic: {
          t: anat.label,
          k: [anat.region, anat.side].filter(Boolean).join(' · ') || 'Brain structure',
          b: PART_INFO['brain-structure'].b,
          f: [['Open below for the full entry', anat.label]],
        },
      });
      return true;
    }
    const found = partFromHit(hit);
    if (!found) return false;
    const b = currentBuilt();
    let handled = false;
    try { handled = b?.clickPart?.(found.part, found.ud) || false; } catch {}
    showPart(found.part);
    return handled || true;
  }

  /* ── hands (MediaPipe) ── */
  const camEl = document.getElementById('lab-cam');
  const camVideo = document.getElementById('lab-cam-video');
  const camCanvas = document.getElementById('lab-cam-canvas');
  const camModeEl = document.getElementById('lab-cam-mode');
  const guideEl = document.getElementById('lab-guide');
  const cursorEl = document.getElementById('lab-cursor');
  const cursorRing = cursorEl?.querySelector('.lab-cursor-ring');
  const HAND_MODES = {
    none: 'Show one hand to the camera.',
    rest: 'Resting. Point, pinch, or make a fist.',
    point: 'Hold still on something to select it.',
    grab: 'Holding. Move your hand to turn it.',
    in: 'Going in. Open your hand to stop.',
    out: 'Going out. Open your hand to stop.',
    pinch: 'Pinch — tap to select; pinch-hold to dive deeper.',
    pinch2: 'Two hands — spread to go in, together to go out.',
    dive: 'Two-finger point (✌️) — hold to dive deeper.',
  };
  for (const [mode, glyph, label] of [['in', '👍', 'Go in'], ['out', '👎', 'Go out'], ['grab', '✊', 'Grab and turn'], ['point', '☝️', 'Point and hold to select'], ['pinch', '🤏', 'Pinch to select'], ['pinch2', '🤏', 'Two hands: spread to zoom'], ['dive', '✌️', 'Two-finger point → dive deeper'], ['swipe', '↔️', 'Fist swipe → change scale']]) {
    const li = document.createElement('li');
    li.dataset.m = mode;
    li.innerHTML = `<span aria-hidden="true">${glyph}</span> ${escHtml(label)}`;
    guideEl?.appendChild(li);
  }
  function setHandMode(mode) {
    if (camModeEl) camModeEl.textContent = HAND_MODES[mode] || HAND_MODES.none;
    guideEl?.querySelectorAll('li').forEach((li) => li.classList.toggle('active', li.dataset.m === mode));
    if (mode !== 'point' && mode !== 'pinch' && mode !== 'dive') cursorEl.hidden = true;
  }
  function rotateCamera(dAz, dPol) {
    const off = viewer.camera.position.clone().sub(viewer.controls.target);
    const sph = new THREE.Spherical().setFromVector3(off);
    sph.theta -= dAz;
    sph.phi = THREE.MathUtils.clamp(sph.phi - dPol, 0.15, Math.PI - 0.15);
    viewer.camera.position.copy(viewer.controls.target).add(new THREE.Vector3().setFromSpherical(sph));
  }
  function dollyCamera(factor) {
    const off = viewer.camera.position.clone().sub(viewer.controls.target);
    const rest = levelDist(levelIdx);
    const len = THREE.MathUtils.clamp(off.length() * factor, rest * 0.16, rest * 1.8);
    viewer.camera.position.copy(viewer.controls.target).addScaledVector(off.normalize(), len);
  }
  function classifyHand(lm) {
    const ext = (tip, pip) => lm[tip].y < lm[pip].y;
    const fingers = [ext(8, 6), ext(12, 10), ext(16, 14), ext(20, 18)];
    const count = fingers.filter(Boolean).length;
    const handSize = Math.hypot(lm[9].x - lm[0].x, lm[9].y - lm[0].y) || 0.001;
    if (Math.hypot(lm[4].x - lm[8].x, lm[4].y - lm[8].y) < handSize * 0.38) return 'pinch';
    if (fingers[0] && fingers[1] && !fingers[2]) return 'dive';
    if (fingers[0] && !fingers[1]) return 'point';
    if (count >= 3) return 'open';
    if (count >= 1) return 'rest';
    // no fingers extended: fist, unless thumb clearly up/down
    const dy = (lm[4].y - lm[2].y) / handSize;
    const dx = Math.abs(lm[4].x - lm[2].x) / handSize;
    if (dy < -1.1 && Math.abs(dy) > dx * 1.1) return 'in';
    if (dy > 1.1 && Math.abs(dy) > dx * 1.1) return 'out';
    return 'grab';
  }
  const camCloseBtn = document.getElementById('lab-cam-close');
  const camRetryBtn = document.getElementById('lab-cam-retry');
  function setCamStatus(text, showRetry = false) {
    if (camModeEl) camModeEl.textContent = text;
    if (camRetryBtn) camRetryBtn.hidden = !showRetry;
  }
  async function startHands() {
    if (hands) { stopHands(); return; }
    camEl.hidden = false;
    if (camRetryBtn) camRetryBtn.hidden = true;
    btnHands.classList.add('active');
    btnHands.setAttribute('aria-pressed', 'true');
    setCamStatus('Starting camera…', false);
    const stop = ({ hidePanel = true } = {}) => {
      hands?.raf && cancelAnimationFrame(hands.raf);
      hands?.stream?.getTracks().forEach((t) => t.stop());
      if (camVideo) {
        try { camVideo.pause(); } catch {}
        camVideo.srcObject = null;
      }
      try { hands?.det?.close?.(); } catch {}
      const g = camCanvas?.getContext('2d');
      if (g) g.clearRect(0, 0, camCanvas.width || 160, camCanvas.height || 120);
      hands = null;
      if (hidePanel) camEl.hidden = true;
      cursorEl.hidden = true;
      if (camRetryBtn) camRetryBtn.hidden = true;
      btnHands.classList.remove('active');
      btnHands.setAttribute('aria-pressed', 'false');
    };
    const session = { stop, stream: null, det: null, raf: null };
    hands = session;
    try {
      const stream = await openWebcamStream(camVideo);
      if (hands !== session) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      session.stream = stream;
    } catch (e) {
      const msg = describeCameraError(e);
      stop({ hidePanel: false });
      setCamStatus(msg, true);
      console.warn('hand control camera error', e);
      return;
    }
    setCamStatus('Camera active. Loading hand-tracking model…', false);
    try {
      const det = await loadHandLandmarker();
      if (hands !== session) {
        try { det?.close?.(); } catch {}
        return;
      }
      session.det = det;
    } catch (e) {
      // Keep the live webcam preview running so user sees the camera works.
      const msg = `Camera is live, but hand tracking failed to load (${e?.message || e}). Check internet or ad-blockers, then tap Retry.`;
      setCamStatus(msg, true);
      console.warn('hand control model error', e);
      return;
    }
    setHandMode('none');
    const st = { shape: 'none', stable: 0, cand: null, still: 0, anchor: null, fired: false, pinchFired: false, lastTip: null, frame: 0, smoothTip: null, prevPinchDist: null, lastVideoTime: -1, lastTs: 0, pinchSince: 0, holdFired: false, swipeAccum: 0, lastSwipeAt: 0, diveFired: false };
    const smooth = (raw) => {
      if (!st.smoothTip || Math.hypot(raw.x - st.smoothTip.x, raw.y - st.smoothTip.y) > 140) st.smoothTip = { ...raw };
      else {
        st.smoothTip.x += (raw.x - st.smoothTip.x) * 0.45;
        st.smoothTip.y += (raw.y - st.smoothTip.y) * 0.45;
      }
      return st.smoothTip;
    };
    const loop = () => {
      if (hands !== session || !session.det) return;
      session.raf = requestAnimationFrame(loop);
      if (!active || !camVideo || camVideo.readyState < 2) return;
      if (camVideo.currentTime === st.lastVideoTime) return;
      st.lastVideoTime = camVideo.currentTime;
      const ts = Math.max(st.lastTs + 1, performance.now());
      st.lastTs = ts;
      let result;
      try { result = session.det.detectForVideo(camVideo, ts); } catch { return; }
      const allLm = result?.landmarks || [];
      const lm = allLm[0];
      const g = camCanvas.getContext('2d');
      if (g) {
        g.clearRect(0, 0, 160, 120);
        g.fillStyle = '#f0b24e';
        g.strokeStyle = 'rgba(20, 16, 12, 0.7)';
        g.lineWidth = 1;
        // Mirror x to align with the mirrored <video> behind this overlay canvas.
        for (const hand of allLm) {
          for (const p of hand) {
            g.beginPath();
            g.arc((1 - p.x) * 160, p.y * 120, 2.5, 0, Math.PI * 2);
            g.fill();
            g.stroke();
          }
        }
      }
      if (allLm.length >= 2) {
        const a = allLm[0][8], b = allLm[1][8];
        const dist = Math.hypot(((1 - a.x) - (1 - b.x)) * window.innerWidth, (a.y - b.y) * window.innerHeight);
        if (st.prevPinchDist && dist > 10) {
          const ratio = THREE.MathUtils.clamp(st.prevPinchDist / dist, 0.94, 1.06);
          dollyCamera(Math.pow(ratio, 0.6));
        }
        st.prevPinchDist = dist;
        if (st.shape !== 'pinch2') { st.shape = 'pinch2'; setHandMode('pinch2'); }
        return;
      }
      st.prevPinchDist = null;
      if (!lm) { if (st.shape !== 'none') { st.shape = 'none'; setHandMode('none'); } st.cand = null; st.stable = 0; st.smoothTip = null; return; }
      const shape = classifyHand(lm);
      if (shape === st.cand) st.stable++; else { st.cand = shape; st.stable = 0; st.still = 0; st.fired = false; st.pinchFired = false; st.holdFired = false; st.pinchSince = 0; st.diveFired = false; st.swipeAccum = 0; st.anchor = null; }
      if (st.stable < 3) return;
      if (shape !== st.shape) { st.shape = shape; setHandMode(shape === 'open' ? 'rest' : shape); }
      if (shape === 'in') dollyCamera(0.985);
      else if (shape === 'out') dollyCamera(1.015);
      else if (shape === 'pinch') {
        const mid = smooth({
          x: (1 - (lm[4].x + lm[8].x) / 2) * window.innerWidth,
          y: ((lm[4].y + lm[8].y) / 2) * window.innerHeight,
        });
        cursorEl.hidden = false;
        cursorEl.style.transform = `translate(${mid.x - 32}px, ${mid.y - 32}px)`;
        if (cursorRing) cursorRing.style.strokeDashoffset = '0';
        const nowP = performance.now();
        if (!st.pinchSince) st.pinchSince = nowP;
        const dom = document.elementFromPoint(mid.x, mid.y)?.closest?.('button, a, summary, [role="tab"]');
        if (dom) {
          if (!st.pinchFired) { st.pinchFired = true; dom.click(); }
        } else {
          if (!st.pinchFired) { st.pinchFired = true; selectAt(mid.x, mid.y); }
          if (!st.holdFired && levelIdx < LEVELS.length - 1 && nowP - st.pinchSince > 850) {
            st.holdFired = true;
            goTo(levelIdx + 1, { preserveDir: true, hint: `Pinch-hold dove deeper into ${LEVELS[levelIdx + 1].name}.` });
          }
        }
      }
      else if (shape === 'grab') {
        const tip = smooth({ x: (1 - lm[8].x) * window.innerWidth, y: lm[8].y * window.innerHeight });
        if (st.lastTip) {
          const dx = tip.x - st.lastTip.x;
          rotateCamera(dx * 0.004, (tip.y - st.lastTip.y) * 0.004);
          st.swipeAccum += dx;
          const nowS = performance.now();
          if (Math.abs(st.swipeAccum) > 170 && nowS - st.lastSwipeAt > 1100) {
            st.lastSwipeAt = nowS;
            goTo(levelIdx + (st.swipeAccum > 0 ? 1 : -1), { preserveDir: true });
            st.swipeAccum = 0;
          }
        }
        st.lastTip = { ...tip };
      } else if (shape === 'dive') {
        const mid = smooth({
          x: (1 - (lm[8].x + lm[12].x) / 2) * window.innerWidth,
          y: ((lm[8].y + lm[12].y) / 2) * window.innerHeight,
        });
        cursorEl.hidden = false;
        cursorEl.style.transform = `translate(${mid.x - 32}px, ${mid.y - 32}px)`;
        if (!st.anchor || Math.hypot(mid.x - st.anchor.x, mid.y - st.anchor.y) > 26) { st.anchor = { ...mid }; st.still = 0; st.diveFired = false; }
        else st.still += 1 / 30;
        const prog = THREE.MathUtils.clamp(st.still / 0.8, 0, 1);
        if (cursorRing) cursorRing.style.strokeDashoffset = String(100 - prog * 100);
        if (!st.diveFired && st.still >= 0.8 && levelIdx < LEVELS.length - 1) {
          st.diveFired = true;
          goTo(levelIdx + 1, { preserveDir: true, hint: `✌️ Deep dive into ${LEVELS[levelIdx + 1].name}.` });
        }
      } else if (shape === 'point') {
        const tip = smooth({ x: (1 - lm[8].x) * window.innerWidth, y: lm[8].y * window.innerHeight });
        cursorEl.hidden = false;
        cursorEl.style.transform = `translate(${tip.x - 32}px, ${tip.y - 32}px)`;
        if (!st.anchor || Math.hypot(tip.x - st.anchor.x, tip.y - st.anchor.y) > 26) { st.anchor = tip; st.still = 0; st.fired = false; }
        else st.still += 1 / 30;
        const prog = THREE.MathUtils.clamp((st.still - 0.2) / 0.7, 0, 1);
        if (cursorRing) cursorRing.style.strokeDashoffset = String(100 - prog * 100);
        if (!st.fired && st.still >= 0.9) { st.fired = true; selectAt(tip.x, tip.y); }
      }
      if (shape !== 'grab') st.lastTip = null;
    };
    session.raf = requestAnimationFrame(loop);
  }
  function stopHands() { hands?.stop?.(); }
  camCloseBtn?.addEventListener('click', () => {
    stopHands();
    camEl.hidden = true;
  });
  camRetryBtn?.addEventListener('click', () => {
    stopHands();
    startHands();
  });

  /* ── VR (WebXR) ── */
  if (navigator.xr?.isSessionSupported) {
    navigator.xr.isSessionSupported('immersive-vr').then((ok) => { if (ok) btnVR.hidden = false; }).catch(() => {});
  }
  async function enterVR() {
    if (vr) return;
    const renderer = viewer.renderer;
    let session;
    try {
      session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'hand-tracking', 'bounded-floor'] });
    } catch (e) {
      say(`The headset did not start. ${e.message || e}`, 4);
      return;
    }
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType('local-floor');
    const stage = new THREE.Group();
    // move world under a stage group by reparenting scene children we own
    const moved = [];
    const stageables = [viewer.getModelRoot?.(), labRoot, viewer.overlayGroup].filter(Boolean);
    const orig = stageables.map((o) => ({ o, parent: o.parent, pos: o.position.clone(), scl: o.scale.clone() }));
    orig.forEach(({ o, parent }) => { parent?.remove(o); stage.add(o); });
    stage.position.set(0, 1.28, -1.15);
    stage.scale.setScalar(0.34);
    viewer.scene.add(stage);
    await renderer.xr.setSession(session);
    viewer.controls.enabled = false;
    viewer.setLoopPaused(true);
    const controllers = [renderer.xr.getController(0), renderer.xr.getController(1)];
    const pinch = controllers.map(() => ({ down: false, pos: null, moved: false }));
    controllers.forEach((c, i) => {
      viewer.scene.add(c);
      c.addEventListener('selectstart', () => { pinch[i].down = true; pinch[i].moved = false; });
      c.addEventListener('selectend', () => {
        if (!pinch[i].moved) {
          // tap select from controller ray
          const m = new THREE.Matrix4().identity().extractRotation(c.matrixWorld);
          raycaster.ray.origin.setFromMatrixPosition(c.matrixWorld);
          raycaster.ray.direction.set(0, 0, -1).applyMatrix4(m);
          const b = currentBuilt();
          const targets = LEVELS[levelIdx].id === 'brain' ? viewer.getAnatomyMeshes() : (b ? [b.group] : []);
          const hits = raycaster.intersectObjects(targets, true);
          if (hits[0]) {
            const p = hits[0].point.clone();
            viewer.scene.worldToLocal(p);
            const proj = p.project(viewer.camera);
            selectAt((proj.x * 0.5 + 0.5) * window.innerWidth, (-proj.y * 0.5 + 0.5) * window.innerHeight);
          }
        }
        pinch[i].down = false; pinch[i].pos = null;
      });
    });
    let lastT = performance.now();
    renderer.setAnimationLoop(() => {
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastT) / 1000);
      lastT = now;
      controllers.forEach((c, i) => {
        if (!pinch[i].down) return;
        const p = new THREE.Vector3().setFromMatrixPosition(c.matrixWorld);
        if (pinch[i].pos) {
          const dz = p.z - pinch[i].pos.z;
          const dx = p.x - pinch[i].pos.x;
          stage.position.z = THREE.MathUtils.clamp(stage.position.z + dz * 0.6, -3.2, -0.4);
          stage.position.x = THREE.MathUtils.clamp(stage.position.x + dx * 0.6, -1.2, 1.2);
          if (Math.abs(dz) + Math.abs(dx) > 0.004) pinch[i].moved = true;
        }
        pinch[i].pos = p;
      });
      labFrame(dt, now / 1000, true);
      renderer.render(viewer.scene, viewer.camera);
    });
    vr = { session, stage, orig, controllers };
    say('In VR: pinch and pull toward you to go deeper, push away to come back, pinch once to select.', 5);
    session.addEventListener('end', () => {
      renderer.setAnimationLoop(null);
      viewer.setLoopPaused(false);
      viewer.controls.enabled = true;
      orig.forEach(({ o, parent }) => { stage.remove(o); if (parent) parent.add(o); });
      viewer.scene.remove(stage);
      if (viewer.getModelRoot()) viewer.getModelRoot().position.set(0, 0, 0);
      vr = null;
      say('VR ended. Welcome back.', 3);
    });
  }

  /* ── frame ── */
  const clockStart = performance.now();
  function labFrame(dt, elapsed, inVR = false) {
    if (!active) return;
    const now = performance.now();
    const b = currentBuilt();
    if (b && LEVELS[levelIdx].id !== 'brain') {
      try { b.update?.(dt, elapsed); } catch (e) { console.warn('lab update', LEVELS[levelIdx].id, e); }
    }
    if (LEVELS[levelIdx].id === 'brain') {
      // smooth open
      brainState.open = THREE.MathUtils.damp(brainState.open, brainState.openTarget, 6, dt);
      viewer.setExplode(brainState.open * 0.55);
      stepSequence(now);
    }
    // zoom-through-level transitions (desktop only; VR uses pinch pull on stage)
    if (!inVR && now > transitionUntil && now - lastAutoAt > 900 && !vr) {
      const dist = viewer.camera.position.distanceTo(viewer.controls.target);
      let nearCenter = true;
      if (levelIdx === 0) {
        try {
          const c = viewer.getModelCenter?.();
          if (c) nearCenter = viewer.controls.target.distanceTo(c) < levelDist(0) * 0.5;
        } catch {}
      }
      if (levelIdx === 0 && nearCenter && dist < levelDist(0) * 0.34) { lastAutoAt = now; goTo(1, { preserveDir: true, hint: 'Tissue level — golden pyramidal cells excite, teal interneurons calm.' }); }
      else if (levelIdx > 0 && dist > levelDist(levelIdx) * 1.55) { lastAutoAt = now; goTo(levelIdx - 1, { preserveDir: true }); }
    }
    updateLabels();
    updateWidth();
    // scope (throttled)
    scopeTimer -= dt;
    if (scopeTimer <= 0 && b?.drawScope && scopeCanvas.offsetParent !== null || (scopeTimer <= 0 && b?.drawScope && !scopeEl.hidden)) {
      scopeTimer = 0.033;
      try { b.drawScope(scopeCanvas.getContext('2d'), scopeCanvas.width, scopeCanvas.height); } catch {}
    }
    if (captionEl.textContent && now > sayUntil && !seq) captionEl.textContent = '';
  }
  viewer.addTickHook((dt, elapsed) => { if (active && !vr) labFrame(dt, elapsed); });

  /* ── open / close ── */
  function open() {
    if (active) return;
    ensureSources();
    if (!labRoot) {
      labRoot = new THREE.Group();
      labRoot.name = 'scale-lab-root';
      viewer.scene.add(labRoot);
    }
    active = true;
    levelIdx = 0;
    saved = {
      cam: (() => { try { return viewer.getCameraState(); } catch { return null; } })(),
      bg: viewer.scene.background?.clone?.() || null,
      fog: viewer.scene.fog ? { color: viewer.scene.fog.color?.clone?.(), density: viewer.scene.fog.density } : null,
      min: viewer.controls.minDistance, max: viewer.controls.maxDistance,
      labelsVisible: document.getElementById('btn-labels')?.classList.contains('active'),
    };
    root.hidden = false;
    document.body.classList.add('lab-active');
    setCameraForLevel(0, true);
    document.getElementById('btn-scale-lab')?.setAttribute('aria-pressed', 'true');
    document.getElementById('btn-scale-lab')?.classList.add('active');
    viewer.setPickingEnabled(false);
    viewer.controls.minDistance = levelDist(0) * 0.16;
    viewer.controls.maxDistance = levelDist(0) * 1.8;
    viewer.setModelVisible(true);
    // cortical/meningeal state at entry is whatever the atlas had; lab views reset on exit
    renderRail();
    renderDock();
    showPart('brain');
    scopeEl.hidden = true;
    rebuildLabels();
    updateWidth();
    lastAutoAt = performance.now();
    say('Whole brain — click any region, or scroll in to dive from 17 cm to a single ion.', 5);
    announceSR('Brain to Ion scale lab opened. Scroll in to go deeper.');
  }

  function close(opts = {}) {
    if (!active) return;
    active = false;
    stopHands();
    stopSequence(false);
    root.hidden = true;
    document.body.classList.remove('lab-active');
    document.getElementById('btn-scale-lab')?.setAttribute('aria-pressed', 'false');
    document.getElementById('btn-scale-lab')?.classList.remove('active');
    // restore atlas state
    viewer.setPickingEnabled(true);
    viewer.setModelVisible(true);
    viewer.setExplode(0);
    brainState = { open: 0, openTarget: 0, glass: false, lobe: false };
    viewer.setCortexOpacity(0.9);
    viewer.setSystemVisible('meninges_dura', false);
    viewer.setLobeColorMode(false);
    viewer.clearHighlights?.();
    Object.values(built).forEach((b) => { b.group.visible = false; });
    if (labRoot) labRoot.visible = true;
    if (saved) {
      viewer.controls.minDistance = saved.min ?? 0;
      viewer.controls.maxDistance = saved.max ?? Infinity;
      if (saved.bg) viewer.scene.background = saved.bg;
      if (saved.fog) viewer.scene.fog = new THREE.FogExp2(saved.fog.color || 0xefe8da, saved.fog.density ?? 0.026);
      if (saved.cam) { try { viewer.restoreCamera(saved.cam); } catch {} }
    }
    if (!opts.keepSilent) announceSR('Scale lab closed.');
  }

  /* ── events ── */
  let downPt = null, downT = 0;
  viewer.renderer.domElement.addEventListener('pointerdown', (e) => { downPt = { x: e.clientX, y: e.clientY }; downT = performance.now(); });
  viewer.renderer.domElement.addEventListener('pointerup', (e) => {
    if (!active || !downPt) return;
    if (Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y) > 6 || performance.now() - downT > 600) return;
    if (e.target !== viewer.renderer.domElement) return;
    selectAt(e.clientX, e.clientY);
  });
  let hoverAt = 0;
  viewer.renderer.domElement.addEventListener('pointermove', (e) => {
    if (!active || e.pointerType === 'touch') return;
    const now = performance.now();
    if (now - hoverAt < 60) return;
    hoverAt = now;
    const hit = castAt(e.clientX, e.clientY);
    if (!hit) { tipEl.hidden = true; viewer.renderer.domElement.style.cursor = ''; return; }
    let label = '';
    if (LEVELS[levelIdx].id === 'brain') label = hit.object.userData?.anat?.label || '';
    else {
      const f = partFromHit(hit);
      label = PART_INFO[f?.part]?.t || '';
    }
    if (!label) { tipEl.hidden = true; return; }
    tipEl.textContent = label;
    tipEl.hidden = false;
    tipEl.style.left = `${Math.min(e.clientX + 14, window.innerWidth - 220)}px`;
    tipEl.style.top = `${e.clientY + 14}px`;
    viewer.renderer.domElement.style.cursor = 'pointer';
  });
  viewer.renderer.domElement.addEventListener('pointerleave', () => { tipEl.hidden = true; });

  document.addEventListener('keydown', (e) => {
    if (!active) return;
    const tagName = (e.target?.tagName || '').toLowerCase();
    const typing = tagName === 'input' || tagName === 'textarea' || tagName === 'select';
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); return; }
    if (typing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.stopPropagation(); e.preventDefault(); goTo(levelIdx + 1); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.stopPropagation(); e.preventDefault(); goTo(levelIdx - 1); }
    else if (e.code === 'Space') {
      if (tagName === 'button') return;
      e.stopPropagation(); e.preventDefault();
      const lvl = LEVELS[levelIdx];
      const actions = lvl.id === 'brain' ? brainActions() : currentBuilt()?.actions || [];
      const main = actions.find((a) => a.id === 'fire') || actions.find((a) => a.id === 'spike') || actions[0];
      if (main) runAction(main.id);
    } else if (e.key === 'r' || e.key === 'R') {
      e.stopPropagation();
      if (levelIdx === 0 && saved?.cam) { try { viewer.restoreCamera(saved.cam); } catch { setCameraForLevel(0); } }
      else setCameraForLevel(levelIdx);
      say('View reset.', 2);
    }
  }, true);

  document.getElementById('lab-b-close')?.addEventListener('click', () => close());
  btnLabels?.addEventListener('click', () => {
    labelsOn = !labelsOn;
    btnLabels.classList.toggle('active', labelsOn);
    btnLabels.setAttribute('aria-pressed', String(labelsOn));
    labelsEl.style.display = labelsOn ? '' : 'none';
    if (labelsOn) rebuildLabels();
  });
  document.getElementById('lab-b-help')?.addEventListener('click', () => document.getElementById('lab-help')?.showModal?.());
  btnHands?.addEventListener('click', () => { startHands().catch((e) => console.warn(e)); });
  btnVR?.addEventListener('click', () => { enterVR().catch((e) => console.warn(e)); });

  return {
    open,
    close,
    isActive: () => active,
    goToLevel: (idx) => goTo(idx),
    getLevel: () => LEVELS[levelIdx].id,
    runAction,
    _debug: () => ({ level: LEVELS[levelIdx].id, built: Object.keys(built), brainState, seq: seq?.id || null }),
  };
}
