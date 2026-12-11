# 개발 메모

## 구조 원칙
- `app/src/engine/*` 는 DOM을 모릅니다. Node와 브라우저(Worker 포함)에서 그대로 실행됩니다.
- 엔진은 한국어 라벨 문자열을 안정적인 식별자로 사용합니다 (예: `"Matter 구독 ID"`). 영어 표시는 `app/src/i18n.js` 가 담당합니다. 라벨 문자열을 바꾸면 그 라벨을 비교하는 연결 로직도 함께 확인해야 합니다.
- 파일 읽기(gzip 해제·SHA-256·디코딩·파싱)는 `app/src/worker.js` 에서 수행하고 이벤트 객체를 메인 스레드로 넘깁니다. Worker를 만들 수 없으면 `ui/store.js` 가 메인 스레드에서 같은 처리를 합니다.
- 분석(`buildExecutionRecords`, `analyzeCommunications`, 음성·시뮬레이션)은 메인 스레드에서 수행합니다. Fresh 수집본(107파일, 55만 레코드) 기준 Node에서 파싱 4.3초, 분석 약 1.2초입니다.
- 서버 측 로직이 없습니다. 2026-12-11에 로그인·계정 기능(`server/`)을 제거하고 정적 사이트로 바꿨습니다. `tools/serve.py` 는 개발·로컬 실행용 정적 파일 서버일 뿐입니다.

## 검증 기준값 (Fresh_Hub_ADB/private/lg_rw/user/log)
| 항목 | 값 |
|---|---:|
| 파싱한 원문 레코드 | 549,085 |
| 시간순 분석 포함 | 547,790 |
| 날짜 미확정 | 1,295 |
| 통신 기록 | 3,545 |
| 통신 기기 미확인 | 115 |

`node --max-old-space-size=4096 tests/verify-hub-capture.mjs <폴더>` 로 다시 확인할 수 있습니다.

## 소스 작성 시 주의
- 정규식에 ESC(0x1b)나 BOM(U+FEFF)이 필요한 경우 유니코드 이스케이프 표기(백슬래시 u 001b, 백슬래시 u FEFF)로 적습니다. `python tools/normalize_escapes.py app/src` 가 소스에 섞인 리터럴 제어 문자를 이스케이프 표기로 바꿉니다.
- `index.html` 의 자원 경로는 모두 상대 경로(`assets/...`, `src/...`)입니다. GitHub Pages 는 `/<저장소>/` 하위 경로에 사이트를 올리므로 `/assets/...` 같은 절대 경로를 쓰면 안 됩니다.
- CSP 는 `index.html` 의 `<meta http-equiv="Content-Security-Policy">` 로 적용합니다 (`script-src 'self'`, `style-src 'self'`). 인라인 스크립트와 `style=""` 속성은 동작하지 않으니 스타일은 클래스로, 크기 조절은 CSSOM(`el.style.width = …`)으로 처리합니다. 단일 파일 빌드는 CSS·JS 를 인라인해야 하므로 `build_standalone.py` 가 이 메타 태그를 제거합니다.
- `#launch-notice` 는 모듈 스크립트가 실행되지 않을 때(파일을 직접 연 경우)만 보이도록 CSS 애니메이션으로 1.5초 뒤에 나타나고, `ui/app.js` 가 시작되면 숨깁니다.
- 현장 배치는 `localStorage` 키 `thinq-scene-layouts:v1` 하나에 저장됩니다.

