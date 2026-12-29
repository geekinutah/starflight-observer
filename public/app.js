// Starflight Observer — Interstel Galactic Mainframe
// Pure vanilla ES module, zero runtime dependencies.

const EGA16 = [
  "#000000", "#0000aa", "#00aa00", "#00aaaa",
  "#aa0000", "#aa00aa", "#aa5500", "#aaaaaa",
  "#555555", "#5555ff", "#55ff55", "#55ffff",
  "#ff5555", "#ff55ff", "#ffff55", "#ffffff",
];

const SURFACE_COLORS = {
  1: "#ff5555", // Molten
  2: "#aa5500", // Rocky
  3: "#5555ff", // Water
  4: "#55ffff", // Frozen
  5: "#ffff55", // Gas Giant
};

const ROUTE_COLORS = [
  "#55ffff", "#ffff55", "#ff55ff", "#55ff55", "#ff5555", "#5555ff",
];

const SF1_ORIGINATOR_NAMES = {
  0: "INDEPENDENT / UNKNOWN",
  1: "ARTH / INTERSTEL",
  2: "VELOX",
  3: "THRYNN",
  4: "ELOWAN",
  5: "GAZURTOID",
  6: "SPEMIN",
  7: "UHLEK",
  8: "MECHANS",
  9: "MINSTRELS",
  10: "MYSTERIONS",
};

const SF2_ORIGINATOR_NAMES = {
  0: "INDEPENDENT",
  1: "ARTH / INTERSTEL",
  2: "VELOX",
  3: "THRYNN",
  4: "ELOWAN",
  5: "GAZURTOID",
  6: "SPEMIN",
  7: "UMANU",
  8: "MECHANS",
  9: "MINSTRELS",
  10: "G'NUNK",
  11: "DWEENLE",
  12: "KHER",
  13: "TEEELVEES",
  14: "LEGHK",
  15: "UHL",
};

const state = {
  game: 1,
  spoilers: false,
  era: "present", // "present" | "past" (SF2)
  data: { 1: null, 2: null },
  selectedSystem: null,
  selectedPlanetOrbit: null,
  hoveredSystem: null,
  highlightIds: new Set(),
  focusedRoute: null,
  layers: {
    grid: true,
    nebulae: true,
    landmarks: true,
    routes: true,
    flux: false,
    flares: false,
  },
  view: {
    zoom: 1,
    cx: 125,
    cy: 110,
  },
};

const $ = (id) => document.getElementById(id);

function esc(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function activeData() {
  return state.data[state.game];
}

function elementName(data, idx) {
  if (!idx) return "";
  if (data.game === 1) return data.elements[idx] || `ELEM #${idx}`;
  const el = data.elements[idx];
  return el ? el.name : `ELEM #${idx}`;
}

function artifactName(data, idx) {
  if (!idx || !data.artifacts) return "";
  const a = data.artifacts[idx];
  return a ? a.name : `ITEM #${idx}`;
}

function traderName(data, idx) {
  if (!idx || !data.traders) return "";
  const t = data.traders[idx];
  return t ? t.name : `TRADER #${idx}`;
}

function visibleSystems(data) {
  if (data.game === 1) return data.systems;
  return data.systems.filter((s) => {
    if (state.era === "present" && !s.present) return false;
    if (!state.spoilers && state.era === "present" && !s.charted) return false;
    return true;
  });
}

// --------------------------------------------------------------- Data load

async function init() {
  document.body.classList.add("crt-on");
  setupControls();
  setupTabs();
  setupDialogs();
  setupCanvasEvents();

  const [sf1, sf2] = await Promise.all([
    fetch("data/sf1.json").then((r) => r.json()),
    fetch("data/sf2.json").then((r) => r.json()),
  ]);
  state.data[1] = sf1;
  state.data[2] = sf2;

  selectGame(1);
}

function selectGame(g) {
  state.game = g;
  state.hoveredSystem = null;
  state.highlightIds.clear();
  state.focusedRoute = null;
  state.era = "present";
  $("btn-game-1").setAttribute("aria-pressed", String(g === 1));
  $("btn-game-2").setAttribute("aria-pressed", String(g === 2));

  $("tog-routes").hidden = g !== 2;
  $("tog-era").hidden = g !== 2;
  $("tog-era").setAttribute("aria-pressed", "false");
  $("tog-era").textContent = "ERA: PRESENT";
  $("tog-flares").hidden = !(g === 1 && state.spoilers);
  $("tog-flux").hidden = !state.spoilers;

  $("tab-traders").textContent = g === 2 ? "TRADERS & ROUTES" : "MINERALS & COMPOUNDS";
  $("tab-xeno").textContent = g === 2 ? "XENOBIOLOGY & ITEMS" : "LANDMARKS & LORE";

  const data = activeData();
  const totalPlanets = data.systems.reduce((acc, s) => acc + s.planets.length, 0);
  $("strip-game-status").textContent = `${data.title} (${data.year})`;
  $("strip-counts").textContent = `SYSTEMS: ${data.systems.length} | PLANETS: ${totalPlanets} | VESSELS: ${data.vessels.length}`;

  // Select Arth (125, 100) or the nearest system to Starport by default
  const arth =
    data.systems.find((s) => s.x === 125 && s.y === 100) ||
    data.systems.reduce((best, s) =>
      Math.hypot(s.x - 125, s.y - 100) < Math.hypot(best.x - 125, best.y - 100) ? s : best
    );
  resetView();
  selectSystem(arth, 1);

  renderSystemsTable();
  renderRacesAndVessels();
  renderTradersTab();
  renderXenoTab();
  renderGalleryTab();
  drawStarmap();
}

// --------------------------------------------------------------- Controls

function setupControls() {
  $("btn-game-1").addEventListener("click", () => selectGame(1));
  $("btn-game-2").addEventListener("click", () => selectGame(2));

  $("btn-spoilers").addEventListener("click", () => {
    state.spoilers = !state.spoilers;
    const btn = $("btn-spoilers");
    btn.setAttribute("aria-pressed", String(state.spoilers));
    btn.textContent = state.spoilers ? "MAINFRAME OVERRIDE: ON" : "SPOILERS: OFF";
    $("tog-flux").hidden = !state.spoilers;
    $("tog-flares").hidden = !(state.game === 1 && state.spoilers);
    if (state.spoilers) {
      state.layers.flux = true;
      $("tog-flux").setAttribute("aria-pressed", "true");
      if (state.game === 1) {
        state.layers.flares = true;
        $("tog-flares").setAttribute("aria-pressed", "true");
      }
    } else {
      state.layers.flux = false;
      state.layers.flares = false;
      $("tog-flux").setAttribute("aria-pressed", "false");
      $("tog-flares").setAttribute("aria-pressed", "false");
    }
    renderSensorDeck();
    renderSystemsTable();
    renderXenoTab();
    drawStarmap();
  });

  $("btn-crt").addEventListener("click", () => {
    const on = document.body.classList.toggle("crt-on");
    $("btn-crt").setAttribute("aria-pressed", String(on));
    $("btn-crt").textContent = on ? "CRT: ON" : "CRT: OFF";
  });

  const bindToggle = (id, key) => {
    $(id).addEventListener("click", () => {
      state.layers[key] = !state.layers[key];
      $(id).setAttribute("aria-pressed", String(state.layers[key]));
      drawStarmap();
    });
  };
  bindToggle("tog-grid", "grid");
  bindToggle("tog-nebulae", "nebulae");
  bindToggle("tog-landmarks", "landmarks");
  bindToggle("tog-routes", "routes");
  bindToggle("tog-flux", "flux");
  bindToggle("tog-flares", "flares");

  $("tog-era").addEventListener("click", () => {
    state.era = state.era === "present" ? "past" : "present";
    const isPast = state.era === "past";
    $("tog-era").setAttribute("aria-pressed", String(isPast));
    $("tog-era").textContent = isPast ? "ERA: PAST" : "ERA: PRESENT";
    renderSystemsTable();
    drawStarmap();
  });

  $("btn-map-reset").addEventListener("click", () => {
    state.highlightIds.clear();
    state.focusedRoute = null;
    $("map-query").value = "";
    resetView();
    drawStarmap();
  });

  const runSearch = () => locateOnMap($("map-query").value);
  $("btn-map-find").addEventListener("click", runSearch);
  $("map-query").addEventListener("keydown", (e) => {
    if (e.key === "Enter") runSearch();
  });

  $("sys-search").addEventListener("input", renderSystemsTable);
  $("sys-spectral").addEventListener("change", renderSystemsTable);
  $("sys-surface").addEventListener("change", renderSystemsTable);
}

function setupTabs() {
  const tablist = $("main-tablist");
  const tabs = [...tablist.querySelectorAll('[role="tab"]')];
  const panels = tabs.map((t) => $(t.id.replace("tab-", "panel-")));

  function activate(tab, moveFocus = false) {
    tabs.forEach((t, i) => {
      const sel = t === tab;
      t.setAttribute("aria-selected", String(sel));
      t.tabIndex = sel ? 0 : -1;
      if (sel) {
        panels[i].removeAttribute("hidden");
      } else {
        panels[i].setAttribute("hidden", "until-found");
      }
    });
    if (moveFocus) tab.focus();
    if (tab.id === "tab-starmap") drawStarmap();
  }

  tabs.forEach((tab, idx) => {
    tab.addEventListener("click", () => activate(tab));
    tab.addEventListener("keydown", (e) => {
      let next = null;
      if (e.key === "ArrowRight") next = tabs[(idx + 1) % tabs.length];
      else if (e.key === "ArrowLeft") next = tabs[(idx - 1 + tabs.length) % tabs.length];
      else if (e.key === "Home") next = tabs[0];
      else if (e.key === "End") next = tabs[tabs.length - 1];
      if (next) {
        e.preventDefault();
        activate(next, true);
      }
    });
  });

  // Sync tab state when browser find-in-page reveals a hidden="until-found" panel
  panels.forEach((panel, i) => {
    panel.addEventListener("beforematch", () => activate(tabs[i]));
  });

  window._activateTab = (id) => activate($(id));
}

function setupDialogs() {
  const credits = $("credits-dialog");
  $("btn-credits").addEventListener("click", () => credits.showModal());

  // Progressive enhancement fallback for light-dismiss when <dialog closedby="any"> is unsupported (Safari)
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const outside = (e, dlg) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dlg of document.querySelectorAll('dialog[closedby="any"]')) {
      let downOutside = false;
      dlg.addEventListener("pointerdown", (e) => { downOutside = outside(e, dlg); });
      dlg.addEventListener("pointerup", (e) => { if (downOutside && outside(e, dlg)) dlg.close(); });
    }
  }
}

