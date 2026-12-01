/*!
 * wall-rim/render.js
 * 把 rim.js 算出的边界渲染成 SVG 标记字符串。
 * 渲染层不做任何几何计算，只做坐标映射与图元拼装。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./rim.js'));
  } else {
    root.RimRender = factory(root.RimLab);
  }
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (RimLab) {
  'use strict';

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch];
    });
  }

  /** 根据世界坐标范围与画布/内边距建立 数学坐标 -> SVG 坐标 映射（y 翻转） */
  function createMapper(bounds, W, H, pads) {
    var minX = bounds.minX, maxX = bounds.maxX, minY = bounds.minY, maxY = bounds.maxY;
    var bw = Math.max(maxX - minX, 1e-9);
    var bh = Math.max(maxY - minY, 1e-9);
    var aw = W - pads.l - pads.r;
    var ah = H - pads.t - pads.b;
    var k = Math.min(aw / bw, ah / bh);
    var usedW = bw * k, usedH = bh * k;
    var ox = pads.l + (aw - usedW) / 2;
    var oy = pads.t + (ah - usedH) / 2;
    return {
      W: W, H: H, k: k,
      X: function (x) { return ox + (x - minX) * k; },
      Y: function (y) { return oy + (maxY - y) * k; },
      invX: function (px) { return minX + (px - ox) / k; },
      invY: function (py) { return maxY - (py - oy) / k; }
    };
  }

  function boundsFromEval(ev) {
    var b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
    function include(x, y) {
      if (x < b.minX) b.minX = x;
      if (x > b.maxX) b.maxX = x;
      if (y < b.minY) b.minY = y;
      if (y > b.maxY) b.maxY = y;
    }
    ev.rim.poly.forEach(function (p) { include(p.x, p.y); });
    ev.room.verts.forEach(function (v) { include(v[0], v[1]); });
    ev.checks.forEach(function (c) { include(c.x, c.y); });
    return b;
  }

  function pathPoly(poly, M) {
    var d = 'M ' + M.X(poly[0].x).toFixed(2) + ' ' + M.Y(poly[0].y).toFixed(2);
    for (var i = 1; i < poly.length; i++) {
      d += ' L ' + M.X(poly[i].x).toFixed(2) + ' ' + M.Y(poly[i].y).toFixed(2);
    }
    return d + ' Z';
  }

  function gridMarkup(M, bounds, state) {
    if (!state.grid) return '';
    var out = ['<g class="grid">'];
    var x0 = Math.floor(bounds.minX), x1 = Math.ceil(bounds.maxX);
    var y0 = Math.floor(bounds.minY), y1 = Math.ceil(bounds.maxY);
    var gx, gy, sx, sy;
    for (gx = x0; gx <= x1; gx++) {
      sx = M.X(gx);
      var isAxisX = Math.abs(gx) < 1e-9;
      out.push('<line x1="' + sx.toFixed(1) + '" y1="' + (M.Y(y0) - M.k * 0.55).toFixed(1) +
        '" x2="' + sx.toFixed(1) + '" y2="' + (M.Y(y1) + M.k * 0.55).toFixed(1) +
        '" class="' + (isAxisX ? 'axis axis-x' : 'gridline') + '"/>');
      out.push('<text x="' + sx.toFixed(1) + '" y="' + (M.H - 12) + '" class="tick' + (isAxisX ? ' tick-zero' : '') +
        '" text-anchor="middle">' + gx + '</text>');
    }
    for (gy = y0; gy <= y1; gy++) {
      sy = M.Y(gy);
      var isAxisY = Math.abs(gy) < 1e-9;
      out.push('<line x1="' + (M.X(x0) - M.k * 0.55).toFixed(1) + '" y1="' + sy.toFixed(1) +
        '" x2="' + (M.X(x1) + M.k * 0.55).toFixed(1) + '" y2="' + sy.toFixed(1) +
        '" class="' + (isAxisY ? 'axis axis-y' : 'gridline') + '"/>');
      out.push('<text x="10" y="' + (sy + 4).toFixed(1) + '" class="tick' + (isAxisY ? ' tick-zero' : '') +
        '" text-anchor="start">' + gy + '</text>');
    }
    out.push('</g>');
    return out.join('');
  }

  function innerMarkup(ev, M, state) {
    if (!state.inner) return '';
    var room = ev.room;
    var d = 'M ' + M.X(room.verts[0][0]).toFixed(2) + ' ' + M.Y(room.verts[0][1]).toFixed(2);
    for (var i = 1; i < room.verts.length; i++) {
      d += ' L ' + M.X(room.verts[i][0]).toFixed(2) + ' ' + M.Y(room.verts[i][1]).toFixed(2);
    }
    d += ' Z';
    var out = ['<g class="inner-contour" data-room="' + esc(room.id) + '">'];
    out.push('<path d="' + d + '" class="inner-line" fill="none"/>');
    room.verts.forEach(function (v, idx) {
      out.push('<circle cx="' + M.X(v[0]).toFixed(2) + '" cy="' + M.Y(v[1]).toFixed(2) +
        '" r="3.4" class="inner-vertex"><title>内轮廓顶点 V' + idx + ' (' + v[0] + ', ' + v[1] + ')</title></circle>');
    });
    out.push('</g>');
    return out.join('');
  }

  function skinMarkup(ev, M, state) {
    var room = ev.room;
    var d = pathPoly(ev.rim.poly, M);
    var out = ['<g class="skin" data-room="' + esc(room.id) + '">'];
    if (state.skin) {
      out.push('<path d="' + d + '" class="skin-fill" fill="' + room.colorSoft + '"/>');
    }
    out.push('<path d="' + d + '" class="skin-edge" stroke="' + room.color + '"/>');
    out.push('</g>');
    return out.join('');
  }

  var EXPECT_CN = { boundary: '外皮边界上', inside: '外皮内部', outside: '外皮外部' };
  var ACTUAL_CN = { boundary: '落在皮上', inside: '在皮内', outside: '在皮外' };

  function textWidth(s, fontSize, mono) {
    var w = 0;
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (mono) {
        w += fontSize * 0.62;
      } else if (/[　-〿一-鿿＀-￯]/.test(ch)) {
        w += fontSize; // 全角/中文
      } else {
        w += fontSize * 0.56;
      }
    }
    return w;
  }

  function labelBox(lx, ly, anchor, w) {
    var x0, x1;
    if (anchor === 'start') { x0 = lx - 3; x1 = lx + w + 3; }
    else if (anchor === 'end') { x1 = lx + 3; x0 = lx - w - 3; }
    else { x0 = lx - w / 2 - 3; x1 = lx + w / 2 + 3; }
    return { x0: x0, y0: ly - 12, x1: x1, y1: ly + 18 };
  }

  function rectsOverlap(a, b, pad) {
    return !(a.x1 + pad <= b.x0 || b.x1 + pad <= a.x0 || a.y1 + pad <= b.y0 || b.y1 + pad <= a.y0);
  }
  function overlapArea(a, b) {
    var ox = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
    var oy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    return ox * oy;
  }

  /**
   * 标注碰撞避让：按优先级依次为每个标签挑选不与已放标签/标记/角标冲突的位置。
   * 返回 Map(key -> {lx,ly,anchor,moved,box})。
   */
  function layoutLabels(items, W, H, extraObstacles) {
    var extra = (extraObstacles || []).slice();
    // 所有取样点的标记圆点作为障碍（每个标签只回避“别的”点的标记，不回避自己的）
    var markerBoxes = new Map();
    items.forEach(function (it) {
      markerBoxes.set(it.key, { x0: it.mx - 9, y0: it.my - 9, x1: it.mx + 9, y1: it.my + 9 });
    });
    var placedBoxes = [];
    var bounds = { x0: 34, y0: 8, x1: W - 10, y1: H - 34 };
    var placed = new Map();

    // 优先级：必看贴皮点 > 弧角点 > 边界点 > 外移点 > 内部点
    var ordered = items.slice().sort(function (a, b) {
      var pa = a.c.required ? 0 : (a.c.arc ? 1 : (a.c.expect === 'boundary' ? 2 : (a.c.expect === 'outside' ? 3 : 4)));
      var pb = b.c.required ? 0 : (b.c.arc ? 1 : (b.c.expect === 'boundary' ? 2 : (b.c.expect === 'outside' ? 3 : 4)));
      return pa - pb;
    });

    var candidates = function (pref) {
      return [
        pref,
        { dx: 0, dy: 24, anchor: 'middle' },
        { dx: 0, dy: 46, anchor: 'middle' },
        { dx: 0, dy: 66, anchor: 'middle' },
        { dx: 18, dy: -4, anchor: 'start' },
        { dx: 18, dy: 20, anchor: 'start' },
        { dx: 22, dy: 42, anchor: 'start' },
        { dx: -18, dy: -4, anchor: 'end' },
        { dx: -18, dy: 20, anchor: 'end' },
        { dx: -22, dy: 42, anchor: 'end' },
        { dx: 0, dy: -20, anchor: 'middle' },
        { dx: 0, dy: -38, anchor: 'middle' },
        { dx: 22, dy: -26, anchor: 'start' },
        { dx: -22, dy: -26, anchor: 'end' },
        { dx: 30, dy: 60, anchor: 'start' },
        { dx: -30, dy: 60, anchor: 'end' }
      ];
    };

    ordered.forEach(function (it) {
      var wName = textWidth(it.c.label, 13.5, false);
      var wCoord = textWidth(it.c.coord, 11.5, true);
      var w = Math.max(wName, wCoord);
      var pref = it.c.place || { dx: 12, dy: -10, anchor: 'start' };
      var cands = candidates(pref);
      var chosen = null, chosenBox = null, chosenIdx = -1, bestFallback = null;

      function hits(box) {
        for (var k = 0; k < extra.length; k++) {
          if (rectsOverlap(box, extra[k], 1.5)) return true;
        }
        for (var p = 0; p < placedBoxes.length; p++) {
          if (rectsOverlap(box, placedBoxes[p], 1.5)) return true;
        }
        markerBoxes.forEach(function (mb, key) {
          if (key !== it.key && rectsOverlap(box, mb, 1.5)) hits._hit = true;
        });
        return !!hits._hit;
      }

      for (var i = 0; i < cands.length; i++) {
        var cd = cands[i];
        var lx = it.mx + cd.dx, ly = it.my + cd.dy;
        var box = labelBox(lx, ly, cd.anchor, w);
        var inBounds = box.x0 >= bounds.x0 && box.x1 <= bounds.x1 &&
          box.y0 >= bounds.y0 && box.y1 <= bounds.y1;
        hits._hit = false;
        var hit = hits(box);
        if (inBounds && !hit) { chosen = cd; chosenBox = box; chosenIdx = i; break; }
        var pen = 0;
        extra.concat(placedBoxes).forEach(function (ob) { pen += overlapArea(box, ob); });
        markerBoxes.forEach(function (mb, key) { if (key !== it.key) pen += overlapArea(box, mb); });
        if (!inBounds) pen += 1e6;
        if (!bestFallback || pen < bestFallback.pen) bestFallback = { cd: cd, box: box, idx: i, pen: pen };
      }
      if (!chosen) { chosen = bestFallback.cd; chosenBox = bestFallback.box; chosenIdx = bestFallback.idx; }

      var flx = it.mx + chosen.dx, fly = it.my + chosen.dy;
      placed.set(it.key, { lx: flx, ly: fly, anchor: chosen.anchor, moved: chosenIdx > 0, box: chosenBox });
      placedBoxes.push(chosenBox);
    });
    return placed;
  }

  function pointsMarkup(ev, M, state, layout) {
    if (!state.points) return '';
    var room = ev.room;
    var out = ['<g class="check-points" data-room="' + esc(room.id) + '">'];
    ev.checks.forEach(function (c) {
      var cx = M.X(c.x), cy = M.Y(c.y);
      var L = layout.get(room.id + ':' + c.key);
      var hl = state.highlight === c.key ? ' highlight' : '';
      var tip = esc(c.label + ' ' + c.coord + '｜期望：' + EXPECT_CN[c.expect] +
        '；实算：' + ACTUAL_CN[c.actual] + '；到皮距离 ' + c.distance.toExponential(2));
      out.push('<g class="cp cp-' + c.expect + hl + '" data-key="' + esc(c.key) + '">');
      out.push('<title>' + tip + '</title>');

      if (c.expect === 'boundary') {
        if (c.required) {
          out.push('<circle cx="' + cx.toFixed(2) + '" cy="' + cy.toFixed(2) + '" r="6" class="halo" stroke="' + room.color + '">');
          out.push('<animate attributeName="r" values="6;13;6" dur="2s" repeatCount="indefinite"/>');
          out.push('<animate attributeName="opacity" values="0.55;0;0.55" dur="2s" repeatCount="indefinite"/>');
          out.push('</circle>');
        }
        out.push('<circle cx="' + cx.toFixed(2) + '" cy="' + cy.toFixed(2) + '" r="5.4" class="cp-ring" stroke="' + room.color + '"/>');
        out.push('<circle cx="' + cx.toFixed(2) + '" cy="' + cy.toFixed(2) + '" r="1.9" fill="' + room.color + '"/>');
      } else if (c.expect === 'inside') {
        out.push('<circle cx="' + cx.toFixed(2) + '" cy="' + cy.toFixed(2) + '" r="4.6" class="cp-in"/>');
      } else {
        var s = 6.2;
        out.push('<path d="M ' + (cx - s).toFixed(2) + ' ' + (cy - s).toFixed(2) + ' L ' + (cx + s).toFixed(2) + ' ' + (cy + s).toFixed(2) +
          ' M ' + (cx + s).toFixed(2) + ' ' + (cy - s).toFixed(2) + ' L ' + (cx - s).toFixed(2) + ' ' + (cy + s).toFixed(2) +
          '" class="cp-out"/>');
        out.push('<circle cx="' + cx.toFixed(2) + '" cy="' + cy.toFixed(2) + '" r="9" class="cp-out-hit"/>');
      }

      // 避让后若标签偏离首选位置，画一条细引导线
      if (L.moved) {
        out.push('<line x1="' + cx.toFixed(1) + '" y1="' + cy.toFixed(1) + '" x2="' + L.lx.toFixed(1) +
          '" y2="' + (L.ly + 2).toFixed(1) + '" class="cp-leader" stroke="' + room.color + '"/>');
      }

      // 文字标注（带白色描边光晕，压在网格/填充上仍清晰）
      out.push('<text x="' + L.lx.toFixed(1) + '" y="' + L.ly.toFixed(1) + '" text-anchor="' + L.anchor +
        '" class="cp-label" style="--cp-color:' + room.color + '">');
      out.push('<tspan x="' + L.lx.toFixed(1) + '" dy="0" class="cp-name">' + esc(c.label) + '</tspan>');
      out.push('<tspan x="' + L.lx.toFixed(1) + '" dy="14" class="cp-coord">' + esc(c.coord) + '</tspan>');
      out.push('</text>');
      out.push('</g>');
    });
    out.push('</g>');
    return out.join('');
  }

  function roomTagMarkup(ev, M, W, H) {
    var room = ev.room;
    return '<g class="room-tag">' +
      '<rect x="14" y="12" width="218" height="40" rx="9" class="tag-bg"/>' +
      '<circle cx="32" cy="32" r="6" fill="' + room.color + '"/>' +
      '<text x="46" y="28" class="tag-title">' + esc(room.tag + ' · ' + room.name + ' ' + room.spec) + '</text>' +
      '<text x="46" y="45" class="tag-sub">外扩 d = ' + room.d + '　外皮面积 ' + RimLab.fmt(ev.rim.areaExact) + '</text>' +
      '</g>';
  }

  /**
   * 主场景。
   * @param {Object} opts
   * @param {'overlay'|'room'} opts.mode
   * @param {Array} opts.evals 已 evaluate 的房间（overlay 用全部，room 用一个）
   * @param {string} [opts.roomId] mode=room 时指定
   * @param {Object} opts.state {grid,inner,skin,points,highlight}
   * @param {number} [opts.W] [opts.H] [opts.pads]
   * @returns {{markup:string, mapper:Object, W:number, H:number}}
   */
  function scene(opts) {
    var W = opts.W || 1040;
    var H = opts.H || 720;
    var pads = opts.pads || { l: 168, r: 196, t: 74, b: 96 };
    var list = opts.mode === 'room'
      ? opts.evals.filter(function (e) { return e.room.id === opts.roomId; })
      : opts.evals;
    if (!list.length) list = opts.evals;

    var b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
    list.forEach(function (ev) {
      var bb = boundsFromEval(ev);
      b.minX = Math.min(b.minX, bb.minX); b.maxX = Math.max(b.maxX, bb.maxX);
      b.minY = Math.min(b.minY, bb.minY); b.maxY = Math.max(b.maxY, bb.maxY);
    });
    var M = createMapper(b, W, H, pads);

    var parts = [];
    parts.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H +
      '" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" class="rim-svg" role="img" ' +
      'aria-label="内轮廓与外皮叠加图">');
    parts.push('<rect x="0" y="0" width="' + W + '" height="' + H + '" class="canvas-bg"/>');
    parts.push(gridMarkup(M, b, opts.state));

    // 所有取样点标注统一做一次碰撞避让（叠加视图里两间房的标签也互相避让）
    var layout = new Map();
    if (opts.state.points) {
      var pointItems = [];
      list.forEach(function (ev) {
        ev.checks.forEach(function (c) {
          pointItems.push({ key: ev.room.id + ':' + c.key, c: c, mx: M.X(c.x), my: M.Y(c.y) });
        });
      });
      var extraObstacles = opts.mode === 'room'
        ? [{ x0: 14, y0: 12, x1: 236, y1: 54 }] // 左上角房间信息牌
        : [];
      layout = layoutLabels(pointItems, W, H, extraObstacles);
    }

    // 外皮先画（透色叠加），再画内轮廓，最后画取样点
    list.forEach(function (ev) { parts.push(skinMarkup(ev, M, opts.state)); });
    list.forEach(function (ev) { parts.push(innerMarkup(ev, M, opts.state)); });
    list.forEach(function (ev) { parts.push(pointsMarkup(ev, M, opts.state, layout)); });
    if (opts.mode === 'room') parts.push(roomTagMarkup(list[0], M, W, H));

    parts.push('</svg>');
    return { markup: parts.join(''), mapper: M, W: W, H: H };
  }

  /** 侧栏缩略图：只画内轮廓 + 外皮，无标注 */
  function thumb(ev, W, H) {
    W = W || 300; H = H || 210;
    var b = boundsFromEval(ev);
    var M = createMapper(b, W, H, { l: 14, r: 14, t: 12, b: 12 });
    var state = { grid: false, inner: true, skin: true, points: false };
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H +
      '" class="thumb-svg" preserveAspectRatio="xMidYMid meet">' +
      '<rect width="' + W + '" height="' + H + '" class="thumb-bg"/>' +
      skinMarkup(ev, M, state) +
      innerMarkup(ev, M, state) +
      '</svg>';
  }

  return {
    createMapper: createMapper,
    boundsFromEval: boundsFromEval,
    pathPoly: pathPoly,
    layoutLabels: layoutLabels,
    labelBox: labelBox,
    textWidth: textWidth,
    scene: scene,
    thumb: thumb,
    esc: esc
  };
});
