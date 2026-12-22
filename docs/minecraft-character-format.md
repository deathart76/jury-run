# 마인크래프트 캐릭터 파일 규격 조사 (베드락 geo.json / 자바 스킨 / three.js r160)

조사일 2026-12-11. 1차 출처만 사용: Microsoft Learn 스키마 문서, Mojang/bedrock-samples 저장소(main), Blockbench 소스(master), three.js r160 소스.
표기: [확인] = 1차 출처에서 직접 확인, [추론] = 확인한 사실로부터의 추론, [2차] = 1차가 아닌 출처, [미확인] = 확인 못함.
원본 내려받은 파일: 스크래치패드 dl/ (bedrock.js, old.js, cube.js, humanoid.custom.geo.json 등).

## 1. 베드락 geometry JSON 최신 형식 (1.12.0 이상)

최상위: `format_version`(문자열), `minecraft:geometry`(배열, 1개 이상), 선택 `debug`(bool).

### 1.1 description
| 필드 | 형 | 의미 |
|---|---|---|
| identifier | string | 엔티티/블록 정의가 이 geometry를 참조하는 이름(`geometry.xxx`) |
| texture_width / texture_height | int, opt | 이 geometry에 묶일 텍스처의 가정 크기(텍셀) |
| visible_bounds_width / height | float, opt | 가시성 경계 상자 크기(모델 공간 단위) |
| visible_bounds_offset | [x,y,z], opt | 엔티티 위치점 기준 경계 상자 오프셋 |
참고: Mojang 샘플 `humanoid.custom.geo.json`(format 1.21.0)은 description에 texture_width/height가 아예 없다(아래 4절). 로더는 없을 때 기본값(64x64 권장)을 둬야 한다 [확인/추론].

### 1.2 bone
description 형제로 `cape`(string, opt)와 `bones`(배열)가 있다.
| 필드 | 형 | 의미(공식 설명 요지) |
|---|---|---|
| name | string | 애니메이션이 참조하는 식별자 |
| parent | string, opt | 상대 기준이 되는 뼈대. 부모가 움직이면 함께 움직임 |
| pivot | [3] | 뼈대가 도는 점(모델 공간) |
| rotation | [3] | 애니메이션 이전 초기 회전, 도(degrees), "x-then-y-then-z order" |
| mirror | bool | 회전 안 된 큐브들의 UV를 x축으로 뒤집고 east/west 면도 뒤집음 |
| inflate | float | 모든 방향으로 가산 확장(모델 공간 단위) |
| debug | bool | 디버그용 |
| render_group_id | int >=0 | 렌더 그룹 |
| cubes | array | 큐브 목록 |
| locators | object | 이름 -> [x,y,z] 또는 {offset, rotation, ignore_inherited_scale} |
| poly_mesh | object | **EXPERIMENTAL** 삼각/사각 메시: normalized_uvs, positions, normals, uvs, polys(인덱스 배열 또는 "tri_list"/"quad_list") |
| texture_meshes | array | **EXPERIMENTAL** 텍스처 텍셀을 상자로 변환: texture, position, local_pivot, rotation, scale |
| binding | molang string | **1.16.0부터**. 부모 스켈레톤의 뼈대 이름(아이템/어태처블용) |
- 1.8.0 스키마에만 있고 신형 문서에 없는 뼈대 필드: `reset`, `neverRender`, `bind_pose_rotation`(2절).
- 1.12.0 문서에는 `binding`이 없고 1.16.0 문서에 추가됨 [확인].

### 1.3 cube
| 필드 | 형 | 의미 |
|---|---|---|
| origin | [3] | 회전 전 큐브의 **최소 모서리**(최소 x/y/z), 모델 공간 |
| size | [3] | origin에서 +방향으로 뻗는 길이 |
| pivot | [3], opt | 큐브 회전 중심. 없으면 상자 중심 기준. **1.12에서는 상하가 뒤집혀 있고 1.14에서 고쳐졌다**(공식 1.12.0 문서 주석) |
| rotation | [3], opt | 도, x-then-y-then-z, pivot 기준 |
| inflate | float, opt | 가산 확장. 뼈대 inflate를 이 큐브에서 덮어씀 |
| mirror | bool, opt | x축 기준 반전(east/west 면 맞바뀜). 뼈대 mirror를 이 큐브에서 덮어씀 |
| uv | [u,v] 또는 객체 | 아래 |