function openLightbox(title, src, caption) {
  $("lightbox-title").textContent = title;
  $("lightbox-body").innerHTML = `
    <img src="${esc(src)}" alt="${esc(title)}">
    <p class="dim">${esc(caption)}</p>
  `;
  $("lightbox-dialog").showModal();
}

// --------------------------------------------------------------- Starmap

const PAD_L = 48, PAD_R = 18, PAD_T = 22, PAD_B = 28;

function resetView() {
  state.view = { zoom: 1, cx: 125, cy: 110 };
  updateZoomReadout();
}

function updateZoomReadout() {
  $("tel-zoom").textContent = `ZOOM ${state.view.zoom.toFixed(1)}X`;
}

function gameToCanvas(gx, gy, cw, ch) {
  const pw = cw - PAD_L - PAD_R;
  const ph = ch - PAD_T - PAD_B;
  const spanX = 250 / state.view.zoom;
  const spanY = 220 / state.view.zoom;
  const x0 = state.view.cx - spanX / 2;
  const y0 = state.view.cy - spanY / 2;
  const px = PAD_L + ((gx - x0) / spanX) * pw;
  const py = PAD_T + ((y0 + spanY - gy) / spanY) * ph;
  return [px, py];
}

function canvasToGame(px, py, cw, ch) {
  const pw = cw - PAD_L - PAD_R;
  const ph = ch - PAD_T - PAD_B;
  const spanX = 250 / state.view.zoom;
  const spanY = 220 / state.view.zoom;
  const x0 = state.view.cx - spanX / 2;
  const y0 = state.view.cy - spanY / 2;
  const gx = x0 + ((px - PAD_L) / pw) * spanX;
  const gy = y0 + spanY - ((py - PAD_T) / ph) * spanY;
  return [gx, gy];
}

function clampView() {
  const halfX = 125 / state.view.zoom;
  const halfY = 110 / state.view.zoom;
  state.view.cx = Math.max(halfX, Math.min(250 - halfX, state.view.cx));
  state.view.cy = Math.max(halfY, Math.min(220 - halfY, state.view.cy));
}

