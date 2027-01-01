"use strict";
// 캐릭터 규격 검사: 모델·스킨 읽기, 좌표와 UV 변환, 거부 사례, three.js 물체 만들기.
// 실행: node tools/check-character.cjs   (먼저 node tools/gen-assets/character.mjs 로 에셋을 만든다)
const { readFileSync } = require("node:fs");
const { inflateSync } = require("node:zlib");
const { resolve } = require("node:path");
const Character = require("../dash/character.js");
const { LIMITS } = Character;

let passed = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) { passed++; return; }
  failures.push(name + (detail === undefined ? "" : " → " + JSON.stringify(detail)));
}
const near = (a, b, tol) => Math.abs(a - b) <= (tol === undefined ? 1e-9 : tol);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// 면의 네 꼭짓점이 차지하는 사각형 [x0, y0, x1, y1].
const rect = c => [Math.min(c.tl[0], c.br[0]), Math.min(c.tl[1], c.br[1]), Math.max(c.tl[0], c.br[0]), Math.max(c.tl[1], c.br[1])];
const rejects = (make, code) => { try { make(); return false; } catch (e) { return e instanceof Character.CharacterError && (!code || e.code === code); } };
const asset = name => readFileSync(resolve(__dirname, "../assets/characters", name));
// 이 저장소의 생성 스크립트가 만든 PNG(필터 없음)만 읽는 간단한 해독기.
function decodePng(bytes) {
  const size = Character.readPngSize(bytes);
  let offset = 8;
  const parts = [];
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset), type = bytes.toString("ascii", offset + 4, offset + 8);
    if (type === "IDAT") parts.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const rgba = new Uint8ClampedArray(size.width * size.height * 4);
  for (let y = 0; y < size.height; y++) rgba.set(raw.subarray(y * (size.width * 4 + 1) + 1, (y + 1) * (size.width * 4 + 1)), y * size.width * 4);
  return { width: size.width, height: size.height, rgba };
}
const geo = bones => ({ format_version: "1.12.0", "minecraft:geometry": [{ description: { identifier: "geometry.test", texture_width: 64, texture_height: 64 }, bones }] });
const one = cube => geo([{ name: "body", pivot: [0, 0, 0], cubes: [cube] }]);

// ── 1. 내장 사람형: 자바 스킨 배치와 같은 자리를 쓰는가 ──
{
  const model = Character.humanoid();
  const built = Character.build(model);
  check("사람형: 뼈대 14개, 상자 12개", built.boneCount === 14 && built.cubeCount === 12, [built.boneCount, built.cubeCount]);
  const box = name => built.bones.find(b => b.name === name).boxes[0];
  const expect = {
    head: { nz: [8, 8, 16, 16], pz: [24, 8, 32, 16], px: [0, 8, 8, 16], nx: [16, 8, 24, 16], py: [8, 0, 16, 8], ny: [16, 0, 24, 8] },
    hat: { nz: [40, 8, 48, 16], py: [40, 0, 48, 8] },
    body: { nz: [20, 20, 28, 32], pz: [32, 20, 40, 32], py: [20, 16, 28, 20] },
    jacket: { nz: [20, 36, 28, 48] },
    rightArm: { nz: [44, 20, 48, 32], px: [40, 20, 44, 32], nx: [48, 20, 52, 32], pz: [52, 20, 56, 32] },
    leftArm: { nz: [36, 52, 40, 64], pz: [44, 52, 48, 64] },
    rightLeg: { nz: [4, 20, 8, 32] },
    leftLeg: { nz: [20, 52, 24, 64] },
    leftSleeve: { nz: [52, 52, 56, 64] },
    rightPants: { nz: [4, 36, 8, 48] }
  };
  const wrong = [];
  for (const [bone, faces] of Object.entries(expect)) for (const [face, r] of Object.entries(faces)) {
    if (!same(rect(box(bone).faces[face]), r)) wrong.push([bone, face, rect(box(bone).faces[face]), r]);
  }
  check("사람형: 각 부위의 면이 자바 스킨 배치의 자리와 같다", wrong.length === 0, wrong);
  const front = box("head").faces.nz;
  check("사람형: 앞면은 뒤집히지 않는다", front.tl[0] < front.tr[0] && front.tl[1] < front.bl[1], front);
  const top = box("head").faces.py;
  check("사람형: 윗면은 좌우·상하가 모두 뒤집혀 들어간다", top.tl[0] > top.tr[0] && top.tl[1] > top.bl[1], top);
  check("사람형: 겉옷은 사방으로 0.25, 모자는 0.5 크다", same(box("jacket").size, [8.5, 12.5, 4.5]) && same(box("hat").size, [9, 9, 9]), [box("jacket").size, box("hat").size]);
  check("사람형: 겉옷의 텍스처 영역 크기는 안쪽과 같다", same(rect(box("jacket").faces.nz).slice(2).map((v, i) => v - rect(box("jacket").faces.nz)[i]), [8, 12]));

  // 좌표: 파일의 +X 는 캐릭터의 왼쪽이고, 화면 좌표에서는 -X 가 된다.
  const bone = name => built.bones.find(b => b.name === name);
  check("사람형: 왼팔은 -X, 오른팔은 +X 쪽에 있다", bone("leftArm").position[0] < 0 && bone("rightArm").position[0] > 0, [bone("leftArm").position, bone("rightArm").position]);
  check("사람형: 자식 뼈대 위치는 부모 기준 상대값이다", same(bone("head").position, [0, 0, 0]) && same(bone("waist").position, [0, 12, 0]) && same(bone("body").position, [0, 12, 0]), [bone("head").position, bone("body").position]);
  check("사람형: 몸의 키 32가 판정 상자의 키 1.0m에 맞춰진다", near(built.fit.scale, 1.0 / 32) && near(built.fit.offset[1], 0) && near(built.size.body, 1.0), built.fit);
  const banded = Character.build(model, { earBand: true });
  check("사람형: 귀 머리띠를 씌우면 상자 2개가 늘고 그림은 쓰지 않는다", banded.cubeCount === 14 && banded.bones.filter(b => b.name.startsWith("band")).every(b => b.boxes[0].faces === null && b.role));
}

// ── 2. 기본 토끼 ──
{
  const built = Character.build(Character.rabbit());
  check("토끼: 뼈대 10개, 상자 9개(상한 이내)", built.boneCount === 10 && built.cubeCount === 9);
  check("토끼: 머리·몸통·팔·다리·귀·꼬리 역할이 모두 잡힌다", ["head", "body", "leftArm", "rightArm", "leftLeg", "rightLeg", "leftEar", "rightEar", "tail"].every(r => built.roles.includes(r)), built.roles);
  // 텍스처에서 면끼리 겹치지 않는지 본다.
  const used = new Uint8Array(64 * 64);
  let overlap = 0, outside = 0;
  for (const b of built.bones) for (const box of b.boxes) for (const f of Character.THREE_FACES) {
    const [x0, y0, x1, y1] = rect(box.faces[f]);
    if (x0 < 0 || y0 < 0 || x1 > 64 || y1 > 64) outside++;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { if (used[y * 64 + x]) overlap++; used[y * 64 + x] = 1; }
  }
  check("토끼: 면들이 텍스처 안에 있고 서로 겹치지 않는다", overlap === 0 && outside === 0, { overlap, outside });
  check("토끼: 귀가 머리 위에 있다", built.bounds.max[1] === 27 && built.bounds.min[1] === 0, built.bounds);
  check("토끼: 저장된 모델 파일이 내장 정의와 같다", same(JSON.parse(asset("rabbit.geo.json").toString()), Character.rabbitGeometry()));
  check("사람형: 저장된 모델 파일이 내장 정의와 같다", same(JSON.parse(asset("humanoid.geo.json").toString()), Character.humanoidGeometry()));

  const png = asset("rabbit.png");
  const skin = decodePng(png);
  check("토끼 스킨: 64×64 PNG", skin.width === 64 && skin.height === 64);
  let painted = 0, missing = 0;
  for (let i = 0; i < 4096; i++) { if (skin.rgba[i * 4 + 3] === 255) painted++; if (used[i] && skin.rgba[i * 4 + 3] !== 255) missing++; }
  check("토끼 스킨: 모델이 쓰는 칸이 모두 칠해져 있다", missing === 0 && painted > 0, { missing, painted });
  const fur = Object.values(Character.FUR);
  const isFur = (a, i) => fur.some(f => a[i] === f[0] && a[i + 1] === f[1] && a[i + 2] === f[2]);
  const original = Uint8Array.from(skin.rgba);
  const tinted = Character.recolorFur(skin.rgba, "#87caff");
  let furBefore = 0, furAfter = 0, otherChanged = 0;
  for (let i = 0; i < skin.rgba.length; i += 4) {
    if (isFur(skin.rgba, i)) furBefore++;
    else if (skin.rgba[i] !== tinted[i] || skin.rgba[i + 1] !== tinted[i + 1] || skin.rgba[i + 2] !== tinted[i + 2]) otherChanged++;
    if (tinted[i + 3] === 255 && isFur(tinted, i)) furAfter++;
  }
  check("색 바꾸기: 털색 칸만 바뀌고 눈·코·귀 안쪽은 그대로다", furBefore > 500 && furAfter === 0 && otherChanged === 0, { furBefore, furAfter, otherChanged });
  check("색 바꾸기: 원본 픽셀은 건드리지 않는다", tinted !== skin.rgba && original.every((v, i) => v === skin.rgba[i]));
  check("색 바꾸기: 잘못된 색은 거부한다", rejects(() => Character.recolorFur(skin.rgba, "blue"), "color"));
}

// ── 3. 모델 파일 읽기 ──
{
  // 신형: 뼈대 회전, 상자 회전, inflate, mirror.
  const m = Character.parseGeometry(JSON.stringify(geo([
    { name: "root", pivot: [0, 0, 0] },
    { name: "body", parent: "root", pivot: [1, 2, 3], rotation: [10, 20, 30], cubes: [
      { origin: [2, 0, -1], size: [4, 6, 2], uv: [0, 0] },
      { origin: [-1, 0, 0], size: [2, 2, 2], uv: [0, 16], inflate: 0.5, pivot: [0, 1, 1], rotation: [0, 45, 0] },
      { origin: [0, 8, 0], size: [2, 2, 2], uv: [0, 32], mirror: true }
    ] }
  ])));
  const built = Character.build(m);
  const body = built.bones[1];
  check("신형: 형식을 알아본다", m.format === "modern" && m.textureWidth === 64);
  check("신형: 뼈대 중심점의 x 부호가 바뀐다", same(body.position, [-1, 2, 3]), body.position);
  const rad = Math.PI / 180;
  check("신형: 회전은 x·y 부호를 바꾸고 z 는 그대로 둔다", near(body.rotation[0], -10 * rad) && near(body.rotation[1], -20 * rad) && near(body.rotation[2], 30 * rad), body.rotation);
  // 상자 origin [2,0,-1] size [4,6,2] → 화면 좌표 x 는 [-6,-2], 중심 -4. 뼈대 중심점 -1 기준 -3.
  check("신형: 상자 위치의 x 가 반전된다", same(body.boxes[0].position, [-3, 1, -3]), body.boxes[0].position);
  check("신형: 상자 회전은 중심점과 함께 따로 담긴다", same(body.boxes[1].pivot, [1, -1, -2]) && near(body.boxes[1].rotation[1], -45 * rad) && same(body.boxes[1].position, [0, 0, 0]), body.boxes[1]);
  check("신형: inflate 는 크기만 키운다", same(body.boxes[1].size, [3, 3, 3]) && same(rect(body.boxes[1].faces.nz), [2, 18, 4, 20]), [body.boxes[1].size, rect(body.boxes[1].faces.nz)]);
  const plain = Character.faceCorners({ size: [2, 2, 2], uv: [0, 32], mirror: false });
  const mirrored = body.boxes[2].faces;
  check("신형: mirror 는 좌우를 뒤집고 양옆 면을 맞바꾼다", same(rect(mirrored.px), rect(plain.nx)) && same(rect(mirrored.nx), rect(plain.px)) && same(mirrored.nz.tl, plain.nz.tr), [mirrored.nz, plain.nz]);

  // 뼈대의 mirror·inflate 는 상자가 물려받는다.
  const inherit = Character.parseGeometry(geo([{ name: "a", mirror: true, inflate: 0.25, cubes: [{ origin: [0, 0, 0], size: [1, 1, 1], uv: [0, 0] }, { origin: [0, 2, 0], size: [1, 1, 1], uv: [0, 0], mirror: false, inflate: 0 }] }]));
  check("신형: 상자는 뼈대의 mirror·inflate 를 물려받고, 직접 적으면 그 값을 쓴다", inherit.bones[0].cubes[0].mirror === true && inherit.bones[0].cubes[0].inflate === 0.25 && inherit.bones[0].cubes[1].mirror === false && inherit.bones[0].cubes[1].inflate === 0);

  // 면별 UV: 빠진 면은 그리지 않고, 위·아래는 뒤집어 읽는다.
  const perFace = Character.build(Character.parseGeometry(one({ origin: [0, 0, 0], size: [4, 6, 2], uv: {
    north: { uv: [0, 0], uv_size: [4, 6] }, east: { uv: [10, 0] }, up: { uv: [24, 10], uv_size: [-4, -2] }, south: { uv: [30, 0], uv_size: [4, 6], uv_rotation: 90 }
  } })));
  const f = perFace.bones[0].boxes[0].faces;
  check("면별 UV: 적은 면만 생긴다", f.nz && f.nx && f.py && f.pz && f.px === null && f.ny === null);
  check("면별 UV: 앞면은 적힌 자리 그대로", same(rect(f.nz), [0, 0, 4, 6]) && same(f.nz.tl, [0, 0]));
  check("면별 UV: uv_size 가 없으면 상자 크기를 쓴다(옆면은 깊이×높이)", same(rect(f.nx), [10, 0, 12, 6]), rect(f.nx));
  check("면별 UV: 파일의 east(+X)는 화면의 -X 면이 된다", f.nx !== null && f.px === null);
  check("면별 UV: 음수 uv_size 의 윗면을 되돌려 읽는다", same(rect(f.py), [20, 8, 24, 10]) && same(f.py.tl, [20, 8]), f.py);
  check("면별 UV: uv_rotation 90은 꼭짓점을 한 칸 돌린다", same(f.pz.tl, [30, 6]) && same(f.pz.tr, [30, 0]), f.pz);

  // 구형.
  const legacy = Character.parseGeometry({ format_version: "1.10.0", "geometry.old": { texturewidth: 64, textureheight: 32, bones: [
    { name: "body", pivot: [0, 0, 0], bind_pose_rotation: [90, 0, 0], neverRender: false, cubes: [{ origin: [-4, 0, -2], size: [8, 12, 4], uv: [16, 16] }] },
    { name: "head", parent: "body", pivot: [0, 12, 0], cubes: [{ origin: [-4, 12, -4], size: [8, 8, 8], uv: [0, 0] }] }
  ] } });
  check("구형: geometry.이름 형식을 읽는다", legacy.format === "legacy" && legacy.textureWidth === 64 && legacy.textureHeight === 32 && legacy.bones.length === 2);
  check("구형: 읽지 않는 필드는 버린다", !("bind_pose_rotation" in legacy.bones[0]) && !("neverRender" in legacy.bones[0]));

  // 그 밖.
  const two = geo([{ name: "a", cubes: [{ origin: [0, 0, 0], size: [1, 1, 1] }] }]);
  two["minecraft:geometry"].push({ description: {}, bones: [{ name: "b", cubes: [{ origin: [0, 0, 0], size: [9, 9, 9] }] }] });
  check("모델이 여러 개면 첫 번째를 쓴다", Character.parseGeometry(two).bones[0].name === "a");
  const noSize = { format_version: "1.21.0", "minecraft:geometry": [{ description: { identifier: "x" }, bones: [{ name: "a", cubes: [{ origin: [0, 0, 0], size: [1, 1, 1] }] }] }] };
  check("텍스처 크기가 없으면 올린 그림의 크기를 쓴다", Character.parseGeometry(noSize, { width: 128, height: 64 }).textureWidth === 128 && Character.parseGeometry(noSize).textureWidth === 64);
  const order = Character.parseGeometry(geo([{ name: "child", parent: "top", cubes: [{ origin: [0, 0, 0], size: [1, 1, 1] }] }, { name: "top" }]));
  check("부모가 뒤에 적혀 있어도 부모를 먼저 놓는다", order.bones[0].name === "top");
  const clean = Character.parseGeometry(geo([{ name: "a", locators: { x: [0, 0, 0] }, binding: "q.x", poly_mesh: {}, evil: "<script>", cubes: [{ origin: [0, 0, 0], size: [1, 1, 1], extra: 1 }] }]));
  check("모르는 필드는 결과에 남지 않는다", same(Object.keys(clean.bones[0]).sort(), ["cubes", "inflate", "mirror", "name", "parent", "pivot", "rotation"]) && !("extra" in clean.bones[0].cubes[0]));
  check("납작한 판(두께 0)도 받는다", Character.parseGeometry(one({ origin: [0, 0, 0], size: [4, 4, 0], uv: [0, 0] })).bones[0].cubes.length === 1);
}

