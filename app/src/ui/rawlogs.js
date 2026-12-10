/* Raw log explorer: record picker, text search, device filter, timeline and CSV export. */
import {DEVICES, DEVICE_BY_KEY, HOME_SEARCH_PRESETS, buildTimelineMatches, deviceBit, hubLogTypes, parseSearchQuery} from "../engine/index.js";
import {displayMatchReason, displayTimeAssumption, localize, onLanguageChange, uiLabel} from "../i18n.js";
import {$, deviceArt, deviceName, displayCount, displayRaw, displayedText, downloadBlob, el, firstDevice, formatDate, formatDateTime, formatTime, isoString, lineLabel, mentionedNames, scrollIntoViewSoft, setSelectOptions} from "./dom.js";
import {appendHubLogDetails, identityChip} from "./evidence.js";
import {router} from "./router.js";
import {dateScopedSources, displaySource, inAnalysisDay, on, selectedSources, state} from "./store.js";

const PAGE_SIZE = 45;
const PICKER_SIZE = 10;
const raw = {mode: "picker", query: "", preset: "", device: "", focusTime: null, anchorEvent: null, matches: null, viewRows: [], shown: PAGE_SIZE, highlightTerms: []};
const pick = {type: "", file: "", page: 0, groups: new Map(), records: []};
const presetButtons = new Map();
const deviceButtons = new Map();
const marks = {direct: "검색 일치", identifier: "식별자 연결", nearby: "시간 인접 후보", browse: ""};

/* ---- Picker ---- */
function refreshPickerFileOptions() {
  const enabled = dateScopedSources();
  const files = [];
  for (const id of enabled) {
    const source = state.sources.find(s => s.id === id);
    if (source) files.push([id, displaySource({fileId: id, fileName: source.name}).path]);
  }
  pick.file = setSelectOptions($("picker-source"), files, pick.file, localize("모든 분석 파일", "All source files"));
  return enabled;
}

function sortedGroups() {
  return Array.from(pick.groups).sort(([leftKey, left], [rightKey, right]) => {
    const a = state.discoveryTypes.get(leftKey), b = state.discoveryTypes.get(rightKey);
    return (a.priority - b.priority) || (right.length - left.length) || a.label.localeCompare(b.label, "ko");
  });
}

export function refreshPickerScopes() {
  const enabled = refreshPickerFileOptions();
  const scope = pick.file ? new Set([Number(pick.file)]) : enabled;
  const all = [], byType = new Map();
  for (const e of state.events) {
    if (!scope.has(e.fileId) || !inAnalysisDay(e.ts)) continue;
    all.push(e);
    if (!byType.has(e.discoveryKey)) byType.set(e.discoveryKey, []);
    byType.get(e.discoveryKey).push(e);
  }
  pick.records = all;
  pick.groups = byType;
  if (!byType.has(pick.type) && pick.type !== "$all") pick.type = sortedGroups()[0]?.[0] || "$all";
  pick.page = 0;
  renderPickerTypes();
  renderPickerRecords();
}

function renderPickerTypes() {
  const list = $("event-types");
  list.replaceChildren();
  const types = [["$all", pick.records], ...sortedGroups()];
  $("type-tally").textContent = displayCount(pick.groups.size) + localize("종", pick.groups.size === 1 ? " type" : " types");
  if (!pick.records.length) {
    list.append(el("p", {class: "minor", text: localize("표시할 유형이 없습니다.", "No event types to show.")}));
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const [key, records] of types) {
    const type = state.discoveryTypes.get(key);
    const button = el("button", {type: "button", class: "event-type", data: {eventType: key}, attrs: {"aria-pressed": String(key === pick.type)}},
      el("span", {text: type ? uiLabel(type.label) : localize("전체 기록", "All records")}), el("span", {class: "digits", text: displayCount(records.length)}));
    button.addEventListener("click", () => {
      pick.type = key;
      pick.page = 0;
      for (const item of list.querySelectorAll("button")) item.setAttribute("aria-pressed", String(item === button));
      renderPickerRecords();
    });
    fragment.append(button);
  }
  list.append(fragment);
}