**uv 두 형태**
- 상자 UV: `"uv": [u, v]` — 텍스처 매핑이 시작되는 좌상단.
- 면별 UV: `"uv": {north,south,east,west,up,down}` — 각 면 `{ "uv":[u,v], "uv_size":[w,h], "material_instance":"이름" }`. **빠진 면은 그려지지 않는다.** `uv_size` 생략 시 상자 크기를 사용. 1.21.0(Blockbench가 면 회전이 있으면 이 버전으로 내보냄)에서 `uv_rotation`이 추가됨 [확인: Blockbench 소스; 스키마 문서는 1.21.0 미조회].
- 면 정의(공식): north = x·y 평면, -z 방향을 봄 / south = +z / east = z·y 평면, +x / west = -x / up = x·z, +y / down = -y. north/south/east/west의 uv는 "y가 위일 때 그 면을 바라본 좌상단", up은 "north를 보고 섰을 때 뒤-위-왼쪽 모서리", down은 "뒤-아래-오른쪽 모서리".
- Blockbench는 up/down을 내보낼 때 uv에 uv_size를 더하고 uv_size를 음수로 쓴다(`uv += uv_size; uv_size *= -1`). 가져올 때 역변환. 즉 up/down은 uv_size가 음수인 파일이 정상이다 [확인: bedrock.js 957~971행 부근, 가져오기 740행대].

### 1.4 상자 UV 배치 (cube.js `updateUV`, Blockbench 내부 좌표 기준)
w=size[0], h=size[1], d=size[2], (U,V)=uv. Blockbench 내부 면 이름 기준(내부 X = -파일 X, 3절):
| 면(BB 내부 이름) | 좌상단 | 크기 |
|---|---|---|
| east | (U, V+d) | d x h |
| north | (U+d, V+d) | w x h |
| west | (U+d+w, V+d) | d x h |
| south | (U+2d+w, V+d) | w x h |
| up | (U+d, V) | w x d (u,v 모두 반전 방향으로 읽음: from (U+d+w, V+d), size (-w,-d)) |
| down | (U+d+w, V) | w x d (u 반전: from (U+2d+w, V), size (-w, +d)) |
**파일 좌표 면 이름으로 환산 [추론: BB는 X를 반전하므로 BB east = 파일 west]**:
`[파일 -X(west) 면][north(-Z, 정면)][파일 +X(east) 면][south(+Z, 뒷면)]` 순으로 가로 d,w,d,w, 세로는 V+d부터 h. 위/아래 면은 윗줄 V..V+d에서 up은 U+d, down은 U+d+w. 이는 자바 스킨의 [몸 기준 오른쪽][앞][왼쪽][뒤] 배치와 같다(5절).
**mirror = true**: 모든 면의 u를 반전(from.u += size.u, size.u *= -1)하고 east/west 두 면의 영역을 서로 맞바꾼다 [확인]. 공식 설명도 "east/west 면이 뒤집힘".
**inflate**: UV 계산은 `element.size()`(= to - from, inflate 불포함)로 하므로 **UV 영역 크기는 그대로, 상자 크기만 사방 inflate만큼 커진다** [확인: cube.js 1302행 + bedrock.js 1668행대 정점 계산 `from - inflate / to + inflate`]. Mojang 샘플의 hat(size 8x8x8, inflate 0.5, uv [32,0])이 머리와 같은 8x8x8 영역을 쓰는 것으로도 뒷받침됨 [확인].

출처: https://learn.microsoft.com/en-us/minecraft/creator/reference/content/schemasreference/schemas/minecraftschema_geometry_1.12.0 ,
https://learn.microsoft.com/en-us/minecraft/creator/reference/content/schemasreference/schemas/minecraftschema_geometry_1.16.0 ,
https://raw.githubusercontent.com/JannisX11/blockbench/master/js/outliner/types/cube.js ,
https://raw.githubusercontent.com/JannisX11/blockbench/master/js/formats/bedrock/bedrock.js

## 2. 구형 형식 (1.8.0 / 1.10.0)

