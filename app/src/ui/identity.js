/* Device identity panel: every address and identifier observed for a device, with counts and first-seen source lines. */
import {buildCommunicationSummaries} from "../engine/index.js";
import {localize, onLanguageChange, uiLabel} from "../i18n.js";
import {$, deviceArt, deviceName, displayCount, el, formatDateTime, lineLabel} from "./dom.js";
import {openCommunicationScope, prioritizeEndpoints} from "./communications.js";
import {displaySource, on, state} from "./store.js";

const ui = {groups: [], byId: new Map(), recordById: new Map(), selected: null};

const groupName = group => group.deviceLabel || deviceName(group.device);

function factLabel(label) {
  if (label.startsWith("Matter 노드 ID (Fabric ")) return localize(label, label.replace("Matter 노드 ID", "Matter node ID"));
  return uiLabel(label);
}

function earliestRecord(item) {
  let best = null;
  for (const id of item.recordIds) {
    const record = ui.recordById.get(id);
    if (record && (!best || record.ts < best.ts)) best = record;
  }
  return best;
}

function originOf(record) {
  const event = record?.evidence?.[0]?.event;
  if (!event) return null;
  const path = displaySource(event).path;
  return {text: path.split("/").pop() + " / " + lineLabel(event), path: path + " / " + lineLabel(event), event};
}

/** Identifiers first (MAC before others), then addresses in the same priority the communications summary uses. */
export function identityEntries(group) {
  const identifiers = [...group.identifiers].sort((a, b) => Number(b.kind === "mac") - Number(a.kind === "mac") || b.count - a.count);
  const endpoints = prioritizeEndpoints(group.endpoints);
  return [...identifiers.map(item => ({...item, type: "identifier"})), ...endpoints.map(item => ({...item, type: "endpoint"}))];
}

function scopeFor(group, item) {
  return {key: group.id + "|" + item.type + "|" + item.key, label: () => groupName(group) + " / " + factLabel(item.label) + " " + item.value, recordIds: item.recordIds};
}

function renderDevices() {
  const host = $("identity-devices");
  host.replaceChildren();
  $("identity-count").textContent = ui.groups.length ? displayCount(ui.groups.length) + localize("개 기기", ui.groups.length === 1 ? " device" : " devices") : "";
  if (!ui.groups.length) {
    host.append(el("p", {class: "minor identity-empty", text: localize("로그를 불러오면 기기별 식별자가 정리됩니다.", "Load logs to collect identifiers per device.")}));
    return;
  }
  for (const group of ui.groups) {
    const total = group.identifiers.length + group.endpoints.length;
    const button = el("button", {type: "button", class: "identity-device", data: {identityDevice: group.id}, attrs: {"aria-pressed": String(group.id === ui.selected)}});
    const art = deviceArt(group.device);
    art.classList.add("device-avatar-small");
    button.append(art,
      el("span", {class: "identity-device-name", text: groupName(group)}),
      el("span", {class: "identity-device-count", text: localize("식별자 " + displayCount(total), displayCount(total) + (total === 1 ? " identifier" : " identifiers")) + ", " + localize("기록 " + displayCount(group.count) + "건", displayCount(group.count) + (group.count === 1 ? " record" : " records"))}));
    button.addEventListener("click", () => { ui.selected = group.id; renderDevices(); renderDetail(); });
    host.append(button);
  }
}

function copyIdentity(group) {
  const lines = [groupName(group), ...identityEntries(group).map(item => {
    const origin = originOf(earliestRecord(item));
    return [factLabel(item.label), item.value, displayCount(item.count), origin ? origin.path : ""].join("\t");
  })];
  const text = lines.join("\n");
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).catch(() => {});
}

