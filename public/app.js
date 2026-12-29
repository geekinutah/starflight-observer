// Starflight Observer — Interstel Galactic Mainframe
// Pure vanilla ES module, zero runtime dependencies.

const EGA16 = [
  "#000000", "#0000aa", "#00aa00", "#00aaaa",
  "#aa0000", "#aa00aa", "#aa5500", "#aaaaaa",
  "#555555", "#5555ff", "#55ff55", "#55ffff",
  "#ff5555", "#ff55ff", "#ffff55", "#ffffff",
];

// Authentic surface types from PLSET-OV.c & ICONP-OV.c PLAN-IC-CASES (verified in-game):
// 1=Gas Giant (VIOLET), 2=Ocean (BLUE->#55ffff), 3=Frozen (WHITE), 4=Molten (RED), 5=Rocky (BROWN)
const SURFACE_COLORS = {
  1: "#aa00aa", // Gas Giant
  2: "#55ffff", // Ocean
  3: "#ffffff", // Frozen
  4: "#aa0000", // Molten
  5: "#aa5500", // Rocky
};

const TEMP_NAMES = ["SUBFREEZING", "ARCTIC", "TEMPERATE", "TROPICAL", "SEARING", "INFERNO"];
const DENSITY_NAMES = ["NONE", "VERY THIN", "THIN", "MODERATE", "THICK", "VERY THICK"];
const WEATHER_NAMES = ["NONE", "CALM", "MODERATE", "VIOLENT", "VERY VIOLENT"];

const ROUTE_COLORS = [
  "#55ffff", "#ffff55", "#ff55ff", "#55ff55", "#ff5555", "#5555ff",
];

const SINGULARITY_POS = { x: 244, y: 149 };

