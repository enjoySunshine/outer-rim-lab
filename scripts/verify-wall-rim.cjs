#!/usr/bin/env node
/*
 * scripts/verify-wall-rim.cjs
 * 外墙外皮扩边页面的同源校验：
 *   1) wall-rim/rim.js 的自有扩边计算（页面使用的同一份代码）
 *   2) 取样点 / 面积 / 走向 / 折线收敛
 *   3) 仓库自带 dist/main.cjs（flatten-js 构建）对內轮廓、包含、并交差的独立复核
 *
 * 运行：node scripts/verify-wall-rim.cjs
 * 退出码 0 = 全部通过。
 */
'use strict';
const path = require('path');
const fs = require('fs');
const RimLab = require(path.join(__dirname, '..', 'wall-rim', 'rim.js'));
const Render = require(path.join(__dirname, '..', 'wall-rim', 'render.js'));

let failures = 0;
let passes = 0;
function check(name, cond, detail) {
  if (cond) { passes++; console.log('  PASS  ' + name); }
  else { failures++; console.log('  FAIL  ' + name + (detail ? '  -> ' + detail : '')); }
}
function approx(a, b, tol) { return Math.abs(a - b) <= tol; }

const expected = {
  rect: { areaInner: 60, perimInner: 32, d: 1, area4: '95.1416', formula: 92 + Math.PI },
  square: { areaInner: 16, perimInner: 16, d: 0.5, area4: '24.7854', formula: 24 + Math.PI / 4 }
};

console.log('\n== 1. 自有扩边算法（wall-rim/rim.js，页面同源）==');
const evals = {};
for (const room of RimLab.ROOMS) {
  const exp = expected[room.id];
  console.log('\n[' + room.tag + '] ' + room.name + ' ' + room.spec + '，d = ' + room.d);

  const a0 = RimLab.signedArea(room.verts);
  const p0 = RimLab.perimeter(room.verts);
  check('内轮廓有向面积为正（数学坐标逆时针）', a0 > 0 && approx(a0, exp.areaInner, 1e-12), 'signedArea=' + a0);
  check('内面积 A = ' + exp.areaInner, approx(Math.abs(a0), exp.areaInner, 1e-12), 'A=' + a0);
  check('内周长 P = ' + exp.perimInner, approx(p0, exp.perimInner, 1e-12), 'P=' + p0);

  const rim128 = RimLab.offsetRound(room.verts, room.d, { arcSteps: 128 });
  check('外皮解析面积 = ' + room.formulaLabel + ' = ' + exp.formula.toFixed(6),
    approx(rim128.areaExact, exp.formula, 1e-12), 'areaExact=' + rim128.areaExact);
  check('外皮面积四位小数 = ' + exp.area4, rim128.areaExact.toFixed(4) === exp.area4,
    'toFixed(4)=' + rim128.areaExact.toFixed(4));
  check('128 段/角折线面积与解析值相差 < 0.001',
    Math.abs(rim128.areaPoly - rim128.areaExact) < 0.001,
    'diff=' + Math.abs(rim128.areaPoly - rim128.areaExact).toExponential(3));

  const rim64 = RimLab.offsetRound(room.verts, room.d, { arcSteps: 64 });
  check('默认 64 段/角折线面积与解析值相差 < 0.001',
    Math.abs(rim64.areaPoly - rim64.areaExact) < 0.001,
    'diff=' + Math.abs(rim64.areaPoly - rim64.areaExact).toExponential(3) +
      ' poly=' + rim64.areaPoly.toFixed(6));

  // 题述的两个“必须贴皮”的点
  const mustOn = room.id === 'rect'
    ? [{ x: 5, y: -1 }, { x: 11, y: 3 }]
    : [{ x: 2, y: -0.5 }, { x: 4.5, y: 2 }];
  mustOn.forEach(function (q) {
    const r = RimLab.classifyPoint(q, rim128);
    check('取样点 (' + q.x + ', ' + q.y + ') 落在外皮边界上', r.state === 'boundary' && r.distance < 1e-9,
      'state=' + r.state + ' dist=' + r.distance);
  });

  // 角平分线点：题给四位小数坐标在舍入误差内贴皮；全精度理论点严格在弧上
  const corner = room.checks.filter(function (c) { return c.arc; })[0];
  const rc = RimLab.classifyPoint({ x: corner.x, y: corner.y }, rim128);
  check('角平分线点 ' + corner.coord + ' 在边界容差内（四位小数舍入）',
    rc.state === 'boundary' && rc.distance < 2e-3, 'state=' + rc.state + ' dist=' + rc.distance.toExponential(3));
  const re = RimLab.distanceToRim(corner.exact, rim128);
  check('角平分线全精度点 (' + corner.exact.x.toFixed(6) + ',' + corner.exact.y.toFixed(6) + ') 严格在弧上',
    re.d < 1e-10, 'dist=' + re.d);

  // 中心在内、外移点在外
  const center = room.checks.filter(function (c) { return c.expect === 'inside'; })[0];
  const out = room.checks.filter(function (c) { return c.expect === 'outside'; })[0];
  const rci = RimLab.classifyPoint({ x: center.x, y: center.y }, rim128);
  check('中心点 ' + center.coord + ' 被外皮包住', rci.state === 'inside', 'state=' + rci.state);
  const roi = RimLab.classifyPoint({ x: out.x, y: out.y }, rim128);
  check('外移点 ' + out.coord + ' 在外皮外面', roi.state === 'outside', 'state=' + roi.state + ' dist=' + roi.distance.toFixed(4));
  check('外移点到皮距离约为 0.2', approx(roi.distance, 0.2, 1e-6), 'dist=' + roi.distance);

  // evaluateRoom 汇总全部检查项
  const ev = RimLab.evaluateRoom(room, 128);
  evals[room.id] = ev;
  const allPass = ev.checks.every(function (c) { return c.pass; });
  check('该房间全部 ' + ev.checks.length + ' 个核对项与期望一致', allPass,
    ev.checks.filter(function (c) { return !c.pass; }).map(function (c) { return c.key + ':' + c.actual; }).join(','));
}