function renderPickerRecords(keepScroll = false) {
  const list = $("event-occurrences");
  const pastScroll = list.scrollTop;
  list.replaceChildren();
  const records = pick.type === "$all" ? pick.records : (pick.groups.get(pick.type) || []);
  const start = Math.max(0, records.length - (pick.page + 1) * PICKER_SIZE);
  const end = Math.max(0, records.length - pick.page * PICKER_SIZE);
  $("record-tally").textContent = records.length ? displayCount(pick.page * PICKER_SIZE + 1) + "–" + displayCount(records.length - start) + " / " + displayCount(records.length) + localize("건", records.length === 1 ? " record" : " records") : localize("0건", "0 records");
  $("picker-previous").disabled = state.busy || pick.page === 0;
  $("picker-next").disabled = state.busy || start === 0;
  $("picker-pagination").hidden = records.length <= PICKER_SIZE;
  if (!records.length) {
    list.append(el("p", {class: "minor", text: state.sources.length ? localize("선택한 파일과 날짜에 기록이 없습니다.", "No records for the selected file and dates.") : localize("로그를 불러오면 기록을 고를 수 있습니다.", "Load logs to select a record.")}));
    return;
  }
  const fragment = document.createDocumentFragment();
  for (let i = end - 1; i >= start; i--) {
    const e = records[i];
    const source = displaySource(e);
    const button = el("button", {type: "button", class: "event-option", data: {eventLine: String(e.line), eventSource: e.fileName}, attrs: {"aria-pressed": String(e === raw.anchorEvent)}});
    const top = el("span", {class: "option-first"},
      el("time", {class: "option-time", text: formatDate(e.ts) + " " + formatTime(e.ts), attrs: {datetime: isoString(e.ts)}}),
      el("span", {class: "option-source", text: source.name + " · " + lineLabel(e), title: source.path}));
    const title = el("span", {class: "option-title", text: displayedText(e)});
    title.title = title.textContent;
    button.append(deviceArt(firstDevice(e.homeTargets) || e.homeOrigin || "unknown"), el("span", {class: "option-copy"}, top, title));
    button.addEventListener("click", () => {
      raw.anchorEvent = e;
      if (raw.device && !(e.homeMask & deviceBit(raw.device))) raw.device = "";
      for (const item of list.querySelectorAll("button")) item.setAttribute("aria-pressed", String(item === button));
      applyQuery();
    });
    fragment.append(button);
  }
  list.append(fragment);
  list.scrollTop = keepScroll ? pastScroll : 0;
}

function updatePickedAnchor() {
  const selected = raw.mode === "picker" ? raw.anchorEvent : null;
  $("picked-anchor").hidden = !selected;
  if (!selected) return;
  $("picked-title").textContent = displayedText(selected);
  $("picked-label").textContent = formatDateTime(selected.ts) + " · " + displaySource(selected).path + " · " + lineLabel(selected);
}

function changeMode(mode) {
  raw.mode = mode;
  raw.focusTime = null;
  const picker = mode === "picker";
  $("analysis-picker").setAttribute("aria-pressed", String(picker));
  $("analysis-text").setAttribute("aria-pressed", String(!picker));
  $("event-discovery").hidden = !picker;
  $("manual-search").hidden = picker;
  $("manual-help").hidden = picker;
  applyQuery();
}

/* ---- Query ---- */
export function applyQuery() {
  if (state.busy || router.current !== "logs") return;
  const manual = raw.mode === "text";
  const typed = manual ? $("event-query").value.trim() : "";
  const preset = HOME_SEARCH_PRESETS.find(p => p.id === raw.preset && (p.label === typed || uiLabel(p.label) === typed));
  if (manual && !preset) raw.preset = "";
  const nextQuery = preset ? preset.terms.map(term => JSON.stringify(term)).join(" | ") : typed;
  if (!manual || !nextQuery || nextQuery !== raw.query) raw.focusTime = null;
  raw.query = nextQuery;
  raw.highlightTerms = parseSearchQuery(nextQuery).highlightTerms || [];
  for (const [key, button] of presetButtons) button.setAttribute("aria-pressed", String(key === raw.preset));
  const enabled = selectedSources();
  const anchor = raw.anchorEvent;
  const picked = !manual && anchor && enabled.has(anchor.fileId) && inAnalysisDay(anchor.ts) ? anchor : null;
  if (!manual && !picked) raw.anchorEvent = null;
  raw.shown = PAGE_SIZE;
  const windowSeconds = Number($("window").value);
  const anchorTime = picked ? picked.ts : raw.focusTime;
  const focused = anchorTime !== null;
  const pool = !state.analysisDays.size && !focused ? state.events : state.events.filter(event =>
    inAnalysisDay(event.ts) && (!focused || Math.abs(event.ts - anchorTime) <= windowSeconds * 1000));
  renderFocusTime();
  raw.matches = buildTimelineMatches(pool, raw.query, {windowSeconds, includeNearby: $("nearby").checked, sourceIds: enabled, anchorEvent: picked});
  updatePickedAnchor();
  renderResults();
}