const state = {
  game: 1,
  spoilers: false,
  era: "present", // "present" | "past" (SF2)
  data: { 1: null, 2: null },
  selectedSystem: null,
  selectedSingularity: false,
  selectedPlanetOrbit: null,
  hoveredSystem: null,
  hoveredSingularity: false,
  highlightIds: new Set(),
  focusedRoute: null,
  sysRuinsOnly: false,
  sysColonyOnly: false,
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

function creatureById(data, id) {
  if (!id || !data.creatures) return null;
  return data.creatures.find((c) => c.idx === id) || null;
}

function isLandmarkVisible(lm) {
  if (lm.spoiler && !state.spoilers) return false;
  if (state.game === 2 && lm.era && lm.era !== "both" && lm.era !== state.era) return false;
  return true;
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
  state.hoveredSingularity = false;
  state.selectedSingularity = false;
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
  const banner = document.querySelector(".port-banner");
  if (banner) banner.src = g === 1 ? "assets/sf1/scenes/tport.png" : "assets/sf2/port/00.png";

  // Select home Starport system: SF1 Arth (125, 100), SF2 Starport (35, 73)
  const homeX = g === 1 ? 125 : 35;
  const homeY = g === 1 ? 100 : 73;
  const home =
    data.systems.find((s) => s.x === homeX && s.y === homeY) ||
    data.systems.reduce((best, s) =>
      Math.hypot(s.x - homeX, s.y - homeY) < Math.hypot(best.x - homeX, best.y - homeY) ? s : best
    );
  resetView();
  selectSystem(home, 1);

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
    renderGalleryTab();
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
    renderSensorDeck();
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
  $("sys-ruins-only").addEventListener("click", () => {
    state.sysRuinsOnly = !state.sysRuinsOnly;
    $("sys-ruins-only").setAttribute("aria-pressed", String(state.sysRuinsOnly));
    renderSystemsTable();
  });
  $("sys-colony-only").addEventListener("click", () => {
    state.sysColonyOnly = !state.sysColonyOnly;
    $("sys-colony-only").setAttribute("aria-pressed", String(state.sysColonyOnly));
    renderSystemsTable();
  });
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

  panels.forEach((panel, i) => {
    panel.addEventListener("beforematch", () => activate(tabs[i]));
  });

  window._activateTab = (id) => activate($(id));
}

function setupDialogs() {
  const credits = $("credits-dialog");
  $("btn-credits").addEventListener("click", () => credits.showModal());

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

// Draw SF2's iconic multi-ring concentric Singularity / Time Anomaly icon (W9646)
function drawSingularityIcon(ctx, px, py, dotR) {
  const baseR = Math.max(8, dotR * 2.2);
  const ringColors = ["#5555ff", "#ff55ff", "#55ffff", "#ffff55", "#ffffff"];

  ctx.save();
  // Dark outer backing so it stands out sharply over grid lines
  ctx.fillStyle = "#000000";
  ctx.beginPath();
  ctx.arc(px, py, baseR + 3, 0, Math.PI * 2);
  ctx.fill();

  // Diagonal anomaly flare rays
  ctx.strokeStyle = "#ff55ff";
  ctx.lineWidth = 1.5;
  const ray = baseR + 5;
  ctx.beginPath();
  ctx.moveTo(px - ray, py); ctx.lineTo(px + ray, py);
  ctx.moveTo(px, py - ray); ctx.lineTo(px, py + ray);
  const d = ray * 0.72;
  ctx.moveTo(px - d, py - d); ctx.lineTo(px + d, py + d);
  ctx.moveTo(px - d, py + d); ctx.lineTo(px + d, py - d);
  ctx.stroke();

  // Concentric multi-color rings (inspired by starflt2 W9646)
  for (let i = 0; i < ringColors.length; i++) {
    const r = baseR * (1 - i * 0.19);
    ctx.strokeStyle = ringColors[i];
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.arc(px, py, Math.max(1.5, r), 0, Math.PI * 2);
    ctx.stroke();
  }

  // Dark singularity event-horizon core with bright white pinpoint
  ctx.fillStyle = "#000000";
  ctx.beginPath();
  ctx.arc(px, py, Math.max(2, baseR * 0.28), 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(Math.round(px) - 1, Math.round(py) - 1, 2, 2);
  ctx.restore();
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

  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.beginPath();
  ctx.rect(PAD_L, PAD_T, pw, ph);
  ctx.clip();

  // 1. Nebulae (exact ICONP-OV.c DK-GREEN #00AA00 in both SF1 & SF2!)
  if (state.layers.nebulae) {
    for (const n of data.nebulae) {
      if (data.game === 2 && state.era === "past" && !n.past) continue;
      const [px, py] = gameToCanvas(n.x, n.y, W, H);
      const r = Math.max(4, n.r * scaleX);
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fillStyle = data.game === 2 ? "rgba(0, 170, 0, 0.85)" : "rgba(0, 170, 0, 0.72)";
      ctx.fill();
    }
  }

  // 2. Coordinate grid (subtle dark grid over authentic black space)
  if (state.layers.grid) {
    ctx.strokeStyle = data.game === 2 ? "#1f2430" : "#002844";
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

    // SF2 Starport (35, 73): iconic purple/magenta star!
    if (data.game === 2 && s.isStarport) {
      ctx.strokeStyle = "#aa00aa";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, dotR + 4, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = "#ff55ff";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px - 11, py); ctx.lineTo(px + 11, py);
      ctx.moveTo(px, py - 11); ctx.lineTo(px, py + 11);
      ctx.stroke();

      ctx.fillStyle = "#000000";
      ctx.beginPath();
      ctx.arc(px, py, dotR + 2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#ff55ff";
      ctx.beginPath();
      ctx.arc(px, py, dotR + 0.8, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }

    // Black outline + spectral core
    ctx.fillStyle = "#000000";
    ctx.beginPath();
    ctx.arc(px, py, dotR + 1.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc(px, py, dotR, 0, Math.PI * 2);
    ctx.fill();

    // SF1 Arth Starport cyan cross reticle
    if (data.game === 1 && s.x === 125 && s.y === 100) {
      ctx.strokeStyle = "#55ffff";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px - 10, py); ctx.lineTo(px + 10, py);
      ctx.moveTo(px, py - 10); ctx.lineTo(px, py + 10);
      ctx.stroke();
    }
  }

  // 5b. SF2 Singularity (Time Anomaly) at (244, 149)
  if (data.game === 2) {
    const [spx, spy] = gameToCanvas(SINGULARITY_POS.x, SINGULARITY_POS.y, W, H);
    drawSingularityIcon(ctx, spx, spy, dotR);
  }

  // 6. Landmarks (era-filtered for SF2 & viewport-culled when zoomed!)
  if (state.layers.landmarks) {
    ctx.save();
    ctx.font = '12px "Starflight", monospace';
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const lm of data.landmarks) {
      if (!isLandmarkVisible(lm)) continue;
      const [px, py] = gameToCanvas(lm.x, lm.y, W, H);
      if (px < PAD_L - 8 || px > PAD_L + pw + 8 || py < PAD_T - 8 || py > PAD_T + ph + 8) continue;
      const tw = ctx.measureText(lm.name).width;
      const boxW = tw + 8;
      const offset = lm.isSingularity ? 14 : 9;
      let bx = px + offset;
      if (bx + boxW > PAD_L + pw - 2) bx = px - boxW - offset;
      bx = Math.max(PAD_L + 2, bx);
      const yShift = lm.name === "GORZEK" ? -20 : -8;
      const by = Math.max(PAD_T + 2, Math.min(PAD_T + ph - 18, py + yShift));
      ctx.fillStyle = "rgba(0,0,0,0.88)";
      ctx.fillRect(bx, by, boxW, 16);
      const borderCol = lm.isStarport || lm.isSingularity ? "#ff55ff" : (lm.spoiler ? "#ff5555" : "#55ffff");
      const textCol = lm.isStarport || lm.isSingularity ? "#ff55ff" : (lm.spoiler ? "#ffff55" : "#55ffff");
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, boxW, 16);
      ctx.fillStyle = textCol;
      ctx.fillText(lm.name, bx + 4, by + 9);
    }
    ctx.restore();
  }

  // 7. Hovered reticle
  if (state.hoveredSingularity && data.game === 2) {
    const [px, py] = gameToCanvas(SINGULARITY_POS.x, SINGULARITY_POS.y, W, H);
    ctx.strokeStyle = "#55ffff";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px - 14, py - 14, 28, 28);
  } else if (state.hoveredSystem) {
    const [px, py] = gameToCanvas(state.hoveredSystem.x, state.hoveredSystem.y, W, H);
    ctx.strokeStyle = "#55ffff";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px - 9, py - 9, 18, 18);
  }

  // 8. Selected target lock reticle
  if (state.selectedSingularity && data.game === 2) {
    const [px, py] = gameToCanvas(SINGULARITY_POS.x, SINGULARITY_POS.y, W, H);
    drawLockBrackets(ctx, px, py, 16);
  } else if (state.selectedSystem) {
    const [px, py] = gameToCanvas(state.selectedSystem.x, state.selectedSystem.y, W, H);
    drawLockBrackets(ctx, px, py, 12);
  }

  ctx.restore();

  // Outer axis ticks & coordinate numbers (matching in-game MAP-OV.c WE585 grey ticks every 5 / labels every 25)
  ctx.save();
  ctx.strokeStyle = "#555555";
  ctx.lineWidth = 1.5;
  ctx.fillStyle = "#aaaaaa";
  ctx.font = '11px "Starflight", monospace';
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const labelStep = state.view.zoom >= 2.2 ? 10 : 25;
  for (let x = 0; x <= 250; x += 5) {
    const [px] = gameToCanvas(x, 0, W, H);
    if (px < PAD_L || px > PAD_L + pw) continue;
    const isMaj = x % labelStep === 0;
    ctx.beginPath();
    ctx.moveTo(Math.round(px) + 0.5, PAD_T + ph);
    ctx.lineTo(Math.round(px) + 0.5, PAD_T + ph - (isMaj ? 6 : 3));
    ctx.stroke();
    if (isMaj) ctx.fillText(String(x).padStart(3, "0"), px, PAD_T + ph + 7);
  }
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (let y = 0; y <= 220; y += 5) {
    const [, py] = gameToCanvas(0, y, W, H);
    if (py < PAD_T || py > PAD_T + ph) continue;
    const isMaj = y % labelStep === 0;
    ctx.beginPath();
    ctx.moveTo(PAD_L, Math.round(py) + 0.5);
    ctx.lineTo(PAD_L + (isMaj ? 6 : 3), Math.round(py) + 0.5);
    ctx.stroke();
    if (isMaj) ctx.fillText(String(y).padStart(3, "0"), PAD_L - 7, py);
  }
  ctx.restore();

  ctx.strokeStyle = data.game === 2 ? "#555555" : "#00aaaa";
  ctx.lineWidth = 2;
  ctx.strokeRect(PAD_L, PAD_T, pw, ph);
}

