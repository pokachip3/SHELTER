/* Device communications: per-device summary cards, drill-down list and record details. */
import {buildCommunicationSummaries, communicationDevice, communicationDeviceLabel, dayFor} from "../engine/index.js";
import {localize, onLanguageChange, uiLabel} from "../i18n.js";
import {$, dayLabel, deviceArt, deviceName, displayCount, el, formatDate, formatDateTime, formatTime, setSelectOptions} from "./dom.js";
import {addEvidenceAction, appendEvidence, communicationStageName, networkTags, protocolName} from "./evidence.js";
import {openExecutionRecord} from "./executions.js";
import {setIdentityDevice} from "./identity.js";
import {router} from "./router.js";
import {inAnalysisDay, includeLinkedDay, on, state} from "./store.js";
import {deviceCell, identifierCell, recordTable, sourceCells, tagCell, textCell, timeCell} from "./table.js";

const PAGE_SIZE = 20;
const ui = {records: [], filtered: [], summaries: [], deviceLabels: new Map(), drill: null, page: 0, selectedId: null};

function deviceFilterKey(record) {
  return record.deviceIdentity && communicationDevice(record) === "unknown" ? record.deviceIdentity : communicationDevice(record);
}

const filters = [
  ["communication-device", "모든 기기", deviceFilterKey, key => ui.deviceLabels.get(key) || deviceName(key)],
  ["communication-protocol", "모든 통신 방식", record => record.protocol, protocolName],
  ["communication-stage", "모든 유형", record => record.stage, communicationStageName]
];

function refreshFilterOptions() {
  for (const [id, emptyLabel, valueFor, labelFor] of filters) {
    const select = $(id);
    const values = [...new Set(ui.records.map(valueFor))];
    setSelectOptions(select, values.map(value => [value, labelFor(value)]), select.value, uiLabel(emptyLabel));
    select.disabled = state.busy || !values.length;
  }
}

export function applyCommunicationFilters() {
  const selected = filters.map(([id, , valueFor]) => [$(id).value, valueFor]);
  ui.filtered = ui.records.filter(record => inAnalysisDay(record.ts) && selected.every(([value, valueFor]) => !value || valueFor(record) === value));
  ui.summaries = buildCommunicationSummaries(ui.filtered);
  ui.page = 0;
  if (router.current === "communications") renderCommunications();
}

function communicationEndpoint(record) {
  if (record.sourceAddress && record.destinationAddress) return record.sourceAddress + " → " + record.destinationAddress;
  if (record.address && record.port) {
    const address = record.address.includes(":") && !record.address.startsWith("[") ? "[" + record.address + "]" : record.address;
    return address + ":" + record.port;
  }
  return record.address || record.destinationAddress || record.sourceAddress || record.mac || record.identifier || record.shortAddress || "";
}

const groupName = group => group.deviceLabel || deviceName(group.device);
const recordDeviceName = record => communicationDeviceLabel(record) || deviceName(communicationDevice(record));

function observationPeriod(first, last) {
  if (first === last) return formatDateTime(last);
  const firstDate = formatDate(first);
  const lastDate = formatDate(last);
  if (firstDate !== lastDate) return localize("최초 ", "First ") + firstDate + localize(" · 마지막 ", " · Last ") + lastDate + " KST";
  return lastDate + " " + formatTime(first) + " ~ " + formatTime(last) + " KST";
}

function syncDrill() {
  const key = ui.drill?.key;
  for (const button of $("communication-summary").querySelectorAll("[data-summary-scope]")) {
    button.setAttribute("aria-pressed", String(button.dataset.summaryScope === key));
  }
}

export function prioritizeEndpoints(items) {
  const priority = {assigned: 0, advertised: 0, destination: 1, "rtc-peer": 2, "rtc-local": 3, response: 4, observed: 5, listener: 6};
  const ordered = [...items].sort((left, right) => (priority[left.role] ?? 6) - (priority[right.role] ?? 6) || Number(left.scope === "hostname") - Number(right.scope === "hostname"));
  const seen = new Set();
  const firstByRole = [];
  const remainder = [];
  for (const item of ordered) {
    (seen.has(item.role) ? remainder : firstByRole).push(item);
    seen.add(item.role);
  }
  return firstByRole.concat(remainder);
}

function factLabel(label) {
  if (label.startsWith("Matter 노드 ID (Fabric ")) return localize(label, label.replace("Matter 노드 ID", "Matter node ID"));
  return uiLabel(label);
}