// ── 4. 거부 ──
{
  const cube = { origin: [0, 0, 0], size: [1, 1, 1] };
  const many = n => Array.from({ length: n }, (_, i) => ({ name: "b" + i, cubes: [cube] }));
  const cases = {
    "깨진 JSON": [() => Character.parseGeometry("{ not json"), "json"],
    "32KB를 넘는 파일": [() => Character.parseGeometry(JSON.stringify(geo([{ name: "a", cubes: [cube] }])) + " ".repeat(LIMITS.modelBytes)), "size"],
    "모델 파일이 아닌 JSON": [() => Character.parseGeometry({ hello: 1 }), "format"],
    "배열": [() => Character.parseGeometry([1, 2]), "format"],
    "뼈대 없음": [() => Character.parseGeometry(geo([])), "empty"],
    "뼈대 33개": [() => Character.parseGeometry(geo(many(33))), "limit"],
    "상자 65개": [() => Character.parseGeometry(geo([{ name: "a", cubes: Array(65).fill(cube) }])), "limit"],
    "상자가 하나도 없음": [() => Character.parseGeometry(geo([{ name: "a", poly_mesh: { polys: [] } }])), "empty"],
    "없는 부모": [() => Character.parseGeometry(geo([{ name: "a", parent: "ghost", cubes: [cube] }])), "parent"],
    "자기 자신이 부모": [() => Character.parseGeometry(geo([{ name: "a", parent: "a", cubes: [cube] }])), "parent"],
    "부모 고리": [() => Character.parseGeometry(geo([{ name: "a", parent: "b", cubes: [cube] }, { name: "b", parent: "a" }])), "parent"],
    "겹치는 이름": [() => Character.parseGeometry(geo([{ name: "a", cubes: [cube] }, { name: "a" }])), "bone"],
    "너무 긴 이름": [() => Character.parseGeometry(geo([{ name: "a".repeat(41), cubes: [cube] }])), "bone"],
    "숫자가 아닌 좌표": [() => Character.parseGeometry(one({ origin: [0, "1", 0], size: [1, 1, 1] })), "number"],
    "무한대 좌표": [() => Character.parseGeometry(one({ origin: [0, Infinity, 0], size: [1, 1, 1] })), "number"],
    "범위를 벗어난 좌표": [() => Character.parseGeometry(one({ origin: [0, 0, 0], size: [1000, 1, 1] })), "range"],
    "음수 크기": [() => Character.parseGeometry(one({ origin: [0, 0, 0], size: [1, -1, 1] })), "cube"],
    "크기 없음": [() => Character.parseGeometry(one({ origin: [0, 0, 0] })), "vector"],
    "잘못된 uv_rotation": [() => Character.parseGeometry(one({ origin: [0, 0, 0], size: [1, 1, 1], uv: { north: { uv: [0, 0], uv_rotation: 45 } } })), "uv"],
    "잘못된 텍스처 크기": [() => Character.parseGeometry({ "minecraft:geometry": [{ description: { texture_width: 0, texture_height: 64 }, bones: [{ name: "a", cubes: [cube] }] }] }), "texture"]
  };
  for (const [name, [make, code]] of Object.entries(cases)) check("거부: " + name, rejects(make, code));
  check("받는다: 뼈대 32개, 상자 64개", Character.parseGeometry(geo(many(32))).bones.length === 32 && Character.parseGeometry(geo([{ name: "a", cubes: Array(64).fill(cube) }])).bones[0].cubes.length === 64);
}

// ── 5. 뼈대 이름과 역할 ──
{
  const table = {
    head: "head", Head: "head", body: "body", leftArm: "leftArm", rightArm: "rightArm", leftLeg: "leftLeg", rightLeg: "rightLeg",
    left_ear: "leftEar", right_ear: "rightEar", earLeft: "leftEar", earRight: "rightEar", tail: "tail",
    rightFrontLeg: "rightArm", leftFrontLeg: "leftArm", rightBackLeg: "rightLeg", leftBackLeg: "leftLeg",
    frontLegLeft: "leftArm", haunchRight: "rightLeg", rearFootLeft: "leftLeg",
    hat: null, jacket: null, leftSleeve: null, waist: null, root: null, nose: null, frontlegs: null
  };
  const wrong = Object.entries(table).filter(([name, role]) => Character.roleOf(name) !== role);
  check("이름으로 역할을 찾는다(사람형·바닐라 토끼 두 표기)", wrong.length === 0, wrong);
  const unknown = Character.build(Character.parseGeometry(geo([{ name: "blob", cubes: [{ origin: [0, 0, 0], size: [4, 4, 4] }] }])));
  check("아는 이름이 없는 모델도 만들어진다", unknown.roles.length === 0 && unknown.cubeCount === 1);
  const run = Character.pose("run", 0.3, 9), air = Character.pose("air", 0, 9), fall = Character.pose("stumble", 0, 9), cheer = Character.pose("cheer", 0.1, 9);
  check("동작: 달릴 때 양팔과 양다리가 반대로 움직인다", near(run.leftArm[0], -run.rightArm[0]) && near(run.leftLeg[0], -run.rightLeg[0]) && Math.sign(run.leftArm[0]) !== Math.sign(run.leftLeg[0]));
  check("동작: 네 가지가 서로 다르다", new Set([run, air, fall, cheer].map(p => JSON.stringify(p.leftArm))).size === 4);
  check("동작: 모든 값이 유한하다", [run, air, fall, cheer].every(p => Object.values(p).flat().every(Number.isFinite)));
}

// ── 6. 그림 파일 ──
{
  const png = asset("rabbit.png");
  check("PNG 크기를 읽는다", same(Character.readPngSize(png), { width: 64, height: 64 }));
  check("스킨으로 받는다: 64×64", same(Character.checkImage(png, "skin"), { width: 64, height: 64 }));
  const header = (w, h) => { const b = Buffer.from(png.subarray(0, 33)); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
  check("스킨으로 받는다: 64×32", same(Character.checkImage(header(64, 32), "skin"), { width: 64, height: 32 }));
  check("거부: 크기가 다른 스킨", rejects(() => Character.checkImage(header(128, 128), "skin"), "skin") && rejects(() => Character.checkImage(header(32, 32), "skin"), "skin"));
  check("모델용 그림은 128×128까지 받는다", same(Character.checkImage(header(128, 128), "texture"), { width: 128, height: 128 }) && rejects(() => Character.checkImage(header(256, 256), "texture"), "texture"));
  check("거부: PNG 가 아닌 파일", rejects(() => Character.checkImage(Buffer.from("GIF89a" + "x".repeat(40)), "skin"), "png") && rejects(() => Character.checkImage(Buffer.from("<svg onload=alert(1)>" + " ".repeat(30)), "texture"), "png"));
  check("거부: 32KB를 넘는 그림", rejects(() => Character.checkImage(Buffer.concat([png, Buffer.alloc(LIMITS.imageBytes)]), "skin"), "size"));
  check("거부: 너무 짧은 파일", rejects(() => Character.checkImage(Buffer.from([137, 80, 78, 71]), "skin"), "png"));

  // 옛 64×32 스킨. 칸마다 다른 값을 넣어 어디서 어디로 옮겨졌는지 본다.
  const old = new Uint8ClampedArray(64 * 32 * 4);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 64; x++) { const i = (y * 64 + x) * 4; old[i] = x; old[i + 1] = y; old[i + 2] = 7; old[i + 3] = 255; }
  const wide = Character.expandLegacySkin(old);
  const at = (x, y) => [wide[(y * 64 + x) * 4], wide[(y * 64 + x) * 4 + 1], wide[(y * 64 + x) * 4 + 3]];
  check("64×32: 위쪽 절반은 그대로다", same(at(10, 10), [10, 10, 255]) && same(at(63, 31), [63, 31, 255]));
  check("64×32: 왼팔 앞면은 오른팔 앞면을 좌우로 뒤집은 것이다", same(at(36, 52), [47, 20, 255]) && same(at(39, 63), [44, 31, 255]), [at(36, 52), at(39, 63)]);
  check("64×32: 왼팔의 바깥면은 오른팔의 바깥면에서 온다", same(at(40, 52), [43, 20, 255]) && same(at(43, 52), [40, 20, 255]), [at(40, 52), at(43, 52)]);
  check("64×32: 왼팔의 안쪽면은 오른팔의 안쪽면에서 온다", same(at(32, 52), [51, 20, 255]), at(32, 52));
  check("64×32: 왼다리 앞면은 오른다리 앞면을 뒤집은 것이다", same(at(20, 52), [7, 20, 255]) && same(at(23, 63), [4, 31, 255]), [at(20, 52), at(23, 63)]);
  check("64×32: 아래쪽 겉옷 칸은 비어 있다", at(4, 36)[2] === 0 && at(52, 52)[2] === 0 && at(4, 52)[2] === 0 && at(20, 36)[2] === 0);
  check("64×32: 픽셀 수가 다르면 거부한다", rejects(() => Character.expandLegacySkin(new Uint8ClampedArray(10)), "skin"));
  check("스킨 틀: 사람형과 토끼 모두 64×64", same(Character.readPngSize(asset("humanoid-template.png")), { width: 64, height: 64 }) && same(Character.readPngSize(asset("rabbit-template.png")), { width: 64, height: 64 }));
}

// ── 7. 올린 캐릭터 한 벌 ──
{
  const skin = Character.load({ kind: "skin", image: { width: 64, height: 64 } });
  check("올리기: 스킨만 올리면 사람형에 귀 머리띠가 붙는다", skin.cubeCount === 14);
  check("올리기: 귀 머리띠는 끌 수 있다", Character.load({ kind: "skin", image: { width: 64, height: 64 }, earBand: false }).cubeCount === 12);
  const model = Character.load({ kind: "model", model: asset("rabbit.geo.json").toString(), image: { width: 64, height: 64 } });
  check("올리기: 모델과 그림을 올리면 그 모델 그대로다(머리띠 없음)", model.cubeCount === 9 && !model.bones.some(b => b.name.startsWith("band")));
  check("올리기: 정리하지 않은 64×32 스킨은 거부한다", rejects(() => Character.load({ kind: "skin", image: { width: 64, height: 32 } }), "skin"));
  check("올리기: 모르는 종류는 거부한다", rejects(() => Character.load({ kind: "gif" }), "format") && rejects(() => Character.load(null), "format"));
  check("올리기: 깨진 모델은 거부한다", rejects(() => Character.load({ kind: "model", model: "{", image: { width: 64, height: 64 } }), "json"));
}

// ── 8. three.js 물체 ──
{
  const warn = console.warn; console.warn = () => {};
  const THREE = require("../vendor/three.min.js");
  console.warn = warn;
  const material = new THREE.MeshBasicMaterial();
  for (const [label, built] of [["토끼", Character.build(Character.rabbit())], ["사람형", Character.build(Character.humanoid(), { earBand: true })]]) {
    const rig = Character.toThree(THREE, built, material, new THREE.MeshBasicMaterial());
    let meshes = 0, badUv = 0;
    rig.object.traverse(o => {
      if (!o.isMesh) return;
      meshes++;
      for (const v of o.geometry.attributes.uv.array) if (!(v >= -1e-9 && v <= 1 + 1e-9)) badUv++;
    });
    rig.object.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rig.object);
    const size = box.getSize(new THREE.Vector3());
    check(label + ": 상자 수만큼 물체가 생기고 UV 가 0~1 안에 있다", meshes === built.cubeCount && badUv === 0, { meshes, badUv });
    check(label + ": 발바닥이 바닥에 닿고 좌우 가운데에 선다", near(box.min.y, 0, 0.02) && near(box.min.x + box.max.x, 0, 1e-6), [box.min.y, box.min.x, box.max.x]);
    check(label + ": 맞춤 상한(전체 키 1.6 · 폭 0.9 · 앞뒤 1.0)을 크게 넘지 않는다", size.y <= 1.6 + 0.05 && size.x <= 0.9 + 0.05 && size.z <= 1.0 + 0.05, [size.x, size.y, size.z]);
    const arm = rig.groups[rig.roles.leftArm[0]], other = rig.groups[rig.roles.rightArm[0]];
    const a = arm.getWorldPosition(new THREE.Vector3()), b = other.getWorldPosition(new THREE.Vector3());
    check(label + ": 왼팔이 -X, 오른팔이 +X 에 있다", a.x < 0 && b.x > 0, [a.x, b.x]);
    const before = arm.rotation.x;
    rig.apply(Character.pose("air", 0, 9));
    check(label + ": 동작을 주면 팔이 돈다", arm.rotation.order === "ZYX" && !near(arm.rotation.x, before), [before, arm.rotation.x]);
    rig.apply({});
    check(label + ": 동작을 빼면 원래 자세로 돌아온다", near(arm.rotation.x, before));
  }
  // 사람형 머리 앞면의 UV 가 스킨의 얼굴 자리인지 실제 버퍼에서 확인한다.
  const rig = Character.toThree(THREE, Character.build(Character.humanoid()), material);
  let head = null;
  rig.object.traverse(o => { if (o.isMesh && o.parent.name === "head") head = o; });
  const uv = head.geometry.attributes.uv.array, nz = 5 * 8;
  check("사람형 머리: -Z 면(정면)의 왼쪽 위 꼭짓점이 스킨의 (8,8)이다", near(uv[nz], 8 / 64) && near(uv[nz + 1], 1 - 8 / 64) && near(uv[nz + 6], 16 / 64) && near(uv[nz + 7], 1 - 16 / 64), Array.from(uv.slice(nz, nz + 8)));
  // 빠진 면은 삼각형에서도 빠진다.
  const partial = Character.toThree(THREE, Character.build(Character.parseGeometry(one({ origin: [0, 0, 0], size: [2, 2, 2], uv: { north: { uv: [0, 0] }, up: { uv: [4, 0] } } }))), material);
  let indices = 0;
  partial.object.traverse(o => { if (o.isMesh) indices = o.geometry.index.count; });
  check("면별 UV: 적지 않은 면은 그리지 않는다", indices === 12, indices);
  const tex = Character.configureTexture(THREE, new THREE.Texture());
  check("텍스처 설정: 픽셀이 번지지 않게 한다", tex.magFilter === THREE.NearestFilter && tex.minFilter === THREE.NearestFilter && tex.generateMipmaps === false && tex.colorSpace === THREE.SRGBColorSpace);
}

