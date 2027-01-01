// Jury Run! 캐릭터 규격.
// 마인크래프트 캐릭터 파일을 읽어 게임이 그릴 수 있는 상자 목록으로 바꾼다.
//   자바 방식   스킨 PNG 한 장(64×64 또는 64×32) → 내장 기본형 사람 모델에 입힌다.
//   베드락 방식 모델 파일(.geo.json) + PNG.
// 규격과 좌표 변환의 근거는 jury-run-plan.md 4.11절과 docs/minecraft-character-format.md 에 있다.
// 파일을 읽고 검사하는 부분은 화면 없이 Node에서도 돈다. three.js 는 toThree 에 넘겨 받을 때만 쓴다.
// 몸의 반응(귀·꼬리의 출렁임, 급히 멈출 때의 쏠림)은 공통 물리 층(base/physics.js)의 용수철로 계산한다.
(function (root, factory) {
  const phys = typeof module === "object" && module.exports ? require("../base/physics.js") : root && root.JuryPhysics;
  if (!phys) throw new Error("base/physics.js 를 먼저 불러와야 합니다.");
  const api = factory(phys);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.DashCharacter = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (Phys) {
  "use strict";

  const LIMITS = Object.freeze({
    bones: 32,
    cubes: 64,
    texture: 128,
    declaredTexture: 1024,
    modelBytes: 32 * 1024,
    imageBytes: 32 * 1024,
    coord: 256,
    name: 40
  });

  // 올린 캐릭터를 맞춰 넣는 상자(미터). 판정 상자와는 무관하다.
  // 모델을 판정 상자에 맞추는 규칙(5단계에서 바꿨다). 귀와 꼬리를 뺀 몸의 키를 판정 상자의 키(1.0m)에 맞춘다.
  // 귀는 판정에 들어가지 않으므로 그 위로 올라가도 된다. 전체 키·폭·앞뒤는 상한만 둔다(넘으면 그만큼 줄인다).
  // 전에는 귀까지 포함한 전체 키를 1.1m 에 맞춰서, 기본 토끼의 머리 꼭대기가 0.81m 로 판정 상자보다 19cm 낮았다.
  const FIT = Object.freeze({ body: 1.0, height: 1.6, width: 0.9, depth: 1.0 });
  // 판정에 들어가지 않는 부위(크기를 맞출 때 몸에서 뺀다).
  const LOOSE_ROLES = Object.freeze({ leftEar: true, rightEar: true, tail: true });

  class CharacterError extends Error {
    constructor(code, message) { super(message); this.name = "CharacterError"; this.code = code; }
  }
  const fail = (code, message) => { throw new CharacterError(code, message); };

  // ───────────────────────── 모델 파일 읽기 ─────────────────────────

  function number(value, what, fallback) {
    if (value === undefined && fallback !== undefined) return fallback;
    if (typeof value !== "number" || !Number.isFinite(value)) fail("number", what + " 값이 숫자가 아닙니다.");
    if (Math.abs(value) > LIMITS.coord) fail("range", what + " 값이 허용 범위(±" + LIMITS.coord + ")를 벗어났습니다.");
    return value;
  }
  function vector(value, size, what, fallback) {
    if (value === undefined && fallback) return fallback.slice();
    if (!Array.isArray(value) || value.length !== size) fail("vector", what + " 은(는) 숫자 " + size + "개여야 합니다.");
    return value.map(x => number(x, what));
  }
  const FACES = ["north", "south", "east", "west", "up", "down"];

  function readCube(raw, bone, what) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("cube", what + " 형식이 올바르지 않습니다.");
    const size = vector(raw.size, 3, what + " size");
    if (size.some(x => x < 0)) fail("cube", what + " size 는 음수일 수 없습니다.");
    const cube = {
      origin: vector(raw.origin, 3, what + " origin"),
      size,
      inflate: number(raw.inflate, what + " inflate", bone.inflate),
      mirror: raw.mirror === undefined ? bone.mirror : raw.mirror === true
    };
    if (raw.pivot !== undefined) cube.pivot = vector(raw.pivot, 3, what + " pivot");
    if (raw.rotation !== undefined) cube.rotation = vector(raw.rotation, 3, what + " rotation");
    const uv = raw.uv;
    if (uv === undefined) cube.uv = [0, 0];
    else if (Array.isArray(uv)) cube.uv = vector(uv, 2, what + " uv");
    else if (uv && typeof uv === "object") {
      // 면별 UV. 빠진 면은 그리지 않는다.
      const faces = {};
      const [w, h, d] = size;
      const natural = { north: [w, h], south: [w, h], east: [d, h], west: [d, h], up: [w, d], down: [w, d] };
      for (const name of FACES) {
        const f = uv[name];
        if (f === undefined) continue;
        if (!f || typeof f !== "object") fail("uv", what + " " + name + " 면 형식이 올바르지 않습니다.");
        const rotation = f.uv_rotation === undefined ? 0 : f.uv_rotation;
        if (![0, 90, 180, 270].includes(rotation)) fail("uv", what + " " + name + " 면의 uv_rotation 은 0·90·180·270 중 하나여야 합니다.");
        faces[name] = { uv: vector(f.uv, 2, what + " " + name + " uv"), size: vector(f.uv_size, 2, what + " " + name + " uv_size", natural[name]), rotation };
      }
      cube.faces = faces;
    } else fail("uv", what + " uv 형식이 올바르지 않습니다.");
    return cube;
  }

  // .geo.json 내용을 읽어 필요한 값만 담은 새 객체로 만든다. 문자열과 이미 파싱한 객체를 모두 받는다.
  // image = { width, height } 를 주면 모델에 텍스처 크기가 없을 때 그 값을 쓴다.
  function parseGeometry(source, image) {
    let data = source;
    if (typeof source === "string") {
      if (source.length > LIMITS.modelBytes) fail("size", "모델 파일이 " + LIMITS.modelBytes / 1024 + "KB를 넘습니다.");
      try { data = JSON.parse(source); } catch (error) { fail("json", "모델 파일을 JSON으로 읽을 수 없습니다."); }
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) fail("format", "모델 파일 형식이 올바르지 않습니다.");

    let body, width, height, format;
    const modern = data["minecraft:geometry"];
    if (Array.isArray(modern) && modern.length && modern[0] && typeof modern[0] === "object") {
      // 신형(format_version 1.12.0 이상). 모델이 여러 개면 첫 번째를 쓴다.
      body = modern[0];
      const d = body.description && typeof body.description === "object" ? body.description : {};
      width = d.texture_width; height = d.texture_height;
      format = "modern";
    } else {
      // 구형(1.8.0 / 1.10.0): 최상위 키가 geometry.이름.
      const key = Object.keys(data).find(k => k.startsWith("geometry."));
      if (!key || !data[key] || typeof data[key] !== "object") fail("format", "베드락 모델 파일(.geo.json)이 아닙니다.");
      body = data[key];
      width = body.texturewidth; height = body.textureheight;
      format = "legacy";
    }
    const dim = (value, fallback, what) => {
      const v = value === undefined ? fallback : value;
      if (typeof v !== "number" || !Number.isFinite(v) || v < 1 || v > LIMITS.declaredTexture) fail("texture", what + " 값이 올바르지 않습니다.");
      return v;
    };
    const textureWidth = dim(width, image ? image.width : 64, "텍스처 너비");
    const textureHeight = dim(height, image ? image.height : 64, "텍스처 높이");

    if (!Array.isArray(body.bones) || !body.bones.length) fail("empty", "모델에 뼈대가 없습니다.");
    if (body.bones.length > LIMITS.bones) fail("limit", "뼈대가 " + LIMITS.bones + "개를 넘습니다.");
    const bones = [];
    const seen = new Set();
    let cubes = 0;
    for (const raw of body.bones) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("bone", "뼈대 형식이 올바르지 않습니다.");
      const name = raw.name;
      if (typeof name !== "string" || !name.length || name.length > LIMITS.name) fail("bone", "뼈대 이름이 올바르지 않습니다.");
      if (seen.has(name)) fail("bone", "뼈대 이름이 겹칩니다: " + name);
      seen.add(name);
      if (raw.parent !== undefined && (typeof raw.parent !== "string" || raw.parent.length > LIMITS.name)) fail("bone", "부모 이름이 올바르지 않습니다: " + name);
      const bone = {
        name,
        parent: raw.parent === undefined ? null : raw.parent,
        pivot: vector(raw.pivot, 3, name + " pivot", [0, 0, 0]),
        rotation: vector(raw.rotation, 3, name + " rotation", [0, 0, 0]),
        mirror: raw.mirror === true,
        inflate: number(raw.inflate, name + " inflate", 0),
        cubes: []
      };
      if (raw.cubes !== undefined) {
        if (!Array.isArray(raw.cubes)) fail("cube", name + " 의 cubes 형식이 올바르지 않습니다.");
        raw.cubes.forEach((c, i) => bone.cubes.push(readCube(c, bone, name + " 상자 " + (i + 1))));
      }
      cubes += bone.cubes.length;
      if (cubes > LIMITS.cubes) fail("limit", "상자가 " + LIMITS.cubes + "개를 넘습니다.");
      bones.push(bone);
    }
    if (!cubes) fail("empty", "상자로 된 모델만 받습니다. 이 모델에는 상자가 없습니다.");

    // 부모가 실제로 있는지, 고리가 없는지 보고 부모가 자식보다 먼저 오게 정렬한다.
    const byName = new Map(bones.map(b => [b.name, b]));
    for (const b of bones) if (b.parent !== null && !byName.has(b.parent)) fail("parent", b.name + " 의 부모 뼈대가 없습니다: " + b.parent);
    const ordered = [];
    const state = new Map();
    const visit = b => {
      if (state.get(b) === 2) return;
      if (state.get(b) === 1) fail("parent", "뼈대의 부모 관계가 고리를 이룹니다: " + b.name);
      state.set(b, 1);
      if (b.parent !== null) visit(byName.get(b.parent));
      state.set(b, 2);
      ordered.push(b);
    };
    bones.forEach(visit);
    return { format, textureWidth, textureHeight, bones: ordered };
  }

  // ───────────────────────── 내장 모델 ─────────────────────────

  // 자바 방식 스킨을 입히는 기본형 사람 모델(팔 4px). 치수와 뼈대 이름은 베드락 표준 사람형과 같다.
  function humanoidGeometry() {
    const limb = (name, parent, pivot, origin, uv, sleeve, sleeveUv) => [
      { name, parent, pivot, cubes: [{ origin, size: [4, 12, 4], uv }] },
      { name: sleeve, parent: name, pivot, cubes: [{ origin, size: [4, 12, 4], uv: sleeveUv, inflate: 0.25 }] }
    ];
    return {
      format_version: "1.12.0",
      "minecraft:geometry": [{
        description: { identifier: "geometry.juryrun.humanoid", texture_width: 64, texture_height: 64 },
        bones: [
          { name: "root", pivot: [0, 0, 0] },
          { name: "waist", parent: "root", pivot: [0, 12, 0] },
          { name: "body", parent: "waist", pivot: [0, 24, 0], cubes: [{ origin: [-4, 12, -2], size: [8, 12, 4], uv: [16, 16] }] },
          { name: "jacket", parent: "body", pivot: [0, 24, 0], cubes: [{ origin: [-4, 12, -2], size: [8, 12, 4], uv: [16, 32], inflate: 0.25 }] },
          { name: "head", parent: "body", pivot: [0, 24, 0], cubes: [{ origin: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0] }] },
          { name: "hat", parent: "head", pivot: [0, 24, 0], cubes: [{ origin: [-4, 24, -4], size: [8, 8, 8], uv: [32, 0], inflate: 0.5 }] },
          ...limb("leftArm", "body", [5, 22, 0], [4, 12, -2], [32, 48], "leftSleeve", [48, 48]),
          ...limb("rightArm", "body", [-5, 22, 0], [-8, 12, -2], [40, 16], "rightSleeve", [40, 32]),
          ...limb("leftLeg", "root", [1.9, 12, 0], [-0.1, 0, -2], [16, 48], "leftPants", [0, 48]),
          ...limb("rightLeg", "root", [-1.9, 12, 0], [-3.9, 0, -2], [0, 16], "rightPants", [0, 32])
        ]
      }]
    };
  }

  // 기본 토끼. 직접 만든 모델이며 뼈대 이름은 사람형 표기를 따른다.
  function rabbitGeometry() {
    return {
      format_version: "1.12.0",
      "minecraft:geometry": [{
        description: { identifier: "geometry.juryrun.rabbit", texture_width: 64, texture_height: 64 },
        bones: [
          { name: "root", pivot: [0, 0, 0] },
          { name: "body", parent: "root", pivot: [0, 6, 0], cubes: [{ origin: [-4, 5, -3], size: [8, 8, 6], uv: [0, 16] }] },
          { name: "tail", parent: "body", pivot: [0, 7.5, 3], cubes: [{ origin: [-1.5, 6, 3], size: [3, 3, 2], uv: [28, 16] }] },
          { name: "head", parent: "body", pivot: [0, 13, 0], cubes: [{ origin: [-4, 13, -4], size: [8, 7, 7], uv: [0, 0] }] },
          { name: "leftEar", parent: "head", pivot: [2.5, 20, 0], cubes: [{ origin: [1.5, 20, -0.5], size: [2, 7, 1], uv: [32, 0] }] },
          { name: "rightEar", parent: "head", pivot: [-2.5, 20, 0], cubes: [{ origin: [-3.5, 20, -0.5], size: [2, 7, 1], uv: [40, 0] }] },
          { name: "leftArm", parent: "body", pivot: [5, 11.5, 0], cubes: [{ origin: [4, 6, -1], size: [2, 6, 2], uv: [48, 0] }] },
          { name: "rightArm", parent: "body", pivot: [-5, 11.5, 0], cubes: [{ origin: [-6, 6, -1], size: [2, 6, 2], uv: [56, 0] }] },
          { name: "leftLeg", parent: "root", pivot: [2.5, 5, 0], cubes: [{ origin: [1, 0, -3], size: [3, 5, 5], uv: [0, 32] }] },
          { name: "rightLeg", parent: "root", pivot: [-2.5, 5, 0], cubes: [{ origin: [-4, 0, -3], size: [3, 5, 5], uv: [16, 32] }] }
        ]
      }]
    };
  }

  // 스킨만 올린 사람형 캐릭터에 게임이 씌우는 토끼 귀 머리띠. head 의 자식으로 붙인다.
  // 그림은 스킨에서 가져오지 않고 한 가지 색으로 칠한다(면별 UV 없음).
  function earBand() {
    return [
      { name: "bandLeftEar", parent: "head", pivot: [2.5, 32, 0], cubes: [{ origin: [1.5, 32, -0.5], size: [2, 7, 1] }] },
      { name: "bandRightEar", parent: "head", pivot: [-2.5, 32, 0], cubes: [{ origin: [-3.5, 32, -0.5], size: [2, 7, 1] }] }
    ];
  }

  const humanoid = () => parseGeometry(humanoidGeometry());
  const rabbit = () => parseGeometry(rabbitGeometry());

  // ───────────────────────── 뼈대 이름 → 역할 ─────────────────────────

  const ROLE_NAMES = Object.freeze({
    head: ["head"],
    body: ["body"],
    leftArm: ["leftarm", "leftfrontleg", "frontlegleft"],
    rightArm: ["rightarm", "rightfrontleg", "frontlegright"],
    leftLeg: ["leftleg", "leftbackleg", "haunchleft", "rearfootleft"],
    rightLeg: ["rightleg", "rightbackleg", "haunchright", "rearfootright"],
    leftEar: ["leftear", "earleft", "bandleftear"],
    rightEar: ["rightear", "earright", "bandrightear"],
    tail: ["tail"]
  });
  const ROLE_BY_NAME = new Map(Object.entries(ROLE_NAMES).flatMap(([role, names]) => names.map(n => [n, role])));

  // 이름은 소문자로 바꾸고 _ 와 공백을 지운 뒤 비교한다.
  const roleOf = name => ROLE_BY_NAME.get(String(name).toLowerCase().replace(/[_\s]/g, "")) || null;

  // ───────────────────────── 면별 텍스처 영역 ─────────────────────────

  // three.js BoxGeometry 의 면 순서.
  const THREE_FACES = ["px", "nx", "py", "ny", "pz", "nz"];
  // 파일 좌표의 면이 three.js 의 어느 면이 되는가. 파일의 +X 는 캐릭터의 왼쪽이라 X 부호가 반대다.
  const FACE_TO_THREE = Object.freeze({ west: "px", east: "nx", up: "py", down: "ny", south: "pz", north: "nz" });

  const corners = (x0, y0, x1, y1) => ({ tl: [x0, y0], tr: [x1, y0], bl: [x0, y1], br: [x1, y1] });
  const rotate = (c, quarter) => {
    let r = c;
    for (let i = 0; i < quarter; i++) r = { tl: r.bl, tr: r.tl, br: r.tr, bl: r.br };
    return r;
  };

  // 상자 하나의 여섯 면이 텍스처의 어디를 쓰는지 돌려준다(텍셀 좌표, 좌상단이 원점).
  // 각 면은 three.js 면의 네 꼭짓점(바깥에서 봤을 때 좌상·우상·좌하·우하)에 올 텍셀이다. 없는 면은 null.
  function faceCorners(cube) {
    const out = { px: null, nx: null, py: null, ny: null, pz: null, nz: null };
    const [w, h, d] = cube.size;
    if (cube.faces) {
      for (const name of Object.keys(cube.faces)) {
        const f = cube.faces[name];
        const [u, v] = f.uv, [sw, sh] = f.size;
        // 위·아래 면은 Blockbench 가 뒤집어 내보내므로 읽을 때 되돌린다.
        const c = name === "up" || name === "down" ? corners(u + sw, v + sh, u, v) : corners(u, v, u + sw, v + sh);
        out[FACE_TO_THREE[name]] = rotate(c, f.rotation / 90);
      }
      return out;
    }
    const [U, V] = cube.uv;
    const file = {
      west: corners(U, V + d, U + d, V + d + h),
      north: corners(U + d, V + d, U + d + w, V + d + h),
      east: corners(U + d + w, V + d, U + 2 * d + w, V + d + h),
      south: corners(U + 2 * d + w, V + d, U + 2 * d + 2 * w, V + d + h),
      up: corners(U + d + w, V + d, U + d, V),
      down: corners(U + d + 2 * w, V, U + d + w, V + d)
    };
    if (cube.mirror) {
      // 모든 면의 좌우를 뒤집고 east·west 영역을 맞바꾼다.
      const flip = c => ({ tl: c.tr, tr: c.tl, bl: c.br, br: c.bl });
      for (const name of FACES) file[name] = flip(file[name]);
      [file.east, file.west] = [file.west, file.east];
    }
    for (const name of FACES) out[FACE_TO_THREE[name]] = file[name];
    return out;
  }

  // ───────────────────────── 그릴 수 있는 형태로 ─────────────────────────

  const RAD = Math.PI / 180;
  const flipX = v => [-v[0], v[1], v[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  // 회전은 x·y 성분의 부호를 바꾸고 z 는 그대로 둔다(Blockbench 의 변환과 같다). 오일러 순서는 ZYX.
  const turn = r => [-r[0] * RAD, -r[1] * RAD, r[2] * RAD];

  // 자바 스킨의 겉옷 층 뼈대 이름(소문자). 베드락 표준 사람형의 이름과 같다.
  const OVERLAY_BONES = new Set(["hat", "jacket", "leftsleeve", "rightsleeve", "leftpants", "rightpants"]);

  // 모델을 three.js 좌표계의 뼈대·상자 목록으로 바꾼다. 화면 없이 계산만 한다.
  // 위치 단위는 파일과 같은 1/16 블록이고, fit 으로 미터에 맞춘다.
  function build(model, options) {
    const extra = options && options.earBand ? earBand().map(b => parseBoneForBand(b)) : [];
    const source = model.bones.concat(extra.filter(b => model.bones.some(x => x.name === b.parent)));
    const index = new Map(source.map((b, i) => [b.name, i]));
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    let coreTop = -Infinity, coreBottom = Infinity;      // 귀와 꼬리를 뺀 몸의 위아래 끝
    let cubeCount = 0;
    const bones = source.map(b => {
      const pivot = flipX(b.pivot);
      const parent = b.parent === null ? null : source[index.get(b.parent)];
      const isOverlay = OVERLAY_BONES.has(String(b.name).toLowerCase());
      // 귀·꼬리와 그 아래에 달린 뼈대(귀 끝 등)는 몸의 키에서 뺀다. 부모를 따라 올라가며 본다.
      let loose = false;
      for (let cur = b, hops = 0; cur && hops <= source.length; hops++) {
        if (LOOSE_ROLES[roleOf(cur.name)]) { loose = true; break; }
        cur = cur.parent === null || cur.parent === undefined ? null : source[index.get(cur.parent)];
      }
      const boxes = b.cubes.map(c => {
        cubeCount++;
        const lo = [-(c.origin[0] + c.size[0]), c.origin[1], c.origin[2]];
        const hi = [-c.origin[0], c.origin[1] + c.size[1], c.origin[2] + c.size[2]];
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], lo[k]); max[k] = Math.max(max[k], hi[k]); }
        if (!loose) { coreTop = Math.max(coreTop, hi[1]); coreBottom = Math.min(coreBottom, lo[1]); }
        const center = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
        const box = {
          size: c.size.map(x => x + 2 * c.inflate),
          position: sub(center, pivot),
          faces: c.plain ? null : faceCorners(c),
          // 겉옷 층(모자·겉옷·소매·바지)은 뼈대 이름으로 가린다. 투명한 칸이 많아 윤곽선을 두르지 않는다.
          // 부풀림(inflate)만으로 가리면 몸 전체를 살짝 부풀린 모델에서 윤곽선이 하나도 안 생긴다.
          overlay: isOverlay,
          // 면이 빠졌거나 두께가 없는 상자(판)는 윤곽선을 두르면 짙은 판이 되므로 두르지 않는다.
          solid: c.size.every(x => x > 0) && (c.plain === true || !c.faces || Object.keys(c.faces).length === 6),
          // 같은 자리에 겉옷 상자가 덮여 있으면 그 두께. 윤곽선을 겉옷 밖에 두른다(안 그러면 겉옷이 윤곽선을 덮는다).
          cover: 0,
          origin: c.origin, extent: c.size
        };
        if (c.rotation) {
          // 상자 자체의 회전. 중심점이 없으면 상자 가운데를 기준으로 돈다.
          const p = c.pivot ? flipX(c.pivot) : center;
          box.pivot = sub(p, pivot);
          box.position = sub(center, p);
          box.rotation = turn(c.rotation);
        }
        return box;
      });
      return {
        name: b.name,
        role: roleOf(b.name),
        parent: parent ? index.get(b.parent) : -1,
        position: parent ? sub(pivot, flipX(parent.pivot)) : pivot,
        rotation: turn(b.rotation),
        boxes
      };
    });
    // 겉옷이 덮은 몸 상자를 찾는다(자리와 크기가 같은 겉옷 상자).
    const covers = [];
    source.forEach((b, i) => { if (OVERLAY_BONES.has(String(b.name).toLowerCase())) b.cubes.forEach(c => covers.push(c)); });
    for (const bone of bones) for (const box of bone.boxes) {
      if (!box.overlay) for (const c of covers) if (c.origin.every((v, k) => v === box.origin[k]) && c.size.every((v, k) => v === box.extent[k])) box.cover = Math.max(box.cover, c.inflate);
      delete box.origin; delete box.extent;
    }
    const size = sub(max, min);
    // 몸의 키. 귀·꼬리뿐인 모델이면 전체 키를 쓴다. 발바닥은 전체에서 가장 낮은 점이다.
    const coreHeight = coreTop > -Infinity ? coreTop - min[1] : size[1];
    const scale = Math.min(FIT.body / Math.max(coreHeight, 1e-6), FIT.height / Math.max(size[1], 1e-6), FIT.width / Math.max(size[0], 1e-6), FIT.depth / Math.max(size[2], 1e-6));
    return {
      textureWidth: model.textureWidth,
      textureHeight: model.textureHeight,
      bones,
      boneCount: bones.length,
      cubeCount,
      roles: bones.filter(b => b.role).map(b => b.role),
      bounds: { min, max },
      // 맞춘 뒤의 크기(m): 몸의 키(귀·꼬리 제외), 전체 키, 폭, 앞뒤.
      size: { body: coreHeight * scale, height: size[1] * scale, width: size[0] * scale, depth: size[2] * scale },
      // 발바닥을 바닥에, 좌우와 앞뒤 가운데를 원점에 맞춘다.
      fit: { scale, offset: [-(min[0] + max[0]) / 2 * scale, -min[1] * scale, -(min[2] + max[2]) / 2 * scale] }
    };
  }

  function parseBoneForBand(raw) {
    return {
      name: raw.name, parent: raw.parent, pivot: raw.pivot.slice(), rotation: [0, 0, 0], mirror: false, inflate: 0,
      cubes: raw.cubes.map(c => ({ origin: c.origin.slice(), size: c.size.slice(), inflate: 0, mirror: false, uv: [0, 0], plain: true }))
    };
  }

  // ───────────────────────── 동작 ─────────────────────────

  // (옛 함수. 4단계에서 createAnimator 로 바뀌었고 미리보기 어디에서도 쓰지 않는다. 팔을 드는 부호가 반대로 적혀 있다. 옛 검사가 부르므로 남겨 둔다.)
  // 역할별로 원래 회전에 더할 각도(라디안)를 돌려준다. state: 'run' | 'air' | 'stumble' | 'cheer'.
  function pose(state, time, speed) {
    const swing = Math.sin(time * (6 + (speed || 8) * 1.2));
    const p = {};
    if (state === "air") {
      p.leftArm = [-2.2, 0, 0]; p.rightArm = [-2.2, 0, 0];
      p.leftLeg = [0.5, 0, 0]; p.rightLeg = [-0.3, 0, 0];
      p.leftEar = [0.5, 0, 0]; p.rightEar = [0.5, 0, 0];
      p.body = [0.1, 0, 0];
    } else if (state === "stumble") {
      p.body = [0.6, 0, 0]; p.head = [0.4, 0, 0];
      p.leftArm = [-1.2, 0, 0.5]; p.rightArm = [-1.2, 0, -0.5];
      p.leftLeg = [-0.4, 0, 0]; p.rightLeg = [0.2, 0, 0];
      p.leftEar = [-0.6, 0, 0.3]; p.rightEar = [-0.6, 0, -0.3];
    } else if (state === "cheer") {
      const hop = Math.sin(time * 9);
      p.leftArm = [-2.8, 0, 0.3 + hop * 0.2]; p.rightArm = [-2.8, 0, -0.3 - hop * 0.2];
      p.head = [-0.2, 0, 0];
      p.leftEar = [0, 0, 0.2 * hop]; p.rightEar = [0, 0, -0.2 * hop];
      p.tail = [0, 0.6 * hop, 0];
    } else {
      p.leftArm = [swing * 0.9, 0, 0]; p.rightArm = [-swing * 0.9, 0, 0];
      p.leftLeg = [-swing * 0.8, 0, 0]; p.rightLeg = [swing * 0.8, 0, 0];
      p.body = [0.15, 0, 0]; p.head = [-0.05 + 0.04 * swing, 0, 0];
      const back = Math.min(0.9, (speed || 8) * 0.06);
      p.leftEar = [back + 0.1 * swing, 0, 0]; p.rightEar = [back - 0.1 * swing, 0, 0];
      p.tail = [0, 0.4 * swing, 0];
    }
    // 아는 이름의 뼈대가 하나도 없는 모델은 통째로 통통 튄다.
    p.bounce = state === "run" ? Math.abs(swing) * 0.08 : 0;
    return p;
  }

  const REST_WHOLE = Object.freeze({ lift: 0, tilt: Object.freeze([0, 0, 0]), pivot: 0, squash: 1, land: 1 });

  // ───────────────────────── 움직임(작업 순서 4단계) ─────────────────────────

  // 자세 하나는 역할별 회전(라디안 [x, y, z])과 몸 전체의 움직임(whole)으로 이뤄진다.
  // 회전은 three.js 의 오른손 규칙 그대로다(앞이 −Z). 아래로 늘어진 팔·다리는 x 가 양수면 앞으로 나가고,
  // 위로 선 귀와 머리는 x 가 양수면 뒤로 젖혀진다(고개를 든다). 옆에서 본 화면으로 방향을 확인했다(README).
  const MOTION_ROLES = Object.freeze(["head", "body", "leftArm", "rightArm", "leftLeg", "rightLeg", "leftEar", "rightEar", "tail"]);
  const MOTION = Object.freeze({
    stride: 1.7,          // 한 걸음(팔다리가 한쪽 끝에서 반대쪽 끝으로 넘어가는 동안) 가는 거리(m). 한 번 오가면 두 걸음 3.4m 다. 발이 땅을 미끄러지지 않게 거리로 박자를 센다
    blend: 14,            // 자세가 바뀔 때 따라가는 빠르기(1/초). 0.1초쯤이면 거의 다 바뀐다
    earLag: 7,            // 귀와 꼬리는 늦게 따라온다
    landTime: 0.16,       // 착지 눌림이 이어지는 시간(초)
    landSquash: 0.78,     // 가장 눌렸을 때의 키(1 이 그대로)
    idleBreath: 1.6,      // 서 있을 때 숨 쉬는 빠르기(라디안/초 × 2)
    // 몸의 반응(5단계). 속도가 바뀐 만큼 용수철을 친다. 값은 [당기는 힘, 줄이는 힘, 전진 속도 1m/s 가 바뀔 때 치는 세기, 수직 속도 1m/s 가 바뀔 때 치는 세기, 벗어날 수 있는 한계(라디안)]
    ear: Object.freeze({ stiffness: 90, damping: 7, forward: 0.35, vertical: 0.25, limit: 0.9 }),      // 덜 줄여서 여러 번 출렁인다
    tail: Object.freeze({ stiffness: 140, damping: 9, forward: 0.25, vertical: 0.2, limit: 0.7 }),
    lean: Object.freeze({ stiffness: 140, damping: 14, forward: 0.2, vertical: 0, limit: 0.45 })       // 몸 전체의 쏠림. 금방 가라앉는다
  });

  // 자세 함수는 마지막 인자 w 로 흔들림(팔다리 젓기, 떨림, 뜀)의 크기를 받는다. w 가 0 이면 그 상태의 바탕 자세만 나온다.
  // 움직임 장치는 바탕 자세만 조금씩 따라가고 흔들림은 그 위에 그대로 더한다(따라가는 과정에서 빠른 흔들림이 깎이지 않게).

  // 달리는 중의 자세. phase 는 걸음 박자(라디안), speed 는 m/s.
  function runPose(phase, speed, w) {
    const g = w === undefined ? 1 : w;
    const k = Math.min(1, Math.max(0.35, speed / 11)), swing = Math.sin(phase) * g, bob = Math.abs(Math.cos(phase)) * g;
    const back = Math.min(1.0, speed * 0.075);
    return {
      leftArm: [swing * 1.0 * k, 0, 0], rightArm: [-swing * 1.0 * k, 0, 0],
      leftLeg: [-swing * 0.95 * k, 0, 0], rightLeg: [swing * 0.95 * k, 0, 0],
      body: [0, 0, 0], head: [-0.06 + 0.05 * swing, 0, 0],
      leftEar: [back + 0.12 * swing, 0, 0.05], rightEar: [back - 0.12 * swing, 0, -0.05],
      tail: [0, 0.45 * swing, 0],
      whole: { lift: 0.05 * bob * k, tilt: [0.1 + 0.012 * speed, 0, 0.03 * swing * k], pivot: 0, squash: 1 - 0.04 * (g - bob) * k }
    };
  }

  // 뜬 동안의 자세. vy 가 양수면 오르는 중(몸을 펴고 팔을 앞으로 든다), 음수면 내려오는 중(다리를 내밀고 귀가 위로 날린다).
  // y(발 높이)가 보통 점프의 꼭대기(약 2m)를 넘으면 트램펄린·큰 점프다: 팔을 위로 활짝 벌리고 다리를 모아 접는다(만세 점프). 높이를 주지 않으면 보통 점프 자세다.
  function airPose(vy, y) {
    const up = Math.max(0, Math.min(1, vy / 9)), down = Math.max(0, Math.min(1, -vy / 9));
    const hi = Math.max(0, Math.min(1, ((y || 0) - 1.9) / 0.7));
    const pose = {
      leftArm: [2.3 * up + 0.7 * down, 0, 0.25 * down], rightArm: [2.3 * up + 0.7 * down, 0, -0.25 * down],
      leftLeg: [0.6 * up + 0.55 * down, 0, 0], rightLeg: [-0.4 * up + 0.3 * down, 0, 0],
      body: [0, 0, 0], head: [0.15 * up - 0.2 * down, 0, 0],
      leftEar: [0.9 * up - 0.7 * down, 0, 0.1], rightEar: [0.9 * up - 0.7 * down, 0, -0.1],
      tail: [-0.3 * up + 0.4 * down, 0, 0],
      whole: { lift: 0, tilt: [0.22 * up - 0.12 * down, 0, 0], pivot: 0.5, squash: 1 + 0.08 * up }
    };
    if (hi <= 0) return pose;
    const mix = (a, b) => a + (b - a) * hi;
    pose.leftArm = [mix(pose.leftArm[0], 3.0), 0, mix(pose.leftArm[2], 0.9)];
    pose.rightArm = [mix(pose.rightArm[0], 3.0), 0, mix(pose.rightArm[2], -0.9)];
    pose.leftLeg = [mix(pose.leftLeg[0], 1.3), 0, mix(pose.leftLeg[2], 0.12)];
    pose.rightLeg = [mix(pose.rightLeg[0], 1.3), 0, mix(pose.rightLeg[2], -0.12)];
    pose.whole.squash = mix(pose.whole.squash, 1.1);
    return pose;
  }

  const FIXED_POSES = {
    // 넘어짐: 앞으로 고꾸라지며 팔다리를 허우적댄다.
    stumble: (t, g) => ({
      leftArm: [1.6 + 0.5 * g * Math.sin(t * 22), 0, 0.6], rightArm: [1.6 - 0.5 * g * Math.sin(t * 22), 0, -0.6],
      leftLeg: [-0.6 + 0.3 * g * Math.sin(t * 18), 0, 0], rightLeg: [-0.25 - 0.3 * g * Math.sin(t * 18), 0, 0],
      body: [0, 0, 0], head: [0.35, 0, 0], leftEar: [-0.7, 0, 0.35], rightEar: [-0.7, 0, -0.35], tail: [0.5, 0, 0],
      whole: { lift: 0, tilt: [1.05, 0, 0.08 * g * Math.sin(t * 14)], pivot: 0.15, squash: 1 }
    }),
    // 스턴: 그 자리에서 빳빳하게 굳어 떤다.
    stun: (t, g) => ({
      leftArm: [0, 0, 0.9], rightArm: [0, 0, -0.9], leftLeg: [0, 0, 0.12], rightLeg: [0, 0, -0.12],
      body: [0, 0, 0], head: [0, 0, 0.12 * g * Math.sin(t * 40)], leftEar: [0, 0, 0.9], rightEar: [0, 0, -0.9], tail: [0, 0, 0],
      whole: { lift: 0, tilt: [0, 0, 0.05 * g * Math.sin(t * 40)], pivot: 0, squash: 1.04 }
    }),
    // 미끄러짐: 뒤로 젖혀진 채 다리가 앞으로 나가고 팔을 휘젓는다.
    slip: (t, g) => ({
      leftArm: [1.2 + 1.6 * g * Math.sin(t * 16), 0, 0.5], rightArm: [1.2 + 1.6 * g * Math.sin(t * 16 + 2.1), 0, -0.5],
      leftLeg: [1.0, 0, 0], rightLeg: [0.7, 0, 0],
      body: [0, 0, 0], head: [-0.25, 0, 0], leftEar: [-0.5, 0, 0.2], rightEar: [-0.5, 0, -0.2], tail: [0, 0, 0],
      whole: { lift: 0, tilt: [-0.55, 0, 0], pivot: 0.1, squash: 1 }
    }),
    // 추락: 팔을 위로 뻗고 버둥대며 떨어진다.
    fall: (t, g) => ({
      leftArm: [2.9, 0, 0.4 + 0.3 * g * Math.sin(t * 20)], rightArm: [2.9, 0, -0.4 - 0.3 * g * Math.sin(t * 20)],
      leftLeg: [0.5 * g * Math.sin(t * 20), 0, 0], rightLeg: [-0.5 * g * Math.sin(t * 20), 0, 0],
      body: [0, 0, 0], head: [0.4, 0, 0], leftEar: [-1.1, 0, 0.15], rightEar: [-1.1, 0, -0.15], tail: [0, 0, 0],
      whole: { lift: 0, tilt: [0, 0, 0.1 * g * Math.sin(t * 9)], pivot: 0.5, squash: 1.06 }
    }),
    // 로켓: 몸을 앞으로 눕히고 팔을 뻗는다. 귀는 뒤로 날린다.
    rocket: (t, g) => ({
      leftArm: [2.9, 0, 0.1], rightArm: [2.9, 0, -0.1], leftLeg: [-0.2 + 0.1 * g * Math.sin(t * 30), 0, 0], rightLeg: [-0.2 - 0.1 * g * Math.sin(t * 30), 0, 0],
      body: [0, 0, 0], head: [0.9, 0, 0], leftEar: [1.5, 0, 0.05], rightEar: [1.5, 0, -0.05], tail: [0, 0.3 * g * Math.sin(t * 30), 0],
      whole: { lift: 0, tilt: [1.25, 0, 0.04 * g * Math.sin(t * 25)], pivot: 0.5, squash: 1 }
    }),
    // 환호: 팔을 들고 제자리에서 통통 뛴다.
    cheer: (t, g) => {
      const hop = Math.abs(Math.sin(t * 6)) * g, wave = Math.sin(t * 12) * g;
      return {
        leftArm: [2.8, 0, 0.35 + 0.25 * wave], rightArm: [2.8, 0, -0.35 - 0.25 * wave],
        leftLeg: [0.25 * hop, 0, 0], rightLeg: [0.25 * hop, 0, 0],
        body: [0, 0, 0], head: [0.2, 0, 0], leftEar: [-0.3 * hop, 0, 0.25], rightEar: [-0.3 * hop, 0, -0.25], tail: [0, 0.7 * wave, 0],
        whole: { lift: 0.22 * hop, tilt: [-0.05, 0, 0], pivot: 0, squash: 1 - 0.1 * (g - hop) }
      };
    },
    // 서 있기(출발 전, 대기실): 숨을 쉬고 귀가 가끔 까딱인다.
    idle: (t, g) => {
      const breath = Math.sin(t * MOTION.idleBreath * 2) * g, twitch = Math.max(0, Math.sin(t * 1.3)) ** 12 * g;
      return {
        leftArm: [0, 0, 0.05 + 0.02 * breath], rightArm: [0, 0, -0.05 - 0.02 * breath], leftLeg: [0, 0, 0], rightLeg: [0, 0, 0],
        body: [0, 0, 0], head: [0.03 * breath, 0, 0], leftEar: [0.05 * breath, 0, 0.5 * twitch], rightEar: [0.05 * breath, 0, -0.05], tail: [0, 0.3 * twitch, 0],
        whole: { lift: 0, tilt: [0, 0, 0], pivot: 0, squash: 1 + 0.015 * breath }
      };
    }
  };

  // ───────── 원인별 고유 동작 (작업 순서 13단계, 계획서 4.13절 "이벤트별 고유 연출"의 토끼 동작 칸) ─────────
  // 같은 넘어짐·스턴이라도 무엇에 당했는지에 따라 동작이 다르다. 이름은 "상태 자세:원인"이고, update 에 cause 를 주면 고른다.
  // 원인이 없거나 표에 없으면 위의 상태별 자세다. 세 번째 인자 u 는 이 자세가 시작된 뒤 흐른 시간(초)이다(한 번만 하는 동작에 쓴다).
  // 경기 화면은 본인의 토끼에게만 원인을 준다(개인의 영역). 도착 동작(cheer:mid·cheer:last)은 순위로 정해지므로 모두에게 준다.
  const clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
  const bonk = (t, g) => ({   // 가로대·터널 천장에 이마를 받았다: 고개가 뒤로 젖혀지고 두 손이 머리로 간다
    leftArm: [2.5, 0, 0.5], rightArm: [2.5, 0, -0.5], leftLeg: [0.3, 0, 0], rightLeg: [-0.1, 0, 0],
    body: [0, 0, 0], head: [-0.75, 0, 0.15 * g * Math.sin(t * 10)], leftEar: [-0.9 + 0.3 * g * Math.sin(t * 20), 0, 0.3], rightEar: [-0.9 - 0.3 * g * Math.sin(t * 20), 0, -0.3], tail: [0, 0, 0],
    whole: { lift: 0, tilt: [-0.3, 0, 0.07 * g * Math.sin(t * 10)], pivot: 0, squash: 0.96 }
  });
  const stuck = (t, g) => ({  // 고리·도너츠에 몸이 끼었다: 매달린 채 몸을 비틀고 다리를 버둥거린다
    leftArm: [0.2, 0, 0.25 + 0.15 * g * Math.sin(t * 18)], rightArm: [0.2, 0, -0.25 - 0.15 * g * Math.sin(t * 18)], leftLeg: [0.8 * g * Math.sin(t * 24), 0, 0], rightLeg: [-0.8 * g * Math.sin(t * 24), 0, 0],
    body: [0, 0, 0], head: [-0.2, 0.3 * g * Math.sin(t * 18), 0], leftEar: [0.4, 0, 0.3 + 0.2 * g * Math.sin(t * 18)], rightEar: [0.4, 0, -0.3 + 0.2 * g * Math.sin(t * 18)], tail: [0, 0.6 * g * Math.sin(t * 24), 0],
    whole: { lift: 0.25, tilt: [0.5, 0.35 * g * Math.sin(t * 18), 0], pivot: 0.5, squash: 1 }
  });
  const CAUSE_POSES = {
    // 벽: 납작 붙었다가(0.12초) 뒤로 벌렁 눕는다
    "stumble:wall": (t, g, u) => { const back = clamp01((u - 0.12) / 0.25); return {
      leftArm: [0.3, 0, 1.4], rightArm: [0.3, 0, -1.4], leftLeg: [0.9 * back + 0.2 * g * Math.sin(t * 16), 0, 0.2], rightLeg: [0.9 * back - 0.2 * g * Math.sin(t * 16), 0, -0.2],
      body: [0, 0, 0], head: [-0.4 * back, 0, 0], leftEar: [0.6 - 1.2 * back, 0, 0.5], rightEar: [0.6 - 1.2 * back, 0, -0.5], tail: [0, 0, 0],
      whole: { lift: 0, tilt: [-1.25 * back, 0, 0.05 * g * Math.sin(t * 12)], pivot: 0.1, squash: back > 0 ? 1 : 0.82 } }; },
    "stumble:arch": bonk, "stumble:tunnel": bonk,
    "stumble:ring": stuck, "stumble:window": stuck,
    // 솟는 말뚝: 아래에서 받혀 통 튀어 오른다. 팔다리가 벌어진다
    "stumble:spinner": (t, g, u) => { const hop = Math.sin(Math.PI * clamp01(u / 0.5)); return {
      leftArm: [0.4, 0, 1.5], rightArm: [0.4, 0, -1.5], leftLeg: [0, 0, 0.6], rightLeg: [0, 0, -0.6],
      body: [0, 0, 0], head: [-0.5, 0, 0], leftEar: [-1.2 * hop, 0, 0.3], rightEar: [-1.2 * hop, 0, -0.3], tail: [0.4, 0, 0],
      whole: { lift: 0.6 * hop, tilt: [-0.3 * hop, 0, 0.15 * g * Math.sin(t * 14)], pivot: 0.5, squash: 1.1 } }; },
    // 불량 토끼 돌진: 옆으로 튕겨 한 바퀴 구른다(구르기는 흔들림 쪽에 실어, 끝난 뒤 되감기지 않게 한다)
    "stumble:ram": (t, g, u) => { const turn = clamp01(u / 0.6), roll = turn < 1 ? 2 * Math.PI * turn * turn * (3 - 2 * turn) : 0; return {
      leftArm: [1.2, 0, 0.3], rightArm: [1.2, 0, -0.3], leftLeg: [1.0, 0, 0], rightLeg: [1.0, 0, 0],
      body: [0, 0, 0], head: [0.5, 0, 0], leftEar: [-0.6, 0, 0.2], rightEar: [-0.6, 0, -0.2], tail: [0, 0, 0],
      whole: { lift: 0.35 * Math.sin(Math.PI * turn), tilt: [0.2, 0, g * roll], pivot: 0.5, squash: 0.95 } }; },
    // 줄기둥: 어깨로 받고 옆으로 기우뚱한다. 한 손이 머리로 간다
    "stumble:gate": (t, g) => ({
      leftArm: [2.4, 0, 0.3], rightArm: [0.3, 0, -0.8], leftLeg: [0.4 * g * Math.sin(t * 14), 0, 0.15], rightLeg: [-0.4 * g * Math.sin(t * 14), 0, -0.25],
      body: [0, 0, 0], head: [0.1, 0, -0.4], leftEar: [-0.3, 0, 0.6], rightEar: [-0.5, 0, 0.2], tail: [0, 0.4 * g * Math.sin(t * 14), 0],
      whole: { lift: 0, tilt: [0.15, 0, 0.55 + 0.06 * g * Math.sin(t * 9)], pivot: 0, squash: 1 } }),
    // 코코넛: 뒤통수를 맞고 앞으로 꾸벅한다(넘어지지는 않는다)
    "stumble:coconut": (t, g) => ({
      leftArm: [0.4, 0, 0.3], rightArm: [0.4, 0, -0.3], leftLeg: [0.25 * g * Math.sin(t * 12), 0, 0], rightLeg: [-0.25 * g * Math.sin(t * 12), 0, 0],
      body: [0, 0, 0], head: [0.8, 0, 0], leftEar: [0.9, 0, 0.2], rightEar: [0.9, 0, -0.2], tail: [0.3, 0, 0],
      whole: { lift: 0, tilt: [0.35, 0, 0.04 * g * Math.sin(t * 12)], pivot: 0, squash: 1 } }),
    // 건전지: 팔다리와 귀가 별 모양으로 뻗고 온몸이 잘게 떤다
    "stun:battery": (t, g) => ({
      leftArm: [0, 0, 1.5], rightArm: [0, 0, -1.5], leftLeg: [0, 0, 0.4], rightLeg: [0, 0, -0.4],
      body: [0, 0, 0], head: [0, 0, 0.2 * g * Math.sin(t * 55)], leftEar: [0, 0, 1.1], rightEar: [0, 0, -1.1], tail: [0, 0.5 * g * Math.sin(t * 55), 0],
      whole: { lift: 0.12, tilt: [0, 0, 0.08 * g * Math.sin(t * 55)], pivot: 0.5, squash: 1.08 } }),
    // 주사위 1: 머리에 떨어져 납작해졌다가 튀어 오른다
    "stun:dice1": (t, g, u) => ({
      leftArm: [0, 0, 1.2], rightArm: [0, 0, -1.2], leftLeg: [0, 0, 0.5], rightLeg: [0, 0, -0.5],
      body: [0, 0, 0], head: [0.3, 0, 0], leftEar: [0.2, 0, 1.3], rightEar: [0.2, 0, -1.3], tail: [0, 0, 0],
      whole: { lift: 0, tilt: [0, 0, 0], pivot: 0, squash: u < 0.12 ? 0.6 : 1 + 0.45 * Math.exp(-(u - 0.12) * 6) * Math.cos((u - 0.12) * 14) } }),   // 자세는 조금 늦게 따라가므로 튀어 오르는 폭을 넉넉히 준다
    // 폭탄: 바람에 밀려 뒤로 젖혀지고 귀와 팔이 뒤로 처진다
    "stun:bomb": (t, g) => ({
      leftArm: [-0.4, 0, 0.5], rightArm: [-0.4, 0, -0.5], leftLeg: [0.2, 0, 0.15], rightLeg: [0.2, 0, -0.15],
      body: [0, 0, 0], head: [-0.3, 0, 0.1 * g * Math.sin(t * 8)], leftEar: [-1.3, 0, 0.3], rightEar: [-1.3, 0, -0.3], tail: [-0.4, 0, 0],
      whole: { lift: 0, tilt: [-0.3, 0, 0], pivot: 0, squash: 0.97 } }),
    // 유성 구덩이: 팔다리를 벌린 채 빙글거리며 떨어진다
    "fall:meteor": (t, g) => ({
      leftArm: [0.6, 0, 1.3], rightArm: [0.6, 0, -1.3], leftLeg: [0.5, 0, 0.4], rightLeg: [0.5, 0, -0.4],
      body: [0, 0, 0], head: [-0.3, 0, 0], leftEar: [-1.3, 0, 0.3], rightEar: [-1.3, 0, -0.3], tail: [0, 0, 0],
      whole: { lift: 0, tilt: [0.4 * g * Math.sin(t * 7), 0, 0.5 * g * Math.sin(t * 5)], pivot: 0.5, squash: 1 } }),
    // 솜사탕에 맞음(달리는 채로 0.25초 비틀거린다): 얼굴에 붙은 솜을 두 손으로 떼어 내며 고개를 턴다
    "run:floss": (t, g) => ({
      leftArm: [2.2, 0, -0.35 + 0.2 * g * Math.sin(t * 30)], rightArm: [2.2, 0, 0.35 - 0.2 * g * Math.sin(t * 30)], leftLeg: [0.5 * g * Math.sin(t * 16), 0, 0], rightLeg: [-0.5 * g * Math.sin(t * 16), 0, 0],
      body: [0, 0, 0], head: [-0.15, 0.45 * g * Math.sin(t * 30), 0], leftEar: [-0.4, 0, 0.3], rightEar: [-0.4, 0, -0.3], tail: [0, 0, 0],
      whole: { lift: 0, tilt: [-0.12, 0, 0.1 * g * Math.sin(t * 15)], pivot: 0, squash: 1 } }),
    // 사다리: 몸을 세우고 팔다리를 번갈아 뻗어 오른다(구간 안의 모든 토끼)
    "run:ladder": (t, g) => { const a = Math.sin(t * 11) * g; return {
      leftArm: [2.5 + 0.5 * a, 0, 0.12], rightArm: [2.5 - 0.5 * a, 0, -0.12], leftLeg: [0.7 - 0.6 * a, 0, 0], rightLeg: [0.7 + 0.6 * a, 0, 0],
      body: [0, 0, 0], head: [-0.45, 0, 0], leftEar: [-0.5, 0, 0.15], rightEar: [-0.5, 0, -0.15], tail: [0, 0.3 * a, 0],
      whole: { lift: 0.06 * Math.abs(a), tilt: [-0.3, 0, 0.05 * a], pivot: 0, squash: 1 } }; },
    // 푸딩 큰 도약: 팔다리를 펴고 앞으로 한 바퀴 돈다(돌기는 흔들림 쪽에 실어, 끝난 뒤 되감기지 않게 한다)
    "air:pudding": (t, g, u) => { const turn = clamp01((u - 0.1) / 0.7), flip = turn < 1 ? 2 * Math.PI * turn * turn * (3 - 2 * turn) : 0; return {
      leftArm: [1.4, 0, 1.1], rightArm: [1.4, 0, -1.1], leftLeg: [0.2, 0, 0.45], rightLeg: [0.2, 0, -0.45],
      body: [0, 0, 0], head: [0.1, 0, 0], leftEar: [-0.8, 0, 0.3], rightEar: [-0.8, 0, -0.3], tail: [0, 0, 0],
      whole: { lift: 0, tilt: [g * flip, 0, 0], pivot: 0.5, squash: 1.04 } }; },
    // 스키점프 비행: 몸을 앞으로 눕히고 팔을 몸에 붙인 채 다리를 모아 뻗는다
    "air:ski": (t, g) => ({
      leftArm: [-0.7, 0, 0.18], rightArm: [-0.7, 0, -0.18], leftLeg: [-0.25, 0, 0.04], rightLeg: [-0.25, 0, -0.04],
      body: [0, 0, 0], head: [-0.55, 0, 0], leftEar: [-1.2, 0, 0.1], rightEar: [-1.2, 0, -0.1], tail: [0.3, 0, 0],
      whole: { lift: 0, tilt: [0.95 + 0.03 * g * Math.sin(t * 6), 0, 0.03 * g * Math.sin(t * 4)], pivot: 0.5, squash: 1 } }),
    // 출발 전, 몸 풀기: 팔을 번갈아 위로 뻗으며 제자리에서 통통 뛴다
    "idle:warmup": (t, g) => { const a = Math.sin(t * 5) * g, hop = Math.abs(Math.sin(t * 5)) * g; return {
      leftArm: [1.5 + 1.3 * a, 0, 0.3], rightArm: [1.5 - 1.3 * a, 0, -0.3], leftLeg: [0.15 * hop, 0, 0.08], rightLeg: [0.15 * hop, 0, -0.08],
      body: [0, 0, 0], head: [0, 0, 0.1 * a], leftEar: [-0.25 * hop, 0, 0.25], rightEar: [-0.25 * hop, 0, -0.25], tail: [0, 0.4 * a, 0],
      whole: { lift: 0.1 * hop, tilt: [0, 0, 0.06 * a], pivot: 0, squash: 1 - 0.04 * (g - hop) } }; },
    // 출발 전, 마지막 1초: 몸을 낮추고 앞으로 기울여 출발 자세를 잡는다
    "idle:set": (t, g) => ({
      leftArm: [0.9, 0, 0.2], rightArm: [-0.7, 0, -0.2], leftLeg: [0.55, 0, 0], rightLeg: [-0.45, 0, 0],
      body: [0, 0, 0], head: [-0.35, 0, 0], leftEar: [-0.6, 0, 0.12], rightEar: [-0.6, 0, -0.12], tail: [0, 0.25 * g * Math.sin(t * 14), 0],
      whole: { lift: 0, tilt: [0.5, 0, 0], pivot: 0, squash: 0.93 + 0.01 * g * Math.sin(t * 14) } }),
    // 도착, 가운데 순위: 무릎을 짚고 숨을 고른다
    "cheer:mid": (t, g) => { const breath = Math.sin(t * 5) * g; return {
      leftArm: [0.9, 0, 0.15], rightArm: [0.9, 0, -0.15], leftLeg: [-0.2, 0, 0.05], rightLeg: [-0.2, 0, -0.05],
      body: [0, 0, 0], head: [0.3 + 0.08 * breath, 0, 0], leftEar: [0.4 + 0.1 * breath, 0, 0.3], rightEar: [0.4 + 0.1 * breath, 0, -0.3], tail: [0, 0, 0],
      whole: { lift: 0, tilt: [0.45, 0, 0], pivot: 0, squash: 1 + 0.03 * breath } }; },
    // 도착, 꼴찌: 털썩 주저앉아 고개를 떨군다
    "cheer:last": (t, g) => { const sigh = Math.sin(t * 2.5) * g; return {
      leftArm: [-0.5, 0, 0.4], rightArm: [-0.5, 0, -0.4], leftLeg: [1.45, 0, 0.2], rightLeg: [1.45, 0, -0.2],
      body: [0, 0, 0], head: [0.5 + 0.06 * sigh, 0, 0], leftEar: [0.9, 0, 0.4], rightEar: [0.9, 0, -0.4], tail: [0, 0, 0],
      whole: { lift: 0, tilt: [-0.3, 0, 0], pivot: 0, squash: 1 + 0.02 * sigh } }; }
  };
  // 경기 상태 → 자세 이름.
  const STATE_MOTION = Object.freeze({ run: "run", air: "air", stumble: "stumble", stun: "stun", slip: "slip", fall: "fall", rocket: "rocket", done: "cheer", out: "idle", idle: "idle", cheer: "cheer" });
  // 땅을 밟지 않는 자세.
  const OFF_GROUND = Object.freeze({ air: true, fall: true, rocket: true });
  const GRAVITY = 30;

  // 결승한 토끼가 공중에 있으면 화면에서 내려앉힌다. 규칙 코어는 결승한 토끼를 더 움직이지 않으므로(높이가 그대로 남는다)
  // 그리는 쪽이 이 함수로 높이를 이어 간다. 돌려주는 값: { y, vy }.
  function settle(y, vy, dt) {
    if (!(y > 0)) return { y: 0, vy: 0 };
    const v = vy - GRAVITY * dt, next = y + v * dt;
    return next > 0 ? { y: next, vy: v } : { y: 0, vy: 0 };
  }

  // 캐릭터 한 마리의 움직임을 이어 가는 장치. 매 프레임 update 에 지금 상태를 넣으면 자세를 돌려준다.
  //   input = { state, v(전진 속도 m/s), vy(수직 속도 m/s), y(발 높이 m, 생략하면 0), time(초) }
  // 걸음 박자는 간 거리로 세고(속도가 바뀌어도 팔다리가 튀지 않는다), 바탕 자세는 조금씩 따라가며, 착지하면 한 번 눌린다.
  function createAnimator() {
    let phase = 0, kind = "idle", landLeft = 0, wasOff = false, current = null, gain = 0, pace = 0, shown = null, since = 0;
    // 몸의 반응: 귀(좌우 따로 조금 다르게 쳐서 어긋나게 출렁인다), 꼬리, 몸 쏠림. 직전 속도와 견주어 바뀐 만큼 친다.
    const react = { leftEar: { x: 0, v: 0 }, rightEar: { x: 0, v: 0 }, tail: { x: 0, v: 0 }, lean: { x: 0, v: 0 } };
    let lastV = null, lastVy = null;
    const blank = () => {
      const p = { whole: { lift: 0, tilt: [0, 0, 0], pivot: 0, squash: 1 } };
      for (const r of MOTION_ROLES) p[r] = [0, 0, 0];
      return p;
    };
    const poseOf = (name, input, w) => {
      if (name === "run") return runPose(phase, pace, w);
      if (name === "air") return airPose(input.vy || 0, input.y || 0);
      return (FIXED_POSES[name] || CAUSE_POSES[name])(input.time || 0, w, since);
    };
    return {
      // 읽기 전용으로만 내보낸다(밖에서 고쳐 자세를 망가뜨리지 못하게).
      get state() { return { phase, kind, landLeft }; },
      update(input, dt) {
        const step = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0;
        let next = STATE_MOTION[input.state] || "run";
        // 달리는 상태인데 거의 서 있으면(출발 전) 서 있는 자세다.
        if (next === "run" && (input.v || 0) < 0.5) next = "idle";
        // 공중에서 결승했으면 내려앉을 때까지는 공중 자세다(떠서 환호하지 않는다).
        if (next === "cheer" && (input.y || 0) > 0.02) next = "air";
        // 원인이 왔고 그 원인의 고유 동작이 있으면 그것을 쓴다(13단계). 없으면 상태별 자세 그대로다.
        if (input.cause && CAUSE_POSES[next + ":" + input.cause]) next = next + ":" + input.cause;
        if (next === "run") phase += (input.v || 0) * step / MOTION.stride * Math.PI;
        // 착지는 발 높이로 가린다: 떠 있다가(y > 0) 땅에 닿는 순간이다. 규칙 코어는 공중에서 걸리면 그 틱에 상태를 넘어짐으로 바꾸므로,
        // 상태 이름으로 가리면 걸린 순간 공중에서 눌리고 정작 땅에 닿을 때는 눌리지 않는다. 구덩이에서 다시 서는 것(높이가 0 인 채 상태만 바뀜)은 착지가 아니다.
        // 높이를 주지 않는 쪽(미리보기의 일부)은 공중 자세에서 벗어나는 순간으로 대신한다.
        if (typeof input.y === "number") {
          const up = input.y > 0.02;
          if (wasOff && !up) landLeft = MOTION.landTime;
          wasOff = up;
        } else {
          const off = next === "air";
          if (wasOff && !off && OFF_GROUND[next.split(":")[0]] !== true) landLeft = MOTION.landTime;
          wasOff = off;
        }
        // 처음 부를 때는 바로 그 자세로 선다. 그 뒤에는 흐른 시간만큼 따라간다(시간이 멈추면 자세도 멈춘다).
        const first = !current;
        if (first) current = blank();
        const k = first ? 1 : 1 - Math.exp(-MOTION.blend * step), slow = first ? 1 : 1 - Math.exp(-MOTION.earLag * step);
        // 상태가 바뀌면 흔들림은 0 에서 다시 커진다. 직전에 보이던 자세(흔들림 포함)를 출발점으로 삼아 끊기지 않게 한다.
        if (next !== kind && !first) {
          if (shown) {
            for (const r of MOTION_ROLES) current[r] = shown[r].slice();
            Object.assign(current.whole, { lift: shown.whole.lift, tilt: shown.whole.tilt.slice(), squash: shown.whole.squash });
          }
          gain = 0;
          since = 0;
        }
        since += step;
        gain += (1 - gain) * k;
        kind = next;
        // 팔다리를 젓는 폭과 숙이는 정도에 쓰는 속도는 조금씩 따라간다(속도가 갑자기 바뀌어도 폭이 튀지 않게). 박자는 실제 속도로 센다.
        pace += ((input.v || 0) - pace) * k;
        const base = poseOf(kind, input, 0), full = poseOf(kind, input, 1);
        for (const r of MOTION_ROLES) {
          const rate = r === "leftEar" || r === "rightEar" || r === "tail" ? slow : k;
          for (let i = 0; i < 3; i++) current[r][i] += (base[r][i] - current[r][i]) * rate;
        }
        const w = current.whole, b = base.whole, f = full.whole;
        w.lift += (b.lift - w.lift) * k; w.pivot += (b.pivot - w.pivot) * k; w.squash += (b.squash - w.squash) * k;
        for (let i = 0; i < 3; i++) w.tilt[i] += (b.tilt[i] - w.tilt[i]) * k;
        // 따라간 바탕 자세 위에 흔들림을 더한다.
        const out = { whole: { lift: w.lift + gain * (f.lift - b.lift), tilt: w.tilt.map((x, i) => x + gain * (f.tilt[i] - b.tilt[i])), pivot: w.pivot, squash: w.squash + gain * (f.squash - b.squash), land: 1 } };
        for (const r of MOTION_ROLES) out[r] = current[r].map((x, i) => x + gain * (full[r][i] - base[r][i]));
        // 몸의 반응. 전진 속도가 늘면 귀가 뒤로 젖혀지고, 급히 줄면(넘어짐, 넉백, 스턴) 귀가 앞으로 쏠리며 몸이 앞으로 숙여진다.
        // 수직 속도가 늘면(뛰어오름, 착지) 귀가 뒤로 눌리고, 떨어지는 동안에는 위로 뜬다. 시간이 멈추면 반응도 멈춘다.
        if (!first && step > 0) {
          const dv = (input.v || 0) - lastV, dvy = (input.vy || 0) - lastVy;
          for (const [name, set, skew] of [["leftEar", MOTION.ear, 1], ["rightEar", MOTION.ear, 0.8], ["tail", MOTION.tail, 1], ["lean", MOTION.lean, 1]]) {
            const st = react[name];
            Phys.kick(st, (dv * set.forward * (name === "lean" ? -1 : 1) + dvy * set.vertical) * skew);
            Phys.spring(st, 0, set.stiffness, set.damping, step);
            if (Math.abs(st.x) > set.limit) { st.x = Math.sign(st.x) * set.limit; st.v = 0; }
          }
        }
        lastV = input.v || 0; lastVy = input.vy || 0;
        out.leftEar[0] += react.leftEar.x; out.rightEar[0] += react.rightEar.x;
        out.tail[0] += react.tail.x;
        out.whole.tilt[0] += react.lean.x;
        // 착지 눌림: 닿는 순간 가장 눌리고 정해진 시간에 걸쳐 풀린다. 발바닥을 축으로 눌린다(whole.land).
        if (landLeft > 0) {
          out.whole.land = 1 - (1 - MOTION.landSquash) * (landLeft / MOTION.landTime);
          landLeft = Math.max(0, landLeft - step);
        }
        shown = out;
        // 돌려주는 값은 부르는 쪽이 고쳐도 되게 따로 만든다.
        const copy = { whole: Object.assign({}, out.whole, { tilt: out.whole.tilt.slice() }) };
        for (const r of MOTION_ROLES) copy[r] = out[r].slice();
        return copy;
      }
    };
  }

  // ───────────────────────── three.js 로 만들기 ─────────────────────────

  // 윤곽선 두께(미터).
  const OUTLINE = 0.018;

  // 캐릭터에 쓰는 재질 한 벌. skin 은 스킨을 입히는 재질, plain 은 그림 없는 상자(귀 머리띠), outline 은 윤곽선.
  // 겉옷 층(모자·겉옷·소매)은 투명한 칸이 대부분이라 alphaTest 로 잘라 낸다. 반투명은 다루지 않는다(정렬 문제가 없다).
  function materials(THREE, texture, options) {
    const o = options || {};
    return {
      skin: new THREE.MeshLambertMaterial({ map: texture, alphaTest: 0.5, transparent: false, side: THREE.FrontSide }),
      // 겉옷 층은 구멍 사이로 안쪽 면이 보이므로 양면을 그린다.
      overlay: new THREE.MeshLambertMaterial({ map: texture, alphaTest: 0.5, transparent: false, side: THREE.DoubleSide }),
      plain: new THREE.MeshLambertMaterial({ color: o.plain || "#fff6ec" }),
      outline: new THREE.MeshBasicMaterial({ color: o.outline || "#2b2340", side: THREE.BackSide })
    };
  }

  // RGBA 픽셀로 텍스처를 만든다. 픽셀은 위에서 아래로 적혀 있고 three.js 의 자료 텍스처는 아래에서 위로 읽으므로 줄을 뒤집는다.
  function textureFrom(THREE, rgba, width, height) {
    if (!rgba || rgba.length !== width * height * 4) fail("texture", "그림의 픽셀 수가 크기와 맞지 않습니다.");
    const flipped = new Uint8Array(rgba.length), row = width * 4;
    for (let y = 0; y < height; y++) flipped.set(rgba.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
    return configureTexture(THREE, new THREE.DataTexture(flipped, width, height, THREE.RGBAFormat));
  }

  function configureTexture(THREE, texture) {
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  }

  // build 결과로 three.js 물체를 만든다. material 은 스킨을 입힌 재질, plain 은 귀 머리띠처럼 그림이 없는 상자의 재질.
  // outline 을 주면 상자마다 조금 큰 상자를 뒤집어 그려 짙은 윤곽선을 만든다(밝은 길 위에서 파스텔 털이 묻히지 않게).
  // overlay 를 주면 겉옷 층 상자에 그 재질을 쓴다(안쪽 면도 그리는 재질).
  function toThree(THREE, built, material, plain, outline, overlay) {
    const rootGroup = new THREE.Group();
    // 몸 전체의 움직임(뜀, 기울기, 눌림)을 받는 묶음. 기울기는 높이 pivot 을 축으로 돈다: lift(위치) > tilt(회전·눌림) > drop(축만큼 내림) > fitted.
    // 맨 바깥의 land 는 착지 눌림이다. 발바닥(y = 0)을 축으로 눌려서 발이 뜨지 않는다.
    const land = new THREE.Group(), lift = new THREE.Group(), tilt = new THREE.Group(), drop = new THREE.Group();
    tilt.rotation.order = "YXZ";
    const fitted = new THREE.Group();
    fitted.scale.setScalar(built.fit.scale);
    fitted.position.set(built.fit.offset[0], built.fit.offset[1], built.fit.offset[2]);
    rootGroup.add(land); land.add(lift); lift.add(tilt); tilt.add(drop); drop.add(fitted);
    const groups = [];
    const roles = {};
    const rest = [];
    built.bones.forEach((b, i) => {
      const g = new THREE.Group();
      g.name = b.name;
      g.position.set(b.position[0], b.position[1], b.position[2]);
      g.rotation.order = "ZYX";
      g.rotation.set(b.rotation[0], b.rotation[1], b.rotation[2]);
      (b.parent < 0 ? fitted : groups[b.parent]).add(g);
      groups[i] = g;
      rest[i] = b.rotation.slice();
      if (b.role) (roles[b.role] = roles[b.role] || []).push(i);
      for (const box of b.boxes) {
        const geometry = new THREE.BoxGeometry(box.size[0], box.size[1], box.size[2]);
        if (box.faces) {
          const uv = geometry.attributes.uv;
          const keep = [];
          THREE_FACES.forEach((name, f) => {
            const c = box.faces[name];
            if (!c) return;
            // BoxGeometry 는 면마다 꼭짓점 4개를 좌상·우상·좌하·우하 순서로 둔다. 텍스처의 v 는 아래에서 위로 센다.
            [c.tl, c.tr, c.bl, c.br].forEach((t, k) => uv.setXY(f * 4 + k, t[0] / built.textureWidth, 1 - t[1] / built.textureHeight));
            for (let k = 0; k < 6; k++) keep.push(geometry.index.array[f * 6 + k]);
          });
          if (keep.length < 36) geometry.setIndex(keep);
          uv.needsUpdate = true;
        }
        const mesh = new THREE.Mesh(geometry, box.faces ? (box.overlay && overlay ? overlay : material) : (plain || material));
        mesh.position.set(box.position[0], box.position[1], box.position[2]);
        if (outline && !box.overlay && box.solid) {
          // 두께는 미터로 정하고 모델의 축척으로 나눈다(모델이 크든 작든 화면에서 같은 굵기다).
          const t = OUTLINE / built.fit.scale + box.cover;
          const rim = new THREE.Mesh(new THREE.BoxGeometry(box.size[0] + 2 * t, box.size[1] + 2 * t, box.size[2] + 2 * t), outline);
          rim.name = "outline";
          mesh.add(rim);
        }
        if (box.rotation) {
          const holder = new THREE.Group();
          holder.position.set(box.pivot[0], box.pivot[1], box.pivot[2]);
          holder.rotation.order = "ZYX";
          holder.rotation.set(box.rotation[0], box.rotation[1], box.rotation[2]);
          holder.add(mesh);
          g.add(holder);
        } else g.add(mesh);
      }
    });
    return {
      object: rootGroup,
      // 만든 상자 모양을 모두 버린다(재질과 텍스처는 만든 쪽이 버린다).
      dispose() { rootGroup.traverse(o => { if (o.isMesh) o.geometry.dispose(); }); },
      groups,
      roles,
      // 자세(createAnimator 의 결과)의 역할별 회전을 원래 회전에 더한다. 아는 뼈대가 하나도 없는 모델은 몸 전체의 움직임(whole)만 받는다.
      apply(p) {
        for (const role of Object.keys(roles)) {
          const add = p[role] || [0, 0, 0];
          for (const i of roles[role]) groups[i].rotation.set(rest[i][0] + add[0], rest[i][1] + add[1], rest[i][2] + add[2]);
        }
        // 몸 전체: lift(뜨는 높이, m), tilt([앞으로 숙임, 옆으로 돎, 옆으로 기욺], 라디안), pivot(기울기의 축 높이, m), squash(위아래 눌림, 1 이 그대로).
        const whole = p.whole || REST_WHOLE;
        const h = whole.pivot || 0, sq = whole.squash || 1, wide = 1 / Math.sqrt(sq);
        const pressed = whole.land || 1, spread = 1 / Math.sqrt(pressed);
        land.scale.set(spread, pressed, spread);
        lift.position.y = (whole.lift || 0) + h;
        // 앞은 −Z 다. 앞으로 숙이려면 X 축으로 음의 방향으로 돈다.
        tilt.rotation.set(-(whole.tilt ? whole.tilt[0] : 0), whole.tilt ? whole.tilt[1] : 0, whole.tilt ? whole.tilt[2] : 0);
        tilt.scale.set(wide, sq, wide);
        drop.position.y = -h;
      }
    };
  }

  // ───────────────────────── 스킨 그림 ─────────────────────────

  // PNG 머리말에서 크기를 읽는다. PNG 가 아니면 null.
  function readPngSize(bytes) {
    const sign = [137, 80, 78, 71, 13, 10, 26, 10];
    if (!bytes || bytes.length < 24) return null;
    for (let i = 0; i < 8; i++) if (bytes[i] !== sign[i]) return null;
    if (bytes[12] !== 73 || bytes[13] !== 72 || bytes[14] !== 68 || bytes[15] !== 82) return null;
    const be = o => ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
    return { width: be(16), height: be(20) };
  }

  // 올린 그림을 받을 수 있는지 본다. kind: 'skin'(자바 방식) | 'texture'(베드락 방식).
  function checkImage(bytes, kind) {
    if (!bytes || bytes.length > LIMITS.imageBytes) fail("size", "그림 파일이 " + LIMITS.imageBytes / 1024 + "KB를 넘습니다.");
    const size = readPngSize(bytes);
    if (!size) fail("png", "PNG 파일이 아닙니다.");
    if (kind === "skin") {
      if (!(size.width === 64 && (size.height === 64 || size.height === 32))) fail("skin", "스킨은 64×64 또는 64×32 PNG여야 합니다. 올린 파일은 " + size.width + "×" + size.height + "입니다.");
    } else if (size.width < 1 || size.height < 1 || size.width > LIMITS.texture || size.height > LIMITS.texture) {
      fail("texture", "그림은 " + LIMITS.texture + "×" + LIMITS.texture + " 이하여야 합니다.");
    }
    return size;
  }

  // 옛 64×32 스킨(RGBA 바이트)을 64×64 로 옮긴다.
  // 왼팔·왼다리는 오른쪽을 면 단위로 좌우 반전해 만들고, 겉옷 층은 hat 만 남긴다.
  function expandLegacySkin(rgba) {
    if (!rgba || rgba.length !== 64 * 32 * 4) fail("skin", "64×32 스킨의 픽셀 수가 맞지 않습니다.");
    const out = new Uint8ClampedArray(64 * 64 * 4);
    out.set(rgba);
    const copyFlipped = (sx, sy, w, h, dx, dy) => {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const from = ((sy + y) * 64 + sx + (w - 1 - x)) * 4, to = ((dy + y) * 64 + dx + x) * 4;
        out[to] = rgba[from]; out[to + 1] = rgba[from + 1]; out[to + 2] = rgba[from + 2]; out[to + 3] = rgba[from + 3];
      }
    };
    // 팔·다리 상자(4×12×4)의 펼침: 윗줄에 [위][아래], 아랫줄에 [바깥][앞][안][뒤].
    const limb = (sx, sy, dx, dy) => {
      copyFlipped(sx + 4, sy, 4, 4, dx + 4, dy);            // 위
      copyFlipped(sx + 8, sy, 4, 4, dx + 8, dy);            // 아래
      copyFlipped(sx + 8, sy + 4, 4, 12, dx, dy + 4);       // 안쪽 면 → 새 팔의 바깥쪽
      copyFlipped(sx + 4, sy + 4, 4, 12, dx + 4, dy + 4);   // 앞
      copyFlipped(sx, sy + 4, 4, 12, dx + 8, dy + 4);       // 바깥쪽 면 → 새 팔의 안쪽
      copyFlipped(sx + 12, sy + 4, 4, 12, dx + 12, dy + 4); // 뒤
    };
    limb(40, 16, 32, 48);
    limb(0, 16, 16, 48);
    return out;
  }

  // 기본 토끼 스킨의 털색 자리. 이 세 색인 픽셀만 참가자가 고른 색으로 바꿔 칠한다.
  const FUR = Object.freeze({ base: [246, 233, 220], shade: [229, 211, 196], light: [255, 247, 239] });

  // exact 가 참이면 크림색을 섞지 않고 고른 색을 그대로 칠한다(이름 이스터에그의 정해진 털색에 쓴다).
  function recolorFur(rgba, hex, exact) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
    if (!m) fail("color", "색 형식이 올바르지 않습니다.");
    const n = parseInt(m[1], 16);
    const color = [n >> 16 & 255, n >> 8 & 255, n & 255];
    const mix = (a, b, k) => a.map((x, i) => Math.round(x + (b[i] - x) * k));
    // 고른 색을 크림색 쪽으로 섞어 파스텔 톤을 유지한다.
    const tones = exact ? {
      base: color,
      shade: mix(color, [0, 0, 0], 0.1),
      light: mix(color, [255, 255, 255], 0.35)
    } : {
      base: mix([255, 246, 236], color, 0.62),
      shade: mix([240, 222, 214], color, 0.74),
      light: mix([255, 250, 244], color, 0.34)
    };
    const out = new Uint8ClampedArray(rgba);
    for (let i = 0; i < out.length; i += 4) {
      for (const key of ["base", "shade", "light"]) {
        const f = FUR[key];
        if (out[i] === f[0] && out[i + 1] === f[1] && out[i + 2] === f[2] && out[i + 3] === 255) {
          out[i] = tones[key][0]; out[i + 1] = tones[key][1]; out[i + 2] = tones[key][2];
          break;
        }
      }
    }
    return out;
  }

  // 기본 토끼 스킨의 표식 자리(목도리, 귀 끝). 이 색인 픽셀을 참가자의 짙은 표식색으로 바꿔 칠한다.
  const MARK = Object.freeze({ main: [200, 30, 90], shade: [150, 20, 70] });

  // 참가자 여덟 벌. fur 는 털색(파스텔), mark 는 표식색(목도리·귀 끝·등번호·발밑 표시·이름표).
  // 털은 밝아서 흰 길과 대비가 낮다. 구분은 표식색(모든 길 색과 3:1 이상)과 등번호(색을 못 가려도 읽힌다), 윤곽선이 맡는다.
  // 표식색은 털색과 같은 계열에서 밝기를 서로 벌려 골랐다. 정상 색각과 적록 색각(제1·제2, Machado 2009 강도 1.0) 어느 쪽에서도
  // 가장 가까운 두 색의 거리(CIE76 ΔE)가 30 이상이고, 흰 바탕과의 대비가 4.5:1 이상이다(tools/check-character.cjs 가 확인한다).
  const PALETTE = Object.freeze([
    { fur: "#fa91ac", mark: "#411031" },
    { fur: "#aa89e8", mark: "#0700db" },
    { fur: "#87caff", mark: "#007e8f" },
    { fur: "#57c7ac", mark: "#39845e" },
    { fur: "#f6b853", mark: "#521300" },
    { fur: "#fa9674", mark: "#bd5800" },
    { fur: "#8298ec", mark: "#0066db" },
    { fur: "#d980c1", mark: "#540070" }
  ].map(Object.freeze));

  // 4×5 숫자 글꼴(1~8). 한 줄이 네 칸이고 1 이 칠하는 칸이다. 8칸 폭의 면 가운데에 딱 맞는다.
  // 한 칸만 다른 쌍은 5-6 과 6-8 둘뿐이다.
  const DIGITS = Object.freeze({
    1: ["0110", "1110", "0110", "0110", "1111"],
    2: ["1111", "0001", "1111", "1000", "1111"],
    3: ["1111", "0001", "0111", "0001", "1111"],
    4: ["1001", "1001", "1111", "0001", "0001"],
    5: ["1111", "1000", "1111", "0001", "1111"],
    6: ["1111", "1000", "1111", "1001", "1111"],
    7: ["1111", "0001", "0010", "0100", "0100"],
    8: ["1111", "1001", "1111", "1001", "1111"]
  });

  // 이름 이스터에그의 무늬. 번호 대신 뒤통수와 배에 그린다.
  // 8×7칸 면에 칸 단위로 그리면 모양을 알아볼 수 없어서, 이 차림새만 텍스처를 EMBLEM_SCALE 배로 키우고 그 위에 그린다.
  // 무늬는 (x, y)가 모양 안인지 답하는 함수다. x 는 오른쪽, y 는 아래쪽이 양수이고 모양은 −1~1 안에 든다.
  const EMBLEM_SCALE = 8;
  const inPolygon = (points, x, y) => {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [ax, ay] = points[i], [bx, by] = points[j];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
    }
    return inside;
  };
  // 하트. 뾰족한 끝이 (0, −1), 둥근 쪽이 v 양수.
  const inHeart = (u, v) => { const a = u * u + v * v - 1; return a * a * a - u * u * v * v * v <= 0; };
  const STAR = Object.freeze(Array.from({ length: 10 }, (_, k) => {
    const r = k % 2 ? 0.44 : 1.04, a = -Math.PI / 2 + k * Math.PI / 5;
    return Object.freeze([r * Math.cos(a), r * Math.sin(a) + 0.08]);
  }));
  const BOLT = Object.freeze([[0.12, -1], [-0.62, 0.14], [-0.1, 0.14], [-0.34, 1], [0.62, -0.24], [0.1, -0.24], [0.52, -1]].map(Object.freeze));
  const EMBLEMS = Object.freeze({
    // 토끼 얼굴: 둥근 머리에 긴 귀 둘, 눈 자리는 비운다
    rabbit: (x, y) => {
      const ax = Math.abs(x);
      if (Math.hypot(ax - 0.27, y - 0.4) <= 0.1) return false;
      return Math.hypot(x / 0.68, (y - 0.46) / 0.5) <= 1 || Math.hypot((ax - 0.33) / 0.2, (y + 0.38) / 0.6) <= 1;
    },
    star: (x, y) => inPolygon(STAR, x, y),
    // 네잎 클로버: 하트 모양 잎 넷(대각선 방향). 줄기는 요청에 따라 뺐다
    clover: (x, y) => {
      const s = 0.42;
      for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const along = (x * dx + y * dy) / Math.SQRT2, across = (x * -dy + y * dx) / Math.SQRT2;
        if (inHeart(across / (s * 0.8), along / s - 1.08)) return true;
      }
      return false;
    },
    bolt: (x, y) => inPolygon(BOLT, x, y),
    // 스페이드: 사용자가 준 참고 그림(안에 뒤집은 하트를 품은 스페이드)의 외곽선과 구성을 따랐다.
    // 끝은 안으로 휜 선을 따라 뾰족하고, 볼은 면 너비를 거의 채우며, 받침은 바닥에서 크게 퍼진다.
    spade: (x, y) => {
      const ax = Math.abs(x);
      // 끝에서 볼까지: 뾰족하게 시작해 볼의 원에 매끄럽게 이어지는 곡선(양 끝의 기울기를 맞춘 3차 곡선)
      if (y >= -0.97 && y <= -0.13) {
        const h = 0.84, t = (y + 0.97) / h, t2 = t * t, t3 = t2 * t;
        return ax <= (t3 - 2 * t2 + t) * h * 0.12 + (-2 * t3 + 3 * t2) * 0.759 + (t3 - t2) * h * 0.826;
      }
      if (Math.hypot(ax - 0.42, y - 0.15) <= 0.44 || (ax <= 0.42 && y >= -0.13 && y <= 0.15)) return true;
      return y >= 0.15 && y <= 0.96 && ax <= 0.08 + 0.36 * Math.pow((y - 0.15) / 0.81, 2.4);
    },
    // 스페이드 안의 뒤집은 하트. 스페이드 위에 겹쳐 그린다
    spadeHeart: (x, y) => inHeart(x / 0.36, (y + 0.07) / 0.36)
  });

  // 이름 이스터에그. 참가자 이름이 정확히 이 이름이면 여덟 벌 대신 이 차림새를 입는다.
  //   fur     털색(크림색을 섞지 않고 그대로 칠한다)
  //   mark    표식색(목도리·귀 끝·순위판)
  //   emblems 번호 대신 그릴 무늬. 여럿이면 그중 하나를 고른다
  //   ink     무늬 색, plate 무늬 바탕색(null 이면 털 위에 바로 그린다)
  //   blush   볼의 홍조 색. 없으면 기본 볼 그대로
  //   eyes    눈 색 둘. 앞에서 마주 볼 때 [왼쪽 눈, 오른쪽 눈]. 없으면 기본 눈 그대로
  // 단미의 털색은 참고 그림의 머리카락에서 읽은 분홍(중앙값 #ecb0b0)을 같은 색조로 밝힌 색이다.
  //   over    무늬 위에 차례로 겹쳐 그릴 모양들({ shape, ink })
  // 단미의 스페이드는 테두리 없이 몸 색으로 칠하고, 가운데에 그보다 밝은 뒤집은 하트를 넣는다.
  // 이 차림새의 표식색은 여덟 벌의 대비·색각 기준(tools/check-character.cjs 9절)을 따르지 않는다.
  const SPECIAL_LOOKS = Object.freeze({
    "우주리": Object.freeze({ fur: "#fedbe0", mark: "#c2446b", emblems: Object.freeze(["rabbit", "star"]), ink: "#c2446b", plate: "#ffffff", eyes: Object.freeze(["#2f7bff", "#2fbf4f"]), blush: "#ff8fa9" }),
    "삭비": Object.freeze({ fur: "#a661c5", mark: "#3b1552", emblems: Object.freeze(["clover"]), ink: "#3ccf24", plate: "#3b1552" }),
    "베지": Object.freeze({ fur: "#2b2b30", mark: "#ffd21f", emblems: Object.freeze(["bolt"]), ink: "#ffd21f", plate: null }),
    "단미": Object.freeze({ fur: "#f8cdd0", mark: "#2a2340", emblems: Object.freeze(["spade"]), ink: "#f8cdd0", plate: "#ffffff", over: Object.freeze([Object.freeze({ shape: "spadeHeart", ink: "#fff1f3" })]) }),
    // 아래 둘은 번호표(뒤통수·배)도 무늬도 없고 옷과 소품을 입는다(outfit). emblems·ink·plate 가 없다.
    "토랴몽": Object.freeze({ fur: "#8fdcff", mark: "#2f8fd0", outfit: "toryamong" }),
    "김앗씨": Object.freeze({ fur: "#65666f", mark: "#1b1b20", outfit: "gimatssi", eyes: Object.freeze(["#e8202f", "#e8202f"]) })
  });

  // 참가자 한 사람의 차림새를 정한다. index 는 0~7(자리 번호 − 1).
  // 이름이 이스터에그에 있으면 그 차림새를, 아니면 여덟 벌 중 자기 자리의 것을 돌려준다.
  // roll 은 0 이상 1 미만의 수로, 무늬가 여럿일 때 하나를 고른다. 여러 화면이 같은 무늬를 보려면 같은 값을 넘겨야 한다
  // (대기실을 붙일 때 방을 연 쪽이 정해서 나눠 준다). 넘기지 않으면 부를 때마다 새로 뽑는다.
  function lookFor(name, index, roll) {
    const key = typeof name === "string" ? name.normalize("NFC").trim() : "";
    const special = Object.prototype.hasOwnProperty.call(SPECIAL_LOOKS, key) ? SPECIAL_LOOKS[key] : null;
    if (!Number.isInteger(index) || index < 0 || index >= PALETTE.length) fail("number", "자리 번호는 0~7의 정수여야 합니다.");
    if (!special) return { fur: PALETTE[index].fur, mark: PALETTE[index].mark, number: index + 1 };
    const look = { special: key, fur: special.fur, furExact: true, mark: special.mark };
    // 무늬가 있는 차림새만 무늬를 하나 고른다. 무늬 없는 차림새는 number 도 emblem 도 넣지 않는다
    if (special.emblems && special.emblems.length) {
      const r = typeof roll === "number" && roll >= 0 && roll < 1 ? roll : Math.random();
      const shape = special.emblems[Math.floor(r * special.emblems.length)];
      look.emblem = { shape, ink: special.ink, plate: special.plate };
      if (special.over) look.emblem.over = special.over;
    }
    if (special.outfit) look.outfit = special.outfit;
    if (special.eyes) look.eyes = special.eyes;
    if (special.blush) look.blush = special.blush;
    return look;
  }

  const hexToRgb = hex => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
    if (!m) fail("color", "색 형식이 올바르지 않습니다.");
    const n = parseInt(m[1], 16);
    return [n >> 16 & 255, n >> 8 & 255, n & 255];
  };

  // 면 위의 칸 (x, y)(바깥에서 봤을 때 왼쪽 위에서 센다)가 텍스처의 어느 칸인지 돌려준다.
  function faceTexel(corner, x, y) {
    const dx = Math.sign(corner.tr[0] - corner.tl[0]) || 1, dy = Math.sign(corner.bl[1] - corner.tl[1]) || 1;
    const x0 = dx > 0 ? corner.tl[0] : corner.tl[0] - 1, y0 = dy > 0 ? corner.tl[1] : corner.tl[1] - 1;
    return [x0 + dx * x, y0 + dy * y];
  }

  // 기본 토끼 스킨의 눈 자리(얼굴 면을 앞에서 마주 볼 때 왼쪽 위에서 센 칸). [왼쪽 눈, 오른쪽 눈]
  // 눈은 위 칸이 흰 반짝임, 아래 칸이 눈동자다. 색은 눈동자 칸에만 칠한다.
  const EYES = Object.freeze([Object.freeze([[1, 3]]), Object.freeze([[6, 3]])]);
  // 볼 자리(눈 아래 줄의 양 끝 두 칸씩)
  const CHEEKS = Object.freeze([[0, 4], [1, 4], [6, 4], [7, 4]].map(Object.freeze));
  let rabbitFaces = null;
  // 번호를 적는 두 면: 머리의 뒤통수(+Z, 8×7)와 몸통의 배(−Z, 8×8).
  // 경기 화면은 뒤에서 내려다보므로 뒤통수가 가장 잘 보인다(몸통의 등은 가운데를 꼬리가 가린다). 대기실과 환호 장면은 앞에서 본다.
  function rabbitNumberFaces() {
    if (!rabbitFaces) {
      const built = build(rabbit());
      const box = name => built.bones.find(b => b.name === name).boxes[0];
      rabbitFaces = { back: box("head").faces.pz, belly: box("body").faces.nz, face: box("head").faces.nz, width: built.textureWidth, height: built.textureHeight };
    }
    return rabbitFaces;
  }

  // 기본 토끼 스킨에 한 사람의 차림새를 입힌다: 털색, 표식색, 번호(1~8 정수. 뒤통수와 배에 적는다. 없으면 적지 않는다).
  // 원본 픽셀은 건드리지 않고 새 배열을 돌려준다.
  function dressRabbit(rgba, look) {
    const o = look || {};
    const faces = rabbitNumberFaces();
    if (!rgba || rgba.length !== faces.width * faces.height * 4) fail("texture", "기본 토끼 스킨의 크기가 맞지 않습니다.");
    const out = o.fur ? recolorFur(rgba, o.fur, o.furExact === true) : new Uint8ClampedArray(rgba);
    const mark = hexToRgb(o.mark || "#411031");
    const dark = mark.map(x => Math.round(x * 0.72));
    for (let i = 0; i < out.length; i += 4) {
      if (out[i + 3] !== 255) continue;
      if (out[i] === MARK.main[0] && out[i + 1] === MARK.main[1] && out[i + 2] === MARK.main[2]) { out[i] = mark[0]; out[i + 1] = mark[1]; out[i + 2] = mark[2]; }
      else if (out[i] === MARK.shade[0] && out[i + 1] === MARK.shade[1] && out[i + 2] === MARK.shade[2]) { out[i] = dark[0]; out[i + 1] = dark[1]; out[i + 2] = dark[2]; }
    }
    const put = (corner, x, y, c) => {
      const [tx, ty] = faceTexel(corner, x, y), i = (ty * faces.width + tx) * 4;
      out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
    };
    // 눈 색: 얼굴(머리 앞면)의 두 눈 자리. 앞에서 마주 볼 때 왼쪽이 eyes[0], 오른쪽이 eyes[1].
    if (o.eyes) {
      if (!Array.isArray(o.eyes) || o.eyes.length !== 2) fail("color", "눈 색은 둘이어야 합니다.");
      o.eyes.map(hexToRgb).forEach((c, k) => { for (const [x, y] of EYES[k]) put(faces.face, x, y, c); });
    }
    // 홍조: 볼 자리를 이 색으로 칠한다(기본 스킨의 옅은 볼은 밝은 털색 위에서 거의 보이지 않는다).
    if (o.blush) { const c = hexToRgb(o.blush); for (const [x, y] of CHEEKS) put(faces.face, x, y, c); }
    if (o.number !== undefined && o.number !== null) {
      if (!Number.isInteger(o.number) || !DIGITS[o.number]) fail("number", "번호는 1~8의 정수여야 합니다.");
      const glyph = DIGITS[o.number];
      // 흰 바탕 6×7 을 깔고 그 가운데에 4×5 숫자를 적는다(숫자 둘레에 흰 칸이 한 줄씩 남는다). top 은 바탕의 첫 줄.
      // 획을 굵게 하지 않는다: 한 칸 더 칠하면 4·6·8 의 빈칸이 메워져 모양이 뭉개진다.
      const write = (corner, top) => {
        for (let y = 0; y < 7; y++) for (let x = 1; x < 7; x++) put(corner, x, top + y, [255, 255, 255]);
        glyph.forEach((line, y) => { for (let x = 0; x < 4; x++) if (line[x] === "1") put(corner, 2 + x, top + 1 + y, mark); });
      };
      write(faces.back, 0);     // 뒤통수: 면 전체 높이(7칸)
      write(faces.belly, 1);    // 배: 목도리(첫 줄) 아래 7칸
    }
    return out;
  }

  // lookFor 가 돌려준 차림새를 기본 토끼 스킨에 입혀 { rgba, width, height } 를 돌려준다.
  // 여덟 벌은 dressRabbit 그대로(원래 크기)이고, 무늬가 있는 차림새는 EMBLEM_SCALE 배로 키운 그림에
  // 번호 자리(뒤통수·배, 8×7칸)마다 바탕(모서리가 둥근 판)과 무늬를 그린다. 가장자리는 3×3 표본으로 부드럽게 섞는다.
  function dressLook(rgba, look) {
    const o = look || {};
    const faces = rabbitNumberFaces();
    if (o.outfit) return dressOutfit(rgba, o);
    if (!o.emblem) return { rgba: dressRabbit(rgba, o), width: faces.width, height: faces.height };
    const shape = Object.prototype.hasOwnProperty.call(EMBLEMS, o.emblem.shape) ? EMBLEMS[o.emblem.shape] : null;
    if (!shape) fail("emblem", "모르는 무늬입니다.");
    const plate = o.emblem.plate ? hexToRgb(o.emblem.plate) : null;
    // 겹쳐 그릴 층. 뒤의 것이 위에 온다
    const layers = [{ shape, ink: hexToRgb(o.emblem.ink) }].concat((o.emblem.over || []).map(l => {
      if (!Object.prototype.hasOwnProperty.call(EMBLEMS, l.shape)) fail("emblem", "모르는 무늬입니다.");
      return { shape: EMBLEMS[l.shape], ink: hexToRgb(l.ink) };
    }));
    const small = dressRabbit(rgba, { fur: o.fur, furExact: o.furExact, mark: o.mark, eyes: o.eyes, blush: o.blush });
    const k = EMBLEM_SCALE, width = faces.width * k, height = faces.height * k;
    const out = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const from = ((y / k | 0) * faces.width + (x / k | 0)) * 4, to = (y * width + x) * 4;
      out[to] = small[from]; out[to + 1] = small[from + 1]; out[to + 2] = small[from + 2]; out[to + 3] = small[from + 3];
    }
    const W = 8 * k, H = 7 * k, half = H / 2 * 0.9, round = k * 1.25, sub = [1 / 6, 1 / 2, 5 / 6];
    const onPlate = (fx, fy) => {
      const qx = Math.max(round - fx, fx - (W - round), 0), qy = Math.max(round - fy, fy - (H - round), 0);
      return qx * qx + qy * qy <= round * round;
    };
    const draw = (corner, top) => {
      const dx = Math.sign(corner.tr[0] - corner.tl[0]) || 1, dy = Math.sign(corner.bl[1] - corner.tl[1]) || 1;
      for (let fy = 0; fy < H; fy++) for (let fx = 0; fx < W; fx++) {
        let painted = 0; const sum = [0, 0, 0];
        for (const sy of sub) for (const sx of sub) {
          const ux = (fx + sx - W / 2) / half, uy = (fy + sy - H / 2) / half;
          let color = null;
          for (let n = layers.length - 1; n >= 0 && !color; n--) if (layers[n].shape(ux, uy)) color = layers[n].ink;
          if (!color && plate && onPlate(fx + sx, fy + sy)) color = plate;
          if (color) { painted++; sum[0] += color[0]; sum[1] += color[1]; sum[2] += color[2]; }
        }
        if (!painted) continue;
        const [tx, ty] = faceTexel(corner, fx / k | 0, top + (fy / k | 0));
        const px = tx * k + (dx > 0 ? fx % k : k - 1 - fx % k), py = ty * k + (dy > 0 ? fy % k : k - 1 - fy % k);
        const i = (py * width + px) * 4, rest = 9 - painted;
        for (let c = 0; c < 3; c++) out[i + c] = Math.round((sum[c] + out[i + c] * rest) / 9);
        out[i + 3] = 255;
      }
    };
    draw(faces.back, 0);     // 뒤통수
    draw(faces.belly, 1);    // 배: 목도리(첫 줄) 아래
    return { rgba: out, width, height };
  }

  // ───────────────────────── 이름 이스터에그의 옷과 소품 ─────────────────────────
  // 옷은 텍스처에 칠하고, 튀어나온 것(비니·젖힌 후드·수박·끈)만 상자를 더한다.
  // 상자는 기본 토끼 모델에 뼈대를 덧붙여 만든 별도 모델이다(기본 토끼 모델은 그대로다).
  // 덧붙인 상자의 그림 자리는 기본 스킨이 쓰지 않는 y 42~64 줄에 둔다. 면별 그림은 상자를 펼친 보통 방식(uv 배열)이다.
  const mixRgb = (a, b, w) => a.map((v, i) => Math.round(v * (1 - w) + b[i] * w));
  // 그물·끈은 재질이 반투명을 지원하지 않으므로, 뒤에 있는 색과 50% 섞은 색을 칠해서 반투명처럼 보이게 한다.
  const OUTFITS = Object.freeze({
    toryamong: Object.freeze({
      bones: () => [
        // 그물에 넣은 수박: 몸통 옆구리(캐릭터 왼쪽)에 매달린 5칸 상자
        { name: "melonBag", parent: "body", pivot: [0, 6, 0], cubes: [{ origin: [6.6, 3.2, -2.5], size: [5, 5, 5], uv: [0, 42] }] },
        // 어깨끈: 어깨에서 그물 윗부분으로 비스듬히 내려오는 얇은 상자
        { name: "melonStrap", parent: "body", pivot: [0, 6, 0], cubes: [{ origin: [6.5, 8.15, -0.5], size: [1, 5, 1], uv: [22, 42], rotation: [0, 0, -42.4] }] }
      ]
    }),
    gimatssi: Object.freeze({
      bones: () => [
        // 비니: 단(넓게 접은 부분)과 몸체. 귀는 비니 위로 나온다
        { name: "beanieCuff", parent: "head", pivot: [0, 13, 0], cubes: [{ origin: [-4.5, 18, -4.5], size: [9, 3, 8], uv: [0, 42] }] },
        { name: "beanieCap", parent: "head", pivot: [0, 13, 0], cubes: [{ origin: [-4, 21, -4], size: [8, 2, 7], uv: [34, 42] }] },
        // 목 뒤로 젖힌 후드
        { name: "hoodBack", parent: "body", pivot: [0, 6, 0], cubes: [{ origin: [-3.5, 8.6, 3], size: [7, 4, 2], uv: [0, 54] }] }
      ]
    })
  });

  // 옷 모델은 기본 토끼에 뼈대를 덧붙인 것이다. 소품 때문에 전체 배율·발 높이·충돌 크기가 달라지지 않도록
  // 맞춤(fit)·크기(size)·범위(bounds)는 기본 토끼의 값을 그대로 쓴다.
  const builtCache = new Map();
  function builtFor(look) {
    const key = look && look.outfit ? look.outfit : "";
    if (builtCache.has(key)) return builtCache.get(key);
    const base = build(rabbit());
    let built = base;
    if (key) {
      if (!Object.prototype.hasOwnProperty.call(OUTFITS, key)) fail("outfit", "모르는 차림새입니다.");
      const geometry = rabbitGeometry();
      geometry["minecraft:geometry"][0].bones.push(...OUTFITS[key].bones());
      built = build(parseGeometry(geometry));
      built.fit = base.fit; built.size = base.size; built.bounds = base.bounds;
    }
    builtCache.set(key, built);
    return built;
  }

  // 면 하나를 EMBLEM_SCALE 배 그림에 칠한다. color(x, y, 칸 폭, 칸 높이)는 면 위 좌표(칸 단위, 바깥에서 봤을 때 왼쪽 위가 0, 0)를 받아
  // 색 [r, g, b] 또는 null(그대로 둔다)을 돌려준다.
  function paintFace(out, width, k, corner, color) {
    const dx = Math.sign(corner.tr[0] - corner.tl[0]) || 1, dy = Math.sign(corner.bl[1] - corner.tl[1]) || 1;
    const w = Math.abs(corner.tr[0] - corner.tl[0]), h = Math.abs(corner.bl[1] - corner.tl[1]);
    for (let fy = 0; fy < h * k; fy++) for (let fx = 0; fx < w * k; fx++) {
      const c = color((fx + 0.5) / k, (fy + 0.5) / k, w, h);
      if (!c) continue;
      const px = dx > 0 ? corner.tl[0] * k + fx : corner.tl[0] * k - 1 - fx, py = dy > 0 ? corner.tl[1] * k + fy : corner.tl[1] * k - 1 - fy;
      const i = (py * width + px) * 4;
      out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
    }
  }

  function dressOutfit(rgba, o) {
    const faces = rabbitNumberFaces(), built = builtFor(o);
    const small = dressRabbit(rgba, { fur: o.fur, furExact: o.furExact, mark: o.mark, eyes: o.eyes, blush: o.blush });
    const k = EMBLEM_SCALE, width = faces.width * k, height = faces.height * k;
    const out = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const from = ((y / k | 0) * faces.width + (x / k | 0)) * 4, to = (y * width + x) * 4;
      out[to] = small[from]; out[to + 1] = small[from + 1]; out[to + 2] = small[from + 2]; out[to + 3] = small[from + 3];
    }
    const box = (name, i) => built.bones.find(b => b.name === name).boxes[i || 0];
    const paint = (name, face, color, i) => paintFace(out, width, k, box(name, i).faces[face], color);
    const fill = c => () => c;
    const fur = hexToRgb(o.fur);
    if (o.outfit === "toryamong") {
      const coat = hexToRgb("#a58d7f"), shade = hexToRgb("#8f786b"), button = hexToRgb("#6f5a4f"), net = hexToRgb("#e5483f");
      const melon = hexToRgb("#4fae45"), stripe = hexToRgb("#1f6b2e");
      // 몸통: 목도리(맨 윗줄) 아래를 덮는다. 앞은 가운데 두 칸을 열어 털이 보이게 하고 앞섶에 단추를 찍는다. 맨 아랫줄은 그늘색
      const side = (x, y) => y < 1 ? null : y >= 7 ? shade : coat;
      paint("body", "nz", (x, y) => {
        if (y < 1 || (x >= 3 && x < 5)) return null;
        if (y >= 7 || (x >= 2.6 && x < 3) || (x >= 5 && x < 5.4)) return shade;
        for (const by of [2.5, 4.5, 6.5]) if (Math.hypot(x - 5.9, y - by) <= 0.3) return button;
        return coat;
      });
      for (const face of ["pz", "px", "nx"]) paint("body", face, side);
      paint("body", "py", fill(coat));
      // 두 팔: 소매 끝 한 칸(맨 아랫줄)은 털색으로 남겨 앞발이 보이게 한다
      for (const arm of ["leftArm", "rightArm"]) {
        for (const face of ["px", "nx", "pz", "nz"]) paint(arm, face, (x, y) => y < 5 ? (y >= 4 ? shade : coat) : null);
        paint(arm, "py", fill(coat));
      }
      // 수박: 껍질 바탕에 줄무늬(세로), 그 위에 성기게 짠 빨간 그물(뒤 색과 50% 섞는다)
      const melonColor = (x, y, w, h, top) => {
        const base = top ? (Math.floor(x) + Math.floor(y)) % 2 ? stripe : melon : Math.floor(x) % 2 ? stripe : melon;
        const lineX = Math.min(x, w - x) < 0.3 || Math.abs(x - w / 2) < 0.2, lineY = Math.min(y, h - y) < 0.3 || Math.abs(y - h / 2) < 0.2;
        return lineX || lineY ? mixRgb(base, net, 0.5) : base;
      };
      for (const face of ["px", "nx", "pz", "nz"]) paint("melonBag", face, (x, y, w, h) => melonColor(x, y, w, h, false));
      paint("melonBag", "py", (x, y, w, h) => melonColor(x, y, w, h, true));
      paint("melonBag", "ny", fill(mixRgb(melon, net, 0.5)));
      // 어깨끈: 겉옷 위를 지나므로 겉옷 색과 50% 섞는다
      const strap = mixRgb(coat, net, 0.5);
      for (const face of THREE_FACES) { const f = box("melonStrap").faces[face]; if (f) paintFace(out, width, k, f, fill(strap)); }
    } else if (o.outfit === "gimatssi") {
      const hood = hexToRgb("#1b1b20"), shade = hexToRgb("#121216"), trim = hexToRgb("#34343c");
      const beanie = hexToRgb("#c4c4ca"), cuff = hexToRgb("#dddde2"), patch = hexToRgb("#1b1b20"), white = hexToRgb("#f2f1f4");
      // 후드티: 몸통과 두 팔(소매 끝 한 칸은 털색). 배에 주머니, 목 앞에 끈 두 줄
      paint("body", "nz", (x, y) => {
        if (y < 1) return null;
        if (y >= 7) return shade;
        if (x >= 1.4 && x < 6.6 && y >= 4.6 && y < 6.8) return trim;
        if (y < 3.3 && ((x >= 3 && x < 3.5) || (x >= 4.5 && x < 5))) return trim;
        return hood;
      });
      for (const face of ["pz", "px", "nx"]) paint("body", face, (x, y) => y < 1 ? null : y >= 7 ? shade : hood);
      paint("body", "py", fill(hood));
      for (const arm of ["leftArm", "rightArm"]) {
        for (const face of ["px", "nx", "pz", "nz"]) paint(arm, face, (x, y) => y < 5 ? (y >= 4 ? shade : hood) : null);
        paint(arm, "py", fill(hood));
      }
      // 젖힌 후드: 겉은 후드티색, 아랫면과 옆은 그늘색
      // 후드티와 같은 색이라 등에 묻히므로 윗면과 뒷면 가장자리에 한 단 밝은 선(주머니·끈 색)을 두른다
      for (const face of THREE_FACES) { const f = box("hoodBack").faces[face]; if (f) paintFace(out, width, k, f, (x, y, w, h) => face === "py" ? trim : face === "pz" ? (Math.min(x, w - x, y, h - y) < 0.35 ? trim : hood) : shade); }
      // 비니: 뒤통수(번호표가 있던 자리)와 옆 뒤쪽을 덮는다. 맨 아랫줄은 그늘
      paint("head", "pz", (x, y) => y < 2 ? null : y >= 6 ? mixRgb(beanie, [0, 0, 0], 0.18) : beanie);
      paint("head", "px", (x, y) => y >= 2 && x < 2 ? (y >= 6 ? mixRgb(beanie, [0, 0, 0], 0.18) : beanie) : null);
      paint("head", "nx", (x, y, w) => y >= 2 && x >= w - 2 ? (y >= 6 ? mixRgb(beanie, [0, 0, 0], 0.18) : beanie) : null);
      for (const face of THREE_FACES) { const f = box("beanieCap").faces[face]; if (f) paintFace(out, width, k, f, fill(beanie)); }
      for (const face of THREE_FACES) { const f = box("beanieCuff").faces[face]; if (f) paintFace(out, width, k, f, fill(cuff)); }
      // 단 정면 한가운데: 검은 사각형 패치에 흰 눈 둘과 네모난 입
      paint("beanieCuff", "nz", (x, y, w, h) => {
        const u = x - w / 2, v = y;
        if (Math.abs(u) > 2.5 || v < 0.3 || v > 2.7) return cuff;
        if (v >= 0.7 && v < 1.45 && ((u >= -2 && u < -1.4) || (u >= 1.4 && u < 2))) return white;
        if (v >= 1.85 && v < 2.35 && u >= -0.7 && u < 0.7) return white;
        return patch;
      });
      // 한쪽 볼의 비스듬한 대일밴드(눈 아래). 밴드는 연한 갈색, 가운데는 거즈
      const band = hexToRgb("#c9844f"), gauze = hexToRgb("#f6d9b4"), ang = -35 * Math.PI / 180;
      paint("head", "nz", (x, y) => {
        const dx = x - 6.1, dy = y - 5.45, along = dx * Math.cos(ang) + dy * Math.sin(ang), across = -dx * Math.sin(ang) + dy * Math.cos(ang);
        if (Math.abs(along) > 1.5 || Math.abs(across) > 0.55) return null;
        return Math.abs(along) < 0.5 ? gauze : band;
      });
    }
    return { rgba: out, width, height };
  }

  // 자바 스킨(64×64 로 맞춘 뒤)을 자바 에디션이 그리는 방식에 맞춘다.
  //  - 기본 층(머리·몸·팔·다리)은 항상 불투명하다. 투명한 칸이 있으면 몸에 구멍이 난다.
  //  - 옛 64×32 스킨은 모자 층에 투명한 칸이 하나도 없으면 모자 층 전체를 투명하게 한다(머리를 불투명한 상자가 덮지 않게).
  function normalizeSkin(rgba, legacy) {
    if (!rgba || rgba.length !== 64 * 64 * 4) fail("skin", "64×64 스킨의 픽셀 수가 맞지 않습니다.");
    const out = new Uint8ClampedArray(rgba);
    const each = (x0, y0, x1, y1, fn) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) fn((y * 64 + x) * 4); };
    if (legacy) {
      let anyClear = false;
      each(32, 0, 64, 16, i => { if (out[i + 3] < 128) anyClear = true; });
      if (!anyClear) each(32, 0, 64, 16, i => { out[i + 3] = 0; });
    }
    for (const [x0, y0, x1, y1] of [[0, 0, 32, 16], [0, 16, 56, 32], [16, 48, 48, 64]]) each(x0, y0, x1, y1, i => { out[i + 3] = 255; });
    return out;
  }

  // 브라우저에서 올린 그림을 캔버스에 다시 그려 픽셀만 남긴다(파일에 섞인 다른 내용은 버린다).
  // 돌려주는 값: { width, height, rgba, dataUrl }. Node 에서는 쓸 수 없다.
  async function sanitizeImage(file, kind) {
    if (typeof document === "undefined" || typeof createImageBitmap !== "function") fail("browser", "그림 정리는 브라우저에서만 할 수 있습니다.");
    // 읽기 전에 크기부터 본다(큰 파일을 통째로 읽지 않는다).
    if (typeof file.size === "number" && file.size > LIMITS.imageBytes) fail("size", "그림 파일이 " + LIMITS.imageBytes / 1024 + "KB를 넘습니다.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const size = checkImage(bytes, kind);
    let bitmap;
    try { bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }), { colorSpaceConversion: "none", premultiplyAlpha: "none" }); } catch (error) { fail("png", "그림을 읽을 수 없습니다."); }
    if (bitmap.width !== size.width || bitmap.height !== size.height) fail("png", "그림 크기를 확인할 수 없습니다.");
    const canvas = document.createElement("canvas");
    canvas.width = size.width; canvas.height = size.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.imageSmoothingEnabled = false;
    context.drawImage(bitmap, 0, 0);
    let pixels = context.getImageData(0, 0, size.width, size.height).data;
    let height = size.height;
    if (kind === "skin") {
      const legacy = size.height === 32;
      if (legacy) pixels = expandLegacySkin(pixels);
      pixels = normalizeSkin(pixels, legacy);
      height = 64;
      canvas.height = 64;
      context.putImageData(new ImageData(pixels, 64, 64), 0, 0);
    }
    return { width: size.width, height, rgba: pixels, dataUrl: canvas.toDataURL("image/png") };
  }

  // 올린 캐릭터 한 벌을 읽는다. 실패하면 CharacterError 를 던지고, 부르는 쪽은 기본 토끼로 바꾼다.
  //   { kind: 'skin', image }            자바 방식. image = { width, height }
  //   { kind: 'model', model, image }    베드락 방식. model = .geo.json 문자열
  function load(upload) {
    if (!upload || (upload.kind !== "skin" && upload.kind !== "model")) fail("format", "캐릭터 형식을 알 수 없습니다.");
    if (upload.kind === "skin") {
      const image = upload.image || {};
      if (!(image.width === 64 && image.height === 64)) fail("skin", "스킨은 64×64로 정리한 뒤에 넘겨야 합니다.");
      return build(humanoid(), { earBand: upload.earBand !== false });
    }
    return build(parseGeometry(upload.model, upload.image));
  }

  return Object.freeze({
    LIMITS, FIT, FUR, MARK, PALETTE, DIGITS, EMBLEMS, EMBLEM_SCALE, SPECIAL_LOOKS, OUTFITS, lookFor, dressLook, builtFor, OUTLINE, ROLE_NAMES, THREE_FACES, CharacterError,
    parseGeometry, humanoidGeometry, rabbitGeometry, humanoid, rabbit, earBand,
    roleOf, faceCorners, build, pose, load,
    MOTION, MOTION_ROLES, STATE_MOTION, CAUSE_POSES, runPose, airPose, settle, createAnimator,
    configureTexture, textureFrom, materials, toThree,
    readPngSize, checkImage, expandLegacySkin, recolorFur, faceTexel, dressRabbit, normalizeSkin, sanitizeImage
  });
});