최상위: `format_version` + 키 `geometry.이름`(정규식 `geometry.[a-zA-Z0-9_.'-:]+`) 아래에 모델 본문. `minecraft:geometry`/`description`이 없다.
| 구형 | 신형 |
|---|---|
| `texturewidth`, `textureheight` | description.texture_width / texture_height |
| visible_bounds_*가 모델 객체 바로 아래 | description 안 |
| 뼈대 `reset`, `neverRender`, `bind_pose_rotation` | 없음(신형 스키마에 없음) |
| 큐브 필드: origin, size, uv([u,v]만), inflate, mirror | 큐브 pivot/rotation, 면별 uv 객체 추가 |
| locators: 배열만 | 배열 또는 {offset,rotation,...} |
[확인: 1.8.0 스키마]. 구형 큐브에 pivot/rotation이 없음(큐브 회전 불가)은 스키마 필드 목록 기준 [확인].
Blockbench 로더는 `bind_pose_rotation`을 읽지 않는다(old.js에 해당 문자열 없음) [확인].
Blockbench 내보내기:
- **"Bedrock Model"(현재 기본, 신형)**: `format_version = getFormatVersion()` → 기본 **"1.12.0"**; 뼈대 `binding`이 있으면 "1.16.0"; 면별 UV에 회전이 있으면 "1.21.0"; 디스플레이 설정 내보내기가 있으면 "1.21.110" [확인: bedrock.js 1210~1236행].
- **"Bedrock Legacy Model"(코덱 `bedrock_old`, 별도 포맷)**: `format_version: '1.10.0'` + `geometry.이름` + texturewidth/textureheight [확인: old.js 244, 346행]. 사용자가 이 포맷을 고르면 구형이 나온다. 구형 판별 조건(Blockbench 자체 로더): `format_version < 1.12.0` 이거나 최상위 키가 `^geometry\.`.
- 1.8.0을 내보내는 경로는 Blockbench 소스에서 찾지 못함 [미확인]. 스키마상 1.8.0 형식 파일은 존재(Mojang 샘플 `npc.geo.json`이 1.8.0, 키 `geometry.npc`).
로더 권고 [추론]: `minecraft:geometry`가 있으면 신형, 없고 `geometry.`로 시작하는 키가 있으면 구형으로 분기. 한 파일에 geometry 여러 개 가능(배열/여러 키)하므로 identifier 선택 규칙 필요.

출처: https://learn.microsoft.com/en-us/minecraft/creator/reference/content/schemasreference/schemas/minecraftschema_geometry_1.8.0 ,
https://raw.githubusercontent.com/JannisX11/blockbench/master/js/formats/bedrock/bedrock_old.js ,
https://raw.githubusercontent.com/JannisX11/blockbench/master/js/formats/bedrock/bedrock.js ,
https://raw.githubusercontent.com/Mojang/bedrock-samples/main/resource_pack/models/entity/npc.geo.json

## 3. 좌표계와 단위

| 항목 | 내용 |
|---|---|
| 단위 | 1 = 1/16 블록 (픽셀). 사람형 키 32 = 2블록 [확인: 사람형 head 상단 y=32, visible_bounds_height 2]. "모델 공간 단위"라고만 표기, 1/16이라는 명시 문구는 공식 문서에서 직접 못 찾음 [추론] |
| 위쪽 | +Y (발 y=0, 머리 위 y=32) [확인: humanoid.custom] |
| 정면 | north 면 = -Z를 바라봄(공식). 사람형 head의 얼굴 UV([8,8])가 north 면 [확인/추론] |
| 회전 단위/순서 | 도(degrees). 문서: "x-then-y-then-z order". Blockbench 포맷 기본 euler_order = 'ZYX' (three.js 'ZYX' = X 먼저 적용, 즉 행렬 Rz·Ry·Rx) [확인: format.ts 717행; three 쪽 의미는 기억 기반, 미검증] |
| 뼈대 계층 | 자식의 pivot/origin은 **부모 상대가 아니라 모델 공간 절대 좌표**(샘플에서 head pivot [0,24,0], body pivot [0,24,0]처럼 절대값). 부모 회전은 부모 pivot 기준으로 자식(pivot 포함)에 누적 적용 [추론: 샘플 데이터 + 문서 "부모가 움직이면 함께 움직임"] |
| 큐브 회전 | 뼈대 회전과 별개로 큐브 자체 pivot/rotation. pivot 없으면 큐브 중심 |

