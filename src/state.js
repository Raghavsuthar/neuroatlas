/**
 * Shared state, safe localStorage persistence, HTML helpers, and deep-link hash codec.
 */

const STORAGE_KEY = 'neurocircuitry_atlas_progress_v2';

export function escHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function debounce(fn, delayMs = 150) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delayMs);
  };
}

function loadProgress() {
  const fallback = {
    depth: 'resident', // 'resident' | 'quick'
    starred: [], // strings like 'drugs:sertraline' | 'disorder:schizophrenia' | 'quiz:scz-q1'
    quizAnswers: {}, // disorderId -> { [qId]: { chosen, correct } }
    knownCards: [],
    notes: {}, // entityKey -> string (personal resident notes)
    completedCases: [], // caseId[]
    pinpointStats: { attempts: 0, correct: 0, masteredIds: [] },
    pathwayProgress: {}, // pathwayKey -> visited station numbers
    lastPathwayKey: null,
    chapterProgress: {}, // chapterId -> { visitedAt, structuresSeen: [] }
    lastChapterId: null,
    lastDisorderId: null,
    disorderLastTab: null,
  };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    const ps = parsed.pinpointStats && typeof parsed.pinpointStats === 'object' ? parsed.pinpointStats : {};
    const pp = parsed.pathwayProgress && typeof parsed.pathwayProgress === 'object' ? parsed.pathwayProgress : {};
    const pathwayProgress = {};
    for (const [k, v] of Object.entries(pp)) {
      if (!Array.isArray(v)) continue;
      const clean = [...new Set(v.map(Number).filter(Number.isFinite))];
      if (clean.length) pathwayProgress[k] = clean;
    }
    const cpRaw = parsed.chapterProgress && typeof parsed.chapterProgress === 'object' ? parsed.chapterProgress : {};
    const chapterProgress = {};
    for (const [cid, entry] of Object.entries(cpRaw)) {
      if (!entry || typeof entry !== 'object') continue;
      chapterProgress[cid] = {
        visitedAt: typeof entry.visitedAt === 'string' ? entry.visitedAt : null,
        structuresSeen: Array.isArray(entry.structuresSeen) ? [...new Set(entry.structuresSeen.filter(Boolean))] : [],
      };
    }
    return {
      depth: parsed.depth === 'quick' ? 'quick' : 'resident',
      starred: Array.isArray(parsed.starred) ? parsed.starred : [],
      quizAnswers: parsed.quizAnswers && typeof parsed.quizAnswers === 'object' ? parsed.quizAnswers : {},
      knownCards: Array.isArray(parsed.knownCards) ? parsed.knownCards : [],
      notes: parsed.notes && typeof parsed.notes === 'object' ? parsed.notes : {},
      completedCases: Array.isArray(parsed.completedCases) ? parsed.completedCases : [],
      pinpointStats: {
        attempts: Number.isFinite(ps.attempts) ? ps.attempts : 0,
        correct: Number.isFinite(ps.correct) ? ps.correct : 0,
        masteredIds: Array.isArray(ps.masteredIds) ? ps.masteredIds : [],
      },
      pathwayProgress,
      lastPathwayKey: typeof parsed.lastPathwayKey === 'string' ? parsed.lastPathwayKey : null,
      chapterProgress,
      lastChapterId: typeof parsed.lastChapterId === 'string' ? parsed.lastChapterId : null,
      lastDisorderId: typeof parsed.lastDisorderId === 'string' ? parsed.lastDisorderId : null,
      disorderLastTab: typeof parsed.disorderLastTab === 'string' ? parsed.disorderLastTab : null,
    };
  } catch {
    return fallback;
  }
}

function persistProgress(progress) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    /* Storage blocked or private mode — app continues unaffected */
  }
}

const progress = loadProgress();

export const appState = {
  // Active high-level view / inspector mode
  dockTab: 'pathways', // 'pathways' | 'transmitters' | 'syndromes' | 'drugs' | 'disorders' | 'view'
  inspectorMode: 'structure', // 'structure' | 'clinical' | 'disorder' | 'sensory' (in-brain walkthrough)
  inspectorOpen: window.innerWidth > 960,
  systemsOpen: window.innerWidth > 1200,
  dockCollapsed: false,

  // P5 Learning preferences
  depth: progress.depth,
  focusMode: false,
  pinpointActive: false,

  // Selection / active entities
  selectedStructureId: null,
  activeCircuitId: null,
  activeClinical: null, // { layer, id }
  activeDisorderId: null,
  activeDisorderTab: 'overview',
  activeLens: null,
  activeLensTarget: null,

  // Progress store
  progress,
};

