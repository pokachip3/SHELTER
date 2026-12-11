/* Executions table with evidence detail, and the control timeline built from the same records. */
import {dayFor} from "../engine/index.js";
import {localize, onLanguageChange, uiLabel} from "../i18n.js";
import {$, dayLabel, deviceArt, deviceName, displayCount, el, formatDateTime, formatTime, isoString, setSelectOptions} from "./dom.js";
import {addEvidenceAction, appendEvidence, executionMethodName, executionTags, identityChip} from "./evidence.js";
import {openCommunicationRecord} from "./communications.js";
import {setIdentityDevice} from "./identity.js";
import {router} from "./router.js";
import {inAnalysisDay, includeLinkedDay, on, state} from "./store.js";
import {deviceCell, identifierCell, recordTable, sourceCells, splitIdentifier, tagCell, textCell, timeCell} from "./table.js";

const PAGE_SIZE = 20;
const ui = {records: [], filtered: [], page: 0, selectedId: null, timelineLimit: 30};

const filters = [
  ["execution-device", "모든 기기", record => record.device, deviceName],
  ["execution-method", "모든 방식", record => record.method, executionMethodName]
];

export const executionArt = key => deviceArt(key);

function refreshFilterOptions() {
  for (const [id, emptyLabel, valueFor, labelFor] of filters) {
    const select = $(id);
    const values = [...new Set(ui.records.map(valueFor))];
    setSelectOptions(select, values.map(value => [value, labelFor(value)]), select.value, uiLabel(emptyLabel));
    select.disabled = state.busy || !values.length;
  }
}

function emptyText() {
  if (!state.sources.length) return localize("로그 파일을 선택하면 실행 기록이 여기에 표시됩니다.", "Select log files to see activity records here.");
  if (!ui.records.length) return localize("선택한 로그에서 제어 요청이나 실행을 식별할 수 있는 기록을 찾지 못했습니다. 개별 로그는 원본 로그 탐색에서 확인할 수 있습니다.", "No control requests or actions were identified in the selected logs. Use Raw Logs to inspect individual records.");
  return localize("선택한 날짜, 기기 또는 방식에 해당하는 기록이 없습니다.", "No records match the selected dates, device, or control method.");
}

export function applyExecutionFilters() {
  const selected = filters.map(([id, , valueFor]) => [$(id).value, valueFor]);
  ui.filtered = ui.records.filter(record => inAnalysisDay(record.ts) && selected.every(([value, valueFor]) => !value || valueFor(record) === value));
  ui.page = 0;
  ui.timelineLimit = 30;
  const visible = ui.filtered.slice(-PAGE_SIZE);
  if (!visible.some(record => record.id === ui.selectedId)) ui.selectedId = visible.at(-1)?.id || null;
  renderExecutionViews();
}

export function renderExecutionViews() {
  $("execution-total").textContent = displayCount(ui.filtered.length) + localize("개 기록", ui.filtered.length === 1 ? " record" : " records");
  if (router.current === "executions") renderExecutionList();
  if (router.current === "timeline") renderControlTimeline();
}

/** The intent or request line that anchors the record: its file and line number identify the record. */
function anchorEvent(record) {
  return (record.evidence.find(item => item.stage === "intent" || item.stage === "request") || record.evidence[0])?.event;
}

const executionIdentifiers = record => (record.identifiers || []).map(splitIdentifier);

function executionRow(record, index) {
  const ids = executionIdentifiers(record);
  return {record, cells: [
    el("td", {class: "cell-num", text: String(index)}),
    timeCell(record.ts),
    deviceCell(record.device),
    identifierCell(ids[0], ids),
    textCell(uiLabel(record.title), "cell-event"),
    tagCell(executionMethodName(record.method), "tag-method", {method: record.method}),
    tagCell(uiLabel(record.statusLabel), "tag-status", {status: record.status}),
    ...sourceCells(anchorEvent(record))
  ]};
}

function renderExecutionList() {
  const host = $("execution-list");
  const records = ui.filtered;
  const end = Math.max(0, records.length - ui.page * PAGE_SIZE);
  const start = Math.max(0, end - PAGE_SIZE);
  const page = records.slice(start, end).reverse();
  const totalPages = Math.ceil(records.length / PAGE_SIZE);
  host.replaceChildren();
  $("execution-page-label").textContent = totalPages > 1 ? localize("", "Page ") + (ui.page + 1) + " / " + displayCount(totalPages) + localize("쪽", "") : "";
  $("execution-pages").hidden = totalPages <= 1;
  $("execution-prev").disabled = ui.page === 0;
  $("execution-next").disabled = ui.page + 1 >= totalPages;
  if (!page.length) {
    host.append(el("p", {class: "list-empty", text: emptyText()}));
    renderExecutionDetail(undefined);
    return;
  }
  if (!page.some(record => record.id === ui.selectedId)) ui.selectedId = page[0]?.id || null;
  host.append(recordTable({
    columns: ["index", "time", "device", "identifier", "event", "method", "status", "file", "line"],
    rows: page.map((record, offset) => executionRow(record, ui.page * PAGE_SIZE + offset + 1)),
    selectedId: ui.selectedId,
    idOf: record => record.id,
    dataKey: "executionId",
    onSelect(record) {
      ui.selectedId = record.id;
      renderExecutionDetail(record);
      setIdentityDevice(record.device);
    }
  }));
  const selected = page.find(record => record.id === ui.selectedId);
  renderExecutionDetail(selected);
  if (selected) setIdentityDevice(selected.device);
}

