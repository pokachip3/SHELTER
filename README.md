# ThinQ ON 로그 분석 도구 (v2)

허브에서 수집한 로그 폴더를 선택하면 **실행 기록, 제어 타임라인, 기기별 통신 기록, 허브 음성기록, 현장 시뮬레이션, 원본 로그 탐색**을 브라우저에서 바로 볼 수 있는 조사관용 분석 사이트입니다. 로그는 어디에도 전송되지 않고 브라우저 안에서만 읽습니다. 모든 결과에는 출처 파일과 원문 줄 번호가 붙습니다.

- 기준 문서: `ThinQ_ON_로그_분석_도구_정리.md` (2026-12-11) 의 로직을 그대로 반영했습니다.
- 검증: `Fresh_Hub_ADB` 수집본 107개 파일에서 원문 레코드 549,085 / 시간순 분석 547,790 / 날짜 미확정 1,295 / 통신 기록 3,545 / 통신 기기 미확인 115 로 문서의 수치와 일치합니다.
- 정적 사이트입니다. 로그인·계정 기능과 서버 측 처리가 없으므로 GitHub Pages 같은 정적 호스팅에 그대로 올라갑니다.

## 사용 방법

세 가지 방법 중 하나로 엽니다. 어느 쪽이든 로그는 PC 안에서만 처리됩니다.

| 방법 | 주소 · 파일 | 비고 |
|---|---|---|
| GitHub Pages | `https://<계정>.github.io/<저장소>/` | `main` 에 push 하면 자동 배포 (아래 "배포" 참고) |
| 로컬 실행 | `ThinQ_ON_실행.cmd` → `http://127.0.0.1:8765/` | Python 3.11 이상 필요. 표준 라이브러리만 사용 |
| 단일 파일 | `ThinQ_ON_standalone.html` | 서버 없이 더블클릭으로 실행. Pages 사이트 루트에서 내려받거나 `python tools/build_standalone.py` 로 생성 |

- 요구 사항: Chrome 또는 Edge 최신 버전.
- `app/index.html` 을 파일로 직접 열면 ES 모듈을 불러올 수 없어 안내 문구만 표시됩니다. 서버 방식이나 단일 파일을 사용하세요.
- 로컬 실행 옵션: `python -B tools\serve.py --port 8765 --host 127.0.0.1 --open-browser`. `--host 0.0.0.0` 은 같은 네트워크의 다른 PC에서 접속할 때 씁니다 (HTTP 평문이므로 신뢰할 수 있는 망에서만).
- 단일 파일은 Web Worker 를 쓸 수 없어 파싱이 메인 스레드에서 실행되며, 큰 수집본은 읽는 동안 화면이 잠시 멈출 수 있습니다.
- 현장 배치는 브라우저 `localStorage` 에 (사이트 주소별로) 저장되며 JSON 으로 내보내거나 불러올 수 있습니다.

## 배포 (GitHub Pages)

`.github/workflows/pages.yml` 이 `main` 브랜치에 push 될 때마다 다음을 수행합니다.

1. `node tests/check-engine.mjs` 로 엔진 회귀 검사
2. `app/` 전체와 `tools/build_standalone.py` 로 만든 `ThinQ_ON_standalone.html` 을 한 폴더로 모음
3. GitHub Pages 에 게시

처음 한 번만 저장소에서 **Settings → Pages → Build and deployment → Source** 를 **GitHub Actions** 로 바꿔 주면 됩니다. 이후에는 push 만 하면 1~2분 안에 반영되고, 진행 상황은 저장소의 Actions 탭에서 볼 수 있습니다.

## 워크스테이션 화면 (검토용)

같은 분석 엔진과 화면 모듈 위에 EnCase 식 3분할 셸(증거물 바 · 소스 트리와 기기 레지스트리 · 기록 표 · 기기 식별 정보 · 원문/Hex)을 얹은 화면입니다. 허브 음성기록과 현장 시뮬레이션은 기존 디자인을 그대로 씁니다. 배포 사이트에는 포함되지 않습니다.

```
python tools/serve.py --app . --port 8791
```

접속: `http://127.0.0.1:8791/docs/ui-sketch/`. `app/index.html` 을 고친 뒤에는 `python tools/build_workstation.py` 로 다시 조립합니다.

## 폴더 구성