const listeners = new Set();

export function subscribeState(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notifyState(topic = 'all') {
  for (const fn of listeners) {
    try {
      fn(topic, appState);
    } catch (err) {
      console.error('State listener error:', err);
    }
  }
}

export function setDepth(depth) {
  appState.depth = depth === 'quick' ? 'quick' : 'resident';
  appState.progress.depth = appState.depth;
  persistProgress(appState.progress);
  notifyState('depth');
}

export function toggleStar(key) {
  const list = appState.progress.starred;
  const idx = list.indexOf(key);
  if (idx >= 0) list.splice(idx, 1);
  else list.push(key);
  persistProgress(appState.progress);
  notifyState('star');
  return idx < 0;
}

export function isStarred(key) {
  return appState.progress.starred.includes(key);
}

export function recordQuizAnswer(disorderId, questionId, chosenIndex, isCorrect) {
  if (!appState.progress.quizAnswers[disorderId]) {
    appState.progress.quizAnswers[disorderId] = {};
  }
  appState.progress.quizAnswers[disorderId][questionId] = {
    chosen: chosenIndex,
    correct: Boolean(isCorrect),
  };
  persistProgress(appState.progress);
  notifyState('quiz');
}

export function clearQuizProgress(disorderId) {
  delete appState.progress.quizAnswers[disorderId];
  persistProgress(appState.progress);
  notifyState('quiz');
}

export function clearMissedQuizAnswers(disorderId) {
  const saved = appState.progress.quizAnswers[disorderId];
  if (!saved) return;
  for (const [qid, res] of Object.entries(saved)) {
    if (!res.correct) delete saved[qid];
  }
  persistProgress(appState.progress);
  notifyState('quiz');
}

export function markFlashcardKnown(cardId, known) {
  const list = appState.progress.knownCards;
  const idx = list.indexOf(cardId);
  if (known && idx < 0) list.push(cardId);
  if (!known && idx >= 0) list.splice(idx, 1);
  persistProgress(appState.progress);
  notifyState('flashcards');
}

export function getResidentNote(entityKey) {
  return appState.progress.notes[entityKey] || '';
}

export function saveResidentNote(entityKey, text) {
  const cleaned = String(text || '').trim();
  if (cleaned) {
    appState.progress.notes[entityKey] = cleaned;
  } else {
    delete appState.progress.notes[entityKey];
  }
  persistProgress(appState.progress);
  notifyState('notes');
}

export function getPathwayProgress(key) {
  const list = appState.progress.pathwayProgress?.[key];
  return Array.isArray(list) ? list.slice() : [];
}

export function getLastPathwayKey() {
  return appState.progress.lastPathwayKey || null;
}

/**
 * Record that a station in an in-brain pathway walk has been reached.
 * Returns true when this is the first visit (so callers can refresh badges).
 */
export function recordPathwayStation(key, stationN) {
  if (!key || !Number.isFinite(Number(stationN))) return false;
  if (!appState.progress.pathwayProgress || typeof appState.progress.pathwayProgress !== 'object') {
    appState.progress.pathwayProgress = {};
  }
  const map = appState.progress.pathwayProgress;
  const list = Array.isArray(map[key]) ? map[key] : (map[key] = []);
  appState.progress.lastPathwayKey = key;
  const n = Number(stationN);
  if (!list.includes(n)) {
    list.push(n);
    persistProgress(appState.progress);
    notifyState('pathway');
    return true;
  }
  persistProgress(appState.progress);
  return false;
}

export function resetPathwayProgress(key) {
  const map = appState.progress.pathwayProgress;
  if (!map || !map[key]) return;
  delete map[key];
  persistProgress(appState.progress);
  notifyState('pathway');
}

export function markCaseCompleted(caseId) {
  if (!appState.progress.completedCases.includes(caseId)) {
    appState.progress.completedCases.push(caseId);
    persistProgress(appState.progress);
    notifyState('cases');
  }
}

export function recordPinpointAttempt(promptId, isCorrect) {
  const st = appState.progress.pinpointStats;
  st.attempts += 1;
  if (isCorrect) {
    st.correct += 1;
    if (!st.masteredIds.includes(promptId)) st.masteredIds.push(promptId);
  }
  persistProgress(appState.progress);
  notifyState('pinpoint');
}

export function recordChapterVisit(chapterId) {
  if (!chapterId) return;
  if (!appState.progress.chapterProgress || typeof appState.progress.chapterProgress !== 'object') {
    appState.progress.chapterProgress = {};
  }
  const cur = appState.progress.chapterProgress[chapterId] || { visitedAt: null, structuresSeen: [] };
  cur.visitedAt = new Date().toISOString();
  appState.progress.chapterProgress[chapterId] = cur;
  appState.progress.lastChapterId = chapterId;
  persistProgress(appState.progress);
  notifyState('chapter');
}

export function recordChapterStructureSeen(chapterId, structureId) {
  if (!chapterId || !structureId) return;
  if (!appState.progress.chapterProgress || typeof appState.progress.chapterProgress !== 'object') {
    appState.progress.chapterProgress = {};
  }
  const cur = appState.progress.chapterProgress[chapterId] || { visitedAt: new Date().toISOString(), structuresSeen: [] };
  if (!Array.isArray(cur.structuresSeen)) cur.structuresSeen = [];
  if (!cur.structuresSeen.includes(structureId)) {
    cur.structuresSeen.push(structureId);
  }
  appState.progress.chapterProgress[chapterId] = cur;
  persistProgress(appState.progress);
  notifyState('chapter');
}

export function getChapterProgress(chapterId) {
  const entry = appState.progress.chapterProgress?.[chapterId];
  if (!entry) return { visitedAt: null, structuresSeen: [] };
  return { visitedAt: entry.visitedAt || null, structuresSeen: Array.isArray(entry.structuresSeen) ? entry.structuresSeen.slice() : [] };
}

export function recordLastDisorder(disorderId, tab = 'overview') {
  if (!disorderId) return;
  appState.progress.lastDisorderId = disorderId;
  appState.progress.disorderLastTab = tab || 'overview';
  persistProgress(appState.progress);
}

export function exportStudyProgressJson() {
  return JSON.stringify(
    {
      schema: 'neurocircuitry-atlas-resident-progress-v2',
      exportedAt: new Date().toISOString(),
      progress: appState.progress,
    },
    null,
    2,
  );
}

export function importStudyProgressJson(rawText) {
  const parsed = JSON.parse(rawText);
  const src = parsed?.progress || parsed;
  if (!src || typeof src !== 'object') throw new Error('Invalid progress file');
  appState.progress.depth = src.depth === 'quick' ? 'quick' : 'resident';
  appState.depth = appState.progress.depth;
  if (Array.isArray(src.starred)) appState.progress.starred = [...new Set(src.starred)];
  if (src.quizAnswers && typeof src.quizAnswers === 'object') appState.progress.quizAnswers = src.quizAnswers;
  if (Array.isArray(src.knownCards)) appState.progress.knownCards = [...new Set(src.knownCards)];
  if (src.notes && typeof src.notes === 'object') appState.progress.notes = src.notes;
  if (Array.isArray(src.completedCases)) appState.progress.completedCases = [...new Set(src.completedCases)];
  if (src.pinpointStats && typeof src.pinpointStats === 'object') {
    appState.progress.pinpointStats = {
      attempts: Number(src.pinpointStats.attempts) || 0,
      correct: Number(src.pinpointStats.correct) || 0,
      masteredIds: Array.isArray(src.pinpointStats.masteredIds) ? src.pinpointStats.masteredIds : [],
    };
  }
  if (src.pathwayProgress && typeof src.pathwayProgress === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(src.pathwayProgress)) {
      if (!Array.isArray(v)) continue;
      const nums = [...new Set(v.map(Number).filter(Number.isFinite))];
      if (nums.length) clean[k] = nums;
    }
    appState.progress.pathwayProgress = clean;
  }
  if (typeof src.lastPathwayKey === 'string') appState.progress.lastPathwayKey = src.lastPathwayKey;
  if (src.chapterProgress && typeof src.chapterProgress === 'object') {
    const cp = {};
    for (const [cid, entry] of Object.entries(src.chapterProgress)) {
      if (!entry || typeof entry !== 'object') continue;
      cp[cid] = {
        visitedAt: typeof entry.visitedAt === 'string' ? entry.visitedAt : null,
        structuresSeen: Array.isArray(entry.structuresSeen) ? [...new Set(entry.structuresSeen.filter(Boolean))] : [],
      };
    }
    appState.progress.chapterProgress = cp;
  }
  if (typeof src.lastChapterId === 'string') appState.progress.lastChapterId = src.lastChapterId;
  if (typeof src.lastDisorderId === 'string') appState.progress.lastDisorderId = src.lastDisorderId;
  if (typeof src.disorderLastTab === 'string') appState.progress.disorderLastTab = src.disorderLastTab;
  persistProgress(appState.progress);
  notifyState('all');
}

