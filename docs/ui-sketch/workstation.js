/* Workstation shell on top of the shared app: evidence bar, case fields, bookmarks, CSV export, hex dumps, status bar.
 * Importing app.js boots the analysis views (sources, tables, identity panel, voice, scene, raw logs). */
import "../../app/src/ui/app.js";
import {buildCommunicationSummaries} from "../../app/src/engine/index.js";
import {localize, onLanguageChange, uiLabel} from "../../app/src/i18n.js";
import {openCommunicationRecord} from "../../app/src/ui/communications.js";
import {$, displayCount, downloadBlob, el, formatDateTime, formatTime} from "../../app/src/ui/dom.js";
import {openExecutionRecord} from "../../app/src/ui/executions.js";
import {on, setStatus, state} from "../../app/src/ui/store.js";

const CASE_KEY = "thinq-ws-case:v1";
const BOOKMARK_KEY = "thinq-ws-bookmarks:v1";
const HEX_LIMIT = 1024;

function readJson(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

/* ---- case and evidence fields typed by the examiner ---- */
function bindCaseFields() {
  const fields = ["ws-case", "ws-examiner", "ws-ev-model", "ws-ev-serial"];
  const saved = readJson(CASE_KEY, {});
  for (const id of fields) {
    const input = $(id);
    if (typeof saved[id] === "string") input.value = saved[id];
    input.addEventListener("input", () => {
      const next = readJson(CASE_KEY, {});
      next[id] = input.value;
      writeJson(CASE_KEY, next);
    });
  }
}

/* ---- evidence bar ---- */
function commonRoot(sources) {
  const splits = sources.map(source => String(source.path).replace(/\\/g, "/").split("/").filter(Boolean));
  if (!splits.length || splits.some(parts => parts.length < 2)) return "";
  const first = splits[0][0];
  return splits.every(parts => parts[0] === first) ? first + "/" : "";
}

function hubMac() {
  const groups = buildCommunicationSummaries(state.analysis.communications);
  const hub = groups.find(group => group.device === "hub" && group.id === "hub");
  return hub?.identifiers.find(item => item.kind === "mac")?.value || "";
}

function renderEvidenceBar() {
  const sources = state.sources;
  const records = sources.reduce((sum, source) => sum + (source.parsedCount || 0), 0);
  const hashed = sources.filter(source => source.digest).length;
  const modified = sources.map(source => source.input?.lastModified).filter(value => Number.isFinite(value) && value > 0);
  const root = commonRoot(sources);
  $("ws-ev-root").textContent = !sources.length ? localize("증거물 · 로그 없음", "Evidence · no logs") :
    state.mode === "demo" ? localize("증거물 · 샘플 로그", "Evidence · sample logs") :
      localize("증거물 · ", "Evidence · ") + (root || localize("선택한 파일", "selected files"));
  $("ws-ev-mac").textContent = hubMac() || "—";
  $("ws-ev-capture").textContent = modified.length ? formatDateTime(Math.max(...modified)) : "—";
  $("ws-ev-files").textContent = sources.length ? displayCount(sources.length) + " · " + displayCount(records) + localize(" 레코드", " records") : "—";
  $("ws-ev-hash").textContent = sources.length ? displayCount(hashed) + "/" + displayCount(sources.length) + localize(" 계산", " computed") : "—";
  const zone = state.defaultOffset === 540 ? "KST" : "UTC";
  $("ws-ev-time").textContent = "KST (UTC+9) · " + localize("누락 연도 ", "missing year ") + (state.defaultYear ?? localize("자동", "auto")) + " · " + localize("누락 시간대 ", "missing zone ") + zone;
}

/* ---- status bar ---- */
function renderStatus() {
  const host = $("ws-status");
  host.replaceChildren();
  const sources = state.sources;
  const records = sources.reduce((sum, source) => sum + (source.parsedCount || 0), 0);
  const unresolved = sources.reduce((sum, source) => sum + (source.unresolvedTimes?.length || 0), 0);
  const unknown = state.analysis.communications.filter(record => record.device === "unknown" && !record.deviceIdentity).length;
  const items = [
    [localize("레코드", "Records"), records], [localize("시간순", "Timeline"), state.events.length], [localize("날짜 미확정", "Unresolved date"), unresolved],
    [localize("실행", "Activity"), state.analysis.executions.length], [localize("통신", "Communication"), state.analysis.communications.length],
    [localize("기기 미확인", "Unknown device"), unknown], [localize("북마크", "Bookmarks"), readJson(BOOKMARK_KEY, []).length]
  ];
  for (const [label, value] of items) host.append(el("span", {}, label + " ", el("b", {text: displayCount(value)})));
  host.append(el("span", {class: "ws-spacer"}), el("span", {text: localize("로그는 이 PC 안에서만 처리", "Logs never leave this computer")}));
}

/* ---- bookmarks ---- */
function currentRecord() {
  if (!$("execution-pane").hidden) {
    const id = $("execution-list").querySelector("tr[aria-selected=true]")?.dataset.executionId;
    const record = state.analysis.executions.find(item => item.id === id);
    return record ? {kind: "execution", record} : null;
  }
  if (!$("communications-pane").hidden) {
    const id = $("communications-list").querySelector("tr[aria-selected=true]")?.dataset.communicationId;
    const record = state.analysis.communications.find(item => item.id === id);
    return record ? {kind: "communication", record} : null;
  }
  return null;
}

function renderBookmarks() {
  const host = $("ws-bookmarks");
  const bookmarks = readJson(BOOKMARK_KEY, []);
  host.replaceChildren();
  $("ws-bookmark-count").textContent = bookmarks.length ? displayCount(bookmarks.length) : "";
  if (!bookmarks.length) {
    host.append(el("p", {class: "minor", text: localize("표에서 기록을 고르고 \"북마크 +\"를 누르세요.", "Select a row and press \"Bookmark +\".")}));
    return;
  }
  for (const [index, item] of bookmarks.entries()) {
    const open = el("button", {type: "button", class: "ws-bookmark-open", text: uiLabel(item.title), title: uiLabel(item.title)});
    open.addEventListener("click", () => {
      const list = item.kind === "execution" ? state.analysis.executions : state.analysis.communications;
      const record = list.find(entry => entry.id === item.id);
      if (!record) { setStatus(localize("북마크한 기록이 현재 분석에 없습니다. 같은 로그를 다시 불러오세요.", "The bookmarked record is not in the current analysis. Load the same logs again."), true); return; }
      if (item.kind === "execution") openExecutionRecord(record); else openCommunicationRecord(record);
    });
    const remove = el("button", {type: "button", class: "ws-bookmark-remove", text: "×", attrs: {"aria-label": localize("북마크 삭제", "Remove bookmark")}});
    remove.addEventListener("click", () => {
      const next = readJson(BOOKMARK_KEY, []);
      next.splice(index, 1);
      writeJson(BOOKMARK_KEY, next);
      renderBookmarks();
      renderStatus();
    });
    host.append(el("div", {class: "ws-bookmark"}, el("span", {class: "star", attrs: {"aria-hidden": "true"}, text: "★"}), open,
      el("time", {text: formatTime(item.ts), attrs: {datetime: new Date(item.ts).toISOString()}, title: formatDateTime(item.ts)}), remove));
  }
}

function addBookmark() {
  const current = currentRecord();
  if (!current) { setStatus(localize("실행 기록 또는 통신 기록 표에서 행을 먼저 선택하세요.", "Select a row in the activity or communication table first."), true); return; }
  const bookmarks = readJson(BOOKMARK_KEY, []);
  if (bookmarks.some(item => item.kind === current.kind && item.id === current.record.id)) { setStatus(localize("이미 북마크한 기록입니다.", "This record is already bookmarked.")); return; }
  bookmarks.push({kind: current.kind, id: current.record.id, title: current.record.title, ts: current.record.ts});
  writeJson(BOOKMARK_KEY, bookmarks);
  renderBookmarks();
  renderStatus();
  setStatus(localize("북마크에 추가했습니다.", "Added to bookmarks."));
}

/* ---- CSV export of the visible record table ---- */
function exportCsv() {
  const table = (!$("execution-pane").hidden ? $("execution-list") : !$("communications-pane").hidden ? $("communications-list") : null)?.querySelector("table.record-table");
  if (!table) { setStatus(localize("실행 기록 또는 통신 기록 표가 열려 있을 때 저장할 수 있습니다.", "Open the activity or communication table to export it."), true); return; }
  const quote = value => '"' + String(value).replace(/\s+/g, " ").trim().replace(/"/g, '""') + '"';
  const rows = [...table.querySelectorAll("tr")].map(row => [...row.children].map(cell => quote(cell.textContent)).join(","));
  const name = (!$("execution-pane").hidden ? "activity" : "communication") + "-" + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-") + ".csv";
  downloadBlob(new Blob(["\uFEFF" + rows.join("\r\n")], {type: "text/csv;charset=utf-8"}), name);
}

/* ---- hex dump and file hash next to the opened evidence line ---- */
function hexDump(text) {
  const bytes = new TextEncoder().encode(text);
  const lines = [];
  for (let offset = 0; offset < Math.min(bytes.length, HEX_LIMIT); offset += 16) {
    const chunk = bytes.subarray(offset, offset + 16);
    const hex = Array.from(chunk, byte => byte.toString(16).padStart(2, "0").toUpperCase()).join(" ").padEnd(47);
    const ascii = Array.from(chunk, byte => (byte >= 32 && byte < 127 ? String.fromCharCode(byte) : ".")).join("");
    lines.push([offset.toString(16).padStart(8, "0").toUpperCase(), hex, ascii]);
  }
  return {lines, total: bytes.length};
}

function decorateEvidence(panel) {
  const rawPanel = panel.querySelector(".evidence-raw-panel");
  if (!rawPanel || rawPanel.hidden) return;
  const raw = rawPanel.querySelector(".evidence-raw");
  const location = rawPanel.querySelector(".evidence-location");
  const text = raw?.textContent || "";
  if (location && !location.querySelector(".ws-hash")) {
    const path = location.textContent.split(" · ")[0];
    const source = state.sources.find(item => item.path === path || item.name === path);
    if (source?.digest) location.append(" · ", el("span", {class: "ws-hash", text: "SHA-256 " + source.digest, title: source.path}));
  }
  let box = rawPanel.querySelector(".ws-hex");
  if (box && box.dataset.text === text) return;
  if (!box) {
    box = el("div", {class: "ws-hex"});
    rawPanel.append(box);
  }
  box.dataset.text = text;
  const {lines, total} = hexDump(text);
  const note = total > HEX_LIMIT ? localize("처음 " + displayCount(HEX_LIMIT) + "바이트 / 총 " + displayCount(total) + "바이트 (UTF-8)", "first " + displayCount(HEX_LIMIT) + " of " + displayCount(total) + " bytes (UTF-8)") :
    localize(displayCount(total) + "바이트 (UTF-8)", displayCount(total) + " bytes (UTF-8)");
  box.replaceChildren(el("div", {class: "ws-hex-title"}, el("span", {text: "Hex"}), el("span", {text: note})),
    el("pre", {}, ...lines.flatMap(([offset, hex, ascii], index) => [index ? "\n" : "", el("span", {class: "off", text: offset}), "  " + hex + "  " + ascii])));
}

function watchEvidence() {
  for (const id of ["execution-detail", "communication-detail"]) {
    const panel = $(id);
    let scheduled = false;
    new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => { scheduled = false; decorateEvidence(panel); });
    }).observe(panel, {childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"], characterData: true});
  }
}

/* ---- communications: the identity panel replaces the summary cards, so open the full table automatically ---- */
function ensureCommunicationsOpen() {
  const pane = $("communications-pane");
  if (pane.hidden || !$("communication-history").hidden) return;
  const button = $("communication-show-all");
  if (!button.disabled) button.click();
}

function watchCommunications() {
  const observer = new MutationObserver(() => ensureCommunicationsOpen());
  observer.observe($("communications-pane"), {attributes: true, attributeFilter: ["hidden"]});
  observer.observe($("communication-history"), {attributes: true, attributeFilter: ["hidden"]});
  on("analysis", () => queueMicrotask(ensureCommunicationsOpen));
}

/* ---- bootstrap (app.js has already started the views) ---- */
function startWorkstation() {
  if ($("workspace-shell").hidden) return; // the launch notice is showing; nothing to decorate
  bindCaseFields();
  $("ws-bookmark-add").addEventListener("click", addBookmark);
  $("ws-csv").addEventListener("click", exportCsv);
  for (const name of ["sources", "analysis", "dates", "reset"]) on(name, () => { renderEvidenceBar(); renderStatus(); });
  on("busy", busy => { $("ws-bookmark-add").disabled = busy; $("ws-csv").disabled = busy; });
  onLanguageChange(() => { renderEvidenceBar(); renderStatus(); renderBookmarks(); });
  watchEvidence();
  watchCommunications();
  renderEvidenceBar();
  renderStatus();
  renderBookmarks();
}

startWorkstation();