function drawStarmap() {
  const data = activeData();
  if (!data) return;
  const canvas = $("starmap-canvas");
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  const pw = W - PAD_L - PAD_R;
  const ph = H - PAD_T - PAD_B;
  const scaleX = (pw / 250) * state.view.zoom;

  // Base background (SF2 matches official grey-black starmap, SF1 deep pitch black)
  ctx.fillStyle = data.game === 2 ? "#1c1c20" : "#000000";
  ctx.fillRect(0, 0, W, H);

  // Clip map interior
  ctx.save();
  ctx.beginPath();
  ctx.rect(PAD_L, PAD_T, pw, ph);
  ctx.clip();

  // 1. Nebulae
  if (state.layers.nebulae) {
    for (const n of data.nebulae) {
      if (data.game === 2 && state.era === "past" && !n.past) continue;
      const [px, py] = gameToCanvas(n.x, n.y, W, H);
      const r = Math.max(4, n.r * scaleX);
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      if (data.game === 2) {
        ctx.fillStyle = state.era === "past" ? "rgba(85, 255, 85, 0.42)" : "rgba(173, 202, 86, 0.78)";
      } else {
        ctx.fillStyle = "rgba(0, 170, 170, 0.28)";
      }
      ctx.fill();
    }
  }

  // 2. Coordinate grid (every 10 sectors)
  if (state.layers.grid) {
    ctx.strokeStyle = data.game === 2 ? "#7a2a2a" : "#003355";
    ctx.lineWidth = 1;
    for (let x = 0; x <= 250; x += 10) {
      const [px] = gameToCanvas(x, 0, W, H);
      ctx.beginPath();
      ctx.moveTo(Math.round(px) + 0.5, PAD_T);
      ctx.lineTo(Math.round(px) + 0.5, PAD_T + ph);
      ctx.stroke();
    }
    for (let y = 0; y <= 220; y += 10) {
      const [, py] = gameToCanvas(0, y, W, H);
      ctx.beginPath();
      ctx.moveTo(PAD_L, Math.round(py) + 0.5);
      ctx.lineTo(PAD_L + pw, Math.round(py) + 0.5);
      ctx.stroke();
    }
  }

  // 3. Flux wormhole network (spoiler layer)
  if (state.spoilers && state.layers.flux) {
    ctx.strokeStyle = "rgba(255, 85, 255, 0.65)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    for (const fl of data.fluxes) {
      const [x1, y1] = gameToCanvas(fl.x1, fl.y1, W, H);
      const [x2, y2] = gameToCanvas(fl.x2, fl.y2, W, H);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // 4. SF2 Trade Routes
  if (data.game === 2 && state.layers.routes && data.trademaps) {
    data.trademaps.forEach((tm, idx) => {
      if (state.focusedRoute !== null && state.focusedRoute !== idx) return;
      const col = ROUTE_COLORS[idx % ROUTE_COLORS.length];
      ctx.strokeStyle = col;
      ctx.lineWidth = state.focusedRoute === idx ? 3 : 1.75;
      const legs = tm.legs || [];
      const stops = [];
      for (let i = 0; i < tm.nlegs && i * 4 + 3 < legs.length; i++) {
        const lx1 = legs[i * 4], ly1 = legs[i * 4 + 1];
        const lx2 = legs[i * 4 + 2], ly2 = legs[i * 4 + 3];
        if ((lx1 === 0 && ly1 === 0) || (lx2 === 0 && ly2 === 0)) continue;
        const [x1, y1] = gameToCanvas(lx1, ly1, W, H);
        const [x2, y2] = gameToCanvas(lx2, ly2, W, H);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        stops.push([x1, y1], [x2, y2]);
      }
      if (state.focusedRoute === idx) {
        ctx.fillStyle = col;
        for (const [sx, sy] of stops) {
          ctx.beginPath();
          ctx.arc(sx, sy, 5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    });
  }

  // 5. Star systems
  const systems = visibleSystems(data);
  const dotR = Math.max(3, Math.min(7, 2.6 + state.view.zoom * 1.1));
  for (const s of systems) {
    const [px, py] = gameToCanvas(s.x, s.y, W, H);

    // SF1 Flare risk indicator (spoiler layer)
    if (data.game === 1 && state.spoilers && state.layers.flares && s.flaredate < 0) {
      ctx.strokeStyle = "#ff5555";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px, py, dotR + 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Search highlight ring
    if (state.highlightIds.has(s.id)) {
      ctx.strokeStyle = "#ffff55";
      ctx.lineWidth = 2;
      ctx.strokeRect(px - dotR - 4, py - dotR - 4, (dotR + 4) * 2, (dotR + 4) * 2);
    }

    // Black outline + spectral core (authentic Starflight map dot)
    ctx.fillStyle = "#000000";
    ctx.beginPath();
    ctx.arc(px, py, dotR + 1.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc(px, py, dotR, 0, Math.PI * 2);
    ctx.fill();

    // Subtle white cross reticle for Arth or trader worlds
    if (s.x === 125 && s.y === 100) {
      ctx.strokeStyle = "#55ffff";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px - 10, py); ctx.lineTo(px + 10, py);
      ctx.moveTo(px, py - 10); ctx.lineTo(px, py + 10);
      ctx.stroke();
    }
  }

  // 6. Landmarks
  if (state.layers.landmarks) {
    ctx.save();
    ctx.font = '12px "Starflight", monospace';
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const lm of data.landmarks) {
      if (lm.spoiler && !state.spoilers) continue;
      const [px, py] = gameToCanvas(lm.x, lm.y, W, H);
      const tw = ctx.measureText(lm.name).width;
      const boxW = tw + 8;
      let bx = px + 9;
      if (bx + boxW > PAD_L + pw - 2) bx = px - boxW - 9;
      bx = Math.max(PAD_L + 2, bx);
      const by = Math.max(PAD_T + 2, Math.min(PAD_T + ph - 18, py - 8));
      ctx.fillStyle = "rgba(0,0,0,0.88)";
      ctx.fillRect(bx, by, boxW, 16);
      ctx.strokeStyle = lm.spoiler ? "#ff5555" : "#55ffff";
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, boxW, 16);
      ctx.fillStyle = lm.spoiler ? "#ffff55" : "#55ffff";
      ctx.fillText(lm.name, bx + 4, by + 9);
    }
    ctx.restore();
  }

  // 7. Hovered reticle
  if (state.hoveredSystem) {
    const [px, py] = gameToCanvas(state.hoveredSystem.x, state.hoveredSystem.y, W, H);
    ctx.strokeStyle = "#55ffff";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px - 9, py - 9, 18, 18);
  }

  // 8. Selected target lock reticle
  if (state.selectedSystem) {
    const [px, py] = gameToCanvas(state.selectedSystem.x, state.selectedSystem.y, W, H);
    ctx.strokeStyle = "#ffff55";
    ctx.lineWidth = 2;
    const r = 12;
    ctx.beginPath();
    // 4 corner brackets
    ctx.moveTo(px - r, py - r + 5); ctx.lineTo(px - r, py - r); ctx.lineTo(px - r + 5, py - r);
    ctx.moveTo(px + r - 5, py - r); ctx.lineTo(px + r, py - r); ctx.lineTo(px + r, py - r + 5);
    ctx.moveTo(px - r, py + r - 5); ctx.lineTo(px - r, py + r); ctx.lineTo(px - r + 5, py + r);
    ctx.moveTo(px + r - 5, py + r); ctx.lineTo(px + r, py + r); ctx.lineTo(px + r, py + r - 5);
    ctx.stroke();
  }

  ctx.restore();

  // Outer axis ticks & coordinate numbers
  ctx.save();
  ctx.fillStyle = "#aaaaaa";
  ctx.font = '11px "Starflight", monospace';
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const step = state.view.zoom >= 2.2 ? 10 : 20;
  for (let x = 0; x <= 250; x += step) {
    const [px] = gameToCanvas(x, 0, W, H);
    if (px >= PAD_L - 4 && px <= PAD_L + pw + 4) {
      ctx.fillText(String(x).padStart(3, "0"), px, PAD_T + ph + 7);
    }
  }
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (let y = 0; y <= 220; y += step) {
    const [, py] = gameToCanvas(0, y, W, H);
    if (py >= PAD_T - 4 && py <= PAD_T + ph + 4) {
      ctx.fillText(String(y).padStart(3, "0"), PAD_L - 7, py);
    }
  }
  ctx.restore();

  // Crisp inner border
  ctx.strokeStyle = "#00aaaa";
  ctx.lineWidth = 2;
  ctx.strokeRect(PAD_L, PAD_T, pw, ph);
}

function findNearestSystem(gx, gy) {
  const data = activeData();
  if (!data) return null;
  let best = null;
  let bestD = 7 / state.view.zoom;
  for (const s of visibleSystems(data)) {
    const d = Math.hypot(s.x - gx, s.y - gy);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

function setupCanvasEvents() {
  const canvas = $("starmap-canvas");
  let dragging = false;
  let moved = false;
  let startX = 0, startY = 0, startCx = 0, startCy = 0;

  function toCanvasCoords(e) {
    const rect = canvas.getBoundingClientRect();
    return [
      ((e.clientX - rect.left) / rect.width) * canvas.width,
      ((e.clientY - rect.top) / rect.height) * canvas.height,
    ];
  }

  canvas.addEventListener("pointerdown", (e) => {
    dragging = true;
    moved = false;
    startX = e.clientX;
    startY = e.clientY;
    startCx = state.view.cx;
    startCy = state.view.cy;
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener("pointermove", (e) => {
    const [px, py] = toCanvasCoords(e);
    const [gx, gy] = canvasToGame(px, py, canvas.width, canvas.height);

    if (dragging) {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.hypot(dx, dy) > 4) moved = true;
      if (moved) {
        const rect = canvas.getBoundingClientRect();
        const spanX = 250 / state.view.zoom;
        const spanY = 220 / state.view.zoom;
        state.view.cx = startCx - (dx / rect.width) * spanX;
        state.view.cy = startCy + (dy / rect.height) * spanY;
        clampView();
        drawStarmap();
        return;
      }
    }

    const cx = Math.max(0, Math.min(250, Math.round(gx)));
    const cy = Math.max(0, Math.min(220, Math.round(gy)));
    $("tel-coords").textContent = `CURSOR X:${String(cx).padStart(3, "0")} Y:${String(cy).padStart(3, "0")}`;

    const near = findNearestSystem(gx, gy);
    if (near !== state.hoveredSystem) {
      state.hoveredSystem = near;
      if (near) {
        updateLockReadout(near, "SCAN");
      } else {
        updateLockReadout(state.selectedSystem, "LOCK");
      }
      drawStarmap();
    }
  });

  canvas.addEventListener("pointerup", (e) => {
    if (!dragging) return;
    dragging = false;
    if (!moved) {
      const [px, py] = toCanvasCoords(e);
      const [gx, gy] = canvasToGame(px, py, canvas.width, canvas.height);
      const near = findNearestSystem(gx, gy);
      if (near) {
        selectSystem(near);
        drawStarmap();
      }
    }
  });

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const [px, py] = toCanvasCoords(e);
    const [gx, gy] = canvasToGame(px, py, canvas.width, canvas.height);
    const factor = e.deltaY < 0 ? 1.25 : 0.8;
    const nextZoom = Math.max(1, Math.min(6, state.view.zoom * factor));
    if (nextZoom === state.view.zoom) return;
    state.view.zoom = nextZoom;
    // Keep cursor anchored
    const pw = canvas.width - PAD_L - PAD_R;
    const ph = canvas.height - PAD_T - PAD_B;
    const spanX = 250 / nextZoom;
    const spanY = 220 / nextZoom;
    state.view.cx = gx - ((px - PAD_L) / pw - 0.5) * spanX;
    state.view.cy = gy + ((py - PAD_T) / ph - 0.5) * spanY;
    clampView();
    updateZoomReadout();
    drawStarmap();
  }, { passive: false });

  canvas.addEventListener("keydown", (e) => {
    if (e.key === "+" || e.key === "=") {
      state.view.zoom = Math.min(6, state.view.zoom * 1.25);
      clampView(); updateZoomReadout(); drawStarmap();
    } else if (e.key === "-") {
      state.view.zoom = Math.max(1, state.view.zoom * 0.8);
      clampView(); updateZoomReadout(); drawStarmap();
    } else if (e.key === "0") {
      resetView(); drawStarmap();
    }
  });
}

function locateOnMap(raw) {
  const data = activeData();
  const q = raw.trim().toUpperCase();
  state.highlightIds.clear();
  if (!q) {
    drawStarmap();
    return;
  }

  // Coordinate pair: "125,100" or "125 100"
  const cm = q.match(/^(\d{1,3})[\s,]+(\d{1,3})$/);
  if (cm) {
    const tx = parseInt(cm[1], 10);
    const ty = parseInt(cm[2], 10);
    let best = null, bestD = Infinity;
    for (const s of visibleSystems(data)) {
      const d = Math.hypot(s.x - tx, s.y - ty);
      if (d < bestD) { bestD = d; best = s; }
    }
    if (best) {
      state.highlightIds.add(best.id);
      focusSystem(best);
    }
    return;
  }

  // Landmark match
  const lm = data.landmarks.find((l) => (!l.spoiler || state.spoilers) && l.name.toUpperCase().includes(q));
  if (lm) {
    const s = data.systems.find((sys) => sys.x === lm.x && sys.y === lm.y);
    if (s) {
      state.highlightIds.add(s.id);
      focusSystem(s, lm.orbit);
    } else {
      window._activateTab("tab-starmap");
      state.view.zoom = Math.max(state.view.zoom, 2.2);
      state.view.cx = lm.x;
      state.view.cy = lm.y;
      clampView();
      updateZoomReadout();
      drawStarmap();
    }
    return;
  }

  // Search systems by spectral class, mineral, surface, or SF2 trader name
  const hits = [];
  for (const s of visibleSystems(data)) {
    const match =
      s.spectral === q ||
      s.planets.some((p) =>
        p.surface.toUpperCase().includes(q) ||
        p.elements.some((e) => elementName(data, e).toUpperCase().includes(q)) ||
        (data.game === 2 && p.trader && traderName(data, p.trader).toUpperCase().includes(q))
      );
    if (match) {
      state.highlightIds.add(s.id);
      hits.push(s);
    }
  }
  if (hits.length) {
    focusSystem(hits[0]);
    $("tel-hover").textContent = `MATCHED ${hits.length} SYSTEM${hits.length === 1 ? "" : "S"} FOR "${q}"`;
  } else {
    $("tel-hover").textContent = `NO SECTOR MATCH FOR "${q}"`;
    drawStarmap();
  }
}

function focusSystem(sys, orbit = null) {
  window._activateTab("tab-starmap");
  state.view.zoom = Math.max(state.view.zoom, 2.2);
  state.view.cx = sys.x;
  state.view.cy = sys.y;
  clampView();
  updateZoomReadout();
  selectSystem(sys, orbit);
  drawStarmap();
}

// --------------------------------------------------------------- Sensor Deck

function updateLockReadout(sys, prefix = "LOCK") {
  $("tel-hover").textContent = sys
    ? `${prefix}: ${sys.spectral}-CLASS (${sys.x}, ${sys.y}) — ${sys.planets.length} PLANET${sys.planets.length === 1 ? "" : "S"}`
    : "HOVER A STAR TO SCAN";
}

function selectSystem(sys, preferredOrbit = null) {
  state.selectedSystem = sys;
  if (!sys || !sys.planets.length) {
    state.selectedPlanetOrbit = null;
  } else if (preferredOrbit && sys.planets.some((p) => p.orbit === preferredOrbit)) {
    state.selectedPlanetOrbit = preferredOrbit;
  } else {
    state.selectedPlanetOrbit = sys.planets[0].orbit;
  }
  updateLockReadout(sys, "LOCK");
  renderSensorDeck();
}

function renderSensorDeck() {
  const data = activeData();
  const s = state.selectedSystem;
  if (!s) return;

  const landmark = data.landmarks.find((l) => l.x === s.x && l.y === s.y && (!l.spoiler || state.spoilers));
  $("sensor-title").textContent = landmark ? landmark.name : `SECTOR (${s.x}, ${s.y})`;
  $("sensor-id").textContent = s.id;

  let extraRows = "";
  if (data.game === 1) {
    const flareText = state.spoilers
      ? (s.flaredate < 0
          ? `<span class="warn">IMMINENT / FLARING (${s.flaredate})</span>`
          : `STARDATE +${s.flaredate}`)
      : `<span class="dim">(CLASSIFIED — ENABLE OVERRIDE)</span>`;
    extraRows = `<dt>FLARE STATUS</dt><dd>${flareText}</dd>`;
  } else {
    const status = !s.present
      ? `<span class="hl">PAST ERA ONLY</span>`
      : s.charted
        ? `<span class="good">OUTSIDE NEBULA (CHARTED)</span>`
        : `<span class="warn">INSIDE CLOUD NEBULA</span>`;
    extraRows = `<dt>CHART STATUS</dt><dd>${status}</dd>`;
  }

  // Build 8-orbit interactive schematic
  const byOrbit = Object.fromEntries(s.planets.map((p) => [p.orbit, p]));
  let orbitsHtml = `<div class="orbit-star" style="color:${s.color}" title="${esc(s.spectralName)}">${esc(s.spectral)}</div>`;
  for (let o = 1; o <= 8; o++) {
    const p = byOrbit[o];
    if (p) {
      const sz = Math.max(8, Math.min(18, 6 + (p.massclass || 2) * 2));
      const col = SURFACE_COLORS[p.surftype] || "#aaaaaa";
      const active = state.selectedPlanetOrbit === o;
      orbitsHtml += `
        <button type="button" class="orbit-slot occupied" data-orbit="${o}" aria-pressed="${active}">
          <span class="planet-dot" style="width:${sz}px;height:${sz}px;background:${col};"></span>
          <span>#${o}</span>
        </button>`;
    } else {
      orbitsHtml += `<div class="orbit-slot" aria-hidden="true"><span class="dim">.</span><span>#${o}</span></div>`;
    }
  }

  $("sensor-body").innerHTML = `
    <dl class="kv-grid">
      <dt>COORDINATES</dt><dd>X:${String(s.x).padStart(3, "0")} Y:${String(s.y).padStart(3, "0")}</dd>
      <dt>STAR CLASS</dt><dd style="color:${s.color}">${esc(s.spectral)} — ${esc(s.spectralName)}</dd>
      <dt>PLANETS</dt><dd>${s.planets.length} OCCUPIED ORBITS</dd>
      ${extraRows}
    </dl>
    ${landmark ? `<p class="quote-box">${esc(landmark.note)}</p>` : ""}
    <div class="orbit-strip" role="group" aria-label="Planetary orbits 1 to 8">${orbitsHtml}</div>
  `;

  for (const btn of $("sensor-body").querySelectorAll(".orbit-slot.occupied")) {
    btn.addEventListener("click", () => {
      state.selectedPlanetOrbit = parseInt(btn.dataset.orbit, 10);
      renderSensorDeck();
    });
  }

  renderPlanetPanel();
}

function renderPlanetPanel() {
  const data = activeData();
  const s = state.selectedSystem;
  const p = s && s.planets.find((pl) => pl.orbit === state.selectedPlanetOrbit);
  if (!p) {
    $("planet-title").textContent = "PLANETARY ANALYSIS";
    $("planet-orbit-tag").textContent = "NO PLANETS";
    $("planet-body").innerHTML = `<p class="dim">THIS STAR SYSTEM HAS NO PLANETARY BODIES IN ORBIT.</p>`;
    return;
  }

  $("planet-title").textContent = `ORBIT ${p.orbit} — ${p.surface.toUpperCase()}`;
  $("planet-orbit-tag").textContent = `SPECIES #${p.species}`;

  const elems = p.elements.map((e) => elementName(data, e)).filter(Boolean);
  const tags = [];
  if (p.surftype === 5) tags.push(`<span class="ega-tag yellow">GAS GIANT (UNLANDABLE)</span>`);
  else tags.push(`<span class="ega-tag green">LANDABLE</span>`);
  if (p.bioseed || p.ecosystem) tags.push(`<span class="ega-tag green">BIOSIGNATURES</span>`);
  if (state.spoilers && p.ancientruins) tags.push(`<span class="ega-tag red">ANCIENT RUINS (${p.ancientruins})</span>`);
  if (state.spoilers && p.recentruins) tags.push(`<span class="ega-tag yellow">RECENT RUINS (${p.recentruins})</span>`);
  if (state.spoilers && p.leghkruins) tags.push(`<span class="ega-tag red">LEGHK RUINS (${p.leghkruins})</span>`);

  let traderRow = "";
  if (data.game === 2 && p.trader) {
    const tn = traderName(data, p.trader);
    traderRow = `<dt>TRADER POST</dt><dd><button type="button" class="bezel-btn sm" id="btn-jump-trader">${esc(tn)}</button></dd>`;
  }

  $("planet-body").innerHTML = `
    <div class="planet-visuals">
      <canvas id="planet-globe" class="planet-canvas" width="48" height="48" aria-label="Procedural planet globe"></canvas>
      <canvas id="planet-mercator" class="planet-canvas" width="96" height="48" aria-label="Procedural planet terrain preview"></canvas>
    </div>
    <dl class="kv-grid">
      <dt>SURFACE</dt><dd>${esc(p.surface)} (TYPE ${p.surftype})</dd>
      <dt>MASS</dt><dd>${p.mass ? `${(p.mass / 100).toFixed(2)} EARTHS (CLASS ${p.massclass})` : `CLASS ${p.massclass}`}</dd>
      <dt>TEMP BAND</dt><dd>${p.coldest} .. ${p.warmest}</dd>
      <dt>ATMOSPHERE</dt><dd>DENSITY ${p.atmodensity} / ACTIVITY ${p.atmoactivity}</dd>
      <dt>MINERALS</dt><dd>${elems.length ? esc(elems.join(", ")) : '<span class="dim">NONE / UNSCANNED</span>'}</dd>
      <dt>TERRAIN SEED</dt><dd>0x${p.seed.toString(16).padStart(4, "0").toUpperCase()}</dd>
      ${traderRow}
    </dl>
    <div class="tag-row">${tags.join("")}</div>
  `;

  drawPlanetArt(p, data.cmap);

  const jt = $("btn-jump-trader");
  if (jt) {
    jt.addEventListener("click", () => {
      window._activateTab("tab-traders");
      const card = document.getElementById(`trader-card-${p.trader}`);
      if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }
}

// Deterministic seeded procedural EGA planet terrain & globe using Starflight's real cmap!
function drawPlanetArt(planet, cmap) {
  const pal = (cmap && cmap[planet.surftype]) || (cmap && cmap[0]) || Array.from({ length: 64 }, (_, i) => i % 16);
  let seed = ((planet.seed || 1) * 2654435761) >>> 0;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Multi-octave periodic value noise on a 96x48 mercator grid
  const W = 96, H = 48;
  const grid = new Float32Array(W * H);
  for (let oct = 0; oct < 4; oct++) {
    const freq = 4 << oct;
    const amp = 1 / (1 << oct);
    const coarse = new Float32Array(freq * freq);
    for (let i = 0; i < coarse.length; i++) coarse[i] = rnd();
    for (let y = 0; y < H; y++) {
      const fy = (y / H) * freq;
      const y0 = Math.floor(fy) % freq, y1 = (y0 + 1) % freq;
      const ty = fy - Math.floor(fy);
      for (let x = 0; x < W; x++) {
        const fx = (x / W) * freq;
        const x0 = Math.floor(fx) % freq, x1 = (x0 + 1) % freq;
        const tx = fx - Math.floor(fx);
        const a = coarse[y0 * freq + x0] * (1 - tx) + coarse[y0 * freq + x1] * tx;
        const b = coarse[y1 * freq + x0] * (1 - tx) + coarse[y1 * freq + x1] * tx;
        grid[y * W + x] += (a * (1 - ty) + b * ty) * amp;
      }
    }
  }

  // Normalize to 0..63 and map through Starflight's cmap -> EGA16
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] < mn) mn = grid[i];
    if (grid[i] > mx) mx = grid[i];
  }
  const colorIdx = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = (grid[y * W + x] - mn) / (mx - mn || 1);
      if (planet.surftype === 5) {
        // Gas giant horizontal storm bands
        v = ((Math.sin((y / H) * Math.PI * 7 + v * 2.2) + 1) / 2);
      }
      const ci = Math.max(0, Math.min(63, Math.floor(v * 63)));
      colorIdx[y * W + x] = pal[ci] & 0x0f;
    }
  }

  // Draw Mercator strip
  const mc = $("planet-mercator");
  if (mc) {
    const mctx = mc.getContext("2d");
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        mctx.fillStyle = EGA16[colorIdx[y * W + x]];
        mctx.fillRect(x, y, 1, 1);
      }
    }
  }

  // Draw orthographic shaded EGA globe (48x48)
  const gc = $("planet-globe");
  if (gc) {
    const gctx = gc.getContext("2d");
    gctx.fillStyle = "#000000";
    gctx.fillRect(0, 0, 48, 48);
    const R = 21;
    for (let py = 0; py < 48; py++) {
      for (let px = 0; px < 48; px++) {
        const dx = (px - 23.5) / R;
        const dy = (py - 23.5) / R;
        const d2 = dx * dx + dy * dy;
        if (d2 > 1) continue;
        const dz = Math.sqrt(1 - d2);
        // Subtle limb shadow (EGA dithering on dark limb)
        const light = dx * -0.45 + dy * -0.35 + dz * 0.82;
        if (light < 0.16 && ((px + py) & 1) === 0) {
          gctx.fillStyle = "#000000";
          gctx.fillRect(px, py, 1, 1);
          continue;
        }
        const u = Math.floor(((Math.atan2(dx, dz) / (Math.PI * 2)) + 0.5) * W) % W;
        const v = Math.floor((Math.asin(dy) / Math.PI + 0.5) * (H - 1));
        gctx.fillStyle = EGA16[colorIdx[v * W + u]];
        gctx.fillRect(px, py, 1, 1);
      }
    }
  }
}