**Blockbench 변환 (bedrock.js 가져오기 `parseCube`/`parseBone`, 내보내기 `compileCube`/`compileGroup`)** — 파일 → Blockbench 내부(three.js 좌표계와 동일 축):
- 위치 X 반전: 뼈대 pivot[0] *= -1, 큐브 pivot[0] *= -1, locator[0] *= -1.
- 큐브 origin: `from.x = -(origin.x + size.x)`, `to.x = from.x + size.x`(y,z는 그대로 from=origin, to=origin+size). 내보내기는 역: `origin.x = -(from.x + size.x)`.
- 회전: **X, Y 성분은 부호 반전, Z 성분은 그대로** (뼈대, 큐브, locator 모두). `if (axis != 2) rotation[axis] *= -1`.
- 큐브 mirror: 큐브에 mirror가 없으면 뼈대 mirror를 상속(`mirror_uv = group.mirror_uv`). inflate는 `큐브.inflate ?? 뼈대.inflate`.
- texture_meshes: position/local_pivot에도 별도 반전(위치 x, y; local_pivot z).
- 단, Blockbench의 회전 부호 규칙은 "X 반전 거울" 변환과 일치하는 형태(거울 변환 시 X·Y축 회전 성분 부호가 바뀌고 Z는 유지)다 [추론, 수학적으로 일관].
three.js 환원 방법 [추론, 위 Blockbench 규칙을 그대로 옮긴 것]: `x_three = -x_file`, y/z 동일, 회전은 (-rx, -ry, +rz)를 도→라디안, Euler 순서 'ZYX', 정면이 -Z. 이때 정점 감김 방향 문제는 BoxGeometry를 파일 좌표가 아닌 변환 후 좌표로 직접 만들면 발생하지 않는다.
사람형에서 leftArm이 파일 +X(pivot [5,22,0])에 있고 정면이 -Z이므로, 파일 좌표계는 three.js(오른손 좌표계, -Z 정면에서 캐릭터 왼쪽 = -X)와 X 부호가 반대다 [추론: 이것이 위 X 반전의 원인].

출처: https://raw.githubusercontent.com/JannisX11/blockbench/master/js/formats/bedrock/bedrock.js (parseCube ~690행, parseBone ~760행, compileCube ~915행, compileGroup ~990행),
https://raw.githubusercontent.com/JannisX11/blockbench/master/js/io/format.ts

## 4. 베드락 표준 사람형 `geometry.humanoid.custom`

