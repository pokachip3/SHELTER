"""Assemble the forensic-workstation page (docs/ui-sketch/index.html) from app/index.html.

The workstation reuses every analysis module of the main app (engine, store, views) and only
changes the shell: evidence bar, source tree + device registry on the left, record tables in the
centre, device identity on the right, bottom provenance (fields / raw text / hex). The hub voice
and scene simulation panes are copied verbatim so they keep the original design.

Usage: python tools/build_workstation.py
Serve:  python tools/serve.py --app . --port 8791  ->  http://127.0.0.1:8791/docs/ui-sketch/
"""
from __future__ import annotations

import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCE = ROOT / "app" / "index.html"
TARGET = ROOT / "docs" / "ui-sketch" / "index.html"


def extract(html: str, opening: str) -> str:
    """Return the element that starts with `opening` (e.g. '<section id="x"'), balanced by tag name."""
    start = html.index(opening)
    tag = re.match(r"<([a-z]+)", html[start:]).group(1)
    cursor = html.index(">", start) + 1
    depth = 1
    for match in re.compile(r"<(/?)" + tag + r"\b[^>]*>").finditer(html, cursor):
        depth += -1 if match.group(1) else 1
        if depth == 0:
            return html[start:match.end()]
    raise SystemExit("unbalanced element: " + opening)


def reskin(block: str) -> str:
    """Mark a pane for the workstation stylesheet (the hub voice and scene panes are left alone)."""
    return re.sub(r'(<(?:section|div) id="[^"]+" class="pane)', r"\1 ws-skin", block, count=1)


def csp(html: str) -> str:
    return re.search(r'<meta http-equiv="Content-Security-Policy" content="([^"]+)">', html).group(1)