function renderFocusTime() {
  const shown = raw.mode === "text" && raw.focusTime !== null;
  $("focus-row").hidden = !shown;
  if (shown) $("focus-label").textContent = localize("기준 시각 ", "Anchor time ") + formatDateTime(raw.focusTime);
}

function highlight(element, message) {
  const lower = message.toLocaleLowerCase();
  let index = Infinity, length = 0;
  for (const term of raw.highlightTerms) {
    const pos = lower.indexOf(term);
    if (pos >= 0 && (pos < index || (pos === index && term.length > length))) { index = pos; length = term.length; }
  }
  if (!length) { element.textContent = message; return; }
  element.append(document.createTextNode(message.slice(0, index)), el("mark", {text: message.slice(index, index + length)}), document.createTextNode(message.slice(index + length)));
}

const linkedTargetMask = row => row.kind === "identifier" ? (row.anchor?.homeTargets || 0) : 0;
const rowDeviceMask = row => row.event.homeMask | linkedTargetMask(row);

function rowElement(row) {
  const e = row.event;
  const li = el("li", {class: "event", data: {kind: row.kind, line: String(e.line), source: e.fileName}});
  const isPicked = raw.mode === "picker" && e === raw.anchorEvent;
  if (isPicked) li.dataset.picked = "true";
  const time = el("time", {class: "event-time", text: formatTime(e.ts), attrs: {datetime: isoString(e.ts)}});
  const rail = el("span", {class: "event-rail", attrs: {"aria-hidden": "true"}});
  const card = el("div", {class: "event-body"});
  const linked = linkedTargetMask(row) & ~e.homeTargets;
  const primary = firstDevice(e.homeTargets) || firstDevice(linked) || e.homeOrigin || "unknown";
  card.append(deviceArt(primary));
  const contents = el("div", {class: "event-copy"});
  const tags = el("div", {class: "event-top"});
  const diagnostic = e.hubLogType ? hubLogTypes[e.hubLogType][0] : "";
  tags.append(el("span", {class: "event-home-tag device-" + (DEVICE_BY_KEY.has(primary) ? primary : "unknown"), text: uiLabel(diagnostic || e.homeAction || e.category)}));
  if (marks[row.kind]) tags.append(el("span", {class: "event-kind", text: isPicked ? localize("기준 기록", "Anchor record") : uiLabel(marks[row.kind]), data: {kind: row.kind}}));
  if (row.kind === "direct" && raw.mode === "text" && raw.focusTime === null) {
    const focus = el("button", {type: "button", class: "focus-button", text: localize("이 시점 기준", "Use as time anchor")});
    focus.addEventListener("click", () => { raw.focusTime = e.ts; applyQuery(); $("clear-focus").focus(); });
    tags.append(focus);
  }
  const title = el("p", {class: "event-title"});
  highlight(title, displayedText(e));
  const origin = displaySource(e);
  const source = el("div", {class: "event-source", text: origin.path + " · " + lineLabel(e) + (e.service && e.service !== e.fileName ? " · " + e.service : "")});
  const evidence = el("details", {class: "evidence"}, el("summary", {text: localize("원문 보기", "Show original log")}));
  appendHubLogDetails(evidence, e);
  evidence.append(el("pre", {text: displayRaw(e.raw)}));
  if (e.timeAssumption) evidence.append(el("p", {text: displayTimeAssumption(e.timeAssumption)}));
  if (origin.aliases.length) evidence.append(el("p", {text: localize("동일 사본 ", "Identical copy ") + origin.aliases.join(" · ")}));
  const identities = el("div", {class: "identity-row"});
  if (e.homeOrigin) identities.append(identityChip(localize("출처", "Source"), deviceName(e.homeOrigin)));
  if (e.homeTargets) identities.append(identityChip(localize("언급", "Mentioned"), mentionedNames(e.homeTargets), true));
  if (linked) identities.append(identityChip(localize("연결 기준", "Linked by"), mentionedNames(linked), true));
  if (!identities.children.length) identities.append(identityChip(localize("기기", "Device"), localize("미지정", "Unspecified")));
  contents.append(tags, title, identities, source);
  if (row.reason && row.kind !== "browse") contents.append(el("div", {class: "event-reason", text: displayMatchReason(row.reason)}));
  contents.append(evidence);
  card.append(contents);
  li.append(time, rail, card);
  return li;
}