function drawLockBrackets(ctx, px, py, r) {
  ctx.strokeStyle = "#ffff55";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(px - r, py - r + 5); ctx.lineTo(px - r, py - r); ctx.lineTo(px - r + 5, py - r);
  ctx.moveTo(px + r - 5, py - r); ctx.lineTo(px + r, py - r); ctx.lineTo(px + r, py - r + 5);
  ctx.moveTo(px - r, py + r - 5); ctx.lineTo(px - r, py + r); ctx.lineTo(px - r + 5, py + r);
  ctx.moveTo(px + r - 5, py + r); ctx.lineTo(px + r, py + r); ctx.lineTo(px + r, py + r - 5);
  ctx.stroke();
}

function isNearSingularity(gx, gy) {
  return state.game === 2 && Math.hypot(gx - SINGULARITY_POS.x, gy - SINGULARITY_POS.y) < 9 / state.view.zoom;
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

    const nearSing = isNearSingularity(gx, gy);
    const near = nearSing ? null : findNearestSystem(gx, gy);
    if (nearSing !== state.hoveredSingularity || near !== state.hoveredSystem) {
      state.hoveredSingularity = nearSing;
      state.hoveredSystem = near;
      if (nearSing) {
        $("tel-hover").textContent = "SCAN: SINGULARITY (244, 149) — TEMPORAL ANOMALY";
      } else if (near) {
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
      if (isNearSingularity(gx, gy)) {
        selectSingularity();
        drawStarmap();
        return;
      }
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

  if (data.game === 2 && (q.includes("SINGULAR") || q.includes("ANOMAL"))) {
    window._activateTab("tab-starmap");
    state.view.zoom = Math.max(state.view.zoom, 2.2);
    state.view.cx = SINGULARITY_POS.x;
    state.view.cy = SINGULARITY_POS.y;
    clampView();
    updateZoomReadout();
    selectSingularity();
    drawStarmap();
    return;
  }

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

  const lm = data.landmarks.find((l) => isLandmarkVisible(l) && l.name.toUpperCase().includes(q));
  if (lm) {
    if (lm.isSingularity) {
      locateOnMap("SINGULARITY");
      return;
    }
    const s = data.systems.find((sys) => sys.x === lm.x && sys.y === lm.y);
    if (s) {
      state.highlightIds.add(s.id);
      focusSystem(s, lm.orbit);
    }
    return;
  }

  const hits = [];
  for (const s of visibleSystems(data)) {
    const match =
      s.spectral === q ||
      s.planets.some((p) =>
        p.surface.toUpperCase().includes(q) ||
        (p.ruins || []).some((r) => r.toUpperCase().includes(q)) ||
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
  if (state.selectedSingularity && prefix === "LOCK") {
    $("tel-hover").textContent = "LOCK: SINGULARITY (244, 149) — TEMPORAL ANOMALY";
    return;
  }
  $("tel-hover").textContent = sys
    ? `${prefix}: ${sys.isStarport ? "STARPORT" : `${sys.spectral}-CLASS`} (${sys.x}, ${sys.y}) — ${sys.planets.length} PLANET${sys.planets.length === 1 ? "" : "S"}`
    : "HOVER A STAR TO SCAN";
}

function selectSingularity() {
  state.selectedSingularity = true;
  state.selectedSystem = null;
  state.selectedPlanetOrbit = null;
  updateLockReadout(null, "LOCK");
  $("sensor-title").textContent = "SINGULARITY (TIME ANOMALY)";
  $("sensor-id").textContent = "EYE 0x3C";
  $("sensor-body").innerHTML = `
    <dl class="kv-grid">
      <dt>COORDINATES</dt><dd>X:244 Y:149</dd>
      <dt>PHENOMENON</dt><dd style="color:#ff55ff">TEMPORAL SINGULARITY</dd>
      <dt>REQUIREMENT</dt><dd>RAISE SHIELDS + ~60 SHYNEUM TO ENTER PAST</dd>
    </dl>
    <p class="quote-box">A VIOLENT SPACETIME VORTEX AT THE RIM OF THE GALAXY CONNECTING THE PRESENT ERA TO THE PAST BEFORE THE CLOUD NEBULA.</p>
    <div class="tag-row">
      <button type="button" class="bezel-btn sm" id="btn-toggle-era-from-eye">
        SWITCH TO ${state.era === "present" ? "PAST ERA" : "PRESENT ERA"}
      </button>
    </div>
  `;
  $("planet-title").textContent = "ANOMALY READOUT";
  $("planet-orbit-tag").textContent = "NON-STELLAR";
  $("planet-body").innerHTML = `<p class="dim">NO PLANETARY BODIES IN ORBIT. TOGGLE ERA ABOVE TO COMPARE THE GALAXY BEFORE AND AFTER THE CLOUD NEBULA.</p>`;
  $("btn-toggle-era-from-eye").addEventListener("click", () => $("tog-era").click());
}

function selectSystem(sys, preferredOrbit = null) {
  state.selectedSingularity = false;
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
  if (state.selectedSingularity) {
    selectSingularity();
    return;
  }
  const data = activeData();
  const s = state.selectedSystem;
  if (!s) return;

  const landmark = data.landmarks.find((l) => l.x === s.x && l.y === s.y && isLandmarkVisible(l));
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
    const status = s.isStarport
      ? `<span style="color:#ff55ff">INTERSTEL STARPORT (HOME BASE)</span>`
      : !s.present
        ? `<span class="hl">PAST ERA ONLY</span>`
        : s.charted
          ? `<span class="good">OUTSIDE NEBULA (CHARTED)</span>`
          : `<span class="warn">INSIDE CLOUD NEBULA</span>`;
    extraRows = `<dt>CHART STATUS</dt><dd>${status}</dd>`;
  }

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

function buildBioTooltipHtml(data, p) {
  if (data.game === 2 && p.bio_ids && p.bio_ids.length) {
    const items = p.bio_ids.map((cid) => {
      const c = creatureById(data, cid);
      if (!c) return `<li>CREATURE #${cid}</li>`;
      const iconHtml = c.icon_src
        ? `<img src="${esc(c.icon_src)}" alt="" class="bio-mini-icon">`
        : "";
      return `<li>${iconHtml}<span>${esc(c.name)} <span class="dim">(${c.value} SP)</span></span></li>`;
    }).join("");
    return `
      <div class="tooltip-title">DETECTED LIFEFORMS (ECO #${p.ecosystem})</div>
      <ul class="bio-tooltip-list">${items}</ul>
    `;
  }
  if (p.bio_list && p.bio_list.length) {
    return `
      <div class="tooltip-title">BIOSPHERE ANALYSIS</div>
      <ul class="bio-tooltip-list">${p.bio_list.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>
    `;
  }
  return "";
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

  const elems = [...new Set(p.elements.map((e) => elementName(data, e)).filter(Boolean))];
  const cur = data.currency || "SP";
  const tags = [];

  if (p.surftype === 1) {
    tags.push(`<span class="ega-tag yellow">GAS GIANT (UNLANDABLE)</span>`);
  } else {
    tags.push(`<span class="ega-tag green">LANDABLE</span>`);
  }

  // COLONIZEABLE tag with hover/focus payout tooltip!
  if (p.colonizable) {
    const payoutStr = `${p.colony_payout.toLocaleString()} ${cur}`;
    const rating = p.colony_optimal ? "OPTIMAL COLONY WORLD" : "SUITABLE FOR COLONIZATION";
    tags.push(`
      <span class="ega-tag yellow has-tooltip" tabindex="0" title="STARPORT PAYOUT: ${payoutStr} (${rating})">
        COLONIZEABLE
        <span class="ega-tooltip" role="tooltip">
          <div class="tooltip-title">STARPORT EVALUATION</div>
          <div>PAYOUT: <strong class="hl">${payoutStr}</strong></div>
          <div class="good">${rating}</div>
        </span>
      </span>`);
  }

  // BIOSIGNATURES tag with hover/focus list of bio!
  const hasBio = (data.game === 2 && p.bio_ids && p.bio_ids.length > 0) || (data.game === 1 && (p.lseed || p.bioseed));
  if (hasBio) {
    const bioTip = buildBioTooltipHtml(data, p);
    const bioTitle = data.game === 2
      ? p.bio_ids.map((cid) => (creatureById(data, cid)?.name || `#${cid}`)).join(", ")
      : (p.bio_list || []).join(" / ");
    tags.push(`
      <span class="ega-tag green has-tooltip" tabindex="0" title="${esc(bioTitle)}">
        BIOSIGNATURES
        <span class="ega-tooltip" role="tooltip">${bioTip}</span>
      </span>`);
  }

  // Distinct tag for EACH ruin type found on the planet!
  for (const r of (p.ruins || [])) {
    const cls = r.includes("LEGHK") || r.includes("HALLS") ? "magenta" : (r.includes("LOWAR") || r.includes("RECENT") ? "yellow" : "red");
    tags.push(`<span class="ega-tag ${cls}">${esc(r)}</span>`);
  }

  let traderRow = "";
  if (data.game === 2 && p.trader) {
    const tn = traderName(data, p.trader);
    traderRow = `<dt>CIVILIZATION</dt><dd><button type="button" class="bezel-btn sm" id="btn-jump-trader">${esc(tn)}</button></dd>`;
  }

  const coldLbl = TEMP_NAMES[p.coldest] || String(p.coldest);
  const warmLbl = TEMP_NAMES[p.warmest] || String(p.warmest);
  const densLbl = DENSITY_NAMES[p.atmodensity] || String(p.atmodensity);
  const wthLbl = WEATHER_NAMES[p.weather] || String(p.weather ?? 0);

  $("planet-body").innerHTML = `
    <div class="planet-visuals">
      <canvas id="planet-globe" class="planet-canvas" width="48" height="48" aria-label="Procedural planet globe"></canvas>
      <canvas id="planet-mercator" class="planet-canvas" width="106" height="48" aria-label="Procedural planet terrain preview"></canvas>
    </div>
    <dl class="kv-grid">
      <dt>SURFACE</dt><dd>${esc(p.surface)} (TYPE ${p.surftype})</dd>
      <dt>GRAVITY / MASS</dt><dd>${p.mass ? `${(p.mass / 100).toFixed(2)} G (CLASS ${p.massclass})` : `CLASS ${p.massclass}`}</dd>
      <dt>TEMP RANGE</dt><dd>${coldLbl} .. ${warmLbl}</dd>
      <dt>ATMOSPHERE</dt><dd>${densLbl} / WEATHER: ${wthLbl}</dd>
      <dt>MINERALS</dt><dd>${elems.length ? esc(elems.join(", ")) : '<span class="dim">NONE DETECTED</span>'}</dd>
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

// Deterministic seeded procedural EGA planet terrain & globe using Starflight's REAL EGA cmap_row!
function drawPlanetArt(planet, cmap) {
  const rowIdx = planet.cmap_row ?? (cmap.length - 1);
  const pal = (cmap && cmap[rowIdx]) || (cmap && cmap[cmap.length - 1]) || Array.from({ length: 64 }, (_, i) => i % 16);
  let seed = ((planet.seed || 1) * 2654435761) >>> 0;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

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

  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] < mn) mn = grid[i];
    if (grid[i] > mx) mx = grid[i];
  }
  const colorIdx = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = (grid[y * W + x] - mn) / (mx - mn || 1);
      if (planet.surftype === 1) {
        // Gas Giant: thick atmosphere dominated by bright coral/pink band (matches in-game sf2_orbit_gasgiant)
        v = Math.max(0, Math.min(1, ((Math.sin((y / H) * Math.PI * 5 + v * 1.4) + 1) / 2) * 0.42));
      } else if (planet.surftype === 2) {
        // Ocean planet: lower elevation bias so blue seas dominate, with green/yellow/brown/white continents
        v = Math.max(0, Math.min(1, (v - 0.12) / 0.88));
      } else if (planet.surftype === 4) {
        // Molten planet: deep red lava seas with yellow/coral magma flows and basalt ridges
        v = Math.max(0, Math.min(1, (v - 0.08) / 0.92));
      }
      const ci = Math.max(0, Math.min(63, Math.floor(v * 63)));
      colorIdx[y * W + x] = pal[ci] & 0x0f;
    }
  }

  const mc = $("planet-mercator");
  if (mc) {
    const mctx = mc.getContext("2d");
    mctx.fillStyle = "#000000";
    mctx.fillRect(0, 0, mc.width, mc.height);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        mctx.fillStyle = EGA16[colorIdx[y * W + x]];
        mctx.fillRect(x, y, 1, 1);
      }
    }
    // Authentic Starflight 8-band vertical elevation legend bar on the right (matching in-game LAND-OV map!)
    const barX = W + 2;
    for (let band = 0; band < 8; band++) {
      const col = pal[(7 - band) * 8] & 0x0f;
      mctx.fillStyle = EGA16[col];
      mctx.fillRect(barX, band * 6, 8, 6);
    }
  }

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
  const cur = data.currency || "SP";

  const rows = visibleSystems(data).filter((s) => {
    if (sp && s.spectral !== sp) return false;
    if (surf && !s.planets.some((p) => p.surface === surf)) return false;
    if (state.sysRuinsOnly && !s.planets.some((p) => p.ruins && p.ruins.length > 0)) return false;
    if (state.sysColonyOnly && !s.planets.some((p) => p.colonizable)) return false;
    if (!q) return true;
    const coordStr = `${s.x},${s.y}`;
    if (coordStr.includes(q) || s.spectral === q) return true;
    return s.planets.some((p) =>
      p.surface.toUpperCase().includes(q) ||
      (p.ruins || []).some((r) => r.toUpperCase().includes(q)) ||
      p.elements.some((e) => elementName(data, e).toUpperCase().includes(q)) ||
      (data.game === 2 && p.trader && traderName(data, p.trader).toUpperCase().includes(q))
    );
  });

  $("sys-count").textContent = `${rows.length} SYSTEM${rows.length === 1 ? "" : "S"}`;

  const html = rows.map((s) => {
    const surfs = [...new Set(s.planets.map((p) => p.surface.toUpperCase()))].join(", ") || "NONE";
    const mins = new Set();
    const traders = new Set();
    const ruins = new Set();
    let bestPayout = 0;
    for (const p of s.planets) {
      for (const e of p.elements) mins.add(elementName(data, e));
      for (const r of (p.ruins || [])) ruins.add(r);
      if (data.game === 2 && p.trader) traders.add(traderName(data, p.trader));
      if (p.colonizable && p.colony_payout > bestPayout) bestPayout = p.colony_payout;
    }

    const ruinsCell = ruins.size
      ? [...ruins].map((r) => `<span class="ega-tag ${r.includes("LEGHK") || r.includes("HALLS") ? "magenta" : "red"}">${esc(r)}</span>`).join(" ")
      : '<span class="dim">---</span>';

    const notes = [
      ...(bestPayout ? [`COLONY: ${bestPayout.toLocaleString()} ${cur}`] : []),
      ...[...traders].map((t) => `(CIV: ${t})`),
      ...[...mins].slice(0, 3),
    ].join(", ") || "---";

    return `
      <tr data-row-sys="${esc(s.id)}">
        <th scope="row">${String(s.x).padStart(3, "0")}, ${String(s.y).padStart(3, "0")}</th>
        <td style="color:${s.color}">${esc(s.spectral)}${s.isStarport ? " *" : ""}</td>
        <td>${s.planets.length}</td>
        <td>${esc(surfs)}</td>
        <td>${ruinsCell}</td>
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
    $("races-heading").textContent = "STARFLIGHT I — SENTIENT SPECIES & ALIEN COMM PORTRAITS";
    $("races-grid").innerHTML = data.races.map((r) => `
      <article class="entry-card">
        <div class="entry-card-head">
          <span>${esc(r.name)}</span>
          <span class="dim">${esc(r.disposition)}</span>
        </div>
        <div class="entry-card-body">
          ${r.pic_src ? `<div class="portrait-row">
            <button type="button" class="pixel-art-btn" data-zoom-src="${esc(r.pic_src)}" data-zoom-title="SF1 COMM: ${esc(r.name)}">
              <img src="${esc(r.pic_src)}" alt="${esc(r.name)} 1986 comm portrait" class="pixel-art" loading="lazy">
            </button>
            <p style="margin:0">${esc(r.summary)}</p>
          </div>` : `<p>${esc(r.summary)}</p>`}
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
    wireZoomButtons($("races-grid"));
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

    const cpicCards = cpics.map((img) => {
      const label = img.label || `COMM PORTRAIT #${String(img.idx).padStart(2, "0")}`;
      return `
        <article class="entry-card">
          <div class="entry-card-head">
            <span>${esc(label)}</span>
            <span class="dim">#${String(img.idx).padStart(2, "0")} (${img.w}x${img.h})</span>
          </div>
          <div class="entry-card-body">
            <button type="button" class="pixel-art-btn" data-zoom-src="${esc(img.src)}" data-zoom-title="SF2 COMM: ${esc(label)}">
              <img src="${esc(img.src)}" alt="${esc(label)} communications portrait" class="pixel-art" loading="lazy">
            </button>
          </div>
        </article>`;
    }).join("");

    $("races-grid").innerHTML = crewCards + cpicCards;
    wireZoomButtons($("races-grid"));
  }

  // Real in-game starship silhouettes from SF1 VES-BLT & SF2 VESBLT!
  $("vessels-grid").innerHTML = data.vessels
    .filter((v) => v.mass > 0 || v.armor > 0 || v.shields > 0 || v.sprite)
    .map((v) => {
      const faction = v.faction || `FACTION #${v.originator}`;
      const spriteHtml = v.sprite
        ? `<button type="button" class="pixel-art-btn" data-zoom-src="${esc(v.sprite)}" data-zoom-title="${esc(faction)} VESSEL #${v.idx}"><img src="${esc(v.sprite)}" alt="${esc(faction)} vessel ${v.idx} silhouette" class="vessel-sprite" loading="lazy"></button>`
        : "";
      return `
        <article class="entry-card">
          <div class="entry-card-head">
            <span>${esc(faction)} (#${v.idx})</span>
            <span class="dim">CLASS ${v.type}</span>
          </div>
          <div class="entry-card-body">
            ${spriteHtml}
            <dl class="kv-grid">
              <dt>MASS</dt><dd>${v.mass}</dd>
              <dt>ARMOR / SHLD</dt><dd>${v.armor} / ${v.shields}</dd>
              <dt>WEAPONS</dt><dd>LAS ${v.laser} / MIS ${v.missile} / PLS ${v.plasma}</dd>
              <dt>MOBILITY</dt><dd>${v.mobility} (FIRE ${v.firerate})</dd>
            </dl>
          </div>
        </article>`;
    }).join("");

  wireZoomButtons($("vessels-grid"));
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

  const renderTraderCard = (t) => {
    const sells = [t.sell1, t.sell2, t.sell3].filter(Boolean).map((id) => artifactName(data, id));
    const buys = [t.buy1, t.buy2].filter(Boolean).map((id) => artifactName(data, id));
    const locBtn = t.location
      ? `<button type="button" class="bezel-btn sm" data-jump-trader-xy="${t.location[0]},${t.location[1]},${t.location[2]}">SECTOR (${t.location[0]}, ${t.location[1]}) ORBIT ${t.location[2]}</button>`
      : "";
    const picBlock = t.pic_src
      ? `<button type="button" class="pixel-art-btn" data-zoom-src="${esc(t.pic_src)}" data-zoom-title="TRADER: ${esc(t.name)}"><img src="${esc(t.pic_src)}" alt="${esc(t.name)} portrait" class="pixel-art" loading="lazy"></button>`
      : "";

    return `
      <article class="entry-card" id="trader-card-${t.idx}">
        <div class="entry-card-head">
          <span>#${t.idx} ${esc(t.name)}</span>
          <span class="dim">${t.is_market ? `TECH ${t.techlevel} / ECON ${t.economy}` : "NON-TRADING SITE"}</span>
        </div>
        <div class="entry-card-body">
          ${picBlock ? `<div class="portrait-row">${picBlock}<div>
            <dl class="kv-grid">
              <dt>SELLS</dt><dd>${sells.length ? esc(sells.join(", ")) : '<span class="dim">SHYNEUM / STANDARD</span>'}</dd>
              <dt>BUYS</dt><dd>${buys.length ? esc(buys.join(", ")) : '<span class="dim">STANDARD GOODS</span>'}</dd>
              <dt>STOCK</dt><dd>${t.stock1} / ${t.stock2} / ${t.stock3}</dd>
            </dl>
          </div></div>` : ""}
          ${t.analysis ? `<p>${esc(t.analysis)}</p>` : ""}
          ${t.greeting ? `<p class="quote-box">"${esc(t.greeting)}"</p>` : ""}
          ${locBtn ? `<div class="tag-row">${locBtn}</div>` : ""}
        </div>
      </article>`;
  };

  const activeMarkets = data.traders.filter((t) => t.name && t.is_market);
  const nonTraders = data.traders.filter((t) => t.name && !t.is_market);

  box.innerHTML = `
    <section class="deck-section">
      <h2 class="section-heading">CLOUD NEBULA TRADE MAPS (6 ROUTES)</h2>
      <div class="card-grid">${mapsHtml}</div>
    </section>
    <section class="deck-section">
      <h2 class="section-heading">INTERSTELLAR MARKETS &amp; TRADERS (${activeMarkets.length})</h2>
      <div class="card-grid">${activeMarkets.map(renderTraderCard).join("")}</div>
    </section>
    <section class="deck-section">
      <h2 class="section-heading">NON-TRADING CIVILIZATIONS &amp; SPECIAL SITES (${nonTraders.length})</h2>
      <p class="dim" style="margin-top:0">STORED IN STARFLIGHT II'S TRADER DATABASE FOR ORBITAL ANALYSIS &amp; ENCOUNTER LORE, BUT NOT ACTIVE TRADING MARKETS.</p>
      <div class="card-grid">${nonTraders.map(renderTraderCard).join("")}</div>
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
  for (const b of box.querySelectorAll("[data-jump-trader-xy]")) {
    b.addEventListener("click", () => {
      const [x, y, orb] = b.dataset.jumpTraderXy.split(",").map(Number);
      const s = data.systems.find((sys) => sys.x === x && sys.y === y);
      if (s) focusSystem(s, orb);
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
    const lms = data.landmarks.filter((l) => isLandmarkVisible(l));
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

  // Starflight 2: 42 Creatures WITH their real extracted 8x8 ICON1:1 pixel icons!
  const creaturesHtml = data.creatures
    .filter((c) => c.name)
    .map((c) => `
      <article class="entry-card">
        <div class="entry-card-head">
          <span class="creature-head-wrap">
            ${c.icon_src ? `<img src="${esc(c.icon_src)}" alt="${esc(c.icon_name || c.name)} icon" class="creature-icon" loading="lazy">` : ""}
            <span>#${c.idx} ${esc(c.name)}</span>
          </span>
          <span class="dim">VAL ${c.value} / DMG ${c.damage}</span>
        </div>
        <div class="entry-card-body">
          ${c.icon_name ? `<div class="tag-row" style="margin-top:0"><span class="ega-tag">${esc(c.icon_name)}</span></div>` : ""}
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
        <td>${a.value} SP</td>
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
  const data = activeData();
  if (!data || !data.art) return;
  const art = data.art;
  const box = $("gallery-content");

  const section = (title, items, wide = false) => `
    <section class="deck-section">
      <h2 class="section-heading">${esc(title)} (${items.length})</h2>
      <div class="gallery-grid${wide ? " wide" : ""}">
        ${items.map((it) => {
          const cap = it.label ? `${it.label}` : `#${String(it.idx).padStart(2, "0")} (${it.w}x${it.h})`;
          if (it.spoiler && !state.spoilers) {
            return `
              <div class="gallery-item gallery-item-redacted">
                <div class="gallery-redacted" role="status">
                  <span class="redacted-badge">CLASSIFIED — SPOILER</span>
                  <span class="redacted-note">ENABLE SPOILERS IN THE TOP BAR TO DECLASSIFY</span>
                </div>
                <div class="gallery-caption">${esc(cap)} [LOCKED]</div>
              </div>`;
          }
          return `
            <div class="gallery-item">
              <button type="button" class="pixel-art-btn" data-zoom-src="${esc(it.src)}" data-zoom-title="${esc(title)}: ${esc(cap)}">
                <img src="${esc(it.src)}" alt="${esc(title)} ${esc(cap)}" class="pixel-art" loading="lazy">
              </button>
              <div class="gallery-caption">${esc(cap)}</div>
            </div>`;
        }).join("")}
      </div>
    </section>`;

  if (data.game === 1) {
    box.innerHTML = `
      <p class="dim" style="margin-top:0">DECODED DIRECTLY FROM STARFLIGHT I'S ORIGINAL 1986 .HYBRID, .EGARUNBIT, VES-BLT, AND ICON1:1 BINARY FILES USING C&gt;EGA COLOR TABLES. CLICK ANY FRAME TO INSPECT.</p>
      ${section("STARFLIGHT I — STARPORT & COMMENDATION SCENES", art.scenes, true)}
      ${section("STARFLIGHT I — ALIEN COMM PORTRAITS (*-CPIC)", art.cpics)}
      ${section("STARFLIGHT I — CREW PERSONNEL PORTRAITS (*-PIC)", art.crew)}
      ${section("STARFLIGHT I — VESSEL SENSOR SILHOUETTES (VES-BLT)", art.vessels)}
      ${section("STARFLIGHT I — SURFACE & LIFEFORM ICONS (ICON1:1)", art.icons)}
    `;
  } else {
    box.innerHTML = `
      <p class="dim" style="margin-top:0">DECODED DIRECTLY FROM STARFLIGHT II'S 1989 .VGA AND .RAW FILES THROUGH R2.OVL'S EXACT MODE 13H PALETTE TABLE (0x05E6) AND BIGPAL 206-COLOR VGA DAC. CLICK ANY FRAME TO INSPECT.</p>
      ${section("TITLE, ENDING & STARPORT SCENES", [...art.splsh, ...art.endpic, ...art.port], true)}
      ${section("ALIEN COMM PORTRAITS (CPICS.VGA)", art.cpics)}
      ${section("TRADER PORTRAITS (TRPICS.VGA)", art.trpics)}
      ${section("TRADE ITEMS & SCENE ART (STRPICS.RAW)", art.strpics)}
      ${section("ANIMATION & SPACE SPRITES (ANIM.RAW / STARS.VGA)", [...art.anim, ...art.stars])}
    `;
  }
  wireZoomButtons(box);
}

function wireZoomButtons(root) {
  for (const btn of root.querySelectorAll("[data-zoom-src]")) {
    btn.addEventListener("click", () => {
      openLightbox(btn.dataset.zoomTitle, btn.dataset.zoomSrc, "ORIGINAL STARFLIGHT ASSET — BINARY SYSTEMS / ELECTRONIC ARTS");
    });
  }
}

init().catch((err) => {
  console.error(err);
  $("strip-game-status").textContent = `MAINFRAME ERROR: ${err.message}`;
});