// ── 9. 참가자 여덟 벌(3단계): 표식색, 등번호, 재질, 윤곽선 ──
{
  const THREE = require("../vendor/three.min.js");
  const Maps = require("../dash/maps.js");
  const { PALETTE, MARK, DIGITS } = Character;
  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const roads = Maps.list.flatMap(m => m.zones.flatMap(z => z.road)).map(rgb);
  check("여덟 벌: 여덟 개이고 털색·표식색이 모두 다르다", PALETTE.length === 8 && new Set(PALETTE.map(p => p.fur)).size === 8 && new Set(PALETTE.map(p => p.mark)).size === 8);
  const worst = Math.min(...PALETTE.flatMap(p => roads.map(r => contrast(rgb(p.mark), r))));
  check("여덟 벌: 표식색은 모든 맵의 모든 길 색과 대비 3:1 이상이다", worst >= 3, Math.round(worst * 100) / 100);
  check("윤곽선 색은 모든 길 색과 대비 7:1 이상이다", Math.min(...roads.map(r => contrast(rgb("#2b2340"), r))) >= 7);
  // 등번호의 흰 바탕 위에서 표식색 숫자가 읽혀야 한다.
  check("여덟 벌: 표식색은 등번호의 흰 바탕과 대비 4.5:1 이상이다", Math.min(...PALETTE.map(p => contrast(rgb(p.mark), [255, 255, 255]))) >= 4.5, PALETTE.map(p => Math.round(contrast(rgb(p.mark), [255, 255, 255]) * 10) / 10));

  // 색각: 정상, 제1색각, 제2색각(Machado 2009, 강도 1.0)으로 바꾼 뒤에도 표식색 여덟 개가 서로 떨어져 있어야 한다.
  {
    const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const views = {
      normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
      deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]]
    };
    const lab = (c, m) => {
      const l0 = c.map(lin), l = m.map(r => Math.min(1, Math.max(0, r[0] * l0[0] + r[1] * l0[1] + r[2] * l0[2])));
      const X = (0.4124 * l[0] + 0.3576 * l[1] + 0.1805 * l[2]) / 0.95047, Y = 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2], Z = (0.0193 * l[0] + 0.1192 * l[1] + 0.9505 * l[2]) / 1.08883;
      const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
      return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
    };
    const nearest = {};
    for (const [name, m] of Object.entries(views)) {
      const labs = PALETTE.map(p => lab(rgb(p.mark), m));
      let best = Infinity, pair = "";
      for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) {
        const d = Math.hypot(labs[a][0] - labs[b][0], labs[a][1] - labs[b][1], labs[a][2] - labs[b][2]);
        if (d < best) { best = d; pair = (a + 1) + "-" + (b + 1); }
      }
      nearest[name] = [Math.round(best * 10) / 10, pair];
    }
    check("여덟 벌: 표식색은 정상·제1·제2 색각 어디서도 가장 가까운 쌍의 거리(ΔE)가 30 이상이다", Object.values(nearest).every(x => x[0] >= 30), nearest);
  }

  const png = decodePng(asset("rabbit.png"));
  const count = (px, c) => { let n = 0; for (let i = 0; i < px.length; i += 4) if (px[i] === c[0] && px[i + 1] === c[1] && px[i + 2] === c[2] && px[i + 3] === 255) n++; return n; };
  check("기본 토끼 스킨: 표식 자리(목도리·귀 끝)가 있다", count(png.rgba, MARK.main) >= 30 && count(png.rgba, MARK.shade) >= 1, [count(png.rgba, MARK.main), count(png.rgba, MARK.shade)]);
  const keep = Uint8ClampedArray.from(png.rgba);
  const dressed = PALETTE.map((p, i) => Character.dressRabbit(png.rgba, { fur: p.fur, mark: p.mark, number: i + 1 }));
  check("차림새: 원본 픽셀은 건드리지 않는다", same(Array.from(png.rgba), Array.from(keep)));
  check("차림새: 표식 자리와 털색 자리(세 톤 모두)가 남지 않는다", dressed.every(d => count(d, MARK.main) === 0 && count(d, MARK.shade) === 0 && ["base", "shade", "light"].every(k => count(d, Character.FUR[k]) === 0)));
  check("차림새: 표식색이 목도리·귀 끝·등번호에 칠해진다", dressed.every((d, i) => count(d, rgb(PALETTE[i].mark)) >= 30 + 5), dressed.map((d, i) => count(d, rgb(PALETTE[i].mark))));
  // 색을 전혀 못 가려도 번호로 구분된다. 4×5 글꼴에서 한 칸만 다른 쌍은 5-6, 6-8 둘뿐이어야 한다(그보다 가까운 쌍이 생기면 안 된다).
  {
    const cells = n => DIGITS[n].join("");
    const close = [];
    for (let a = 1; a <= 8; a++) for (let b = a + 1; b <= 8; b++) {
      let d = 0;
      for (let k = 0; k < 20; k++) if (cells(a)[k] !== cells(b)[k]) d++;
      if (d <= 1) close.push(a + "-" + b + ":" + d);
    }
    check("번호: 글꼴은 4×5 이고 1~8이 모두 있다", [1, 2, 3, 4, 5, 6, 7, 8].every(n => DIGITS[n] && DIGITS[n].length === 5 && DIGITS[n].every(l => /^[01]{4}$/.test(l))));
    check("번호: 한 칸만 다른 쌍은 5-6 과 6-8 뿐이고 같은 모양은 없다", same(close, ["5-6:1", "6-8:1"]), close);
  }
  const numbered = [1, 2, 3, 4, 5, 6, 7, 8].map(n => Character.dressRabbit(png.rgba, { fur: PALETTE[0].fur, mark: PALETTE[0].mark, number: n }));
  // 그려진 자리를 구현과 다른 길로 확인한다: 텍스처 좌표를 상수로 적는다.
  // 머리 상자(8×7×7, uv [0,0])의 뒤통수는 텍스처 (22,7)~(30,14), 몸통(8×8×6, uv [0,16])의 배는 (6,22)~(14,30)이다.
  // 뒤에서 본 뒤통수의 왼쪽 위 칸이 (22,7)이므로, 숫자의 첫 칸(면의 2열 1행)은 (24,8)이다. 배는 목도리 아래라 (8,24).
  {
    const markRgb = rgb(PALETTE[0].mark);
    const read = (px, x0, y0) => [0, 1, 2, 3, 4].map(y => [0, 1, 2, 3].map(x => {
      const i = ((y0 + y) * png.width + x0 + x) * 4;
      return px[i] === markRgb[0] && px[i + 1] === markRgb[1] && px[i + 2] === markRgb[2] ? "1" : "0";
    }).join(""));
    check("번호: 뒤통수에 글꼴 그대로, 뒤에서 볼 때 뒤집히지 않게 적힌다", numbered.every((px, n) => same(read(px, 24, 8), DIGITS[n + 1])), read(numbered[3], 24, 8));
    check("번호: 배에도 글꼴 그대로 적힌다", numbered.every((px, n) => same(read(px, 8, 24), DIGITS[n + 1])), read(numbered[3], 8, 24));
  }
  // 번호는 뒤통수(+Z 면)와 배(−Z 면)에만 적힌다.
  const built = Character.build(Character.rabbit());
  const faceOf = (bone, face) => rect(built.bones.find(b => b.name === bone).boxes[0].faces[face]);
  const allowed = [faceOf("head", "pz"), faceOf("body", "nz")];
  const plain = Character.dressRabbit(png.rgba, { fur: PALETTE[0].fur, mark: PALETTE[0].mark });
  let outside = 0, inside = 0;
  for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) {
    const i = (y * png.width + x) * 4;
    if (plain[i] === numbered[0][i] && plain[i + 1] === numbered[0][i + 1] && plain[i + 2] === numbered[0][i + 2]) continue;
    if (allowed.some(r => x >= r[0] && x < r[2] && y >= r[1] && y < r[3])) inside++; else outside++;
  }
  check("번호: 뒤통수와 배에만 적힌다", inside > 0 && outside === 0, { inside, outside });
  // 배의 목도리(첫 줄)는 번호 바탕에 덮이지 않는다.
  {
    const r = faceOf("body", "nz");
    let scarf = 0;
    for (let x = r[0]; x < r[2]; x++) { const i = (r[1] * png.width + x) * 4, m = rgb(PALETTE[0].mark); if (numbered[0][i] === m[0] && numbered[0][i + 1] === m[1] && numbered[0][i + 2] === m[2]) scarf++; }
    check("번호: 배의 목도리 한 줄은 그대로 남는다", scarf === 8, scarf);
  }
  check("등번호: 1~8이 아니면 거부한다", rejects(() => Character.dressRabbit(png.rgba, { number: 9 }), "number") && rejects(() => Character.dressRabbit(png.rgba, { number: 0 }), "number") && rejects(() => Character.dressRabbit(png.rgba, { number: "3" }), "number") && rejects(() => Character.dressRabbit(png.rgba, { number: 2.5 }), "number"));
  // 이름 이스터에그
  {
    const { EMBLEMS, SPECIAL_LOOKS, lookFor } = Character;
    const same = (d, i, c) => d[i] === c[0] && d[i + 1] === c[1] && d[i + 2] === c[2];
    const grid = f => { let o = ""; for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) o += f((x + 0.5) / 12 - 1, (y + 0.5) / 12 - 1) ? "1" : "0"; return o; };
    const MAIN = ["rabbit", "star", "clover", "bolt", "spade"];
    const grids = Object.fromEntries(MAIN.map(n => [n, grid(EMBLEMS[n])]));
    const fill = g => g.split("1").length - 1;
    check("이름 차림새: 무늬 다섯 가지가 모두 −1~1 안에 들고 면적이 15~70% 다", MAIN.map(n => [n, EMBLEMS[n]]).every(([n, f]) => { let out = false; for (let a = 0; a < 360; a += 3) if (f(1.02 * Math.cos(a * Math.PI / 180) * 1.42, 1.02 * Math.sin(a * Math.PI / 180) * 1.42)) out = true; for (let t = -1.2; t <= 1.2; t += 0.02) if (f(t, -1.03) || f(t, 1.03) || f(-1.03, t) || f(1.03, t)) out = true; const share = fill(grids[n]) / 576; return !out && share >= 0.15 && share <= 0.7; }), Object.entries(grids).map(([n, g]) => n + " " + Math.round(fill(g) / 5.76) + "%"));
    const differ = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++; return d; };
    const names = Object.keys(grids); let closest = Infinity;
    for (let a = 0; a < names.length; a++) for (let b = a + 1; b < names.length; b++) closest = Math.min(closest, differ(grids[names[a]], grids[names[b]]));
    check("이름 차림새: 무늬끼리 모양이 뚜렷이 다르다(24×24 로 찍어 가장 가까운 두 무늬도 15% 넘게 다르다)", closest / 576 > 0.15, Math.round(closest / 5.76) + "%");
    check("이름 차림새: 좌우 대칭이어야 하는 무늬(토끼·별·스페이드·클로버)는 대칭이고 번개는 아니다", ["rabbit", "star", "spade", "clover"].every(n => { for (let y = -1; y < 1; y += 0.05) for (let x = 0.025; x < 1; x += 0.05) if (EMBLEMS[n](x, y) !== EMBLEMS[n](-x, y)) return false; return true; }) && (() => { for (let y = -1; y < 1; y += 0.05) for (let x = 0.025; x < 1; x += 0.05) if (EMBLEMS.bolt(x, y) !== EMBLEMS.bolt(-x, y)) return true; return false; })());
    check("이름 차림새: 스페이드는 끝이 뾰족하고 볼이 너비를 거의 채우며 받침이 바닥에서 퍼진다", EMBLEMS.spade(0, -0.93) && !EMBLEMS.spade(0.2, -0.8) && EMBLEMS.spade(0.82, 0.15) && EMBLEMS.spade(-0.82, 0.15) && !EMBLEMS.spade(0.9, 0.15) && !EMBLEMS.spade(0.3, 0.7) && EMBLEMS.spade(0, 0.7) && EMBLEMS.spade(0.4, 0.95) && !EMBLEMS.spade(0, 0.98));
    check("이름 차림새: 스페이드 안의 하트는 스페이드 안에 들어 있다", (() => { for (let y = -0.99; y < 1; y += 0.02) for (let x = -0.99; x < 1; x += 0.02) if (EMBLEMS.spadeHeart(x, y) && !EMBLEMS.spade(x, y)) return false; return EMBLEMS.spadeHeart(0, 0) && EMBLEMS.spade(0.6, 0.1) && !EMBLEMS.spadeHeart(0.6, 0.1); })());
    check("이름 차림새: 스페이드의 옆선은 끝에서 볼까지 꺾이지 않고 이어진다(너비가 줄지 않고, 한 걸음의 변화가 고르다)", (() => { const hw = y => { let lo = 0, hi = 1; for (let n = 0; n < 30; n++) { const m = (lo + hi) / 2; if (EMBLEMS.spade(m, y)) lo = m; else hi = m; } return lo; }; let prev = hw(-0.96), prevStep = null, worst = 0; for (let y = -0.95; y <= 0.15; y += 0.01) { const w = hw(y), step = w - prev; if (step < -1e-6) return false; if (prevStep !== null) worst = Math.max(worst, Math.abs(step - prevStep)); prev = w; prevStep = step; } return worst < 0.004; })());
    check("이름 차림새: 클로버는 잎 넷뿐이고 줄기가 없다(위아래로 뒤집어도 같은 모양)", (() => { for (let y = 0.025; y < 1; y += 0.05) for (let x = -0.975; x < 1; x += 0.05) if (EMBLEMS.clover(x, y) !== EMBLEMS.clover(x, -y)) return false; return EMBLEMS.clover(0.5, 0.5) && EMBLEMS.clover(-0.5, -0.5) && !EMBLEMS.clover(0, 0.8) && !EMBLEMS.clover(0.8, 0); })());
    check("이름 차림새: 토끼 무늬는 귀 둘이 떨어져 있고 눈 자리가 비어 있다", EMBLEMS.rabbit(0.33, -0.6) && EMBLEMS.rabbit(-0.33, -0.6) && !EMBLEMS.rabbit(0, -0.6) && !EMBLEMS.rabbit(0.27, 0.4) && EMBLEMS.rabbit(0, 0.4));
    check("이름 차림새: 여섯 이름이 있고 무늬가 있는 이름은 무늬가 모두 실제로 있다(토랴몽·김앗씨는 옷이다)", ["우주리", "삭비", "베지", "단미"].every(n => SPECIAL_LOOKS[n] && SPECIAL_LOOKS[n].emblems.every(e => EMBLEMS[e])) && ["토랴몽", "김앗씨"].every(n => SPECIAL_LOOKS[n] && !SPECIAL_LOOKS[n].emblems && SPECIAL_LOOKS[n].outfit) && Object.keys(SPECIAL_LOOKS).length === 6);
    check("이름 차림새: 정해 준 색 그대로다", SPECIAL_LOOKS["우주리"].fur === "#fedbe0" && SPECIAL_LOOKS["삭비"].fur === "#a661c5" && SPECIAL_LOOKS["삭비"].ink === "#3ccf24");
    const dim = rgb(SPECIAL_LOOKS["베지"].fur);
    check("이름 차림새: 베지는 검은색에 가까운 회색에 노란 번개다", Math.max(...dim) <= 64 && Math.max(...dim) - Math.min(...dim) <= 8 && (() => { const y = rgb(SPECIAL_LOOKS["베지"].ink); return y[0] > 220 && y[1] > 180 && y[2] < 90; })(), dim);
    check("이름 차림새: 다른 이름은 자기 자리의 여덟 벌을 입는다", [0, 3, 7].every(i => { const l = lookFor("토끼", i); return l.fur === PALETTE[i].fur && l.mark === PALETTE[i].mark && l.number === i + 1 && !l.emblem && !l.special; }) && lookFor(undefined, 2).number === 3 && lookFor("", 0).number === 1);
    check("이름 차림새: 물려받은 이름(constructor, toString)은 이스터에그가 아니다", lookFor("constructor", 0).number === 1 && lookFor("toString", 0).number === 1 && lookFor("__proto__", 0).number === 1);
    check("이름 차림새: 앞뒤 공백과 풀어 쓴 한글(NFD)도 같은 이름으로 본다", lookFor(" 삭비 ", 0).special === "삭비" && lookFor("삭비".normalize("NFD"), 0).special === "삭비" && !lookFor("삭비님", 0).special);
    check("이름 차림새: 우주리는 뽑은 값에 따라 토끼 또는 별이다", lookFor("우주리", 0, 0).emblem.shape === "rabbit" && lookFor("우주리", 0, 0.49).emblem.shape === "rabbit" && lookFor("우주리", 0, 0.5).emblem.shape === "star" && lookFor("우주리", 0, 0.999).emblem.shape === "star");
    const drawn = new Set(); for (let i = 0; i < 200; i++) drawn.add(lookFor("우주리", 0).emblem.shape);
    check("이름 차림새: 값을 넘기지 않으면 두 무늬가 다 나온다(200번)", drawn.size === 2 && drawn.has("rabbit") && drawn.has("star"), [...drawn]);
    check("이름 차림새: 범위를 벗어난 값(1, −1, NaN)을 넘겨도 무늬가 정해진다", [1, -1, NaN, "0.2"].every(r => ["rabbit", "star"].includes(lookFor("우주리", 0, r).emblem.shape)));
    check("이름 차림새: 자리 번호가 0~7이 아니면 거부한다", rejects(() => lookFor("삭비", 8), "number") && rejects(() => lookFor("x", -1), "number") && rejects(() => lookFor("x", 1.5), "number"));
    const faces = (() => { const b = Character.build(Character.rabbit()); const box = n => b.bones.find(x => x.name === n).boxes[0]; return { back: box("head").faces.pz, belly: box("body").faces.nz }; })();
    const K = Character.EMBLEM_SCALE;
    let sized = true, drawnRight = true, outside = true, furExact = true, noNumber = true, plated = true; const detail = [];
    for (const name of Object.keys(SPECIAL_LOOKS).filter(n => SPECIAL_LOOKS[n].emblems)) for (const [k, shape] of SPECIAL_LOOKS[name].emblems.entries()) {
      const look = lookFor(name, 4, (k + 0.5) / SPECIAL_LOOKS[name].emblems.length);
      const out = Character.dressLook(png.rgba, look), d = out.rgba, ink = rgb(look.emblem.ink), plate = look.emblem.plate ? rgb(look.emblem.plate) : null;
      if (look.emblem.shape !== shape) drawnRight = false;
      if (!(out.width === png.width * K && out.height === png.height * K && d.length === out.width * out.height * 4)) sized = false;
      const bare = Character.dressRabbit(png.rgba, { fur: look.fur, furExact: true, mark: look.mark, eyes: look.eyes, blush: look.blush });
      // 면 안: 무늬 한가운데 칸은 무늬색, 무늬에서 먼 칸은 바탕색(바탕이 없으면 원래 그림)
      const inFace = new Uint8Array(out.width * out.height);
      for (const [corner, top] of [[faces.back, 0], [faces.belly, 1]]) {
        const dx = Math.sign(corner.tr[0] - corner.tl[0]) || 1, dy = Math.sign(corner.bl[1] - corner.tl[1]) || 1;
        for (let fy = 0; fy < 7 * K; fy++) for (let fx = 0; fx < 8 * K; fx++) {
          const [tx, ty] = Character.faceTexel(corner, fx / K | 0, top + (fy / K | 0));
          const px = tx * K + (dx > 0 ? fx % K : K - 1 - fx % K), py = ty * K + (dy > 0 ? fy % K : K - 1 - fy % K), i = (py * out.width + px) * 4;
          inFace[py * out.width + px] = 1;
          const half = 7 * K / 2 * 0.9, at = (ox, oy) => EMBLEMS[shape]((fx + ox - 4 * K) / half, (fy + oy - 3.5 * K) / half);
          const all = at(0.5, 0.5) && at(-1, -1) && at(2, -1) && at(-1, 2) && at(2, 2) && at(0.5, -1) && at(0.5, 2) && at(-1, 0.5) && at(2, 0.5), none = !at(-1, -1) && !at(2, -1) && !at(-1, 2) && !at(2, 2) && !at(0.5, 0.5);
          const middle = fx >= 2 * K && fx < 6 * K && fy >= 2 * K && fy < 5 * K;
          if (all && !look.emblem.over && !same(d, i, ink)) { drawnRight = false; detail.push(name + ":" + shape + " 안 " + fx + "," + fy); }
          if (none && same(d, i, ink) && contrast(ink, [bare[(ty * png.width + tx) * 4], bare[(ty * png.width + tx) * 4 + 1], bare[(ty * png.width + tx) * 4 + 2]]) > 1.05) { drawnRight = false; detail.push(name + ":" + shape + " 밖 " + fx + "," + fy); }
          if (none && middle && plate && !same(d, i, plate)) plated = false;
        }
      }
      // 면 밖: 키우기만 한 그림과 한 칸도 다르지 않다
      for (let y = 0; y < out.height; y++) for (let x = 0; x < out.width; x++) {
        if (inFace[y * out.width + x]) continue;
        const i = (y * out.width + x) * 4, f = ((y / K | 0) * png.width + (x / K | 0)) * 4;
        if (d[i] !== bare[f] || d[i + 1] !== bare[f + 1] || d[i + 2] !== bare[f + 2] || d[i + 3] !== bare[f + 3]) { outside = false; break; }
      }
      const fur = rgb(look.fur); let base = 0, exact = 0;
      for (let i = 0; i < png.rgba.length; i += 4) if (same(png.rgba, i, Character.FUR.base) && png.rgba[i + 3] === 255) { base++; if (same(bare, i, fur)) exact++; }
      if (!(base > 100 && exact === base)) furExact = false;
      const both = Character.dressLook(png.rgba, Object.assign({ number: 5 }, look)).rgba;
      if (both.length !== d.length || both.some((v, i) => v !== d[i])) noNumber = false;
    }
    check("이름 차림새: 무늬가 있는 차림새만 그림을 " + K + "배로 키운다(여덟 벌은 원래 크기)", sized && K >= 4 && (() => { const o = Character.dressLook(png.rgba, lookFor("아무개", 0)); return o.width === png.width && o.height === png.height; })());
    check("이름 차림새: 뒤통수와 배에 무늬가 모양대로 그려진다(다섯 가지)", drawnRight, detail.slice(0, 5));
    check("이름 차림새: 바탕이 있는 차림새는 무늬 둘레가 바탕색이다", plated);
    check("이름 차림새: 번호 자리 밖은 키우기 전 그림과 같다", outside);
    check("이름 차림새: 털색 자리가 정해 준 색 그대로 칠해진다(파스텔로 섞지 않는다)", furExact);
    check("이름 차림새: 무늬가 있으면 번호를 넘겨도 번호는 적지 않는다", noNumber);
    check("이름 차림새: 단미의 털색은 참고 그림에서 읽은 분홍보다 밝다", (() => { const c = rgb(SPECIAL_LOOKS["단미"].fur); return c[0] > 0xec && c[1] > 0xb0 && c[2] > 0xb0 && c[0] > c[1] && c[0] > c[2]; })());
    {
      // 단미: 테두리 없이 몸 색으로 칠한 스페이드, 가운데에 더 밝은 하트
      const dm = SPECIAL_LOOKS["단미"], out = Character.dressLook(png.rgba, lookFor("단미", 0)), Kd = Character.EMBLEM_SCALE;
      const belly = Character.build(Character.rabbit()).bones.find(b => b.name === "body").boxes[0].faces.nz;
      const dxs = Math.sign(belly.tr[0] - belly.tl[0]) || 1, dys = Math.sign(belly.bl[1] - belly.tl[1]) || 1;
      const pick = (ux, uy) => { const half = 7 * Kd / 2 * 0.9, fx = Math.floor(ux * half + 4 * Kd), fy = Math.floor(uy * half + 3.5 * Kd); const [tx, ty] = Character.faceTexel(belly, fx / Kd | 0, 1 + (fy / Kd | 0)); const px = tx * Kd + (dxs > 0 ? fx % Kd : Kd - 1 - fx % Kd), py = ty * Kd + (dys > 0 ? fy % Kd : Kd - 1 - fy % Kd), i = (py * out.width + px) * 4; return [out.rgba[i], out.rgba[i + 1], out.rgba[i + 2]]; };
      const eq = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
      const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      check("이름 차림새: 단미의 스페이드는 테두리 없이 몸 색과 같은 색이다(요청)", dm.ink === dm.fur && dm.over.length === 1 && eq(pick(0.6, 0.12), rgb(dm.fur)) && eq(pick(0.83, 0.15), rgb(dm.fur)) && eq(pick(0.95, -0.8), [255, 255, 255]));
      check("이름 차림새: 단미의 하트는 스페이드보다 밝다(요청)", dm.over[0].shape === "spadeHeart" && eq(pick(0, 0), rgb(dm.over[0].ink)) && lum(rgb(dm.over[0].ink)) > lum(rgb(dm.ink)) + 15, [dm.ink, dm.over[0].ink]);
      check("이름 차림새: 겹쳐 그릴 모양이 모르는 것이면 거부한다", rejects(() => Character.dressLook(png.rgba, { emblem: { shape: "spade", ink: "#000000", over: [{ shape: "nope", ink: "#000000" }] } }), "emblem"));
    }
    check("이름 차림새: 무늬색과 바탕(바탕이 없으면 털색)의 대비가 3:1 이상이다(몸 색으로 그리는 단미는 예외)", Object.entries(SPECIAL_LOOKS).filter(([n, l]) => n !== "단미" && l.emblems).map(([, l]) => l).every(l => contrast(rgb(l.ink), rgb(l.plate || l.fur)) >= 3), Object.entries(SPECIAL_LOOKS).filter(([, l]) => l.emblems).map(([n, l]) => n + " " + Math.round(contrast(rgb(l.ink), rgb(l.plate || l.fur)) * 10) / 10));
    {
      // 눈 색: 우주리만 앞에서 볼 때 왼쪽 파랑, 오른쪽 초록
      const head = Character.build(Character.rabbit()).bones.find(b => b.name === "head").boxes[0].faces.nz;
      const at = (d, x, y) => { const [tx, ty] = Character.faceTexel(head, x, y), i = (ty * png.width + tx) * 4; return [d[i], d[i + 1], d[i + 2]]; };
      const eyeDark = [58, 44, 52], isEye = c => c[0] === eyeDark[0] && c[1] === eyeDark[1] && c[2] === eyeDark[2];
      const white = c => c[0] === 255 && c[1] === 255 && c[2] === 255, cheek = c => c[0] === 255 && c[1] === 205 && c[2] === 212;
      let eyeCount = 0, cheekCount = 0; for (let y = 0; y < 7; y++) for (let x = 0; x < 8; x++) { if (isEye(at(png.rgba, x, y))) eyeCount++; if (cheek(at(png.rgba, x, y))) cheekCount++; }
      check("이름 차림새: 기본 스킨의 눈동자는 얼굴 면의 (1,3)과 (6,3) 두 칸뿐이고 그 위 칸이 흰 반짝임이다", eyeCount === 2 && isEye(at(png.rgba, 1, 3)) && isEye(at(png.rgba, 6, 3)) && white(at(png.rgba, 1, 2)) && white(at(png.rgba, 6, 2)));
      check("이름 차림새: 기본 스킨의 볼은 얼굴 면의 (0,4)(1,4)(6,4)(7,4) 네 칸뿐이다", cheekCount === 4 && [[0, 4], [1, 4], [6, 4], [7, 4]].every(([x, y]) => cheek(at(png.rgba, x, y))));
      const eyes = SPECIAL_LOOKS["우주리"].eyes.map(rgb);
      const blue = c => c[2] > 200 && c[2] > c[1] + 60 && c[2] > c[0] + 60, green = c => c[1] > 160 && c[1] > c[0] + 60 && c[1] > c[2] + 60;
      check("이름 차림새: 우주리의 눈 색은 [파랑, 초록]이다", blue(eyes[0]) && green(eyes[1]), SPECIAL_LOOKS["우주리"].eyes);
      const small = Character.dressRabbit(png.rgba, lookFor("우주리", 0, 0));
      check("이름 차림새: 우주리는 앞에서 볼 때 왼쪽 눈동자가 파랑, 오른쪽 눈동자가 초록이고 반짝임은 그대로다", same(at(small, 1, 3), 0, eyes[0]) && same(at(small, 6, 3), 0, eyes[1]) && white(at(small, 1, 2)) && white(at(small, 6, 2)));
      const blush = rgb(SPECIAL_LOOKS["우주리"].blush), furU = rgb(SPECIAL_LOOKS["우주리"].fur);
      check("이름 차림새: 우주리는 볼 네 칸에 홍조가 칠해지고, 홍조는 털색보다 뚜렷이 붉다", [[0, 4], [1, 4], [6, 4], [7, 4]].every(([x, y]) => same(at(small, x, y), 0, blush)) && furU[1] - blush[1] >= 50 && blush[0] >= 240 && !same(at(small, 2, 4), 0, blush), SPECIAL_LOOKS["우주리"].blush);
      const big = Character.dressLook(png.rgba, lookFor("우주리", 0, 0)), K2 = Character.EMBLEM_SCALE;
      const [lx, ly] = Character.faceTexel(head, 1, 3), [rx, ry] = Character.faceTexel(head, 6, 3);
      const bigAt = (tx, ty) => { const i = ((ty * K2 + 3) * big.width + tx * K2 + 3) * 4; return [big.rgba[i], big.rgba[i + 1], big.rgba[i + 2]]; };
      check("이름 차림새: 키운 그림에서도 눈 색이 그대로다", same(bigAt(lx, ly), 0, eyes[0]) && same(bigAt(rx, ry), 0, eyes[1]));
      check("이름 차림새: 다른 세 이름과 여덟 벌은 눈과 볼이 그대로다", ["삭비", "베지", "단미", "아무개"].every(n => { const l = lookFor(n, 0, 0); const d = Character.dressRabbit(png.rgba, l); return !l.eyes && !l.blush && isEye(at(d, 1, 3)) && isEye(at(d, 6, 3)) && cheek(at(d, 0, 4)) && cheek(at(d, 7, 4)); }));
      check("이름 차림새: 눈 색이 둘이 아니거나 형식이 틀리면 거부한다", rejects(() => Character.dressRabbit(png.rgba, { eyes: ["#000000"] }), "color") && rejects(() => Character.dressRabbit(png.rgba, { eyes: "#000000" }), "color") && rejects(() => Character.dressRabbit(png.rgba, { eyes: ["blue", "#00ff00"] }), "color"));
    }
    check("이름 차림새: 모르는 무늬는 거부한다", rejects(() => Character.dressLook(png.rgba, { emblem: { shape: "heart", ink: "#000000" } }), "emblem") && rejects(() => Character.dressLook(png.rgba, { emblem: { shape: "constructor", ink: "#000000" } }), "emblem"));
    const before = Character.dressRabbit(png.rgba, { fur: PALETTE[0].fur, mark: PALETTE[0].mark, number: 1 });
    check("이름 차림새: 여덟 벌의 결과는 그대로다(lookFor 를 거쳐도 같은 그림)", Character.dressLook(png.rgba, lookFor("아무개", 0)).rgba.every((v, i) => v === before[i]));

    // ── 토랴몽·김앗씨(옷과 소품. 번호표도 무늬도 없다) ──
    {
      const crypto = require("node:crypto");
      const K = Character.EMBLEM_SCALE, hexOf = c => "#" + c.map(v => v.toString(16).padStart(2, "0")).join("");
      const tor = lookFor("토랴몽", 3), gim = lookFor("김앗씨", 3), fitOf = b => JSON.stringify([b.fit, b.size, b.bounds]);
      const base = Character.build(Character.rabbit()), builtTor = Character.builtFor(tor), builtGim = Character.builtFor(gim);
      // 면 위 좌표(칸 단위, 바깥에서 왼쪽 위가 0, 0)의 색을 EMBLEM_SCALE 배 그림에서 읽는다
      const sample = (dressed, built, bone, face, cx, cy) => {
        const c = built.bones.find(b => b.name === bone).boxes[0].faces[face];
        const dx = Math.sign(c.tr[0] - c.tl[0]) || 1, dy = Math.sign(c.bl[1] - c.tl[1]) || 1;
        const fx = Math.floor(cx * K), fy = Math.floor(cy * K);
        const px = dx > 0 ? c.tl[0] * K + fx : c.tl[0] * K - 1 - fx, py = dy > 0 ? c.tl[1] * K + fy : c.tl[1] * K - 1 - fy, i = (py * dressed.width + px) * 4;
        return [dressed.rgba[i], dressed.rgba[i + 1], dressed.rgba[i + 2]];
      };
      const eq = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
      // 옷을 입히지 않은 작은 그림(털색·표식색만 입힌 것)의 같은 칸. 옷을 칠하지 않은 곳은 이 색 그대로여야 한다
      const bare = look => { const small = Character.dressRabbit(png.rgba, { fur: look.fur, furExact: look.furExact, mark: look.mark, eyes: look.eyes, blush: look.blush }); return (built, bone, face, cx, cy) => { const c = Character.faceTexel(built.bones.find(b => b.name === bone).boxes[0].faces[face], Math.floor(cx), Math.floor(cy)), i = (c[1] * 64 + c[0]) * 4; return [small[i], small[i + 1], small[i + 2]]; }; };
      const dTor = Character.dressLook(png.rgba, tor), dGim = Character.dressLook(png.rgba, gim), bareTor = bare(tor), bareGim = bare(gim);
      check("토랴몽·김앗씨: 털색·표식색이 정해 준 색이고 털은 섞지 않고 칠한다", SPECIAL_LOOKS["토랴몽"].fur === "#8fdcff" && SPECIAL_LOOKS["토랴몽"].mark === "#2f8fd0" && SPECIAL_LOOKS["김앗씨"].fur === "#65666f" && SPECIAL_LOOKS["김앗씨"].mark === "#1b1b20" && tor.furExact === true && gim.furExact === true);
      check("토랴몽·김앗씨: 번호도 무늬도 없다(number·emblem 이 없고 lookFor 가 오류 없이 돈다)", [tor, gim].every(l => l.number === undefined && l.emblem === undefined && l.outfit) && lookFor("김앗씨", 0, 0.9).emblem === undefined);
      check("토랴몽·김앗씨: 뒤통수와 배에 흰 바탕(번호표)이 없다", [[dTor, builtTor, "토랴몽"], [dGim, builtGim, "김앗씨"]].every(([d, b]) => {
        for (const [bone, face, rows] of [["head", "pz", 7], ["body", "nz", 8]]) for (let y = 0; y < rows; y++) for (let x = 0; x < 8; x++) if (eq(sample(d, b, bone, face, x + 0.5, y + 0.5), [255, 255, 255])) return false;
        return true;
      }));
      // 옷: 토랴몽의 가디건은 몸통 옆·등과 두 팔을 덮고 앞 가운데는 털이 보이며 소매 끝 한 칸은 털색이다
      const coat = [0xa5, 0x8d, 0x7f];
      check("토랴몽: 가디건이 몸통 옆·등과 두 팔을 덮는다(연고동색)", ["px", "nx", "pz"].every(f => eq(sample(dTor, builtTor, "body", f, 3, 3.5), coat)) && ["leftArm", "rightArm"].every(a => ["px", "nx", "pz", "nz"].every(f => eq(sample(dTor, builtTor, a, f, 1, 1.5), coat))));
      check("토랴몽: 앞은 가운데가 열려 털이 보이고 양쪽 앞섶은 가디건이며 단추가 있다", eq(sample(dTor, builtTor, "body", "nz", 4, 4), bareTor(builtTor, "body", "nz", 4, 4)) && eq(sample(dTor, builtTor, "body", "nz", 1.5, 4), coat) && eq(sample(dTor, builtTor, "body", "nz", 6.9, 4), coat) && eq(sample(dTor, builtTor, "body", "nz", 5.9, 2.5), [0x6f, 0x5a, 0x4f]));
      check("토랴몽: 소매 끝 한 칸은 털색으로 남는다", ["leftArm", "rightArm"].every(a => ["px", "nx", "pz", "nz"].every(f => eq(sample(dTor, builtTor, a, f, 1, 5.5), bareTor(builtTor, a, f, 1, 5.5)) && !eq(sample(dTor, builtTor, a, f, 1, 5.5), coat))));
      check("토랴몽: 수박은 몸통 옆구리에 붙은 상자이고 껍질·줄무늬 색이 나온다", (() => {
        const bone = builtTor.bones.find(b => b.name === "melonBag"), seen = new Set();
        for (let y = 0.5; y < 5; y += 1) for (let x = 0.5; x < 5; x += 1) seen.add(hexOf(sample(dTor, builtTor, "melonBag", "nz", x, y)));
        return bone && builtTor.bones[bone.parent].name === "body" && bone.boxes.length === 1 && seen.has("#4fae45") && seen.has("#1f6b2e");
      })());
      check("토랴몽: 그물과 어깨끈은 빨강(#e5483f)을 뒤 색과 50% 섞은 색이다", (() => {
        const net = [0xe5, 0x48, 0x3f], mix = (a, b) => a.map((v, i) => Math.round((v + b[i]) / 2));
        const lineHere = sample(dTor, builtTor, "melonBag", "nz", 0.1, 2.0);
        return (eq(lineHere, mix([0x4f, 0xae, 0x45], net)) || eq(lineHere, mix([0x1f, 0x6b, 0x2e], net))) && eq(sample(dTor, builtTor, "melonStrap", "nz", 0.5, 2), mix(coat, net));
      })());
      check("토랴몽: 수박을 받치는 팔을 따로 만들지 않는다(팔 뼈대는 기본 토끼와 같은 둘뿐)", builtTor.bones.filter(b => b.role === "leftArm" || b.role === "rightArm").length === 2);
      // 김앗씨: 후드티·주머니·끈, 빨간 눈, 비니와 패치, 대일밴드
      const hood = [0x1b, 0x1b, 0x20], pocket = [0x34, 0x34, 0x3c], gimFur = [0x65, 0x66, 0x6f];
      check("김앗씨: 후드티가 몸통과 두 팔을 덮고 소매 끝 한 칸은 털색이며, 배에 주머니와 목 앞에 끈 두 줄이 있다", ["px", "nx", "pz"].every(f => eq(sample(dGim, builtGim, "body", f, 3, 3.5), hood)) && ["leftArm", "rightArm"].every(a => ["px", "nx", "pz", "nz"].every(f => eq(sample(dGim, builtGim, a, f, 1, 1.5), hood) && eq(sample(dGim, builtGim, a, f, 1, 5.5), bareGim(builtGim, a, f, 1, 5.5)))) && eq(sample(dGim, builtGim, "body", "nz", 4, 5.7), pocket) && eq(sample(dGim, builtGim, "body", "nz", 3.25, 2), pocket) && eq(sample(dGim, builtGim, "body", "nz", 4.75, 2), pocket));
      check("김앗씨: 후드티와 털의 경계가 보인다(소매 끝 털색과 후드티색의 명도 차이)", (() => { const l = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; return l(gimFur) - l(hood) >= 40; })());
      check("김앗씨: 두 눈이 #e8202f 이다(작은 그림의 눈 칸)", (() => { const small = Character.dressRabbit(png.rgba, gim), at = (x, y) => { const c = Character.faceTexel(base.bones.find(b => b.name === "head").boxes[0].faces.nz, x, y), i = (c[1] * 64 + c[0]) * 4; return [small[i], small[i + 1], small[i + 2]]; }; return eq(at(1, 3), [0xe8, 0x20, 0x2f]) && eq(at(6, 3), [0xe8, 0x20, 0x2f]); })());
      check("김앗씨: 비니(몸체·접은 단)와 검은 패치 안의 흰 눈 둘·네모난 입", (() => {
        const cuff = builtGim.bones.find(b => b.name === "beanieCuff"), cap = builtGim.bones.find(b => b.name === "beanieCap");
        const w = 9, white = [0xf2, 0xf1, 0xf4], patch = [0x1b, 0x1b, 0x20];
        const row = y => { const r = []; for (let x = 0; x < w * K; x++) r.push(sample(dGim, builtGim, "beanieCuff", "nz", (x + 0.5) / K, y)); return r; };
        const whites = r => { let n = 0, on = false; for (const c of r) { const hit = eq(c, white); if (hit && !on) n++; on = hit; } return n; };
        return cuff && cap && builtGim.bones[cuff.parent].name === "head" && eq(sample(dGim, builtGim, "beanieCap", "nz", 4, 1), [0xc4, 0xc4, 0xca]) && eq(sample(dGim, builtGim, "beanieCuff", "nz", 0.3, 1.5), [0xdd, 0xdd, 0xe2]) && eq(sample(dGim, builtGim, "beanieCuff", "nz", 4.5, 0.5), patch) && whites(row(1.0)) === 2 && whites(row(2.1)) === 1;
      })());
      check("김앗씨: 패치가 비니 단의 좌우 가운데에 있다", (() => {
        let lo = Infinity, hi = -Infinity;
        for (let y = 0.4; y < 2.6; y += 0.25) for (let x = 0; x < 9 * K; x++) if (eq(sample(dGim, builtGim, "beanieCuff", "nz", (x + 0.5) / K, y), [0x1b, 0x1b, 0x20])) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
        return hi > lo && Math.abs((lo + hi + 1) / 2 - 9 * K / 2) <= 1;
      })());
      check("김앗씨: 뒤통수를 비니가 덮고(번호표가 있던 자리), 비니 위로 귀가 나온다", (() => {
        const head = builtGim.bones.find(b => b.name === "head"), ear = builtGim.bones.find(b => b.role === "leftEar"), cap = builtGim.bones.find(b => b.name === "beanieCap");
        return eq(sample(dGim, builtGim, "head", "pz", 4, 3), [0xc4, 0xc4, 0xca]) && eq(sample(dGim, builtGim, "head", "pz", 4, 5), [0xc4, 0xc4, 0xca]) && ear && cap && builtGim.bones[ear.parent] === head && builtGim.bones[cap.parent] === head;
      })());
      check("김앗씨: 눈 아래 볼에 대일밴드(#c9844f, 가운데 #f6d9b4)가 있고 눈 칸을 가리지 않는다", (() => {
        const seen = new Set(); let onEye = false;
        for (let y = 0; y < 7; y += 0.125) for (let x = 0; x < 8; x += 0.125) {
          const c = sample(dGim, builtGim, "head", "nz", x, y), h = hexOf(c);
          if (h === "#c9844f" || h === "#f6d9b4") { seen.add(h); if (y < 4) onEye = true; }
        }
        return seen.has("#c9844f") && seen.has("#f6d9b4") && !onEye;
      })());
      check("김앗씨: 앞머리·귀걸이 같은 사람의 특징을 만들지 않는다(덧붙인 뼈대는 비니 둘과 후드뿐)", builtGim.bones.filter(b => !base.bones.some(x => x.name === b.name)).map(b => b.name).sort().join() === "beanieCap,beanieCuff,hoodBack");
      check("옷 소품: 상자를 더해도 전체 배율·맞춤·크기·범위가 기본 토끼와 같다", fitOf(builtTor) === fitOf(base) && fitOf(builtGim) === fitOf(base) && builtTor.cubeCount > base.cubeCount && builtGim.cubeCount > base.cubeCount);
      check("옷 소품: 덧붙인 상자의 그림 자리는 기본 스킨이 쓰는 자리와 겹치지 않는다", (() => {
        const used = (built, names) => { const cells = new Map(); let clash = 0;
          for (const b of built.bones) for (const bx of b.boxes) { if (!bx.faces) continue; const mine = names.includes(b.name);
            for (const f of Object.values(bx.faces)) { if (!f) continue;
              const x0 = Math.min(f.tl[0], f.tr[0], f.bl[0], f.br[0]), x1 = Math.max(f.tl[0], f.tr[0], f.bl[0], f.br[0]), y0 = Math.min(f.tl[1], f.tr[1], f.bl[1], f.br[1]), y1 = Math.max(f.tl[1], f.tr[1], f.bl[1], f.br[1]);
              for (let y = Math.floor(y0); y < Math.ceil(y1); y++) for (let x = Math.floor(x0); x < Math.ceil(x1); x++) { const key = x + "," + y, prev = cells.get(key); if (prev !== undefined && prev !== b.name) clash++; cells.set(key, b.name); } } }
          return clash; };
        return used(builtTor, ["melonBag", "melonStrap"]) === 0 && used(builtGim, ["beanieCuff", "beanieCap", "hoodBack"]) === 0;
      })());
      check("옷 소품: 새 상자는 머리·몸통의 자식이라 자세를 같이 따른다(역할이 없는 뼈대)", [[builtTor, ["melonBag", "melonStrap"], "body"], [builtGim, ["beanieCuff", "beanieCap"], "head"], [builtGim, ["hoodBack"], "body"]].every(([b, names, parent]) => names.every(n => { const x = b.bones.find(v => v.name === n); return x && x.role === null && b.bones[x.parent].name === parent; })));
      // 수정 전과 같은 그림: 여덟 벌과 기존 네 이름(우주리는 두 무늬)의 그림을 수정 전에 구해 둔 해시와 맞춘다
      const digest = d => crypto.createHash("sha1").update(Buffer.from(d.rgba)).digest("hex").slice(0, 12) + ":" + d.width + "x" + d.height;
      const GOLDEN = { seat: ["9cae783b06aa:64x64", "cf2f7a35cc14:64x64", "84ebd65349c9:64x64", "072f6fa3f618:64x64", "c46e8a55aba5:64x64", "ded75d4c7884:64x64", "d602d53381c7:64x64", "8a307f9e1cf4:64x64"], 삭비: "8b70baa4ffc8:512x512", 베지: "3e14cf02f470:512x512", 단미: "d7461b2cd6d2:512x512", 우주리: ["c3a5ca6d82f4:512x512", "94c7847c38a6:512x512"] };
      check("이름 차림새: 기존 여덟 벌과 네 이름의 그림은 수정 전과 같다(해시)", GOLDEN.seat.every((h, i) => digest(Character.dressLook(png.rgba, lookFor("아무개", i))) === h) && digest(Character.dressLook(png.rgba, lookFor("삭비", 0, 0))) === GOLDEN.삭비 && digest(Character.dressLook(png.rgba, lookFor("베지", 0, 0))) === GOLDEN.베지 && digest(Character.dressLook(png.rgba, lookFor("단미", 0, 0))) === GOLDEN.단미 && digest(Character.dressLook(png.rgba, lookFor("우주리", 0, 0))) === GOLDEN.우주리[0] && digest(Character.dressLook(png.rgba, lookFor("우주리", 0, 0.7))) === GOLDEN.우주리[1]);
      check("이름 차림새: 기본 토끼 모델은 바뀌지 않는다(옷이 없는 차림새는 기본 모델을 그대로 쓴다)", fitOf(Character.builtFor(lookFor("아무개", 0))) === fitOf(base) && Character.builtFor(lookFor("우주리", 0, 0)).cubeCount === base.cubeCount && Character.builtFor({}).boneCount === base.boneCount);
      check("이름 차림새: 모르는 옷은 거부한다", rejects(() => Character.builtFor({ outfit: "nope" }), "outfit"));
    }
  }
  check("차림새: 색 형식이 틀리면 거부한다", rejects(() => Character.dressRabbit(png.rgba, { mark: "red" }), "color"));
  check("차림새: 크기가 다른 그림은 거부한다", rejects(() => Character.dressRabbit(new Uint8ClampedArray(16), {}), "texture"));

  // 텍스처: 위에서 아래로 적힌 픽셀의 첫 줄이 자료 텍스처의 마지막 줄이 된다.
  const tiny = new Uint8ClampedArray(2 * 2 * 4);
  tiny.set([10, 20, 30, 255], 0);
  const tex = Character.textureFrom(THREE, tiny, 2, 2);
  check("텍스처 만들기: 줄을 뒤집고 픽셀이 번지지 않게 한다", tex.image.data[8] === 10 && tex.image.data[0] === 0 && tex.magFilter === THREE.NearestFilter && tex.colorSpace === THREE.SRGBColorSpace, Array.from(tex.image.data));
  check("텍스처 만들기: 픽셀 수가 맞지 않으면 거부한다", rejects(() => Character.textureFrom(THREE, tiny, 4, 4), "texture"));

  const mats = Character.materials(THREE, tex);
  check("재질: 겉옷의 투명한 칸을 잘라 낸다(alphaTest 0.5, 반투명 아님)", mats.skin.alphaTest === 0.5 && mats.skin.transparent === false && mats.skin.map === tex);
  check("재질: 윤곽선은 뒤집어 그리고, 겉옷 재질은 양면을 그린다", mats.outline.side === THREE.BackSide && mats.plain.map === null && mats.overlay.side === THREE.DoubleSide && mats.overlay.alphaTest === 0.5 && mats.overlay.map === tex);

  const tally = rig => { let rims = 0, meshes = 0; rig.object.traverse(o => { if (o.isMesh) { if (o.name === "outline") rims++; else meshes++; } }); return { rims, meshes }; };
  const rabbitRig = Character.toThree(THREE, built, mats.skin, mats.plain, mats.outline, mats.overlay);
  check("윤곽선: 토끼의 상자 9개에 하나씩 붙는다", built.cubeCount === 9 && same(tally(rabbitRig), { rims: 9, meshes: 9 }), tally(rabbitRig));
  const humanBuilt = Character.load({ kind: "skin", image: { width: 64, height: 64 } });
  const humanRig = Character.toThree(THREE, humanBuilt, mats.skin, mats.plain, mats.outline, mats.overlay);
  check("윤곽선: 사람형은 몸 6개와 귀 머리띠 2개에만 붙고 겉옷 6개에는 붙지 않는다", same(tally(humanRig), { rims: 8, meshes: 14 }), tally(humanRig));
  check("윤곽선: 주지 않으면 만들지 않는다", tally(Character.toThree(THREE, built, mats.skin)).rims === 0);
  // 두께는 미터로 정한다: 축척을 곱하면 어느 모델이든 같은 굵기다. 겉옷이 덮은 상자는 겉옷 밖에 두른다.
  const thickness = (rig, b, bone) => {
    let t = null;
    rig.object.traverse(o => {
      if (o.name !== "outline" || o.parent.parent.name !== bone || t !== null) return;
      const big = o.geometry.parameters, base = o.parent.geometry.parameters;
      const d = [big.width - base.width, big.height - base.height, big.depth - base.depth];
      t = near(d[0], d[1]) && near(d[1], d[2]) ? d[0] / 2 * b.fit.scale : NaN;      // 세 방향이 같아야 한다
    });
    return t;
  };
  check("윤곽선: 토끼 몸통의 두께는 사방 0.018m 다", near(thickness(rabbitRig, built, "body"), 0.018, 1e-9) && Character.OUTLINE === 0.018, thickness(rabbitRig, built, "body"));
  check("윤곽선: 사람형 머리는 모자 층(0.5칸) 밖에 0.018m 를 두른다", near(thickness(humanRig, humanBuilt, "head"), 0.018 + 0.5 * humanBuilt.fit.scale, 1e-9), thickness(humanRig, humanBuilt, "head"));
  check("윤곽선: 귀 머리띠(겉옷이 덮지 않는다)는 0.018m 다", near(thickness(humanRig, humanBuilt, "bandLeftEar"), 0.018, 1e-9));
  // 겉옷 층은 겉옷 재질로 그린다.
  let hatMaterial = null, headMaterial = null;
  humanRig.object.traverse(o => { if (o.isMesh && o.name !== "outline") { if (o.parent.name === "hat") hatMaterial = o.material; if (o.parent.name === "head") headMaterial = o.material; } });
  check("겉옷 층: 양면 재질로 그리고 몸은 한 면 재질로 그린다", hatMaterial === mats.overlay && headMaterial === mats.skin);
  // 몸 전체를 살짝 부풀린 모델도 윤곽선이 붙는다(겉옷은 뼈대 이름으로 가린다).
  {
    const puffy = Character.build(Character.parseGeometry(one({ origin: [0, 0, 0], size: [4, 4, 4], uv: [0, 0], inflate: 0.1 })));
    check("윤곽선: 부풀린 상자(겉옷 이름이 아님)에도 붙는다", tally(Character.toThree(THREE, puffy, mats.skin, mats.plain, mats.outline)).rims === 1);
    const plate = Character.build(Character.parseGeometry(one({ origin: [0, 0, 0], size: [6, 6, 0], uv: { north: { uv: [0, 0] } } })));
    check("윤곽선: 한 면만 있는 판에는 붙지 않는다", tally(Character.toThree(THREE, plate, mats.skin, mats.plain, mats.outline)).rims === 0);
  }
  // 자바 스킨 맞추기.
  {
    const skin = new Uint8ClampedArray(64 * 64 * 4).fill(255);
    const at = (x, y) => (y * 64 + x) * 4 + 3;
    skin[at(10, 10)] = 0; skin[at(20, 20)] = 0; skin[at(40, 60)] = 0;     // 머리, 몸, 왼팔에 투명한 칸
    skin[at(40, 40)] = 0;                                                 // 겉옷(오른 소매)의 투명한 칸
    const fixed = Character.normalizeSkin(skin, false);
    check("자바 스킨: 기본 층의 투명한 칸은 불투명하게 한다", fixed[at(10, 10)] === 255 && fixed[at(20, 20)] === 255 && fixed[at(40, 60)] === 255);
    check("자바 스킨: 겉옷 층의 투명한 칸은 그대로 둔다", fixed[at(40, 40)] === 0 && fixed[at(40, 4)] === 255);
    check("자바 스킨: 원본은 건드리지 않는다", skin[at(10, 10)] === 0);
    const legacyFull = Character.normalizeSkin(new Uint8ClampedArray(64 * 64 * 4).fill(255), true);
    check("옛 스킨: 모자 층이 꽉 차 있으면 모자 층을 투명하게 한다", legacyFull[at(40, 4)] === 0 && legacyFull[at(63, 15)] === 0 && legacyFull[at(10, 10)] === 255 && legacyFull[at(40, 20)] === 255);
    const withHat = new Uint8ClampedArray(64 * 64 * 4).fill(255);
    withHat[at(50, 5)] = 0;
    check("옛 스킨: 모자 층에 투명한 칸이 있으면 그대로 둔다", Character.normalizeSkin(withHat, true)[at(40, 4)] === 255);
    check("자바 스킨: 크기가 다르면 거부한다", rejects(() => Character.normalizeSkin(new Uint8ClampedArray(64 * 32 * 4), false), "skin"));
  }
  let disposed = 0;
  rabbitRig.object.traverse(o => { if (o.isMesh) o.geometry.addEventListener("dispose", () => disposed++); });
  rabbitRig.dispose();
  check("치우기: 만든 상자 모양을 모두 버린다(상자 9개와 윤곽선 9개)", disposed === 18, disposed);
}