출처 파일(원문 그대로 추출): https://raw.githubusercontent.com/Mojang/bedrock-samples/main/resource_pack/models/entity/humanoid.custom.geo.json
format_version "1.21.0". description: identifier `geometry.humanoid.custom`, visible_bounds_width 1, height 2, offset [0,1,0]. **texture_width/height 없음**(이 저장소 파일 기준). 같은 geometry를 담은 Mojang 버그 첨부(https://bugs.mojang.com/api/issue-attachment-get?attachmentId=574402, format 1.12.0)에는 texture_width 64, texture_height 64가 명시되어 있다 [확인].

뼈대 (이름은 정확한 대소문자):
| name | parent | pivot | cube origin | size | uv | inflate |
|---|---|---|---|---|---|---|
| root | - | [0,0,0] | - | | | |
| waist | root | [0,12,0] | - | | | |
| body | waist | [0,24,0] | [-4,12,-2] | [8,12,4] | [16,16] | |
| head | body | [0,24,0] | [-4,24,-4] | [8,8,8] | [0,0] | |
| hat | head | [0,24,0] | [-4,24,-4] | [8,8,8] | [32,0] | 0.5 |
| jacket | body | [0,24,0] | [-4,12,-2] | [8,12,4] | [16,32] | 0.25 |
| cape | body | [0,24,3] | (큐브 없음) | | | |
| leftArm | body | [5,22,0] | [4,12,-2] | [4,12,4] | [32,48] | |
| leftSleeve | leftArm | [5,22,0] | [4,12,-2] | [4,12,4] | [48,48] | 0.25 |
| leftItem | leftArm | [6,15,1] | (큐브 없음) | | | |
| rightArm | body | [-5,22,0] | [-8,12,-2] | [4,12,4] | [40,16] | |
| rightSleeve | rightArm | [-5,22,0] | [-8,12,-2] | [4,12,4] | [40,32] | 0.25 |
| rightItem | rightArm | [-6,15,1] | (큐브 없음, locator lead_hold [-6,15,1]) | | | |
| leftLeg | root | [1.9,12,0] | [-0.1,0,-2] | [4,12,4] | [16,48] | |
| leftPants | leftLeg | [1.9,12,0] | [-0.1,0,-2] | [4,12,4] | [0,48] | 0.25 |
| rightLeg | root | [-1.9,12,0] | [-3.9,0,-2] | [4,12,4] | [0,16] | |
| rightPants | rightLeg | [-1.9,12,0] | [-3.9,0,-2] | [4,12,4] | [0,32] | 0.25 |
- 모든 큐브는 상자 UV(`uv:[u,v]`), mirror 필드 없음, 뼈대/큐브 rotation 없음.
- 겉옷 층 뼈대: hat, jacket, leftSleeve, rightSleeve, leftPants, rightPants (이름 정확). 오른쪽 겉옷 UV는 팔 [40,32], 다리 [0,32], 왼쪽은 팔 [48,48], 다리 [0,48].

**`geometry.humanoid.customSlim`**: bedrock-samples main 저장소에는 **없다**(트리 전체 검색 및 파일 검사로 확인). 위 Mojang 버그 첨부 파일(format 1.12.0)에 `geometry.humanoid.custom`과 `geometry.humanoid.customSlim`이 같이 들어있어 거기서 추출. [확인] 이 파일 기준 차이는 팔 계열만(+ cape pivot):
| 뼈대 | custom | customSlim |
|---|---|---|
| leftArm pivot / cube origin / size | [5,22,0] / [4,12,-2] / [4,12,4] | [5,**21.5**,0] / [4,**11.5**,-2] / [**3**,12,4] |
| rightArm | [-5,22,0] / [-8,12,-2] / [4,12,4] | [-5,**21.5**,0] / [**-7**,**11.5**,-2] / [**3**,12,4] |
| leftSleeve / rightSleeve | 팔과 같은 값 + inflate 0.25 | 팔과 같은 값(size 3) + inflate 0.25 |
| leftItem / rightItem pivot | [6,15,1] / [-6,15,1] | [6,**14.5**,1] / [-6,**14.5**,1] |
| cape pivot | [0,24,3] | [0,24,**-3**] |
- UV 시작점은 두 모델이 동일(팔 [32,48],[40,16], 소매 [48,48],[40,32]). 슬림 팔은 크기 3이라 상자 UV 폭이 달라지는 영역만 다름(팔 위 d+w+d+w = 4+3+4+3=14 폭).
- 슬림은 팔이 1px 좁고 y가 0.5 낮다(어깨가 살짝 내려감). 다른 뼈대(root/waist/body/head/hat/jacket/legs/pants)는 동일 [확인: JSON diff].
- 슬림 뼈대에 `mirror` 필드는 이 첨부 파일에 없다. "customSlim에 mirror=true가 있어 왼다리 버그가 난다"는 버그 리포트 문구는 검색 요약에서만 확인, 원문은 열리지 않음 [2차/미확인].
참고: wiki.bedrock.dev Player Geometry 페이지는 `geometry.npc.steve`/`geometry.npc.alex` 이름으로 같은 값을 보여주며 format 1.12.0, 64x64 [확인, 같은 슬림 차이표와 일치].

출처: 위 두 URL + https://wiki.bedrock.dev/visuals/player-geometry

## 5. 자바 에디션 스킨 PNG

**공식/1차 확인 한계**: 자바 클라이언트는 비공개 소스라 영역 좌표 표를 공식 문서(minecraft.wiki Skin 문서는 이미지뿐, 좌표 없음)에서 직접 얻지 못했다. 아래 좌표는 Mojang이 공개한 베드락 `humanoid.custom`의 UV(4절)에서 계산한 값이고, 자바 64x64 스킨과 같다고 보는 것은 [추론]이다(Bedrock이 자바 스킨 PNG를 이 geometry에 그대로 입힌다는 널리 알려진 호환성에 근거).

### 5.1 64x64 영역 (w,h,d = 상자 크기, (U,V) = uv, 1.4절 배치 적용)
상자 전체 점유 영역 = 가로 2d+2w, 세로 d+h, 좌상단 (U,V). 각 면은 1.4절 표.
| 부위 | 상자(w,h,d) | (U,V) | 점유 영역 (x0,y0)-(x1,y1) |
|---|---|---|---|
| 머리 | 8,8,8 | 0,0 | (0,0)-(32,16) |
| hat | 8,8,8 | 32,0 | (32,0)-(64,16) |
| 몸통 | 8,12,4 | 16,16 | (16,16)-(40,32) |
| jacket | 8,12,4 | 16,32 | (16,32)-(40,48) |
| 오른다리 | 4,12,4 | 0,16 | (0,16)-(16,32) |
| rightPants | 4,12,4 | 0,32 | (0,32)-(16,48) |
| 오른팔 | 4,12,4 | 40,16 | (40,16)-(56,32) |
| rightSleeve | 4,12,4 | 40,32 | (40,32)-(56,48) |
| 왼다리 | 4,12,4 | 16,48 | (16,48)-(32,64) |
| leftPants | 4,12,4 | 0,48 | (0,48)-(16,64) |
| 왼팔 | 4,12,4 | 32,48 | (32,48)-(48,64) |
| leftSleeve | 4,12,4 | 48,48 | (48,48)-(64,64) |
몸 기준 면 순서는 가로로 [오른쪽 면][앞][왼쪽 면][뒤]: 예) 머리 앞 (8,8)-(16,16), 뒤 (24,8)-(32,16), 위 (8,0)-(16,8), 아래 (16,0)-(24,8).
슬림(3px 팔): 상자 UV 시작점은 같고 w=3이라 팔 영역이 가로 14. 팔 상자 영역이 줄어들 뿐 사각형 위치는 이동하지 않는다 [확인: customSlim UV 동일 + 2차 자료 "rectangles do not move"].
2차 참고: minecraft.wiki Skin — 겉 레이어가 안쪽보다 몸·팔·다리 0.5px, 머리 1px 크다(Mojang 샘플: inflate 0.25 = 사방 0.25씩이므로 총 0.5px, hat inflate 0.5 = 총 1px, 일치) [확인].