console.log('\n== 2. 渲染模块冒烟（生成 SVG 标记）==');
const overlay = Render.scene({ mode: 'overlay', evals: [evals.rect, evals.square], state: {
  grid: true, inner: true, skin: true, points: true, highlight: null
}, W: 1040, H: 720 });
check('叠加场景产出 SVG', /^<svg xmlns/.test(overlay.markup) && overlay.markup.indexOf('skin-fill') > 0);
check('叠加 SVG 同时含两间外皮路径', (overlay.markup.split('class="skin-edge"').length - 1) === 2);
check('叠加 SVG 含两个必贴皮点的标注坐标',
  overlay.markup.indexOf('(5, −1)') > 0 && overlay.markup.indexOf('(11, 3)') > 0);
const roomScene = Render.scene({ mode: 'room', roomId: 'square', evals: [evals.rect, evals.square], state: {
  grid: true, inner: true, skin: true, points: true, highlight: 's-corner'
} });
check('单间场景只画指定房间且带高亮 class',
  roomScene.markup.indexOf('data-room="square"') > 0 && roomScene.markup.indexOf('data-room="rect"') < 0 &&
  roomScene.markup.indexOf('cp cp-boundary highlight') > 0 &&
  roomScene.markup.indexOf('data-key="s-corner"') > 0);
const thumb = Render.thumb(evals.rect);
check('缩略图产出 SVG', /^<svg/.test(thumb) && thumb.indexOf('skin-edge') > 0);

