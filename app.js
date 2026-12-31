/* Three.js 3D Warring States Sa Bàn + Real SRTM Elevation + Historical Polity GeoJSONs */
(function () {
  "use strict";

  var THREE = window.THREE;
  var TERRAIN = window.QCT_TERRAIN;
  var POLITIES = window.QCT_POLITIES_GEO;
  var GEO = window.QCT_GEO;
  var STATES = window.QCT_STATES;
  var ERAS = window.QCT_BORDER_ERAS;
  var PLACES = window.QCT_PLACES;

  var FLAG_STORAGE_KEY = "qct_manual_flags_v2";
  var FLAG_FACTIONS = ["qin", "wei", "qi", "chu", "zhao", "han", "yan", "yue", "other"];
  var OTHER_FACTION = { id: "other", name: "Khác", hanzi: "軍", route: "#2b2219", fill: "#d8cfc0" };

  function getFactionMeta(fid) {
    if (fid === "other") return OTHER_FACTION;
    return STATES[fid] || OTHER_FACTION;
  }

  var placeById = {};
  PLACES.forEach(function (p) { placeById[p.id] = p; });

  function sanitizeArrow(ar) {
    if (!ar || typeof ar !== "object") return null;
    var toLat = Number(ar.toLat);
    var toLon = Number(ar.toLon);
    if (!isFinite(toLat) || !isFinite(toLon)) return null;
    var curve = Number(ar.curve);
    if (!isFinite(curve)) curve = 0;
    curve = Math.max(-100, Math.min(100, Math.round(curve)));
    return { toLat: toLat, toLon: toLon, curve: curve };
  }

  function loadFlags() {
    try {
      var raw = localStorage.getItem(FLAG_STORAGE_KEY);
      if (!raw) return [];
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      var clean = [];
      for (var i = 0; i < arr.length; i++) {
        var f = arr[i];
        if (!f || !isFinite(Number(f.lat)) || !isFinite(Number(f.lon))) continue;
        clean.push({
          id: String(f.id || ("f_" + Date.now() + "_" + i)),
          faction: FLAG_FACTIONS.indexOf(f.faction) !== -1 ? f.faction : "qin",
          label: String(f.label || "Cờ quân"),
          lat: Number(f.lat),
          lon: Number(f.lon),
          placeId: f.placeId || null,
          arrow: sanitizeArrow(f.arrow)
        });
      }
      return clean;
    } catch (e) {
      return [];
    }
  }

  function saveFlags() {
    try {
      localStorage.setItem(FLAG_STORAGE_KEY, JSON.stringify(state.flags));
    } catch (e) {
      // ignore storage errors
    }
  }

  var state = {
    eraIdx: 0,
    hoveredStateId: null,
    hoveredRiverId: null,
    hoveredLakeId: null,
    hoveredWallId: null,
    hoveredArrowFlagId: null,
    selectedStateId: null,
    selectedPlaceId: null,
    selectedFlagId: null,
    flagMode: false,
    aimingFlagId: null,
    aimPreviewLatLon: null,
    draggingArrowFlagId: null,
    flagFaction: "qin",
    flags: loadFlags(),
    is3DAngle: true,
    layers: {
      hypsometric: false,
      borders: true,
      stateLabels: true,
      places: true,
      walls: true,
      roads: true,
      rivers: true,
      flags: true,
      modernNames: false
    },
    legendCollapsed: false
  };

  // World coordinate mapping (centered at 0,0 in XZ)
  var WORLD_W = 118;
  var WORLD_D = 94;
  var TEX_W = 2048;
  var TEX_H = 1632;

  function lonLatToWorld(lat, lon) {
    var u = (lon - TERRAIN.lonMin) / (TERRAIN.lonMax - TERRAIN.lonMin);
    var v = (TERRAIN.latMax - lat) / (TERRAIN.latMax - TERRAIN.latMin);
    return [(u - 0.5) * WORLD_W, (v - 0.5) * WORLD_D];
  }

  function worldToLonLat(x, z) {
    var u = x / WORLD_W + 0.5;
    var v = z / WORLD_D + 0.5;
    var lon = TERRAIN.lonMin + u * (TERRAIN.lonMax - TERRAIN.lonMin);
    var lat = TERRAIN.latMax - v * (TERRAIN.latMax - TERRAIN.latMin);
    return [lat, lon];
  }

  function lonLatToTex(lon, lat) {
    var u = (lon - TERRAIN.lonMin) / (TERRAIN.lonMax - TERRAIN.lonMin);
    var v = (TERRAIN.latMax - lat) / (TERRAIN.latMax - TERRAIN.latMin);
    return [u * TEX_W, v * TEX_H];
  }

  var landElev = TERRAIN.elev;

  function sampleElevMeters(lat, lon) {
    var u = Math.max(0, Math.min(1, (lon - TERRAIN.lonMin) / (TERRAIN.lonMax - TERRAIN.lonMin)));
    var v = Math.max(0, Math.min(1, (TERRAIN.latMax - lat) / (TERRAIN.latMax - TERRAIN.latMin)));
    var fc = u * (TERRAIN.cols - 1);
    var fr = v * (TERRAIN.rows - 1);
    var c0 = Math.floor(fc), c1 = Math.min(TERRAIN.cols - 1, c0 + 1);
    var r0 = Math.floor(fr), r1 = Math.min(TERRAIN.rows - 1, r0 + 1);
    var tc = fc - c0, tr = fr - r0;
    var e00 = landElev[r0 * TERRAIN.cols + c0];
    var e10 = landElev[r0 * TERRAIN.cols + c1];
    var e01 = landElev[r1 * TERRAIN.cols + c0];
    var e11 = landElev[r1 * TERRAIN.cols + c1];
    return (e00 * (1 - tc) + e10 * tc) * (1 - tr) + (e01 * (1 - tc) + e11 * tc) * tr;
  }

  function metersToWorldY(m) {
    if (m <= 2) return -0.35; // submerged seafloor under water plane
    return 0.16 + Math.pow(Math.min(m, 5400) / 5400, 0.72) * 7.6;
  }

  function getTerrainY(lat, lon) {
    return metersToWorldY(sampleElevMeters(lat, lon));
  }

  // Geometry point-in-polygon for real historical GeoJSON Polygons / MultiPolygons
  function pointInRing(lon, lat, ring) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = ring[i][0], yi = ring[i][1];
      var xj = ring[j][0], yj = ring[j][1];
      if (((yi > lat) !== (yj > lat)) && (lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)) {
        inside = !inside;
      }
    }
    return inside;
  }

  function pointInPolygon(lon, lat, polyCoords) {
    if (!polyCoords || !polyCoords.length) return false;
    if (!pointInRing(lon, lat, polyCoords[0])) return false;
    for (var h = 1; h < polyCoords.length; h++) {
      if (pointInRing(lon, lat, polyCoords[h])) return false;
    }
    return true;
  }

  function pointInGeom(lon, lat, geom) {
    if (!geom) return false;
    if (geom.type === "Polygon") return pointInPolygon(lon, lat, geom.coordinates);
    if (geom.type === "MultiPolygon") {
      for (var i = 0; i < geom.coordinates.length; i++) {
        if (pointInPolygon(lon, lat, geom.coordinates[i])) return true;
      }
    }
    return false;
  }

  // Clamp low-lying alluvial plains inside historical states (e.g. Yangtze Delta / Việt / Sở marshes)
  // above sea level so SRTM 0–2m pixels never punch ocean-blue holes through inland territory.
  (function buildHoleFreeLandElev() {
    var arr = new Float32Array(TERRAIN.elev.length);
    var unionGeoms = [];
    Object.keys(POLITIES.snapshots).forEach(function (sk) {
      var snap = POLITIES.snapshots[sk];
      if (!snap) return;
      Object.keys(snap).forEach(function (sid) {
        if (snap[sid] && snap[sid].geometry) unionGeoms.push(snap[sid].geometry);
      });
    });
    for (var r = 0; r < TERRAIN.rows; r++) {
      var lat = TERRAIN.latMax - (r / (TERRAIN.rows - 1)) * (TERRAIN.latMax - TERRAIN.latMin);
      for (var c = 0; c < TERRAIN.cols; c++) {
        var idx = r * TERRAIN.cols + c;
        var m = TERRAIN.elev[idx];
        if (m <= 2) {
          var lon = TERRAIN.lonMin + (c / (TERRAIN.cols - 1)) * (TERRAIN.lonMax - TERRAIN.lonMin);
          for (var g = 0; g < unionGeoms.length; g++) {
            if (pointInGeom(lon, lat, unionGeoms[g])) {
              m = 8;
              break;
            }
          }
        }
        arr[idx] = m;
      }
    }
    landElev = arr;
  })();

  // Compute which state owns (lat, lon) in the active historical snapshot
  function findStateAt(lat, lon, era) {
    var snap = POLITIES.snapshots[era.snapshot];
    if (!snap) return null;
    // Check smaller states first so Zhou/Lu/Zhongshan/Song/Yue aren't shadowed if any overlap
    var order = ["zhou", "zhongshan", "lu", "song", "han", "wei", "yue", "ba", "shu", "yiqu", "zhao", "yan", "qi", "qin", "chu"];
    for (var i = 0; i < order.length; i++) {
      var sid = order[i];
      if (snap[sid] && pointInGeom(lon, lat, snap[sid].geometry)) {
        return sid;
      }
    }
    return null;
  }

  // Precompute Chaikin-smoothed river paths so rendering & pointer hover hit-testing match exactly
  var SMOOTH_RIVERS = (GEO.rivers || []).map(function (rv) {
    return {
      id: rv.id,
      name: rv.name,
      width: rv.width || 1.4,
      points: GEO.chaikinOpen(rv.points, 2)
    };
  });

  function distToSegmentDeg(lat, lon, aLat, aLon, bLat, bLon) {
    var cosLat = 0.82;
    var dx = (lon - aLon) * cosLat;
    var dy = lat - aLat;
    var sx = (bLon - aLon) * cosLat;
    var sy = bLat - aLat;
    var lenSq = sx * sx + sy * sy;
    var t = lenSq > 1e-9 ? Math.max(0, Math.min(1, (dx * sx + dy * sy) / lenSq)) : 0;
    return Math.hypot(dx - t * sx, dy - t * sy);
  }

  function findRiverAt(lat, lon, hitRadiusDeg) {
    var bestRiver = null;
    var bestDist = Infinity;
    for (var i = 0; i < SMOOTH_RIVERS.length; i++) {
      var rv = SMOOTH_RIVERS[i];
      var pts = rv.points;
      var effRadius = hitRadiusDeg * (rv.width >= 2.5 ? 1.28 : 1.0);
      for (var j = 0; j < pts.length - 1; j++) {
        var d = distToSegmentDeg(lat, lon, pts[j][0], pts[j][1], pts[j + 1][0], pts[j + 1][1]);
        if (d <= effRadius && d < bestDist) {
          bestDist = d;
          bestRiver = rv;
        }
      }
    }
    return bestRiver;
  }

  function chaikinClosed(pts, iters) {
    var cur = pts.slice();
    for (var k = 0; k < (iters || 2); k++) {
      var next = [];
      for (var i = 0; i < cur.length; i++) {
        var a = cur[i];
        var b = cur[(i + 1) % cur.length];
        next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
        next.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
      }
      cur = next;
    }
    return cur;
  }

  var SMOOTH_LAKES = (GEO.lakes || []).map(function (lk) {
    var smooth = chaikinClosed(lk.points, 2);
    return {
      id: lk.id,
      name: lk.name,
      hanzi: lk.hanzi || "",
      modern: lk.modern || "",
      labelAt: lk.labelAt,
      points: smooth,
      ringLonLat: smooth.map(function (p) { return [p[1], p[0]]; })
    };
  });

  function findLakeAt(lat, lon) {
    for (var i = 0; i < SMOOTH_LAKES.length; i++) {
      if (pointInRing(lon, lat, SMOOTH_LAKES[i].ringLonLat)) return SMOOTH_LAKES[i];
    }
    return null;
  }

  var SMOOTH_ROADS = (GEO.roads || []).map(function (rd) {
    return GEO.chaikinOpen(rd.points, 2);
  });

  var SMOOTH_WALLS = (GEO.walls || []).map(function (wl) {
    return {
      id: wl.id,
      name: wl.name,
      hanzi: wl.hanzi || "",
      stateId: wl.stateId || "",
      blocks: wl.blocks || "",
      labelAt: wl.labelAt,
      points: GEO.chaikinOpen(wl.points, 2)
    };
  });

  function findWallAt(lat, lon, hitRadiusDeg) {
    var bestWall = null;
    var bestDist = Infinity;
    for (var i = 0; i < SMOOTH_WALLS.length; i++) {
      var wl = SMOOTH_WALLS[i];
      var pts = wl.points;
      for (var j = 0; j < pts.length - 1; j++) {
        var d = distToSegmentDeg(lat, lon, pts[j][0], pts[j][1], pts[j + 1][0], pts[j + 1][1]);
        if (d <= hitRadiusDeg && d < bestDist) {
          bestDist = d;
          bestWall = wl;
        }
      }
    }
    return bestWall;
  }

  // Compute neighbor states dynamically by probing slightly outward from each state's polygon vertices
  var neighborCache = {};
  function getNeighborsForSnap(stateId, snapKey) {
    var cacheKey = snapKey + ":" + stateId;
    if (neighborCache[cacheKey]) return neighborCache[cacheKey];
    var snap = POLITIES.snapshots[snapKey];
    var target = snap && snap[stateId];
    if (!target) return [];

    var nbrs = {};
    var offsets = [[0.18, 0], [-0.18, 0], [0, 0.18], [0, -0.18]];
    function checkRing(ring) {
      var step = Math.max(1, Math.floor(ring.length / 80));
      for (var i = 0; i < ring.length; i += step) {
        var lon = ring[i][0], lat = ring[i][1];
        if (lon < TERRAIN.lonMin || lon > TERRAIN.lonMax || lat < TERRAIN.latMin || lat > TERRAIN.latMax) continue;
        for (var d = 0; d < offsets.length; d++) {
          var pLon = lon + offsets[d][0];
          var pLat = lat + offsets[d][1];
          for (var otherId in snap) {
            if (otherId === stateId) continue;
            if (pointInGeom(pLon, pLat, snap[otherId].geometry)) {
              nbrs[otherId] = true;
            }
          }
        }
      }
    }
    var g = target.geometry;
    if (g.type === "Polygon") checkRing(g.coordinates[0]);
    else if (g.type === "MultiPolygon") g.coordinates.forEach(function (p) { checkRing(p[0]); });

    var list = Object.keys(nbrs);
    neighborCache[cacheKey] = list;
    return list;
  }

  // DOM refs
  var mapContainer = document.getElementById("map-container");
  var canvasEl = document.getElementById("three-canvas");
  var labelsOverlay = document.getElementById("labels-overlay");
  var sidebar = document.getElementById("sidebar");
  var sidebarBackdrop = document.getElementById("sidebar-backdrop");
  var mobileEraPill = document.getElementById("mobile-era-pill");
  var activeBadge = document.getElementById("active-badge");
  var eraList = document.getElementById("era-list");
  var eraNoteBox = document.getElementById("era-note-box");
  var btnPrevEra = document.getElementById("btn-prev-era");
  var btnNextEra = document.getElementById("btn-next-era");
  var btnFitEra = document.getElementById("btn-fit-era");

  var btnFlagMode = document.getElementById("btn-flag-mode");
  var btnSidebarFlag = document.getElementById("btn-sidebar-flag");
  var factionPicker = document.getElementById("faction-picker");
  var flagLabelInput = document.getElementById("flag-label-input");
  var flagList = document.getElementById("flag-list");
  var flagCount = document.getElementById("flag-count");
  var btnClearFlags = document.getElementById("btn-clear-flags");

  var modeBanner = document.getElementById("mode-banner");
  var modeBannerText = document.getElementById("mode-banner-text");
  var modeBannerClose = document.getElementById("mode-banner-close");
  var btnLayers = document.getElementById("btn-layers");
  var layersPopover = document.getElementById("layers-popover");
  var btnViewMode = document.getElementById("btn-view-mode");

  var inspector = document.getElementById("inspector");
  var inspKind = document.getElementById("insp-kind");
  var inspTitle = document.getElementById("insp-title");
  var inspSub = document.getElementById("insp-sub");
  var inspBody = document.getElementById("insp-body");
  var searchInput = document.getElementById("search-input");
  var searchClear = document.getElementById("search-clear");
  var searchResults = document.getElementById("search-results");
  var tooltip = document.getElementById("tooltip");
  var compassBtn = document.getElementById("compass-btn");
  var compassDial = document.getElementById("compass-dial");
  var btnHypso = document.getElementById("btn-hypso");
  var hypsoLegend = document.getElementById("hypso-legend");

  // Helpers
  function stripDiacritics(str) {
    return (str || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").trim();
  }

  function escapeHtml(str) {
    return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function getActiveEra() {
    return ERAS[state.eraIdx];
  }

  function isMobileView() {
    return window.innerWidth <= 900;
  }

  function setSidebarOpen(open) {
    sidebar.classList.toggle("collapsed", !open);
    if (sidebarBackdrop) {
      sidebarBackdrop.classList.toggle("hidden", !open || !isMobileView());
    }
    setTimeout(handleResize, 60);
  }

  // === THREE.JS SCENE SETUP ===
  var scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x231b15, 0.0022);

  var camera = new THREE.PerspectiveCamera(42, 1, 0.5, 450);
  camera.position.set(0, 92, 74);

  var renderer = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobileView() ? 1.5 : 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.outputEncoding = THREE.sRGBEncoding;

  var viewW = 1;
  var viewH = 1;
  var dirtyRender = true;
  var lastCamPos = new THREE.Vector3(NaN, NaN, NaN);
  var lastCamTarget = new THREE.Vector3(NaN, NaN, NaN);
  var lastCompassDeg = NaN;

  function requestRender() {
    dirtyRender = true;
  }

  function markShadowDirty() {
    renderer.shadowMap.needsUpdate = true;
    dirtyRender = true;
  }

  var controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 16;
  controls.maxDistance = 185;
  controls.maxPolarAngle = Math.PI * 0.44;
  controls.screenSpacePanning = false;
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE }; // Google Maps style: 1 finger pans, 2 fingers pinch-zoom/rotate; PC mouse unchanged
  controls.target.set(0, 0.5, 4.0);

  // Lighting for warm antique 3D relief
  var hemiLight = new THREE.HemisphereLight(0xfff6e5, 0x4a3b2c, 0.78);
  scene.add(hemiLight);

  var dirLight = new THREE.DirectionalLight(0xfff0d4, 0.95);
  dirLight.position.set(-48, 72, 36);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.width = isMobileView() ? 1024 : 1536;
  dirLight.shadow.mapSize.height = isMobileView() ? 1024 : 1536;
  dirLight.shadow.camera.near = 10;
  dirLight.shadow.camera.far = 200;
  dirLight.shadow.camera.left = -70;
  dirLight.shadow.camera.right = 70;
  dirLight.shadow.camera.top = 60;
  dirLight.shadow.camera.bottom = -60;
  dirLight.shadow.bias = -0.0008;
  scene.add(dirLight);

  var fillLight = new THREE.DirectionalLight(0xbcd4e6, 0.28);
  fillLight.position.set(55, 40, -45);
  scene.add(fillLight);

  // Carved Wooden Sa Bàn Frame around the terrain slab
  var tableGroup = new THREE.Group();
  var plinthGeo = new THREE.BoxGeometry(WORLD_W + 6, 3.2, WORLD_D + 6);
  var woodMat = new THREE.MeshStandardMaterial({ color: 0x2a1d14, roughness: 0.75, metalness: 0.08 });
  var plinth = new THREE.Mesh(plinthGeo, woodMat);
  plinth.position.y = -2.0;
  plinth.receiveShadow = true;
  tableGroup.add(plinth);

  // Subtle brass inner trim around map edge
  var trimGeo = new THREE.BoxGeometry(WORLD_W + 1.1, 0.55, WORLD_D + 1.1);
  var brassMat = new THREE.MeshStandardMaterial({ color: 0x9b7938, roughness: 0.45, metalness: 0.45 });
  var trim = new THREE.Mesh(trimGeo, brassMat);
  trim.position.y = -0.4;
  tableGroup.add(trim);
  scene.add(tableGroup);

  // 3D Ocean plane at y = 0
  var oceanGeo = new THREE.PlaneGeometry(WORLD_W, WORLD_D);
  oceanGeo.rotateX(-Math.PI / 2);
  var oceanMat = new THREE.MeshStandardMaterial({
    color: 0x628fa3,
    roughness: 0.25,
    metalness: 0.12,
    transparent: true,
    opacity: 0.86
  });
  var oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.position.y = 0.0;
  oceanMesh.receiveShadow = true;
  scene.add(oceanMesh);

  // 3D Displaced Relief Terrain Mesh
  var terrainGeo = new THREE.PlaneGeometry(WORLD_W, WORLD_D, TERRAIN.cols - 1, TERRAIN.rows - 1);
  terrainGeo.rotateX(-Math.PI / 2);
  var posAttr = terrainGeo.attributes.position;
  for (var i = 0; i < posAttr.count; i++) {
    var r = Math.floor(i / TERRAIN.cols);
    var c = i % TERRAIN.cols;
    var meters = landElev[r * TERRAIN.cols + c];
    posAttr.setY(i, metersToWorldY(meters));
  }
  terrainGeo.computeVertexNormals();

  // Dynamic 2048x1632 texture draped onto 3D terrain (two-layer cache: static base + hover overlay)
  var staticCanvas = document.createElement("canvas");
  staticCanvas.width = TEX_W;
  staticCanvas.height = TEX_H;
  var staticCtx = staticCanvas.getContext("2d");

  var texCanvas = document.createElement("canvas");
  texCanvas.width = TEX_W;
  texCanvas.height = TEX_H;
  var texCtx = texCanvas.getContext("2d");

  // Pre-render parchment base AND green-to-red hypsometric elevation base once
  var baseCanvas = document.createElement("canvas");
  baseCanvas.width = TEX_W;
  baseCanvas.height = TEX_H;
  var baseCtx = baseCanvas.getContext("2d");

  var hypsoCanvas = document.createElement("canvas");
  hypsoCanvas.width = TEX_W;
  hypsoCanvas.height = TEX_H;
  var hypsoCtx = hypsoCanvas.getContext("2d");

  // Land mask (elevation > 2m or inside a state polygon) used to clip state
  // fills to the real coastline, so coastal states reach the shore instead of
  // leaving an unpainted parchment strip where the historical polygon
  // coastline sits inland of the terrain coastline (e.g. Yue).
  var landMaskCanvas = document.createElement("canvas");
  landMaskCanvas.width = TEX_W;
  landMaskCanvas.height = TEX_H;
  var landMaskCtx = landMaskCanvas.getContext("2d");
  var stateLayerCanvas = document.createElement("canvas");
  stateLayerCanvas.width = TEX_W;
  stateLayerCanvas.height = TEX_H;
  var stateLayerCtx = stateLayerCanvas.getContext("2d");

  function lerpRgb(c1, c2, t) {
    var k = Math.max(0, Math.min(1, t));
    return [
      Math.round(c1[0] + (c2[0] - c1[0]) * k),
      Math.round(c1[1] + (c2[1] - c1[1]) * k),
      Math.round(c1[2] + (c2[2] - c1[2]) * k)
    ];
  }

  function hypsometricColor(m) {
    if (m <= 2) return [92, 136, 160];
    if (m < 180) return lerpRgb([74, 152, 90], [132, 186, 98], m / 180);
    if (m < 650) return lerpRgb([132, 186, 98], [232, 206, 86], (m - 180) / 470);
    if (m < 1500) return lerpRgb([232, 206, 86], [226, 126, 52], (m - 650) / 850);
    if (m < 2800) return lerpRgb([226, 126, 52], [194, 48, 38], (m - 1500) / 1300);
    return lerpRgb([194, 48, 38], [142, 24, 24], (m - 2800) / 2000);
  }

  var unionGeomsBase = [];
  Object.keys(POLITIES.snapshots).forEach(function (sk) {
    var snap = POLITIES.snapshots[sk];
    if (!snap) return;
    Object.keys(snap).forEach(function (sid) {
      if (snap[sid] && snap[sid].geometry) unionGeomsBase.push(snap[sid].geometry);
    });
  });

  function buildPhysicalBaseCanvas() {
    var imgW = 360, imgH = 270;
    var smallP = document.createElement("canvas");
    smallP.width = imgW; smallP.height = imgH;
    var sctxP = smallP.getContext("2d");
    var imgP = sctxP.createImageData(imgW, imgH);
    var dP = imgP.data;

    var smallH = document.createElement("canvas");
    smallH.width = imgW; smallH.height = imgH;
    var sctxH = smallH.getContext("2d");
    var imgHgt = sctxH.createImageData(imgW, imgH);
    var dH = imgHgt.data;
    var smallM = document.createElement("canvas");
    smallM.width = imgW; smallM.height = imgH;
    var sctxM = smallM.getContext("2d");
    var imgM = sctxM.createImageData(imgW, imgH);
    var dM = imgM.data;

    for (var py = 0; py < imgH; py++) {
      var lat = TERRAIN.latMax - (py / (imgH - 1)) * (TERRAIN.latMax - TERRAIN.latMin);
      for (var px = 0; px < imgW; px++) {
        var lon = TERRAIN.lonMin + (px / (imgW - 1)) * (TERRAIN.lonMax - TERRAIN.lonMin);
        var m = sampleElevMeters(lat, lon);
        // Coastal lowland inside a state polygon must not render as sea-blue:
        // interpolation can dip to <=2m between clamped grid points along the shore.
        if (m <= 2) {
          for (var g = 0; g < unionGeomsBase.length; g++) {
            if (pointInGeom(lon, lat, unionGeomsBase[g])) { m = 8; break; }
          }
        }
        var idx = (py * imgW + px) * 4;
        var R, G, B;
        if (m <= 2) {
          R = 115; G = 152; B = 170;
        } else if (m < 180) {
          var t0 = m / 180;
          R = 237 - t0 * 8; G = 228 - t0 * 11; B = 205 - t0 * 16;
        } else if (m < 750) {
          var t1 = (m - 180) / 570;
          R = 229 - t1 * 18; G = 217 - t1 * 21; B = 189 - t1 * 24;
        } else if (m < 1800) {
          var t2 = (m - 750) / 1050;
          R = 211 - t2 * 16; G = 196 - t2 * 18; B = 165 - t2 * 16;
        } else {
          var t3 = Math.min(1, (m - 1800) / 3000);
          R = 195 + t3 * 24; G = 178 + t3 * 26; B = 149 + t3 * 36;
        }
        dP[idx] = R; dP[idx + 1] = G; dP[idx + 2] = B; dP[idx + 3] = 255;

        var hc = hypsometricColor(m);
        dH[idx] = hc[0]; dH[idx + 1] = hc[1]; dH[idx + 2] = hc[2]; dH[idx + 3] = 255;
        dM[idx] = 255; dM[idx + 1] = 255; dM[idx + 2] = 255;
        dM[idx + 3] = m > 2 ? 255 : 0;
      }
    }
    sctxP.putImageData(imgP, 0, 0);
    baseCtx.imageSmoothingEnabled = true;
    baseCtx.drawImage(smallP, 0, 0, TEX_W, TEX_H);

    sctxH.putImageData(imgHgt, 0, 0);
    hypsoCtx.imageSmoothingEnabled = true;
    hypsoCtx.drawImage(smallH, 0, 0, TEX_W, TEX_H);
    sctxM.putImageData(imgM, 0, 0);
    landMaskCtx.imageSmoothingEnabled = true;
    landMaskCtx.drawImage(smallM, 0, 0, TEX_W, TEX_H);
  }
  buildPhysicalBaseCanvas();

  var terrainTex = new THREE.CanvasTexture(texCanvas);
  terrainTex.encoding = THREE.sRGBEncoding;
  terrainTex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());

  var terrainMat = new THREE.MeshStandardMaterial({
    map: terrainTex,
    roughness: 0.88,
    metalness: 0.03
  });
  var terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.castShadow = true;
  terrainMesh.receiveShadow = true;
  scene.add(terrainMesh);

  function traceRingOnCtx(ctx, ring) {
    for (var i = 0; i < ring.length; i++) {
      var pt = lonLatToTex(ring[i][0], ring[i][1]);
      if (i === 0) ctx.moveTo(pt[0], pt[1]);
      else ctx.lineTo(pt[0], pt[1]);
    }
    ctx.closePath();
  }

  function traceGeomOnCtx(ctx, geom) {
    ctx.beginPath();
    if (geom.type === "Polygon") {
      geom.coordinates.forEach(function (ring) { traceRingOnCtx(ctx, ring); });
    } else if (geom.type === "MultiPolygon") {
      geom.coordinates.forEach(function (poly) {
        poly.forEach(function (ring) { traceRingOnCtx(ctx, ring); });
      });
    }
  }

  // Two-layer cached terrain texture: heavy static redraw only when era/selection/layers change;
  // fast hover-only composite when mouse hovers over states/rivers/lakes/walls.
  var STATE_DRAW_ORDER = ["chu", "qin", "zhao", "yan", "qi", "wei", "han", "shu", "ba", "yiqu", "yue", "song", "lu", "zhongshan", "zhou"];

  function drawStateShape(ctx, sid, feat, st, isHypso, isSel, isHov) {
    ctx.save();
    traceGeomOnCtx(ctx, feat.geometry);
    ctx.fillStyle = st.fill;
    ctx.globalAlpha = isHypso
      ? (isSel ? 0.42 : (isHov ? 0.24 : 0.16))
      : (isSel ? 0.72 : (isHov ? 0.30 : 0.48));
    ctx.fill("evenodd");

    // Bleed the fill outward so coastal polygons reach the terrain coastline;
    // the land mask clips the bleed back out of the sea.
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = st.fill;
    ctx.lineWidth = 26;
    ctx.stroke();

    // Soft inner border tint
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = st.border;
    ctx.globalAlpha = isSel ? 0.35 : (isHov ? 0.26 : 0.16);
    ctx.lineWidth = isSel ? 7 : 4.5;
    ctx.stroke();

    // Lighter subtle dashed state border
    ctx.setLineDash(isSel ? [12, 6] : [10, 7]);
    ctx.strokeStyle = isSel ? "#781b12" : "#4a3a2b";
    ctx.globalAlpha = isSel ? 0.92 : (isHypso ? 0.72 : (isHov ? 0.75 : 0.56));
    ctx.lineWidth = isSel ? 2.8 : (isHov ? 2.2 : 1.7);
    ctx.stroke();
    ctx.restore();
  }

  function drawLakePath(ctx, lk, isHovLk) {
    var pts = lk.points;
    ctx.save();
    ctx.beginPath();
    for (var i = 0; i < pts.length; i++) {
      var lpt = lonLatToTex(pts[i][1], pts[i][0]);
      if (i === 0) ctx.moveTo(lpt[0], lpt[1]);
      else ctx.lineTo(lpt[0], lpt[1]);
    }
    ctx.closePath();
    ctx.fillStyle = isHovLk ? "rgba(116, 220, 255, 0.72)" : "rgba(62, 150, 184, 0.44)";
    ctx.fill();
    ctx.lineJoin = "round";
    ctx.strokeStyle = isHovLk ? "rgba(142, 232, 255, 0.96)" : "rgba(225, 244, 250, 0.58)";
    ctx.lineWidth = isHovLk ? 7.5 : 4.2;
    ctx.stroke();
    ctx.strokeStyle = isHovLk ? "#0e8ad4" : "#347b9e";
    ctx.lineWidth = isHovLk ? 3.2 : 1.9;
    ctx.stroke();
    ctx.restore();
  }

  function drawRiverPath(ctx, rv, isHovRv) {
    var smooth = rv.points;
    ctx.save();
    ctx.beginPath();
    for (var i = 0; i < smooth.length; i++) {
      var pt = lonLatToTex(smooth[i][1], smooth[i][0]);
      if (i === 0) ctx.moveTo(pt[0], pt[1]);
      else ctx.lineTo(pt[0], pt[1]);
    }
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = isHovRv ? "rgba(128, 226, 255, 0.94)" : "rgba(225, 244, 250, 0.55)";
    ctx.lineWidth = isHovRv ? (rv.width >= 2.5 ? 12.0 : 8.2) : (rv.width >= 2.5 ? 7.2 : 4.2);
    ctx.stroke();
    ctx.strokeStyle = isHovRv ? "#0e8ad4" : "#347b9e";
    ctx.lineWidth = isHovRv ? (rv.width >= 2.5 ? 6.0 : 3.8) : (rv.width >= 2.5 ? 4.4 : 2.4);
    ctx.stroke();
    ctx.restore();
  }

  function drawWallPath(ctx, wl, isHovW) {
    var smooth = wl.points;
    ctx.save();
    ctx.beginPath();
    for (var i = 0; i < smooth.length; i++) {
      var wpt = lonLatToTex(smooth[i][1], smooth[i][0]);
      if (i === 0) ctx.moveTo(wpt[0], wpt[1]);
      else ctx.lineTo(wpt[0], wpt[1]);
    }
    ctx.lineCap = "butt";
    ctx.lineJoin = "round";
    ctx.strokeStyle = isHovW ? "rgba(255, 222, 130, 0.95)" : "rgba(250, 244, 232, 0.85)";
    ctx.lineWidth = isHovW ? 11.5 : 8.2;
    ctx.stroke();
    ctx.strokeStyle = isHovW ? "#8b241a" : "#44372d";
    ctx.lineWidth = isHovW ? 6.2 : 4.8;
    ctx.stroke();
    ctx.setLineDash([4.5, 4.5]);
    ctx.strokeStyle = isHovW ? "#ffe9ad" : "#efe3cd";
    ctx.lineWidth = isHovW ? 2.6 : 2.1;
    ctx.stroke();
    ctx.restore();
  }

  function rebuildStaticTerrainTexture() {
    staticCtx.clearRect(0, 0, TEX_W, TEX_H);
    staticCtx.drawImage(state.layers.hypsometric ? hypsoCanvas : baseCanvas, 0, 0);

    var era = getActiveEra();
    var snap = POLITIES.snapshots[era.snapshot];
    var isHypso = !!state.layers.hypsometric;

    // 1. Historical Polity Territory Fills & Crisp Borders
    if (state.layers.borders && snap) {
      stateLayerCtx.clearRect(0, 0, TEX_W, TEX_H);
      STATE_DRAW_ORDER.forEach(function (sid) {
        var feat = snap[sid];
        var st = STATES[sid];
        if (!feat || !st) return;
        drawStateShape(stateLayerCtx, sid, feat, st, isHypso, state.selectedStateId === sid, false);
      });
      stateLayerCtx.save();
      stateLayerCtx.globalCompositeOperation = "destination-in";
      stateLayerCtx.drawImage(landMaskCanvas, 0, 0);
      stateLayerCtx.restore();
      staticCtx.drawImage(stateLayerCanvas, 0, 0);
    }

    // 2. Historical Lakes & Marshes + Smooth Water Rivers
    if (state.layers.rivers) {
      SMOOTH_LAKES.forEach(function (lk) { drawLakePath(staticCtx, lk, false); });
      SMOOTH_RIVERS.forEach(function (rv) { drawRiverPath(staticCtx, rv, false); });
    }

    // 3. Major Trunk Roads / Military Pass Corridors (precomputed SMOOTH_ROADS)
    if (state.layers.roads && SMOOTH_ROADS.length) {
      SMOOTH_ROADS.forEach(function (smooth) {
        staticCtx.save();
        staticCtx.beginPath();
        for (var i = 0; i < smooth.length; i++) {
          var pt = lonLatToTex(smooth[i][1], smooth[i][0]);
          if (i === 0) staticCtx.moveTo(pt[0], pt[1]);
          else staticCtx.lineTo(pt[0], pt[1]);
        }
        staticCtx.lineCap = "round";
        staticCtx.lineJoin = "round";
        staticCtx.strokeStyle = "rgba(249, 240, 220, 0.78)";
        staticCtx.lineWidth = 4.6;
        staticCtx.stroke();
        staticCtx.strokeStyle = "#a65a1e";
        staticCtx.globalAlpha = 0.9;
        staticCtx.lineWidth = 2.2;
        staticCtx.stroke();
        staticCtx.restore();
      });
    }

    // 4. Historical Warring States Great Walls
    if (state.layers.walls && SMOOTH_WALLS.length) {
      SMOOTH_WALLS.forEach(function (wl) { drawWallPath(staticCtx, wl, false); });
    }

    compositeTerrainTexture();
  }

  function compositeTerrainTexture() {
    texCtx.clearRect(0, 0, TEX_W, TEX_H);
    texCtx.drawImage(staticCanvas, 0, 0);

    var era = getActiveEra();
    var snap = POLITIES.snapshots[era.snapshot];
    var isHypso = !!state.layers.hypsometric;

    if (state.hoveredStateId && state.layers.borders && snap && snap[state.hoveredStateId]) {
      var sid = state.hoveredStateId;
      if (sid !== state.selectedStateId && STATES[sid]) {
        drawStateShape(texCtx, sid, snap[sid], STATES[sid], isHypso, false, true);
      }
    }
    if (state.hoveredLakeId && state.layers.rivers) {
      for (var li = 0; li < SMOOTH_LAKES.length; li++) {
        if (SMOOTH_LAKES[li].id === state.hoveredLakeId) {
          drawLakePath(texCtx, SMOOTH_LAKES[li], true);
          break;
        }
      }
    }
    if (state.hoveredRiverId && state.layers.rivers) {
      for (var ri = 0; ri < SMOOTH_RIVERS.length; ri++) {
        if (SMOOTH_RIVERS[ri].id === state.hoveredRiverId) {
          drawRiverPath(texCtx, SMOOTH_RIVERS[ri], true);
          break;
        }
      }
    }
    if (state.hoveredWallId && state.layers.walls) {
      for (var wi = 0; wi < SMOOTH_WALLS.length; wi++) {
        if (SMOOTH_WALLS[wi].id === state.hoveredWallId) {
          drawWallPath(texCtx, SMOOTH_WALLS[wi], true);
          break;
        }
      }
    }

    terrainTex.needsUpdate = true;
    requestRender();
  }

  function redrawTerrainTexture(hoverOnly) {
    if (hoverOnly) compositeTerrainTexture();
    else rebuildStaticTerrainTexture();
  }

  // === 3D MINIATURE LANDMARKS (Capitals, Passes, Fortresses, Battlefields) ===
  var placesGroup3D = new THREE.Group();
  scene.add(placesGroup3D);
  var placeMeshes = [];

  var matCapBase = new THREE.MeshStandardMaterial({ color: 0xb88930, roughness: 0.4, metalness: 0.45 });
  var matCapRoof = new THREE.MeshStandardMaterial({ color: 0x8b2e24, roughness: 0.5 });
  var matPass = new THREE.MeshStandardMaterial({ color: 0x8f5b1e, roughness: 0.6, metalness: 0.2 });
  var matFort = new THREE.MeshStandardMaterial({ color: 0x453628, roughness: 0.7 });
  var matBattle = new THREE.MeshStandardMaterial({ color: 0xb82e22, roughness: 0.5 });
  var matSpecial = new THREE.MeshStandardMaterial({ color: 0x2f6351, roughness: 0.45, metalness: 0.3 });
  var matGold = new THREE.MeshStandardMaterial({ color: 0xe3b94b, roughness: 0.35, metalness: 0.5 });

  var geoCapBase = new THREE.CylinderGeometry(0.48, 0.62, 0.45, 8);
  var geoCapTop = new THREE.ConeGeometry(0.46, 0.5, 8);
  var geoPassPillar = new THREE.BoxGeometry(0.24, 0.65, 0.24);
  var geoPassLintel = new THREE.BoxGeometry(0.9, 0.2, 0.3);
  var geoFort = new THREE.BoxGeometry(0.55, 0.48, 0.55);
  var geoBattle = new THREE.OctahedronGeometry(0.38, 0);
  var geoSpecial = new THREE.CylinderGeometry(0.22, 0.42, 0.85, 6);

  function build3DPlaces() {
    while (placesGroup3D.children.length) placesGroup3D.remove(placesGroup3D.children[0]);
    placeMeshes = [];

    PLACES.forEach(function (pl) {
      var xz = lonLatToWorld(pl.lat, pl.lon);
      var y = getTerrainY(pl.lat, pl.lon);
      var g = new THREE.Group();
      g.position.set(xz[0], y, xz[1]);
      g.userData = { kind: "place", id: pl.id, place: pl };

      if (pl.type === "capital") {
        var b = new THREE.Mesh(geoCapBase, matCapBase);
        b.position.y = 0.22; b.castShadow = true;
        var r = new THREE.Mesh(geoCapTop, matCapRoof);
        r.position.y = 0.68; r.castShadow = true;
        var finial = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), matGold);
        finial.position.y = 0.98;
        g.add(b, r, finial);
        g.scale.setScalar(pl.tier === 1 ? 1.28 : 0.92);
      } else if (pl.type === "pass") {
        var p1 = new THREE.Mesh(geoPassPillar, matPass); p1.position.set(-0.28, 0.32, 0); p1.castShadow = true;
        var p2 = new THREE.Mesh(geoPassPillar, matPass); p2.position.set(0.28, 0.32, 0); p2.castShadow = true;
        var top = new THREE.Mesh(geoPassLintel, matGold); top.position.set(0, 0.68, 0); top.castShadow = true;
        g.add(p1, p2, top);
        g.scale.setScalar(pl.tier <= 2 ? 1.04 : 0.78);
      } else if (pl.type === "battle") {
        var bt = new THREE.Mesh(geoBattle, matBattle);
        bt.position.y = 0.36; bt.castShadow = true;
        g.add(bt);
        g.scale.setScalar(pl.tier <= 2 ? 1.0 : 0.76);
      } else if (pl.type === "special") {
        var sp = new THREE.Mesh(geoSpecial, matSpecial); sp.position.y = 0.42; sp.castShadow = true;
        var orb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 10), matGold); orb.position.y = 0.96;
        g.add(sp, orb);
        g.scale.setScalar(1.18);
      } else {
        var ft = new THREE.Mesh(geoFort, matFort);
        ft.position.y = 0.24; ft.castShadow = true;
        g.add(ft);
        g.scale.setScalar(pl.tier <= 2 ? 0.96 : 0.72);
      }

      placesGroup3D.add(g);
      placeMeshes.push(g);
    });
    // Pre-sort once by tier priority to avoid cloning & sorting every frame
    placeMeshes.sort(function (a, b) {
      return a.userData.place.tier - b.userData.place.tier;
    });
    markShadowDirty();
  }
  build3DPlaces();

  // === 3D MANUAL FLAGS & CUSTOMIZABLE TERRAIN-HUGGING ATTACK ARROWS ===
  var flagsGroup3D = new THREE.Group();
  scene.add(flagsGroup3D);
  var previewArrowGroup = new THREE.Group();
  scene.add(previewArrowGroup);
  var flagMeshes = [];
  var arrowHandleMeshes = [];

  var geoPole = new THREE.CylinderGeometry(0.06, 0.08, 2.2, 8);
  var geoPoleBase = new THREE.CylinderGeometry(0.28, 0.34, 0.14, 12);
  var geoPennant = new THREE.ConeGeometry(0.55, 1.25, 3);
  geoPennant.rotateZ(-Math.PI / 2);
  var geoFinial = new THREE.SphereGeometry(0.12, 8, 8);
  var geoSelRing = new THREE.RingGeometry(0.52, 0.78, 24);
  geoSelRing.rotateX(-Math.PI / 2);
  var geoHandleRing = new THREE.RingGeometry(0.46, 0.68, 20);
  geoHandleRing.rotateX(-Math.PI / 2);
  var geoHandleRingActive = new THREE.RingGeometry(0.58, 0.92, 24);
  geoHandleRingActive.rotateX(-Math.PI / 2);
  var geoHitSphere = new THREE.SphereGeometry(1.35, 8, 8);

  var matPole = new THREE.MeshStandardMaterial({ color: 0x241a12, roughness: 0.5 });
  var matSelRing = new THREE.MeshBasicMaterial({ color: 0x8b2e24, side: THREE.DoubleSide });
  var matHandleRing = new THREE.MeshBasicMaterial({ color: 0xfdf8ee, side: THREE.DoubleSide, transparent: true, opacity: 0.85, depthTest: false });
  var matHandleRingActive = new THREE.MeshBasicMaterial({ color: 0xffd25a, side: THREE.DoubleSide, transparent: true, opacity: 0.96, depthTest: false });
  var matHitInvisible = new THREE.MeshBasicMaterial({ visible: false });

  var factionMatCache = {};
  function getFactionMats(fid) {
    if (factionMatCache[fid]) return factionMatCache[fid];
    var meta = getFactionMeta(fid);
    var col = new THREE.Color(meta.route);
    var mats = {
      pennant: new THREE.MeshStandardMaterial({ color: col, roughness: 0.45 }),
      arrow: new THREE.MeshStandardMaterial({
        color: col,
        roughness: 0.36,
        metalness: 0.08,
        emissive: col,
        emissiveIntensity: 0.16,
        side: THREE.DoubleSide
      }),
      arrowSelected: new THREE.MeshStandardMaterial({
        color: col,
        roughness: 0.32,
        metalness: 0.12,
        emissive: col,
        emissiveIntensity: 0.34,
        side: THREE.DoubleSide
      }),
      arrowPreview: new THREE.MeshStandardMaterial({
        color: col,
        roughness: 0.4,
        emissive: col,
        emissiveIntensity: 0.28,
        transparent: true,
        opacity: 0.68,
        side: THREE.DoubleSide
      })
    };
    factionMatCache[fid] = mats;
    return mats;
  }

  function disposeGroupDynamicGeos(group) {
    group.traverse(function (obj) {
      if (obj.isMesh && obj.userData && obj.userData.dynamicGeo && obj.geometry) {
        obj.geometry.dispose();
      }
    });
    while (group.children.length) group.remove(group.children[0]);
  }

  function getCompassDirectionVi(fromLat, fromLon, toLat, toLon) {
    var dLat = toLat - fromLat;
    var dLon = (toLon - fromLon) * Math.cos(((fromLat + toLat) * 0.5) * Math.PI / 180);
    var ang = Math.atan2(dLon, dLat) * 180 / Math.PI; // 0=N, 90=E
    if (ang < 0) ang += 360;
    var dirs = ["Bắc", "Đông Bắc", "Đông", "Đông Nam", "Nam", "Tây Nam", "Tây", "Tây Bắc"];
    return dirs[Math.round(ang / 45) % 8];
  }

  function describeArrow(fl) {
    if (!fl || !fl.arrow) return "Chưa đặt hướng tiến công";
    var dir = getCompassDirectionVi(fl.lat, fl.lon, fl.arrow.toLat, fl.arrow.toLon);
    var km = GEO.haversineKm ? GEO.haversineKm(fl.lat, fl.lon, fl.arrow.toLat, fl.arrow.toLon) : 0;
    var li = GEO.LI_KM ? (km / GEO.LI_KM) : (km / 0.415);
    return dir + " · " + Math.round(km) + " km (~" + Math.round(li) + " dặm)";
  }

  function sampleArrowCurveWorld(fromLat, fromLon, toLat, toLon, curveVal, segments) {
    var cosLat = 0.82;
    var dx = (toLon - fromLon) * cosLat;
    var dy = toLat - fromLat;
    var len = Math.hypot(dx, dy);
    if (len < 1e-4) return null;

    // Perpendicular unit vector in scaled degree space
    var px = -dy / len;
    var py = dx / len;
    var bend = (curveVal || 0) / 100; // -1..+1
    var ctrlLon = (fromLon + toLon) * 0.5 + (px * len * bend * 0.42) / cosLat;
    var ctrlLat = (fromLat + toLat) * 0.5 + (py * len * bend * 0.42);

    var pts = [];
    var totalLen = 0;
    for (var i = 0; i <= segments; i++) {
      var t = i / segments;
      var mt = 1 - t;
      var lon = mt * mt * fromLon + 2 * mt * t * ctrlLon + t * t * toLon;
      var lat = mt * mt * fromLat + 2 * mt * t * ctrlLat + t * t * toLat;
      var xz = lonLatToWorld(lat, lon);
      var baseH = Math.max(0, getTerrainY(lat, lon));
      var y = baseH + 0.34 + 0.16 * Math.sin(Math.PI * t);
      var v = new THREE.Vector3(xz[0], y, xz[1]);
      if (i > 0) totalLen += v.distanceTo(pts[i - 1]);
      pts.push(v);
    }
    return { pts: pts, totalLen: totalLen };
  }

  function buildBeveledRibbonGeometry(spinePts, startIdx, endIdx, startHalfW, endHalfW, height) {
    var count = endIdx - startIdx + 1;
    if (count < 2) return null;
    var positions = [];
    var indices = [];
    var up = new THREE.Vector3(0, 1, 0);
    var bevel = 0.08;

    for (var k = 0; k < count; k++) {
      var idx = startIdx + k;
      var p = spinePts[idx];
      var tangent = new THREE.Vector3();
      if (k === 0) tangent.subVectors(spinePts[idx + 1], p);
      else if (k === count - 1) tangent.subVectors(p, spinePts[idx - 1]);
      else tangent.subVectors(spinePts[idx + 1], spinePts[idx - 1]);
      tangent.y = 0;
      if (tangent.lengthSq() < 1e-8) tangent.set(1, 0, 0);
      tangent.normalize();

      var right = new THREE.Vector3().crossVectors(tangent, up).normalize();
      var u = k / (count - 1);
      var topHW = startHalfW + (endHalfW - startHalfW) * u;
      var botHW = topHW + bevel;

      // 4 cross-section vertices: 0=botL, 1=topL, 2=topR, 3=botR
      positions.push(
        p.x - right.x * botHW, p.y, p.z - right.z * botHW,
        p.x - right.x * topHW, p.y + height, p.z - right.z * topHW,
        p.x + right.x * topHW, p.y + height, p.z + right.z * topHW,
        p.x + right.x * botHW, p.y, p.z + right.z * botHW
      );
    }

    for (var s = 0; s < count - 1; s++) {
      var a = s * 4;
      var b = (s + 1) * 4;
      // Top face (1, 2) -> normal +Y
      indices.push(a + 1, b + 2, b + 1, a + 1, a + 2, b + 2);
      // Left bevel (0, 1) -> outward -right/+Y
      indices.push(a + 0, b + 1, b + 0, a + 0, a + 1, b + 1);
      // Right bevel (2, 3) -> outward +right/+Y
      indices.push(a + 2, b + 3, b + 2, a + 2, a + 3, b + 3);
      // Bottom face (3, 0) -> normal -Y
      indices.push(a + 3, b + 0, b + 3, a + 3, a + 0, b + 0);
    }
    // Start cap -> normal -tangent
    indices.push(0, 2, 1, 0, 3, 2);
    // End cap -> normal +tangent
    var e = (count - 1) * 4;
    indices.push(e + 0, e + 2, e + 3, e + 0, e + 1, e + 2);

    var geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  function buildArrowheadGeometry(basePos, tipPos, headWidth, thickness) {
    var fwd = new THREE.Vector3().subVectors(tipPos, basePos);
    var len = fwd.length();
    if (len < 0.05) return null;
    var horizFwd = new THREE.Vector3(fwd.x, 0, fwd.z);
    if (horizFwd.lengthSq() < 1e-8) horizFwd.set(1, 0, 0);
    horizFwd.normalize();
    var right = new THREE.Vector3().crossVectors(horizFwd, new THREE.Vector3(0, 1, 0)).normalize();

    var hw = headWidth * 0.5;
    var notch = len * 0.16;
    var backCenter = basePos.clone().addScaledVector(horizFwd, notch);
    var wingL = basePos.clone().addScaledVector(right, -hw);
    var wingR = basePos.clone().addScaledVector(right, hw);
    var tip = tipPos.clone();

    // 4 bottom vertices (0:backCenter, 1:wingL, 2:tip, 3:wingR), 4 top vertices (+4)
    var pts = [backCenter, wingL, tip, wingR];
    var pos = [];
    for (var i = 0; i < 4; i++) pos.push(pts[i].x, pts[i].y, pts[i].z);
    for (var j = 0; j < 4; j++) pos.push(pts[j].x, pts[j].y + thickness, pts[j].z);

    var idx = [
      // Top -> normal +Y
      4, 6, 5, 4, 7, 6,
      // Bottom -> normal -Y
      0, 1, 2, 0, 2, 3,
      // Side 0->1 (outward)
      0, 5, 1, 0, 4, 5,
      // Side 1->2 (outward)
      1, 6, 2, 1, 5, 6,
      // Side 2->3 (outward)
      2, 7, 3, 2, 6, 7,
      // Side 3->0 (outward)
      3, 4, 0, 3, 7, 4
    ];

    var geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  }

  function createAttackArrowGroup(fl, targetLat, targetLon, curveVal, isPreview, isSelected, isHovered) {
    var sampled = sampleArrowCurveWorld(fl.lat, fl.lon, targetLat, targetLon, curveVal, 28);
    if (!sampled || sampled.totalLen < 0.7) return null;

    var spine = sampled.pts;
    var n = spine.length - 1;
    var headLen = Math.min(1.85, Math.max(0.85, sampled.totalLen * 0.24));
    var headRatio = Math.min(0.45, headLen / sampled.totalLen);
    var headStartIdx = Math.max(1, Math.min(n - 1, Math.round(n * (1 - headRatio))));

    var mats = getFactionMats(fl.faction);
    var mat = isPreview ? mats.arrowPreview : ((isSelected || isHovered) ? mats.arrowSelected : mats.arrow);

    var group = new THREE.Group();

    // Start ribbon slightly past the flag base (index 1) up to headStartIdx
    var shaftGeo = buildBeveledRibbonGeometry(spine, 1, headStartIdx, 0.14, 0.28, 0.14);
    if (shaftGeo) {
      var shaftMesh = new THREE.Mesh(shaftGeo, mat);
      shaftMesh.castShadow = !isPreview;
      shaftMesh.receiveShadow = true;
      shaftMesh.userData.dynamicGeo = true;
      group.add(shaftMesh);
    }

    var headGeo = buildArrowheadGeometry(spine[headStartIdx], spine[n], headLen * 0.88, 0.20);
    if (headGeo) {
      var headMesh = new THREE.Mesh(headGeo, mat);
      headMesh.castShadow = !isPreview;
      headMesh.receiveShadow = true;
      headMesh.userData.dynamicGeo = true;
      group.add(headMesh);
    }

    // Draggable arrowhead ring & hit proxy (non-preview only)
    if (!isPreview) {
      var tipPt = spine[n];
      var activeRing = isSelected || isHovered;
      var ring = new THREE.Mesh(
        activeRing ? geoHandleRingActive : geoHandleRing,
        activeRing ? matHandleRingActive : matHandleRing
      );
      ring.position.set(tipPt.x, tipPt.y + 0.05, tipPt.z);
      ring.renderOrder = 3;
      group.add(ring);

      var hitProxy = new THREE.Mesh(geoHitSphere, matHitInvisible);
      hitProxy.position.set(tipPt.x, tipPt.y + 0.1, tipPt.z);
      hitProxy.userData = { kind: "arrowHandle", flagId: fl.id };
      group.add(hitProxy);
      arrowHandleMeshes.push(hitProxy);
    }

    return group;
  }

  function updatePreviewArrow() {
    disposeGroupDynamicGeos(previewArrowGroup);
    if (!state.aimingFlagId || !state.aimPreviewLatLon || !state.layers.flags) {
      requestRender();
      return;
    }
    var fl = state.flags.find(function (f) { return f.id === state.aimingFlagId; });
    if (!fl) {
      requestRender();
      return;
    }
    var dLat = state.aimPreviewLatLon[0] - fl.lat;
    var dLon = state.aimPreviewLatLon[1] - fl.lon;
    if (Math.hypot(dLat, dLon) < 0.18) {
      requestRender();
      return;
    }
    var curveVal = fl.arrow ? fl.arrow.curve : 0;
    var grp = createAttackArrowGroup(fl, state.aimPreviewLatLon[0], state.aimPreviewLatLon[1], curveVal, true, false, false);
    if (grp) previewArrowGroup.add(grp);
    requestRender();
  }

  function rebuild3DFlags() {
    disposeGroupDynamicGeos(flagsGroup3D);
    flagMeshes = [];
    arrowHandleMeshes = [];
    if (!state.layers.flags) {
      disposeGroupDynamicGeos(previewArrowGroup);
      markShadowDirty();
      return;
    }

    state.flags.forEach(function (fl) {
      var mats = getFactionMats(fl.faction);
      var isSel = state.selectedFlagId === fl.id;
      var isHovArrow = state.hoveredArrowFlagId === fl.id || state.draggingArrowFlagId === fl.id;

      // Per-flag terrain-hugging attack arrow
      if (fl.arrow) {
        var arrowGrp = createAttackArrowGroup(fl, fl.arrow.toLat, fl.arrow.toLon, fl.arrow.curve, false, isSel, isHovArrow);
        if (arrowGrp) flagsGroup3D.add(arrowGrp);
      }

      // Physical 3D Flagpole
      var xz = lonLatToWorld(fl.lat, fl.lon);
      var y = Math.max(0, getTerrainY(fl.lat, fl.lon));

      var g = new THREE.Group();
      g.position.set(xz[0], y, xz[1]);
      g.userData = { kind: "flag", id: fl.id, flag: fl };

      var base = new THREE.Mesh(geoPoleBase, matPole);
      base.position.y = 0.07;
      var pole = new THREE.Mesh(geoPole, matPole);
      pole.position.y = 1.1; pole.castShadow = true;
      var pen = new THREE.Mesh(geoPennant, mats.pennant);
      pen.position.set(0.65, 1.85, 0); pen.castShadow = true;
      var finial = new THREE.Mesh(geoFinial, matGold);
      finial.position.y = 2.25;
      g.add(base, pole, pen, finial);

      if (isSel) {
        var ring = new THREE.Mesh(geoSelRing, matSelRing);
        ring.position.y = 0.09;
        g.add(ring);
      }

      flagsGroup3D.add(g);
      flagMeshes.push(g);
    });

    markShadowDirty();
  }

  // === PROJECTED 2D LABELS OVERLAY WITH COLLISION AVOIDANCE ===
  var tmpVec = new THREE.Vector3();
  var labelPoolStates = {};
  var labelPoolPlaces = {};
  var labelPoolFlags = {};

  function projectToScreen(wx, wy, wz, w, h) {
    tmpVec.set(wx, wy, wz).project(camera);
    if (tmpVec.z > 1) return null;
    return [(tmpVec.x * 0.5 + 0.5) * w, (-tmpVec.y * 0.5 + 0.5) * h];
  }

  function setElVisible(el, vis) {
    if (el._vis !== vis) {
      el._vis = vis;
      el.style.display = vis ? "" : "none";
    }
  }

  function setElPos(el, x, y, anchorOffset) {
    if (el._x === undefined || Math.abs(el._x - x) >= 0.25 || Math.abs(el._y - y) >= 0.25) {
      el._x = x;
      el._y = y;
      el.style.transform = "translate3d(" + x.toFixed(1) + "px," + y.toFixed(1) + "px,0) " + anchorOffset;
    }
  }

  function updateProjectedLabels() {
    var w = viewW;
    var h = viewH;
    if (!w || !h) return;

    var camDist = camera.position.distanceTo(controls.target);
    var era = getActiveEra();
    var snap = POLITIES.snapshots[era.snapshot];
    var placedBoxes = [];

    function overlapsBox(x, y, bw, bh) {
      for (var i = 0; i < placedBoxes.length; i++) {
        var b = placedBoxes[i];
        if (Math.abs(x - b[0]) * 2 < (bw + b[2]) && Math.abs(y - b[1]) * 2 < (bh + b[3])) {
          return true;
        }
      }
      return false;
    }

    // 1. Flag labels (highest priority)
    Object.keys(labelPoolFlags).forEach(function (id) { setElVisible(labelPoolFlags[id], false); });
    if (state.layers.flags) {
      state.flags.forEach(function (fl) {
        var el = labelPoolFlags[fl.id];
        if (!el) {
          el = document.createElement("div");
          el.className = "lbl-flag";
          el.addEventListener("click", function (ev) {
            ev.stopPropagation();
            if (state.aimingFlagId) {
              var flCur = state.flags.find(function (f) { return f.id === state.aimingFlagId; });
              if (flCur && flCur.id !== fl.id) {
                commitArrowTarget(flCur, fl.lat, fl.lon);
              } else {
                stopAimingArrow();
              }
            } else {
              selectFlag(fl.id);
            }
          });
          labelsOverlay.appendChild(el);
          labelPoolFlags[fl.id] = el;
        }
        var xz = lonLatToWorld(fl.lat, fl.lon);
        var wy = Math.max(0, getTerrainY(fl.lat, fl.lon)) + 2.4;
        var sc = projectToScreen(xz[0], wy, xz[1], w, h);
        if (!sc || sc[0] < -40 || sc[0] > w + 40 || sc[1] < -20 || sc[1] > h + 20) return;

        var meta = getFactionMeta(fl.faction);
        var txt = fl.label;
        if (el._text !== txt) { el._text = txt; el.textContent = txt; }
        if (el._bg !== meta.route) { el._bg = meta.route; el.style.background = meta.route; }
        setElVisible(el, true);
        setElPos(el, sc[0], sc[1], "translate(-50%,-100%)");
        placedBoxes.push([sc[0], sc[1] - 14, txt.length * 7 + 18, 20]);
      });
    }

    // 2. State Labels (centered on GeoJSON anchor with subtle offset away from capitals)
    var ANCHOR_OVERRIDES = { yan: [117.6, 40.55], yue: [119.35, 29.1] };
    Object.keys(labelPoolStates).forEach(function (id) { setElVisible(labelPoolStates[id], false); });
    if (state.layers.borders && state.layers.stateLabels && snap) {
      var bigStates = { qin: 1, wei: 1, qi: 1, chu: 1, zhao: 1, han: 1, yan: 1, yue: 1 };
      Object.keys(snap).forEach(function (sid) {
        var feat = snap[sid];
        var st = STATES[sid];
        if (!feat || !st || !feat.anchor) return;
        if (!bigStates[sid] && camDist > 128) return;

        var ov = ANCHOR_OVERRIDES[sid];
        var lon = ov ? ov[0] : feat.anchor[0];
        var lat = ov ? ov[1] : feat.anchor[1];
        if (lon < TERRAIN.lonMin || lon > TERRAIN.lonMax || lat < TERRAIN.latMin || lat > TERRAIN.latMax) return;

        var el = labelPoolStates[sid];
        if (!el) {
          el = document.createElement("div");
          el.className = "lbl-state";
          labelsOverlay.appendChild(el);
          labelPoolStates[sid] = el;
        }
        var xz = lonLatToWorld(lat, lon);
        var wy = getTerrainY(lat, lon) + 0.6;
        var sc = projectToScreen(xz[0], wy, xz[1], w, h);
        if (!sc || sc[0] < 0 || sc[0] > w || sc[1] < 0 || sc[1] > h) return;

        var stTxt = st.name.toUpperCase();
        var stFs = (bigStates[sid] ? (sid === "yue" || sid === "han" ? 13 : 15.5) : 11) + "px";
        if (el._text !== stTxt) { el._text = stTxt; el.textContent = stTxt; }
        if (el._color !== st.text) { el._color = st.text; el.style.color = st.text; }
        if (el._fs !== stFs) { el._fs = stFs; el.style.fontSize = stFs; }
        setElVisible(el, true);
        setElPos(el, sc[0], sc[1], "translate(-50%,-50%)");
      });
    }

    // 3. Stronghold & Strategic Pass Labels with strict tier priority + anti-overlap
    placesGroup3D.visible = state.layers.places;
    Object.keys(labelPoolPlaces).forEach(function (id) { setElVisible(labelPoolPlaces[id], false); });
    var visChanged = false;
    if (state.layers.places) {
      // Draw selected place first if any, then iterate pre-sorted placeMeshes
      var selId = state.selectedPlaceId;
      for (var pass = 0; pass < 2; pass++) {
        for (var m = 0; m < placeMeshes.length; m++) {
          var mesh = placeMeshes[m];
          var pl = mesh.userData.place;
          var isSel = selId === pl.id;
          if (pass === 0 && !isSel) continue;
          if (pass === 1 && isSel) continue;

          var showMesh = isSel || pl.tier === 1 || (pl.tier === 2 && camDist <= 82) || (pl.tier === 3 && camDist <= 56);
          if (mesh.visible !== showMesh) {
            mesh.visible = showMesh;
            visChanged = true;
          }
          if (!showMesh) continue;

          var yOff = pl.tier === 1 ? 1.25 : (pl.tier === 2 ? 0.92 : 0.72);
          var sc2 = projectToScreen(mesh.position.x, mesh.position.y + yOff, mesh.position.z, w, h);
          if (!sc2 || sc2[0] < -40 || sc2[0] > w + 40 || sc2[1] < -20 || sc2[1] > h + 20) continue;

          var estW = pl.tier === 1
            ? (pl.name.length * 7.4 + 28)
            : (pl.tier === 2 ? (pl.name.length * 6.6 + 22) : (pl.name.length * 5.8 + 16));
          var estH = state.layers.modernNames ? 34 : (pl.tier === 1 ? 26 : (pl.tier === 2 ? 22 : 18));
          if (!isSel && overlapsBox(sc2[0], sc2[1] - 12, estW, estH)) continue;
          placedBoxes.push([sc2[0], sc2[1] - 12, estW, estH]);

          var pel = labelPoolPlaces[pl.id];
          if (!pel) {
            pel = document.createElement("div");
            pel.className = "lbl-place " + pl.type + " tier-" + pl.tier;
            pel.innerHTML = '<span class="lbl-place-name"></span><span class="lbl-place-mod"></span>';
            pel._nameEl = pel.querySelector(".lbl-place-name");
            pel._modEl = pel.querySelector(".lbl-place-mod");
            pel._nameEl.textContent = pl.name;
            pel._modEl.textContent = "(" + pl.modern + ")";
            (function (placeId) {
              pel.addEventListener("click", function (ev) {
                ev.stopPropagation();
                var pObj = placeById[placeId];
                if (state.aimingFlagId) {
                  var flCur = state.flags.find(function (f) { return f.id === state.aimingFlagId; });
                  if (flCur) commitArrowTarget(flCur, pObj.lat, pObj.lon);
                } else if (state.flagMode) {
                  addFlag(pObj.lat, pObj.lon, pObj.name, pObj.id);
                } else {
                  selectPlace(placeId);
                }
              });
            })(pl.id);
            labelsOverlay.appendChild(pel);
            labelPoolPlaces[pl.id] = pel;
          }
          if (pel._sel !== isSel) {
            pel._sel = isSel;
            pel.classList.toggle("selected", isSel);
          }
          var showMod = !!state.layers.modernNames;
          if (pel._mod !== showMod) {
            pel._mod = showMod;
            pel._modEl.style.display = showMod ? "" : "none";
          }
          setElVisible(pel, true);
          setElPos(pel, sc2[0], sc2[1], "translate(-50%,-100%)");
        }
      }
    }
    if (visChanged) markShadowDirty();
  }

  // === CAMERA SMOOTH ANIMATIONS ===
  var camAnim = null;
  function flyCameraTo(targetPos, camPos, duration) {
    if (camAnim) cancelAnimationFrame(camAnim);
    var sTarget = controls.target.clone();
    var sCam = camera.position.clone();
    var t0 = performance.now();
    var dur = duration || 650;

    function tick(now) {
      var p = Math.min(1, (now - t0) / dur);
      var ease = 1 - Math.pow(1 - p, 3);
      controls.target.lerpVectors(sTarget, targetPos, ease);
      camera.position.lerpVectors(sCam, camPos, ease);
      controls.update();
      if (p < 1) camAnim = requestAnimationFrame(tick);
      else camAnim = null;
    }
    camAnim = requestAnimationFrame(tick);
  }

  function focusLatLon(lat, lon, distance) {
    var xz = lonLatToWorld(lat, lon);
    var y = getTerrainY(lat, lon);
    var t = new THREE.Vector3(xz[0], y, xz[1]);
    var dir = camera.position.clone().sub(controls.target).normalize();
    if (dir.lengthSq() < 0.01) dir.set(0, 0.78, 0.62).normalize();
    var c = t.clone().addScaledVector(dir, distance || 38);
    flyCameraTo(t, c, 650);
  }

  function focusBounds(bounds) {
    var cLat = (bounds.latMin + bounds.latMax) / 2;
    var cLon = (bounds.lonMin + bounds.lonMax) / 2;
    var p1 = lonLatToWorld(bounds.latMax, bounds.lonMin);
    var p2 = lonLatToWorld(bounds.latMin, bounds.lonMax);
    var span = Math.max(Math.abs(p2[0] - p1[0]), Math.abs(p2[1] - p1[1]));
    var dist = Math.max(30, Math.min(115, span * 1.15));
    focusLatLon(cLat, cLon, dist);
  }

  function resetCamera() {
    var t = new THREE.Vector3(0, 0.5, 4.0);
    var c = state.is3DAngle ? new THREE.Vector3(0, 92, 74) : new THREE.Vector3(0, 130, 0.1);
    flyCameraTo(t, c, 600);
  }

  // === FAST ANALYTIC HEIGHTFIELD RAY-MARCHING (replaces 48k-tri CPU raycast) ===
  var raycaster = new THREE.Raycaster();
  var pointerNdc = new THREE.Vector2();
  var downPos = null;
  var pendingMoveEvent = null;
  var moveRafId = 0;

  function raycastTerrainFast(ray) {
    var ox = ray.origin.x, oy = ray.origin.y, oz = ray.origin.z;
    var dx = ray.direction.x, dy = ray.direction.y, dz = ray.direction.z;
    var halfW = WORLD_W * 0.5;
    var halfD = WORLD_D * 0.5;
    var minY = -0.6, maxY = 8.2;

    var tMin = -Infinity, tMax = Infinity;
    function slab(o, d, bMin, bMax) {
      if (Math.abs(d) < 1e-8) return o >= bMin && o <= bMax;
      var t1 = (bMin - o) / d;
      var t2 = (bMax - o) / d;
      if (t1 > t2) { var tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tMin) tMin = t1;
      if (t2 < tMax) tMax = t2;
      return tMin <= tMax;
    }

    if (!slab(ox, dx, -halfW, halfW)) return null;
    if (!slab(oy, dy, minY, maxY)) return null;
    if (!slab(oz, dz, -halfD, halfD)) return null;
    if (tMax < 0) return null;

    var tStart = Math.max(0, tMin);
    var steps = 64;
    var dt = (tMax - tStart) / steps;
    if (dt <= 0) return null;

    var tPrev = tStart;
    for (var i = 1; i <= steps; i++) {
      var t = tStart + dt * i;
      var px = ox + dx * t;
      var py = oy + dy * t;
      var pz = oz + dz * t;
      var ll = worldToLonLat(px, pz);
      var h = Math.max(0, getTerrainY(ll[0], ll[1]));
      if (py <= h) {
        // 8 binary-search refinements
        var lo = tPrev, hi = t;
        for (var b = 0; b < 8; b++) {
          var mid = (lo + hi) * 0.5;
          var mx = ox + dx * mid;
          var my = oy + dy * mid;
          var mz = oz + dz * mid;
          var mll = worldToLonLat(mx, mz);
          var mh = Math.max(0, getTerrainY(mll[0], mll[1]));
          if (my <= mh) hi = mid;
          else lo = mid;
        }
        var hx = ox + dx * hi;
        var hy = oy + dy * hi;
        var hz = oz + dz * hi;
        var hll = worldToLonLat(hx, hz);
        return { point: new THREE.Vector3(hx, hy, hz), lat: hll[0], lon: hll[1] };
      }
      tPrev = t;
    }

    // Fallback to ocean y=0 plane intersection if inside bounds
    if (Math.abs(dy) > 1e-6) {
      var t0 = -oy / dy;
      if (t0 >= 0) {
        var gx = ox + dx * t0;
        var gz = oz + dz * t0;
        if (Math.abs(gx) <= halfW && Math.abs(gz) <= halfD) {
          var gll = worldToLonLat(gx, gz);
          return { point: new THREE.Vector3(gx, 0, gz), lat: gll[0], lon: gll[1] };
        }
      }
    }
    return null;
  }

  function updateNdc(clientX, clientY) {
    var rect = canvasEl.getBoundingClientRect();
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  }

  function clearHoverState() {
    var changed = !!(state.hoveredStateId || state.hoveredRiverId || state.hoveredLakeId || state.hoveredWallId);
    state.hoveredStateId = null;
    state.hoveredRiverId = null;
    state.hoveredLakeId = null;
    state.hoveredWallId = null;
    if (changed) redrawTerrainTexture(true);
  }

  function commitArrowTarget(fl, toLat, toLon) {
    if (!fl) { stopAimingArrow(); return; }
    if (Math.hypot(toLat - fl.lat, toLon - fl.lon) < 0.18) {
      stopAimingArrow();
      return;
    }
    fl.arrow = { toLat: toLat, toLon: toLon, curve: fl.arrow ? fl.arrow.curve : 0 };
    state.aimingFlagId = null;
    state.aimPreviewLatLon = null;
    mapContainer.classList.remove("aim-mode");
    disposeGroupDynamicGeos(previewArrowGroup);
    updateModeBanner();
    saveFlags();
    rebuild3DFlags();
    renderFlagList();
    selectFlag(fl.id);
  }

  canvasEl.addEventListener("pointerdown", function (e) {
    downPos = [e.clientX, e.clientY];
    if (e.button === 0 && state.layers.flags && !state.flagMode && !state.aimingFlagId && arrowHandleMeshes.length) {
      updateNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(pointerNdc, camera);
      var hitHandles = raycaster.intersectObjects(arrowHandleMeshes, false);
      if (hitHandles.length) {
        var fid = hitHandles[0].object.userData.flagId;
        var fl = state.flags.find(function (f) { return f.id === fid; });
        if (fl && fl.arrow) {
          state.draggingArrowFlagId = fid;
          state.selectedFlagId = fid;
          controls.enabled = false;
          mapContainer.classList.add("dragging-arrow");
          hideTooltip();
          e.preventDefault();
          e.stopPropagation();
          rebuild3DFlags();
          renderFlagList();
        }
      }
    }
  });

  canvasEl.addEventListener("contextmenu", function (e) {
    if (state.aimingFlagId) {
      e.preventDefault();
      stopAimingArrow();
    }
  });

  function finishArrowDrag() {
    if (!state.draggingArrowFlagId) return;
    var fid = state.draggingArrowFlagId;
    state.draggingArrowFlagId = null;
    controls.enabled = true;
    mapContainer.classList.remove("dragging-arrow");
    saveFlags();
    rebuild3DFlags();
    renderFlagList();
    if (state.selectedFlagId === fid) selectFlag(fid);
  }

  window.addEventListener("pointerup", finishArrowDrag);
  window.addEventListener("pointercancel", finishArrowDrag);

  function processPointerMove(e) {
    // Active arrowhead drag updates target directly on terrain
    if (state.draggingArrowFlagId) {
      var flDrag = state.flags.find(function (f) { return f.id === state.draggingArrowFlagId; });
      if (!flDrag || !flDrag.arrow) { finishArrowDrag(); return; }
      updateNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(pointerNdc, camera);
      var dragHit = raycastTerrainFast(raycaster.ray);
      if (dragHit && Math.hypot(dragHit.lat - flDrag.lat, dragHit.lon - flDrag.lon) >= 0.18) {
        flDrag.arrow.toLat = dragHit.lat;
        flDrag.arrow.toLon = dragHit.lon;
        rebuild3DFlags();
        var readoutEl = document.getElementById("insp-arrow-readout");
        if (readoutEl) readoutEl.textContent = describeArrow(flDrag);
        showTooltip("<strong>" + escapeHtml(flDrag.label) + "</strong><br/>" + escapeHtml(describeArrow(flDrag)), e.clientX, e.clientY);
      }
      return;
    }

    // Skip hover raycasting while orbiting/panning camera
    if (e.buttons !== 0) {
      hideTooltip();
      return;
    }

    updateNdc(e.clientX, e.clientY);
    raycaster.setFromCamera(pointerNdc, camera);

    // Live preview arrow during aiming mode
    if (state.aimingFlagId) {
      var aimHit = raycastTerrainFast(raycaster.ray);
      if (aimHit) {
        state.aimPreviewLatLon = [aimHit.lat, aimHit.lon];
        updatePreviewArrow();
        var flAim = state.flags.find(function (f) { return f.id === state.aimingFlagId; });
        if (flAim) {
          var tmpAim = { lat: flAim.lat, lon: flAim.lon, arrow: { toLat: aimHit.lat, toLon: aimHit.lon } };
          showTooltip("<strong>Đích tiến công: " + escapeHtml(flAim.label) + "</strong><br/>" + escapeHtml(describeArrow(tmpAim)), e.clientX, e.clientY);
        }
      } else {
        state.aimPreviewLatLon = null;
        updatePreviewArrow();
        hideTooltip();
      }
      return;
    }

    // Check draggable arrowhead handles for grab cursor
    if (state.layers.flags && !state.flagMode && arrowHandleMeshes.length) {
      var hitHandles = raycaster.intersectObjects(arrowHandleMeshes, false);
      var nextArrowHov = hitHandles.length ? hitHandles[0].object.userData.flagId : null;
      if (nextArrowHov !== state.hoveredArrowFlagId) {
        state.hoveredArrowFlagId = nextArrowHov;
        rebuild3DFlags();
      }
      if (nextArrowHov) {
        var flHov = state.flags.find(function (f) { return f.id === nextArrowHov; });
        canvasEl.style.cursor = "grab";
        showTooltip(
          "<strong>Đầu mũi tên · " + escapeHtml(flHov ? flHov.label : "") + "</strong><br/>" +
            (flHov ? escapeHtml(describeArrow(flHov)) + " · " : "") + "Kéo để đổi hướng",
          e.clientX, e.clientY
        );
        clearHoverState();
        return;
      }
    } else if (state.hoveredArrowFlagId) {
      state.hoveredArrowFlagId = null;
      rebuild3DFlags();
    }

    // Check 3D places first
    if (state.layers.places) {
      var visiblePlaces = placeMeshes.filter(function (m) { return m.visible; });
      var hitPlaces = raycaster.intersectObjects(visiblePlaces, true);
      if (hitPlaces.length) {
        var obj = hitPlaces[0].object;
        while (obj && !obj.userData.place) obj = obj.parent;
        if (obj && obj.userData.place) {
          var pl = obj.userData.place;
          var owner = findStateAt(pl.lat, pl.lon, getActiveEra());
          var st = owner ? STATES[owner] : null;
          showTooltip(
            "<strong>" + escapeHtml(pl.name) + "</strong> (" + pl.hanzi + ")<br/>" +
              "Thuộc: <b>" + escapeHtml(st ? st.name : "Ngoài biên") + "</b> · " + escapeHtml(pl.modern),
            e.clientX, e.clientY
          );
          canvasEl.style.cursor = state.flagMode ? "" : "pointer";
          clearHoverState();
          return;
        }
      }
    }

    // Fast terrain heightfield hit-test for wall, river, lake, then state hover
    var hitTerrain = !state.flagMode ? raycastTerrainFast(raycaster.ray) : null;
    if (hitTerrain) {
      var sid = findStateAt(hitTerrain.lat, hitTerrain.lon, getActiveEra());
      var camDist = camera.position.distanceTo(controls.target);
      var linearHitRadius = Math.max(0.11, Math.min(0.36, camDist * 0.0028));
      var wl = state.layers.walls ? findWallAt(hitTerrain.lat, hitTerrain.lon, linearHitRadius * 1.15) : null;
      var rv = (!wl && state.layers.rivers) ? findRiverAt(hitTerrain.lat, hitTerrain.lon, linearHitRadius) : null;
      var lk = (!wl && !rv && state.layers.rivers) ? findLakeAt(hitTerrain.lat, hitTerrain.lon) : null;
      var nextWallId = wl ? wl.id : null;
      var nextRiverId = rv ? rv.id : null;
      var nextLakeId = lk ? lk.id : null;
      var nextStateId = (wl || rv || lk) ? null : sid;

      if (nextWallId !== state.hoveredWallId || nextRiverId !== state.hoveredRiverId || nextLakeId !== state.hoveredLakeId || nextStateId !== state.hoveredStateId) {
        state.hoveredWallId = nextWallId;
        state.hoveredRiverId = nextRiverId;
        state.hoveredLakeId = nextLakeId;
        state.hoveredStateId = nextStateId;
        redrawTerrainTexture(true);
      }

      if (wl) {
        canvasEl.style.cursor = "pointer";
        showTooltip(
          "<strong>" + escapeHtml(wl.name) + "</strong>" + (wl.hanzi ? " (" + wl.hanzi + ")" : "") + "<br/>" +
            escapeHtml(wl.blocks),
          e.clientX, e.clientY
        );
        return;
      }

      if (rv) {
        var stRv = sid ? STATES[sid] : null;
        canvasEl.style.cursor = "pointer";
        showTooltip(
          "<strong>" + escapeHtml(rv.name) + "</strong><br/>" +
            (stRv ? "Qua vùng: <b>" + escapeHtml(stRv.name) + "</b>" : "Thủy hệ Chiến Quốc"),
          e.clientX, e.clientY
        );
        return;
      }

      if (lk) {
        var stLk = sid ? STATES[sid] : null;
        canvasEl.style.cursor = "pointer";
        showTooltip(
          "<strong>" + escapeHtml(lk.name) + "</strong>" + (lk.hanzi ? " (" + lk.hanzi + ")" : "") + "<br/>" +
            (stLk ? "Hồ đầm · Vùng: <b>" + escapeHtml(stLk.name) + "</b>" : "Hồ đầm Chiến Quốc"),
          e.clientX, e.clientY
        );
        return;
      }

      canvasEl.style.cursor = "";
      if (sid && STATES[sid]) {
        var st2 = STATES[sid];
        var nbrs = getNeighborsForSnap(sid, getActiveEra().snapshot).map(function (id) {
          return STATES[id] ? STATES[id].name : id;
        });
        showTooltip(
          "<strong>Nước " + escapeHtml(st2.name) + " (" + st2.hanzi + ")</strong><br/>" +
            (nbrs.length ? "Giáp ranh: " + escapeHtml(nbrs.join(", ")) : "Bấm xem thông tin"),
          e.clientX, e.clientY
        );
        return;
      }
    } else {
      canvasEl.style.cursor = "";
      clearHoverState();
    }
    hideTooltip();
  }

  canvasEl.addEventListener("pointermove", function (e) {
    pendingMoveEvent = { clientX: e.clientX, clientY: e.clientY, buttons: e.buttons };
    if (!moveRafId) {
      moveRafId = requestAnimationFrame(function () {
        moveRafId = 0;
        if (pendingMoveEvent) {
          var ev = pendingMoveEvent;
          pendingMoveEvent = null;
          processPointerMove(ev);
        }
      });
    }
  });

  canvasEl.addEventListener("pointerleave", function () {
    pendingMoveEvent = null;
    hideTooltip();
    canvasEl.style.cursor = "";
    clearHoverState();
    if (state.hoveredArrowFlagId) {
      state.hoveredArrowFlagId = null;
      rebuild3DFlags();
    }
  });

  canvasEl.addEventListener("click", function (e) {
    if (downPos && (Math.abs(e.clientX - downPos[0]) > 8 || Math.abs(e.clientY - downPos[1]) > 8)) {
      return; // was orbiting or panning
    }
    updateNdc(e.clientX, e.clientY);
    raycaster.setFromCamera(pointerNdc, camera);

    // Step 2: Aiming attack arrow target
    if (state.aimingFlagId) {
      var flAim = state.flags.find(function (f) { return f.id === state.aimingFlagId; });
      if (!flAim) { stopAimingArrow(); return; }
      if (state.layers.places) {
        var visPlacesAim = placeMeshes.filter(function (m) { return m.visible; });
        var hitPlacesAim = raycaster.intersectObjects(visPlacesAim, true);
        if (hitPlacesAim.length) {
          var poAim = hitPlacesAim[0].object;
          while (poAim && !poAim.userData.place) poAim = poAim.parent;
          if (poAim && poAim.userData.place) {
            commitArrowTarget(flAim, poAim.userData.place.lat, poAim.userData.place.lon);
            return;
          }
        }
      }
      var aimTerrain = raycastTerrainFast(raycaster.ray);
      if (aimTerrain) commitArrowTarget(flAim, aimTerrain.lat, aimTerrain.lon);
      return;
    }

    if (state.layers.flags && !state.flagMode) {
      if (arrowHandleMeshes.length) {
        var hitArrowClick = raycaster.intersectObjects(arrowHandleMeshes, false);
        if (hitArrowClick.length) {
          selectFlag(hitArrowClick[0].object.userData.flagId);
          return;
        }
      }
      var hitFlags = raycaster.intersectObjects(flagMeshes, true);
      if (hitFlags.length) {
        var fo = hitFlags[0].object;
        while (fo && !fo.userData.flag) fo = fo.parent;
        if (fo && fo.userData.flag) {
          selectFlag(fo.userData.id);
          return;
        }
      }
    }

    if (state.layers.places) {
      var visiblePlaces = placeMeshes.filter(function (m) { return m.visible; });
      var hitPlaces = raycaster.intersectObjects(visiblePlaces, true);
      if (hitPlaces.length) {
        var po = hitPlaces[0].object;
        while (po && !po.userData.place) po = po.parent;
        if (po && po.userData.place) {
          var pl = po.userData.place;
          if (state.flagMode) addFlag(pl.lat, pl.lon, pl.name, pl.id);
          else selectPlace(pl.id);
          return;
        }
      }
    }

    var hitTerrain = raycastTerrainFast(raycaster.ray);
    if (hitTerrain) {
      if (state.flagMode) {
        addFlag(hitTerrain.lat, hitTerrain.lon, null, null);
      } else {
        var sid = findStateAt(hitTerrain.lat, hitTerrain.lon, getActiveEra());
        var camDist = camera.position.distanceTo(controls.target);
        var tapScale = isMobileView() ? 1.45 : 1.05;
        var tapRadius = Math.max(0.14, Math.min(0.45, camDist * 0.003 * tapScale));
        var wl = state.layers.walls ? findWallAt(hitTerrain.lat, hitTerrain.lon, tapRadius * 1.15) : null;
        var rv = (!wl && state.layers.rivers) ? findRiverAt(hitTerrain.lat, hitTerrain.lon, tapRadius) : null;
        var lk = (!wl && !rv && state.layers.rivers) ? findLakeAt(hitTerrain.lat, hitTerrain.lon) : null;

        if (wl) {
          state.selectedPlaceId = null;
          state.selectedStateId = null;
          state.selectedFlagId = null;
          state.hoveredWallId = wl.id;
          state.hoveredRiverId = null;
          state.hoveredLakeId = null;
          redrawTerrainTexture(true);
          openInspector(
            "Trường Thành cổ",
            wl.name,
            wl.hanzi || "Phòng tuyến Chiến Quốc",
            '<p class="insp-note">' + escapeHtml(wl.blocks) + "</p>"
          );
          return;
        }
        if (rv) {
          var stRv = sid ? STATES[sid] : null;
          state.selectedPlaceId = null;
          state.selectedStateId = null;
          state.selectedFlagId = null;
          state.hoveredWallId = null;
          state.hoveredRiverId = rv.id;
          state.hoveredLakeId = null;
          redrawTerrainTexture(true);
          openInspector(
            "Sông cổ Chiến Quốc",
            rv.name,
            stRv ? "Đoạn chảy qua vùng " + stRv.name : "Thủy hệ Trung Hoa cổ đại",
            '<p class="insp-note">Tuyến thủy đạo chiến lược thời Chiến Quốc. Bạn có thể phóng to để theo dõi các cứ điểm và bến vượt dọc theo dòng sông.</p>'
          );
          return;
        }
        if (lk) {
          var stLk = sid ? STATES[sid] : null;
          state.selectedPlaceId = null;
          state.selectedStateId = null;
          state.selectedFlagId = null;
          state.hoveredWallId = null;
          state.hoveredRiverId = null;
          state.hoveredLakeId = lk.id;
          redrawTerrainTexture(true);
          openInspector(
            "Hồ đầm Chiến Quốc",
            lk.name,
            (lk.hanzi ? lk.hanzi + " · " : "") + (lk.modern || (stLk ? "Vùng " + stLk.name : "")),
            '<p class="insp-note">Vùng đầm lầy, hồ lớn tự nhiên tạo địa hình hiểm trở chia cắt đường hành quân bộ binh.</p>'
          );
          return;
        }

        state.hoveredWallId = null;
        state.hoveredRiverId = null;
        state.hoveredLakeId = null;
        if (sid) selectState(sid);
        else closeInspector();
      }
    }
  });

  function showTooltip(html, clientX, clientY) {
    var rect = mapContainer.getBoundingClientRect();
    tooltip.innerHTML = html;
    tooltip.classList.remove("hidden");
    var tx = clientX - rect.left + 12;
    var ty = clientY - rect.top + 12;
    if (tx + 260 > rect.width) tx = clientX - rect.left - 245;
    if (ty + 80 > rect.height) ty = clientY - rect.top - 72;
    tooltip.style.left = Math.max(6, tx) + "px";
    tooltip.style.top = Math.max(6, ty) + "px";
  }

  function hideTooltip() {
    tooltip.classList.add("hidden");
  }

  // === SIDEBAR & INSPECTOR ===
  function renderEraList() {
    var era = getActiveEra();
    activeBadge.textContent = era.year + " · " + era.phaseShort;
    if (mobileEraPill) mobileEraPill.textContent = era.year + " · " + era.phaseShort + " ▾";
    eraNoteBox.innerHTML =
      "<div><strong>" + escapeHtml(era.year + " (" + era.phase + "):") + "</strong> " + escapeHtml(era.note) + "</div>" +
      (era.keyEvents ? '<div class="era-events"><span>Mốc chính:</span> ' + escapeHtml(era.keyEvents) + "</div>" : "");
    btnPrevEra.disabled = state.eraIdx === 0;
    btnNextEra.disabled = state.eraIdx === ERAS.length - 1;

    eraList.innerHTML = "";
    ERAS.forEach(function (e, idx) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("role", "listitem");
      btn.className = "era-item" + (idx === state.eraIdx ? " active" : "");
      btn.innerHTML =
        '<div class="ei-top">' +
          '<span class="ei-badge">' + escapeHtml(e.year) + "</span>" +
          '<span class="ei-year">' + escapeHtml(e.phase) + "</span>" +
        "</div>" +
        '<div class="ei-title">' + escapeHtml(e.title) + "</div>";
      btn.addEventListener("click", function () { selectEra(idx, false); });
      eraList.appendChild(btn);
    });
    var activeItem = eraList.querySelector(".era-item.active");
    if (activeItem) activeItem.scrollIntoView({ block: "nearest" });
  }

  function selectEra(idx, shouldFocus) {
    if (idx < 0 || idx >= ERAS.length) return;
    state.eraIdx = idx;
    renderEraList();
    redrawTerrainTexture();
    if (state.selectedStateId) selectState(state.selectedStateId);
    else if (state.selectedPlaceId) selectPlace(state.selectedPlaceId);
    if (shouldFocus) focusBounds(ERAS[idx].focusBounds);
    if (isMobileView() && !sidebar.classList.contains("collapsed")) {
      setSidebarOpen(false);
    }
  }

  function renderFactionPicker() {
    factionPicker.innerHTML = "";
    FLAG_FACTIONS.forEach(function (fid) {
      var m = getFactionMeta(fid);
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "faction-btn" + (state.flagFaction === fid ? " active" : "");
      btn.innerHTML = '<span class="f-swatch" style="background:' + m.route + '"></span>' + escapeHtml(m.name);
      btn.addEventListener("click", function () {
        state.flagFaction = fid;
        renderFactionPicker();
        if (state.flagMode) updateModeBanner();
      });
      factionPicker.appendChild(btn);
    });
  }

  function renderFlagList() {
    flagCount.textContent = state.flags.length + " cờ";
    flagList.innerHTML = "";
    if (!state.flags.length) {
      flagList.innerHTML = '<div class="flag-empty">Chưa có cờ nào. Bấm <b>+ Cắm cờ &amp; hướng tiến công</b> rồi bấm thành trì hoặc mặt sa bàn, sau đó chọn điểm đích mũi tên.</div>';
      return;
    }

    state.flags.forEach(function (fl) {
      var m = getFactionMeta(fl.faction);
      var subText = fl.arrow ? describeArrow(fl) : "Chưa đặt mũi tên";
      var row = document.createElement("div");
      row.className = "flag-row" + (state.selectedFlagId === fl.id ? " selected" : "");
      row.innerHTML =
        '<span class="flag-num-dot" style="background:' + m.route + '">' + escapeHtml(m.hanzi || "軍") + "</span>" +
        '<div class="flag-row-meta"><strong>' + escapeHtml(fl.label) + "</strong><span>Phe " + escapeHtml(m.name) + " · " + escapeHtml(subText) + "</span></div>" +
        '<button type="button" class="flag-row-aim" title="Đặt / đổi hướng mũi tên">➤</button>' +
        '<button type="button" class="flag-row-del" title="Xóa cờ">×</button>';
      row.addEventListener("click", function (e) {
        if (e.target.classList.contains("flag-row-del") || e.target.classList.contains("flag-row-aim")) return;
        focusLatLon(fl.lat, fl.lon, 34);
        selectFlag(fl.id);
      });
      row.querySelector(".flag-row-aim").addEventListener("click", function (e) {
        e.stopPropagation();
        startAimingArrow(fl.id, false);
        if (isMobileView()) setSidebarOpen(false);
      });
      row.querySelector(".flag-row-del").addEventListener("click", function (e) {
        e.stopPropagation();
        deleteFlag(fl.id);
      });
      flagList.appendChild(row);
    });
  }

  function addFlag(lat, lon, autoName, placeId) {
    var faction = state.flagFaction;
    var meta = getFactionMeta(faction);
    var sameCount = state.flags.filter(function (f) { return f.faction === faction; }).length + 1;
    var custom = (flagLabelInput.value || "").trim();
    var label = custom || autoName || (meta.name + " " + sameCount);
    var id = "f_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
    var fl = { id: id, faction: faction, label: label, lat: lat, lon: lon, placeId: placeId || null, arrow: null };
    state.flags.push(fl);
    state.selectedFlagId = id;
    if (custom) flagLabelInput.value = "";
    saveFlags();
    rebuild3DFlags();
    renderFlagList();
    setFlagMode(false);
    startAimingArrow(id, true);
  }

  function deleteFlag(id) {
    if (state.aimingFlagId === id) stopAimingArrow();
    state.flags = state.flags.filter(function (f) { return f.id !== id; });
    if (state.selectedFlagId === id) {
      state.selectedFlagId = null;
      inspector.classList.add("hidden");
    }
    saveFlags();
    rebuild3DFlags();
    renderFlagList();
  }

  function startAimingArrow(flagId) {
    var fl = state.flags.find(function (f) { return f.id === flagId; });
    if (!fl) return;
    if (state.flagMode) setFlagMode(false);
    state.aimingFlagId = flagId;
    state.selectedFlagId = flagId;
    state.aimPreviewLatLon = null;
    mapContainer.classList.add("aim-mode");
    updateModeBanner();
    rebuild3DFlags();
    renderFlagList();
  }

  function stopAimingArrow() {
    if (!state.aimingFlagId) return;
    var fid = state.aimingFlagId;
    state.aimingFlagId = null;
    state.aimPreviewLatLon = null;
    mapContainer.classList.remove("aim-mode");
    disposeGroupDynamicGeos(previewArrowGroup);
    updateModeBanner();
    hideTooltip();
    requestRender();
    if (state.selectedFlagId === fid) selectFlag(fid);
  }

  function updateModeBanner() {
    if (state.aimingFlagId) {
      var fl = state.flags.find(function (f) { return f.id === state.aimingFlagId; });
      modeBanner.classList.remove("hidden");
      modeBannerText.textContent = "Chọn điểm đích tiến công cho " + (fl ? fl.label : "cờ") + " (bấm thành trì hoặc mặt sa bàn · Esc/Xong để bỏ qua)";
    } else if (state.flagMode) {
      var m = getFactionMeta(state.flagFaction);
      modeBanner.classList.remove("hidden");
      modeBannerText.textContent = "Đang cắm cờ phe " + m.name + " — bấm lên thành trì hoặc mặt sa bàn để cắm gốc cờ.";
    } else {
      modeBanner.classList.add("hidden");
    }
  }

  function setFlagMode(on) {
    if (on && state.aimingFlagId) stopAimingArrow();
    state.flagMode = on;
    btnFlagMode.classList.toggle("active", on);
    btnSidebarFlag.classList.toggle("placing", on);
    btnSidebarFlag.textContent = on ? "✓ Đang cắm cờ (bấm để dừng)" : "+ Cắm cờ & hướng tiến công";
    mapContainer.classList.toggle("flag-mode", on);
    updateModeBanner();
  }

  function openInspector(kind, title, sub, bodyHtml) {
    inspKind.textContent = kind;
    inspTitle.textContent = title;
    inspSub.textContent = sub;
    inspBody.innerHTML = bodyHtml;
    inspector.classList.remove("hidden");
  }

  function closeInspector() {
    inspector.classList.add("hidden");
    var had = state.selectedStateId || state.selectedPlaceId || state.selectedFlagId || state.hoveredWallId || state.hoveredRiverId || state.hoveredLakeId;
    state.selectedStateId = null;
    state.selectedPlaceId = null;
    state.selectedFlagId = null;
    state.hoveredWallId = null;
    state.hoveredRiverId = null;
    state.hoveredLakeId = null;
    if (had) {
      redrawTerrainTexture();
      rebuild3DFlags();
      renderFlagList();
    }
  }

  function selectState(stateId) {
    var st = STATES[stateId];
    var era = getActiveEra();
    var snap = POLITIES.snapshots[era.snapshot];
    if (!st || !snap || !snap[stateId]) return;

    state.selectedStateId = stateId;
    state.selectedPlaceId = null;
    state.selectedFlagId = null;

    var nbrs = getNeighborsForSnap(stateId, era.snapshot);
    var controlled = PLACES.filter(function (pl) {
      return findStateAt(pl.lat, pl.lon, era) === stateId;
    }).map(function (pl) { return pl.name; });

    var nbrHtml = nbrs.map(function (nid) {
      var n = STATES[nid];
      if (!n) return "";
      return '<button type="button" class="neighbor-pill" data-nbr="' + nid + '" style="background:' + n.fill + '">' + escapeHtml(n.name) + "</button>";
    }).join("");

    var html =
      '<div class="insp-kv"><span>Mốc thời gian</span><strong>' + escapeHtml(era.year + " · " + era.phaseShort) + "</strong></div>" +
      "<div>" + escapeHtml(st.summary) + "</div>" +
      '<div><div class="insp-section-title">Giáp ranh với (' + nbrs.length + ' nước)</div><div class="neighbor-pills">' + (nbrHtml || "<span>Không có</span>") + "</div></div>" +
      '<div><div class="insp-section-title">Thành trì &amp; cửa ải đang giữ (' + controlled.length + ')</div><div style="font-size:11.5px;color:var(--ink-soft)">' + escapeHtml(controlled.join(", ") || "Không có cứ điểm lớn.") + "</div></div>";

    openInspector("Chư hầu Liệt Quốc", "Nước " + st.name, st.hanzi + " · " + era.title, html);
    inspBody.querySelectorAll("[data-nbr]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        selectState(btn.getAttribute("data-nbr"));
      });
    });

    redrawTerrainTexture();
  }

  function selectPlace(placeId) {
    var pl = placeById[placeId];
    if (!pl) return;
    state.selectedPlaceId = placeId;
    state.selectedStateId = null;
    state.selectedFlagId = null;

    var era = getActiveEra();
    var ownerId = findStateAt(pl.lat, pl.lon, era);
    var owner = ownerId ? STATES[ownerId] : null;
    var typeMap = {
      capital: "Kinh đô",
      fortress: "Thành lớn / Trọng trấn",
      pass: "Cửa ải chiến lược",
      battle: "Chiến trường lịch sử",
      special: "Địa điểm đặc biệt"
    };

    var html =
      '<div class="insp-kv"><span>Kiểm soát (' + escapeHtml(era.year) + ")</span><strong>" + escapeHtml(owner ? owner.name + " (" + owner.hanzi + ")" : "Ngoài biên") + "</strong></div>" +
      '<div class="insp-kv"><span>Địa danh nay</span><strong>' + escapeHtml(pl.modern) + "</strong></div>" +
      "<div>" + escapeHtml(pl.note) + "</div>" +
      '<div class="insp-actions-row">' +
        '<button type="button" class="primary-btn" id="insp-plant-flag">Cắm cờ tại đây</button>' +
        '<button type="button" class="nav-btn" id="insp-zoom-place">Phóng sát 3D</button>' +
      "</div>";

    openInspector(typeMap[pl.type] || "Cứ điểm", pl.name, pl.hanzi + " · " + pl.modern, html);
    document.getElementById("insp-plant-flag").addEventListener("click", function () {
      addFlag(pl.lat, pl.lon, pl.name, pl.id);
    });
    document.getElementById("insp-zoom-place").addEventListener("click", function () {
      focusLatLon(pl.lat, pl.lon, 26);
    });

    redrawTerrainTexture();
  }

  function selectFlag(flagId) {
    var fl = state.flags.find(function (f) { return f.id === flagId; });
    if (!fl) return;
    state.selectedFlagId = flagId;
    state.selectedPlaceId = null;
    state.selectedStateId = null;
    var meta = getFactionMeta(fl.faction);

    var opts = FLAG_FACTIONS.map(function (fid) {
      var m = getFactionMeta(fid);
      return '<option value="' + fid + '"' + (fid === fl.faction ? " selected" : "") + ">" + escapeHtml(m.name) + "</option>";
    }).join("");

    var arrowInfo = describeArrow(fl);
    var arrowHtml =
      '<div>' +
        '<div class="insp-section-title">Mũi tên tiến công</div>' +
        '<div class="insp-kv"><span>Hướng &amp; cự ly</span><strong id="insp-arrow-readout">' + escapeHtml(arrowInfo) + "</strong></div>" +
        (fl.arrow
          ? '<div class="arrow-range-row" style="margin-top:6px;">' +
              '<input id="insp-arrow-curve" type="range" min="-100" max="100" step="5" value="' + fl.arrow.curve + '" />' +
              '<div class="arrow-range-ticks"><span>Cong trái</span><span>Thẳng</span><span>Cong phải</span></div>' +
            "</div>"
          : "") +
        '<div class="insp-actions-row" style="margin-top:6px;">' +
          '<button type="button" class="insp-btn-subtle" id="insp-arrow-aim">' + (fl.arrow ? "Đổi hướng" : "Đặt hướng") + "</button>" +
          (fl.arrow ? '<button type="button" class="insp-btn-subtle" id="insp-arrow-del" style="color:var(--accent)">Xóa mũi tên</button>' : "") +
        "</div>" +
      "</div>";

    var html =
      '<div><div class="insp-section-title">Tên cờ / tướng lĩnh</div><input id="insp-flag-name" class="insp-edit-input" value="' + escapeHtml(fl.label) + '" maxlength="32" /></div>' +
      '<div><div class="insp-section-title">Phe</div><select id="insp-flag-faction" class="insp-edit-input">' + opts + "</select></div>" +
      '<div class="insp-kv"><span>Gốc cờ</span><strong>' + fl.lat.toFixed(2) + "°, " + fl.lon.toFixed(2) + "°</strong></div>" +
      arrowHtml +
      '<div class="insp-actions-row">' +
        '<button type="button" class="primary-btn" id="insp-flag-save">Lưu sửa</button>' +
        '<button type="button" class="nav-btn" id="insp-flag-del" style="color:var(--accent)">Xóa cờ</button>' +
      "</div>";

    openInspector("Cờ & mũi tên tiến công", fl.label, "Phe " + meta.name, html);

    var curveSlider = document.getElementById("insp-arrow-curve");
    if (curveSlider) {
      curveSlider.addEventListener("input", function () {
        if (!fl.arrow) return;
        fl.arrow.curve = Number(curveSlider.value);
        rebuild3DFlags();
      });
      curveSlider.addEventListener("change", function () {
        saveFlags();
      });
    }
    document.getElementById("insp-arrow-aim").addEventListener("click", function () {
      startAimingArrow(fl.id);
    });
    var delArrowBtn = document.getElementById("insp-arrow-del");
    if (delArrowBtn) {
      delArrowBtn.addEventListener("click", function () {
        fl.arrow = null;
        saveFlags();
        rebuild3DFlags();
        renderFlagList();
        selectFlag(fl.id);
      });
    }
    document.getElementById("insp-flag-save").addEventListener("click", function () {
      var nm = document.getElementById("insp-flag-name").value.trim();
      var nf = document.getElementById("insp-flag-faction").value;
      if (nm) fl.label = nm;
      fl.faction = nf;
      saveFlags();
      rebuild3DFlags();
      renderFlagList();
      selectFlag(fl.id);
    });
    document.getElementById("insp-flag-del").addEventListener("click", function () {
      deleteFlag(fl.id);
    });

    rebuild3DFlags();
    renderFlagList();
  }

  // Search
  function performSearch(query) {
    var q = stripDiacritics(query);
    searchClear.classList.toggle("hidden", !query);
    if (!q) {
      searchResults.classList.add("hidden");
      searchResults.innerHTML = "";
      return;
    }

    var pMatches = PLACES.filter(function (pl) {
      return (
        stripDiacritics(pl.name).indexOf(q) !== -1 ||
        stripDiacritics(pl.modern).indexOf(q) !== -1 ||
        (pl.hanzi && pl.hanzi.indexOf(query.trim()) !== -1)
      );
    }).slice(0, 8);

    var snap = POLITIES.snapshots[getActiveEra().snapshot] || {};
    var sMatches = Object.keys(snap).map(function (id) { return STATES[id]; }).filter(function (st) {
      return st && (stripDiacritics(st.name).indexOf(q) !== -1 || (st.hanzi && st.hanzi.indexOf(query.trim()) !== -1));
    }).slice(0, 4);

    var wMatches = [];
    (GEO.lakes || []).forEach(function (lk) {
      if (stripDiacritics(lk.name).indexOf(q) !== -1 || stripDiacritics(lk.modern || "").indexOf(q) !== -1 || (lk.hanzi && lk.hanzi.indexOf(query.trim()) !== -1)) {
        wMatches.push({ kind: "lake", id: lk.id, name: lk.name, sub: lk.modern || "Hồ đầm Chiến Quốc", lat: lk.labelAt[0], lon: lk.labelAt[1] });
      }
    });
    (GEO.rivers || []).forEach(function (rv) {
      if (stripDiacritics(rv.name).indexOf(q) !== -1) {
        wMatches.push({ kind: "river", id: rv.id, name: rv.name, sub: "Sông ngòi Chiến Quốc", lat: rv.labelAt[0], lon: rv.labelAt[1] });
      }
    });
    (GEO.walls || []).forEach(function (wl) {
      if (stripDiacritics(wl.name).indexOf(q) !== -1 || stripDiacritics(wl.blocks || "").indexOf(q) !== -1 || (wl.hanzi && wl.hanzi.indexOf(query.trim()) !== -1)) {
        wMatches.push({ kind: "wall", id: wl.id, name: wl.name + (wl.hanzi ? " (" + wl.hanzi + ")" : ""), sub: wl.blocks, lat: wl.labelAt[0], lon: wl.labelAt[1] });
      }
    });
    wMatches = wMatches.slice(0, 6);

    if (!pMatches.length && !sMatches.length && !wMatches.length) {
      searchResults.innerHTML = '<div class="search-empty">Không tìm thấy địa danh hoặc nước phù hợp.</div>';
      searchResults.classList.remove("hidden");
      return;
    }

    var html = "";
    if (sMatches.length) {
      html += '<div class="search-group-title">Chư hầu</div>';
      sMatches.forEach(function (st) {
        html += '<button type="button" class="search-item" data-srch-state="' + st.id + '"><strong>Nước ' + escapeHtml(st.name) + " (" + st.hanzi + ")</strong><span>Phóng tới lãnh thổ</span></button>";
      });
    }
    if (pMatches.length) {
      html += '<div class="search-group-title">Thành trì &amp; cửa ải</div>';
      pMatches.forEach(function (pl) {
        html += '<button type="button" class="search-item" data-srch-place="' + pl.id + '"><strong>' + escapeHtml(pl.name) + " (" + pl.hanzi + ")</strong><span>" + escapeHtml(pl.modern) + "</span></button>";
      });
    }
    if (wMatches.length) {
      html += '<div class="search-group-title">Trường Thành, sông ngòi &amp; hồ đầm</div>';
      wMatches.forEach(function (wm, idx) {
        html += '<button type="button" class="search-item" data-srch-water="' + idx + '"><strong>' + escapeHtml(wm.name) + "</strong><span>" + escapeHtml(wm.sub) + "</span></button>";
      });
    }
    searchResults.innerHTML = html;
    searchResults.classList.remove("hidden");

    searchResults.querySelectorAll("[data-srch-state]").forEach(function (b) {
      b.addEventListener("click", function () {
        var sid = b.getAttribute("data-srch-state");
        searchResults.classList.add("hidden");
        selectState(sid);
        var feat = snap[sid];
        if (feat && feat.anchor) focusLatLon(feat.anchor[1], feat.anchor[0], 54);
      });
    });
    searchResults.querySelectorAll("[data-srch-place]").forEach(function (b) {
      b.addEventListener("click", function () {
        var pid = b.getAttribute("data-srch-place");
        var pl = placeById[pid];
        searchResults.classList.add("hidden");
        if (!pl) return;
        focusLatLon(pl.lat, pl.lon, 30);
        selectPlace(pid);
      });
    });
    searchResults.querySelectorAll("[data-srch-water]").forEach(function (b) {
      b.addEventListener("click", function () {
        var wm = wMatches[Number(b.getAttribute("data-srch-water"))];
        searchResults.classList.add("hidden");
        if (!wm) return;
        if (wm.kind === "wall") {
          if (!state.layers.walls) {
            state.layers.walls = true;
            var wChk = layersPopover.querySelector('input[data-layer="walls"]');
            if (wChk) wChk.checked = true;
          }
          state.hoveredWallId = wm.id;
          state.hoveredRiverId = null;
          state.hoveredLakeId = null;
        } else {
          if (!state.layers.rivers) {
            state.layers.rivers = true;
            var rChk = layersPopover.querySelector('input[data-layer="rivers"]');
            if (rChk) rChk.checked = true;
          }
          state.hoveredWallId = null;
          state.hoveredRiverId = wm.kind === "river" ? wm.id : null;
          state.hoveredLakeId = wm.kind === "lake" ? wm.id : null;
        }
        redrawTerrainTexture();
        focusLatLon(wm.lat, wm.lon, 38);
      });
    });
  }

  function setHypsometricMode(on) {
    state.layers.hypsometric = !!on;
    btnHypso.classList.toggle("active", state.layers.hypsometric);
    hypsoLegend.classList.toggle("hidden", !state.layers.hypsometric);
    var chk = layersPopover.querySelector('input[data-layer="hypsometric"]');
    if (chk) chk.checked = state.layers.hypsometric;
    redrawTerrainTexture();
  }

  // Bind UI & Resize & Render Loop
  function bindUI() {
    document.getElementById("btn-toggle-sidebar").addEventListener("click", function () {
      setSidebarOpen(sidebar.classList.contains("collapsed"));
    });

    if (sidebarBackdrop) {
      sidebarBackdrop.addEventListener("click", function () {
        setSidebarOpen(false);
      });
    }

    if (mobileEraPill) {
      mobileEraPill.addEventListener("click", function () {
        setSidebarOpen(sidebar.classList.contains("collapsed"));
      });
    }

    document.getElementById("btn-toggle-legend").addEventListener("click", function (e) {
      state.legendCollapsed = !state.legendCollapsed;
      document.getElementById("legend-body").classList.toggle("hidden", state.legendCollapsed);
      e.currentTarget.textContent = state.legendCollapsed ? "+" : "−";
    });

    btnPrevEra.addEventListener("click", function () { selectEra(state.eraIdx - 1, false); });
    btnNextEra.addEventListener("click", function () { selectEra(state.eraIdx + 1, false); });
    btnFitEra.addEventListener("click", function () { focusBounds(getActiveEra().focusBounds); });

    btnFlagMode.addEventListener("click", function () { setFlagMode(!state.flagMode); });
    btnSidebarFlag.addEventListener("click", function () {
      setFlagMode(!state.flagMode);
      if (isMobileView() && state.flagMode) setSidebarOpen(false);
    });
    modeBannerClose.addEventListener("click", function () {
      if (state.aimingFlagId) stopAimingArrow();
      else setFlagMode(false);
    });

    btnClearFlags.addEventListener("click", function () {
      if (!state.flags.length) return;
      if (state.aimingFlagId) stopAimingArrow();
      state.flags = [];
      state.selectedFlagId = null;
      inspector.classList.add("hidden");
      saveFlags();
      rebuild3DFlags();
      renderFlagList();
    });

    btnViewMode.addEventListener("click", function () {
      state.is3DAngle = !state.is3DAngle;
      btnViewMode.textContent = state.is3DAngle ? "Góc 3D" : "Nhìn 2D";
      var t = controls.target.clone();
      var dist = camera.position.distanceTo(t);
      var nextCam = state.is3DAngle
        ? new THREE.Vector3(t.x, t.y + dist * 0.78, t.z + dist * 0.62)
        : new THREE.Vector3(t.x, t.y + dist, t.z + 0.15);
      flyCameraTo(t, nextCam, 480);
    });

    document.getElementById("btn-zoom-in").addEventListener("click", function () {
      var dir = camera.position.clone().sub(controls.target);
      var nextLen = Math.max(controls.minDistance, dir.length() * 0.75);
      dir.setLength(nextLen);
      flyCameraTo(controls.target.clone(), controls.target.clone().add(dir), 280);
    });

    document.getElementById("btn-zoom-out").addEventListener("click", function () {
      var dir = camera.position.clone().sub(controls.target);
      var nextLen = Math.min(controls.maxDistance, dir.length() * 1.32);
      dir.setLength(nextLen);
      flyCameraTo(controls.target.clone(), controls.target.clone().add(dir), 280);
    });

    document.getElementById("btn-reset-view").addEventListener("click", resetCamera);
    document.getElementById("insp-close").addEventListener("click", closeInspector);
    compassBtn.addEventListener("click", function () {
      var t = controls.target.clone();
      var offset = camera.position.clone().sub(t);
      var dist = offset.length();
      var horiz = Math.hypot(offset.x, offset.z);
      var nextCam = new THREE.Vector3(t.x, t.y + offset.y, t.z + Math.max(0.15, horiz));
      nextCam.sub(t).setLength(dist).add(t);
      flyCameraTo(t, nextCam, 420);
    });

    // Layers menu
    btnLayers.addEventListener("click", function (e) {
      e.stopPropagation();
      layersPopover.classList.toggle("hidden");
    });
    layersPopover.addEventListener("click", function (e) { e.stopPropagation(); });
    document.addEventListener("click", function () {
      layersPopover.classList.add("hidden");
      if (!searchInput.matches(":focus")) searchResults.classList.add("hidden");
    });

    btnHypso.addEventListener("click", function () {
      setHypsometricMode(!state.layers.hypsometric);
    });

    layersPopover.querySelectorAll("input[data-layer]").forEach(function (chk) {
      chk.addEventListener("change", function (e) {
        var key = e.target.getAttribute("data-layer");
        if (key === "hypsometric") {
          setHypsometricMode(e.target.checked);
          return;
        }
        state.layers[key] = e.target.checked;
        if (key === "rivers" && !state.layers.rivers) {
          state.hoveredRiverId = null;
          state.hoveredLakeId = null;
        }
        if (key === "walls" && !state.layers.walls) {
          state.hoveredWallId = null;
        }
        if (key === "borders" || key === "rivers" || key === "roads" || key === "walls") redrawTerrainTexture();
        if (key === "flags") rebuild3DFlags();
        if (key === "places") markShadowDirty();
        requestRender();
      });
    });

    searchInput.addEventListener("input", function (e) { performSearch(e.target.value); });
    searchInput.addEventListener("focus", function (e) { if (e.target.value.trim()) performSearch(e.target.value); });
    searchClear.addEventListener("click", function () {
      searchInput.value = "";
      performSearch("");
      searchInput.focus();
    });

    window.addEventListener("resize", handleResize);
    window.addEventListener("keydown", function (e) {
      if (document.activeElement === searchInput || document.activeElement === flagLabelInput) {
        if (e.key === "Escape") {
          searchResults.classList.add("hidden");
          document.activeElement.blur();
        }
        return;
      }
      if (e.key === "ArrowLeft") selectEra(state.eraIdx - 1, false);
      else if (e.key === "ArrowRight") selectEra(state.eraIdx + 1, false);
      else if (e.key === "Escape") {
        if (state.aimingFlagId) stopAimingArrow();
        else if (state.flagMode) setFlagMode(false);
        else closeInspector();
      }
    });

    controls.addEventListener("change", requestRender);
  }

  function handleResize() {
    var w = mapContainer.clientWidth;
    var h = mapContainer.clientHeight;
    if (!w || !h) return;
    viewW = w;
    viewH = h;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    requestRender();
  }

  function animate() {
    requestAnimationFrame(animate);
    controls.update();
    var moved =
      camera.position.distanceToSquared(lastCamPos) > 1e-6 ||
      controls.target.distanceToSquared(lastCamTarget) > 1e-6;
    if (!moved && !dirtyRender && !camAnim) return;

    dirtyRender = false;
    lastCamPos.copy(camera.position);
    lastCamTarget.copy(controls.target);

    var dx = camera.position.x - controls.target.x;
    var dz = camera.position.z - controls.target.z;
    var deg = (Math.atan2(dx, dz) * 180) / Math.PI;
    if (isNaN(lastCompassDeg) || Math.abs(deg - lastCompassDeg) >= 0.1) {
      lastCompassDeg = deg;
      compassDial.style.transform = "rotate(" + deg.toFixed(1) + "deg)";
    }
    renderer.render(scene, camera);
    updateProjectedLabels();
  }

  function init() {
    if (isMobileView()) {
      sidebar.classList.add("collapsed");
      state.legendCollapsed = true;
      document.getElementById("legend-body").classList.add("hidden");
      document.getElementById("btn-toggle-legend").textContent = "+";
    }
    renderEraList();
    renderFactionPicker();
    renderFlagList();
    redrawTerrainTexture();
    rebuild3DFlags();
    bindUI();
    handleResize();
    animate();
  }

  init();
})();