SHELL = """<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta http-equiv="Content-Security-Policy" content="{CSP}">
<title>ThinQ ON 로그 분석 / 워크스테이션</title>
<link rel="icon" href="../../app/assets/img/favicon.svg" type="image/svg+xml">
<link rel="preload" href="../../app/assets/fonts/PretendardVariable.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="../../app/assets/css/app.css">
<link rel="stylesheet" href="workstation.css">
</head>
<body class="ws-body">
<section id="launch-notice" class="card launch-notice" aria-labelledby="launch-notice-title">
  <span class="app-avatar" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-8 9 8"/><path d="M5 10v10a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V10"/></svg></span>
  <h1 id="launch-notice-title">ThinQ ON 로그 분석 / 워크스테이션</h1>
  <p>이 페이지는 프로젝트 폴더를 웹 서버로 열어야 합니다. 파일을 직접 열면 분석 모듈을 불러올 수 없습니다.</p>
  <p>도구 폴더에서 <strong>python tools/serve.py --app . --port 8791</strong> 을 실행한 뒤 <strong>http://127.0.0.1:8791/docs/ui-sketch/</strong> 로 접속하세요.</p>
</section>

<div id="workspace-shell" class="ws" hidden>
<a class="skip" href="#analysis-workspace">분석 화면 바로가기</a>

<header class="ws-top">
  <span class="ws-brand">ThinQ ON 로그 분석 <small>워크스테이션</small></span>
  <span class="ws-sep" aria-hidden="true"></span>
  <label class="ws-kv">케이스<input id="ws-case" type="text" placeholder="케이스 이름" autocomplete="off" maxlength="80"></label>
  <label class="ws-kv">조사관<input id="ws-examiner" type="text" placeholder="이름 / 소속" autocomplete="off" maxlength="80"></label>
  <span class="ws-spacer"></span>
  <button class="ws-btn" id="load-demo" type="button">샘플 불러오기</button>
  <button class="ws-btn primary" id="pick-top" type="button">로그 추가</button>
  <div class="workspace-languages ws-languages" id="workspace-languages" role="group" aria-label="표시 언어">
    <button type="button" data-locale="en" lang="en" aria-label="English" aria-pressed="false">EN</button>
    <button type="button" data-locale="ko" lang="ko" aria-label="한국어" aria-pressed="true">한국어</button>
  </div>
</header>

<div class="ws-evidence" id="ws-evidence" aria-label="증거물 정보">
  <span class="ws-ev-tag" id="ws-ev-root">증거물 / 로그 없음</span>
  <label class="ws-field"><span>모델</span><input id="ws-ev-model" class="ws-inline" type="text" placeholder="입력" autocomplete="off" maxlength="60"><span class="ws-src user">조사관 입력</span></label>
  <label class="ws-field"><span>S/N</span><input id="ws-ev-serial" class="ws-inline" type="text" placeholder="입력" autocomplete="off" maxlength="60"><span class="ws-src user">조사관 입력</span></label>
  <div class="ws-field"><span>허브 MAC</span><code id="ws-ev-mac">—</code><span class="ws-src log">로그</span></div>
  <div class="ws-field"><span>파일 수정</span><code id="ws-ev-capture">—</code></div>
  <div class="ws-field"><span>파일</span><code id="ws-ev-files">—</code></div>
  <div class="ws-field"><span>SHA-256</span><code id="ws-ev-hash">—</code></div>
  <div class="ws-field"><span>시간 기준</span><code id="ws-ev-time">KST (UTC+9)</code></div>
</div>

<main class="ws-grid" id="analysis-workspace" tabindex="-1">
  <aside class="ws-pane ws-left" aria-label="증거 소스와 기기">
    <section class="ws-sec">
      <h2 class="ws-sec-h">증거 가져오기</h2>
      <div class="ws-import">
        <div class="drop ws-drop" id="drop">
          <span class="upload-icon" aria-hidden="true">↑</span>
          <p>로그를 여기에 놓거나 선택하세요</p>
          <div class="double-action">
            <button id="pick-files" type="button">파일 선택</button>
            <button id="pick-directory" type="button">폴더 선택</button>
          </div>
          <small>텍스트 로그, 회전 로그, JSONL, gzip</small>
        </div>
        <input type="file" id="file-input" multiple hidden>
        <input type="file" id="directory-input" webkitdirectory multiple hidden>
        <div id="progress" class="progress" hidden><span id="progress-bar" class="progress-bar"></span></div>
        <p id="load-status" class="status" role="status"></p>
      </div>
    </section>
    <section class="ws-sec">
      <h2 class="ws-sec-h">증거 소스 <span id="source-total" class="ws-cnt"></span><button id="clear-files" class="subtle-btn ws-mini" type="button">비우기</button></h2>
      <div id="source-list" class="file-meta-list ws-sources"></div>
    </section>
    <section class="ws-sec">
      <h2 class="ws-sec-h">기기 레지스트리 <span id="identity-count" class="ws-cnt"></span></h2>
      <div id="identity-devices" class="identity-devices"></div>
    </section>
    <section class="ws-sec">
      <h2 class="ws-sec-h">시간 해석</h2>
      <div class="clock-fields ws-clock">
        <label>누락 연도<input id="default-year" type="number" min="1970" max="2200" placeholder="자동" aria-label="연도가 없는 로그의 기본 연도"></label>
        <label>누락 시간대<select id="default-zone" aria-label="시간대가 없는 로그의 기본 시간대">
          <option value="0">UTC (+00:00)</option><option value="540">한국 (+09:00)</option>
        </select></label>
      </div>
      <p class="clock-note">자동 연도는 파일 수정 시점을 참고합니다. 명시된 시각을 우선하고 결과는 한국 시간(KST)으로 표시합니다.</p>
    </section>
    <section class="ws-sec">
      <h2 class="ws-sec-h">북마크 <span id="ws-bookmark-count" class="ws-cnt"></span></h2>
      <div id="ws-bookmarks" class="ws-bookmarks"></div>
    </section>
  </aside>

  <section class="ws-center main-panel" aria-label="스마트홈 로그 분석">
    <nav class="workspace-nav ws-views" aria-label="분석 화면">
      <div class="workspace-tabs" role="tablist">
        <button id="view-executions" type="button" aria-pressed="true">실행 기록</button>
        <button id="view-control-timeline" type="button" aria-pressed="false">제어 타임라인</button>
        <button id="view-communications" type="button" aria-pressed="false">기기별 통신 기록</button>
        <button id="view-hub-voice" type="button" aria-pressed="false">허브 음성기록</button>
        <button id="view-simulation" type="button" aria-pressed="false">현장 시뮬레이션</button>
        <button id="view-logs" type="button" aria-pressed="false">원본 로그 탐색</button>
      </div>
      <div class="ws-tools">
        <button id="ws-bookmark-add" type="button" title="선택한 기록을 북마크에 추가">북마크 +</button>
        <button id="ws-csv" type="button" title="표시 중인 표를 CSV로 저장">CSV</button>
      </div>
    </nav>
    <div class="ws-rowbar">
      <section id="analysis-date-bar" class="analysis-date-bar" aria-label="공통 분석 날짜">
        <span id="analysis-date-label" class="analysis-date-label">분석 날짜 <small>(KST)</small></span>
        <div id="analysis-date-picker" class="date-picker-host"></div>
        <span id="analysis-date-count" class="minor" aria-live="polite"></span>
      </section>
      <section id="execution-filters" class="ws-filters" aria-label="실행 기록 필터">
        <span id="execution-filter-title" class="ws-filter-title">기기 제어 기록</span>
        <label>기기<select id="execution-device"><option value="">모든 기기</option></select></label>
        <label>제어 방식<select id="execution-method"><option value="">모든 방식</option></select></label>
        <span id="execution-total" class="ws-cnt" aria-live="polite"></span>
      </section>
    </div>

{EXECUTION_PANE}

{TIMELINE_PANE}

{HUB_VOICE_PANE}

{SIMULATION_PANE}

{COMMUNICATIONS_PANE}

{RAW_LOGS_PANE}
  </section>

  <aside class="ws-pane ws-right identity-panel" id="identity-panel" aria-labelledby="identity-title">
    <h2 class="ws-sec-h" id="identity-title">기기 식별 정보</h2>
    <div id="identity-detail" class="identity-detail"></div>
  </aside>
</main>

<footer class="ws-status" id="ws-status" aria-live="polite"></footer>
</div>
<script type="module" src="workstation.js"></script>
</body>
</html>
"""


def build() -> None:
    html = SOURCE.read_text(encoding="utf-8")
    parts = {
        "{CSP}": csp(html),
        "{EXECUTION_PANE}": reskin(extract(html, '<section id="execution-pane"')),
        "{TIMELINE_PANE}": reskin(extract(html, '<section id="control-timeline-pane"')),
        "{HUB_VOICE_PANE}": extract(html, '<section id="hub-voice-pane"'),
        "{SIMULATION_PANE}": extract(html, '<section id="simulation-pane"'),
        "{COMMUNICATIONS_PANE}": reskin(extract(html, '<section id="communications-pane"')),
        "{RAW_LOGS_PANE}": reskin(extract(html, '<div id="raw-logs-pane"')),
    }
    page = SHELL
    for key, value in parts.items():
        assert page.count(key) == 1, key
        page = page.replace(key, value)
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    TARGET.write_text(page, encoding="utf-8", newline="\n")
    print(f"wrote {TARGET.relative_to(ROOT).as_posix()} ({len(page):,} chars)")


if __name__ == "__main__":
    build()