function detailValue(item) {
  switch (item.label) {
    case "프라이버시 모드 요청": return item.value === "켜기" ? localize("켜기", "Turn on") : localize("끄기", "Turn off");
    case "프라이버시 모드 상태값": return item.value === "켜짐" ? localize("켜짐", "On") : localize("꺼짐", "Off");
    case "TLS": return item.value === "사용" ? localize("사용", "Enabled") : localize("로그에 미표시", "Unspecified in log");
    case "앱 처리 결과": return localize(item.value, "Unsupported (skip unsupported)");
    case "상태 대상":
    case "기기 식별 근거": return uiLabel(item.value);
    default: return item.value;
  }
}

function drillButton(text, scope, className = "") {
  const button = el("button", {type: "button", class: className, text, data: {summaryScope: scope.key}, attrs: {"aria-controls": "communication-history", "aria-pressed": "false"}});
  button.addEventListener("click", () => selectDrill(scope));
  return button;
}

function appendFacts(facts, group, title, items, limit, type) {
  if (!items.length) return;
  const block = el("div", {class: "communication-fact-group"}, el("h4", {text: title}));
  function factList(entries) {
    const list = el("ul", {class: "communication-fact-list"});
    for (const item of entries) {
      const button = drillButton(undefined, {key: group.id + "|" + type + "|" + item.key, label: () => groupName(group) + " · " + factLabel(item.label) + " " + item.value, recordIds: item.recordIds});
      if (type === "endpoint") button.dataset.summaryEndpoint = item.value; else button.dataset.summaryIdentifier = item.value;
      button.append(el("span", {class: "communication-fact-content"}, el("span", {class: "communication-fact-kind", text: factLabel(item.label)}), el("code", {text: item.value})),
        el("span", {class: "communication-fact-count", text: displayCount(item.count) + localize("건", item.count === 1 ? " record" : " records")}));
      list.append(el("li", {class: "communication-fact"}, button));
    }
    return list;
  }
  block.append(factList(items.slice(0, limit)));
  if (items.length > limit) {
    block.append(el("details", {class: "communication-fact-more"}, el("summary", {text: localize(displayCount(items.length - limit) + "개 더 보기", "Show " + displayCount(items.length - limit) + " more")}), factList(items.slice(limit))));
  }
  facts.append(block);
}

function summaryCard(group) {
  const card = el("article", {class: "communication-device-card", data: {summaryDevice: group.device}});
  const period = el("div", {class: "communication-observation", text: observationPeriod(group.firstTs, group.lastTs),
    title: localize("최초 관찰 ", "First observed ") + formatDateTime(group.firstTs) + localize(" / 마지막 관찰 ", " / Last observed ") + formatDateTime(group.lastTs)});
  card.append(el("div", {class: "communication-device-header"}, deviceArt(group.device),
    el("div", {}, el("h3", {text: groupName(group)}), period),
    el("span", {class: "communication-device-total", text: displayCount(group.count) + localize("건", group.count === 1 ? " record" : " records")})));
  const protocols = el("div", {class: "communication-mix"});
  for (const item of group.protocols) {
    const button = drillButton(protocolName(item.key) + " " + displayCount(item.count), {key: group.id + "|protocol|" + item.key, label: () => groupName(group) + " · " + protocolName(item.key), recordIds: item.recordIds});
    button.dataset.summaryProtocol = item.key;
    protocols.append(button);
  }
  card.append(protocols);
  const facts = el("div", {class: "communication-device-facts"});
  appendFacts(facts, group, localize("주소·포트", "Addresses and ports"), prioritizeEndpoints(group.endpoints), 3, "endpoint");
  appendFacts(facts, group, localize("MAC·식별자", "MAC addresses and identifiers"), [...group.identifiers].sort((a, b) => Number(b.kind === "mac") - Number(a.kind === "mac")), group.endpoints.length ? 1 : 3, "identifier");
  if (!group.endpoints.length && !group.identifiers.length) facts.append(el("span", {class: "minor", text: localize("주소·식별자 미확인", "No addresses or identifiers found")}));
  card.append(facts);
  const open = drillButton(localize("기록 보기", "View records"), {key: group.id + "|device", label: () => groupName(group) + localize(" 통신 기록", " communication records"), recordIds: group.recordIds}, "pill");
  open.dataset.summaryRecords = group.id;
  card.append(el("div", {class: "communication-device-actions"}, open));
  return card;
}