// ── 9-1. 판정 상자에 맞춘 크기(5단계) ──
{
  const Core = require("../core/dash.js");
  const { FIT } = Character;
  const rabbit = Character.build(Character.rabbit());
  const human = Character.load({ kind: "skin", image: { width: 64, height: 64 } });
  check("크기 맞춤: 몸의 키 기준은 규칙의 판정 상자 키와 같다", FIT.body === Core.RULES.bodyHeight, [FIT.body, Core.RULES.bodyHeight]);
  check("크기 맞춤: 기본 토끼는 귀를 뺀 몸이 1.0m, 귀까지 1.35m 다", near(rabbit.size.body, 1.0) && near(rabbit.size.height, 1.35) && near(rabbit.fit.scale, 0.05), rabbit.size);
  check("크기 맞춤: 사람형은 몸이 1.0m 이고 귀 머리띠는 그 위로 올라간다", near(human.size.body, 1.0) && human.size.height > 1.15 && human.size.height < 1.3, human.size);
  check("크기 맞춤: 기본 토끼의 폭은 레인 폭의 절반 아래, 앞뒤는 판정 상자(0.6m)보다 짧다", rabbit.size.width < Core.RULES.laneWidth / 2 && rabbit.size.depth < Core.RULES.bodyLength && rabbit.size.depth > 0.4, rabbit.size);
  // 귀가 아주 긴 모델은 전체 키 상한(1.6m)에 걸려 몸이 1.0m 보다 작아진다.
  const tall = Character.build(Character.parseGeometry(geo([
    { name: "body", pivot: [0, 0, 0], cubes: [{ origin: [-2, 0, -2], size: [4, 10, 4], uv: [0, 0] }] },
    { name: "leftEar", parent: "body", pivot: [0, 10, 0], cubes: [{ origin: [-1, 10, 0], size: [1, 20, 1], uv: [0, 0] }] }
  ])));
  check("크기 맞춤: 귀가 아주 길면 전체 키 상한에 맞춰 줄인다", near(tall.size.height, FIT.height) && tall.size.body < 0.6, tall.size);
  // 넓적한 모델은 폭 상한에 걸린다.
  const wide = Character.build(Character.parseGeometry(one({ origin: [-20, 0, -2], size: [40, 10, 4], uv: [0, 0] })));
  check("크기 맞춤: 넓적한 모델은 폭 상한(0.9m)에 맞춰 줄인다", near(wide.size.width, FIT.width) && wide.size.body < 0.3, wide.size);
  // 귀에 달린 자식 뼈대(귀 끝)도 몸의 키에서 뺀다.
  const tipped = Character.build(Character.parseGeometry(geo([
    { name: "body", pivot: [0, 0, 0], cubes: [{ origin: [-2, 0, -2], size: [4, 10, 4], uv: [0, 0] }] },
    { name: "leftEar", parent: "body", pivot: [0, 10, 0], cubes: [{ origin: [-1, 10, 0], size: [1, 3, 1], uv: [0, 0] }] },
    { name: "leftEarTip", parent: "leftEar", pivot: [0, 13, 0], cubes: [{ origin: [-1, 13, 0], size: [1, 2, 1], uv: [0, 0] }] }
  ])));
  check("크기 맞춤: 귀에 달린 뼈대(귀 끝)도 몸의 키에서 뺀다", near(tipped.size.body, 1.0) && near(tipped.size.height, 1.5), tipped.size);
  // 귀와 꼬리뿐인 모델은 전체 키를 몸으로 본다.
  const onlyEars = Character.build(Character.parseGeometry(geo([{ name: "leftEar", pivot: [0, 0, 0], cubes: [{ origin: [0, 0, 0], size: [2, 8, 2], uv: [0, 0] }] }])));
  check("크기 맞춤: 귀뿐인 모델은 전체 키를 1.0m 에 맞춘다", near(onlyEars.size.height, 1.0), onlyEars.size);
}

