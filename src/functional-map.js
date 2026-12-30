import { appState, escHtml, debounce, announceSR } from './state.js';

/**
 * Color-coded Brain Areas & Functions module for NeuroAtlas.
 *
 * Uses the exact same public/data/brain-atlas/function-systems.json and
 * functions.json that drive the 3D viewer's "Function Colors" material mode,
 * enriched with verified Brodmann areas, Yeo (2011) / Buckner (2011) /
 * Glasser (2016) / Menon (2011) network tags, classic lesion hooks, mnemonics,
 * evidence levels, and source links from content/registries/sources.json.
 */

const ASSET_BASE = import.meta.env?.BASE_URL || '/';
const SOURCES_URL = `${ASSET_BASE}data/content/registries/sources.json`;

function safeUrl(raw) {
  const s = String(raw || '').trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

function sourceHref(s) {
  if (!s) return '';
  if (s.doi) return `https://doi.org/${s.doi}`;
  if (s.pmid) return `https://pubmed.ncbi.nlm.nih.gov/${s.pmid}/`;
  return safeUrl(s.url);
}

function evBadge(level) {
  const lv = level || 'anatomy-textbook';
  return `<span class="badge ev-${escHtml(lv)}">${escHtml(lv)}</span>`;
}

export function createFunctionalMap({ viewer, onSelectStructure, onOpenSource, onSyncFuncBtn } = {}) {
  let activeSysId = null;
  let query = '';
  let sourcesMap = null;
  let sourcesPromise = null;
  let wired = false;

  async function ensureSources() {
    if (sourcesMap) return sourcesMap;
    if (!sourcesPromise) {
      sourcesPromise = fetch(SOURCES_URL, { cache: 'no-cache' })
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((j) => {
          sourcesMap = new Map((j.sources || []).map((s) => [s.id, s]));
          return sourcesMap;
        })
        .catch(() => {
          sourcesPromise = null;
          return new Map();
        });
    }
    return sourcesPromise;
  }

  function buildIndex() {
    const fsData = viewer.getFuncSystems?.();
    const fnMap = viewer.getFunctionsMap?.() || {};
    const meshes = viewer.getAnatomyMeshes?.() || [];
    const systems = (fsData?.systems || []).slice();

    // Group unique anatomical labels + representative mesh ID + 1-line function per system
    const areasBySys = new Map();
    const meshCountBySys = new Map();
    for (const s of systems) {
      areasBySys.set(s.id, new Map());
      meshCountBySys.set(s.id, 0);
    }
    for (const m of meshes) {
      const a = m.userData?.anat;
      if (!a?.funcSystem) continue;
      const sysId = a.funcSystem;
      if (!areasBySys.has(sysId)) continue;
      meshCountBySys.set(sysId, (meshCountBySys.get(sysId) || 0) + 1);
      const map = areasBySys.get(sysId);
      if (!map.has(a.label)) {
        map.set(a.label, {
          label: a.label,
          id: a.id,
          region: a.region || '',
          cat: a.cat || '',
          summary: fnMap[String(a.id)] || a.summary || '',
        });
      }
    }

    return systems.map((s) => {
      const areas = [...(areasBySys.get(s.id)?.values() || [])].sort((a, b) => a.label.localeCompare(b.label));
      return {
        ...s,
        meshCount: meshCountBySys.get(s.id) || 0,
        areas,
      };
    });
  }

  function matchesQuery(sys, q) {
    if (!q) return true;
    const hay = [
      sys.label,
      sys.brodmann,
      sys.yeoNetwork,
      sys.coreFunction,
      sys.blurb,
      sys.lesionHook,
      sys.mnemonic,
      ...sys.areas.map((a) => `${a.label} ${a.summary}`),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  }

  function renderStrip() {
    const strip = document.getElementById('functions-strip');
    if (!strip) return;
    const indexed = buildIndex();
    const q = query.trim().toLowerCase();
    const filtered = indexed.filter((s) => s.areas.length > 0 && matchesQuery(s, q));

    if (!filtered.length) {
      strip.innerHTML = `<span class="metric-key">No functional area matches “${escHtml(query.trim())}”.</span>`;
      return;
    }

    strip.innerHTML = filtered
      .map((s) => {
        const isAct = activeSysId === s.id;
        return `
          <button
            type="button"
            class="fn-card${isAct ? ' is-active' : ''}"
            data-fn-sys="${escHtml(s.id)}"
            style="--fn-color:${escHtml(s.color)}"
            aria-pressed="${isAct}"
            title="${escHtml(s.label)} — ${escHtml(s.coreFunction || s.blurb || '')}"
          >
            <span class="fn-swatch" aria-hidden="true"></span>
            <span class="fn-card-text">
              <span class="fn-card-title">${escHtml(s.label)}</span>
              <span class="fn-card-sub">${escHtml(s.brodmann || s.yeoNetwork || '')}</span>
            </span>
            <span class="fn-card-count">${s.areas.length}</span>
          </button>`;
      })
      .join('');
  }

  function renderLegend() {
    const legend = document.getElementById('func-color-legend');
    if (!legend) return;
    const isOn = Boolean(viewer.isFuncColorMode?.());
    legend.hidden = !isOn;
    if (!isOn) return;

    const indexed = buildIndex().filter((s) => s.areas.length > 0);
    legend.innerHTML = `
      <div class="fn-legend-head">
        <span>Color-Coded Functions</span>
        ${activeSysId ? `<button type="button" class="fn-legend-reset" data-fn-clear>All</button>` : ''}
        <button type="button" class="fn-legend-reset" data-fn-modal>Table</button>
      </div>
      <div class="fn-legend-list">
        ${indexed
          .map(
            (s) => `
          <button
            type="button"
            class="fn-legend-item${activeSysId === s.id ? ' is-active' : ''}"
            data-fn-sys="${escHtml(s.id)}"
            title="${escHtml(s.coreFunction || s.blurb || s.label)}"
          >
            <span class="fn-legend-dot" style="background:${escHtml(s.color)}" aria-hidden="true"></span>
            <span class="fn-legend-name">${escHtml(s.label)}</span>
            <span class="fn-legend-num">${s.areas.length}</span>
          </button>`,
          )
          .join('')}
      </div>
    `;
  }

  function syncColorButton() {
    const on = Boolean(viewer.isFuncColorMode?.());
    const btn = document.getElementById('btn-dock-func-colors');
    if (btn) {
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
      btn.textContent = on ? 'Color 3D Brain: ON' : 'Color 3D Brain by Function';
    }
    onSyncFuncBtn?.(on);
  }

  async function renderInspector(sysId) {
    const indexed = buildIndex();
    const sys = indexed.find((s) => s.id === sysId);
    if (!sys) return;
    await ensureSources();

    appState.inspectorMode = 'functional';
    appState.inspectorOpen = true;
    document.getElementById('inspector-drawer')?.classList.remove('collapsed');
    document.getElementById('btn-toggle-inspector')?.classList.add('active');

    const kicker = document.getElementById('inspector-kicker');
    const title = document.getElementById('inspector-title');
    const body = document.getElementById('inspector-body');
    const starBtn = document.getElementById('btn-star-inspector');
    const printBtn = document.getElementById('btn-print-inspector');
    if (starBtn) starBtn.hidden = true;
    if (printBtn) printBtn.hidden = true;

    kicker.innerHTML = `<span class="fn-kicker-dot" style="background:${escHtml(sys.color)}" aria-hidden="true"></span><span>Brain Area &amp; Function Map</span><span aria-hidden="true">·</span><span>${sys.areas.length} unique areas (${sys.meshCount} meshes)</span>`;
    title.textContent = sys.label;

    const srcRows = (sys.sourceIds || [])
      .map((sid) => {
        const s = sourcesMap?.get(sid);
        if (!s) return `<li>${escHtml(sid)}</li>`;
        const href = sourceHref(s);
        const link = href
          ? `<a href="${escHtml(href)}" target="_blank" rel="noopener noreferrer">${escHtml(s.title)}</a>`
          : escHtml(s.title);
        return `<li>${link}${s.year ? ` (${escHtml(s.year)})` : ''}${s.pmid ? ` · <span class="metric-key">PMID ${escHtml(s.pmid)}</span>` : ''} <button type="button" class="ev-jump-inline" data-fn-source="${escHtml(sid)}">Evidence</button></li>`;
      })
      .join('');

    const areasHtml = sys.areas
      .map(
        (a) => `
        <button type="button" class="fn-area-row" data-fn-area-id="${escHtml(a.id)}" style="--fn-color:${escHtml(sys.color)}" title="Fly to ${escHtml(a.label)} and open its evidence dossier">
          <span class="fn-area-name">${escHtml(a.label)}</span>
          ${a.summary ? `<span class="fn-area-desc">${escHtml(a.summary)}</span>` : ''}
        </button>`,
      )
      .join('');

    body.innerHTML = `
      <div class="fn-hero-banner" style="--fn-color:${escHtml(sys.color)}">
        <div class="fn-hero-top">
          <span class="fn-hero-swatch" aria-hidden="true"></span>
          <span class="fn-hero-code">${escHtml(sys.color.toUpperCase())}</span>
          ${evBadge(sys.evidence)}
          ${sys.lastReviewed ? `<span class="metric-key">Reviewed ${escHtml(sys.lastReviewed)}</span>` : ''}
        </div>
        ${sys.brodmann ? `<div class="fn-hero-meta"><strong>Brodmann / Areas:</strong> ${escHtml(sys.brodmann)}</div>` : ''}
        ${sys.yeoNetwork ? `<div class="fn-hero-meta"><strong>Network:</strong> ${escHtml(sys.yeoNetwork)}</div>` : ''}
      </div>

      <div class="inspector-section">
        <div class="chip-bar">
          <button type="button" class="link-chip primary-chip" id="btn-fn-show-all">Show All Colored Systems</button>
          <button type="button" class="link-chip" id="btn-fn-open-table">Open Full Color Table</button>
        </div>
      </div>

      <div class="inspector-section">
        <div class="section-label">Core Function (Remember in 1 Line)</div>
        <p class="medical-summary-lead">${escHtml(sys.coreFunction || sys.blurb || '')}</p>
        ${sys.mnemonic ? `<div class="ev-mnemonic-box" style="margin-top:6px"><strong>Mnemonic:</strong> ${escHtml(sys.mnemonic)}</div>` : ''}
        ${sys.lesionHook ? `<div class="recall-hook recall-hook-clin" style="margin-top:6px;margin-bottom:0"><strong>Classic lesion sign:</strong> ${escHtml(sys.lesionHook)}</div>` : ''}
      </div>

      <div class="inspector-section">
        <div class="section-label">Brain Areas in This Color (${sys.areas.length}) — Click to Fly &amp; Inspect</div>
        <div class="fn-area-list">${areasHtml}</div>
      </div>

      ${
        srcRows
          ? `<div class="inspector-section">
              <div class="section-label">Evidence Sources (${(sys.sourceIds || []).length})</div>
              <ul class="source-list">${srcRows}</ul>
            </div>`
          : ''
      }
    `;

    body.querySelector('#btn-fn-show-all')?.addEventListener('click', () => clearIsolation());
    body.querySelector('#btn-fn-open-table')?.addEventListener('click', () => openReferenceModal());
    body.querySelectorAll('[data-fn-area-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        onSelectStructure?.(btn.dataset.fnAreaId);
      });
    });
    body.querySelectorAll('[data-fn-source]').forEach((btn) => {
      btn.addEventListener('click', () => {
        onOpenSource?.(btn.dataset.fnSource);
      });
    });
  }

  async function openReferenceModal() {
    const modal = document.getElementById('func-map-modal');
    const body = document.getElementById('func-map-modal-body');
    if (!modal || !body) return;
    await ensureSources();
    const indexed = buildIndex().filter((s) => s.areas.length > 0);

    const rows = indexed
      .map((s) => {
        const sampleAreas = s.areas.slice(0, 6).map((a) => a.label).join(', ') + (s.areas.length > 6 ? `, +${s.areas.length - 6} more` : '');
        const srcLinks = (s.sourceIds || [])
          .map((sid) => {
            const src = sourcesMap?.get(sid);
            if (!src) return escHtml(sid);
            const href = sourceHref(src);
            const shortName = (src.authors || '').split(/[,;]/)[0].trim().split(' ').slice(-1)[0] || sid;
            const lbl = `${shortName}${src.year ? ` ${src.year}` : ''}`;
            return href
              ? `<a href="${escHtml(href)}" target="_blank" rel="noopener noreferrer">${escHtml(lbl)}</a>`
              : escHtml(lbl);
          })
          .join(' · ');
        return `
          <tr class="fn-table-row" data-fn-table-pick="${escHtml(s.id)}">
            <td>
              <span class="fn-table-pill" style="--fn-color:${escHtml(s.color)}">
                <span class="fn-swatch" aria-hidden="true"></span>
                <strong>${escHtml(s.label)}</strong>
              </span>
              <div class="fn-table-sub">${escHtml(s.brodmann || '')}</div>
              ${s.yeoNetwork ? `<div class="fn-table-net">${escHtml(s.yeoNetwork)}</div>` : ''}
            </td>
            <td>
              <div class="fn-table-fn">${escHtml(s.coreFunction || s.blurb || '')}</div>
              ${s.mnemonic ? `<div class="fn-table-mnem"><strong>Tip:</strong> ${escHtml(s.mnemonic)}</div>` : ''}
            </td>
            <td class="fn-table-areas">${escHtml(sampleAreas)}</td>
            <td class="fn-table-lesion">${escHtml(s.lesionHook || '—')}</td>
            <td class="fn-table-ev">${evBadge(s.evidence)}<div class="fn-table-src">${srcLinks}</div></td>
          </tr>`;
      })
      .join('');

    body.innerHTML = `
      <div class="omitted-note" style="margin-top:0;margin-bottom:10px">
        <strong>Evidence-based color coding:</strong> Colors match the 3D brain's <em>Function Colors</em> mode 1-to-1 and pair Z-Anatomy structures with Brodmann areas, Yeo et al. (2011) / Buckner et al. (2011) / Glasser et al. (2016) / Menon (2011) large-scale networks, and NCBI StatPearls clinical reviews. Click any row to highlight that system on the 3D brain.
      </div>
      <div class="fn-table-wrap">
        <table class="fn-ref-table">
          <thead>
            <tr>
              <th>Color &amp; System</th>
              <th>Function &amp; Memory Hook</th>
              <th>Key Brain Areas (3D Atlas)</th>
              <th>Classic Lesion Sign</th>
              <th>Evidence &amp; Sources</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;

    body.querySelectorAll('[data-fn-table-pick]').forEach((tr) => {
      tr.addEventListener('click', (e) => {
        if (e.target.closest('a')) return;
        modal.classList.remove('open');
        selectSystem(tr.dataset.fnTablePick);
      });
    });

    modal.classList.add('open');
    announceSR('Opened color-coded brain areas and functions reference table.');
  }

  function selectSystem(sysId) {
    if (!sysId) return;
    if (activeSysId === sysId) {
      clearIsolation();
      return;
    }
    activeSysId = sysId;
    viewer.setFuncColorMode(true);
    const count = viewer.highlightFuncSystem(sysId);
    syncColorButton();
    renderStrip();
    renderLegend();
    renderInspector(sysId);
    announceSR(`Highlighted ${sysId} functional system (${count} meshes).`);
  }

  function clearIsolation() {
    activeSysId = null;
    viewer.clearHighlights();
    viewer.setFuncColorMode(true);
    syncColorButton();
    renderStrip();
    renderLegend();
    announceSR('Showing all color-coded brain functional systems.');
  }

  function toggleColorMode() {
    const next = !viewer.isFuncColorMode?.();
    activeSysId = null;
    viewer.clearHighlights();
    viewer.setFuncColorMode(next);
    syncColorButton();
    renderStrip();
    renderLegend();
    announceSR(next ? '3D brain colored by functional system.' : 'Function color mode turned off.');
  }

  function wireOnce() {
    if (wired) return;
    wired = true;

    document.getElementById('panel-functions')?.addEventListener('click', (e) => {
      const card = e.target.closest('[data-fn-sys]');
      if (card) selectSystem(card.dataset.fnSys);
    });

    document.getElementById('func-color-legend')?.addEventListener('click', (e) => {
      if (e.target.closest('[data-fn-clear]')) {
        clearIsolation();
        return;
      }
      if (e.target.closest('[data-fn-modal]')) {
        openReferenceModal();
        return;
      }
      const item = e.target.closest('[data-fn-sys]');
      if (item) selectSystem(item.dataset.fnSys);
    });

    document.getElementById('btn-dock-func-colors')?.addEventListener('click', () => toggleColorMode());
    document.getElementById('btn-dock-func-reset')?.addEventListener('click', () => clearIsolation());
    document.getElementById('btn-open-func-table')?.addEventListener('click', () => openReferenceModal());

    const input = document.getElementById('search-functions');
    input?.addEventListener(
      'input',
      debounce(() => {
        query = input.value || '';
        renderStrip();
      }, 100),
    );
  }

  function renderAll() {
    wireOnce();
    syncColorButton();
    renderStrip();
    renderLegend();
  }

  return {
    renderAll,
    renderLegend,
    syncColorButton,
    selectSystem,
    clearIsolation,
    openReferenceModal,
    clearActiveState() {
      activeSysId = null;
      renderStrip();
      renderLegend();
    },
  };
}