// --------------------------------------------------------------- Systems Table

function renderSystemsTable() {
  const data = activeData();
  if (!data) return;
  const q = $("sys-search").value.trim().toUpperCase();
  const sp = $("sys-spectral").value;
  const surf = $("sys-surface").value;

  const rows = visibleSystems(data).filter((s) => {
    if (sp && s.spectral !== sp) return false;
    if (surf && !s.planets.some((p) => p.surface === surf)) return false;
    if (!q) return true;
    const coordStr = `${s.x},${s.y}`;
    if (coordStr.includes(q) || s.spectral === q) return true;
    return s.planets.some((p) =>
      p.surface.toUpperCase().includes(q) ||
      p.elements.some((e) => elementName(data, e).toUpperCase().includes(q)) ||
      (data.game === 2 && p.trader && traderName(data, p.trader).toUpperCase().includes(q))
    );
  });

  $("sys-count").textContent = `${rows.length} SYSTEM${rows.length === 1 ? "" : "S"}`;

  const html = rows.map((s) => {
    const surfs = [...new Set(s.planets.map((p) => p.surface.toUpperCase()))].join(", ") || "NONE";
    const mins = new Set();
    const traders = new Set();
    for (const p of s.planets) {
      for (const e of p.elements) mins.add(elementName(data, e));
      if (data.game === 2 && p.trader) traders.add(traderName(data, p.trader));
    }
    const notes = [
      ...[...traders].map((t) => `(TRADER: ${t})`),
      ...[...mins].slice(0, 4),
    ].join(", ") || "---";

    return `
      <tr data-row-sys="${esc(s.id)}">
        <th scope="row">${String(s.x).padStart(3, "0")}, ${String(s.y).padStart(3, "0")}</th>
        <td style="color:${s.color}">${esc(s.spectral)}</td>
        <td>${s.planets.length}</td>
        <td>${esc(surfs)}</td>
        <td>${esc(notes)}</td>
        <td><button type="button" class="bezel-btn sm" data-jump-sys="${esc(s.id)}">PLOT</button></td>
      </tr>`;
  }).join("");

  $("systems-tbody").innerHTML = html;
  for (const row of $("systems-tbody").querySelectorAll("tr[data-row-sys]")) {
    row.addEventListener("click", () => {
      const s = data.systems.find((x) => x.id === row.dataset.rowSys);
      if (s) focusSystem(s);
    });
  }
}