// ── 10. 돌려 보기(대기실) 계산 ──
{
  const Turn = require("../dash/turntable.js");
  const { LIMITS: T } = Turn;
  check("돌려 보기: 각도를 0 이상 2π 미만으로 접는다", near(Turn.wrap(-0.1), Math.PI * 2 - 0.1) && near(Turn.wrap(Math.PI * 2 + 0.3), 0.3) && Turn.wrap(0) === 0);
  // 좌우로는 끝없이 돈다: 한쪽으로 계속 끌면 한 바퀴를 넘겨 제자리로 돌아온다.
  const st = Turn.initial();
  let seen = new Set();
  const stepPx = 10, steps = Math.ceil(Math.PI * 2 / (stepPx * T.dragYaw));
  for (let i = 0; i < steps; i++) { Turn.drag(st, stepPx, 0, 1 / 60); seen.add(Math.floor(st.yaw / (Math.PI / 4))); }
  check("돌려 보기: 한쪽으로 끌면 360도를 모두 지난다(8방향)", seen.size === 8 && st.yaw >= 0 && st.yaw < Math.PI * 2, { seen: seen.size, yaw: st.yaw });
  const left = Turn.initial();
  Turn.drag(left, -30, 0, 1 / 60);
  check("돌려 보기: 왼쪽으로 끌면 반대로 돈다", near(left.yaw, Math.PI * 2 - 30 * T.dragYaw));
  const tilt = Turn.initial();
  Turn.drag(tilt, 0, 100000, 1 / 60);
  const top = tilt.pitch;
  Turn.drag(tilt, 0, -200000, 1 / 60);
  check("돌려 보기: 위아래 기울기는 범위 안에 머문다", top === T.pitchMax && tilt.pitch === T.pitchMin);
  const z = Turn.initial();
  Turn.zoom(z, 100); const far = z.zoom; Turn.zoom(z, 0.0001);
  check("돌려 보기: 당기기도 범위 안에 머문다", far === T.zoomMax && z.zoom === T.zoomMin);
  const key = Turn.initial();
  for (let i = 0; i < 24; i++) Turn.nudge(key, 1);
  check("돌려 보기: 화살표 24번이면 한 바퀴다(15도씩)", near(key.yaw, 0, 1e-9) || near(key.yaw, Math.PI * 2, 1e-9), key.yaw);
  // 놓으면 관성으로 돌다가 멈추고, 한동안 조작이 없으면 천천히 돈다.
  const spin = Turn.initial();
  Turn.drag(spin, 20, 0, 1 / 60);
  const yaw0 = spin.yaw;
  Turn.advance(spin, 1 / 60, true);
  check("돌려 보기: 놓으면 끌던 방향으로 이어서 돈다", spin.yaw > yaw0 && spin.spin > 0);
  for (let i = 0; i < 120; i++) Turn.advance(spin, 1 / 60, true);
  check("돌려 보기: 관성은 2초 안에 멈춘다", spin.spin === 0, spin.spin);
  const still = spin.yaw;
  for (let i = 0; i < 60; i++) Turn.advance(spin, 1 / 60, true);
  check("돌려 보기: 조작이 없으면 다시 천천히 돈다", spin.yaw !== still && spin.idle >= T.idleAfter);
  const calm = Turn.initial();
  for (let i = 0; i < 600; i++) Turn.advance(calm, 1 / 60, false);
  check("돌려 보기: 움직임 줄이기 설정이면 스스로 돌지 않는다", calm.yaw === 0);
  const held = Turn.initial();
  held.dragging = true;
  for (let i = 0; i < 600; i++) Turn.advance(held, 1 / 60, true);
  check("돌려 보기: 잡고 있는 동안에는 스스로 돌지 않는다", held.yaw === 0);
  Turn.reset(st);
  check("돌려 보기: 처음 방향으로 되돌린다", st.yaw === 0 && st.pitch === Turn.initial().pitch && st.zoom === 1);
  const grabbed = Turn.initial();
  grabbed.dragging = true; grabbed.yaw = 2;
  Turn.reset(grabbed);
  check("돌려 보기: 끄는 중에 되돌려도 잡은 상태는 그대로다", grabbed.yaw === 0 && grabbed.dragging === true);
  // 멈춰 있다가 돌기 시작할 때는 1초에 걸쳐 빨라진다.
  const ease = Turn.initial();
  ease.idle = T.idleAfter;
  Turn.advance(ease, 0.1, true);
  const firstStep = ease.yaw;
  for (let i = 0; i < 20; i++) Turn.advance(ease, 0.1, true);
  const before = ease.yaw;
  Turn.advance(ease, 0.1, true);
  check("돌려 보기: 스스로 도는 빠르기는 설계값 0.5 라디안/초 다(상수가 슬그머니 바뀌지 않는다)", T.idleSpin === 0.5, T.idleSpin);
  check("돌려 보기: 스스로 돌기 시작할 때는 천천히 빨라진다", firstStep < T.idleSpin * 0.1 * 0.2 && near(ease.yaw - before, T.idleSpin * 0.1, 1e-9), [firstStep, ease.yaw - before]);
  check("돌려 보기: 보이는 쪽을 말로 알려 준다", Turn.facing(0) === "앞모습" && Turn.facing(Math.PI) === "뒷모습" && Turn.facing(Math.PI / 2) === "오른쪽 옆" && Turn.facing(Math.PI * 2 - 0.01) === "앞모습");
}

