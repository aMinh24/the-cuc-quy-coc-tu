/* Refined historical Warring States geography: coastline, bathymetry, lakes, rivers, and shaded mountain relief */
window.QCT_GEO = (function () {
  var VIEW_W = 1200;
  var VIEW_H = 900;
  var LON_MIN = 101.2;
  var LON_MAX = 124.2;
  var LAT_MIN = 26.6;
  var LAT_MAX = 42.6;
  var COS_REF = Math.cos((34.5 * Math.PI) / 180);

  var rawW = (LON_MAX - LON_MIN) * COS_REF;
  var rawH = LAT_MAX - LAT_MIN;
  var scale = Math.min(VIEW_W / rawW, VIEW_H / rawH);
  var padX = (VIEW_W - rawW * scale) / 2;
  var padY = (VIEW_H - rawH * scale) / 2;

  function project(lat, lon) {
    var x = padX + (lon - LON_MIN) * COS_REF * scale;
    var y = padY + (LAT_MAX - lat) * scale;
    return [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
  }

  function unproject(x, y) {
    var lon = LON_MIN + (x - padX) / (COS_REF * scale);
    var lat = LAT_MAX - (y - padY) / scale;
    return [lat, lon];
  }

  function haversineKm(lat1, lon1, lat2, lon2) {
    var R = 6371;
    var dLat = ((lat2 - lat1) * Math.PI) / 180;
    var dLon = ((lon2 - lon1) * Math.PI) / 180;
    var a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function kmPerSvgUnit() {
    var p1 = unproject(VIEW_W / 2, VIEW_H / 2);
    var p2 = unproject(VIEW_W / 2 + 100, VIEW_H / 2);
    return haversineKm(p1[0], p1[1], p2[0], p2[1]) / 100;
  }

  // Endpoint-preserving Chaikin smoothing for organic curves
  function chaikinOpen(pts, iterations) {
    var curr = pts.slice();
    var iters = iterations === undefined ? 2 : iterations;
    for (var it = 0; it < iters; it++) {
      if (curr.length < 3) break;
      var next = [curr[0]];
      for (var i = 0; i < curr.length - 1; i++) {
        var a = curr[i];
        var b = curr[i + 1];
        next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
        next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
      }
      next.push(curr[curr.length - 1]);
      curr = next;
    }
    return curr;
  }

  function ptsToSvgPath(pts, closed) {
    if (!pts || !pts.length) return "";
    var parts = [];
    for (var i = 0; i < pts.length; i++) {
      var p = project(pts[i][0], pts[i][1]);
      parts.push((i === 0 ? "M" : "L") + p[0] + " " + p[1]);
    }
    if (closed) parts.push("Z");
    return parts.join(" ");
  }

  function smoothPath(pts) {
    if (!pts || pts.length < 2) return "";
    var s = [];
    for (var i = 0; i < pts.length; i++) {
      s.push(project(pts[i][0], pts[i][1]));
    }
    if (s.length === 2) {
      return "M" + s[0][0] + " " + s[0][1] + " L" + s[1][0] + " " + s[1][1];
    }
    var d = "M" + s[0][0] + " " + s[0][1];
    for (var j = 1; j < s.length - 1; j++) {
      var mx = (s[j][0] + s[j + 1][0]) / 2;
      var my = (s[j][1] + s[j + 1][1]) / 2;
      d += " Q" + s[j][0] + " " + s[j][1] + " " + mx.toFixed(1) + " " + my.toFixed(1);
    }
    var last = s[s.length - 1];
    d += " L" + last[0] + " " + last[1];
    return d;
  }

  // Smooth mainland coastline extending well outside viewport on west/north/south
  var landPolygonRaw = [
    [47.5, 95.0],
    [47.5, 130.0],
    [42.2, 126.8],
    [41.8, 121.8],
    [40.7, 122.2], // Liaodong bay east
    [39.8, 121.7],
    [38.9, 121.2], // Liaodong tip
    [39.7, 121.1],
    [40.5, 121.6],
    [40.9, 121.0],
    [40.1, 119.9],
    [39.4, 119.3],
    [39.02, 117.65], // Old Yellow River mouth
    [38.45, 117.52],
    [37.82, 117.95],
    [37.28, 118.92],
    [37.45, 119.85],
    [37.82, 120.78], // Shandong north cape
    [37.56, 121.65],
    [37.44, 122.52], // Rongcheng east cape
    [36.92, 122.38],
    [36.68, 121.48],
    [36.35, 120.78],
    [36.02, 120.28], // Jiaozhou
    [35.42, 119.62],
    [34.95, 119.35], // Haizhou bay (Qi-Chu)
    [34.35, 119.72],
    [33.75, 120.48],
    [32.92, 120.92],
    [32.15, 121.38],
    [31.78, 121.88], // Yangtze north mouth
    [31.28, 121.92],
    [30.58, 121.28], // Hangzhou bay
    [30.08, 121.92],
    [29.38, 122.02],
    [28.58, 121.68],
    [27.92, 121.05],
    [27.5, 120.7],
    [26.2, 119.8],
    [23.0, 118.0],
    [23.0, 95.0]
  ];

  // Historical major lakes & marshes
  var lakes = [
    {
      id: "yunmeng_dongting",
      name: "Đầm Vân Mộng (Vân Mộng Trạch)",
      hanzi: "雲夢澤",
      modern: "Đồng bằng Giang Hán – Động Đình, Hồ Bắc / Hồ Nam",
      labelAt: [29.60, 112.90],
      points: [
        [30.15, 112.35], [30.28, 112.88], [30.18, 113.45],
        [29.85, 113.68], [29.38, 113.45], [28.98, 113.02],
        [28.92, 112.52], [29.32, 112.18], [29.78, 112.15]
      ]
    },
    {
      id: "taihu",
      name: "Thái Hồ",
      hanzi: "太湖",
      modern: "Giang Tô – Chiết Giang",
      labelAt: [31.18, 120.15],
      points: [
        [31.48, 119.95], [31.52, 120.38], [31.22, 120.52],
        [30.92, 120.32], [30.95, 119.92], [31.25, 119.85]
      ]
    }
  ];

  // Historical Warring States rivers
  var rivers = [
    {
      id: "huanghe",
      name: "Hoàng Hà (cổ đạo)",
      width: 3.1,
      labelAt: [38.9, 111.0],
      secondaryLabelAt: [35.0, 111.8],
      thirdLabelAt: [37.45, 116.25],
      points: [
        [37.6, 105.5], [39.0, 106.5], [40.4, 107.6], [40.8, 109.2],
        [40.5, 111.0], [39.4, 111.2], [38.3, 110.75], [37.0, 110.5],
        [36.05, 110.5], [35.48, 110.48], [34.85, 110.38], [34.58, 110.28],
        [34.68, 110.95], [34.85, 111.65], [34.88, 112.44], [34.95, 113.35],
        [35.05, 114.08], [35.42, 114.68], [35.75, 115.05], [36.25, 115.32],
        [36.85, 115.65], [37.45, 116.12], [38.08, 116.65], [38.58, 117.15],
        [39.02, 117.65]
      ]
    },
    {
      id: "yangtze",
      name: "Trường Giang",
      width: 3.0,
      labelAt: [30.1, 110.1],
      secondaryLabelAt: [30.9, 117.5],
      points: [
        [28.5, 102.0], [28.7, 104.5], [29.56, 106.55], [30.2, 108.1],
        [30.8, 109.8], [30.65, 111.3], [30.35, 112.18], [29.9, 113.1],
        [30.58, 114.3], [29.9, 115.6], [30.5, 116.9], [31.3, 118.2],
        [32.1, 119.5], [31.82, 121.6]
      ]
    },
    {
      id: "weishui",
      name: "Vị Thủy",
      width: 1.7,
      labelAt: [34.25, 107.8],
      points: [
        [34.7, 105.5], [34.5, 106.6], [34.4, 107.6],
        [34.34, 108.85], [34.47, 109.45], [34.58, 110.28]
      ]
    },
    {
      id: "fenhe",
      name: "Phần Thủy",
      width: 1.5,
      labelAt: [36.9, 111.85],
      points: [
        [38.2, 112.1], [37.72, 112.46], [36.9, 111.9],
        [36.1, 111.45], [35.62, 111.35], [35.3, 110.48]
      ]
    },
    {
      id: "luoqin",
      name: "Lạc Thủy (Tần)",
      width: 1.35,
      labelAt: [36.1, 109.35],
      points: [
        [37.1, 108.6], [36.4, 109.3], [35.6, 109.8],
        [35.0, 109.95], [34.76, 110.12]
      ]
    },
    {
      id: "hanshui",
      name: "Hán Thủy",
      width: 1.9,
      labelAt: [32.35, 110.6],
      points: [
        [33.07, 106.95], [32.8, 108.2], [32.6, 109.6],
        [32.4, 110.9], [32.02, 112.15], [31.3, 112.6], [30.58, 114.28]
      ]
    },
    {
      id: "huaihe",
      name: "Hoài Thủy",
      width: 1.9,
      labelAt: [32.42, 115.6],
      points: [
        [32.5, 113.5], [32.25, 114.8], [32.45, 116.0],
        [32.62, 116.82], [32.95, 117.7], [33.55, 119.0], [34.15, 120.2]
      ]
    },
    {
      id: "jishui",
      name: "Tế Thủy",
      width: 1.5,
      labelAt: [36.4, 117.15],
      points: [
        [35.02, 114.1], [35.25, 115.2], [35.72, 116.25],
        [36.5, 116.95], [37.05, 117.65], [37.25, 118.4]
      ]
    },
    {
      id: "yishui",
      name: "Dịch Thủy",
      width: 1.3,
      labelAt: [39.25, 115.95],
      points: [
        [39.42, 114.85], [39.35, 115.5], [39.18, 116.4], [39.06, 117.4]
      ]
    },
    {
      id: "zhanghe",
      name: "Chương Thủy",
      width: 1.25,
      labelAt: [36.28, 114.0],
      points: [
        [36.38, 112.95], [36.33, 113.7], [36.3, 114.5], [36.65, 115.2]
      ]
    },
    {
      id: "jialing",
      name: "Gia Lăng Giang",
      width: 1.4,
      labelAt: [31.5, 106.0],
      points: [
        [33.2, 105.6], [32.1, 106.0], [30.9, 106.1], [29.56, 106.55]
      ]
    }
  ];

  // Topographic shaded mountain relief bands (smooth spine curves + mass width)
  var mountains = [
    {
      name: "Tần Lĩnh",
      labelAt: [33.58, 107.65],
      massWidth: 22,
      spine: [[33.86, 106.1], [33.88, 107.3], [33.82, 108.5], [33.76, 109.7], [33.72, 110.2]]
    },
    {
      name: "Thái Hành Sơn",
      labelAt: [37.05, 113.25],
      massWidth: 24,
      spine: [[38.65, 114.02], [37.85, 113.85], [37.05, 113.62], [36.2, 113.38], [35.42, 113.02]]
    },
    {
      name: "Lữ Lương Sơn",
      labelAt: [37.25, 110.88],
      massWidth: 18,
      spine: [[38.3, 111.3], [37.45, 111.15], [36.55, 111.0]]
    },
    {
      name: "Hào Sơn",
      labelAt: [34.28, 111.38],
      massWidth: 14,
      spine: [[34.4, 110.95], [34.42, 111.5], [34.38, 111.98]]
    },
    {
      name: "Tung Sơn",
      labelAt: [33.98, 112.55],
      massWidth: 12,
      spine: [[34.36, 112.68], [34.34, 113.12]]
    },
    {
      name: "Đại Ba Sơn",
      labelAt: [32.02, 108.75],
      massWidth: 22,
      spine: [[32.35, 107.2], [32.15, 108.35], [31.95, 109.3], [31.62, 110.25]]
    },
    {
      name: "Thái Sơn",
      labelAt: [36.32, 117.52],
      massWidth: 13,
      spine: [[36.26, 116.95], [36.22, 117.55]]
    },
    {
      name: "Đại Biệt Sơn",
      labelAt: [31.22, 115.65],
      massWidth: 18,
      spine: [[31.72, 114.15], [31.35, 115.10], [31.12, 115.85], [30.85, 116.45]]
    }
  ];

  // Major Warring States Trunk Roads / Military Pass Corridors (Quan Đạo)
  var roads = [
    {
      id: "road_hao_han",
      name: "Hào Hàm Đông Đạo (Quan Trung – Lạc Dương – Trung Nguyên)",
      points: [
        [34.52, 107.39], // Ung Thành
        [34.38, 108.87], // Hàm Dương
        [34.62, 109.28], // Lịch Dương
        [34.57, 110.09], // Âm Tấn (Đồng Quan)
        [34.63, 110.92], // Hàm Cốc Quan
        [34.51, 112.18], // Nghi Dương
        [34.67, 112.45], // Lạc Dương
        [34.85, 113.16], // Hổ Lao Quan
        [34.82, 113.23], // Thành Cao
        [34.79, 113.38], // Huỳnh Dương
        [34.80, 114.35], // Đại Lương
        [34.43, 115.07], // Tương Lăng
        [34.38, 115.62], // Tuy Dương
        [34.26, 117.18]  // Bành Thành
      ]
    },
    {
      id: "road_vu_quan",
      name: "Vũ Quan – Nam Dương Đạo (Tần – Sở)",
      points: [
        [34.38, 108.87], // Hàm Dương
        [34.16, 109.32], // Lam Điền
        [34.04, 109.78], // Nghiêu Quan
        [33.70, 110.33], // Thương Ư
        [33.63, 110.67], // Vũ Quan
        [33.14, 111.49], // Đan Dương
        [33.00, 112.53], // Uyển Thành
        [31.72, 112.26], // Yên Thành
        [30.40, 112.19]  // Dĩnh Đô
      ]
    },
    {
      id: "road_thuc_dao",
      name: "Đại Tán Quan – Thạch Ngưu Đạo (Tần – Hán Trung – Ba Thục)",
      points: [
        [34.52, 107.39], // Ung Thành
        [34.28, 106.95], // Đại Tán Quan
        [33.07, 107.03], // Nam Trịnh (Hán Trung)
        [31.85, 105.65], // Kiếm Các / Thục Đạo
        [30.67, 104.06], // Thành Đô
        [29.56, 106.55]  // Giang Châu
      ]
    },
    {
      id: "road_tieu_quan",
      name: "Tiêu Quan Tây Bắc Đạo (Tần – Nghĩa Cừ)",
      points: [
        [34.52, 107.39], // Ung Thành
        [35.25, 106.75],
        [36.02, 106.25], // Tiêu Quan
        [36.68, 106.05]  // Đất Nghĩa Cừ
      ]
    },
    {
      id: "road_ha_dong",
      name: "Hà Tây – Long Môn – Hà Đông Đạo",
      points: [
        [34.62, 109.28], // Lịch Dương
        [35.18, 109.93], // Nguyên Lý
        [35.48, 110.45], // Thiếu Lương
        [35.67, 110.59], // Long Môn
        [35.64, 111.47], // Khúc Ốc
        [36.75, 111.95],
        [37.72, 112.46]  // Tấn Dương
      ]
    },
    {
      id: "road_ha_dong_south",
      name: "Bồ Phản – An Ấp – Mạnh Tân Đạo",
      points: [
        [34.57, 110.09], // Âm Tấn
        [34.85, 110.37], // Bồ Phản
        [35.14, 111.20], // An Ấp
        [35.64, 111.47]  // Khúc Ốc
      ]
    },
    {
      id: "road_an_ap_lac",
      name: "An Ấp – Mạnh Tân Đạo",
      points: [
        [35.14, 111.20], // An Ấp
        [34.83, 112.44], // Mạnh Tân
        [34.67, 112.45]  // Lạc Dương
      ]
    },
    {
      id: "road_tinh_hinh",
      name: "Thái Hành Tỉnh Hình – Yên Triệu Đạo",
      points: [
        [37.72, 112.46], // Tấn Dương
        [38.03, 114.12], // Ải Tỉnh Hình
        [38.30, 114.38], // Linh Thọ
        [39.35, 115.50], // Hạ Đô
        [39.90, 116.36]  // Kế Thành
      ]
    },
    {
      id: "road_at_du",
      name: "Át Dữ – Hàm Đan – Quỷ Cốc – Đại Lương Đạo",
      points: [
        [37.72, 112.46], // Tấn Dương
        [37.33, 113.57], // Át Dữ
        [36.61, 114.49], // Hàm Đan
        [35.62, 114.08], // Quỷ Cốc
        [35.09, 112.94], // Dã Vương
        [34.83, 112.44]  // Mạnh Tân
      ]
    },
    {
      id: "road_tai_hang_east",
      name: "Hàm Đan – Bộc Dương – Quế Lăng – Đại Lương Đạo",
      points: [
        [36.61, 114.49], // Hàm Đan
        [35.76, 115.03], // Bộc Dương
        [35.20, 114.67], // Quế Lăng
        [34.80, 114.35]  // Đại Lương
      ]
    },
    {
      id: "road_hinh_son",
      name: "Trung Nguyên – Ải Hình Sơn – Nam Dương Đạo",
      points: [
        [34.79, 113.38], // Huỳnh Dương
        [34.39, 113.74], // Tân Trịnh
        [34.22, 113.70], // Ải Hình Sơn
        [34.15, 113.47], // Dương Địch
        [33.00, 112.53]  // Uyển Thành
      ]
    },
    {
      id: "road_thuong_dang",
      name: "Thượng Đảng – Hà Nội Đạo",
      points: [
        [37.33, 113.57], // Át Dữ
        [36.19, 113.11], // Thượng Đảng
        [35.09, 112.94], // Dã Vương
        [34.82, 113.23]  // Thành Cao
      ]
    },
    {
      id: "road_qi_lu_yue",
      name: "Tề – Mục Lăng Quan – Lỗ – Bành Thành – Ngô Việt Đạo",
      points: [
        [36.82, 118.30], // Lâm Truy
        [36.22, 118.68], // Mục Lăng Quan
        [35.59, 116.99], // Khúc Phụ
        [34.26, 117.18], // Bành Thành
        [32.58, 116.78], // Thọ Xuân
        [31.30, 120.62], // Cô Tô
        [30.00, 120.58]  // Hội Kê
      ]
    },
    {
      id: "road_qi_wei",
      name: "Lâm Truy – Cao Đường – Bộc Dương – Mã Lăng – Bành Thành",
      points: [
        [36.82, 118.30], // Lâm Truy
        [36.85, 116.23], // Cao Đường
        [35.76, 115.03], // Bộc Dương
        [35.65, 115.52], // Mã Lăng
        [35.72, 116.49], // Bình Lục
        [35.59, 116.99]  // Khúc Phụ
      ]
    },
    {
      id: "road_tran_hang",
      name: "Hình Sơn – Trần Thành – Hạng Thành – Thọ Xuân Đạo",
      points: [
        [34.22, 113.70], // Ải Hình Sơn
        [33.73, 114.88], // Trần Thành
        [33.44, 114.90], // Hạng Thành
        [32.58, 116.78]  // Thọ Xuân
      ]
    },
    {
      id: "road_lang_nha",
      name: "Mục Lăng Quan – Lang Nha (Long Nha) – Bành Thành Đạo",
      points: [
        [36.22, 118.68], // Mục Lăng Quan
        [35.65, 119.90], // Lang Nha (Long Nha)
        [34.26, 117.18]  // Bành Thành
      ]
    }
  ];

  // Historical Warring States Great Walls (Chư Hầu Trường Thành)
  var walls = [
    {
      id: "wall_chu_fangcheng",
      name: "Sở Phương Thành",
      hanzi: "楚方城",
      stateId: "chu",
      labelAt: [33.32, 112.95],
      blocks: "Chặn Hàn – Ngụy từ Trung Nguyên đánh xuống Nam Dương & Sính Đô (ép qua Nam Dương, Vũ Quan hoặc vòng Trần – Thọ Xuân)",
      points: [
        [33.65, 111.55], [33.55, 112.15], [33.42, 112.75],
        [33.25, 113.28], [32.78, 113.55], [32.35, 113.35]
      ]
    },
    {
      id: "wall_qi",
      name: "Tề Trường Thành",
      hanzi: "齊長城",
      stateId: "qi",
      labelAt: [36.22, 118.25],
      blocks: "Chặn Sở – Lỗ – Việt – Ngụy đánh lên Lâm Truy (chỉ mở qua Mục Lăng Quan hoặc vòng tây bắc)",
      points: [
        [36.28, 116.45], [36.32, 116.95], [36.30, 117.65],
        [36.22, 118.25], [36.22, 118.68], [36.02, 119.25], [35.68, 119.88]
      ]
    },
    {
      id: "wall_wei_hexi",
      name: "Ngụy Hà Tây Trường Thành",
      hanzi: "魏河西長城",
      stateId: "wei",
      labelAt: [36.05, 109.90],
      blocks: "Chặn Tần từ Quan Trung đông tiến sang Hà Tây & An Ấp (ép đánh qua Âm Tấn, Thiếu Lương, Nguyên Lý)",
      points: [
        [34.55, 109.98], [35.12, 109.88], [35.68, 109.95],
        [36.35, 109.85], [37.05, 109.92], [37.75, 110.12]
      ]
    },
    {
      id: "wall_wei_henan",
      name: "Ngụy Nam Trường Thành",
      hanzi: "魏河南長城",
      stateId: "wei",
      labelAt: [34.68, 114.02],
      blocks: "Che chở mặt tây nam kinh đô Đại Lương trước sức ép của Hàn và Tần",
      points: [
        [34.86, 113.52], [34.72, 113.88], [34.58, 114.22], [34.48, 114.65]
      ]
    },
    {
      id: "wall_zhao_south",
      name: "Triệu Nam Trường Thành",
      hanzi: "趙南長城",
      stateId: "zhao",
      labelAt: [36.38, 114.62],
      blocks: "Dọc sông Chương phía nam Hàm Đan, chặn Ngụy và Tề từ phương nam đánh lên",
      points: [
        [36.35, 113.82], [36.32, 114.42], [36.45, 114.95], [36.68, 115.42]
      ]
    },
    {
      id: "wall_zhao_north",
      name: "Triệu Bắc Trường Thành",
      hanzi: "趙北長城",
      stateId: "zhao",
      labelAt: [40.52, 111.85],
      blocks: "Triệu Vũ Linh Vương đắp dọc dãy Âm Sơn từ Đại Thành sang tây để chặn kỵ binh Hung Nô & Lâm Hồ",
      points: [
        [39.88, 114.60], [40.25, 113.35], [40.55, 111.85], [40.75, 110.25], [40.92, 108.55]
      ]
    },
    {
      id: "wall_yan_south",
      name: "Yên Nam Trường Thành (Dịch Thủy)",
      hanzi: "燕易水長城",
      stateId: "yan",
      labelAt: [39.25, 115.95],
      blocks: "Chạy dọc sông Dịch Thủy gần Hạ Đô, chặn Triệu – Trung Sơn – Tề đánh lên Kế Thành",
      points: [
        [39.38, 115.22], [39.28, 115.72], [39.18, 116.25], [39.12, 116.82]
      ]
    },
    {
      id: "wall_qin_nw",
      name: "Tần Tây Bắc Trường Thành",
      hanzi: "秦隴西長城",
      stateId: "qin",
      labelAt: [36.02, 106.25],
      blocks: "Vòng qua Tiêu Quan phòng thủ tây bắc Quan Trung trước bộ tộc Nghĩa Cừ & Tây Nhung",
      points: [
        [35.15, 105.05], [35.65, 105.85], [36.02, 106.25], [36.52, 106.95], [37.15, 107.65]
      ]
    }
  ];

  // Historical Warring States conversion
  var LI_KM = 0.415; // 1 lý Chiến Quốc ≈ 415m
  var NORMAL_MARCH_KM_DAY = 35;
  var FORCED_MARCH_KM_DAY = 55;

  return {
    VIEW_W: VIEW_W,
    VIEW_H: VIEW_H,
    LON_MIN: LON_MIN,
    LON_MAX: LON_MAX,
    LAT_MIN: LAT_MIN,
    LAT_MAX: LAT_MAX,
    LI_KM: LI_KM,
    NORMAL_MARCH_KM_DAY: NORMAL_MARCH_KM_DAY,
    FORCED_MARCH_KM_DAY: FORCED_MARCH_KM_DAY,
    project: project,
    unproject: unproject,
    haversineKm: haversineKm,
    kmPerSvgUnit: kmPerSvgUnit,
    chaikinOpen: chaikinOpen,
    ptsToSvgPath: ptsToSvgPath,
    smoothPath: smoothPath,
    landPolygon: landPolygonRaw,
    lakes: lakes,
    rivers: rivers,
    mountains: mountains,
    roads: roads,
    walls: walls
  };
})();