function renderDetail() {
  const host = $("identity-detail");
  host.replaceChildren();
  const group = ui.byId.get(ui.selected);
  if (!group) return;
  const executions = group.id === group.device ? state.analysis.executions.filter(record => record.device === group.device).length : 0;
  const head = el("div", {class: "identity-head"}, deviceArt(group.device),
    el("div", {class: "record-body"}, el("h3", {text: groupName(group)}),
      el("span", {class: "record-meta", text: deviceName(group.device) + (group.deviceLabel ? " / " + uiLabel(group.deviceLabel) : "")})));
  host.append(head);
  const meta = el("dl", {class: "identity-meta"});
  const add = (label, value) => meta.append(el("dt", {text: label}), el("dd", {text: value}));
  add(localize("최초 관측", "First seen"), formatDateTime(group.firstTs));
  add(localize("최종 관측", "Last seen"), formatDateTime(group.lastTs));
  add(localize("관련 기록", "Records"), localize("통신 " + displayCount(group.count) + ", 실행 " + displayCount(executions), displayCount(group.count) + " communication, " + displayCount(executions) + " activity"));
  host.append(meta);

  const entries = identityEntries(group);
  if (!entries.length) {
    host.append(el("p", {class: "minor", text: localize("이 기기에서 관측된 주소/식별자가 없습니다.", "No addresses or identifiers were observed for this device.")}));
  } else {
    const table = el("table", {class: "identity-table"});
    table.append(el("thead", {}, el("tr", {}, el("th", {text: localize("식별자", "Identifier")}), el("th", {text: localize("값 / 최초 관측 위치", "Value / first seen at")}), el("th", {class: "cell-num", text: localize("건수", "Count")}))));
    const body = el("tbody");
    for (const item of entries) {
      const first = earliestRecord(item);
      const origin = originOf(first);
      const open = el("button", {type: "button", class: "identity-origin", text: origin ? origin.text : localize("기록 보기", "View records"),
        title: (origin ? origin.path + "\n" : "") + localize("이 식별자가 기록된 통신 기록 보기", "Show communication records containing this identifier")});
      open.addEventListener("click", () => openCommunicationScope(scopeFor(group, item), first?.id ?? null));
      const value = el("td", {class: "identity-value"}, el("code", {text: item.value}), open);
      body.append(el("tr", {data: {identityKind: item.kind}}, el("th", {attrs: {scope: "row"}, text: factLabel(item.label)}), value,
        el("td", {class: "cell-num", text: displayCount(item.count)})));
    }
    table.append(body);
    host.append(el("div", {class: "identity-table-wrap"}, table));
  }
  const actions = el("div", {class: "identity-actions"});
  const copy = el("button", {type: "button", class: "subtle-btn", text: localize("식별자 복사", "Copy identifiers")});
  copy.addEventListener("click", () => copyIdentity(group));
  const records = el("button", {type: "button", class: "pill", text: localize("통신 기록 보기", "View records")});
  records.addEventListener("click", () => openCommunicationScope({key: group.id + "|device", label: () => groupName(group) + localize(" 통신 기록", " communication records"), recordIds: group.recordIds}));
  actions.append(copy, records);
  host.append(actions);
}

/** Called by the record tables when a row is selected so the panel follows the current device. */
export function setIdentityDevice(key) {
  if (!key) return;
  const id = ui.byId.has(key) ? key : ui.groups.find(group => group.device === key)?.id;
  if (!id || ui.selected === id) return;
  ui.selected = id;
  renderDevices();
  renderDetail();
}

export function bindIdentity() {
  on("analysis", analysis => {
    ui.groups = buildCommunicationSummaries(analysis.communications);
    ui.byId = new Map(ui.groups.map(group => [group.id, group]));
    ui.recordById = new Map(analysis.communications.map(record => [record.id, record]));
    if (!ui.byId.has(ui.selected)) ui.selected = ui.groups[0]?.id || null;
    renderDevices();
    renderDetail();
  });
  on("busy", busy => { $("identity-panel").inert = busy; });
  onLanguageChange(() => { renderDevices(); renderDetail(); });
  renderDevices();
  renderDetail();
}