function renderSummary() {
  const host = $("communication-device-overview");
  const summary = ui.summaries;
  const knownGroups = summary.filter(group => group.id !== "unknown").length;
  const unknownRecords = summary.find(group => group.id === "unknown")?.count || 0;
  $("communication-summary-count").textContent = summary.length ? displayCount(knownGroups) + localize("개 기기 유형", knownGroups === 1 ? " device type" : " device types") +
    (unknownRecords ? localize(" · 기기 미확인 " + displayCount(unknownRecords) + "건", " · " + displayCount(unknownRecords) + (unknownRecords === 1 ? " record with unknown device" : " records with unknown devices")) : "") : "";
  $("communication-show-all").disabled = !summary.length;
  $("communication-total").textContent = displayCount(ui.filtered.length) + localize("개 기록", ui.filtered.length === 1 ? " record" : " records");
  host.replaceChildren();
  if (!summary.length) {
    const message = !state.sources.length ? localize("로그를 불러오면 기기별 통신 요약이 표시됩니다.", "Load logs to see communication summaries by device.") :
      ui.records.length ? localize("선택한 조건에 해당하는 통신 기록이 없습니다.", "No communication records match the selected filters.") :
        localize("선택한 로그에서 주소·연결·송수신을 식별할 수 있는 기록을 찾지 못했습니다.", "No address, connection, or message transfer records were identified in the selected logs.");
    host.append(el("p", {class: "list-empty", text: message}));
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const group of summary) fragment.append(summaryCard(group));
  host.append(fragment);
  syncDrill();
}

/** Open a set of communication records from another view (device identity panel). */
export function openCommunicationScope(scope, preferredId = null) {
  selectDrill(scope, preferredId);
}

function selectDrill(scope, preferredId = null) {
  ui.drill = scope;
  ui.selectedId = preferredId;
  ui.page = 0;
  syncDrill();
  if (router.current !== "communications") router.setView("communications");
  else renderHistory();
  $("communication-history-title").focus();
}

function recordsInDrill() {
  if (!ui.drill) return [];
  if (!ui.drill.recordIds) return ui.filtered;
  const ids = new Set(ui.drill.recordIds);
  return ui.filtered.filter(record => ids.has(record.id));
}

export function renderCommunications() {
  renderSummary();
  renderHistory();
}

function renderHistory() {
  const records = recordsInDrill();
  const section = $("communication-history");
  section.hidden = !ui.drill || !records.length;
  if (section.hidden) {
    $("communications-list").replaceChildren();
    $("communication-detail").replaceChildren();
    return;
  }
  $("communication-history-title").textContent = ui.drill.label();
  $("communication-history-count").textContent = displayCount(records.length) + localize("건 · 최신순", records.length === 1 ? " record · newest first" : " records · newest first");
  renderList(records);
}

function renderList(records) {
  const host = $("communications-list");
  const end = Math.max(0, records.length - ui.page * PAGE_SIZE);
  const start = Math.max(0, end - PAGE_SIZE);
  const page = records.slice(start, end).reverse();
  const totalPages = Math.ceil(records.length / PAGE_SIZE);
  $("communication-page-label").textContent = totalPages > 1 ? localize("", "Page ") + (ui.page + 1) + " / " + displayCount(totalPages) + localize("쪽", "") : "";
  $("communication-pages").hidden = totalPages <= 1;
  $("communication-prev").disabled = ui.page === 0;
  $("communication-next").disabled = ui.page + 1 >= totalPages;
  host.replaceChildren();
  if (!page.some(record => record.id === ui.selectedId)) ui.selectedId = page[0]?.id || null;
  if (page.length) {
    host.append(recordTable({
      columns: ["index", "time", "device", "identifier", "event", "protocol", "stage", "file", "line"],
      rows: page.map((record, offset) => communicationRow(record, ui.page * PAGE_SIZE + offset + 1)),
      selectedId: ui.selectedId,
      idOf: record => record.id,
      dataKey: "communicationId",
      onSelect(record) {
        ui.selectedId = record.id;
        renderDetails(record);
        setIdentityDevice(record.deviceIdentity || communicationDevice(record));
      }
    }));
  }
  const selected = page.find(record => record.id === ui.selectedId);
  renderDetails(selected);
  if (selected) setIdentityDevice(selected.deviceIdentity || communicationDevice(selected));
}

/** The identifier that best names the counterpart of a communication record. */
function communicationIdentifier(record) {
  if (record.identifier) return {label: "", value: String(record.identifier)};
  if (record.nodeId) return {label: "Matter", value: "0x" + String(record.nodeId).toUpperCase().replace(/^0X/, "")};
  if (record.mac) return {label: "MAC", value: String(record.mac)};
  const endpoint = communicationEndpoint(record);
  return endpoint ? {label: "", value: endpoint} : null;
}

function communicationRow(record, index) {
  return {record, cells: [
    el("td", {class: "cell-num", text: String(index)}),
    timeCell(record.ts),
    deviceCell(communicationDevice(record), recordDeviceName(record)),
    identifierCell(communicationIdentifier(record)),
    textCell(uiLabel(record.title), "cell-event"),
    tagCell(protocolName(record.protocol), "tag-protocol", {protocol: record.protocol}),
    tagCell(communicationStageName(record.stage), "tag-stage", {stage: record.stage}),
    ...sourceCells(record.evidence?.[0]?.event)
  ]};
}