### 5.2 구형 64x32
- 64x32는 머리·몸통·오른팔·오른다리뿐이고 왼팔/왼다리 영역이 없으며, 1.8(64x64 도입) 이후 클라이언트는 오른쪽 팔다리를 **좌우 반전해 왼쪽 영역(오른팔 (40,16)->왼팔 (32,48), 오른다리 (0,16)->왼다리 (16,48))으로 복사**한다 [2차: 스킨 변환기/가이드 다수; 클라이언트 소스는 미확인].
- 64x32의 겉옷 층은 hat(머리 (32,0))만 있다는 서술 [미확인 — 1차 확인 못함, 일반적 지식으로는 맞지만 근거를 못 찾음]. 변환 도구 한 곳은 변환 시 팔·다리 겉옷 영역도 만든다고 서술(2차).
- 로더 권고 [추론]: 높이 32면 64x64 캔버스를 만들어 위 복사(반전)를 수행하고 몸통/겉옷 층은 hat 외에는 비운다.
- 슬림 판별: 사용자가 모델 종류(classic/slim)를 직접 고르게 하는 것이 공식 흐름(minecraft.wiki: 베드락은 임포트 시 선택, 자바는 프로필 설정). 파일에서 자동 판별하는 방법은 비공식 [2차].

### 5.3 자바 스킨 PNG를 베드락 `geometry.humanoid.custom`에 입힐 수 있는가
4절의 UV(머리 0,0 / hat 32,0 / 몸통 16,16 / jacket 16,32 / 오른팔 40,16 / 소매 40,32 / 오른다리 0,16 / 바지 0,32 / 왼팔 32,48 / 소매 48,48 / 왼다리 16,48 / 바지 0,48)가 5.1절의 자바 64x64 배치와 **일치**한다 [확인: 두 표가 같은 값, 단 자바 쪽은 위 한계로 [추론]]. 따라서 64x64 자바 스킨 PNG는 변환 없이 `humanoid.custom`(classic)/`customSlim`(slim)에 그대로 입힐 수 있다 [추론, 널리 알려진 호환]. 단 자바의 "고정 바닥" 컨텍스트(회전·그림자)는 모델 자체와 무관.