function renderExecutionDetail(record) {
  const panel = $("execution-detail");
  panel.replaceChildren();
  panel.append(el("div", {class: "list-hdr"}, el("h2", {text: localize("근거 로그", "Evidence logs")})));
  if (!record) {
    panel.append(el("p", {class: "list-empty", text: localize("실행 기록을 선택하면 관련 로그를 확인할 수 있습니다.", "Select an activity record to see its evidence logs.")}));
    return;
  }
  const summary = el("div", {class: "detail-summary"}, deviceArt(record.device),
    el("div", {class: "record-body"},
      el("h3", {text: uiLabel(record.title)}),
      el("span", {class: "record-meta", text: deviceName(record.device) + " · " + formatDateTime(record.ts)}),
      executionTags(record)));
  panel.append(summary);
  const ids = executionIdentifiers(record);
  if (ids.length) {
    const row = el("div", {class: "identity-row"});
    for (const item of ids) row.append(identityChip(item.label || localize("식별자", "Identifier"), item.value));
    panel.append(row);
  }
  const related = state.analysis.links.communicationsByExecution.get(record.id) || [];
  const onDay = related.filter(item => inAnalysisDay(item.ts));
  const candidates = onDay.length ? onDay : related;
  const linked = candidates.find(item => item.stage === "reported") || candidates[0];
  if (linked) {
    const label = localize("관련 통신 기록 보기", "View related communication record");
    addEvidenceAction(panel, inAnalysisDay(linked.ts) ? label : label + " · " + dayLabel(dayFor(linked.ts)), () => openCommunicationRecord(linked));
  }
  appendEvidence(panel, record.evidence, "execution");
}

function renderControlTimeline() {
  const host = $("control-timeline-list");
  const records = ui.filtered;
  const visible = records.slice(-ui.timelineLimit);
  $("control-timeline-note").textContent = visible.length ? localize("이전 → 이후 · KST", "Oldest → newest · KST") : "";
  $("control-timeline-more").hidden = visible.length >= records.length;
  host.replaceChildren();
  if (!visible.length) {
    host.append(el("li", {class: "list-empty", text: emptyText()}));
    return;
  }
  const list = document.createDocumentFragment();
  let lastDay = null;
  for (const record of visible) {
    const day = dayFor(record.ts);
    if (day !== lastDay) {
      list.append(el("li", {class: "control-date", text: dayLabel(day)}));
      lastDay = day;
    }
    const row = el("li", {class: "control-row", data: {executionId: record.id, status: record.status, method: record.method}});
    const time = el("time", {class: "control-time", text: formatTime(record.ts), attrs: {datetime: isoString(record.ts)}});
    const card = el("div", {class: "control-event"});
    const body = el("div", {class: "record-body"},
      el("span", {class: "record-meta", text: deviceName(record.device)}),
      el("strong", {class: "record-title", text: uiLabel(record.title)}),
      executionTags(record));
    const open = el("button", {type: "button", class: "pill", text: localize("실행 기록 보기", "View activity record"), data: {openExecution: record.id}});
    open.addEventListener("click", () => openExecutionRecord(record));
    card.append(deviceArt(record.device), body, open);
    row.append(time, card);
    list.append(row);
  }
  host.append(list);
}

/** Navigate to an execution record from another view (adds its day to the filter when needed). */
export function openExecutionRecord(record) {
  includeLinkedDay(record.ts);
  if (!ui.filtered.includes(record)) {
    for (const [id] of filters) $(id).value = "";
    applyExecutionFilters();
  }
  const index = ui.filtered.indexOf(record);
  if (index < 0) return;
  ui.page = Math.floor((ui.filtered.length - index - 1) / PAGE_SIZE);
  ui.selectedId = record.id;
  router.setView("executions");
  $("execution-list").querySelector('[aria-selected="true"]')?.focus();
}

export function restoreExecutionLocale() {
  const expanded = $("execution-detail").querySelector('[data-execution-evidence-index][aria-expanded="true"]')?.dataset.executionEvidenceIndex;
  refreshFilterOptions();
  renderExecutionViews();
  if (router.current === "executions" && expanded !== undefined) {
    $("execution-detail").querySelector('[data-execution-evidence-index="' + expanded + '"]')?.click();
  }
}

export function bindExecutions() {
  for (const [id] of filters) $(id).addEventListener("change", applyExecutionFilters);
  for (const [id, step] of [["execution-prev", -1], ["execution-next", 1]]) {
    $(id).addEventListener("click", () => { ui.page += step; renderExecutionList(); });
  }
  $("control-more").addEventListener("click", () => { ui.timelineLimit += 30; renderControlTimeline(); });
  on("analysis", analysis => {
    ui.records = analysis.executions;
    refreshFilterOptions();
    applyExecutionFilters();
  });
  on("filter", applyExecutionFilters);
  on("busy", busy => {
    $("execution-filters").inert = busy;
    $("execution-pane").inert = busy;
    $("control-timeline-pane").inert = busy;
    for (const [id] of filters) $(id).disabled = busy || $(id).options.length <= 1;
  });
  onLanguageChange(restoreExecutionLocale);
  refreshFilterOptions();
  applyExecutionFilters();
}

export function activateExecutions() {
  renderExecutionViews();
}
