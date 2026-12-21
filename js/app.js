/* NKUST First Campus 3D GIS Campus Tour — Interactive Controller
 * Modes: Orbit Aerial | First-Person Walk | Campus Bike (愛心鐵馬) | 14-Landmark Auto Tour
 * Features: Dijkstra Shortest-Path Routing, DEM Relief Control, Day/Sunset/Night, Interactive Mini-Map
 */
(function () {
  "use strict";

  const DATA = window.NKUST_CAMPUS_DATA;
  const container = document.getElementById("canvas-container");

  // 1. Core Three.js Setup
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87ceeb);
  scene.fog = new THREE.FogExp2(0x9ec5e6, 0.0);

  const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.5, 4500);
  camera.position.set(220, 420, 620);

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setSize(window.innerWidth, window.innerHeight);
  const isMobile = window.innerWidth < 768 || /iPhone|iPad|Android/i.test(navigator.userAgent);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobile ? 1.5 : 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  container.appendChild(renderer.domElement);

  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.maxPolarAngle = Math.PI / 2 - 0.03;
  controls.minDistance = 20;
  controls.maxDistance = 1450;
  controls.screenSpacePanning = false;
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.PAN,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: THREE.MOUSE.ROTATE,
  };
  controls.target.set(260, 12, 10);

  // 2. Lighting Rig
  const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x3f6212, 0.55);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.15);
  sunLight.position.set(420, 520, 320);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 50;
  sunLight.shadow.camera.far = 2000;
  const sc = 780;
  sunLight.shadow.camera.left = -sc;
  sunLight.shadow.camera.right = sc;
  sunLight.shadow.camera.top = sc;
  sunLight.shadow.camera.bottom = -sc;
  scene.add(sunLight);

  // 3. Build 3D GIS Campus Scene
  const builder = new window.CampusSceneBuilder(scene);
  builder.buildAll();
  builder.setSatelliteOverlay(true);

  // State
  let currentMode = "orbit"; // 'orbit' | 'walk' | 'bike'
  let autoTourActive = false;
  let autoTourT = 0;
  let selectedItem = null;
  let activeRoutePoints = null;
  let routeBeacon = null;
  let routeBeaconT = 0;

  // Walk/Bike First-Person State
  const fpState = {
    x: 284,
    z: 66,
    yaw: Math.PI * 0.65,
    pitch: -0.04,
    bob: 0,
    keys: {},
    dragging: false,
    lastMouseX: 0,
    lastMouseY: 0,
  };

  // Auto-Tour 14-Landmark Smooth Spline
  const tourWaypoints = [
    [470, -315], // 大學路大門
    [512, -238], // ⑬ 知識拼圖
    [405, -118], // ⑫ 條碼叢林
    [354, -18],  // ⑨ 圖資大樓・創夢工場
    [356, 58],   // ⑥ 時光噴泉
    [284, 66],   // ⑤ 迎曦亭
    [206, 95],   // 大學橋中段
    [135, 112],  // 大學橋西口
    [-37, 128],  // 游泳館
    [-14, 240],  // ③ 鴴池 & ① 木棧道
    [18, 318],   // ② 落陽坡
    [-35, 412],  // 卓越路大門
  ];

  /** Returns ground + bridge deck height for first-person walking/biking */
  function getWalkSurfaceY(x, z) {
    const base = builder.getTerrainY(x, z);
    // Smoothly elevate when crossing University Bridge [146..265, 81..109]
    const dx = 265 - 146;
    const dz = 81 - 109;
    const lenSq = dx * dx + dz * dz;
    const t = ((x - 146) * dx + (z - 109) * dz) / lenSq;
    if (t >= -0.18 && t <= 1.18) {
      const px = 146 + t * dx;
      const pz = 109 + t * dz;
      const dist = Math.hypot(x - px, z - pz);
      if (dist < 11) {
        const ramp = t < 0 ? 1 + t / 0.18 : t > 1 ? 1 - (t - 1) / 0.18 : 1;
        return base + Math.max(0, ramp) * 8.4;
      }
    }
    return base;
  }

  // 4. Camera Fly-To Helper (respects prefers-reduced-motion)
  const prefersReducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function announceA11y(msg) {
    const el = document.getElementById("a11y-announcer");
    if (el && msg) el.textContent = msg;
  }

  function flyTo(tx, tz, dist = 165, elev = 125, duration = 950) {
    if (prefersReducedMotion) duration = Math.min(duration, 120);
    if (currentMode !== "orbit") setMode("orbit");
    stopAutoTour();
    const ty = builder.getTerrainY(tx, tz) + 8;
    const targetCam = { x: tx + dist * 0.55, y: ty + elev, z: tz + dist * 0.85 };

    new TWEEN.Tween(camera.position)
      .to(targetCam, duration)
      .easing(TWEEN.Easing.Cubic.InOut)
      .start();

    new TWEEN.Tween(controls.target)
      .to({ x: tx, y: ty, z: tz }, duration)
      .easing(TWEEN.Easing.Cubic.InOut)
      .start();
  }

  const QUICK_VIEWS = {
    overview: () => flyTo(260, 40, 660, 440),
    east: () => flyTo(540, -140, 320, 230),
    bridge: () => flyTo(206, 95, 175, 95),
    west: () => flyTo(-85, 220, 340, 220),
    maker: () => {
      const lib = DATA.buildings.find((b) => b.name === "圖書資訊大樓");
      if (lib) {
        flyTo(lib.centroid[0], lib.centroid[1], 125, 85);
        showInfoCard("building", lib);
      }
    },
  };

  // 5. Mode Switching
  function setMode(mode) {
    currentMode = mode;
    document.querySelectorAll(".mode-btn[data-mode]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === mode);
    });
    const dpad = document.getElementById("dpad-overlay");
    const hint = document.getElementById("dpad-hint");

    if (mode === "orbit") {
      controls.enabled = true;
      dpad.classList.remove("visible");
      camera.position.set(fpState.x + 120, builder.getTerrainY(fpState.x, fpState.z) + 120, fpState.z + 140);
      controls.target.set(fpState.x, builder.getTerrainY(fpState.x, fpState.z) + 6, fpState.z);
    } else {
      stopAutoTour();
      controls.enabled = false;
      dpad.classList.add("visible");
      hint.textContent = mode === "bike"
        ? "🚲 愛心鐵馬騎行中 (2.5x 速) — WASD 騎行・拖曳環視"
        : "🚶 第一人稱漫步 (1.8m) — WASD 移動・Shift 跑步・拖曳環視";
      // Snap start position to current orbit target if reasonable
      fpState.x = Math.max(-550, Math.min(920, controls.target.x));
      fpState.z = Math.max(-380, Math.min(440, controls.target.z));
    }
  }

  function startAutoTour() {
    setMode("orbit");
    autoTourActive = true;
    autoTourT = 0;
    document.getElementById("btn-auto-tour").classList.add("active");
  }

  function stopAutoTour() {
    autoTourActive = false;
    document.getElementById("btn-auto-tour").classList.remove("active");
  }

  // 6. Lighting Modes
  function setLighting(mode) {
    document.querySelectorAll(".lighting-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.light === mode);
    });
    if (mode === "day") {
      scene.background.setHex(0x87ceeb);
      scene.fog.color.setHex(0x9ec5e6);
      scene.fog.density = 0.0;
      sunLight.color.setHex(0xfffbeb);
      sunLight.intensity = 1.15;
      sunLight.position.set(420, 520, 320);
      hemiLight.color.setHex(0xdbeafe);
      hemiLight.groundColor.setHex(0x3f6212);
      hemiLight.intensity = 0.55;
      builder.setNightTextures(false);
    } else if (mode === "sunset") {
      scene.background.setHex(0xf97316);
      scene.fog.color.setHex(0xfb923c);
      scene.fog.density = 0.00018;
      sunLight.color.setHex(0xfdba74);
      sunLight.intensity = 1.45;
      sunLight.position.set(-620, 140, 260); // Western sunset over 落陽坡!
      hemiLight.color.setHex(0xfed7aa);
      hemiLight.groundColor.setHex(0x431407);
      hemiLight.intensity = 0.58;
      builder.setNightTextures(false);
    } else {
      scene.background.setHex(0x020617);
      scene.fog.color.setHex(0x0f172a);
      scene.fog.density = 0.00025;
      sunLight.color.setHex(0x60a5fa);
      sunLight.intensity = 0.42;
      sunLight.position.set(-200, 420, -240);
      hemiLight.color.setHex(0x1e3a8a);
      hemiLight.groundColor.setHex(0x020617);
      hemiLight.intensity = 0.35;
      builder.setNightTextures(true);
    }
  }

  // 7. Dijkstra Campus Shortest-Path Routing
  function buildGraph() {
    const adj = {};
    const nodes = DATA.routing.nodes;
    Object.keys(nodes).forEach((id) => (adj[id] = []));
    DATA.routing.edges.forEach(([a, b]) => {
      if (!nodes[a] || !nodes[b]) return;
      const w = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z);
      adj[a].push({ to: b, w });
      adj[b].push({ to: a, w });
    });
    return adj;
  }
  const graphAdj = buildGraph();

  function findShortestPath(startId, endId) {
    if (startId === endId) return { path: [startId], dist: 0 };
    const dist = {};
    const prev = {};
    const visited = new Set();
    Object.keys(graphAdj).forEach((k) => (dist[k] = Infinity));
    dist[startId] = 0;

    while (true) {
      let u = null;
      let best = Infinity;
      for (const k of Object.keys(dist)) {
        if (!visited.has(k) && dist[k] < best) {
          best = dist[k];
          u = k;
        }
      }
      if (!u || u === endId) break;
      visited.add(u);
      for (const edge of graphAdj[u]) {
        const alt = dist[u] + edge.w;
        if (alt < dist[edge.to]) {
          dist[edge.to] = alt;
          prev[edge.to] = u;
        }
      }
    }

    if (dist[endId] === Infinity) return null;
    const path = [];
    let cur = endId;
    while (cur) {
      path.unshift(cur);
      cur = prev[cur];
    }
    return { path, dist: dist[endId] };
  }

  function clearRouteVisual() {
    while (builder.groups.route.children.length) {
      builder.groups.route.remove(builder.groups.route.children[0]);
    }
    activeRoutePoints = null;
    routeBeacon = null;
    document.getElementById("route-summary").style.display = "none";
  }

  function renderRoute(startId, endId) {
    clearRouteVisual();
    const res = findShortestPath(startId, endId);
    if (!res || res.path.length < 2) return;

    const nodes = DATA.routing.nodes;
    const pts3 = res.path.map((id) => {
      const n = nodes[id];
      const y = getWalkSurfaceY(n.x, n.z) + 2.2;
      return new THREE.Vector3(n.x, y, n.z);
    });

    const curve = new THREE.CatmullRomCurve3(pts3);
    const tubeGeo = new THREE.TubeGeometry(curve, res.path.length * 14, 1.35, 8, false);
    const tubeMat = new THREE.MeshStandardMaterial({
      color: 0x2dd4bf,
      emissive: 0x0d9488,
      emissiveIntensity: 0.9,
      roughness: 0.25,
    });
    const tube = new THREE.Mesh(tubeGeo, tubeMat);
    builder.groups.route.add(tube);

    // Start (green) & End (rose) beacons
    const makePin = (pos, color) => {
      const pin = new THREE.Mesh(
        new THREE.ConeGeometry(3.2, 8.5, 12),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.45 })
      );
      pin.rotation.x = Math.PI;
      pin.position.set(pos.x, pos.y + 6, pos.z);
      builder.groups.route.add(pin);
    };
    makePin(pts3[0], 0x22c55e);
    makePin(pts3[pts3.length - 1], 0xf43f5e);

    // Moving glowing traveler orb along path
    routeBeacon = new THREE.Mesh(
      new THREE.SphereGeometry(2.4, 14, 14),
      new THREE.MeshBasicMaterial({ color: 0xfef08a })
    );
    builder.groups.route.add(routeBeacon);
    activeRoutePoints = curve;
    routeBeaconT = 0;

    // Update summary UI
    const meters = Math.round(res.dist);
    const walkMin = Math.max(1, Math.ceil(meters / 75));
    const bikeMin = Math.max(1, Math.ceil(meters / 210));
    const crossesBridge = res.path.includes("bridge_mid");
    const summaryEl = document.getElementById("route-summary");
    summaryEl.style.display = "block";
    summaryEl.innerHTML = `
      <div><strong>總距離：</strong>${meters} 公尺 ${crossesBridge ? "（經由 🌉 大學橋跨國道）" : ""}</div>
      <div><strong>🚶 步行時間：</strong>約 ${walkMin} 分鐘 &nbsp;|&nbsp; <strong>🚲 愛心鐵馬：</strong>約 ${bikeMin} 分鐘</div>
      <div style="margin-top:4px;color:#cbd5e1;font-size:11px;"><strong>途經節點：</strong>${res.path.map((id) => nodes[id].name.split("（")[0]).join(" → ")}</div>
    `;

    // Frame the route midpoint
    const mid = pts3[Math.floor(pts3.length / 2)];
    flyTo(mid.x, mid.z, Math.max(180, meters * 0.72), Math.max(130, meters * 0.48));
  }

  // 8. Info Card & Raycasting
  const raycaster = new THREE.Raycaster();
  const mouse = new THREE.Vector2();

  function showInfoCard(kind, item) {
    selectedItem = { kind, item };
    const card = document.getElementById("info-card");
    const title = document.getElementById("info-title");
    const subtitle = document.getElementById("info-subtitle");
    const desc = document.getElementById("info-desc");
    const specs = document.getElementById("info-specs");

    const x = item.centroid ? item.centroid[0] : item.x;
    const z = item.centroid ? item.centroid[1] : item.z;
    const geo = builder.localToLatLon(x, z);
    const elev = builder.getRawElevation(x, z).toFixed(1);

    if (kind === "building") {
      title.textContent = `${item.code ? item.code + " " : ""}${item.name}`;
      subtitle.textContent = item.en || item.zone_label;
      desc.textContent = item.desc;
      specs.innerHTML = `
        <div class="spec-box"><span class="k">所屬校區</span><span class="v">${item.zone_label}</span></div>
        <div class="spec-box"><span class="k">樓層／高度</span><span class="v">${item.floors} (${item.height}m)</span></div>
        <div class="spec-box"><span class="k">WGS84 座標</span><span class="v">${geo.lat.toFixed(5)}°N, ${geo.lon.toFixed(5)}°E</span></div>
        <div class="spec-box"><span class="k">DEM 海拔 / OSM ID</span><span class="v">${elev} m / #${item.osm_id > 0 ? item.osm_id : "地圖補充"}</span></div>
      `;
    } else {
      title.textContent = item.name;
      subtitle.textContent = item.en || "第一校區散步地圖景點";
      desc.textContent = item.desc;
      specs.innerHTML = `
        <div class="spec-box"><span class="k">所在區域</span><span class="v">${item.zone === "east" ? "東校區" : item.zone === "west" ? "西校區" : "跨國道連通橋"}</span></div>
        <div class="spec-box"><span class="k">DEM 海拔</span><span class="v">${elev} m</span></div>
        <div class="spec-box"><span class="k">WGS84 緯度</span><span class="v">${geo.lat.toFixed(5)}°N</span></div>
        <div class="spec-box"><span class="k">WGS84 經度</span><span class="v">${geo.lon.toFixed(5)}°E</span></div>
      `;
    }
    card.classList.add("visible");
  }

  function findNearestRoutingNode(x, z) {
    let bestId = "library";
    let bestD = Infinity;
    Object.entries(DATA.routing.nodes).forEach(([id, n]) => {
      const d = Math.hypot(n.x - x, n.z - z);
      if (d < bestD) {
        bestD = d;
        bestId = id;
      }
    });
    return bestId;
  }

  let pointerDownPos = { x: 0, y: 0 };
  renderer.domElement.addEventListener("pointerdown", (e) => {
    pointerDownPos = { x: e.clientX, y: e.clientY };
    if (currentMode !== "orbit") {
      fpState.dragging = true;
      fpState.lastMouseX = e.clientX;
      fpState.lastMouseY = e.clientY;
    }
  });

  window.addEventListener("pointermove", (e) => {
    if (currentMode !== "orbit" && fpState.dragging) {
      const dx = e.clientX - fpState.lastMouseX;
      const dy = e.clientY - fpState.lastMouseY;
      fpState.lastMouseX = e.clientX;
      fpState.lastMouseY = e.clientY;
      fpState.yaw -= dx * 0.0045;
      fpState.pitch = Math.max(-0.55, Math.min(0.65, fpState.pitch - dy * 0.0035));
    }
  });

  window.addEventListener("pointerup", (e) => {
    fpState.dragging = false;
    if (e.button !== 0) return;
    if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 5) return;
    if (e.target !== renderer.domElement) return;

    mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(mouse, camera);
    const hits = raycaster.intersectObjects(builder.clickableMeshes, false);
    if (hits.length > 0) {
      const ud = hits[0].object.userData;
      showInfoCard(ud.kind, ud.data);
    }
  });

  // 9. Populate UI Sidebar Lists
  function renderBuildingList(filterText = "") {
    const q = filterText.trim().toLowerCase();
    const listEl = document.getElementById("building-list");
    listEl.innerHTML = "";

    const seen = new Set();
    const eastItems = [];
    const westItems = [];

    DATA.buildings.forEach((b) => {
      if (!b.is_campus || b.code === "設施" || (b.name && b.name.includes("校內附屬設施")) || seen.has(b.name)) return;
      seen.add(b.name);
      const hay = `${b.name} ${b.code} ${b.en} ${b.desc}`.toLowerCase();
      if (q && !hay.includes(q)) return;
      if (b.zone === "east") eastItems.push(b);
      else westItems.push(b);
    });

    const addGroup = (title, items, dotColor) => {
      if (!items.length) return;
      const h = document.createElement("div");
      h.className = "zone-heading";
      h.innerHTML = `<span>${title}</span><span>${items.length}</span>`;
      listEl.appendChild(h);

      items.forEach((b) => {
        const btn = document.createElement("button");
        btn.className = "list-item";
        btn.innerHTML = `
          <div class="item-dot" style="background:${b.color || dotColor};">${b.code.slice(0, 2)}</div>
          <div class="item-meta">
            <div class="title">${b.name}</div>
          </div>
        `;
        btn.addEventListener("click", () => {
          flyTo(b.centroid[0], b.centroid[1], 145, 95);
          showInfoCard("building", b);
        });
        listEl.appendChild(btn);
      });
    };

    addGroup("🏛️ 東校區", eastItems, "#ec4899");
    addGroup("🌿 西校區", westItems, "#10b981");
  }

  function renderWalkingList() {
    const el = document.getElementById("walking-list");
    el.innerHTML = "";
    DATA.walking_landmarks.forEach((lm) => {
      const btn = document.createElement("button");
      btn.className = "list-item";
      const bg = lm.type === "art" ? "#e11d48" : lm.type === "highlight" ? "#9333ea" : "#0d9488";
      btn.innerHTML = `
        <div class="item-dot" style="background:${bg};">${lm.num}</div>
        <div class="item-meta">
          <div class="title">${lm.name}</div>
          <div class="sub">${lm.en}</div>
        </div>
      `;
      btn.addEventListener("click", () => {
        flyTo(lm.x, lm.z, 110, 68);
        showInfoCard("landmark", lm);
      });
      el.appendChild(btn);
    });
  }

  function initRoutingUI() {
    const selFrom = document.getElementById("route-from");
    const selTo = document.getElementById("route-to");
    Object.entries(DATA.routing.nodes).forEach(([id, n]) => {
      const o1 = new Option(n.name, id);
      const o2 = new Option(n.name, id);
      selFrom.add(o1);
      selTo.add(o2);
    });
    selFrom.value = "p6";
    selTo.value = "library";

    document.getElementById("btn-calc-route").addEventListener("click", () => {
      renderRoute(selFrom.value, selTo.value);
    });
    document.getElementById("btn-clear-route").addEventListener("click", clearRouteVisual);

    const presetsEl = document.getElementById("route-presets");
    DATA.presets.forEach((pr) => {
      const btn = document.createElement("button");
      btn.className = "secondary-btn";
      btn.style.textAlign = "left";
      btn.textContent = pr.label;
      btn.addEventListener("click", () => {
        selFrom.value = pr.from;
        selTo.value = pr.to;
        renderRoute(pr.from, pr.to);
      });
      presetsEl.appendChild(btn);
    });
  }

  // 10. Interactive Mini-Map (2D Canvas with Google Satellite Orthophoto)
  const mmCanvas = document.getElementById("minimap-canvas");
  const mmCtx = mmCanvas.getContext("2d");
  const MM_BOUNDS = { minX: -560, maxX: 980, minZ: -400, maxZ: 470 };
  const SAT_BOUNDS = { minX: -830, maxX: 1170, minZ: -430, maxZ: 525 };
  const mmSatImg = new Image();
  let mmSatLoaded = false;
  mmSatImg.onload = () => { mmSatLoaded = true; };
  mmSatImg.src = "assets/maps/tiles_lod/lod0_overview.jpg?v=20261217lod";

  function worldToMM(x, z) {
    const u = (x - MM_BOUNDS.minX) / (MM_BOUNDS.maxX - MM_BOUNDS.minX);
    const v = (z - MM_BOUNDS.minZ) / (MM_BOUNDS.maxZ - MM_BOUNDS.minZ);
    return [u * mmCanvas.width, v * mmCanvas.height];
  }

  function drawMiniMap() {
    const w = mmCanvas.width;
    const h = mmCanvas.height;
    mmCtx.fillStyle = "#0f172a";
    mmCtx.fillRect(0, 0, w, h);

    if (mmSatLoaded && builder.satelliteEnabled) {
      const sx = ((MM_BOUNDS.minX - SAT_BOUNDS.minX) / (SAT_BOUNDS.maxX - SAT_BOUNDS.minX)) * mmSatImg.width;
      const sy = ((MM_BOUNDS.minZ - SAT_BOUNDS.minZ) / (SAT_BOUNDS.maxZ - SAT_BOUNDS.minZ)) * mmSatImg.height;
      const sw = ((MM_BOUNDS.maxX - MM_BOUNDS.minX) / (SAT_BOUNDS.maxX - SAT_BOUNDS.minX)) * mmSatImg.width;
      const sh = ((MM_BOUNDS.maxZ - MM_BOUNDS.minZ) / (SAT_BOUNDS.maxZ - SAT_BOUNDS.minZ)) * mmSatImg.height;
      mmCtx.drawImage(mmSatImg, sx, sy, sw, sh, 0, 0, w, h);
    }

    // National Highway No. 1 line
    mmCtx.strokeStyle = "#475569";
    mmCtx.lineWidth = 6;
    mmCtx.beginPath();
    const [hx0, hy0] = worldToMM(98, -220);
    const [hx1, hy1] = worldToMM(264, 390);
    mmCtx.moveTo(hx0, hy0);
    mmCtx.lineTo(hx1, hy1);
    mmCtx.stroke();

    // University Bridge
    mmCtx.strokeStyle = "#38bdf8";
    mmCtx.lineWidth = 3;
    mmCtx.beginPath();
    const [bx0, by0] = worldToMM(146, 109);
    const [bx1, by1] = worldToMM(265, 81);
    mmCtx.moveTo(bx0, by0);
    mmCtx.lineTo(bx1, by1);
    mmCtx.stroke();

    // 鴴池
    const [px, py] = worldToMM(-7, 239);
    mmCtx.fillStyle = "#0ea5e9";
    mmCtx.beginPath();
    mmCtx.arc(px, py, 7, 0, Math.PI * 2);
    mmCtx.fill();

    // Campus buildings
    DATA.buildings.forEach((b) => {
      if (!b.is_campus) return;
      const [bx, by] = worldToMM(b.centroid[0], b.centroid[1]);
      mmCtx.fillStyle = b.name === "圖書資訊大樓" ? "#f43f5e" : b.zone === "east" ? "#e879a9" : "#34d399";
      mmCtx.fillRect(bx - 3, by - 3, 6, 6);
    });

    // Camera / Walker indicator
    const cx = currentMode === "orbit" ? controls.target.x : fpState.x;
    const cz = currentMode === "orbit" ? controls.target.z : fpState.z;
    const [mx, my] = worldToMM(cx, cz);
    mmCtx.fillStyle = "#fbbf24";
    mmCtx.beginPath();
    mmCtx.arc(mx, my, 4.5, 0, Math.PI * 2);
    mmCtx.fill();
    mmCtx.strokeStyle = "#fff";
    mmCtx.lineWidth = 1.5;
    mmCtx.stroke();
  }

  mmCanvas.addEventListener("click", (e) => {
    const rect = mmCanvas.getBoundingClientRect();
    const u = (e.clientX - rect.left) / rect.width;
    const v = (e.clientY - rect.top) / rect.height;
    const wx = MM_BOUNDS.minX + u * (MM_BOUNDS.maxX - MM_BOUNDS.minX);
    const wz = MM_BOUNDS.minZ + v * (MM_BOUNDS.maxZ - MM_BOUNDS.minZ);
    flyTo(wx, wz, 190, 130);
  });

  // 11. Wire Up All UI Controls & Events
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
    });
  });

  document.getElementById("building-search").addEventListener("input", (e) => {
    renderBuildingList(e.target.value);
  });

  document.getElementById("btn-toggle-sidebar").addEventListener("click", () => {
    document.getElementById("sidebar").classList.toggle("collapsed");
  });

  const mapDialog = document.getElementById("map-dialog");
  document.getElementById("btn-open-map").addEventListener("click", () => mapDialog.showModal());
  document.getElementById("btn-close-map-dialog").addEventListener("click", () => mapDialog.close());

  document.getElementById("btn-close-info").addEventListener("click", () => {
    document.getElementById("info-card").classList.remove("visible");
  });

  document.getElementById("btn-info-fly").addEventListener("click", () => {
    if (!selectedItem) return;
    const it = selectedItem.item;
    const x = it.centroid ? it.centroid[0] : it.x;
    const z = it.centroid ? it.centroid[1] : it.z;
    flyTo(x, z, 115, 72);
  });

  document.getElementById("btn-info-route").addEventListener("click", () => {
    if (!selectedItem) return;
    const it = selectedItem.item;
    const x = it.centroid ? it.centroid[0] : it.x;
    const z = it.centroid ? it.centroid[1] : it.z;
    const destId = findNearestRoutingNode(x, z);
    document.getElementById("route-to").value = destId;
    document.querySelector('.tab-btn[data-tab="routing"]').click();
    renderRoute(document.getElementById("route-from").value, destId);
  });

  document.querySelectorAll(".mode-btn[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setMode(btn.dataset.mode));
  });

  document.querySelectorAll(".mode-btn[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fn = QUICK_VIEWS[btn.dataset.view];
      if (fn) fn();
    });
  });

  document.getElementById("btn-auto-tour").addEventListener("click", () => {
    if (autoTourActive) stopAutoTour();
    else startAutoTour();
  });
  document.getElementById("btn-start-14-tour").addEventListener("click", startAutoTour);

  document.querySelectorAll(".lighting-btn").forEach((btn) => {
    btn.addEventListener("click", () => setLighting(btn.dataset.light));
  });

  // GIS Layer Checkboxes & DEM Exaggeration Slider
  document.getElementById("lyr-satellite").addEventListener("change", (e) => {
    builder.setSatelliteOverlay(e.target.checked);
  });
  document.getElementById("lyr-bld-sat").addEventListener("change", (e) => {
    builder.setBuildingSatelliteTexture(e.target.checked);
  });

  document.getElementById("dem-scale-slider").addEventListener("input", (e) => {
    const val = parseFloat(e.target.value);
    document.getElementById("dem-scale-val").textContent = `${val.toFixed(1)}x`;
    builder.updateDemScale(val);
  });

  const layerMap = {
    "lyr-campus": "campus",
    "lyr-context": "context",
    "lyr-labels": "labels",
    "lyr-art": "art",
    "lyr-traffic": "traffic",
    "lyr-poi": "poi",
    "lyr-dwg-cad": "dwgCad",
  };
  Object.entries(layerMap).forEach(([elId, grpKey]) => {
    document.getElementById(elId).addEventListener("change", (e) => {
      builder.groups[grpKey].visible = e.target.checked;
    });
  });

  // Keyboard & Virtual D-Pad Controls
  window.addEventListener("keydown", (e) => {
    fpState.keys[e.code] = true;
  });
  window.addEventListener("keyup", (e) => {
    fpState.keys[e.code] = false;
  });

  document.querySelectorAll(".dpad-btn").forEach((btn) => {
    const dir = btn.dataset.dir;
    const setKey = (on) => {
      if (dir === "forward") fpState.keys.KeyW = on;
      if (dir === "backward") fpState.keys.KeyS = on;
      if (dir === "left") fpState.keys.ArrowLeft = on;
      if (dir === "right") fpState.keys.ArrowRight = on;
    };
    btn.addEventListener("pointerdown", () => setKey(true));
    btn.addEventListener("pointerup", () => setKey(false));
    btn.addEventListener("pointerleave", () => setKey(false));
  });

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // Initialize UI + Loading Progress Steps
  const setLoadProgress = (pct, text) => {
    const scr = document.getElementById("loading-screen");
    const fill = document.getElementById("loading-progress-fill");
    const step = document.getElementById("loading-step");
    if (scr) scr.setAttribute("aria-valuenow", String(pct));
    if (fill) fill.style.width = `${pct}%`;
    if (step) step.textContent = `${pct}% — ${text}`;
  };

  setLoadProgress(45, "正在建立 3D 校園館舍與 14 處地標清單…");
  renderBuildingList();
  renderWalkingList();
  initRoutingUI();
  setLoadProgress(85, "正在套用 LOD 0 航照底圖與視角控制…");

  // Credits & Privacy Dialog
  const creditsDialog = document.getElementById("credits-dialog");
  const btnOpenCredits = document.getElementById("btn-open-credits");
  const btnCloseCredits = document.getElementById("btn-close-credits");
  if (creditsDialog && btnOpenCredits) {
    btnOpenCredits.addEventListener("click", () => creditsDialog.showModal());
  }
  if (creditsDialog && btnCloseCredits) {
    btnCloseCredits.addEventListener("click", () => creditsDialog.close());
  }

  // Quality LOD Mode Selector
  const qualitySelect = document.getElementById("quality-select");
  if (qualitySelect) {
    qualitySelect.addEventListener("change", (e) => {
      builder.setQualityMode(e.target.value);
      announceA11y(`已切換畫質模式為 ${e.target.options[e.target.selectedIndex].text}`);
    });
  }

  // Accessible Font Scale Toggle
  const btnFontNormal = document.getElementById("btn-font-normal");
  const btnFontLarge = document.getElementById("btn-font-large");
  const setFontScale = (scale) => {
    document.documentElement.setAttribute("data-font-scale", scale);
    if (btnFontNormal) {
      btnFontNormal.classList.toggle("active", scale === "normal");
      btnFontNormal.setAttribute("aria-pressed", String(scale === "normal"));
    }
    if (btnFontLarge) {
      btnFontLarge.classList.toggle("active", scale === "large");
      btnFontLarge.setAttribute("aria-pressed", String(scale === "large"));
    }
  };
  if (btnFontNormal) btnFontNormal.addEventListener("click", () => setFontScale("normal"));
  if (btnFontLarge) btnFontLarge.addEventListener("click", () => setFontScale("large"));

  // Deep Link Share Button (#building=... or #landmark=...)
  const btnShare = document.getElementById("btn-info-share");
  if (btnShare) {
    btnShare.addEventListener("click", () => {
      if (!selectedItem) return;
      const hash =
        selectedItem.kind === "building"
          ? `#building=${encodeURIComponent(selectedItem.item.name)}`
          : `#landmark=${encodeURIComponent(selectedItem.item.id)}`;
      const shareUrl = `${window.location.origin}${window.location.pathname}${hash}`;
      try {
        window.history.replaceState(null, "", hash);
      } catch (e) {}
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(shareUrl).then(() => {
          const orig = btnShare.textContent;
          btnShare.textContent = "✅ 已複製";
          announceA11y("已複製地標分享連結");
          setTimeout(() => { btnShare.textContent = orig; }, 1800);
        }).catch(() => { window.prompt("複製分享連結：", shareUrl); });
      } else {
        window.prompt("複製分享連結：", shareUrl);
      }
    });
  }

  // Accessible Route Notice (Wheelchair / Ramp / Elevator)
  const routeAccessibleChk = document.getElementById("route-accessible");
  const btnCalcRouteEl = document.getElementById("btn-calc-route");
  if (routeAccessibleChk && btnCalcRouteEl) {
    btnCalcRouteEl.addEventListener("click", () => {
      if (!routeAccessibleChk.checked) return;
      setTimeout(() => {
        const rs = document.getElementById("route-summary");
        if (rs && rs.style.display !== "none" && !rs.dataset.a11yAppended) {
          const note = document.createElement("div");
          note.style.cssText = "margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(52,211,153,0.14);border:1px solid rgba(52,211,153,0.38);color:#a7f3d0;font-size:11.5px;";
          note.textContent = "♿ 無障礙路線指引：全程優先使用平坦步道、大學橋無障礙坡道及各館舍無障礙電梯。";
          rs.appendChild(note);
        }
      }, 30);
    });
  }

  // Mini-Map Keyboard Navigation (Arrow keys pan camera)
  const mmCanvasEl = document.getElementById("minimap-canvas");
  if (mmCanvasEl) {
    mmCanvasEl.addEventListener("keydown", (e) => {
      const step = 45;
      let dx = 0, dz = 0;
      if (e.key === "ArrowLeft") dx = -step;
      else if (e.key === "ArrowRight") dx = step;
      else if (e.key === "ArrowUp") dz = -step;
      else if (e.key === "ArrowDown") dz = step;
      else return;
      e.preventDefault();
      controls.target.x += dx;
      controls.target.z += dz;
      camera.position.x += dx;
      camera.position.z += dz;
      announceA11y(`已移動視角至座標 X ${Math.round(controls.target.x)}, Z ${Math.round(controls.target.z)}`);
    });
  }

  // Bilingual UI Toggle (中文 <-> English)
  let currentLang = "zh";
  const btnLang = document.getElementById("btn-lang");
  const applyLang = (lang) => {
    currentLang = lang;
    document.documentElement.lang = lang === "en" ? "en" : "zh-Hant";
    const h1 = document.querySelector(".brand-title h1");
    const sub = document.querySelector(".brand-title p");
    const search = document.getElementById("building-search");
    const tabs = document.querySelectorAll(".tab-btn");
    if (lang === "en") {
      if (btnLang) btnLang.textContent = "🌐 中文";
      if (h1) h1.textContent = "NKUST First Campus — 3D GIS Tour";
      if (sub) sub.textContent = "East Campus (Yanchao) ✕ University Bridge ✕ West Campus (Nanzi)";
      if (search) search.placeholder = "Search buildings, colleges, dorms, parking…";
      const enTabs = ["Buildings", "Landmarks", "Route", "Layers"];
      tabs.forEach((t, i) => { if (enTabs[i]) t.textContent = enTabs[i]; });
      document.getElementById("btn-toggle-sidebar").textContent = "☰ Menu";
      document.getElementById("btn-open-map").textContent = "🗺️ Map";
      if (btnOpenCredits) btnOpenCredits.textContent = "ⓘ Credits";
    } else {
      if (btnLang) btnLang.textContent = "🌐 EN";
      if (h1) h1.textContent = "國立高雄科技大學・第一校區 3D 立體校園導覽";
      if (sub) sub.textContent = "NKUST First Campus — 東校區（燕巢大學路1號）✕ 大學橋 ✕ 西校區（楠梓卓越路2號）";
      if (search) search.placeholder = "搜尋大樓、學院、宿舍、停車場、創夢工場…";
      const zhTabs = ["館舍", "景點", "導航", "圖層"];
      tabs.forEach((t, i) => { if (zhTabs[i]) t.textContent = zhTabs[i]; });
      document.getElementById("btn-toggle-sidebar").textContent = "☰ 導覽面板";
      document.getElementById("btn-open-map").textContent = "🗺️ 散步地圖";
      if (btnOpenCredits) btnOpenCredits.textContent = "ⓘ 授權";
    }
    announceA11y(lang === "en" ? "Switched interface to English" : "已切換為繁體中文介面");
  };
  if (btnLang) {
    btnLang.addEventListener("click", () => applyLang(currentLang === "zh" ? "en" : "zh"));
  }

  // Handle URL Hash Deep Links (#building=<name> or #landmark=<id>) for Campus QR Codes
  const handleDeepLink = () => {
    const h = window.location.hash || "";
    if (h.startsWith("#building=")) {
      const targetName = decodeURIComponent(h.slice(10));
      const b = DATA.buildings.find((x) => x.name === targetName || x.code === targetName);
      if (b) {
        flyTo(b.centroid[0], b.centroid[1], 145, 95);
        showInfoCard("building", b);
        announceA11y(`已飛覽至 ${b.name}`);
      }
    } else if (h.startsWith("#landmark=")) {
      const targetId = decodeURIComponent(h.slice(10));
      const lm = DATA.walking_landmarks.find((x) => x.id === targetId || x.name === targetId);
      if (lm) {
        flyTo(lm.x, lm.z, 95, 65);
        showInfoCard("landmark", lm);
        announceA11y(`已飛覽至 ${lm.name}`);
      }
    }
  };
  window.addEventListener("hashchange", handleDeepLink);

  // Hide loading screen smoothly at 100%
  setTimeout(() => {
    setLoadProgress(100, "3D 校園場景載入完成！");
    setTimeout(() => {
      document.getElementById("loading-screen").classList.add("hidden");
      handleDeepLink();
    }, 150);
  }, 320);

  // 12. Main Render Loop
  const clock = new THREE.Clock();
  const telCoord = document.getElementById("tel-coord");
  const telElev = document.getElementById("tel-elev");

  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, clock.getDelta());
    const elapsed = clock.getElapsedTime();

    TWEEN.update();
    builder.updateAnimations(dt, elapsed);
    builder.updateLOD(camera);

    // Animate route traveler orb
    if (activeRoutePoints && routeBeacon) {
      routeBeaconT = (routeBeaconT + dt * 0.14) % 1;
      const p = activeRoutePoints.getPointAt(routeBeaconT);
      routeBeacon.position.copy(p);
    }

    if (autoTourActive) {
      autoTourT = (autoTourT + dt * 0.022) % 1;
      const totalSeg = tourWaypoints.length - 1;
      const segF = autoTourT * totalSeg;
      const idx = Math.min(totalSeg - 1, Math.floor(segF));
      const frac = segF - idx;
      const [x0, z0] = tourWaypoints[idx];
      const [x1, z1] = tourWaypoints[idx + 1];
      const cx = x0 + (x1 - x0) * frac;
      const cz = z0 + (z1 - z0) * frac;
      const cy = getWalkSurfaceY(cx, cz);

      camera.position.lerp(new THREE.Vector3(cx + 55, cy + 48, cz + 65), 0.05);
      controls.target.lerp(new THREE.Vector3(cx, cy + 4, cz), 0.08);
      controls.update();
    } else if (currentMode === "orbit") {
      controls.update();
    } else {
      // First-Person Ground Walk / Campus Bike
      const baseSpeed = currentMode === "bike" ? 42 : 17;
      const mult = fpState.keys.ShiftLeft || fpState.keys.ShiftRight ? 1.8 : 1.0;
      const speed = baseSpeed * mult;
      const turnSpeed = 1.9;

      if (fpState.keys.ArrowLeft || fpState.keys.KeyQ) fpState.yaw += turnSpeed * dt;
      if (fpState.keys.ArrowRight || fpState.keys.KeyE) fpState.yaw -= turnSpeed * dt;

      const fwdX = -Math.sin(fpState.yaw);
      const fwdZ = -Math.cos(fpState.yaw);
      const rightX = Math.cos(fpState.yaw);
      const rightZ = -Math.sin(fpState.yaw);

      let moving = false;
      if (fpState.keys.KeyW || fpState.keys.ArrowUp) {
        fpState.x += fwdX * speed * dt;
        fpState.z += fwdZ * speed * dt;
        moving = true;
      }
      if (fpState.keys.KeyS || fpState.keys.ArrowDown) {
        fpState.x -= fwdX * speed * dt;
        fpState.z -= fwdZ * speed * dt;
        moving = true;
      }
      if (fpState.keys.KeyA) {
        fpState.x -= rightX * speed * 0.7 * dt;
        fpState.z -= rightZ * speed * 0.7 * dt;
        moving = true;
      }
      if (fpState.keys.KeyD) {
        fpState.x += rightX * speed * 0.7 * dt;
        fpState.z += rightZ * speed * 0.7 * dt;
        moving = true;
      }

      fpState.x = Math.max(-560, Math.min(960, fpState.x));
      fpState.z = Math.max(-400, Math.min(460, fpState.z));

      if (moving) fpState.bob += dt * (currentMode === "bike" ? 9 : 11);
      const eyeH = (currentMode === "bike" ? 2.2 : 1.8) + (moving ? Math.sin(fpState.bob) * 0.12 : 0);
      const surfY = getWalkSurfaceY(fpState.x, fpState.z);

      camera.position.set(fpState.x, surfY + eyeH, fpState.z);
      const lookX = fpState.x + fwdX * 20;
      const lookY = surfY + eyeH + Math.sin(fpState.pitch) * 20;
      const lookZ = fpState.z + fwdZ * 20;
      camera.lookAt(lookX, lookY, lookZ);
    }

    // Update HUD Telemetry
    const focusX = currentMode === "orbit" ? controls.target.x : fpState.x;
    const focusZ = currentMode === "orbit" ? controls.target.z : fpState.z;
    const ll = builder.localToLatLon(focusX, focusZ);
    telCoord.textContent = `${ll.lat.toFixed(4)}°N, ${ll.lon.toFixed(4)}°E`;
    telElev.textContent = `${builder.getRawElevation(focusX, focusZ).toFixed(1)} m`;

    drawMiniMap();
    renderer.render(scene, camera);
  }

  animate();
})();