출처: https://raw.githubusercontent.com/Mojang/bedrock-samples/main/resource_pack/models/entity/humanoid.custom.geo.json ,
https://minecraft.wiki/w/Skin , 
https://bugs-legacy.mojang.com/browse/MC-235547 (2차 요약), https://github.com/Frysuni/minecraft-skin-converter (2차)

## 6. 바닐라 토끼

bedrock-samples 현재 파일 두 종(client_entity `rabbit.entity.json`은 geometry.rabbit.v2 / baby 참조):
- **`geometry.rabbit.v2`** (rabbit.v2.geo.json, format 1.12.0, 64x64, 현재 성체용): 뼈대 `body`, `tail`(parent body), `head`(parent body), `left_ear`, `right_ear`(parent head), `frontlegs`(parent body, 큐브 없음), `rightFrontLeg`, `leftFrontLeg`(parent frontlegs), `backlegs`(parent 없음, 큐브 없음), `rightBackLeg`, `leftBackLeg`(parent backlegs). 표기가 섞여 있음: 귀는 snake_case(left_ear), 다리는 camelCase(rightFrontLeg), 그룹은 소문자(frontlegs/backlegs). 큐브 개별 pivot/rotation 사용(뒷다리).
  - 세부: body pivot [0,1,4] rotation [-22.5,0,0] cube origin [-4,1,-5] size [8,6,10] uv [0,0]; head pivot [0,6.29289,-4.12132] rotation [22.5,0,0] size [5,5,5] uv [0,16]; tail size [4,4,4] uv [20,16]; 귀 size [2,5,1] uv left [32,0] right [26,0].
- **`geometry.rabbit.v1.8`** (rabbit.geo.json, format 1.21.0로 재저장, 64x32): 뼈대 `body`, `rearFootLeft`, `rearFootRight`, `haunchLeft`, `haunchRight`, `frontLegLeft`, `frontLegRight`, `head`, `earRight`, `earLeft`, `tail`, `nose` (모두 camelCase, 전부 parent body, mirror true).
- 샘플 폴더에 `rabbit_v1.0.geo.json`, `baby_rabbit.geo.json`도 있음(뼈대 목록 미추출).
- 참고: rabbit.entity.json(format_version 1.8.0)이 default를 `geometry.rabbit.v2`, baby를 `geometry.rabbit.baby`로 지정 [확인].
출처: https://raw.githubusercontent.com/Mojang/bedrock-samples/main/resource_pack/models/entity/rabbit.v2.geo.json ,
https://raw.githubusercontent.com/Mojang/bedrock-samples/main/resource_pack/models/entity/rabbit.geo.json ,
https://raw.githubusercontent.com/Mojang/bedrock-samples/main/resource_pack/entity/rabbit.entity.json

## 7. three.js r160 참고