export function renderResidentNoteBoxHtml(entityKey, label) {
  const existing = getResidentNote(entityKey);
  const hasNote = Boolean(existing);
  return `
    <div class="inspector-section resident-note-section">
      <details class="note-details"${hasNote ? ' open' : ''}>
        <summary class="section-label" style="cursor:pointer;display:flex;justify-content:space-between;align-items:center">
          <span>My Resident Notes ${hasNote ? '· Saved' : ''}</span>
          <span class="metric-key">${hasNote ? `${existing.length} chars` : 'Add viva pearl / mnemonic'}</span>
        </summary>
        <textarea
          class="resident-note-input"
          data-note-key="${escHtml(entityKey)}"
          rows="3"
          placeholder="Jot DNB viva points, ward pearls, or mnemonics for ${escHtml(label)} (saved locally in browser)…"
          aria-label="Personal resident notes for ${escHtml(label)}"
        >${escHtml(existing)}</textarea>
        <p class="note-pin-hint">Saved locally in this browser${
          entityKey.startsWith('structure:') || entityKey.startsWith('circuits:')
            ? ' — notes on structures and circuits also appear as sticky notes pinned inside the 3D brain.'
            : '.'
        }</p>
      </details>
    </div>
  `;
}

export function bindResidentNoteInputs(containerEl) {
  if (!containerEl) return;
  containerEl.querySelectorAll('[data-note-key]').forEach((ta) => {
    const onSave = debounce(() => {
      saveResidentNote(ta.dataset.noteKey, ta.value);
    }, 280);
    ta.addEventListener('input', onSave);
  });
}

