/* NKUST First Campus 3D GIS Scene Builder
 * Renders real BlenderGIS UTM-projected OpenStreetMap polygons, Copernicus/SRTM DEM terrain,
 * National Highway No. 1 + University Bridge, 鴴池 + Wooden Boardwalk, 14 Public Arts & Landmarks.
 */
(function () {
  "use strict";

  const DATA = window.NKUST_CAMPUS_DATA;

  class CampusSceneBuilder {
    constructor(scene) {
      this.scene = scene;
      this.demScale = 1.0;
      this.bounds = DATA.meta.local_bounds;
      this.dem = DATA.dem;

      this.groups = {
        terrain: new THREE.Group(),
        campus: new THREE.Group(),
        context: new THREE.Group(),
        roads: new THREE.Group(),
        waterSports: new THREE.Group(),
        art: new THREE.Group(),
        poi: new THREE.Group(),
        trees: new THREE.Group(),
        labels: new THREE.Group(),
        traffic: new THREE.Group(),
        route: new THREE.Group(),
        dwgCad: new THREE.Group(),
        contours: new THREE.Group(),
      };

      Object.values(this.groups).forEach((g) => this.scene.add(g));

      this.clickableMeshes = [];
      this.animatedCars = [];
      this.fountainParticles = null;
      this.waterMesh = null;
      this.makerRing = null;
      this.nightLights = [];
      this.windowMaterials = [];
      this.terrainMesh = null;
      this.terrainTiles = [];
      this.terrainMatSat = null;
      this.terrainMatGreen = null;
      this.satTexture = null;
      this.satRoofMat = null;
      this.bridgeDeckMat = null;
      this.satelliteEnabled = true;
      this.buildingSatEnabled = true;
      this.buildingMeshEntries = [];
      this.demAnchoredObjects = [];
    }

    /** Bilinear DEM height interpolation in meters above minimum campus elevation */
    getRawElevation(x, z) {
      const { cols, rows, elevations, min_elevation } = this.dem;
      const b = this.bounds;
      const u = Math.max(0, Math.min(1, (x - b.min_x) / Math.max(1, b.max_x - b.min_x)));
      const v = Math.max(0, Math.min(1, (z - b.min_z) / Math.max(1, b.max_z - b.min_z)));
      const fc = u * (cols - 1);
      const fr = v * (rows - 1);
      const c0 = Math.min(cols - 2, Math.floor(fc));
      const r0 = Math.min(rows - 2, Math.floor(fr));
      const dc = fc - c0;
      const dr = fr - r0;
      const e00 = elevations[r0 * cols + c0];
      const e10 = elevations[r0 * cols + c0 + 1];
      const e01 = elevations[(r0 + 1) * cols + c0];
      const e11 = elevations[(r0 + 1) * cols + c0 + 1];
      const e0 = e00 * (1 - dc) + e10 * dc;
      const e1 = e01 * (1 - dc) + e11 * dc;
      return e0 * (1 - dr) + e1 * dr;
    }

    getTerrainY(x, z) {
      const raw = this.getRawElevation(x, z);
      return (raw - this.dem.min_elevation) * 0.45 * this.demScale;
    }

    /** Convert local (x, z) back to approximate WGS84 (lat, lon) for live HUD telemetry */
    localToLatLon(x, z) {
      const o = DATA.meta.origin;
      const lat = o.lat + (-z) / 110742.0;
      const lon = o.lon + x / (111320.0 * Math.cos((o.lat * Math.PI) / 180));
      return { lat, lon };
    }

    buildAll() {
      this.buildTerrain();
      this.buildRoadsAndBridge();
      this.buildWaterAndSports();
      this.buildBuildings();
      this.buildWalkingLandmarksAndArt();
      this.buildGatesAndPOIs();
      this.buildTrees();
      this.buildContours();
      this.buildHighwayTraffic();
      this.buildDwgCadOverlay();
    }

    buildDwgCadOverlay() {
      const lines = DATA.dwg_lines || [];
      if (!lines.length) return;
      const positions = [];
      lines.forEach((ln) => {
        const pts = ln.points;
        for (let i = 0; i < pts.length - 1; i++) {
          const [x0, z0] = pts[i];
          const [x1, z1] = pts[i + 1];
          positions.push(
            x0, this.getTerrainY(x0, z0) + 0.72, z0,
            x1, this.getTerrainY(x1, z1) + 0.72, z1
          );
        }
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      const mat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72 });
      const segs = new THREE.LineSegments(geo, mat);
      this.groups.dwgCad.add(segs);
      this.groups.dwgCad.visible = false; // Toggleable in GIS Layers tab
    }

    buildTerrain() {
      const matGreen = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.02,
      });

      const loader = new THREE.TextureLoader();
      const isMobile = typeof window !== "undefined" && (window.innerWidth < 768 || /iPhone|iPad|Android/i.test(navigator.userAgent));
      this.isMobileDevice = isMobile;
      this.lodLoader = loader;
      this.lod1Cache = {};
      this.lastLodCheck = 0;
      this.frustum = new THREE.Frustum();
      this.projScreenMatrix = new THREE.Matrix4();

      // 1. Instant LOD 0 Overview Texture (~127 KB) for sub-second First Paint on mobile & weak networks
      const lod0Tex = loader.load("assets/maps/tiles_lod/lod0_overview.jpg?v=20261217lod");
      lod0Tex.encoding = THREE.sRGBEncoding;
      lod0Tex.anisotropy = isMobile ? 4 : 8;
      lod0Tex.wrapS = THREE.ClampToEdgeWrapping;
      lod0Tex.wrapT = THREE.ClampToEdgeWrapping;
      lod0Tex.minFilter = THREE.LinearMipmapLinearFilter;
      lod0Tex.magFilter = THREE.LinearFilter;
      this.satTexture = lod0Tex;

      this.satRoofMat = new THREE.MeshStandardMaterial({
        map: lod0Tex,
        color: 0xffffff,
        roughness: 1.0,
        metalness: 0.0,
      });

      this.bridgeDeckMat = new THREE.MeshStandardMaterial({
        map: lod0Tex,
        color: 0xffffff,
        roughness: 1.0,
        metalness: 0.0,
      });

      // Defer 2K roof & wall-tone upgrade until after First Paint (non-blocking)
      setTimeout(() => {
        const roof2k = loader.load("assets/maps/tiles_lod/lod1_roof_2k.jpg?v=20261217lod", (loadedTex) => {
          this.satTexture = loadedTex;
          this.bridgeDeckMat.map = loadedTex;
          this.bridgeDeckMat.needsUpdate = true;
          this.applySatelliteWallTones(loadedTex.image);
          this.applyCleanSatelliteRoofTexture(loadedTex.image);
        });
        roof2k.encoding = THREE.sRGBEncoding;
        roof2k.anisotropy = isMobile ? 4 : 16;
        roof2k.minFilter = THREE.LinearMipmapLinearFilter;
        roof2k.magFilter = THREE.LinearFilter;
      }, 950);

      this.terrainMatGreen = matGreen;

      // 2. 4x4 Frustum-Culled Multi-Level LOD Terrain Grid (LOD0 instant -> LOD1 2x2 -> LOD2 4x4 0.25m/px)
      const subW = 500;
      const rowDefs = [
        { minZ: -430, subD: 240, ty: 0, sy: 0 },
        { minZ: -190, subD: 240, ty: 0, sy: 1 },
        { minZ: 50, subD: 237.5, ty: 1, sy: 0 },
        { minZ: 287.5, subD: 237.5, ty: 1, sy: 1 },
      ];
      const cLow = new THREE.Color("#4d7c4f");
      const cMid = new THREE.Color("#5d8c52");
      const cHigh = new THREE.Color("#709458");
      const cPond = new THREE.Color("#3b6e5c");
      const tmp = new THREE.Color();

      for (let gy = 0; gy < 4; gy++) {
        const { minZ, subD, ty, sy } = rowDefs[gy];
        for (let gx = 0; gx < 4; gx++) {
          const tx = gx >> 1;
          const sx = gx & 1;
          const minX = -830 + gx * subW;
          const centerX = minX + subW * 0.5;
          const centerZ = minZ + subD * 0.5;

          const geo = new THREE.PlaneGeometry(subW, subD, 24, 12);
          geo.rotateX(-Math.PI / 2);
          geo.translate(centerX, 0, centerZ);

          const pos = geo.attributes.position;
          const uv = geo.attributes.uv;
          const colors = new Float32Array(pos.count * 3);
          const localUVs = new Float32Array(pos.count * 2);
          for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i);
            const z = pos.getZ(i);
            pos.setY(i, this.getTerrainY(x, z));

            // Save local [0,1] UVs for LOD2 and set initial LOD0 overview UVs
            const lu = (x - minX) / subW;
            const lv = 1.0 - (z - minZ) / subD;
            localUVs[i * 2] = lu;
            localUVs[i * 2 + 1] = lv;
            uv.setXY(i, (x - (-830.0)) / 2000.0, 1.0 - (z - (-430.0)) / 955.0);

            const normH = Math.max(0, Math.min(1, (this.getRawElevation(x, z) - 11) / 17));
            tmp.copy(cLow).lerp(cMid, Math.min(1, normH * 1.4));
            if (normH > 0.55) tmp.lerp(cHigh, (normH - 0.55) * 1.5);
            const dPond = Math.hypot(x - (-7), z - 239);
            if (dPond < 95) tmp.lerp(cPond, (1 - dPond / 95) * 0.45);
            colors[i * 3] = tmp.r;
            colors[i * 3 + 1] = tmp.g;
            colors[i * 3 + 2] = tmp.b;
          }
          uv.needsUpdate = true;
          geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
          geo.computeVertexNormals();
          geo.computeBoundingSphere();

          const tileMat = new THREE.MeshStandardMaterial({
            map: lod0Tex,
            color: 0xffffff,
            roughness: 1.0,
            metalness: 0.0,
          });

          const mesh = new THREE.Mesh(geo, tileMat);
          mesh.receiveShadow = true;
          this.groups.terrain.add(mesh);
          this.terrainTiles.push({
            mesh,
            geo,
            satMat: tileMat,
            localUVs,
            gx,
            gy,
            tx,
            ty,
            sx,
            sy,
            minX,
            minZ,
            subW,
            subD,
            center: new THREE.Vector3(centerX, 0, centerZ),
            lod: 0,
            loadingLod: 0,
          });
        }
      }

      // Subtle GIS coordinate grid overlay (centered on cropped campus bounds)
      const grid = new THREE.GridHelper(2000, 40, 0x38bdf8, 0x1e293b);
      grid.position.set(170, -0.3, 12.5);
      grid.material.opacity = 0.12;
      grid.material.transparent = true;
      this.tm2Grid = grid;
      this.groups.terrain.add(grid);
    }

    /** Remap a terrain sub-tile's UVs for LOD1 (2x2) or LOD2 (4x4) */
    applyTileUVMode(tile, mode) {
      const uv = tile.geo.attributes.uv;
      const luv = tile.localUVs;
      const count = uv.count;
      if (mode === 1) {
        for (let i = 0; i < count; i++) {
          uv.setXY(i, (luv[i * 2] + tile.sx) * 0.5, (luv[i * 2 + 1] + (1 - tile.sy)) * 0.5);
        }
      } else if (mode === 2) {
        for (let i = 0; i < count; i++) {
          uv.setXY(i, luv[i * 2], luv[i * 2 + 1]);
        }
      }
      uv.needsUpdate = true;
    }

    /** Set user-selected LOD quality cap: 'auto' | 'low' (LOD0) | 'med' (LOD1) | 'high' (LOD2) */
    setQualityMode(mode) {
      this.qualityMode = mode || "auto";
      this.lastLodCheck = 0; // trigger immediate re-evaluation
    }

    /** Progressive Frustum-Culled 3D Tiles / Quadtree LOD Streaming Manager */
    updateLOD(camera) {
      if (!camera || !this.terrainTiles.length) return;
      const now = performance.now();
      if (!this.lodInitTime) this.lodInitTime = now;
      // Keep first 900ms strictly on LOD 0 (127KB) so initial render is instant & uncontested
      if (now - this.lodInitTime < 900) return;
      if (now - this.lastLodCheck < 280) return;
      this.lastLodCheck = now;
      if (this.activeLodLoads === undefined) this.activeLodLoads = 0;

      this.projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this.projScreenMatrix);

      const qMode = this.qualityMode || "auto";
      const allowLod1 = qMode !== "low";
      const allowLod2 = qMode === "auto" || qMode === "high";
      const lod2Dist = qMode === "high" ? 560 : (this.isMobileDevice ? 240 : 350);
      const lod1Dist = qMode === "high" ? 1200 : (this.isMobileDevice ? 620 : 880);
      let maxActiveLod = 0;
      let lod2Loaded = 0;

      for (let i = 0; i < this.terrainTiles.length; i++) {
        const t = this.terrainTiles[i];
        if (t.lod === 2) lod2Loaded++;
        if (t.lod > maxActiveLod) maxActiveLod = t.lod;

        if (!this.frustum.intersectsObject(t.mesh)) continue;
        const dist = camera.position.distanceTo(t.center);

        // Upgrade to LOD 2 (0.25m/px native 4x4 sub-tile) only when allowed, zoomed in, & <=2 concurrent downloads
        if (allowLod2 && dist < lod2Dist && t.lod < 2 && t.loadingLod < 2 && this.activeLodLoads < 2) {
          t.loadingLod = 2;
          this.activeLodLoads++;
          const url = `assets/maps/tiles_lod/lod2_${t.gx}_${t.gy}.jpg?v=20261217lod`;
          const tex = this.lodLoader.load(
            url,
            (loaded) => {
              this.activeLodLoads = Math.max(0, this.activeLodLoads - 1);
              t.lod = 2;
              this.applyTileUVMode(t, 2);
              t.satMat.map = loaded;
              t.satMat.needsUpdate = true;
              // Apply targeted canvas inpainting only on the exact sub-tiles overlapping bridge or B/R overhang
              if ((t.gx === 1 || t.gx === 2) && t.gy === 2) {
                this.inpaintHighwayOnTile(loaded.image, t.minX, t.minZ, t.subW, t.subD, t.satMat);
              } else if ((t.gx === 2 || t.gx === 3) && (t.gy === 0 || t.gy === 1)) {
                this.inpaintBuildingLeanOnTile(loaded.image, t.minX, t.minZ, t.subW, t.subD, t.satMat);
              }
            },
            undefined,
            () => {
              this.activeLodLoads = Math.max(0, this.activeLodLoads - 1);
              t.loadingLod = t.lod;
            }
          );
          tex.encoding = THREE.sRGBEncoding;
          tex.anisotropy = this.isMobileDevice ? 4 : 16;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.magFilter = THREE.LinearFilter;
        } else if (allowLod1 && dist < lod1Dist && t.lod < 1 && t.loadingLod < 1 && this.activeLodLoads < 2) {
          // Upgrade to LOD 1 (medium 2x2 tile, ~115KB shared across its 4 sub-tiles)
          t.loadingLod = 1;
          const k = `${t.tx}_${t.ty}`;
          const applyLod1 = (loaded) => {
            if (t.lod >= 2) return;
            t.lod = 1;
            this.applyTileUVMode(t, 1);
            t.satMat.map = loaded;
            t.satMat.needsUpdate = true;
          };
          if (this.lod1Cache[k] && this.lod1Cache[k].image) {
            applyLod1(this.lod1Cache[k]);
          } else {
            const url = `assets/maps/tiles_lod/lod1_${t.tx}_${t.ty}.jpg?v=20261217lod`;
            const tex = this.lodLoader.load(url, (loaded) => {
              this.lod1Cache[k] = loaded;
              applyLod1(loaded);
            });
            tex.encoding = THREE.sRGBEncoding;
            tex.anisotropy = this.isMobileDevice ? 4 : 8;
            tex.wrapS = THREE.ClampToEdgeWrapping;
            tex.wrapT = THREE.ClampToEdgeWrapping;
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.magFilter = THREE.LinearFilter;
          }
        }
      }

      // Lazy on-demand streaming of 初芽 3D LAS point cloud when camera approaches walk_14 ([740, -268])
      if (this.chuyaAnchor && !this.chuyaLoaded && !this.chuyaLoading) {
        const dChuya = Math.hypot(camera.position.x - 740, camera.position.z - (-268));
        if (dChuya < 240) {
          this.loadChuyaPointCloud();
        }
      }

      // Lazy on-demand streaming of 知識拼圖 3D LAS point cloud when camera approaches walk_13 ([507, -203])
      if (this.puzzleAnchor && !this.puzzleLoaded && !this.puzzleLoading) {
        const dPuzzle = Math.hypot(camera.position.x - 507, camera.position.z - (-203));
        if (dPuzzle < 240) {
          this.loadPuzzlePointCloud();
        }
      }

      // Update live LOD badge if present
      const pill = document.getElementById("lod-status-pill");
      if (pill) {
        pill.textContent = lod2Loaded > 0
          ? `3D Tiles LOD 2 (${lod2Loaded}/16 高清塊)`
          : maxActiveLod >= 1
          ? "3D Tiles LOD 1 (中解析串流)"
          : "3D Tiles LOD 0 (極速預覽)";
      }
    }

    /** Dynamically load & decode quantized RGB point cloud for ⑭ 公共藝術－初芽 on demand */
    loadChuyaPointCloud() {
      if (this.chuyaLoaded || this.chuyaLoading || !this.chuyaAnchor) return;
      this.chuyaLoading = true;
      const mountPC = () => {
        const pc = window.NKUST_CHUYA_PC;
        if (!pc || !pc.b64 || !pc.points) return;
        const binStr = atob(pc.b64);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
        const view = new DataView(bytes.buffer);
        const n = pc.points;
        const unit = pc.unit_scale || 0.001;
        const displayScale = 1.8;
        const positions = new Float32Array(n * 3);
        const colors = new Float32Array(n * 3);
        const srgbToLinear = (c) => {
          const s = c / 255.0;
          return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        };
        for (let i = 0; i < n; i++) {
          const off = i * 9;
          positions[i * 3] = view.getInt16(off, true) * unit * displayScale;
          positions[i * 3 + 1] = view.getInt16(off + 2, true) * unit * displayScale;
          positions[i * 3 + 2] = view.getInt16(off + 4, true) * unit * displayScale;
          colors[i * 3] = srgbToLinear(bytes[off + 6]);
          colors[i * 3 + 1] = srgbToLinear(bytes[off + 7]);
          colors[i * 3 + 2] = srgbToLinear(bytes[off + 8]);
        }
        const pcGeo = new THREE.BufferGeometry();
        pcGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        pcGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
        const pcMat = new THREE.PointsMaterial({
          size: 0.14,
          vertexColors: true,
          sizeAttenuation: true,
        });
        const pointsMesh = new THREE.Points(pcGeo, pcMat);
        pointsMesh.position.y = 0.35;
        if (this.chuyaPlaceholder) {
          this.chuyaAnchor.remove(this.chuyaPlaceholder);
          this.chuyaPlaceholder = null;
        }
        this.chuyaAnchor.add(pointsMesh);
        this.chuyaLoaded = true;
      };
      if (window.NKUST_CHUYA_PC) {
        mountPC();
      } else {
        const sc = document.createElement("script");
        sc.src = "data/chuya_pointcloud.js?v=20261217lod";
        sc.async = true;
        sc.onload = mountPC;
        document.body.appendChild(sc);
      }
    }

    /** Dynamically load & decode quantized RGB point cloud for ⑬ 公共藝術－知識拼圖 on demand */
    loadPuzzlePointCloud() {
      if (this.puzzleLoaded || this.puzzleLoading || !this.puzzleAnchor) return;
      this.puzzleLoading = true;
      const mountPC = () => {
        const pc = window.NKUST_PUZZLE_PC;
        if (!pc || !pc.b64 || !pc.points) return;
        const binStr = atob(pc.b64);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
        const view = new DataView(bytes.buffer);
        const n = pc.points;
        const unit = pc.unit_scale || 0.001;
        const displayScale = 1.4; // 4.0m x 6.3m x 2.52m real scan -> crisp plaza-scale sculpture
        const positions = new Float32Array(n * 3);
        const colors = new Float32Array(n * 3);
        const srgbToLinear = (c) => {
          const s = c / 255.0;
          return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        };
        for (let i = 0; i < n; i++) {
          const off = i * 9;
          positions[i * 3] = view.getInt16(off, true) * unit * displayScale;
          positions[i * 3 + 1] = view.getInt16(off + 2, true) * unit * displayScale;
          positions[i * 3 + 2] = view.getInt16(off + 4, true) * unit * displayScale;
          colors[i * 3] = srgbToLinear(bytes[off + 6]);
          colors[i * 3 + 1] = srgbToLinear(bytes[off + 7]);
          colors[i * 3 + 2] = srgbToLinear(bytes[off + 8]);
        }
        const pcGeo = new THREE.BufferGeometry();
        pcGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        pcGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
        const pcMat = new THREE.PointsMaterial({
          size: 0.18,
          vertexColors: true,
          sizeAttenuation: true,
        });
        const pointsMesh = new THREE.Points(pcGeo, pcMat);
        pointsMesh.position.y = 0.2;
        pointsMesh.rotation.y = -Math.PI / 2; // Rotate 45° CCW from -135° -> -90°
        if (this.puzzlePlaceholder) {
          this.puzzleAnchor.remove(this.puzzlePlaceholder);
          this.puzzlePlaceholder = null;
        }
        this.puzzleAnchor.add(pointsMesh);
        this.puzzleLoaded = true;
      };
      if (window.NKUST_PUZZLE_PC) {
        mountPC();
      } else {
        const sc = document.createElement("script");
        sc.src = "data/puzzle_pointcloud.js?v=20261220";
        sc.async = true;
        sc.onload = mountPC;
        document.body.appendChild(sc);
      }
    }

    /** Inpaint National Highway No. 1 lanes underneath University Bridge directly on a 0.25m/px terrain tile */
    inpaintHighwayOnTile(img, tileMinX, tileMinZ, tileW, tileD, targetMat) {
      if (!img || !img.width || !img.height) return;
      try {
        const w = img.width;
        const h = img.height;
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);

        const imgData = ctx.getImageData(0, 0, w, h);
        const src = new Uint8ClampedArray(imgData.data);
        const dst = imgData.data;

        const hx = 0.2668, hz = 0.9637;
        const bx = 205.5, bz = 95.0;
        const bux = 0.9734, buz = -0.2290;
        const bnx = 0.2290, bnz = 0.9734;
        const shiftDist = 26.0;

        const minPx = Math.max(0, Math.floor(((125 - tileMinX) / tileW) * w));
        const maxPx = Math.min(w - 1, Math.ceil(((285 - tileMinX) / tileW) * w));
        const minPy = Math.max(0, Math.floor(((55 - tileMinZ) / tileD) * h));
        const maxPy = Math.min(h - 1, Math.ceil(((140 - tileMinZ) / tileD) * h));

        if (minPx >= maxPx || minPy >= maxPy) return;

        for (let py = minPy; py <= maxPy; py++) {
          const wz = tileMinZ + (py / h) * tileD;
          for (let px = minPx; px <= maxPx; px++) {
            const wx = tileMinX + (px / w) * tileW;
            const dx = wx - bx;
            const dz = wz - bz;
            const along = dx * bux + dz * buz;
            const across = dx * bnx + dz * bnz;
            if (Math.abs(along) < 64.0 && Math.abs(across) < 14.5) {
              const fAlong = Math.min(1.0, (64.0 - Math.abs(along)) / 6.0);
              const fAcross = Math.min(1.0, (14.5 - Math.abs(across)) / 3.5);
              const alpha = Math.max(0.0, Math.min(1.0, fAlong * fAcross));
              const nWx = wx - hx * shiftDist, nWz = wz - hz * shiftDist;
              const sWx = wx + hx * shiftDist, sWz = wz + hz * shiftDist;
              const npx = Math.max(0, Math.min(w - 1, Math.round(((nWx - tileMinX) / tileW) * w)));
              const npy = Math.max(0, Math.min(h - 1, Math.round(((nWz - tileMinZ) / tileD) * h)));
              const spx = Math.max(0, Math.min(w - 1, Math.round(((sWx - tileMinX) / tileW) * w)));
              const spy = Math.max(0, Math.min(h - 1, Math.round(((sWz - tileMinZ) / tileD) * h)));
              const nIdx = (npy * w + npx) * 4;
              const sIdx = (spy * w + spx) * 4;
              const oIdx = (py * w + px) * 4;
              const tMix = Math.max(0.0, Math.min(1.0, (across + 14.5) / 29.0));
              dst[oIdx] = Math.round(src[oIdx] * (1 - alpha) + (src[nIdx] * (1 - tMix) + src[sIdx] * tMix) * alpha);
              dst[oIdx + 1] = Math.round(src[oIdx + 1] * (1 - alpha) + (src[nIdx + 1] * (1 - tMix) + src[sIdx + 1] * tMix) * alpha);
              dst[oIdx + 2] = Math.round(src[oIdx + 2] * (1 - alpha) + (src[nIdx + 2] * (1 - tMix) + src[sIdx + 2] * tMix) * alpha);
            }
          }
        }
        ctx.putImageData(imgData, 0, 0);
        const tex = new THREE.CanvasTexture(canvas);
        tex.encoding = THREE.sRGBEncoding;
        tex.anisotropy = 16;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        targetMat.map = tex;
        targetMat.needsUpdate = true;
      } catch (e) {}
    }

    /** Replace leaned roof/solar overhang strips south of B棟 & R棟 on tile_1_0 with lush green tree/grass imagery */
    inpaintBuildingLeanOnTile(img, tileMinX, tileMinZ, tileW, tileD, targetMat) {
      if (!img || !img.width || !img.height) return;
      try {
        const targets = DATA.buildings.filter(
          (b) => (b.code === "B棟" || b.code === "R棟") && (b.height || 0) >= 12 && b.polygon && b.polygon.length >= 3
        );
        if (!targets.length) return;

        const w = img.width;
        const h = img.height;
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);

        const imgData = ctx.getImageData(0, 0, w, h);
        const src = new Uint8ClampedArray(imgData.data);
        const dst = imgData.data;

        const ptInPoly = (px, pz, poly) => {
          let inside = false;
          for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const xi = poly[i][0], zi = poly[i][1];
            const xj = poly[j][0], zj = poly[j][1];
            if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / ((zj - zi) || 1e-9) + xi) {
              inside = !inside;
            }
          }
          return inside;
        };

        const allFootprints = targets.map((b) => b.polygon);

        // Exact oriented south-facade overhang strips (B棟 west solar, B棟 east solar, R棟 white roof)
        const strips = [
          // Left red box: south of B棟 west wing (932679)
          { x0: 657.6, z0: -181.3, x1: 696.2, z1: -195.0, depth: 7.5, pad: 1.5, useFoliageBank: false, shiftN: 9.5 },
          // Middle red box: south of B棟 east wing (934215)
          { x0: 712.5, z0: -201.8, x1: 746.2, z1: -214.0, depth: 7.5, pad: 1.5, useFoliageBank: false, shiftN: 9.2 },
          // Right red box: south of R棟 (932686) — sample from clean green foliage bank to avoid parked cars
          { x0: 750.5, z0: -213.5, x1: 781.0, z1: -224.8, depth: 8.8, pad: 1.8, useFoliageBank: true, shiftN: 0 },
        ].map((st) => {
          const dx = st.x1 - st.x0;
          const dz = st.z1 - st.z0;
          const len = Math.hypot(dx, dz) || 1;
          const ux = dx / len, uz = dz / len;
          // Outward south-southeast normal (positive Z)
          let nx = -uz, nz = ux;
          if (nz < 0) { nx = -nx; nz = -nz; }
          return { ...st, len, ux, uz, nx, nz };
        });

        // Restrict scan to B棟 + R棟 south ground strip bounding box
        const minPx = Math.max(0, Math.floor(((650 - tileMinX) / tileW) * w));
        const maxPx = Math.min(w - 1, Math.ceil(((792 - tileMinX) / tileW) * w));
        const minPy = Math.max(0, Math.floor(((-235 - tileMinZ) / tileD) * h));
        const maxPy = Math.min(h - 1, Math.ceil(((-168 - tileMinZ) / tileD) * h));

        for (let py = minPy; py <= maxPy; py++) {
          const wz = tileMinZ + (py / h) * tileD;
          for (let px = minPx; px <= maxPx; px++) {
            const wx = tileMinX + (px / w) * tileW;
            // Skip pixels covered by any actual 3D building footprint
            let insideFootprint = false;
            for (let k = 0; k < allFootprints.length; k++) {
              if (ptInPoly(wx, wz, allFootprints[k])) {
                insideFootprint = true;
                break;
              }
            }
            if (insideFootprint) continue;

            for (let k = 0; k < strips.length; k++) {
              const st = strips[k];
              const rx = wx - st.x0;
              const rz = wz - st.z0;
              const along = rx * st.ux + rz * st.uz;
              const across = rx * st.nx + rz * st.nz;
              if (along < -st.pad || along > st.len + st.pad || across < -0.5 || across > st.depth) continue;

              // Smooth feather along outer edge and side ends
              let alpha = 1.0;
              if (across > st.depth - 2.0) {
                alpha = Math.min(alpha, Math.max(0, (st.depth - across) / 2.0));
              }
              if (along < 0) {
                alpha = Math.min(alpha, Math.max(0, 1 + along / st.pad));
              } else if (along > st.len) {
                alpha = Math.min(alpha, Math.max(0, 1 - (along - st.len) / st.pad));
              }
              if (alpha <= 0.01) continue;

              let sx, sz;
              if (st.useFoliageBank) {
                // Sample smoothly from pure green tree/grass patch west of parked cars (X: 722..746, Z: -201..-190)
                const uTile = ((along % 22) + 22) % 22;
                const vTile = ((across % 10) + 10) % 10;
                sx = 723.0 + uTile;
                sz = -200.5 + vTile;
              } else {
                // Sample clean green trees & grass ~9.5m further south-southeast (completely past the roof lean)
                sx = wx + st.nx * st.shiftN;
                sz = wz + st.nz * st.shiftN;
              }
              const spx = Math.max(0, Math.min(w - 1, Math.round(((sx - tileMinX) / tileW) * w)));
              const spy = Math.max(0, Math.min(h - 1, Math.round(((sz - tileMinZ) / tileD) * h)));
              const sIdx = (spy * w + spx) * 4;
              const oIdx = (py * w + px) * 4;
              dst[oIdx] = Math.round(dst[oIdx] * (1 - alpha) + src[sIdx] * alpha);
              dst[oIdx + 1] = Math.round(dst[oIdx + 1] * (1 - alpha) + src[sIdx + 1] * alpha);
              dst[oIdx + 2] = Math.round(dst[oIdx + 2] * (1 - alpha) + src[sIdx + 2] * alpha);
              break;
            }
          }
        }

        ctx.putImageData(imgData, 0, 0);
        const tex = new THREE.CanvasTexture(canvas);
        tex.encoding = THREE.sRGBEncoding;
        tex.anisotropy = 16;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        targetMat.map = tex;
        targetMat.needsUpdate = true;
      } catch (e) {}
    }

    setSatelliteOverlay(enabled) {
      this.satelliteEnabled = enabled;
      this.terrainTiles.forEach((t) => {
        t.mesh.material = enabled ? t.satMat : this.terrainMatGreen;
        t.mesh.material.needsUpdate = true;
      });
      // When satellite orthophoto is active, hide flat 2D road ribbons so real Google Satellite roads shine cleanly (keep 3D University Bridge group visible)
      this.groups.roads.children.forEach((child) => {
        if (child.isMesh) {
          child.visible = !enabled;
        }
      });
    }

    /** Inpaint the ground terrain under University Bridge using adjacent National Highway No. 1 lane pixels */
    applyHighwayInpaintedTerrainTexture(img) {
      if (!img || !img.width || !img.height || !this.terrainMatSat) return;
      try {
        const w = img.width;
        const h = img.height;
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);

        const imgData = ctx.getImageData(0, 0, w, h);
        const src = new Uint8ClampedArray(imgData.data);
        const dst = imgData.data;

        // Highway No. 1 unit direction vector at University Bridge (N -> S)
        const hx = 0.2668;
        const hz = 0.9637;
        // Bridge center & orientation (W -> E)
        const bx = 205.5;
        const bz = 95.0;
        const bux = 0.9734;
        const buz = -0.2290;
        const bnx = 0.2290;
        const bnz = 0.9734;

        const minPx = Math.max(0, Math.floor(((125 + 830) / 2000) * w));
        const maxPx = Math.min(w - 1, Math.ceil(((285 + 830) / 2000) * w));
        const minPy = Math.max(0, Math.floor(((55 + 430) / 955) * h));
        const maxPy = Math.min(h - 1, Math.ceil(((140 + 430) / 955) * h));

        const shiftDist = 26.0; // Sample clean highway lanes 26m north & south of the bridge

        for (let py = minPy; py <= maxPy; py++) {
          const wz = -430.0 + (py / h) * 955.0;
          for (let px = minPx; px <= maxPx; px++) {
            const wx = -830.0 + (px / w) * 2000.0;
            const dx = wx - bx;
            const dz = wz - bz;
            const along = dx * bux + dz * buz;
            const across = dx * bnx + dz * bnz;

            if (Math.abs(along) < 64.0 && Math.abs(across) < 14.5) {
              // Smooth feather at edges
              const fAlong = Math.min(1.0, (64.0 - Math.abs(along)) / 6.0);
              const fAcross = Math.min(1.0, (14.5 - Math.abs(across)) / 3.5);
              const alpha = Math.max(0.0, Math.min(1.0, fAlong * fAcross));

              // Sample clean highway pixels north & south along the exact highway lane vector
              const nWx = wx - hx * shiftDist;
              const nWz = wz - hz * shiftDist;
              const sWx = wx + hx * shiftDist;
              const sWz = wz + hz * shiftDist;

              const npx = Math.max(0, Math.min(w - 1, Math.round(((nWx + 830.0) / 2000.0) * w)));
              const npy = Math.max(0, Math.min(h - 1, Math.round(((nWz + 430.0) / 955.0) * h)));
              const spx = Math.max(0, Math.min(w - 1, Math.round(((sWx + 830.0) / 2000.0) * w)));
              const spy = Math.max(0, Math.min(h - 1, Math.round(((sWz + 430.0) / 955.0) * h)));

              const nIdx = (npy * w + npx) * 4;
              const sIdx = (spy * w + spx) * 4;
              const oIdx = (py * w + px) * 4;

              // Cross-fade north & south highway samples across the bridge width
              const tMix = Math.max(0.0, Math.min(1.0, (across + 14.5) / 29.0));
              const rNew = src[nIdx] * (1 - tMix) + src[sIdx] * tMix;
              const gNew = src[nIdx + 1] * (1 - tMix) + src[sIdx + 1] * tMix;
              const bNew = src[nIdx + 2] * (1 - tMix) + src[sIdx + 2] * tMix;

              dst[oIdx] = Math.round(src[oIdx] * (1 - alpha) + rNew * alpha);
              dst[oIdx + 1] = Math.round(src[oIdx + 1] * (1 - alpha) + gNew * alpha);
              dst[oIdx + 2] = Math.round(src[oIdx + 2] * (1 - alpha) + bNew * alpha);
            }
          }
        }

        ctx.putImageData(imgData, 0, 0);
        const groundTex = new THREE.CanvasTexture(canvas);
        groundTex.encoding = THREE.sRGBEncoding;
        groundTex.anisotropy = 16;
        groundTex.minFilter = THREE.LinearMipmapLinearFilter;
        groundTex.magFilter = THREE.LinearFilter;
        this.terrainMatSat.map = groundTex;
        this.terrainMatSat.needsUpdate = true;
      } catch (e) {
        // Fallback silently if canvas is tainted
      }
    }

    /** Build a dedicated roof texture from Google Satellite with all green tree/foliage overhang pixels neutralized to clean concrete gray */
    applyCleanSatelliteRoofTexture(img) {
      if (!img || !img.width || !img.height || !this.satRoofMat) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = imgData.data;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2];
          // Detect green vegetation / tree canopy pixels and replace with clean light architectural concrete roof tone
          if (g > r + 4 && g > b + 4) {
            const lum = Math.min(225, Math.max(155, Math.round(r * 0.3 + g * 0.5 + b * 0.2 + 52)));
            d[i] = lum;
            d[i + 1] = lum;
            d[i + 2] = Math.min(230, lum + 2);
          }
        }
        ctx.putImageData(imgData, 0, 0);
        const cleanRoofTex = new THREE.CanvasTexture(canvas);
        cleanRoofTex.encoding = THREE.sRGBEncoding;
        cleanRoofTex.anisotropy = 16;
        cleanRoofTex.minFilter = THREE.LinearMipmapLinearFilter;
        cleanRoofTex.magFilter = THREE.LinearFilter;
        this.satRoofMat.map = cleanRoofTex;
        this.satRoofMat.needsUpdate = true;
      } catch (e) {
        // Fallback silently if canvas is tainted under file://
      }
    }

    /** Sample real Google Satellite image color at each building footprint to harmonize 3D walls */
    applySatelliteWallTones(img) {
      if (!img || !img.width || !img.height) return;
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);

      this.buildingMeshEntries.forEach((entry) => {
        if (entry.data.fixed_wall_color) return;
        const cx = entry.data.centroid[0];
        const cz = entry.data.centroid[1];
        const u = Math.max(0.01, Math.min(0.99, (cx - (-830.0)) / 2000.0));
        const v = Math.max(0.01, Math.min(0.99, (cz - (-430.0)) / 955.0));
        const px = Math.floor(u * img.width);
        const py = Math.floor(v * img.height);

        let r = 195, g = 188, b = 178;
        try {
          const patch = ctx.getImageData(Math.max(0, px - 4), Math.max(0, py - 4), 9, 9).data;
          let sr = 0, sg = 0, sb = 0, cnt = 0;
          for (let i = 0; i < patch.length; i += 4) {
            sr += patch[i];
            sg += patch[i + 1];
            sb += patch[i + 2];
            cnt++;
          }
          if (cnt > 0) {
            // Blend sampled satellite tone with warm architectural concrete for natural daylight facade
            r = Math.min(242, Math.round((sr / cnt) * 0.68 + 215 * 0.32));
            g = Math.min(240, Math.round((sg / cnt) * 0.68 + 210 * 0.32));
            b = Math.min(238, Math.round((sb / cnt) * 0.68 + 202 * 0.32));
          }
        } catch (e) {
          // Ignore tainted canvas if opened directly via file:// without server
        }
        const hex = `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
        entry.satWallTexDay = this.createWindowTexture(hex, false);
        entry.satWallTexNight = this.createWindowTexture(hex, true);
        if (this.buildingSatEnabled) {
          entry.wallMat.userData.dayTex = entry.satWallTexDay;
          entry.wallMat.userData.nightTex = entry.satWallTexNight;
          entry.wallMat.map = this.isNightMode ? entry.satWallTexNight : entry.satWallTexDay;
          entry.wallMat.needsUpdate = true;
        }
      });
    }

    setBuildingSatelliteTexture(enabled) {
      this.buildingSatEnabled = enabled;
      this.buildingMeshEntries.forEach((entry) => {
        entry.mesh.material = [enabled ? this.satRoofMat : entry.colorRoofMat, entry.wallMat];
        const useSatWall = enabled && !entry.data.fixed_wall_color && entry.satWallTexDay;
        const dayT = useSatWall ? entry.satWallTexDay : entry.colorWallTexDay;
        const nightT = useSatWall ? entry.satWallTexNight : entry.colorWallTexNight;
        entry.wallMat.userData.dayTex = dayT;
        entry.wallMat.userData.nightTex = nightT;
        entry.wallMat.map = this.isNightMode ? nightT : dayT;
        entry.wallMat.needsUpdate = true;
      });
    }

    updateDemScale(newScale) {
      this.demScale = newScale;
      this.terrainTiles.forEach((t) => {
        const pos = t.mesh.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          pos.setY(i, this.getTerrainY(pos.getX(i), pos.getZ(i)));
        }
        pos.needsUpdate = true;
        t.mesh.geometry.computeVertexNormals();
      });
      this.demAnchoredObjects.forEach((item) => {
        item.obj.position.y = this.getTerrainY(item.x, item.z) + item.yOffset;
      });
    }

    createWindowTexture(baseHex, isNight = false, isBrick = false) {
      // Cache procedural facade textures by quantized color bucket (1,124 canvases -> ~15 cached textures!)
      if (!this.windowTexCache) this.windowTexCache = {};
      let normHex = (baseHex || "#cbd5e1").toLowerCase();
      if (/^#[0-9a-f]{6}$/.test(normHex)) {
        const qr = Math.min(240, Math.round(parseInt(normHex.slice(1, 3), 16) / 16) * 16);
        const qg = Math.min(240, Math.round(parseInt(normHex.slice(3, 5), 16) / 16) * 16);
        const qb = Math.min(240, Math.round(parseInt(normHex.slice(5, 7), 16) / 16) * 16);
        normHex = `#${((1 << 24) + (qr << 16) + (qg << 8) + qb).toString(16).slice(1)}`;
      }
      const cacheKey = `${normHex}_${isNight ? 1 : 0}_${isBrick ? 1 : 0}`;
      if (this.windowTexCache[cacheKey]) return this.windowTexCache[cacheKey];

      // 1 vertical tile = exactly 1 floor (3.8m), 1 horizontal tile = 1 structural window bay (4.5m)
      const W = 256;
      const H = 256;
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = baseHex;
      ctx.fillRect(0, 0, W, H);

      if (isBrick) {
        // Warm terracotta ceramic brick-tile courses (二丁掛陶磚) matching NKUST F/B/R buildings
        const rows = 16;
        const rowH = H / rows;
        for (let row = 0; row < rows; row++) {
          const y = row * rowH;
          ctx.fillStyle = row % 2 === 0 ? "rgba(182, 118, 86, 0.24)" : "rgba(232, 178, 146, 0.16)";
          ctx.fillRect(0, y, W, rowH - 2);
          ctx.fillStyle = "rgba(110, 66, 46, 0.28)";
          ctx.fillRect(0, y + rowH - 2, W, 2);
          const offset = (row % 2) * 24;
          for (let x = offset; x < W; x += 48) {
            ctx.fillRect(x, y, 2, rowH);
          }
        }
        // Floor slab cornice band (top of floor) & subtle spandrel shadow (bottom of floor)
        ctx.fillStyle = "rgba(128, 78, 54, 0.42)";
        ctx.fillRect(0, 0, W, 16);
        ctx.fillStyle = "rgba(255, 232, 214, 0.18)";
        ctx.fillRect(0, 16, W, 4);
        ctx.fillStyle = "rgba(90, 52, 34, 0.24)";
        ctx.fillRect(0, H - 10, W, 10);
      } else {
        // Architectural concrete floor slab band & subtle vertical column pilasters
        ctx.fillStyle = "rgba(255, 255, 255, 0.18)";
        ctx.fillRect(0, 0, W, 20);
        ctx.fillStyle = "rgba(15, 23, 42, 0.14)";
        ctx.fillRect(0, 20, W, 5);
        ctx.fillStyle = "rgba(15, 23, 42, 0.08)";
        ctx.fillRect(0, 0, 12, H);
        ctx.fillRect(W - 12, 0, 12, H);
      }

      // Single realistic 1-floor window set (3-pane horizontal campus window unit)
      const wx = 30;
      const wy = 58;
      const ww = W - wx * 2; // 196px
      const wh = 134;        // ~2.0m window height within 3.8m floor

      // Outer window recess / dark aluminum frame
      ctx.fillStyle = isBrick ? "#1f2937" : "#273449";
      ctx.fillRect(wx - 5, wy - 5, ww + 10, wh + 10);

      // Window glass panes (3 panes separated by slim mullions)
      const panes = 3;
      const mullionW = 5;
      const paneW = (ww - mullionW * (panes - 1)) / panes;
      for (let p = 0; p < panes; p++) {
        const px = wx + p * (paneW + mullionW);
        if (isNight) {
          const lit = p !== 1 || !isBrick;
          ctx.fillStyle = lit ? "#fef08a" : "#1e293b";
        } else {
          ctx.fillStyle = isBrick ? "rgba(32, 52, 74, 0.9)" : "rgba(28, 54, 88, 0.82)";
        }
        ctx.fillRect(px, wy, paneW, wh);

        // Subtle sky reflection gradient near top of glass
        if (!isNight) {
          ctx.fillStyle = "rgba(219, 234, 254, 0.24)";
          ctx.fillRect(px, wy, paneW, 24);
          ctx.fillStyle = "rgba(255, 255, 255, 0.10)";
          ctx.fillRect(px, wy + 24, paneW, 18);
        }
      }

      // Horizontal transom bar across upper third of window
      ctx.fillStyle = isBrick ? "#1f2937" : "#334155";
      ctx.fillRect(wx, wy + 34, ww, 4);

      // Projecting window sill & underside shadow
      ctx.fillStyle = isBrick ? "rgba(226, 212, 198, 0.72)" : "rgba(241, 245, 249, 0.65)";
      ctx.fillRect(wx - 8, wy + wh + 5, ww + 16, 9);
      ctx.fillStyle = "rgba(15, 23, 42, 0.28)";
      ctx.fillRect(wx - 6, wy + wh + 14, ww + 12, 5);

      const tex = new THREE.CanvasTexture(canvas);
      tex.encoding = THREE.sRGBEncoding;
      tex.flipY = false;
      tex.anisotropy = 8;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(1 / 4.5, 1 / 3.8);
      this.windowTexCache[cacheKey] = tex;
      return tex;
    }

    createLabelSprite(text, bgColor = "rgba(15,23,42,0.88)", borderColor = "#38bdf8", scale = 1.0) {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      ctx.font = "bold 26px 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
      const metrics = ctx.measureText(text);
      const padX = 20;
      canvas.width = Math.min(512, Math.max(128, Math.ceil(metrics.width + padX * 2)));
      canvas.height = 54;

      ctx.fillStyle = bgColor;
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 3;
      const r = 12;
      const w = canvas.width - 4;
      const h = canvas.height - 4;
      ctx.beginPath();
      ctx.moveTo(2 + r, 2);
      ctx.lineTo(2 + w - r, 2);
      ctx.quadraticCurveTo(2 + w, 2, 2 + w, 2 + r);
      ctx.lineTo(2 + w, 2 + h - r);
      ctx.quadraticCurveTo(2 + w, 2 + h, 2 + w - r, 2 + h);
      ctx.lineTo(2 + r, 2 + h);
      ctx.quadraticCurveTo(2, 2 + h, 2, 2 + h - r);
      ctx.lineTo(2, 2 + r);
      ctx.quadraticCurveTo(2, 2, 2 + r, 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.font = "bold 24px 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
      ctx.fillStyle = "#f8fafc";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);

      const tex = new THREE.CanvasTexture(canvas);
      tex.encoding = THREE.sRGBEncoding;
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.set((canvas.width / 11.5) * scale, (canvas.height / 11.5) * scale, 1);
      sprite.renderOrder = 20;
      return sprite;
    }

    buildBuildings() {
      const labeledNames = new Set();

      DATA.buildings.forEach((b) => {
        const pts = b.polygon;
        if (!pts || pts.length < 3) return;

        const shape = new THREE.Shape();
        shape.moveTo(pts[0][0], -pts[0][1]);
        for (let i = 1; i < pts.length; i++) {
          shape.lineTo(pts[i][0], -pts[i][1]);
        }
        shape.closePath();

        // Support real interior courtyard holes from 1/1000 DWG HATCH (93110h)
        if (Array.isArray(b.holes) && b.holes.length > 0) {
          b.holes.forEach((hPts) => {
            if (!hPts || hPts.length < 3) return;
            const holePath = new THREE.Path();
            holePath.moveTo(hPts[0][0], -hPts[0][1]);
            for (let i = 1; i < hPts.length; i++) {
              holePath.lineTo(hPts[i][0], -hPts[i][1]);
            }
            holePath.closePath();
            shape.holes.push(holePath);
          });
        }

        const height = b.height || 16;
        const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
          depth: height,
          bevelEnabled: b.is_campus,
          bevelThickness: 0.35,
          bevelSize: 0.25,
          bevelSegments: 1,
        });
        extrudeGeo.rotateX(-Math.PI / 2);

        // Project exact world-space Google Satellite UVs onto roof cap vertices (materialIndex === 0)
        // Compensate aerial orthophoto relief displacement (building lean) on tall B棟 & R棟 roofs
        let uvDx = 0.0;
        let uvDz = 0.0;
        if ((b.code === "B棟" || b.code === "R棟") && height >= 12) {
          uvDx = height * 0.042;
          uvDz = height * 0.155;
        }
        const posAttr = extrudeGeo.attributes.position;
        const uvAttr = extrudeGeo.attributes.uv;
        if (extrudeGeo.groups && uvAttr) {
          extrudeGeo.groups.forEach((grp) => {
            if (grp.materialIndex === 0) {
              for (let i = grp.start; i < grp.start + grp.count; i++) {
                const vx = posAttr.getX(i) + uvDx;
                const vz = posAttr.getZ(i) + uvDz;
                const u = (vx - (-830.0)) / 2000.0;
                const v = 1.0 - (vz - (-430.0)) / 955.0;
                uvAttr.setXY(i, u, v);
              }
            }
          });
          uvAttr.needsUpdate = true;
        }

        const wallTexDay = this.createWindowTexture(b.color || "#cbd5e1", false, !!b.brick_wall);
        const wallTexNight = this.createWindowTexture(b.color || "#cbd5e1", true, !!b.brick_wall);

        const wallMat = new THREE.MeshStandardMaterial({
          map: wallTexDay,
          roughness: 0.65,
          metalness: 0.08,
        });
        wallMat.userData = { dayTex: wallTexDay, nightTex: wallTexNight };
        this.windowMaterials.push(wallMat);

        const roofMat = new THREE.MeshStandardMaterial({
          color: b.roof_color || "#475569",
          roughness: 0.8,
          metalness: 0.05,
        });

        const mesh = new THREE.Mesh(extrudeGeo, [this.buildingSatEnabled ? this.satRoofMat : roofMat, wallMat]);
        this.buildingMeshEntries.push({
          mesh,
          data: b,
          wallMat,
          colorRoofMat: roofMat,
          colorWallTexDay: wallTexDay,
          colorWallTexNight: wallTexNight,
          satWallTexDay: null,
          satWallTexNight: null,
        });
        const cx = b.centroid[0];
        const cz = b.centroid[1];
        const baseY = this.getTerrainY(cx, cz) - 0.8;
        mesh.position.y = baseY;
        mesh.castShadow = true;
        mesh.receiveShadow = true;

        mesh.userData = {
          kind: "building",
          data: b,
        };

        const targetGroup = b.is_campus ? this.groups.campus : this.groups.context;
        targetGroup.add(mesh);
        this.clickableMeshes.push(mesh);
        this.demAnchoredObjects.push({ obj: mesh, x: cx, z: cz, yOffset: -0.8 });

        // Add real photo front facade panel on A棟 行政大樓 (facing ⑪ 資訊樂園)
        if (b.name === "行政大樓" && pts.length >= 2) {
          const p0 = pts[0]; // [626.3, -139.07] (left when facing front)
          const p1 = pts[1]; // [639.87, -103.64] (right when facing front)
          const dx = p1[0] - p0[0];
          const dz = p1[1] - p0[1];
          const edgeLen = Math.hypot(dx, dz);
          const nx = -dz / edgeLen; // Outward normal toward WSW (⑪ 資訊樂園)
          const nz = dx / edgeLen;
          const midX = (p0[0] + p1[0]) * 0.5 + nx * 0.38;
          const midZ = (p0[1] + p1[1]) * 0.5 + nz * 0.38;

          const adminFrontTex = new THREE.TextureLoader().load("assets/maps/admin_front.jpg");
          adminFrontTex.encoding = THREE.sRGBEncoding;
          adminFrontTex.anisotropy = 16;
          adminFrontTex.minFilter = THREE.LinearMipmapLinearFilter;
          adminFrontTex.magFilter = THREE.LinearFilter;

          const facadeMesh = new THREE.Mesh(
            new THREE.PlaneGeometry(edgeLen + 0.4, height + 0.4),
            new THREE.MeshStandardMaterial({
              map: adminFrontTex,
              color: 0xffffff,
              roughness: 0.95,
              metalness: 0.0,
              polygonOffset: true,
              polygonOffsetFactor: -1,
            })
          );
          facadeMesh.position.set(midX, baseY + height * 0.5 + 0.15, midZ);
          facadeMesh.rotation.y = Math.atan2(nx, nz);
          facadeMesh.userData = { kind: "building", data: b };
          targetGroup.add(facadeMesh);
          this.clickableMeshes.push(facadeMesh);
          this.demAnchoredObjects.push({
            obj: facadeMesh,
            x: cx,
            z: cz,
            yOffset: -0.8 + height * 0.5 + 0.15,
          });
        }

        // Keep 圖書資訊大樓 clean without flashing pink rings

        // Add floating 3D label for named campus buildings (skip generic auxiliary sheds)
        if (b.is_campus && b.code !== "設施" && !labeledNames.has(b.name)) {
          labeledNames.add(b.name);
          const tag = b.name === "圖書資訊大樓" ? "J棟 圖資大樓・B1創夢工場" : (b.code && b.code !== b.name ? `${b.code} ${b.name}` : b.name);
          const border = b.name === "圖書資訊大樓" ? "#fb7185" : b.zone === "east" ? "#38bdf8" : "#34d399";
          const sprite = this.createLabelSprite(tag, "rgba(15,23,42,0.86)", border, 0.95);
          sprite.position.set(cx, baseY + height + 10, cz);
          this.groups.labels.add(sprite);
          this.demAnchoredObjects.push({ obj: sprite, x: cx, z: cz, yOffset: height + 9.2 });
        }
      });
    }

    buildRoadRibbon(points, width, yLift, colorHex, opacity = 1.0) {
      if (points.length < 2) return;
      const positions = [];
      const indices = [];
      let vIdx = 0;

      for (let i = 0; i < points.length - 1; i++) {
        const [x0, z0] = points[i];
        const [x1, z1] = points[i + 1];
        const dx = x1 - x0;
        const dz = z1 - z0;
        const len = Math.hypot(dx, dz);
        if (len < 0.2) continue;
        const nx = (-dz / len) * (width * 0.5);
        const nz = (dx / len) * (width * 0.5);

        const y0 = this.getTerrainY(x0, z0) + yLift;
        const y1 = this.getTerrainY(x1, z1) + yLift;

        positions.push(
          x0 + nx, y0, z0 + nz,
          x0 - nx, y0, z0 - nz,
          x1 + nx, y1, z1 + nz,
          x1 - nx, y1, z1 - nz
        );
        indices.push(vIdx, vIdx + 1, vIdx + 2, vIdx + 1, vIdx + 3, vIdx + 2);
        vIdx += 4;
      }

      if (!positions.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      geo.setIndex(indices);
      geo.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        roughness: 0.88,
        metalness: 0.04,
        side: THREE.DoubleSide,
        transparent: opacity < 1,
        opacity,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      this.groups.roads.add(mesh);
    }

    buildRoadsAndBridge() {
      DATA.roads.forEach((r) => {
        const hw = r.highway;
        if (hw === "proposed") return;

        if (hw === "motorway" || hw === "motorway_link") {
          this.buildRoadRibbon(r.points, 14.5, 0.55, 0x334155);
          this.buildRoadRibbon(r.points, 0.7, 0.65, 0xfbbf24);
        } else if (r.name === "大學橋") {
          // Handled by architectural 3D University Bridge below
        } else if (hw === "primary" || hw === "secondary" || hw === "tertiary" || hw === "residential") {
          this.buildRoadRibbon(r.points, 9.0, 0.42, 0x475569);
        } else if (hw === "service" || hw === "unclassified") {
          this.buildRoadRibbon(r.points, 6.2, 0.36, 0x64748b);
        } else if (hw === "footway" || hw === "path" || hw === "cycleway" || hw === "steps") {
          this.buildRoadRibbon(r.points, 3.2, 0.32, 0xd6c7a9);
        }
      });

      // Architectural 3D University Bridge (大學橋) spanning exact OSM coords [262, 82] -> [150, 108]
      const bStart = new THREE.Vector3(265, this.getTerrainY(265, 81) + 0.5, 81);
      const bEnd = new THREE.Vector3(146, this.getTerrainY(146, 109) + 0.5, 109);
      const bridgeMid = new THREE.Vector3().addVectors(bStart, bEnd).multiplyScalar(0.5);
      const spanLen = bStart.distanceTo(bEnd);
      const angle = Math.atan2(bEnd.z - bStart.z, bEnd.x - bStart.x);

      const bridgeGroup = new THREE.Group();
      bridgeGroup.position.set(bridgeMid.x, Math.max(bStart.y, bEnd.y) + 7.5, bridgeMid.z);
      bridgeGroup.rotation.y = -angle;

      // Main bridge deck structural body
      const deckMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.65 });
      const deck = new THREE.Mesh(new THREE.BoxGeometry(spanLen + 14, 1.4, 14.5), deckMat);
      deck.castShadow = true;
      deck.receiveShadow = true;
      bridgeGroup.add(deck);

      // Project real 4K aerial orthophoto of University Bridge directly onto top deck surface
      const projectBridgeSurfaceUVs = (planeMesh) => {
        bridgeGroup.updateMatrixWorld(true);
        planeMesh.updateMatrixWorld(true);
        const pos = planeMesh.geometry.attributes.position;
        const uv = planeMesh.geometry.attributes.uv;
        const v = new THREE.Vector3();
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(planeMesh.matrixWorld);
          const u = (v.x - (-830.0)) / 2000.0;
          const vv = 1.0 - (v.z - (-430.0)) / 955.0;
          uv.setXY(i, u, vv);
        }
        uv.needsUpdate = true;
      };

      const deckTopGeo = new THREE.PlaneGeometry(spanLen + 14, 14.2, 24, 6);
      deckTopGeo.rotateX(-Math.PI / 2);
      const deckTopMesh = new THREE.Mesh(deckTopGeo, this.bridgeDeckMat);
      deckTopMesh.position.y = 0.74;
      deckTopMesh.receiveShadow = true;
      bridgeGroup.add(deckTopMesh);
      projectBridgeSurfaceUVs(deckTopMesh);

      // Twin iconic white structural arches & suspender cables
      const archMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.3 });
      [-6.8, 6.8].forEach((sideZ) => {
        const curve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(-spanLen * 0.48, 0.6, sideZ),
          new THREE.Vector3(0, 18.5, sideZ),
          new THREE.Vector3(spanLen * 0.48, 0.6, sideZ)
        );
        const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 28, 0.65, 8, false), archMat);
        tube.castShadow = true;
        bridgeGroup.add(tube);

        // Vertical hanger cables
        for (let t = 0.15; t <= 0.85; t += 0.1) {
          const p = curve.getPoint(t);
          const cable = new THREE.Mesh(
            new THREE.CylinderGeometry(0.1, 0.1, p.y - 0.6, 6),
            archMat
          );
          cable.position.set(p.x, (p.y + 0.6) / 2, sideZ);
          bridgeGroup.add(cable);
        }
      });

      // Approach ramps at both ends (also textured with real 4K aerial bridge approach imagery)
      [-1, 1].forEach((dir) => {
        const ramp = new THREE.Mesh(new THREE.BoxGeometry(28, 1.2, 13.5), deckMat);
        ramp.position.set(dir * (spanLen * 0.5 + 16), -3.8, 0);
        ramp.rotation.z = -dir * 0.27;
        bridgeGroup.add(ramp);

        const rampTopGeo = new THREE.PlaneGeometry(28, 13.3, 8, 4);
        rampTopGeo.rotateX(-Math.PI / 2);
        const rampTop = new THREE.Mesh(rampTopGeo, this.bridgeDeckMat);
        rampTop.position.set(dir * (spanLen * 0.5 + 16), -3.14, 0);
        rampTop.rotation.z = -dir * 0.27;
        bridgeGroup.add(rampTop);
        projectBridgeSurfaceUVs(rampTop);
      });

      // Bridge pillars
      [-spanLen * 0.42, spanLen * 0.42].forEach((px) => {
        [-4.5, 4.5].forEach((pz) => {
          const pillar = new THREE.Mesh(
            new THREE.CylinderGeometry(1.1, 1.3, 10, 10),
            new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.8 })
          );
          pillar.position.set(px, -5.2, pz);
          bridgeGroup.add(pillar);
        });
      });

      // Warm bridge lamps
      for (let lx = -spanLen * 0.35; lx <= spanLen * 0.35; lx += 28) {
        const lamp = new THREE.PointLight(0xfde68a, 0, 35);
        lamp.position.set(lx, 5.5, 0);
        bridgeGroup.add(lamp);
        this.nightLights.push(lamp);
      }

      this.groups.roads.add(bridgeGroup);

      // Bridge floating label
      const brLabel = this.createLabelSprite("🌉 大學橋（跨越中山高速公路）", "rgba(14,116,144,0.92)", "#7dd3fc", 1.0);
      brLabel.position.set(bridgeMid.x, bridgeGroup.position.y + 18, bridgeMid.z);
      this.groups.labels.add(brLabel);
    }

    buildWaterAndSports() {
      // 1. 鴴池 (Ecological Lake shown directly from 4K aerial orthophoto) + Full-Span 3D Wooden Bridge
      const pondX = 8.0;
      const pondZ = 238.0;
      const pondY = this.getTerrainY(pondX, pondZ) + 0.48;

      // ① 木棧道 (Curved Wooden Boardwalk following exact aerial photo / OSM 604483113 curve + weathered gray-brown wood color)
      const bwCtrlPts = [
        [46.38, 236.2],
        [30.87, 253.63],
        [24.26, 264.04],
        [6.63, 276.64],
        [-4.52, 283.82],
      ];
      const bwCurve = new THREE.CatmullRomCurve3(
        bwCtrlPts.map(([x, z], idx) => {
          const t = idx / (bwCtrlPts.length - 1);
          const lift = 0.55 + Math.sin(t * Math.PI) * 0.45;
          return new THREE.Vector3(x, this.getTerrainY(x, z) + lift, z);
        })
      );

      const bwGroup = new THREE.Group();
      // Weathered gray-brown driftwood timber colors sampled directly from aerial photo swatch
      const bwWoodMat = new THREE.MeshStandardMaterial({ color: 0x8b877e, roughness: 0.88, metalness: 0.02 });
      const bwRailMat = new THREE.MeshStandardMaterial({ color: 0x6e6a62, roughness: 0.85, metalness: 0.04 });
      const bwPilingMat = new THREE.MeshStandardMaterial({ color: 0x5c5851, roughness: 0.9 });

      const steps = 36;
      const bwWidth = 2.6;
      const leftRailPts = [];
      const rightRailPts = [];

      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const p = bwCurve.getPointAt(t);
        const tan = bwCurve.getTangentAt(t).normalize();
        const right = new THREE.Vector3(-tan.z, 0, tan.x).normalize();

        leftRailPts.push(new THREE.Vector3(p.x - right.x * (bwWidth * 0.46), p.y + 0.95, p.z - right.z * (bwWidth * 0.46)));
        rightRailPts.push(new THREE.Vector3(p.x + right.x * (bwWidth * 0.46), p.y + 0.95, p.z + right.z * (bwWidth * 0.46)));

        if (i < steps) {
          const pNext = bwCurve.getPointAt((i + 1) / steps);
          const mid = new THREE.Vector3().addVectors(p, pNext).multiplyScalar(0.5);
          const segLen = p.distanceTo(pNext);
          const yaw = Math.atan2(pNext.x - p.x, pNext.z - p.z);

          const plank = new THREE.Mesh(new THREE.BoxGeometry(bwWidth, 0.24, segLen + 0.12), bwWoodMat);
          plank.position.copy(mid);
          plank.rotation.y = yaw;
          plank.castShadow = true;
          plank.receiveShadow = true;
          bwGroup.add(plank);
        }

        // Posts & water pilings along curve
        if (i % 3 === 0) {
          [-1, 1].forEach((side) => {
            const ox = right.x * (bwWidth * 0.46) * side;
            const oz = right.z * (bwWidth * 0.46) * side;
            const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.0, 0.16), bwRailMat);
            post.position.set(p.x + ox, p.y + 0.48, p.z + oz);
            bwGroup.add(post);

            const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.4, 6), bwPilingMat);
            piling.position.set(p.x + ox * 0.85, p.y - 0.72, p.z + oz * 0.85);
            bwGroup.add(piling);
          });
        }
      }

      // Continuous curved side handrails
      [leftRailPts, rightRailPts].forEach((pts) => {
        const railCurve = new THREE.CatmullRomCurve3(pts);
        const rail = new THREE.Mesh(new THREE.TubeGeometry(railCurve, 36, 0.08, 6, false), bwRailMat);
        bwGroup.add(rail);
      });

      // Two small viewing bump-out balconies matching the aerial photo
      [0.24, 0.68].forEach((bt, idx) => {
        const bp = bwCurve.getPointAt(bt);
        const btan = bwCurve.getTangentAt(bt).normalize();
        const bright = new THREE.Vector3(-btan.z, 0, btan.x).normalize();
        const side = idx === 0 ? 1 : -1;
        const deckOut = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.24, 3.4), bwWoodMat);
        deckOut.position.set(bp.x + bright.x * 2.0 * side, bp.y, bp.z + bright.z * 2.0 * side);
        deckOut.rotation.y = Math.atan2(btan.x, btan.z);
        deckOut.castShadow = true;
        deckOut.receiveShadow = true;
        bwGroup.add(deckOut);
      });

      this.groups.waterSports.add(bwGroup);

      // 2. Real OSM Sports Courts & Parks — Labels Only (no artificial solid-color blocks covering Google Satellite imagery)
      DATA.leisures.forEach((l) => {
        if (!l.name) return;
        const baseY = this.getTerrainY(l.centroid[0], l.centroid[1]) + 0.38;
        const sp = this.createLabelSprite(l.name, "rgba(15,23,42,0.82)", "#34d399", 0.72);
        sp.position.set(l.centroid[0], baseY + 7, l.centroid[1]);
        this.groups.labels.add(sp);
      });

      // 3. West Campus 400m Standard Athletic Track (shown directly from 4K aerial orthophoto, label only)
      const trackX = -278;
      const trackZ = 205;
      const trackY = this.getTerrainY(trackX, trackZ) + 0.52;

      const trackLabel = this.createLabelSprite("🏃 運動場（標準 400m 田徑場）", "rgba(154,52,18,0.88)", "#fdba74", 0.88);
      trackLabel.position.set(trackX, trackY + 9, trackZ);
      this.groups.labels.add(trackLabel);
    }

    buildWalkingLandmarksAndArt() {
      DATA.walking_landmarks.forEach((lm) => {
        const y = this.getTerrainY(lm.x, lm.z) + 0.4;
        const g = new THREE.Group();
        g.position.set(lm.x, y, lm.z);

        // Build bespoke 3D sculpture matching the Walking Map photos
        if (lm.art_style === "barcode_jungle") {
          const mat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35, metalness: 0.4 });
          for (let i = -8; i <= 8; i++) {
            const w = i % 3 === 0 ? 0.85 : 0.38;
            const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 6.5, 0.35), mat);
            bar.position.set(i * 1.15, 3.25, 0);
            bar.castShadow = true;
            g.add(bar);
          }
        } else if (lm.art_style === "knowledge_puzzle") {
          // Lightweight LOD0 proxy; real 14,864-pt 3DGS/LiDAR point cloud streams lazily on proximity
          const proxyGroup = new THREE.Group();
          const mat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.2 });
          const mainBlock = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.2, 1.4), mat);
          mainBlock.position.y = 1.6;
          const tab = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 1.4, 14), mat);
          tab.rotation.x = Math.PI / 2;
          tab.position.set(2.4, 1.6, 0);
          proxyGroup.add(mainBlock, tab);
          proxyGroup.rotation.y = -Math.PI / 2;
          g.add(proxyGroup);
          this.puzzleAnchor = g;
          this.puzzlePlaceholder = proxyGroup;
          this.puzzleLoaded = false;
          this.puzzleLoading = false;
        } else if (lm.art_style === "first_sprout") {
          // Subtle circular stone pedestal + lightweight LOD0 proxy; real 15,935-pt LAS point cloud streams lazily on proximity
          const pedestal = new THREE.Mesh(
            new THREE.CylinderGeometry(1.35, 1.55, 0.35, 24),
            new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.8 })
          );
          pedestal.position.y = 0.175;
          pedestal.receiveShadow = true;

          const proxy = new THREE.Mesh(
            new THREE.ConeGeometry(1.1, 4.6, 10),
            new THREE.MeshStandardMaterial({ color: 0x14b8a6, roughness: 0.4, metalness: 0.3 })
          );
          proxy.position.y = 2.65;
          g.add(pedestal, proxy);
          this.chuyaAnchor = g;
          this.chuyaPlaceholder = proxy;
          this.chuyaLoaded = false;
          this.chuyaLoading = false;
        } else if (lm.art_style === "red_360") {
          const mat = new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.3, metalness: 0.45 });
          const ring = new THREE.Mesh(new THREE.TorusGeometry(3.4, 0.45, 10, 24, Math.PI * 1.4), mat);
          ring.position.y = 4.2;
          const base = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.7, 4.0, 8), mat);
          base.position.y = 2.0;
          g.add(ring, base);
        } else if (lm.art_style === "tech_monolith") {
          const mat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.25, metalness: 0.7 });
          const pillar = new THREE.Mesh(new THREE.BoxGeometry(2.4, 11.5, 1.4), mat);
          pillar.position.y = 5.75;
          g.add(pillar);
        } else if (lm.art_style === "ripple_stone" || lm.art_style === "info_stone") {
          const mat = new THREE.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.75 });
          const stele = new THREE.Mesh(new THREE.BoxGeometry(3.2, 5.4, 1.4), mat);
          stele.position.y = 2.7;
          g.add(stele);
        } else if (lm.num === 5) {
          // ⑤ 迎曦亭 (Timber pavilion)
          const wood = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.8 });
          const roof = new THREE.Mesh(new THREE.ConeGeometry(7.2, 3.2, 4), wood);
          roof.position.y = 5.6;
          roof.rotation.y = Math.PI / 4;
          g.add(roof);
          [[-3.8, -3.8], [3.8, -3.8], [-3.8, 3.8], [3.8, 3.8]].forEach(([px, pz]) => {
            const col = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 4.4, 8), wood);
            col.position.set(px, 2.2, pz);
            g.add(col);
          });
        } else if (lm.num === 6) {
          // ⑥ 時光噴泉 (Animated fountain)
          const basin = new THREE.Mesh(
            new THREE.CylinderGeometry(6.5, 7.0, 0.9, 24),
            new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.7 })
          );
          basin.position.y = 0.45;
          const water = new THREE.Mesh(
            new THREE.CylinderGeometry(6.0, 6.0, 0.95, 24),
            new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.15, metalness: 0.3 })
          );
          water.position.y = 0.48;
          g.add(basin, water);

          // Fountain droplets
          const count = 90;
          const pPos = new Float32Array(count * 3);
          for (let i = 0; i < count; i++) {
            const a = (i / count) * Math.PI * 2;
            const r = (i % 5) * 0.9;
            pPos[i * 3] = Math.cos(a) * r;
            pPos[i * 3 + 1] = 1.0 + Math.random() * 5.5;
            pPos[i * 3 + 2] = Math.sin(a) * r;
          }
          const pGeo = new THREE.BufferGeometry();
          pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
          const pMat = new THREE.PointsMaterial({ color: 0xe0f2fe, size: 0.7, transparent: true, opacity: 0.9 });
          this.fountainParticles = new THREE.Points(pGeo, pMat);
          g.add(this.fountainParticles);
        } else {
          // Scenic beacon pin
          const pin = new THREE.Mesh(
            new THREE.OctahedronGeometry(2.2, 0),
            new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0x78350f, roughness: 0.3 })
          );
          pin.position.y = 4.2;
          g.add(pin);
        }

        // Clickable invisible hit sphere for easy selection
        const hit = new THREE.Mesh(
          new THREE.SphereGeometry(6.5, 8, 8),
          new THREE.MeshBasicMaterial({ visible: false })
        );
        hit.position.y = 4.5;
        hit.userData = { kind: "landmark", data: lm };
        g.add(hit);
        this.clickableMeshes.push(hit);

        this.groups.art.add(g);
        this.demAnchoredObjects.push({ obj: g, x: lm.x, z: lm.z, yOffset: 0.4 });

        // Compact amber badge label
        const lbl = this.createLabelSprite(lm.name, "rgba(120,53,15,0.88)", "#fbbf24", 0.72);
        lbl.position.set(lm.x, y + 11.5, lm.z);
        this.groups.labels.add(lbl);
        this.demAnchoredObjects.push({ obj: lbl, x: lm.x, z: lm.z, yOffset: 11.9 });
      });
    }

    buildGatesAndPOIs() {
      // 1. Official Parking Lot Labels Only (no solid blue/gray ground polygons covering Google Satellite vegetation)
      DATA.parkings.forEach((pk) => {
        if (!pk.name) return;
        const y = this.getTerrainY(pk.centroid[0], pk.centroid[1]) + 0.35;
        const isP6 = pk.name === "第六停車場";
        const text = isP6 ? "🅿️ 第六停車場（近創夢工場）" : `🅿️ ${pk.name}`;
        const sp = this.createLabelSprite(text, "rgba(30,58,138,0.88)", "#60a5fa", 0.72);
        sp.position.set(pk.centroid[0], y + 8.5, pk.centroid[1]);
        this.groups.poi.add(sp);
      });

      // 2. Campus Main Gates (大學路大門 & 卓越路大門)
      DATA.gates.forEach((gt) => {
        if (gt.id === "bridge_univ") return;
        const y = this.getTerrainY(gt.x, gt.z) + 0.4;
        const g = new THREE.Group();
        g.position.set(gt.x, y, gt.z);

        const pillarMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.5 });
        const topMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4 });
        const leftP = new THREE.Mesh(new THREE.BoxGeometry(2.2, 8.5, 2.2), pillarMat);
        leftP.position.set(-8, 4.25, 0);
        const rightP = new THREE.Mesh(new THREE.BoxGeometry(2.2, 8.5, 2.2), pillarMat);
        rightP.position.set(8, 4.25, 0);
        const beam = new THREE.Mesh(new THREE.BoxGeometry(19, 2.0, 2.6), topMat);
        beam.position.set(0, 8.5, 0);
        g.add(leftP, rightP, beam);

        const hit = new THREE.Mesh(new THREE.BoxGeometry(20, 10, 6), new THREE.MeshBasicMaterial({ visible: false }));
        hit.position.y = 5;
        hit.userData = { kind: "gate", data: gt };
        g.add(hit);
        this.clickableMeshes.push(hit);

        this.groups.poi.add(g);
        this.demAnchoredObjects.push({ obj: g, x: gt.x, z: gt.z, yOffset: 0.4 });

        const sp = this.createLabelSprite(`🏛️ ${gt.name}`, "rgba(2,132,199,0.92)", "#bae6fd", 0.85);
        sp.position.set(gt.x, y + 14.5, gt.z);
        this.groups.labels.add(sp);
      });

      // 3. YouBike 2.0 & Bus Stops (Real OSM / PTX Open Data)
      DATA.pois.forEach((poi) => {
        const isBike = poi.tags && poi.tags.amenity === "bicycle_rental";
        const isBus = poi.tags && poi.tags.highway === "bus_stop";
        if (!isBike && !isBus) return;

        const y = this.getTerrainY(poi.x, poi.z) + 0.4;
        const marker = new THREE.Mesh(
          new THREE.CylinderGeometry(1.8, 1.8, 4.5, 12),
          new THREE.MeshStandardMaterial({
            color: isBike ? 0xfacc15 : 0x38bdf8,
            emissive: isBike ? 0x713f12 : 0x0c4a6e,
            roughness: 0.35,
          })
        );
        marker.position.set(poi.x, y + 2.25, poi.z);
        this.groups.poi.add(marker);
        this.demAnchoredObjects.push({ obj: marker, x: poi.x, z: poi.z, yOffset: 2.65 });

        const icon = isBike ? "🚲 YouBike" : "🚌 公車站";
        const sp = this.createLabelSprite(`${icon} ${poi.name}`, "rgba(15,23,42,0.82)", isBike ? "#facc15" : "#38bdf8", 0.62);
        sp.position.set(poi.x, y + 8.5, poi.z);
        this.groups.poi.add(sp);
      });
    }

    /** Render 4,742 real Meta/WRI Global Canopy Height v2 2026 trees via 2-draw-call THREE.InstancedMesh */
    buildTrees() {
      const tpx = window.NKUST_TPX_DATA;
      if (!tpx || !Array.isArray(tpx.trees) || !tpx.trees.length) return;
      const trees = tpx.trees;
      const count = trees.length;

      const trunkGeo = new THREE.CylinderGeometry(0.28, 0.42, 1.0, 5);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.92 });
      const crownGeo = new THREE.DodecahedronGeometry(1.0, 1);
      const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.02 });

      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
      const crownMesh = new THREE.InstancedMesh(crownGeo, crownMat, count);

      const dummy = new THREE.Object3D();
      const color = new THREE.Color();
      const palette = [0x2d6a4f, 0x3b7a57, 0x40916c, 0x4d7c4f, 0x386641];
      const heightByClass = [5.2, 5.2, 7.6, 10.4, 12.8];

      for (let i = 0; i < count; i++) {
        const [x, z, cls] = trees[i];
        const y = this.getTerrainY(x, z);
        const h = heightByClass[cls] || 7.2;
        const trunkH = h * 0.42;
        const crownR = h * 0.34;

        // Trunk instance
        dummy.position.set(x, y + trunkH * 0.5, z);
        dummy.rotation.set(0, (i * 1.618) % (Math.PI * 2), 0);
        dummy.scale.set(1, trunkH, 1);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(i, dummy.matrix);

        // Crown instance
        dummy.position.set(x, y + trunkH + crownR * 0.72, z);
        dummy.scale.set(crownR * 1.08, crownR * 0.92, crownR * 1.08);
        dummy.updateMatrix();
        crownMesh.setMatrixAt(i, dummy.matrix);

        color.setHex(palette[i % palette.length]);
        crownMesh.setColorAt(i, color);
      }

      trunkMesh.instanceMatrix.needsUpdate = true;
      crownMesh.instanceMatrix.needsUpdate = true;
      if (crownMesh.instanceColor) crownMesh.instanceColor.needsUpdate = true;
      this.groups.trees.add(trunkMesh, crownMesh);
    }

    /** Render official Taiwan MOI 20m DTM 2024 (地政司 Taiwan DTM 2024, TWVD2001) 3D contour lines */
    buildContours() {
      const tpx = window.NKUST_TPX_DATA;
      if (!tpx || !Array.isArray(tpx.contours) || !tpx.contours.length) return;
      const positions = [];
      tpx.contours.forEach((c) => {
        const pts = c.pts || [];
        for (let i = 0; i < pts.length - 1; i++) {
          const [x0, z0] = pts[i];
          const [x1, z1] = pts[i + 1];
          positions.push(
            x0, this.getTerrainY(x0, z0) + 0.85, z0,
            x1, this.getTerrainY(x1, z1) + 0.85, z1
          );
        }
      });
      if (!positions.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      const mat = new THREE.LineBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.78 });
      this.groups.contours.add(new THREE.LineSegments(geo, mat));
      this.groups.contours.visible = false; // Toggleable in GIS Layers tab
    }

    buildHighwayTraffic() {
      // Stitch exact real OSM motorway ways for Southbound (west) & Northbound (east) carriageways
      const wayById = {};
      DATA.roads.forEach((r) => {
        if (r.highway === "motorway") wayById[r.osm_id] = r.points;
      });

      const chainWays = (ids) => {
        const pts = [];
        ids.forEach((id) => {
          const arr = wayById[id];
          if (!arr) return;
          arr.forEach((p, idx) => {
            if (pts.length > 0 && idx === 0) {
              const last = pts[pts.length - 1];
              if (Math.hypot(last[0] - p[0], last[1] - p[1]) < 1.0) return;
            }
            pts.push(p);
          });
        });
        return pts;
      };

      const southPts = chainWays([104822995, 131904668, 294715693, 294715695]);
      const northPts = chainWays([294715688, 294715696, 294715694, 131904767]);
      if (southPts.length < 2 || northPts.length < 2) return;

      const toCurve = (pts) =>
        new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)));

      this.highwayCurves = {
        south: toCurve(southPts),
        north: toCurve(northPts),
      };

      const carColors = [0xf8fafc, 0xef4444, 0x3b82f6, 0xfbbf24, 0x10b981, 0xe2e8f0];

      for (let i = 0; i < 20; i++) {
        const northbound = i % 2 === 0;
        const laneShift = (i % 4 < 2 ? -2.4 : 2.4); // Inner / outer lane within carriageway
        const car = new THREE.Group();
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(2.2, 1.35, 4.6),
          new THREE.MeshStandardMaterial({ color: carColors[i % carColors.length], roughness: 0.4, metalness: 0.3 })
        );
        body.position.y = 0.8;
        car.add(body);

        const headL = new THREE.Mesh(
          new THREE.BoxGeometry(1.7, 0.35, 0.2),
          new THREE.MeshBasicMaterial({ color: 0xfef08a })
        );
        headL.position.set(0, 0.7, 2.35);
        car.add(headL);

        const tailL = new THREE.Mesh(
          new THREE.BoxGeometry(1.7, 0.35, 0.2),
          new THREE.MeshBasicMaterial({ color: 0xef4444 })
        );
        tailL.position.set(0, 0.7, -2.35);
        car.add(tailL);

        this.groups.traffic.add(car);
        this.animatedCars.push({
          mesh: car,
          curve: northbound ? this.highwayCurves.north : this.highwayCurves.south,
          t: (i / 20 + Math.random() * 0.04) % 1,
          speed: 0.042 + Math.random() * 0.022,
          laneShift,
        });
      }
    }

    updateAnimations(dt, elapsed) {
      // 1. Highway traffic strictly following real OSM motorway curves
      if (this.groups.traffic.visible && this.animatedCars.length) {
        this.animatedCars.forEach((c) => {
          c.t = (c.t + c.speed * dt) % 1;
          const pt = c.curve.getPointAt(c.t);
          const tan = c.curve.getTangentAt(c.t);
          // Perpendicular right vector in XZ plane
          const rx = -tan.z;
          const rz = tan.x;
          const x = pt.x + rx * c.laneShift;
          const z = pt.z + rz * c.laneShift;
          const y = this.getTerrainY(x, z) + 0.65;
          c.mesh.position.set(x, y, z);
          c.mesh.rotation.y = Math.atan2(tan.x, tan.z);
        });
      }

      // 2. Time Fountain animation
      if (this.fountainParticles) {
        const pos = this.fountainParticles.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          let py = pos.getY(i) + dt * 4.5;
          if (py > 6.8) py = 1.0;
          pos.setY(i, py);
        }
        pos.needsUpdate = true;
      }

      // 3. Maker Lab beacon pulse
      if (this.makerRing) {
        const s = 1 + Math.sin(elapsed * 3.0) * 0.09;
        this.makerRing.scale.set(s, s, 1);
      }
    }

    setNightTextures(isNight) {
      this.isNightMode = isNight;
      this.windowMaterials.forEach((m) => {
        m.map = isNight ? m.userData.nightTex : m.userData.dayTex;
        m.emissive = new THREE.Color(isNight ? 0x332211 : 0x000000);
        m.needsUpdate = true;
      });
      this.nightLights.forEach((l) => {
        l.intensity = isNight ? 1.8 : 0;
      });
    }
  }

  window.CampusSceneBuilder = CampusSceneBuilder;
})();