// --------------------------------------------------------------- Races & Vessels

function renderRacesAndVessels() {
  const data = activeData();
  if (!data) return;

  if (data.game === 1) {
    $("races-heading").textContent = "STARFLIGHT I — SENTIENT SPECIES";
    $("races-grid").innerHTML = data.races.map((r) => `
      <article class="entry-card">
        <div class="entry-card-head">
          <span>${esc(r.name)}</span>
          <span class="dim">${esc(r.disposition)}</span>
        </div>
        <div class="entry-card-body">
          <p>${esc(r.summary)}</p>
          <div class="tag-row">
            <button type="button" class="bezel-btn sm" data-jump-xy="${r.home[0]},${r.home[1]}">
              LOCATE SECTOR (${r.home[0]}, ${r.home[1]})
            </button>
          </div>
        </div>
      </article>`).join("");

    for (const b of $("races-grid").querySelectorAll("[data-jump-xy]")) {
      b.addEventListener("click", () => locateOnMap(b.dataset.jumpXy));
    }
  } else {
    $("races-heading").textContent = "STARFLIGHT II — ALIEN COMM PORTRAITS (CPICS.VGA) & CREW RACES";
    const cpics = data.art.cpics || [];
    const crewCards = (data.crewmembers || []).map((c) => `
      <article class="entry-card">
        <div class="entry-card-head">
          <span>CREW SPECIES: ${esc(c.name)}</span>
          <span class="dim">LEARN ${c.learnrate} / DUR ${c.durability}</span>
        </div>
        <div class="entry-card-body">
          <dl class="kv-grid">
            <dt>INIT SKILLS</dt><dd>${c.skills.join(" / ")}</dd>
            <dt>MAX SKILLS</dt><dd>${c.maxskills.join(" / ")}</dd>
          </dl>
          <p class="dim">SCI / NAV / ENG / COM / MED</p>
        </div>
      </article>`).join("");

    const cpicCards = cpics.map((img) => `
      <article class="entry-card">
        <div class="entry-card-head">
          <span>COMM PORTRAIT #${String(img.idx).padStart(2, "0")}</span>
          <span class="dim">${img.w}x${img.h}</span>
        </div>
        <div class="entry-card-body">
          <button type="button" class="pixel-art-btn" data-zoom-src="${esc(img.src)}" data-zoom-title="SF2 COMM PORTRAIT #${img.idx}">
            <img src="${esc(img.src)}" alt="Starflight 2 alien communications portrait ${img.idx}" class="pixel-art" loading="lazy">
          </button>
        </div>
      </article>`).join("");

    $("races-grid").innerHTML = crewCards + cpicCards;
    wireZoomButtons($("races-grid"));
  }

  // Vessels (both games, with real SF1 42-byte scan silhouette rendering!)
  const origMap = data.game === 1 ? SF1_ORIGINATOR_NAMES : SF2_ORIGINATOR_NAMES;
  $("vessels-grid").innerHTML = data.vessels
    .filter((v) => v.mass > 0 || v.armor > 0 || v.shields > 0 || (v.scan && v.scan.some(Boolean)))
    .map((v) => {
      const orig = origMap[v.originator] || `FACTION #${v.originator}`;
      const scanCanvas = v.scan
        ? `<canvas class="ship-scan-canvas" width="160" height="72" data-vessel-scan="${v.idx}" aria-label="Vessel ${v.idx} sensor silhouette"></canvas>`
        : "";
      return `
        <article class="entry-card">
          <div class="entry-card-head">
            <span>VESSEL #${v.idx} (${esc(orig)})</span>
            <span class="dim">TYPE ${v.type}</span>
          </div>
          <div class="entry-card-body">
            ${scanCanvas}
            <dl class="kv-grid">
              <dt>MASS</dt><dd>${v.mass}</dd>
              <dt>ARMOR / SHLD</dt><dd>${v.armor} / ${v.shields}</dd>
              <dt>WEAPONS</dt><dd>LAS ${v.laser} / MIS ${v.missile} / PLS ${v.plasma}</dd>
              <dt>MOBILITY</dt><dd>${v.mobility} (FIRE ${v.firerate})</dd>
            </dl>
          </div>
        </article>`;
    }).join("");

  // Draw SF1 42-byte vessel scan tables!
  for (const cv of $("vessels-grid").querySelectorAll("[data-vessel-scan]")) {
    const v = data.vessels[parseInt(cv.dataset.vesselScan, 10)];
    if (v && v.scan) drawVesselScan(cv, v.scan);
  }
}