// 写出 SVG 快照到 /tmp 供可视化检查（可选产物，不进仓库）
const snapDir = '/tmp/wall-rim-check';
fs.mkdirSync(snapDir, { recursive: true });
fs.writeFileSync(path.join(snapDir, 'overlay.svg'), overlay.markup);
for (const id of ['rect', 'square']) {
  const s = Render.scene({ mode: 'room', roomId: id, evals: [evals[id]], state: {
    grid: true, inner: true, skin: true, points: true, highlight: null
  }, W: 1040, H: 680, pads: { l: 172, r: 205, t: 70, b: 96 } });
  fs.writeFileSync(path.join(snapDir, id + '.svg'), s.markup);
}
console.log('  快照已写入 ' + snapDir + ' (overlay.svg / rect.svg / square.svg，无样式纯结构)');

console.log('\n== 3. 仓库几何库 dist/main.cjs 独立复核 ==');
let FL;
try {
  FL = require(path.join(__dirname, '..', 'dist', 'main.cjs'));
  check('dist/main.cjs 可加载且导出 Polygon/Point/BooleanOperations',
    !!FL.Polygon && !!FL.Point && !!FL.BooleanOperations.unify);
} catch (e) {
  check('dist/main.cjs 可加载', false, e.message);
  finish();
}
const libRooms = RimLab.ROOMS.map(function (r) {
  const p = new FL.Polygon();
  p.addFace(r.verts);
  return { r: r, p: p };
});
check('库算矩形面积 = 60', approx(libRooms[0].p.area(), 60, 1e-9), 'area=' + libRooms[0].p.area());
check('库算正方形面积 = 16', approx(libRooms[1].p.area(), 16, 1e-9), 'area=' + libRooms[1].p.area());

const faceA = Array.from(libRooms[0].p.faces)[0];
const orderA = [];
let e = faceA.first;
do { orderA.push([e.shape.start.x, e.shape.start.y]); e = e.next; } while (e !== faceA.first);
check('库中矩形顶点顺序仍为题述逆时针序列', JSON.stringify(orderA) === JSON.stringify(RimLab.ROOMS[0].verts),
  JSON.stringify(orderA));

const libContain = [
  [libRooms[0].p, 5, 3, true], [libRooms[0].p, 5, -1.2, false],
  [libRooms[1].p, 2, 2, true], [libRooms[1].p, 2, -0.7, false]
];
libContain.forEach(function (c) {
  const got = c[0].contains(new FL.Point(c[1], c[2]));
  check('库点包含 (' + c[1] + ',' + c[2] + ') = ' + c[3], got === c[3], 'got=' + got);
});

const u = FL.BooleanOperations.unify(libRooms[0].p, libRooms[1].p);
const inter = FL.BooleanOperations.intersect(libRooms[0].p, libRooms[1].p);
const sub = FL.BooleanOperations.subtract(libRooms[0].p, libRooms[1].p);
check('并集面积 = 60（正方形在矩形角部重叠区内）', approx(u.area(), 60, 1e-9), 'u=' + u.area());
check('交集面积 = 16', approx(inter.area(), 16, 1e-9), 'i=' + inter.area());
check('差集 矩形−正方形 面积 = 44', approx(sub.area(), 44, 1e-9), 's=' + sub.area());
check('并/交/差后原矩形面积仍为 60', approx(libRooms[0].p.area(), 60, 1e-9), 'after=' + libRooms[0].p.area());
check('并/交/差后原正方形面积仍为 16', approx(libRooms[1].p.area(), 16, 1e-9), 'after=' + libRooms[1].p.area());

let umdOk = false;
try {
  const UMD = require(path.join(__dirname, '..', 'dist', 'main.umd.js'));
  umdOk = !!UMD.Polygon;
} catch (e) { umdOk = false; }
check('浏览器 UMD 构建 dist/main.umd.js 可被页面加载（导出 floorSpanLab 成员）', umdOk);

function finish() {
  console.log('\n========================================');
  console.log('通过 ' + passes + ' 项，失败 ' + failures + ' 项。');
  if (failures > 0) { process.exitCode = 1; console.log('结果：FAIL'); }
  else { console.log('结果：ALL CHECKS PASSED'); }
}
finish();