| 경로 | 역할 |
|---|---|
| `app/index.html` | 분석 화면 골격 (인라인 스크립트 없음, `<meta>` CSP `script-src 'self'`) |
| `app/assets/css/app.css` | 화면 스타일 |
| `app/assets/fonts/`, `app/assets/img/` | Pretendard Variable 글꼴, 기기 이미지 스프라이트, 파비콘 |
| `app/src/engine/` | 순수 분석 엔진 (DOM 의존 없음). 파서·시간 해석·실행/통신/음성/시뮬레이션 판정 |
| `app/src/worker.js` | 파일 해제·해시·디코딩·파싱을 Web Worker에서 수행 |
| `app/src/i18n.js` | 한국어/영어 표시 사전 |
| `app/src/ui/` | 화면 모듈 (상태 저장소, 사이드바 증거 소스 트리, 기록 테이블, 기기 식별 정보 패널, 각 탭) |
| `tools/serve.py` | 로컬 정적 서버 (`ThinQ_ON_실행.cmd` 가 실행) |
| `tools/build_standalone.py` | 단일 파일 빌드 (`dist/ThinQ_ON_standalone.html`) |
| `tools/normalize_escapes.py` | 소스의 제어 문자를 이스케이프로 정규화 |
| `tests/check-engine.mjs` | 엔진 회귀 검사 (`node tests/check-engine.mjs`) |
| `tests/verify-hub-capture.mjs` | 실제 수집 폴더를 엔진으로 읽어 집계 출력 (`node tests/verify-hub-capture.mjs <로그 폴더>`) |
| `.github/workflows/pages.yml` | 검사 + GitHub Pages 배포 |
| `docs/DEV_NOTES.md` | 개발 메모 |
| `docs/ui-sketch/index.html` | 포렌식 워크스테이션 화면 (검토용, 배포 제외). `tools/build_workstation.py` 가 `app/index.html` 에서 조립 |
| `docs/ui-sketch/workstation.css`, `workstation.js` | 워크스테이션 셸 스타일과 기능 (증거물 바, 북마크, CSV, Hex) |
| `docs/ui-sketch/mockup.html` | 워크스테이션 정적 스케치 (예시 데이터) |
| `tools/build_workstation.py` | 워크스테이션 페이지 조립 (`app/index.html` 수정 후 다시 실행) |

## 엔진 모듈과 문서 항목 대응

| 문서 항목 | 모듈 · 대표 함수 |
|---|---|
| 3. 전체 흐름 (입력·공통 파싱·정규화·색인) | `records.js` `parseTimelineText`, `lineRecord`, `watchdogRecords` · `classify.js` `enrichEvent` · `ui/store.js` `indexAll` |
| 4. 시간 변환과 날짜 필터 | `time.js` `makeTime`, `hubWallTimeInYear`, `reviewHubWallTimes` · `records.js` `hubTimestamp` (Matter/NetworkManager/BT/CPCd/Homey 내부 시각) |
| 5.1 실행 기록 (120초·15초·260행 규칙, CLIP·멜론·Routine·폰 카메라) | `executions.js` `buildExecutionRecords` |
| 5.2 제어 타임라인 | `ui/executions.js` `renderControlTimeline` |
| 5.3 기기별 통신 기록 (mDNS·DHCP·MQTT·Matter·Thread·Zigbee·앱) | `communications.js` `buildCommunicationRecords`, `linkMatterSubscriptionProof`, `linkMatterContactReports`, `linkZigbeeLiveness`, `bindZigbeeReceiptIdentities`, `linkThreadMatterPeers`, `buildCommunicationSummaries`, `indexCommunicationLinks` |
| 5.4 허브 음성기록 | `voice.js` `buildHubVoiceRecords`, `buildHubVoiceMusicRecords`, `organizeHubVoiceRecords` |
| 5.5 현장 시뮬레이션 | `scene.js` `buildSceneObservations`, `buildSceneReplay`, `decodeSceneLayout`, `matchSceneDevice` · `ui/scene.js` |
| 5.6 원본 로그 탐색 | `search.js` `parseSearchQuery`, `buildTimelineMatches` · `ui/rawlogs.js` |

## 검사

```
node tests/check-engine.mjs
node --max-old-space-size=4096 tests/verify-hub-capture.mjs "<Fresh_Hub_ADB>\private\lg_rw\user\log"
```

## 단일 파일 빌드

```
python tools/build_standalone.py
```

`dist/ThinQ_ON_standalone.html` 하나로 브라우저에서 바로 열 수 있습니다 (글꼴·이미지 내장, 약 3.3MB). Pages 배포 시에는 같은 파일이 사이트 루트에 함께 올라갑니다.

## 제한 범위

- 분석 대상은 텍스트 로그 파일입니다. Insights·RRD·SQLite·APK·앱 구성 파일은 입력에서 제외합니다. ZIP·TAR는 먼저 풀고 로그 파일을 선택합니다.
- 로그에 남지 않은 기기 반응, 입력한 사람의 신원, 음성·영상 원본 복구는 별도의 아티팩트 조사 범위입니다.
- 사용자 계정·로그인 기능은 없습니다 (2026-12-11 제거). 접근 제한이 필요하면 비공개 저장소의 Pages 또는 내부망 로컬 실행을 사용하세요.