// Render Starflight 1's 42-byte scan outline table (symmetrical hull profile slices)
function drawVesselScan(canvas, scan) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = "#000014";
  ctx.fillRect(0, 0, W, H);

  // Subtle EGA sensor grid
  ctx.strokeStyle = "#002244";
  ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 16) {
    ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); ctx.stroke();
  }
  for (let y = 0; y < H; y += 12) {
    ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke();
  }

  // Draw 42 scan bytes as crisp pixel vector profile mirrored around center axis
  const cx = W / 2, cy = H / 2;
  const maxVal = Math.max(1, ...scan);
  ctx.strokeStyle = "#55ffff";
  ctx.fillStyle = "rgba(0, 170, 170, 0.35)";
  const stepX = (W - 24) / Math.max(1, scan.length - 1);

  ctx.beginPath();
  for (let i = 0; i < scan.length; i++) {
    const x = 12 + i * stepX;
    const h = (scan[i] / maxVal) * (H * 0.42);
    if (i === 0) ctx.moveTo(x, cy - h);
    else ctx.lineTo(x, cy - h);
  }
  for (let i = scan.length - 1; i >= 0; i--) {
    const x = 12 + i * stepX;
    const h = (scan[i] / maxVal) * (H * 0.42);
    ctx.lineTo(x, cy + h);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Centerline
  ctx.strokeStyle = "#55ff55";
  ctx.beginPath();
  ctx.moveTo(8, cy + 0.5);
  ctx.lineTo(W - 8, cy + 0.5);
  ctx.stroke();
}