/* =========================================================================
   DEEP-LINK HASH CODEC
   Formats supported:
     #s=<structureId>[&iso=1&cam=x,y,z,tx,ty,tz]
     #c=<layer>:<id>[&cam=...]
     #d=<disorder>[&lens=<lens>&id=<target>&tab=<tab>&cam=...]
   ========================================================================= */

let suppressHashEvent = false;

export function setDeepHash(hashString) {
  const normalized = hashString.startsWith('#') ? hashString : `#${hashString}`;
  if (window.location.hash === normalized) return;
  suppressHashEvent = true;
  try {
    history.replaceState(null, '', normalized);
  } catch {
    window.location.hash = normalized;
  }
  setTimeout(() => {
    suppressHashEvent = false;
  }, 40);
}

export function isHashSuppressed() {
  return suppressHashEvent;
}

export function serializeCameraParam(camState) {
  if (!camState || !camState.pos || !camState.tgt) return '';
  const nums = [...camState.pos, ...camState.tgt].map((n) => Math.round(n * 100) / 100);
  return `cam=${nums.join(',')}`;
}

export function parseCameraParam(raw) {
  if (!raw) return null;
  const parts = raw.split(',').map(Number);
  if (parts.length !== 6 || parts.some((n) => !Number.isFinite(n))) return null;
  return { pos: parts.slice(0, 3), tgt: parts.slice(3, 6) };
}

export function parseDeepHash(rawHash = window.location.hash) {
  const h = (rawHash || '').replace(/^#/, '');
  if (!h) return null;
  const params = new URLSearchParams(h);

  if (params.has('s')) {
    return {
      kind: 'structure',
      structureId: params.get('s'),
      isolated: params.get('iso') === '1',
      cam: parseCameraParam(params.get('cam')),
    };
  }

  if (params.has('c')) {
    const val = params.get('c') || '';
    const sep = val.indexOf(':');
    if (sep > 0) {
      return {
        kind: 'clinical',
        layer: val.slice(0, sep),
        id: val.slice(sep + 1),
        cam: parseCameraParam(params.get('cam')),
      };
    }
  }

  if (params.has('ev')) {
    const val = params.get('ev') || '';
    return {
      kind: 'evidence',
      sourceId: val && val !== '1' && val !== 'hub' ? val : null,
      view: params.get('view') || null,
      cam: parseCameraParam(params.get('cam')),
    };
  }

  if (params.has('chapter')) {
    return {
      kind: 'chapter',
      chapterId: params.get('chapter'),
      cam: parseCameraParam(params.get('cam')),
    };
  }

  if (params.has('study')) {
    return {
      kind: 'study',
      view: params.get('study') || 'home',
      cam: parseCameraParam(params.get('cam')),
    };
  }

  if (params.has('d') || params.has('disorder')) {
    return {
      kind: 'disorder',
      disorderId: params.get('disorder') || params.get('d'),
      lens: params.get('lens') || null,
      lensTarget: params.get('id') || null,
      tab: params.get('tab') || 'overview',
      cam: parseCameraParam(params.get('cam')),
    };
  }

  return null;
}

export function announceSR(message) {
  const live = document.getElementById('sr-status');
  if (live) live.textContent = message;
}