- **BoxGeometry 면 순서(r160 소스 확인)**: group/materialIndex 0..5 = **px(+X), nx(-X), py(+Y), ny(-Y), pz(+Z), nz(-Z)**. 면마다 4정점(2x2), 정점 순서는 `buildPlane` 루프(iy 바깥, ix 안쪽, iy=0이 윗줄 v=1) → 면당 UV는 (0,1),(1,1),(0,0),(1,0) 순. 속성 `uv`는 Float32BufferAttribute(2)로 24정점 순서대로 들어 있으며 직접 덮어쓸 수 있다. 면 시작 인덱스 = materialIndex*4 정점.
- 베드락 상자 UV를 입히는 일반 절차 [추론]: BoxGeometry(w,h,d) 생성(세그먼트 1) → 면 6개 각각 1.4절의 사각형(텍셀)을 u/W, 1-v/H로 정규화해 4정점 UV 덮어쓰기(three의 v축은 아래→위, 텍스처 좌상단 원점과 반대이므로 v' = 1 - v/H) → 파일 X를 반전해 three로 옮기면 파일 east(+X) 면은 three의 nx(-X) 면, 파일 west(-X) 면은 px(+X) 면이 된다. 따라서 px에는 U 영역(west, u=U), nx에는 U+d+w 영역(east)을 배정(1.4절 환산 [추론]) → mirror이면 해당 면의 u 쌍 교환, east/west 영역 교환.
- **픽셀 아트 필터**(r160 Texture.js + context7 문서 확인): `texture.magFilter = THREE.NearestFilter; texture.minFilter = THREE.NearestFilter; texture.colorSpace = THREE.SRGBColorSpace;`. 기본값은 minFilter LinearMipmapLinear, generateMipmaps true, colorSpace NoColorSpace(색 텍스처는 SRGBColorSpace를 명시해야 함). minFilter를 NearestFilter(밉맵 미사용 필터)로 두면 generateMipmaps는 false로 끄는 것이 맞다 [추론: 밉맵을 만들어도 쓰지 않으므로 낭비; three가 강제하지는 않음, 미검증]. `SRGBColorSpace`는 r152 이후 존재하므로 r160 OK.
- 알파: 겉옷/hat 층이 투명 픽셀을 쓰므로 해당 재질에 `transparent: true` 또는 `alphaTest`가 필요 [일반 문서: MeshLambertMaterial map 설명].
- flipY: 기본 true. ImageBitmap으로 텍스처를 만들면 WebGLRenderer에서는 flipY가 **무효**이므로 비트맵 생성 시점에 뒤집어야 한다(context7 현행 문서, r160에서 동일한지는 미검증).
출처: https://raw.githubusercontent.com/mrdoob/three.js/r160/src/geometries/BoxGeometry.js ,
https://raw.githubusercontent.com/mrdoob/three.js/r160/src/textures/Texture.js , context7 /mrdoob/three.js

## 미확인 목록
1. 자바 클라이언트의 64x32 스킨 변환 정확한 규칙(좌우 반전 복사, 겉옷 층은 hat만) — 1차(공식) 출처 없음, 2차 요약뿐.
2. 자바 64x64 스킨 영역 좌표의 공식 표 — Mojang 공식 문서에 좌표 표 없음. 베드락 UV로 대체([추론]).
3. 파일에서 슬림 자동 판별 공식 규칙 — 공식 문서 없음.
4. `geometry.humanoid.customSlim`의 left-leg mirror 관련 버그 리포트 원문(MCPE-50258 페이지 응답 없음).
5. Blockbench가 format_version "1.8.0"을 내보내는 경로 — 코드에서 못 찾음.
6. 1.21.0 geometry 스키마 공식 문서(uv_rotation 상세) 미조회. 1.14 이후 cube pivot 상하 수정의 정확한 의미(공식 문서는 한 줄 주석뿐).
7. "1 = 1/16 블록" 문구 자체의 공식 문서 인용.
8. 부모-자식 변환 누적의 공식 서술(문서는 "부모가 움직이면 함께 움직임" 수준), three.js Euler 'ZYX'의 행렬 순서 의미(기억 기반), ImageBitmap flipY의 r160 동작.
9. poly_mesh / texture_meshes 상세 동작(실험 기능, 로더에서 무시 가능한지 여부).
10. 베드락 rabbit_v1.0, baby_rabbit 뼈대 목록 미추출.

## 출처 간 불일치 목록
1. `humanoid.custom.geo.json`: bedrock-samples main은 format 1.21.0 + texture_width/height 없음, Mojang 버그 첨부 사본은 1.12.0 + texture 64x64 명시. (같은 뼈대 값, 메타만 다름)
2. 큐브 pivot: 1.12.0 문서는 "상하가 뒤집혀 있고 1.14에서 수정", 1.16.0 문서는 해당 주석 삭제. 1.12.0으로 선언된 파일의 큐브 pivot 해석이 Blockbench(수정 후 기준으로 단일 처리)와 다를 수 있음.
3. Blockbench 현재 신형 내보내기 기본 버전 1.12.0 vs bedrock-samples 최신 파일은 1.21.0: 둘 다 신형 파서로 처리 가능해야 함.
4. wiki.bedrock.dev는 `geometry.npc.steve/alex`, Mojang 첨부/바닐라는 `geometry.humanoid.custom/customSlim` — 같은 값의 다른 이름.
5. minecraft.wiki가 슬림 폭을 14로 적음(스키마상 4+3+4+3=14가 맞음은 상자 UV 점유 폭 기준이며, 몸 폭 16-2=14와 다르게 읽힐 수 있음). 위키 본문에는 "아마 오타" 해석 여지.