export function renderResults() {
  const result = raw.matches;
  const allRows = result?.rows || [];
  const deviceCounts = new Int32Array(DEVICES.length);
  const active = deviceBit(raw.device);
  const rows = active ? [] : allRows;
  const counts = active ? {direct: 0, identifier: 0, nearby: 0, browse: 0} : (result?.counts || {});
  const visibleSources = active ? new Set() : null;
  for (const row of allRows) {
    const mask = rowDeviceMask(row);
    if (mask) for (let i = 0; i < DEVICES.length; i++) if (mask & DEVICES[i].bit) deviceCounts[i]++;
    if (active && (mask & active)) {
      rows.push(row);
      counts[row.kind]++;
      visibleSources.add(row.event.fileId);
    }
  }
  raw.viewRows = rows;
  $("device-all").setAttribute("aria-pressed", String(!active));
  DEVICES.forEach((device, i) => {
    const {button, count} = deviceButtons.get(device.key);
    const number = deviceCounts[i];
    count.textContent = displayCount(number) + localize("건", number === 1 ? " record" : " records");
    count.dataset.zero = String(number === 0);
    button.setAttribute("aria-pressed", String(device.key === raw.device));
    button.setAttribute("aria-label", localize(device.label + " " + displayCount(number) + "건 보기", "View " + displayCount(number) + " " + uiLabel(device.label) + (number === 1 ? " record" : " records")));
  });
  $("direct-label").textContent = raw.mode === "picker" ? localize("선택 기록", "Selected record") : localize("검색어 일치", "Search match");
  $("count-direct").textContent = displayCount(counts.direct ?? 0);
  $("count-id").textContent = displayCount(counts.identifier ?? 0);
  $("count-near").textContent = displayCount(counts.nearby ?? 0);
  const n = rows.length;
  $("download").disabled = !n || state.busy;
  $("pager").hidden = n <= raw.shown;
  $("page-info").textContent = displayCount(Math.min(n, raw.shown)) + " / " + displayCount(n);
  $("empty").hidden = n !== 0;
  if (n === 0) {
    $("empty-title").textContent = state.events.length ? localize("검색 조건에 맞는 기록이 없습니다", "No records match your search") : localize("시간을 읽을 수 있는 로그가 필요합니다", "Logs with readable timestamps are needed");
    $("empty-note").textContent = active ? localize("기기별 보기에서 전체를 선택하면 다른 기기의 기록도 확인할 수 있습니다.", "Select All in the device filter to see records from other devices.") :
      state.events.length ? localize("파일 선택 상태나 검색어를 확인하세요.", "Check the selected files or the search terms.") : localize("로컬 로그를 추가하거나 샘플로 먼저 확인하세요.", "Add local logs or try the sample data.");
  }
  const sources = active ? visibleSources.size : (result?.sourceCount || 0);
  const scope = active ? deviceName(raw.device) + " · " : "";
  const picked = raw.mode === "picker" && raw.anchorEvent;
  const matchesLabel = displayCount(n) + localize("개 결과", n === 1 ? " result" : " results");
  const sourcesLabel = displayCount(sources) + localize("개 출처", sources === 1 ? " source" : " sources");
  const chronologicalLabel = displayCount(n) + localize("개 시간순 기록", n === 1 ? " record in chronological order" : " records in chronological order");
  const anchorHint = raw.mode === "picker" && n ? localize(" · 위에서 기준 기록을 고르세요", " · Select an anchor record above") : "";
  const anchorRange = picked ? localize("선택 시점 ±", "Anchor ±") + $("window").value + localize("초 · ", " sec · ") : "";
  $("results-note").textContent = scope + (picked || raw.query ? anchorRange + matchesLabel + " · " + sourcesLabel + " · KST" : chronologicalLabel + " · KST" + anchorHint);
  $("event-list").replaceChildren();
  const fragment = document.createDocumentFragment();
  const pivot = picked ? rows.findIndex(row => row.event === picked) : -1;
  const start = pivot >= 0 && n > raw.shown ? Math.min(n - raw.shown, Math.max(0, pivot - Math.floor((raw.shown - 1) / 2))) : 0;
  const visible = pivot >= 0 ? rows.slice(start, start + raw.shown) : raw.query ? rows.slice(0, raw.shown) : rows.slice(-raw.shown);
  let date = "";
  for (const row of visible) {
    const key = formatDate(row.event.ts);
    if (date !== key) {
      date = key;
      fragment.append(el("li", {class: "date-group"}, el("span", {text: key})));
    }
    fragment.append(rowElement(row));
  }
  $("event-list").append(fragment);
}

