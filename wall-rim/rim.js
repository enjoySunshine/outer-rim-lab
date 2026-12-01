/*!
 * wall-rim / rim.js
 * 外墙外皮（外轮廓）扩边计算 —— 本项目自有算法，不依赖任何外部图形包。
 *
 * 约定：数学坐标系，x 向右、y 向上；房间顶点按逆时针（CCW）排列。
 * 对 CCW 多边形，每条有向边的右侧法线即“向外”方向：
 *   edge e = (ex, ey)（单位向量） -> 外法线 n = (ey, -ex)
 * 外皮 = 每条内边向外平移 d 的直段 + 每个原顶点处以该顶点为圆心、
 *        d 为半径、连接相邻两条平移边切点的圆角弧（round join）。
 * 对凸多边形，整圈外皮面积满足 Steiner 公式：
 *   A_outer = A_inner + P_inner * d + π * d^2
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RimLab = factory();
  }
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var BOUNDARY_EPS = 2e-3; // 题给角点坐标保留四位小数（舍入误差约 4.1e-5）

  function pt(x, y) { return { x: x, y: y }; }
  function toPoint(v) { return Array.isArray(v) ? { x: v[0], y: v[1] } : { x: v.x, y: v.y }; }
  function add(a, b) { return { x: a.x + b.x, y: a.y + b.y }; }
  function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
  function mul(a, s) { return { x: a.x * s, y: a.y * s }; }
  function dot(a, b) { return a.x * b.x + a.y * b.y; }
  function cross(a, b) { return a.x * b.y - a.y * b.x; }
  function len(a) { return Math.hypot(a.x, a.y); }
  function norm(a) { var l = Math.hypot(a.x, a.y) || 1; return { x: a.x / l, y: a.y / l }; }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  /** 鞋带公式有向面积（数学坐标下 CCW 为正） */
  function signedArea(verts) {
    var s = 0;
    for (var i = 0; i < verts.length; i++) {
      var a = toPoint(verts[i]);
      var b = toPoint(verts[(i + 1) % verts.length]);
      s += a.x * b.y - b.x * a.y;
    }
    return s / 2;
  }

  /** 周长（直边多边形） */
  function perimeter(verts) {
    var p = 0;
    for (var i = 0; i < verts.length; i++) {
      p += dist(toPoint(verts[i]), toPoint(verts[(i + 1) % verts.length]));
    }
    return p;
  }

  /** 把角差归一化到 (-π, π] */
  function angleDelta(a0, a1) {
    var d = a1 - a0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d <= -Math.PI) d += 2 * Math.PI;
    return d;
  }

  /**
   * 由现有多边形（内轮廓顶点）计算向外扩 d 的圆角外皮。
   * @param {Array<[number,number]|{x:number,y:number}>} input 内轮廓顶点，CCW
   * @param {number} d 外扩距离（与坐标同单位）
   * @param {{arcSteps?:number}} [opts] 每条圆角弧的折线细分数
   * @returns {{
   *   d:number, inner:Array<{x,y}>, ccw:boolean,
   *   areaInner:number, perimInner:number,
   *   primitives:Array<Object>, poly:Array<{x,y}>,
   *   areaExact:number, areaPoly:number, perimOuterExact:number, arcSteps:number
   * }}
   */
  function offsetRound(input, d, opts) {
    opts = opts || {};
    var arcSteps = Math.max(2, opts.arcSteps | 0 || 64);
    var inner = input.map(toPoint);
    var n = inner.length;

    var areaInner = signedArea(inner);
    if (areaInner <= 0) {
      throw new Error('offsetRound: 内轮廓顶点必须为数学坐标下的逆时针顺序（有向面积为正）');
    }
    var perimInner = perimeter(inner);

    // 每条边的方向与“向外（右侧）”单位法线
    var dirs = [], normals = [];
    for (var i = 0; i < n; i++) {
      var e = norm(sub(inner[(i + 1) % n], inner[i]));
      dirs.push(e);
      normals.push({ x: e.y, y: -e.x });
    }

    // 有序边界图元：每个顶点处一条圆角弧，随后是平移后的直边
    var primitives = [];
    for (var vi = 0; vi < n; vi++) {
      var V = inner[vi];
      var nPrev = normals[(vi - 1 + n) % n];
      var nCur = normals[vi];

      var arcStart = add(V, mul(nPrev, d)); // 上一条平移边的终点（弧切点）
      var arcEnd = add(V, mul(nCur, d));    // 本条平移边的起点（弧切点）

      var a0 = Math.atan2(arcStart.y - V.y, arcStart.x - V.x);
      var a1 = Math.atan2(arcEnd.y - V.y, arcEnd.x - V.x);
      var sweep = angleDelta(a0, a1); // 凸多边形拐角为正（矩形 = +π/2）

      primitives.push({
        kind: 'arc', center: { x: V.x, y: V.y }, radius: d,
        a0: a0, sweep: sweep, steps: arcSteps
      });
      primitives.push({
        kind: 'line',
        a: { x: arcEnd.x, y: arcEnd.y },
        b: add(inner[(vi + 1) % n], mul(nCur, d))
      });
    }

    // 展开为密集折线（首尾重合，供绘制与鞋带面积/射线法使用）
    var poly = [];
    function pushPoint(q) {
      if (poly.length === 0) { poly.push(q); return; }
      var last = poly[poly.length - 1];
      if (Math.abs(last.x - q.x) > 1e-12 || Math.abs(last.y - q.y) > 1e-12) poly.push(q);
    }
    primitives.forEach(function (pr) {
      if (pr.kind === 'line') {
        pushPoint({ x: pr.a.x, y: pr.a.y });
        pushPoint({ x: pr.b.x, y: pr.b.y });
      } else {
        for (var t = 0; t <= pr.steps; t++) {
          var ang = pr.a0 + pr.sweep * t / pr.steps;
          pushPoint({
            x: pr.center.x + pr.radius * Math.cos(ang),
            y: pr.center.y + pr.radius * Math.sin(ang)
          });
        }
      }
    });

    var areaPoly = Math.abs(signedArea(poly));
    var areaExact = areaInner + perimInner * d + Math.PI * d * d;
    var perimOuterExact = perimInner + 2 * Math.PI * d; // 凸圆角：所有弧转角合计 2π

    return {
      d: d,
      inner: inner,
      ccw: true,
      areaInner: areaInner,
      perimInner: perimInner,
      primitives: primitives,
      poly: poly,
      areaExact: areaExact,
      areaPoly: areaPoly,
      perimOuterExact: perimOuterExact,
      arcSteps: arcSteps
    };
  }

  function pointSegmentDistance(p, a, b) {
    var ab = sub(b, a);
    var t = clamp(dot(sub(p, a), ab) / (dot(ab, ab) || 1), 0, 1);
    var q = add(a, mul(ab, t));
    return { d: dist(p, q), q: q };
  }

  function arcEndpoint(arc, which) {
    var ang = which === 0 ? arc.a0 : arc.a0 + arc.sweep;
    return {
      x: arc.center.x + arc.radius * Math.cos(ang),
      y: arc.center.y + arc.radius * Math.sin(ang)
    };
  }

  function pointArcDistance(p, arc) {
    var rel = sub(p, arc.center);
    var rp = Math.hypot(rel.x, rel.y);
    var ang = Math.atan2(rel.y, rel.x);
    var delta = angleDelta(arc.a0, ang);
    var S = arc.sweep;
    var onArc = S >= 0
      ? (delta >= -1e-10 && delta <= S + 1e-10)
      : (delta <= 1e-10 && delta >= S - 1e-10);
    if (onArc) {
      return {
        d: Math.abs(rp - arc.radius),
        q: { x: arc.center.x + arc.radius * Math.cos(ang), y: arc.center.y + arc.radius * Math.sin(ang) }
      };
    }
    var e0 = arcEndpoint(arc, 0);
    var e1 = arcEndpoint(arc, 1);
    var d0 = dist(p, e0), d1 = dist(p, e1);
    return d0 <= d1 ? { d: d0, q: e0 } : { d: d1, q: e1 };
  }

  /** 点到外皮边界（直线段 + 圆弧图元）的最短距离与最近点 */
  function distanceToRim(p, rim) {
    var best = { d: Infinity, q: null, kind: null };
    rim.primitives.forEach(function (pr) {
      var r = pr.kind === 'line' ? pointSegmentDistance(p, pr.a, pr.b) : pointArcDistance(p, pr);
      if (r.d < best.d) { best.d = r.d; best.q = r.q; best.kind = pr.kind; }
    });
    return best;
  }

  /** 射线法判断点是否在折线多边形内（poly 可含首尾重合点） */
  function pointInPoly(p, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var a = poly[i], b = poly[j];
      if (((a.y > p.y) !== (b.y > p.y)) &&
        (p.x < (b.x - a.x) * (p.y - a.y) / ((b.y - a.y) || 1e-18) + a.x)) {
        inside = !inside;
      }
    }
    return inside;
  }

  /**
   * 核对一个取样点相对外皮的关系。
   * @returns {{state:'boundary'|'inside'|'outside', distance:number, closest:{x,y}}}
   */
  function classifyPoint(p, rim, eps) {
    var epsilon = (typeof eps === 'number') ? eps : BOUNDARY_EPS;
    var near = distanceToRim(p, rim);
    if (near.d <= epsilon) {
      return { state: 'boundary', distance: near.d, closest: near.q };
    }
    return { state: pointInPoly(p, rim.poly) ? 'inside' : 'outside', distance: near.d, closest: near.q };
  }

  function fmt(v, digits) {
    return Number(v).toFixed(digits == null ? 4 : digits);
  }

  function approxEqual(a, b, tol) { return Math.abs(a - b) <= tol; }

  /* ------------------------------------------------------------------ */
  /* 两间待核对房间的题述数据（页面与校验脚本共用，保证对拍同源）          */
  /* ------------------------------------------------------------------ */

  var SQRT1_2 = Math.SQRT1_2;

  var ROOMS = [
    {
      id: 'rect',
      tag: 'A',
      name: '矩形房间',
      spec: '横 10 × 竖 6',
      d: 1,
      color: '#1d4ed8',
      colorSoft: 'rgba(37, 99, 235, 0.16)',
      colorLine: '#1d4ed8',
      formulaLabel: '92 + π',
      formulaValue: 92 + Math.PI,
      verts: [[0, 0], [10, 0], [10, 6], [0, 6]],
      checks: [
        { key: 'r-bottom', label: '底边中点', coord: '(5, −1)', x: 5, y: -1, expect: 'boundary', required: true, place: { dx: -22, dy: 30, anchor: 'end' } },
        { key: 'r-right', label: '右边中点', coord: '(11, 3)', x: 11, y: 3, expect: 'boundary', required: true, place: { dx: 16, dy: -10, anchor: 'start' } },
        { key: 'r-top', label: '顶边中点', coord: '(5, 7)', x: 5, y: 7, expect: 'boundary', place: { dx: 0, dy: -24, anchor: 'middle' } },
        { key: 'r-left', label: '左边中点', coord: '(−1, 3)', x: -1, y: 3, expect: 'boundary', place: { dx: -16, dy: -10, anchor: 'end' } },
        {
          key: 'r-corner', label: '右下角角平分线点', coord: '(10.7071, −0.7071)',
          x: 10.7071, y: -0.7071, expect: 'boundary', arc: true,
          exact: { x: 10 + SQRT1_2, y: -SQRT1_2 },
          place: { dx: -14, dy: 30, anchor: 'end' }
        },
        { key: 'r-center', label: '矩形中心', coord: '(5, 3)', x: 5, y: 3, expect: 'inside', place: { dx: 14, dy: -12, anchor: 'start' } },
        { key: 'r-out', label: '底边再向外 0.2', coord: '(5, −1.2)', x: 5, y: -1.2, expect: 'outside', place: { dx: 16, dy: 14, anchor: 'start' } }
      ]
    },
    {
      id: 'square',
      tag: 'B',
      name: '正方形房间',
      spec: '边长 4',
      d: 0.5,
      color: '#b45309',
      colorSoft: 'rgba(217, 119, 6, 0.18)',
      colorLine: '#b45309',
      formulaLabel: '24 + π/4',
      formulaValue: 24 + Math.PI / 4,
      verts: [[0, 0], [4, 0], [4, 4], [0, 4]],
      checks: [
        { key: 's-bottom', label: '底边中点', coord: '(2, −0.5)', x: 2, y: -0.5, expect: 'boundary', required: true, place: { dx: -24, dy: 26, anchor: 'end' } },
        { key: 's-left', label: '左边中点', coord: '(−0.5, 2)', x: -0.5, y: 2, expect: 'boundary', place: { dx: -16, dy: -10, anchor: 'end' } },
        { key: 's-top', label: '顶边中点', coord: '(2, 4.5)', x: 2, y: 4.5, expect: 'boundary', place: { dx: 0, dy: -24, anchor: 'middle' } },
        { key: 's-right', label: '右边中点（对称补点）', coord: '(4.5, 2)', x: 4.5, y: 2, expect: 'boundary', place: { dx: 16, dy: -10, anchor: 'start' } },
        {
          key: 's-corner', label: '右下角角平分线点', coord: '(4.3536, −0.3536)',
          x: 4.3536, y: -0.3536, expect: 'boundary', arc: true,
          exact: { x: 4 + 0.5 * SQRT1_2, y: -0.5 * SQRT1_2 },
          place: { dx: 16, dy: 26, anchor: 'start' }
        },
        { key: 's-center', label: '正方形中心', coord: '(2, 2)', x: 2, y: 2, expect: 'inside', place: { dx: 14, dy: -12, anchor: 'start' } },
        { key: 's-out', label: '底边再向外 0.2', coord: '(2, −0.7)', x: 2, y: -0.7, expect: 'outside', place: { dx: 16, dy: 14, anchor: 'start' } }
      ]
    }
  ];

  /** 对某间房跑全部核对，返回带实算结果的检查项 */
  function evaluateRoom(room, arcSteps) {
    var rim = offsetRound(room.verts, room.d, { arcSteps: arcSteps || 128 });
    var checks = room.checks.map(function (c) {
      var r = classifyPoint({ x: c.x, y: c.y }, rim);
      return Object.assign({}, c, {
        actual: r.state,
        distance: r.distance,
        pass: r.state === c.expect
      });
    });
    return { room: room, rim: rim, checks: checks };
  }

  return {
    VERSION: '1.0.0',
    BOUNDARY_EPS: BOUNDARY_EPS,
    pt: pt, toPoint: toPoint, add: add, sub: sub, mul: mul,
    dot: dot, cross: cross, len: len, norm: norm, dist: dist,
    signedArea: signedArea, perimeter: perimeter, angleDelta: angleDelta,
    offsetRound: offsetRound,
    pointSegmentDistance: pointSegmentDistance,
    pointArcDistance: pointArcDistance,
    distanceToRim: distanceToRim,
    pointInPoly: pointInPoly,
    classifyPoint: classifyPoint,
    fmt: fmt, approxEqual: approxEqual,
    ROOMS: ROOMS,
    evaluateRoom: evaluateRoom
  };
});