// ── 11. 움직임(4단계) ──
{
  const THREE = require("../vendor/three.min.js");
  const { MOTION, MOTION_ROLES } = Character;
  const DT = 1 / 60;
  const flat = p => MOTION_ROLES.flatMap(r => p[r]).concat([p.whole.lift, p.whole.pivot, p.whole.squash], p.whole.tilt);
  const finite = p => flat(p).every(Number.isFinite);
  const run = (anim, input, frames, each) => { let p = null; for (let i = 0; i < frames; i++) { p = anim.update(Object.assign({ time: i * DT }, input), DT); if (each) each(p, i); } return p; };

  // 모든 상태에서 값이 유한하고, 모르는 상태는 달리기로 받는다.
  const states = ["run", "air", "stumble", "stun", "slip", "fall", "rocket", "done", "out", "idle", "cheer", "없는상태"];
  check("움직임: 모든 상태에서 값이 유한하다", states.every(st => finite(run(Character.createAnimator(), { state: st, v: 9, vy: 3 }, 30))));
  check("움직임: 자세에는 아홉 역할과 몸 전체 값이 모두 있다", (() => { const p = run(Character.createAnimator(), { state: "run", v: 9, vy: 0 }, 5); return MOTION_ROLES.length === 9 && MOTION_ROLES.every(r => p[r].length === 3) && p.whole.tilt.length === 3; })());

  // 원인별 고유 동작(13단계): 원인을 주면 그 동작이 나오고, 표에 없는 원인은 상태별 자세 그대로다.
  {
    const CP = Character.CAUSE_POSES, names = Object.keys(CP);
    const pose = (state, cause, frames) => run(Character.createAnimator(), { state, v: 9, vy: 0, y: 0, cause }, frames || 30);
    const far = (a, b) => flat(a).reduce((m, x, i) => Math.max(m, Math.abs(x - flat(b)[i])), 0);
    check("고유 동작: 스물한 이름이 있다(넘어짐 9·스턴 3·추락 1·도착 2·달리기 2·공중 2·출발 전 2, 가로대·터널과 고리·도너츠는 같은 동작)", names.length === 21 && new Set(names.map(n => CP[n])).size === 19, names.length + "개");
    check("고유 동작: 이름은 모두 '상태 자세:원인'이고 그 상태 자세가 있다", names.every(n => { const [st, cause] = n.split(":"); return !!cause && Object.values(Character.STATE_MOTION).includes(st); }));
    check("고유 동작: 어느 시각에도 값이 유한하고 아홉 역할이 다 있다", names.every(n => { const [st, cause] = n.split(":"); const state = st === "cheer" ? "done" : st; let fine = true; run(Character.createAnimator(), { state, v: 9, vy: 0, y: 0, cause }, 90, p => { fine = fine && finite(p) && MOTION_ROLES.every(r => p[r].length === 3); }); return fine; }));
    for (const n of names) {
      const [st, cause] = n.split(":"), state = st === "cheer" ? "done" : st;
      check("고유 동작: " + n + " 은 상태별 자세와 다르다", far(pose(state, cause), pose(state, null)) > 0.25);
    }
    // 서로 다른 동작끼리는 구별된다(같은 상태 안에서)
    const groups = {};
    for (const n of names) { const st = n.split(":")[0]; (groups[st] = groups[st] || []).push(n); }
    check("고유 동작: 같은 상태의 서로 다른 동작은 구별된다", Object.values(groups).every(list => list.every((a, i) => list.every((b, j) => j <= i || CP[a] === CP[b] || far(pose(a.split(":")[0] === "cheer" ? "done" : a.split(":")[0], a.split(":")[1], 12), pose(b.split(":")[0] === "cheer" ? "done" : b.split(":")[0], b.split(":")[1], 12)) > 0.2))));
    check("고유 동작: 표에 없는 원인은 상태별 자세 그대로다", far(pose("stumble", "없는원인"), pose("stumble", null)) === 0 && far(pose("run", "wall"), pose("run", null)) === 0);
    // 불량 토끼에 받혀 구른 뒤 달리기로 돌아올 때 몸이 되감기지 않는다(구르기가 끝난 뒤의 옆 기울기는 작다)
    check("고유 동작: 구르기는 0.6초에 끝나고 되감기지 않는다", (() => { const a = Character.createAnimator(); let worst = 0; run(a, { state: "stumble", v: 3, vy: 0, y: 0, cause: "ram" }, 48); run(a, { state: "run", v: 9, vy: 0, y: 0 }, 30, p => { worst = Math.max(worst, Math.abs(p.whole.tilt[2])); }); return worst < 0.5; })());
    // 주사위 1: 처음 0.12초는 납작하고 그 뒤에는 튀어 오른다
    check("고유 동작: 주사위 1 은 납작해졌다가 튀어 오른다", (() => { const a = Character.createAnimator(); let low = 9, high = 0; run(a, { state: "run", v: 9, vy: 0, y: 0 }, 5); run(a, { state: "stun", v: 3, vy: 0, y: 0, cause: "dice1" }, 30, (p, i) => { if (i < 7) low = Math.min(low, p.whole.squash); else high = Math.max(high, p.whole.squash); }); return low < 0.85 && high > 1.05; })());
  }

  // 걸음 박자는 간 거리로 센다: 속도가 달라도 한 걸음에 가는 거리가 같다(발이 미끄러지지 않는다).
  const strideOf = v => {
    const a = Character.createAnimator();
    let crossings = 0, last = 0, firstAt = null, lastAt = null;
    for (let i = 0; i < 1200; i++) {
      a.update({ state: "run", v, vy: 0, time: i * DT }, DT);
      const swing = Math.sin(a.state.phase);
      if (last < 0 && swing >= 0) { crossings++; if (firstAt === null) firstAt = i; lastAt = i; }
      last = swing;
    }
    return (lastAt - firstAt) * DT * v / (crossings - 1) / 2;      // 한 번 오가는 데 두 걸음
  };
  check("움직임: 한 걸음의 거리는 속도와 무관하게 1.7m 다", MOTION.stride === 1.7 && near(strideOf(8), 1.7, 0.02) && near(strideOf(11), 1.7, 0.02) && near(strideOf(14), 1.7, 0.03), [strideOf(8), strideOf(11), strideOf(14)]);

  // 속도가 갑자기 바뀌어도(넘어진 뒤 4m/s, 사탕 +3) 팔이 한 프레임에 튀지 않는다.
  {
    const a = Character.createAnimator();
    let prev = null, worst = 0;
    for (let i = 0; i < 600; i++) {
      const v = i < 200 ? 11 : i < 300 ? 4 : i < 400 ? 14 : 8;
      const p = a.update({ state: "run", v, vy: 0, time: i * DT }, DT);
      if (prev) worst = Math.max(worst, Math.abs(p.leftArm[0] - prev.leftArm[0]), Math.abs(p.whole.tilt[0] - prev.whole.tilt[0]));
      prev = p;
    }
    // 가장 빠를 때(14m/s) 팔은 한 프레임에 0.43라디안쯤 움직인다. 속도가 바뀌는 프레임에도 그보다 크게 튀지 않아야 한다.
    check("움직임: 속도가 갑자기 바뀌어도 한 프레임에 0.47라디안 넘게 튀지 않는다", worst < 0.47, worst);
  }
  // 상태가 바뀔 때도 조금씩 따라간다(달리기 → 넘어짐 → 달리기 → 로켓).
  {
    const a = Character.createAnimator();
    let prev = null, worst = 0;
    const seq = [["run", 120], ["stumble", 48], ["run", 60], ["rocket", 90], ["air", 30], ["run", 60], ["stun", 24], ["run", 30], ["slip", 36], ["run", 30]];
    let t = 0;
    for (const [state, frames] of seq) for (let i = 0; i < frames; i++, t++) {
      const p = a.update({ state, v: state === "stumble" ? 4 : 9, vy: state === "air" ? -5 : 0, time: t * DT }, DT);
      if (prev) for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(p.whole.tilt[k] - prev.whole.tilt[k]), Math.abs(p.head[k] - prev.head[k]));
      prev = p;
    }
    check("움직임: 상태가 바뀔 때 몸 기울기와 머리가 한 프레임에 0.3라디안 넘게 튀지 않는다", worst < 0.3, worst);
  }
  // 상태마다 자세가 다르다.
  {
    const settle = st => run(Character.createAnimator(), { state: st, v: st === "idle" ? 0 : 9, vy: st === "air" ? 6 : 0 }, 60);
    const poses = ["run", "air", "stumble", "stun", "slip", "fall", "rocket", "cheer", "idle"].map(settle);
    let closest = Infinity;
    for (let i = 0; i < poses.length; i++) for (let j = i + 1; j < poses.length; j++) {
      const a = flat(poses[i]), b = flat(poses[j]);
      closest = Math.min(closest, Math.hypot(...a.map((x, k) => x - b[k])));
    }
    check("움직임: 아홉 가지 자세가 서로 뚜렷이 다르다", closest > 0.5, closest);
    const [runP, , stumbleP, , slipP, , rocketP] = poses;
    check("움직임: 달릴 때는 앞으로 숙이고, 넘어지면 더 깊이 숙이고, 미끄러지면 뒤로 젖혀진다", runP.whole.tilt[0] > 0.1 && stumbleP.whole.tilt[0] > 0.8 && slipP.whole.tilt[0] < -0.3 && rocketP.whole.tilt[0] > 1);
    const up = run(Character.createAnimator(), { state: "air", v: 9, vy: 8 }, 60), down = run(Character.createAnimator(), { state: "air", v: 9, vy: -8 }, 60);
    check("움직임: 오를 때는 팔을 앞으로 들고, 내려올 때는 다리를 앞으로 내밀며 귀가 위로 날린다", up.leftArm[0] > 1.5 && down.leftLeg[0] > 0.3 && up.leftEar[0] > 0.5 && down.leftEar[0] < -0.3, [up.leftArm[0], down.leftLeg[0], up.leftEar[0], down.leftEar[0]]);
  }
  // 빠를수록 더 숙이고 귀가 더 젖혀진다.
  {
    const slow = run(Character.createAnimator(), { state: "run", v: 8, vy: 0 }, 120), fast = run(Character.createAnimator(), { state: "run", v: 14, vy: 0 }, 120);
    check("움직임: 빠를수록 더 숙인다", fast.whole.tilt[0] > slow.whole.tilt[0] + 0.05, [slow.whole.tilt[0], fast.whole.tilt[0]]);
  }
  // 착지: 공중에서 달리기로 바뀌는 순간 한 번 눌리고 0.16초 뒤 풀린다. 계속 달리는 동안에는 다시 눌리지 않는다.
  {
    const a = Character.createAnimator();
    run(a, { state: "run", v: 9, vy: 0 }, 60);
    run(a, { state: "air", v: 9, vy: -8 }, 20);
    const first = a.update({ state: "run", v: 9, vy: 0, time: 2 }, DT);
    let squashed = 0, after = null;
    for (let i = 0; i < 120; i++) { const p = a.update({ state: "run", v: 9, vy: 0, time: 2 + i * DT }, DT); if (p.whole.land < 0.999) squashed++; after = p; }
    check("움직임: 착지한 순간 키가 0.78배로 눌린다(발바닥 기준)", MOTION.landSquash === 0.78 && near(first.whole.land, 0.78, 1e-9), first.whole.land);
    check("움직임: 눌림은 0.16초 안에 풀리고 다시 생기지 않는다", squashed <= Math.ceil(MOTION.landTime / DT) && squashed >= 5 && a.state.landLeft === 0 && after.whole.land === 1, squashed);
    // 착지 프레임에 발이 뜨지 않는다: 실제 물체에 넣어 가장 낮은 점을 잰다.
    {
      const b = Character.build(Character.rabbit());
      const rig = Character.toThree(THREE, b, new THREE.MeshBasicMaterial());
      const lowest = pose => { rig.apply(pose); rig.object.updateMatrixWorld(true); return new THREE.Box3().setFromObject(rig.object).min.y; };
      const an = Character.createAnimator();
      run(an, { state: "run", v: 9, vy: 0 }, 60);
      run(an, { state: "air", v: 9, vy: -8 }, 20);
      const lows = [];
      for (let i = 0; i < 12; i++) lows.push(lowest(an.update({ state: "run", v: 9, vy: 0, time: 2 + i * DT }, DT)));
      // 공중 자세에서 달리기 자세로 넘어가는 동안 다리가 앞뒤로 벌어져 발끝이 조금 들린다. 그 이상(5cm)은 뜨지 않아야 한다.
      check("움직임: 착지하는 동안 발이 5cm 넘게 뜨지 않는다", Math.max(...lows) < 0.05 && Math.min(...lows) > -0.12, lows.map(x => Math.round(x * 1000) / 1000));
    }
    // 착지는 발 높이로 가린다. 공중에서 걸리면 코어가 그 틱에 상태를 넘어짐으로 바꾸지만, 눌리는 것은 땅에 닿을 때다.
    {
      const an = Character.createAnimator();
      for (let i = 0; i < 20; i++) an.update({ state: "air", v: 9, vy: -3, y: 1.2, time: i * DT }, DT);
      const hit = an.update({ state: "stumble", v: 4, vy: -4, y: 1.0, time: 0.4 }, DT);
      check("착지: 공중에서 걸린 순간(아직 떠 있음)에는 눌리지 않는다", hit.whole.land === 1, hit.whole.land);
      an.update({ state: "stumble", v: 4, vy: -6, y: 0.4, time: 0.45 }, DT);
      const down = an.update({ state: "stumble", v: 4, vy: 0, y: 0, time: 0.5 }, DT);
      check("착지: 넘어진 채 땅에 닿는 순간 눌린다", near(down.whole.land, MOTION.landSquash, 1e-9), down.whole.land);
      // 로켓(높이 2.6)에서 공중으로 바뀌는 첫 프레임에는 눌리지 않고, 내려와 닿는 프레임에 눌린다.
      const an2 = Character.createAnimator();
      for (let i = 0; i < 30; i++) an2.update({ state: "rocket", v: 15, vy: 0, y: 2.6, time: i * DT }, DT);
      const leave = an2.update({ state: "air", v: 15, vy: -1, y: 2.5, time: 0.6 }, DT);
      const touch = an2.update({ state: "run", v: 11, vy: 0, y: 0, time: 0.7 }, DT);
      check("착지: 로켓에서 공중으로 바뀌는 첫 프레임에는 눌리지 않고 땅에 닿을 때 눌린다", leave.whole.land === 1 && near(touch.whole.land, MOTION.landSquash, 1e-9), [leave.whole.land, touch.whole.land]);
      // 구덩이에 빠졌다가 다시 서는 것은 착지가 아니다(높이가 0 인 채 상태만 바뀐다).
      const an3 = Character.createAnimator();
      for (let i = 0; i < 30; i++) an3.update({ state: "fall", v: 0, vy: 0, y: 0, time: i * DT }, DT);
      const stand = an3.update({ state: "run", v: 6, vy: 0, y: 0, time: 0.6 }, DT);
      check("착지: 구덩이에서 다시 설 때는 눌리지 않는다", stand.whole.land === 1, stand.whole.land);
      // 높이를 주지 않으면 공중 자세에서 벗어나는 순간으로 대신한다.
      const an4 = Character.createAnimator();
      for (let i = 0; i < 20; i++) an4.update({ state: "air", v: 9, vy: -8, time: i * DT }, DT);
      check("착지: 높이를 주지 않아도 공중 자세에서 벗어나면 눌린다", near(an4.update({ state: "run", v: 9, vy: 0, time: 0.4 }, DT).whole.land, MOTION.landSquash, 1e-9));
    }
  }
  // 흔들림은 따라가는 과정에서 깎이지 않는다: 스턴의 떨림 폭이 정한 값(0.05) 그대로 나온다.
  {
    const a = Character.createAnimator();
    let lo = Infinity, hi = -Infinity;
    run(a, { state: "stun", v: 4, vy: 0 }, 90, (p, i) => { if (i > 30) { lo = Math.min(lo, p.whole.tilt[2]); hi = Math.max(hi, p.whole.tilt[2]); } });
    check("움직임: 스턴의 떨림 폭은 정한 값(±0.05)의 90% 이상이다", (hi - lo) / 2 > 0.045 && (hi - lo) / 2 < 0.051, (hi - lo) / 2);
    const r = Character.createAnimator();
    let top = 0;
    run(r, { state: "run", v: 11, vy: 0 }, 240, (p, i) => { if (i > 60) top = Math.max(top, Math.abs(p.leftArm[0])); });
    check("움직임: 달릴 때 팔을 젓는 폭도 정한 값(1.0)의 95% 이상이다", top > 0.95 && top <= 1.0001, top);
  }
  // 공중에서 결승하면 내려앉을 때까지 공중 자세이고, 내려앉은 뒤 환호한다. 높이는 settle 로 이어 간다.
  {
    const a = Character.createAnimator();
    let y = 2.6, vy = 0, frames = 0, kinds = new Set();
    while (y > 0 && frames < 200) { ({ y, vy } = Character.settle(y, vy, DT)); a.update({ state: "done", v: 0, vy, y, time: frames * DT }, DT); kinds.add(a.state.kind); frames++; }
    const landed = a.state.landLeft > 0 || a.state.kind === "cheer";
    check("결승: 2.6m 에서 0.42초쯤 걸려 내려앉고 그동안은 공중 자세다", frames >= 23 && frames <= 27 && kinds.has("air") && !kinds.has("idle"), { frames, kinds: Array.from(kinds) });
    a.update({ state: "done", v: 0, vy: 0, y: 0, time: 1 }, DT);
    check("결승: 내려앉으면 환호한다", a.state.kind === "cheer" && landed);
    check("결승: 땅에 있으면 settle 은 0 을 돌려준다", same(Character.settle(0, 0, DT), { y: 0, vy: 0 }) && same(Character.settle(-1, 5, DT), { y: 0, vy: 0 }));
  }
  // 장치의 상태는 읽기만 된다.
  {
    const a = Character.createAnimator();
    run(a, { state: "run", v: 9, vy: 0 }, 10);
    const before = flat(a.update({ state: "run", v: 9, vy: 0, time: 1 }, 0));
    a.state.phase = 999; a.state.kind = "rocket";
    const after = flat(a.update({ state: "run", v: 9, vy: 0, time: 1 }, 0));
    check("움직임: 밖에서 상태를 고쳐도 자세가 바뀌지 않는다", same(before, after));
  }
  // 상태가 바뀌는 프레임에 팔과 눌림도 튀지 않는다(바탕 자세는 따라가고 흔들림은 0 에서 다시 커진다).
  {
    const a = Character.createAnimator();
    let prev = null, arm = 0, squash = 0;
    const seq = [["run", 120], ["stumble", 48], ["run", 60], ["rocket", 90], ["air", 30], ["run", 60], ["stun", 24], ["run", 30], ["slip", 36], ["run", 30], ["done", 30]];
    let t = 0;
    for (const [state, frames] of seq) for (let i = 0; i < frames; i++, t++) {
      const p = a.update({ state, v: state === "stumble" ? 4 : 9, vy: state === "air" ? -5 : 0, time: t * DT }, DT);
      if (prev) { arm = Math.max(arm, Math.abs(p.leftArm[0] - prev.leftArm[0])); squash = Math.max(squash, Math.abs(p.whole.squash - prev.whole.squash)); }
      prev = p;
    }
    // 미끄러질 때 팔을 휘젓는 것만으로 한 프레임에 0.43라디안을 움직인다. 상태가 바뀌는 프레임이 거기에 얹혀도 0.75를 넘지 않아야 한다
    // (보이던 자세에서 이어 가지 않으면 1.2 가까이 튄다).
    check("움직임: 상태가 바뀔 때 팔은 한 프레임에 0.75라디안, 눌림은 0.05 넘게 튀지 않는다", arm < 0.75 && squash < 0.05, { arm, squash });
  }
  // 배속(한 프레임에 네 틱)에서도 값이 유한하고 걸음 거리가 같다.
  {
    const a = Character.createAnimator();
    let ok = true;
    for (let i = 0; i < 300; i++) ok = ok && finite(a.update({ state: "run", v: 10, vy: 0, time: i * 4 * DT }, 4 * DT));
    check("움직임: 4배속(한 프레임 4틱)에서도 값이 유한하고 박자가 간 거리와 맞는다", ok && near(a.state.phase, 300 * 4 * DT * 10 / MOTION.stride * Math.PI, 1e-6));
  }
  // 몸의 반응(5단계): 속도가 갑자기 바뀌면 귀가 출렁이고 몸이 쏠린다.
  {
    const settleRun = () => { const a = Character.createAnimator(); run(a, { state: "run", v: 11, vy: 0, y: 0 }, 180); return a; };
    // 같은 달리기 상태에서 속도만 11 → 4 로 떨어뜨려(넉백) 귀와 몸 쏠림을 잰다. 견줄 대상은 처음부터 4 로 달리던 토끼다.
    const hit = settleRun(), calm = Character.createAnimator();
    run(calm, { state: "run", v: 4, vy: 0, y: 0 }, 180);
    let tailMin = Infinity, tailMax = -Infinity, lean = 0, late = null;
    for (let i = 0; i < 90; i++) {
      const p = hit.update({ state: "run", v: 4, vy: 0, y: 0, time: 3 + i * DT }, DT), q = calm.update({ state: "run", v: 4, vy: 0, y: 0, time: 3 + i * DT }, DT);
      // 꼬리의 x 는 달리는 자세에서 0 이라 반응만 남는다(귀는 속도에 따라 젖혀지는 바탕 자세가 함께 바뀌어 반응만 떼어 재기 어렵다).
      if (i < 40) { tailMin = Math.min(tailMin, p.tail[0] - q.tail[0]); tailMax = Math.max(tailMax, p.tail[0] - q.tail[0]); lean = Math.max(lean, p.whole.tilt[0] - q.whole.tilt[0]); }
      late = Math.abs(p.whole.tilt[0] - q.whole.tilt[0]);
    }
    check("몸의 반응: 급히 느려지면 꼬리가 앞으로 쏠렸다가 되돌아오며 출렁인다", tailMin < -0.08 && tailMax > 0.01, [tailMin, tailMax]);
    check("몸의 반응: 급히 느려지면 몸이 앞으로 쏠렸다가 1.5초 안에 가라앉는다", lean > 0.04 && late < 0.01, [lean, late]);
    // 뛰어오르는 순간 귀가 뒤로 눌리고, 떨어지는 동안에는 위로 뜬다.
    const jump = settleRun();
    const before = jump.update({ state: "run", v: 11, vy: 0, y: 0, time: 3 }, DT).leftEar[0];
    let pushed = -Infinity;
    for (let i = 0; i < 8; i++) {
      const p = jump.update({ state: "air", v: 11, vy: 10.9 - 30 * i * DT, y: 0.2 + i * 0.1, time: 3 + i * DT }, DT);
      pushed = Math.max(pushed, p.leftEar[0]);
    }
    check("몸의 반응: 뛰어오르면 귀가 뒤로 눌린다", pushed > before + 0.2, [before, pushed]);
    // 좌우 귀는 조금 다르게 출렁인다(한 덩어리로 움직이지 않는다).
    const two = settleRun();
    let apart = 0;
    for (let i = 0; i < 30; i++) { const p = two.update({ state: "stumble", v: 4, vy: 0, y: 0, time: 3 + i * DT }, DT); apart = Math.max(apart, Math.abs(p.leftEar[0] - p.rightEar[0])); }
    check("몸의 반응: 좌우 귀가 어긋나게 출렁인다", apart > 0.02, apart);
    // 한계를 넘지 않는다: 아주 큰 속도 변화에도 몸 쏠림은 0.45 라디안 안이다(공중 자세는 속도와 무관하므로 쏠림만 남는다).
    const wild = Character.createAnimator();
    wild.update({ state: "run", v: 0, vy: 0, y: 0, time: 0 }, DT);
    const base0 = Character.createAnimator();
    base0.update({ state: "run", v: 0, vy: 0, y: 0, time: 0 }, DT);
    let extreme = 0;
    for (let i = 0; i < 60; i++) {
      const v = i % 2 ? 100 : 0;
      const p = wild.update({ state: "air", v, vy: i % 2 ? 80 : -80, y: 1, time: i * DT }, DT), q = base0.update({ state: "air", v: 0, vy: i % 2 ? 80 : -80, y: 1, time: i * DT }, DT);
      extreme = Math.max(extreme, Math.abs(p.whole.tilt[0] - q.whole.tilt[0]));
    }
    check("몸의 반응: 아주 큰 속도 변화에도 몸 쏠림은 한계(0.45) 안이다", extreme <= MOTION.lean.limit + 1e-9 && finite(wild.update({ state: "run", v: 9, vy: 0, y: 0, time: 2 }, DT)), extreme);
    // 시간이 멈추면 반응도 멈춘다.
    const frozen = settleRun();
    frozen.update({ state: "run", v: 4, vy: 0, y: 0, time: 3 }, DT);
    const f0 = flat(frozen.update({ state: "run", v: 4, vy: 0, y: 0, time: 3 }, 0)), f1 = flat(frozen.update({ state: "run", v: 4, vy: 0, y: 0, time: 3 }, 0));
    check("몸의 반응: 시간이 멈추면 출렁임도 멈춘다", same(f0, f1));
  }
  // 출발 전(달리는 상태인데 속도가 0)은 서 있는 자세다.
  check("움직임: 속도가 거의 0이면 서 있는 자세다", (() => { const a = Character.createAnimator(); run(a, { state: "run", v: 0, vy: 0 }, 30); return a.state.kind === "idle"; })());
  // 같은 입력이면 같은 결과.
  {
    const once = () => flat(run(Character.createAnimator(), { state: "run", v: 10, vy: 0 }, 200));
    check("움직임: 같은 입력이면 같은 자세가 나온다", same(once(), once()));
  }
  // 시간이 흐르지 않으면(멈춤) 자세가 바뀌지 않는다.
  {
    const a = Character.createAnimator();
    const p0 = flat(run(a, { state: "run", v: 9, vy: 0 }, 60));
    const p1 = flat(a.update({ state: "run", v: 9, vy: 0, time: 59 * DT }, 0));
    check("움직임: 멈춘 동안에는 자세가 그대로다", Math.hypot(...p0.map((x, k) => x - p1[k])) < 1e-9, Math.hypot(...p0.map((x, k) => x - p1[k])));
  }
  // 물체에 적용: 몸 전체의 뜀·기울기·눌림이 실제로 들어가고, 빈 자세를 주면 처음으로 돌아온다.
  {
    const built = Character.build(Character.rabbit());
    const rig = Character.toThree(THREE, built, new THREE.MeshBasicMaterial());
    const landG = rig.object.children[0], liftG = landG.children[0], tiltG = liftG.children[0], dropG = tiltG.children[0];
    rig.apply({ whole: { lift: 0.3, tilt: [0.5, 0.1, 0.2], pivot: 0.4, squash: 0.8 } });
    check("움직임 적용: 뜨는 높이와 축 높이가 위치에 들어간다", near(liftG.position.y, 0.7) && near(dropG.position.y, -0.4));
    check("움직임 적용: 앞으로 숙이면 X 축으로 음의 방향으로 돈다(앞이 −Z)", near(tiltG.rotation.x, -0.5) && near(tiltG.rotation.y, 0.1) && near(tiltG.rotation.z, 0.2));
    check("움직임 적용: 눌리면 옆으로 퍼져 부피가 유지된다", near(tiltG.scale.y, 0.8) && near(tiltG.scale.x * tiltG.scale.z * tiltG.scale.y, 1, 1e-9));
    // 숙였을 때 머리가 발보다 앞(−Z)에 온다.
    rig.apply({ whole: { lift: 0, tilt: [1.0, 0, 0], pivot: 0, squash: 1 } });
    rig.object.updateMatrixWorld(true);
    let head = null;
    rig.object.traverse(o => { if (o.name === "head") head = o; });
    const hp = new THREE.Vector3(); head.getWorldPosition(hp);
    check("움직임 적용: 앞으로 숙이면 머리가 앞(−Z)으로 나간다", hp.z < -0.3, hp.z);
    rig.apply({ whole: { lift: 0, tilt: [0, 0, 0], pivot: 0.5, squash: 1, land: 0.78 } });
    check("움직임 적용: 착지 눌림은 맨 바깥 묶음에 들어가 발바닥을 축으로 눌린다", near(landG.scale.y, 0.78) && near(landG.scale.x * landG.scale.y * landG.scale.z, 1, 1e-9) && landG.position.y === 0);
    rig.apply({});
    check("움직임 적용: 빈 자세를 주면 처음 자리로 돌아온다", liftG.position.y === 0 && tiltG.rotation.x === 0 && tiltG.scale.y === 1 && dropG.position.y === 0 && landG.scale.y === 1);
    // 아는 뼈대가 하나도 없는 모델도 몸 전체의 움직임은 받는다.
    {
      const odd = Character.toThree(THREE, Character.build(Character.parseGeometry(geo([{ name: "blob", pivot: [0, 0, 0], cubes: [{ origin: [-2, 0, -2], size: [4, 4, 4], uv: [0, 0] }] }]))), new THREE.MeshBasicMaterial());
      const an = Character.createAnimator();
      const heights = new Set();
      for (let i = 0; i < 60; i++) { odd.apply(an.update({ state: "run", v: 9, vy: 0, time: i * DT }, DT)); heights.add(Math.round(odd.object.children[0].children[0].position.y * 1000)); }
      check("움직임 적용: 아는 뼈대가 없는 모델도 달릴 때 들썩인다", Object.keys(odd.roles).length === 0 && heights.size > 5, heights.size);
    }
  }
}

console.log("캐릭터 검사: 통과 " + passed + "건, 실패 " + failures.length + "건");
for (const f of failures) console.log("  실패: " + f);
process.exit(failures.length ? 1 : 0);
