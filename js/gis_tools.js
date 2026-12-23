/**
 * NKUST First Campus — Survey-Grade GIS & 3D Tools Module
 * Implements P0/P1/P2 specifications:
 *  - Exact WGS84 (EPSG:4326) <-> TWD97 TM2 (EPSG:3826, 121°E) projection
 *  - Outdoor safe spawn & building polygon collision / wall-sliding (P0-1)
 *  - Interactive 3D Measurement Tool: Distance (2D TM2 & 3D slope), Area, Elevation/Slope, Azimuth, Copy (P0-3)
 *  - True Solar Position Calculator for 22.7556°N, 120.3316°E (P1-4)
 *  - Dynamic North Compass & Ground Scale Bar (P1-3)
 */
(function () {
  const ORIGIN_LAT = 22.7556;
  const ORIGIN_LON = 120.3316;
  const M_LAT = 110742.0;
  const M_LON = 111320.0 * Math.cos((ORIGIN_LAT * Math.PI) / 180.0);

  // Exact WGS84 (lat, lon deg) -> TWD97 TM2 (EPSG:3826, Central Meridian 121°E)
  function wgs84ToTwd97Tm2(latDeg, lonDeg) {
    const a = 6378137.0;
    const b = 6356752.314245;
    const lon0 = (121.0 * Math.PI) / 180.0;
    const k0 = 0.9999;
    const dx = 250000.0;
    const e2 = 1.0 - (b * b) / (a * a);
    const ep2 = e2 / (1.0 - e2);

    const lat = (latDeg * Math.PI) / 180.0;
    const lon = (lonDeg * Math.PI) / 180.0;
    const sinLat = Math.sin(lat);
    const cosLat = Math.cos(lat);
    const tanLat = Math.tan(lat);

    const N = a / Math.sqrt(1.0 - e2 * sinLat * sinLat);
    const T = tanLat * tanLat;
    const C = ep2 * cosLat * cosLat;
    const A = cosLat * (lon - lon0);

    const M =
      a *
      ((1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256) * lat -
        ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 * e2 * e2) / 1024) * Math.sin(2 * lat) +
        ((15 * e2 * e2) / 256 + (45 * e2 * e2 * e2) / 1024) * Math.sin(4 * lat) -
        ((35 * e2 * e2 * e2) / 3072) * Math.sin(6 * lat));

    const E =
      dx +
      k0 *
        N *
        (A +
          ((1 - T + C) * Math.pow(A, 3)) / 6 +
          ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * Math.pow(A, 5)) / 120);

    const Ncoord =
      k0 *
      (M +
        N *
          tanLat *
          ((A * A) / 2 +
            ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
            ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * Math.pow(A, 6)) / 720));

    return { E, N: Ncoord };
  }

  function localToGeo(lx, lz) {
    const lat = ORIGIN_LAT - lz / M_LAT;
    const lon = ORIGIN_LON + lx / M_LON;
    const tm2 = wgs84ToTwd97Tm2(lat, lon);
    return {
      lat,
      lon,
      tm2E: tm2.E,
      tm2N: tm2.N,
      latStr: lat.toFixed(5),
      lonStr: lon.toFixed(5),
      tm2EStr: tm2.E.toFixed(2),
      tm2NStr: tm2.N.toFixed(2),
    };
  }

  // Point-in-polygon with optional bounding-box precheck
  function pointInPoly(px, pz, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], zi = poly[i][1];
      const xj = poly[j][0], zj = poly[j][1];
      if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / ((zj - zi) || 1e-9) + xi) {
        inside = !inside;
      }
    }
    return inside;
  }

  // Precompute building bounding boxes for fast collision checks
  function buildCollisionIndex(buildings) {
    return (buildings || [])
      .filter((b) => b.polygon && b.polygon.length >= 3 && (b.height || 0) >= 3.0)
      .map((b) => {
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const p of b.polygon) {
          if (p[0] < minX) minX = p[0];
          if (p[0] > maxX) maxX = p[0];
          if (p[1] < minZ) minZ = p[1];
          if (p[1] > maxZ) maxZ = p[1];
        }
        return { minX, maxX, minZ, maxZ, poly: b.polygon, holes: b.holes || [], name: b.name };
      });
  }

  function isInsideBuilding(x, z, colIndex, pad = 0.85) {
    for (let i = 0; i < colIndex.length; i++) {
      const c = colIndex[i];
      if (x < c.minX - pad || x > c.maxX + pad || z < c.minZ - pad || z > c.maxZ + pad) continue;
      // Check point + 4 cardinal buffer offsets
      const hitOuter =
        pointInPoly(x, z, c.poly) ||
        pointInPoly(x + pad, z, c.poly) ||
        pointInPoly(x - pad, z, c.poly) ||
        pointInPoly(x, z + pad, c.poly) ||
        pointInPoly(x, z - pad, c.poly);
      if (!hitOuter) continue;
      // Allow standing inside open courtyards (holes)
      let inHole = false;
      for (let h = 0; h < c.holes.length; h++) {
        if (pointInPoly(x, z, c.holes[h])) {
          inHole = true;
          break;
        }
      }
      if (!inHole) return c;
    }
    return null;
  }

  // Find nearest guaranteed outdoor spawn point (snapping to routing nodes or spiraling outward)
  function findSafeOutdoorPoint(x, z, colIndex, routingNodes) {
    if (!isInsideBuilding(x, z, colIndex, 1.4)) return { x, z, snapped: false };
    // 1. Try nearest outdoor routing node first (always on real walkways/plazas)
    let bestNode = null;
    let bestDist = Infinity;
    if (routingNodes) {
      Object.values(routingNodes).forEach((n) => {
        if (isInsideBuilding(n.x, n.z, colIndex, 1.2)) return;
        const d = Math.hypot(n.x - x, n.z - z);
        if (d < bestDist) {
          bestDist = d;
          bestNode = n;
        }
      });
    }
    if (bestNode && bestDist < 120) {
      return { x: bestNode.x, z: bestNode.z, snapped: true, label: bestNode.name };
    }
    // 2. Fallback: radial search outward
    for (let r = 8; r <= 90; r += 6) {
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        const tx = x + Math.cos(ang) * r;
        const tz = z + Math.sin(ang) * r;
        if (!isInsideBuilding(tx, tz, colIndex, 1.5)) {
          return { x: tx, z: tz, snapped: true, label: "鄰近戶外步道" };
        }
      }
    }
    return { x: 327, z: 61, snapped: true, label: "時光噴泉廣場" };
  }

  // True Solar Position Calculator for NKUST (22.7556°N, 120.3316°E, UTC+8)
  function computeSolarPosition(dateStr, localHour) {
    const d = dateStr ? new Date(dateStr + "T12:00:00") : new Date();
    const startOfYear = new Date(d.getFullYear(), 0, 0);
    const dayOfYear = Math.floor((d - startOfYear) / 86400000);

    const latRad = (ORIGIN_LAT * Math.PI) / 180.0;
    // Solar declination (degrees -> radians)
    const declDeg = 23.44 * Math.sin(((2 * Math.PI) / 365.0) * (dayOfYear - 81));
    const decl = (declDeg * Math.PI) / 180.0;

    // Equation of time + longitude correction (UTC+8 standard meridian = 120°E)
    const B = ((2 * Math.PI) / 365.0) * (dayOfYear - 81);
    const eotMin = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B);
    const solarTime = localHour + (4 * (ORIGIN_LON - 120.0) + eotMin) / 60.0;
    const hourAngle = ((solarTime - 12.0) * 15.0 * Math.PI) / 180.0;

    const sinAlt = Math.sin(latRad) * Math.sin(decl) + Math.cos(latRad) * Math.cos(decl) * Math.cos(hourAngle);
    const altRad = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
    const cosAz = (Math.sin(decl) - Math.sin(latRad) * sinAlt) / (Math.cos(latRad) * Math.cos(altRad) || 1e-6);
    let azRad = Math.acos(Math.max(-1, Math.min(1, cosAz)));
    if (hourAngle > 0) azRad = 2 * Math.PI - azRad;

    const azDeg = (azRad * 180) / Math.PI;
    const altDeg = (altRad * 180) / Math.PI;

    // Convert (azimuth clockwise from North=-Z, altitude) to Three.js world vector (X=East, Y=Up, Z=South)
    const dist = 700;
    const horiz = dist * Math.cos(Math.max(0.05, altRad));
    const sx = horiz * Math.sin(azRad);
    const sy = Math.max(25, dist * Math.sin(Math.max(0.05, altRad)));
    const sz = -horiz * Math.cos(azRad);

    // Approximate sunrise / sunset hours
    const cosH0 = Math.max(-1, Math.min(1, -Math.tan(latRad) * Math.tan(decl)));
    const halfDay = (Math.acos(cosH0) * 180) / Math.PI / 15.0;
    const fmtH = (h) => {
      const hh = Math.floor(h);
      const mm = Math.round((h - hh) * 60);
      return `${String(hh).padStart(2, "0")}:${String(mm % 60).padStart(2, "0")}`;
    };

    return {
      azimuthDeg: azDeg,
      altitudeDeg: altDeg,
      x: sx,
      y: sy,
      z: sz,
      sunrise: fmtH(12 - halfDay - (4 * (ORIGIN_LON - 120.0) + eotMin) / 60.0),
      sunset: fmtH(12 + halfDay - (4 * (ORIGIN_LON - 120.0) + eotMin) / 60.0),
    };
  }

  // Interactive 3D Measurement Tool (Distance, Area, Elevation/Slope, Azimuth)
  class MeasurementTool {
    constructor(scene, getRawElevFn) {
      this.scene = scene;
      this.getRawElev = getRawElevFn;
      this.mode = null; // null | 'distance' | 'area' | 'elevation'
      this.points = []; // [{ x, y, z, elev, geo }]
      this.group = new THREE.Group();
      this.group.name = "MeasurementGroup";
      this.scene.add(this.group);
      this.lastReportText = "";
    }

    setMode(mode) {
      this.mode = mode;
      this.clear();
    }

    clear() {
      this.points = [];
      this.lastReportText = "";
      while (this.group.children.length) {
        const ch = this.group.children[0];
        if (ch.geometry) ch.geometry.dispose();
        this.group.remove(ch);
      }
      this.renderResultUI();
    }

    undo() {
      if (!this.points.length) return;
      this.points.pop();
      this.rebuildVisuals();
      this.renderResultUI();
    }

    addPoint(vec3) {
      if (!this.mode) return;
      if (this.mode === "elevation" && this.points.length >= 2) {
        this.points = [];
      }
      const geo = localToGeo(vec3.x, vec3.z);
      const elev = this.getRawElev ? this.getRawElev(vec3.x, vec3.z) : vec3.y;
      this.points.push({ x: vec3.x, y: vec3.y, z: vec3.z, elev, geo });
      this.rebuildVisuals();
      this.renderResultUI();
    }

    rebuildVisuals() {
      while (this.group.children.length) {
        const ch = this.group.children[0];
        if (ch.geometry) ch.geometry.dispose();
        this.group.remove(ch);
      }
      if (!this.points.length) return;

      const pinMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
      const linePts = [];
      this.points.forEach((p) => {
        const sphere = new THREE.Mesh(new THREE.SphereGeometry(1.1, 12, 12), pinMat);
        sphere.position.set(p.x, p.y + 0.8, p.z);
        this.group.add(sphere);
        linePts.push(new THREE.Vector3(p.x, p.y + 0.9, p.z));
      });

      if (linePts.length >= 2) {
        const closedPts = this.mode === "area" && linePts.length >= 3 ? [...linePts, linePts[0]] : linePts;
        const lineGeo = new THREE.BufferGeometry().setFromPoints(closedPts);
        const lineMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, linewidth: 2 });
        this.group.add(new THREE.Line(lineGeo, lineMat));
      }

      if (this.mode === "area" && this.points.length >= 3) {
        const shape = new THREE.Shape();
        shape.moveTo(this.points[0].x, -this.points[0].z);
        for (let i = 1; i < this.points.length; i++) {
          shape.lineTo(this.points[i].x, -this.points[i].z);
        }
        shape.closePath();
        const polyGeo = new THREE.ShapeGeometry(shape);
        polyGeo.rotateX(-Math.PI / 2);
        const avgY = this.points.reduce((s, p) => s + p.y, 0) / this.points.length + 0.65;
        polyGeo.translate(0, avgY, 0);
        const polyMat = new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.28,
          side: THREE.DoubleSide,
        });
        this.group.add(new THREE.Mesh(polyGeo, polyMat));
      }
    }

    renderResultUI() {
      const box = document.getElementById("measure-result");
      if (!box) return;
      if (!this.mode) {
        box.style.display = "none";
        return;
      }
      box.style.display = "block";
      if (!this.points.length) {
        const tip =
          this.mode === "distance"
            ? "請在 3D 場景點擊 2 個以上點位量測水平／斜距與方位角（Esc 結束）"
            : this.mode === "area"
            ? "請依序點擊 3 個以上頂點量測多邊形水平投影面積（Esc 結束）"
            : "請點擊 2 個點位量測高差 ΔH 與坡度（%）（Esc 結束）";
        box.innerHTML = `<div style="color:#cbd5e1;font-size:11.5px;">${tip}</div>`;
        this.lastReportText = "";
        return;
      }

      let horizDist = 0;
      let slopeDist = 0;
      let lastAz = 0;
      for (let i = 1; i < this.points.length; i++) {
        const a = this.points[i - 1], b = this.points[i];
        const dE = b.geo.tm2E - a.geo.tm2E;
        const dN = b.geo.tm2N - a.geo.tm2N;
        const dh = Math.hypot(dE, dN);
        const dz = b.elev - a.elev;
        horizDist += dh;
        slopeDist += Math.hypot(dh, dz);
        lastAz = ((Math.atan2(dE, dN) * 180) / Math.PI + 360) % 360;
      }

      let areaM2 = 0;
      if (this.points.length >= 3) {
        for (let i = 0; i < this.points.length; i++) {
          const a = this.points[i];
          const b = this.points[(i + 1) % this.points.length];
          areaM2 += a.geo.tm2E * b.geo.tm2N - b.geo.tm2E * a.geo.tm2N;
        }
        areaM2 = Math.abs(areaM2) * 0.5;
      }

      const first = this.points[0];
      const last = this.points[this.points.length - 1];
      const deltaH = last.elev - first.elev;
      const slopePct = horizDist > 0.1 ? (Math.abs(deltaH) / horizDist) * 100 : 0;

      let html = `<div style="font-size:12px;line-height:1.55;">`;
      if (this.mode === "distance") {
        html += `<div><strong>水平距離 (TM2)：</strong>${horizDist.toFixed(2)} m</div>`;
        html += `<div><strong>3D 斜距：</strong>${slopeDist.toFixed(2)} m</div>`;
        if (this.points.length >= 2) {
          html += `<div><strong>末段方位角：</strong>${lastAz.toFixed(1)}°（正北為 0° 順時針）</div>`;
          html += `<div><strong>起訖高差：</strong>${deltaH >= 0 ? "+" : ""}${deltaH.toFixed(2)} m（坡度 ${slopePct.toFixed(1)}%）</div>`;
        }
        this.lastReportText = `【高科大第一校區 3D GIS 距離量測】\n水平距離 (TWD97 TM2): ${horizDist.toFixed(2)} m\n3D 斜距: ${slopeDist.toFixed(2)} m\n方位角: ${lastAz.toFixed(1)}°\n起訖高差: ${deltaH.toFixed(2)} m (坡度 ${slopePct.toFixed(1)}%)\n起點: ${first.geo.latStr}°N, ${first.geo.lonStr}°E (TM2 E:${first.geo.tm2EStr}, N:${first.geo.tm2NStr})\n終點: ${last.geo.latStr}°N, ${last.geo.lonStr}°E (TM2 E:${last.geo.tm2EStr}, N:${last.geo.tm2NStr})\n基準面: 水平 TWD97 TM2 (EPSG:3826) / 高程 Copernicus DEM`;
      } else if (this.mode === "area") {
        html += `<div><strong>水平投影面積：</strong>${areaM2.toFixed(1)} m²（約 ${(areaM2 * 0.3025).toFixed(1)} 坪）</div>`;
        html += `<div><strong>周長 (TM2)：</strong>${horizDist.toFixed(2)} m（已點選 ${this.points.length} 頂點）</div>`;
        this.lastReportText = `【高科大第一校區 3D GIS 面積量測】\n水平投影面積 (不含坡面修正): ${areaM2.toFixed(1)} m² (約 ${(areaM2 * 0.3025).toFixed(1)} 坪)\n頂點數: ${this.points.length}\n基準面: TWD97 TM2 (EPSG:3826)`;
      } else {
        html += `<div><strong>高程差 (ΔH)：</strong>${deltaH >= 0 ? "+" : ""}${deltaH.toFixed(2)} m</div>`;
        html += `<div><strong>起點 / 終點海拔：</strong>${first.elev.toFixed(2)} m → ${last.elev.toFixed(2)} m</div>`;
        html += `<div><strong>水平距離 / 坡度：</strong>${horizDist.toFixed(2)} m / ${slopePct.toFixed(1)}%</div>`;
        this.lastReportText = `【高科大第一校區 3D GIS 高差與坡度量測】\n高差 ΔH: ${deltaH.toFixed(2)} m (起點 ${first.elev.toFixed(2)}m → 終點 ${last.elev.toFixed(2)}m)\n水平距離: ${horizDist.toFixed(2)} m | 坡度: ${slopePct.toFixed(1)}%\n基準面: TWD97 TM2 (EPSG:3826) / Copernicus DEM`;
      }
      html += `<div style="font-size:10.5px;color:#b8c7dc;margin-top:3px;">基準面：TWD97 TM2 (EPSG:3826) 平面 / DEM 高程</div></div>`;
      box.innerHTML = html;
    }
  }

  window.NKUST_GIS = {
    wgs84ToTwd97Tm2,
    localToGeo,
    buildCollisionIndex,
    isInsideBuilding,
    findSafeOutdoorPoint,
    computeSolarPosition,
    MeasurementTool,
  };
})();