function csvCell(value) {
  let string = String(value ?? "");
  if (/^[\t\r\n ]*[=+@-]|^[\t\r\n]/.test(string)) string = "'" + string;
  return "\"" + string.replaceAll("\"", "\"\"") + "\"";
}

function download() {
  if (!raw.viewRows.length) return;
  const header = localize(
    ["시각(KST)", "판정", "구분", "파일", "시작 행", "끝 행", "연결 근거", "출처 기기", "언급 기기", "연결 기준 기기", "메시지"],
    ["Time (KST)", "Match type", "Category", "File", "Start line", "End line", "Link evidence", "Source device", "Mentioned devices", "Linked devices", "Message"]);
  const quote = row => row.map(csvCell).join(",");
  const rows = raw.viewRows.map(row => {
    const e = row.event, file = displaySource(e);
    return quote([formatDate(e.ts) + " " + formatTime(e.ts) + " +09:00",
      (raw.mode === "picker" && raw.anchorEvent === e ? localize("기준 기록", "Anchor record") : uiLabel(marks[row.kind])) || localize("시간순", "Chronological"),
      uiLabel(e.hubLogType ? hubLogTypes[e.hubLogType][0] : e.homeAction || e.category),
      file.path, e.line, e.endLine, displayMatchReason(row.reason),
      e.homeOrigin ? deviceName(e.homeOrigin) : "", mentionedNames(e.homeTargets), mentionedNames(linkedTargetMask(row) & ~e.homeTargets), displayRaw(e.message)]);
  });
  downloadBlob(new Blob(["\uFEFF", [quote(header), ...rows].join("\r\n")], {type: "text/csv;charset=utf-8"}), localize("ThinQ_이벤트_타임라인.csv", "ThinQ_event_timeline.csv"));
}

function buildControls() {
  for (const preset of HOME_SEARCH_PRESETS) {
    const button = el("button", {type: "button", class: "preset", text: uiLabel(preset.label), data: {preset: preset.id}, attrs: {"aria-pressed": "false"}});
    button.addEventListener("click", () => {
      raw.preset = preset.id;
      $("event-query").value = uiLabel(preset.label);
      raw.device = "";
      raw.focusTime = null;
      applyQuery();
    });
    presetButtons.set(preset.id, button);
    $("preset-list").append(button);
  }
  for (const device of DEVICES) {
    const count = el("span", {class: "device-tally", text: "0"});
    const button = el("button", {type: "button", class: "device-tile device-" + device.key, data: {device: device.key}, attrs: {"aria-pressed": "false"}},
      deviceArt(device.key), el("span", {}, el("span", {class: "device-label", text: deviceName(device.key)}), count));
    button.addEventListener("click", () => {
      raw.device = raw.device === device.key ? "" : device.key;
      raw.shown = PAGE_SIZE;
      renderResults();
    });
    deviceButtons.set(device.key, {button, count});
    $("device-grid").append(button);
  }
  $("device-all").addEventListener("click", () => { raw.device = ""; raw.shown = PAGE_SIZE; renderResults(); });
}