// --------------------------------------------------------------- Traders / Minerals

function renderTradersTab() {
  const data = activeData();
  if (!data) return;
  const box = $("traders-content");

  if (data.game === 1) {
    box.innerHTML = `
      <section class="deck-section">
        <h2 class="section-heading">STARFLIGHT I — ELEMENTS</h2>
        <div class="tag-row">
          ${data.elements.map((e, i) => e ? `<button type="button" class="bezel-btn sm" data-find-elem="${esc(e)}">#${i} ${esc(e)}</button>` : "").join("")}
        </div>
      </section>
      <section class="deck-section">
        <h2 class="section-heading">STARFLIGHT I — ATMOSPHERIC &amp; SURFACE COMPOUNDS</h2>
        <div class="tag-row">
          ${data.compounds.map((c, i) => c ? `<span class="ega-tag">#${i} ${esc(c)}</span>` : "").join("")}
        </div>
      </section>`;
    for (const b of box.querySelectorAll("[data-find-elem]")) {
      b.addEventListener("click", () => {
        $("map-query").value = b.dataset.findElem;
        locateOnMap(b.dataset.findElem);
      });
    }
    return;
  }

  // Starflight 2: 6 Trade Maps + 44 Traders with Huffman greetings & analyses!
  const trpics = data.art.trpics || [];
  const mapsHtml = data.trademaps.map((tm, idx) => `
    <article class="entry-card">
      <div class="entry-card-head">
        <span style="color:${ROUTE_COLORS[idx % ROUTE_COLORS.length]}">ROUTE #${idx + 1}: ${esc(tm.name)}</span>
        <span class="dim">${tm.nlegs} LEGS</span>
      </div>
      <div class="entry-card-body">
        <p>STOPS: ${esc(tm.labels)}</p>
        <p class="dim">TRADERS: ${esc(tm.traders.filter(Boolean).map((id) => traderName(data, id)).join(" -> "))}</p>
        <p class="dim">GOODS: ${esc(tm.artifacts.filter(Boolean).map((id) => artifactName(data, id)).join(", "))}</p>
        <div class="tag-row">
          <button type="button" class="bezel-btn sm" data-plot-route="${idx}">HIGHLIGHT ON STARMAP</button>
        </div>
      </div>
    </article>`).join("");

  const tradersHtml = data.traders
    .filter((t) => t.name && t.name.length > 0)
    .map((t) => {
      const pic = trpics[t.idx % trpics.length];
      const sells = [t.sell1, t.sell2, t.sell3].filter(Boolean).map((id) => artifactName(data, id));
      const buys = [t.buy1, t.buy2].filter(Boolean).map((id) => artifactName(data, id));
      return `
        <article class="entry-card" id="trader-card-${t.idx}">
          <div class="entry-card-head">
            <span>#${t.idx} ${esc(t.name)}</span>
            <span class="dim">TECH ${t.techlevel} / ECON ${t.economy}</span>
          </div>
          <div class="entry-card-body">
            <div class="portrait-row">
              ${pic ? `<button type="button" class="pixel-art-btn" data-zoom-src="${esc(pic.src)}" data-zoom-title="TRADER: ${esc(t.name)}"><img src="${esc(pic.src)}" alt="${esc(t.name)} portrait" class="pixel-art" loading="lazy"></button>` : ""}
              <div>
                <dl class="kv-grid">
                  <dt>SELLS</dt><dd>${sells.length ? esc(sells.join(", ")) : '<span class="dim">NONE</span>'}</dd>
                  <dt>BUYS</dt><dd>${buys.length ? esc(buys.join(", ")) : '<span class="dim">NONE</span>'}</dd>
                  <dt>STOCK</dt><dd>${t.stock1} / ${t.stock2} / ${t.stock3}</dd>
                </dl>
              </div>
            </div>
            ${t.analysis ? `<p>${esc(t.analysis)}</p>` : ""}
            ${t.greeting ? `<p class="quote-box">"${esc(t.greeting)}"</p>` : ""}
          </div>
        </article>`;
    }).join("");

  box.innerHTML = `
    <section class="deck-section">
      <h2 class="section-heading">CLOUD NEBULA TRADE MAPS (6 ROUTES)</h2>
      <div class="card-grid">${mapsHtml}</div>
    </section>
    <section class="deck-section">
      <h2 class="section-heading">INTERSTELLAR TRADERS (${data.traders.filter((t) => t.name).length})</h2>
      <div class="card-grid">${tradersHtml}</div>
    </section>`;

  for (const b of box.querySelectorAll("[data-plot-route]")) {
    b.addEventListener("click", () => {
      state.focusedRoute = parseInt(b.dataset.plotRoute, 10);
      state.layers.routes = true;
      $("tog-routes").setAttribute("aria-pressed", "true");
      window._activateTab("tab-starmap");
      resetView();
      drawStarmap();
    });
  }
  wireZoomButtons(box);
}

// --------------------------------------------------------------- Xenobiology & Items

function renderXenoTab() {
  const data = activeData();
  if (!data) return;
  const box = $("xeno-content");

  if (data.game === 1) {
    const lms = data.landmarks.filter((l) => !l.spoiler || state.spoilers);
    box.innerHTML = `
      <section class="deck-section">
        <h2 class="section-heading">STARFLIGHT I — NOTABLE WORLDS &amp; LANDMARKS</h2>
        <p class="dim">${state.spoilers ? "MAINFRAME OVERRIDE ACTIVE — SHOWING ALL PLOT COORDINATES." : "PLAYER MODE ACTIVE — ENABLE MAINFRAME OVERRIDE IN THE TOP BAR TO REVEAL PLOT WORLDS."}</p>
        <div class="card-grid">
          ${lms.map((l) => `
            <article class="entry-card">
              <div class="entry-card-head">
                <span>${esc(l.name)}</span>
                <span class="dim">(${l.x}, ${l.y}) ORBIT ${l.orbit}</span>
              </div>
              <div class="entry-card-body">
                <p>${esc(l.note)}</p>
                <button type="button" class="bezel-btn sm" data-jump-xy="${l.x},${l.y}">PLOT ON STARMAP</button>
              </div>
            </article>`).join("")}
        </div>
      </section>`;
    for (const b of box.querySelectorAll("[data-jump-xy]")) {
      b.addEventListener("click", () => locateOnMap(b.dataset.jumpXy));
    }
    return;
  }

  // Starflight 2: 43 Creatures + 56 Artifacts & Trade Goods + 25 Elements
  const creaturesHtml = data.creatures
    .filter((c) => c.name)
    .map((c) => `
      <article class="entry-card">
        <div class="entry-card-head">
          <span>#${c.idx} ${esc(c.name)}</span>
          <span class="dim">VAL ${c.value} / DMG ${c.damage}</span>
        </div>
        <div class="entry-card-body">
          ${c.description ? `<p>${esc(c.description)}</p>` : ""}
          ${c.behavior ? `<p class="quote-box">${esc(c.behavior)}</p>` : ""}
        </div>
      </article>`).join("");

  const itemsHtml = data.artifacts
    .filter((a) => a.name)
    .map((a) => `
      <tr>
        <th scope="row">${esc(a.name)}</th>
        <td>${a.kind === 1 ? '<span class="hl">ARTIFACT</span>' : '<span class="good">TRADE GOOD</span>'}</td>
        <td>${a.volume} M&sup3;</td>
        <td>${a.value} MU</td>
      </tr>`).join("");

  box.innerHTML = `
    <section class="deck-section">
      <h2 class="section-heading">STARFLIGHT II — XENOBIOLOGY CATALOG (${data.creatures.filter((c) => c.name).length} CREATURES)</h2>
      <div class="card-grid">${creaturesHtml}</div>
    </section>
    <section class="deck-section">
      <h2 class="section-heading">ARTIFACTS &amp; TRADE GOODS (${data.artifacts.filter((a) => a.name).length})</h2>
      <div tabindex="0" role="region" aria-label="Artifacts and trade goods" class="table-wrapper">
        <table class="ega-table">
          <thead>
            <tr><th scope="col">ITEM</th><th scope="col">CLASS</th><th scope="col">VOLUME</th><th scope="col">BASE VALUE</th></tr>
          </thead>
          <tbody>${itemsHtml}</tbody>
        </table>
      </div>
    </section>`;
}

// --------------------------------------------------------------- Art Archive

function renderGalleryTab() {
  const sf2 = state.data[2];
  if (!sf2 || !sf2.art) return;
  const art = sf2.art;
  const box = $("gallery-content");

  const section = (title, items, wide = false) => `
    <section class="deck-section">
      <h2 class="section-heading">${esc(title)} (${items.length})</h2>
      <div class="gallery-grid${wide ? " wide" : ""}">
        ${items.map((it) => `
          <div class="gallery-item">
            <button type="button" class="pixel-art-btn" data-zoom-src="${esc(it.src)}" data-zoom-title="${esc(title)} #${it.idx}">
              <img src="${esc(it.src)}" alt="${esc(title)} frame ${it.idx}" class="pixel-art" loading="lazy">
            </button>
            <div class="gallery-caption">#${String(it.idx).padStart(2, "0")} (${it.w}x${it.h})</div>
          </div>`).join("")}
      </div>
    </section>`;

  box.innerHTML = `
    <p class="dim" style="margin-top:0">DECODED DIRECTLY FROM STARFLIGHT II'S ORIGINAL 1989 .VGA AND .RAW FILES USING BIGPAL VGA DAC PALETTES. CLICK ANY FRAME TO INSPECT.</p>
    ${section("TITLE, ENDING & STARPORT SCENES", [...art.splsh, ...art.endpic, ...art.port], true)}
    ${section("ALIEN COMM PORTRAITS (CPICS.VGA)", art.cpics)}
    ${section("TRADER PORTRAITS (TRPICS.VGA)", art.trpics)}
    ${section("STARPORT & SHIP SCENES (STRPICS.RAW)", art.strpics)}
    ${section("ANIMATION & SPACE SPRITES (ANIM.RAW / STARS.VGA)", [...art.anim, ...art.stars])}
  `;
  wireZoomButtons(box);
}

function wireZoomButtons(root) {
  for (const btn of root.querySelectorAll("[data-zoom-src]")) {
    btn.addEventListener("click", () => {
      openLightbox(btn.dataset.zoomTitle, btn.dataset.zoomSrc, "ORIGINAL 1989 STARFLIGHT II VGA/RAW ASSET — BINARY SYSTEMS / ELECTRONIC ARTS");
    });
  }
}

init().catch((err) => {
  console.error(err);
  $("strip-game-status").textContent = `MAINFRAME ERROR: ${err.message}`;
});