function renderDetails(record) {
  const panel = $("communication-detail");
  panel.replaceChildren();
  panel.append(el("div", {class: "list-hdr"}, el("h2", {text: localize("통신 세부 정보", "Communication details")})));
  if (!record) {
    panel.append(el("p", {class: "list-empty", text: localize("통신 기록을 선택하면 주소와 근거 로그를 확인할 수 있습니다.", "Select a communication record to see addresses and evidence logs.")}));
    return;
  }
  panel.append(el("div", {class: "detail-summary"}, deviceArt(communicationDevice(record)),
    el("div", {class: "record-body"}, el("h3", {text: uiLabel(record.title)}),
      el("span", {class: "record-meta", text: recordDeviceName(record) + " · " + formatDateTime(record.ts)}), networkTags(record))));
  const fields = [
    [localize("출발지", "Source"), record.sourceAddress], [localize("목적지", "Destination"), record.destinationAddress],
    [localize("주소", "Address"), record.address], [localize("포트", "Port"), record.port],
    [localize("MAC 주소", "MAC address"), record.mac], [localize("기기·세션 ID", "Device or session ID"), record.identifier || record.threadPeer?.identifier],
    ...(record.details || []).map(item => [uiLabel(item.label), detailValue(item)])
  ].filter(([, value]) => value !== undefined && value !== null && value !== "");
  if (fields.length) {
    const metadata = el("dl", {class: "detail-meta"});
    for (const [name, value] of fields) metadata.append(el("dt", {text: name}), el("dd", {text: String(value)}));
    panel.append(metadata);
  }
  const execution = state.analysis.links.executionByCommunication.get(record.id);
  if (execution) {
    const label = localize("연결된 실행 기록 보기", "View linked activity record");
    addEvidenceAction(panel, inAnalysisDay(execution.ts) ? label : label + " · " + dayLabel(dayFor(execution.ts)), () => openExecutionRecord(execution));
  }
  panel.append(el("div", {class: "list-hdr"}, el("h3", {text: localize("근거 로그", "Evidence logs")})));
  const identityEvidence = record.threadPeer?.evidence || record.zigbeeIdentityEvidence || [];
  appendEvidence(panel, [...record.evidence, ...identityEvidence], "communication");
}

export function openCommunicationRecord(record) {
  includeLinkedDay(record.ts);
  if (!ui.filtered.includes(record)) {
    for (const [id] of filters) $(id).value = "";
    applyCommunicationFilters();
  }
  if (!ui.filtered.includes(record)) return;
  selectDrill({key: "execution-linked", label: () => localize("실행 기록에 연결된 통신", "Communications linked to this activity"), recordIds: [record.id]}, record.id);
}

export function restoreCommunicationLocale() {
  const expanded = $("communication-detail").querySelector('[data-communication-evidence-index][aria-expanded="true"]')?.dataset.communicationEvidenceIndex;
  refreshFilterOptions();
  if (router.current === "communications") {
    renderCommunications();
    if (expanded !== undefined) $("communication-detail").querySelector('[data-communication-evidence-index="' + expanded + '"]')?.click();
  }
}

export function bindCommunications() {
  for (const [id] of filters) {
    $(id).addEventListener("change", () => { ui.drill = null; applyCommunicationFilters(); });
  }
  $("communication-show-all").addEventListener("click", () => {
    selectDrill({key: "all", label: () => localize("전체 통신 기록", "All communication records"), recordIds: null});
  });
  $("communication-hide-history").addEventListener("click", () => {
    const previous = ui.drill?.key;
    ui.drill = null;
    renderHistory();
    syncDrill();
    const trigger = Array.from($("communication-summary").querySelectorAll("[data-summary-scope]")).find(button => button.dataset.summaryScope === previous);
    (trigger || $("communication-show-all")).focus();
  });
  for (const [id, step] of [["communication-prev", -1], ["communication-next", 1]]) {
    $(id).addEventListener("click", () => { ui.page += step; renderHistory(); });
  }
  on("analysis", analysis => {
    ui.records = analysis.communications;
    ui.deviceLabels = new Map(ui.records.filter(record => record.deviceIdentity && record.device === "unknown").map(record => [record.deviceIdentity, record.deviceLabel]));
    ui.drill = null;
    refreshFilterOptions();
    applyCommunicationFilters();
  });
  on("filter", () => { ui.drill = null; applyCommunicationFilters(); });
  on("busy", busy => {
    $("communications-pane").inert = busy;
    for (const [id] of filters) $(id).disabled = busy || $(id).options.length <= 1;
  });
  onLanguageChange(restoreCommunicationLocale);
  refreshFilterOptions();
  applyCommunicationFilters();
}

export function activateCommunications() {
  renderCommunications();
}

export const communicationRecords = () => ui.records;
