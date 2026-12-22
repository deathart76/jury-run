// 캐릭터 에셋 생성. 외부 그림 파일 없이 모델과 스킨을 스크립트로 만든다.
// 실행: node tools/gen-assets/character.mjs
import { createRequire } from "node:module";
import { deflateSync, crc32 } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const require = createRequire(import.meta.url);
const Character = require("../../dash/character.js");
const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(here, "../../assets/characters");
mkdirSync(outDir, { recursive: true });

// RGBA 픽셀을 PNG 바이트로 만든다(8비트, 필터 없음).
export function encodePng(width, height, rgba) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

function canvas(width, height) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const set = (x, y, c) => {
    if (x < 0 || y < 0 || x >= width || y >= height) throw Error("그림 밖을 칠했습니다: " + x + "," + y);
    const i = (y * width + x) * 4;
    rgba[i] = c[0]; rgba[i + 1] = c[1]; rgba[i + 2] = c[2]; rgba[i + 3] = 255;
  };
  return { width, height, rgba, set };
}

// 면 하나를 칠하는 도구. (x, y) 는 그 면을 바깥에서 봤을 때 왼쪽 위에서 센 칸이다.
function facePainter(cv, corner) {
  const w = Math.abs(corner.tr[0] - corner.tl[0]), h = Math.abs(corner.bl[1] - corner.tl[1]);
  const dx = Math.sign(corner.tr[0] - corner.tl[0]) || 1, dy = Math.sign(corner.bl[1] - corner.tl[1]) || 1;
  const x0 = dx > 0 ? corner.tl[0] : corner.tl[0] - 1, y0 = dy > 0 ? corner.tl[1] : corner.tl[1] - 1;
  const dot = (x, y, c) => cv.set(x0 + dx * x, y0 + dy * y, c);
  return {
    w, h, dot,
    fill(c) { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) dot(x, y, c); },
    rect(x, y, rw, rh, c) { for (let j = 0; j < rh; j++) for (let i = 0; i < rw; i++) dot(x + i, y + j, c); }
  };
}

const { FUR, MARK } = Character;
const PINK = [255, 176, 196], NOSE = [244, 133, 165], EYE = [58, 44, 52], BLUSH = [255, 205, 212], WHITE = [255, 255, 255];

// 기본 토끼 스킨. 털색 자리는 FUR 의 세 색으로만, 표식 자리(목도리·귀 끝)는 MARK 의 두 색으로만 칠한다(게임이 바꿔 칠하는 자리).
function paintRabbit() {
  const built = Character.build(Character.rabbit());
  const cv = canvas(built.textureWidth, built.textureHeight);
  for (const bone of built.bones) {
    for (const box of bone.boxes) {
      const face = name => facePainter(cv, box.faces[name]);
      const front = face("nz"), back = face("pz"), right = face("px"), left = face("nx"), top = face("py"), bottom = face("ny");
      for (const f of [front, right, left]) f.fill(FUR.base);
      back.fill(FUR.shade); bottom.fill(FUR.shade); top.fill(FUR.light);
      if (bone.name === "head") {
        front.rect(1, 2, 1, 2, EYE); front.rect(6, 2, 1, 2, EYE);
        front.dot(1, 2, WHITE); front.dot(6, 2, WHITE);
        front.rect(3, 4, 2, 1, NOSE);
        front.rect(0, 4, 2, 1, BLUSH); front.rect(6, 4, 2, 1, BLUSH);
        front.rect(2, 5, 4, 2, FUR.light);
      } else if (bone.name === "body") {
        front.rect(2, 1, 4, 6, FUR.light);
        // 목도리: 몸통 맨 윗줄을 한 바퀴 두른다. 게임이 참가자의 표식색으로 바꿔 칠하는 자리다.
        for (const f of [front, right, left]) f.rect(0, 0, f.w, 1, MARK.main);
        back.rect(0, 0, back.w, 1, MARK.shade);
      } else if (bone.name === "leftEar" || bone.name === "rightEar") {
        front.rect(0, 1, 2, 5, PINK);
        // 귀 끝도 표식색이다(뒤에서 보면 등번호와 함께 보인다).
        top.fill(MARK.main);
        for (const f of [front, back, right, left]) f.rect(0, 0, f.w, 1, MARK.main);
      } else if (bone.name === "tail") {
        for (const f of [front, back, right, left, top, bottom]) f.fill(WHITE);
      } else if (bone.name === "leftArm" || bone.name === "rightArm") {
        for (const f of [front, back, right, left]) f.rect(0, f.h - 1, f.w, 1, FUR.light);
      } else if (bone.name === "leftLeg" || bone.name === "rightLeg") {
        front.rect(0, front.h - 2, front.w, 2, FUR.light);
        bottom.rect(1, 1, 1, 1, PINK); bottom.rect(1, 3, 1, 1, PINK);
      }
    }
  }
  return cv;
}

// 스킨 틀: 면마다 다른 색으로 칠해, 어느 칸이 몸의 어디인지 보여 준다.
function paintTemplate(model, earBand) {
  const built = Character.build(model, { earBand });
  const cv = canvas(built.textureWidth, built.textureHeight);
  const tone = { nz: [244, 143, 143], pz: [143, 170, 244], px: [150, 214, 160], nx: [240, 214, 130], py: [245, 245, 245], ny: [160, 160, 170] };
  built.bones.forEach((bone, n) => {
    for (const box of bone.boxes) {
      if (!box.faces) continue;
      for (const name of Character.THREE_FACES) {
        const f = facePainter(cv, box.faces[name]);
        const k = 1 - (n % 4) * 0.07;
        const c = tone[name].map(x => Math.round(x * k));
        f.fill(c);
        // 테두리 한 줄을 어둡게 해서 면의 경계가 보이게 한다.
        const edge = c.map(x => Math.round(x * 0.72));
        for (let x = 0; x < f.w; x++) { f.dot(x, 0, edge); f.dot(x, f.h - 1, edge); }
        for (let y = 0; y < f.h; y++) { f.dot(0, y, edge); f.dot(f.w - 1, y, edge); }
      }
    }
  });
  return cv;
}

const files = {};
const save = (name, data) => { writeFileSync(resolve(outDir, name), data); files[name] = data.length; };

save("rabbit.geo.json", Buffer.from(JSON.stringify(Character.rabbitGeometry(), null, 2) + "\n"));
save("humanoid.geo.json", Buffer.from(JSON.stringify(Character.humanoidGeometry(), null, 2) + "\n"));
const rabbit = paintRabbit();
save("rabbit.png", encodePng(rabbit.width, rabbit.height, rabbit.rgba));
const rabbitGuide = paintTemplate(Character.rabbit(), false);
save("rabbit-template.png", encodePng(rabbitGuide.width, rabbitGuide.height, rabbitGuide.rgba));
const humanGuide = paintTemplate(Character.humanoid(), false);
save("humanoid-template.png", encodePng(humanGuide.width, humanGuide.height, humanGuide.rgba));

let total = 0;
for (const [name, bytes] of Object.entries(files)) { total += bytes; console.log(name.padEnd(24) + String(bytes).padStart(7) + " 바이트"); }
console.log("합계".padEnd(24) + String(total).padStart(7) + " 바이트");