## 디자인 (app/assets/css/app.css)
- 파란 계열 팔레트(`--blue #3e68d2`, 연한 바탕 `--ground`, 카드 테두리 `--line`)입니다.
- 탭 버튼에는 인라인 SVG 아이콘(`.tab-icon`)이 있습니다. 620px 이하에서는 아이콘을 숨깁니다. 그 외 화면 요소는 처음 제작한 디자인 그대로입니다.
- 헤더는 집 모양 아이콘(`.app-avatar`)과 도구 이름(`.app-title`), 한 줄 설명(`.app-caption`)으로 구성됩니다. 로그인 시절의 인사말·내 정보·로그아웃 자리입니다.
- 2026-12-11 포렌식 도구 관례(EnCase 3분할, CIFT 기기 정보)에서 세 가지를 반영했습니다. 스케치 전체는 `docs/ui-sketch/index.html`.
  - 증거 소스 트리: `ui/sources.js` `sourceTree()`가 상대 경로의 폴더 구조로 파일을 묶고(`details.source-dir-node`), 파일별 레코드 수와 SHA-256(`.source-hash`, 실제 파일만)을 표시합니다.
  - 기록 테이블: `ui/table.js` `recordTable()`을 실행 기록·통신 기록 목록이 공유합니다. 열은 # · 시각(KST, 아래 줄 UTC) · 기기 · 식별자 · 이벤트 · 방식/프로토콜 · 상태/유형 · 출처 파일(기본 이름, 전체 경로는 title) · 행. 실행 기록의 식별자는 엔진이 `record.identifiers`(요청 ID·세션 ID 참조)로 넘깁니다.
  - 기기 식별 정보 패널: `ui/identity.js`가 `buildCommunicationSummaries()` 결과를 기기별로 정리합니다(식별자·주소, 건수, 최초 관측 파일·행). 테이블 행을 선택하면 `setIdentityDevice()`로 패널이 그 기기를 따라가고, 식별자를 누르면 통신 기록 드릴다운(`openCommunicationScope`)으로 이동합니다. 탭 줄(`.workspace-nav`)은 가운데 패널과 오른쪽 패널 위를 가로지르도록 `.workspace` 그리드의 2~3열에 걸칩니다.

## 워크스테이션 화면 (docs/ui-sketch)
- `tools/build_workstation.py` 가 `app/index.html` 에서 실행 기록·타임라인·통신·음성·현장·원문 패널을 id 그대로 떼어 와 워크스테이션 셸(`SHELL` 템플릿)에 끼웁니다. 그래서 `ui/*.js` 모듈을 수정 없이 공유하고, `workstation.js` 는 `app.js` 를 import 해 부팅한 뒤 셸 기능(증거물 바, 케이스 입력, 북마크, CSV, Hex 덤프, 상태 표시줄)만 덧붙입니다.
- 허브 음성기록·현장 시뮬레이션 패널은 `ws-skin` 클래스를 붙이지 않아 `app.css` 원래 디자인이 유지됩니다. 나머지 패널은 `ws-skin` 아래 `workstation.css` 로 다시 입힙니다.
- 통신 화면의 기기별 요약 카드는 숨기고(`.ws-skin .communication-summary`), 패널이 열리면 `#communication-show-all` 을 자동으로 눌러 표를 바로 보여 줍니다.
- Hex 덤프는 근거 로그의 원문 패널(`.evidence-raw-panel`)이 열릴 때 MutationObserver 로 붙입니다. 파일 SHA-256 은 `state.sources` 의 digest 를 출처 줄에 덧붙입니다.
- 서버는 프로젝트 루트를 열어야 합니다(`python tools/serve.py --app . --port 8791`). 상대 경로 `../../app/...` 로 공용 자원을 참조하기 때문입니다.

## 배포
- `.github/workflows/pages.yml`: `main` push → `node tests/check-engine.mjs` → `app/` + `ThinQ_ON_standalone.html` 을 `_site/` 로 모아 GitHub Pages 에 게시. 저장소 Settings → Pages → Source 를 "GitHub Actions" 로 한 번 설정해야 합니다.
- 로컬 개발: `python -B tools/serve.py --port 8790` (8765 는 이전 초안 서버가 점유할 수 있음). HTML/CSS/JS 수정은 새로고침만으로 반영됩니다.
- 단일 파일: `python tools/build_standalone.py` → `dist/ThinQ_ON_standalone.html` (`dist/` 는 git 에서 제외).

## 프로토타입과의 차이
- 단일 11,000행 HTML을 엔진·UI 모듈로 분리했습니다. 글꼴·이미지를 base64 인라인에서 파일로 분리해 첫 로드가 가벼워졌습니다.
- 인라인 스크립트를 없애 CSP `script-src 'self'` 를 적용했습니다.
- 폴더 드래그 앤 드롭을 지원합니다 (`webkitGetAsEntry`).
- 진행률 표시줄을 추가했습니다.
- 로그인·회원가입·계정 관리는 제거했습니다 (정적 호스팅 배포를 위해).