function resetPicker() {
  pick.type = "";
  pick.file = "";
  pick.page = 0;
  raw.anchorEvent = null;
  raw.device = "";
  raw.preset = "";
  raw.focusTime = null;
  $("event-query").value = "";
}

function restoreLocale() {
  for (const preset of HOME_SEARCH_PRESETS) {
    const label = uiLabel(preset.label);
    presetButtons.get(preset.id).textContent = label;
    if (raw.preset === preset.id) $("event-query").value = label;
  }
  for (const [key, {button}] of deviceButtons) button.querySelector(".device-label").textContent = deviceName(key);
  const expandedEvents = [...$("event-list").querySelectorAll(".event:has(details[open])")].map(event => [event.dataset.source, event.dataset.line]);
  refreshPickerFileOptions();
  renderPickerTypes();
  renderPickerRecords(true);
  updatePickedAnchor();
  if (router.current === "logs") {
    renderResults();
    for (const event of $("event-list").querySelectorAll(".event")) {
      if (expandedEvents.some(([source, line]) => source === event.dataset.source && line === event.dataset.line)) event.querySelector("details").open = true;
    }
    renderFocusTime();
  }
}

export function bindRawLogs() {
  buildControls();
  $("picked-jump").addEventListener("click", () => {
    const timeline = $("timeline");
    timeline.tabIndex = -1;
    timeline.focus({preventScroll: true});
    scrollIntoViewSoft(timeline);
  });
  $("analysis-picker").addEventListener("click", () => changeMode("picker"));
  $("analysis-text").addEventListener("click", () => { changeMode("text"); $("event-query").focus(); });
  $("picker-source").addEventListener("change", () => { pick.file = $("picker-source").value; refreshPickerScopes(); });
  $("picker-previous").addEventListener("click", () => { if (pick.page > 0) pick.page--; renderPickerRecords(); });
  $("picker-next").addEventListener("click", () => { pick.page++; renderPickerRecords(); });
  $("picked-clear").addEventListener("click", () => {
    raw.anchorEvent = null;
    renderPickerRecords(true);
    applyQuery();
    $("event-occurrences").querySelector("button")?.focus();
  });
  $("query-form").addEventListener("submit", event => { event.preventDefault(); applyQuery(); });
  $("event-query").addEventListener("input", () => {
    if (!raw.preset) return;
    raw.preset = "";
    for (const button of presetButtons.values()) button.setAttribute("aria-pressed", "false");
  });
  $("clear-query").addEventListener("click", () => {
    $("event-query").value = "";
    raw.device = "";
    raw.preset = "";
    raw.focusTime = null;
    applyQuery();
    $("event-query").focus();
  });
  $("clear-focus").addEventListener("click", () => { raw.focusTime = null; applyQuery(); $("event-query").focus(); });
  $("window").addEventListener("change", applyQuery);
  $("nearby").addEventListener("change", applyQuery);
  $("more-events").addEventListener("click", () => { raw.shown += PAGE_SIZE; renderResults(); });
  $("download").addEventListener("click", download);

  on("reset", resetPicker);
  on("indexed", () => {
    if (raw.anchorEvent && !selectedSources().has(raw.anchorEvent.fileId)) raw.anchorEvent = null;
    if (state.mode === "demo" && raw.mode === "picker" && !raw.anchorEvent) {
      raw.anchorEvent = state.events.find(e => e.fileName === "clip.log.1" && e.line === 1) || null;
      if (raw.anchorEvent) pick.type = raw.anchorEvent.discoveryKey;
    }
    refreshPickerScopes();
    applyQuery();
  });
  on("filter", () => { raw.anchorEvent = null; raw.focusTime = null; refreshPickerScopes(); applyQuery(); });
  on("busy", busy => {
    $("query-form").querySelector("button[type=submit]").disabled = busy;
    $("clear-query").disabled = busy;
    $("device-all").disabled = busy;
    $("analysis-picker").disabled = busy;
    $("analysis-text").disabled = busy;
    $("event-discovery").inert = busy;
    for (const button of presetButtons.values()) button.disabled = busy;
    for (const {button} of deviceButtons.values()) button.disabled = busy;
    $("download").disabled = busy || !raw.viewRows.length;
  });
  onLanguageChange(restoreLocale);
  refreshPickerScopes();
}

export function activateRawLogs() {
  applyQuery();
}
