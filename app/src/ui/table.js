/* Record tables shared by the activity and communication views: fixed columns, row selection, provenance cells. */
import {localize, uiLabel} from "../i18n.js";
import {deviceArt, deviceName, el, formatDate, formatTime, lineLabel} from "./dom.js";
import {displaySource} from "./store.js";

const utcFmt = new Intl.DateTimeFormat("en-GB", {timeZone: "UTC", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", fractionalSecondDigits: 3});

/** KST date-time on the first line, UTC clock on the second. */
export function timeCell(ts) {
  return el("td", {class: "cell-time"},
    el("span", {class: "cell-kst", text: formatDate(ts) + " " + formatTime(ts)}),
    el("span", {class: "cell-utc", text: "UTC " + utcFmt.format(ts)}));
}

export function deviceCell(key, label) {
  const cell = el("td", {class: "cell-device", title: label || deviceName(key)});
  const art = deviceArt(key);
  art.classList.add("device-avatar-small");
  cell.append(art, el("span", {text: label || deviceName(key)}));
  return cell;
}

export function identifierCell(primary, all = []) {
  const cell = el("td", {class: "cell-id"});
  if (!primary) {
    cell.append(el("span", {class: "cell-empty", text: "—"}));
    return cell;
  }
  const code = el("code", {text: primary.value});
  if (primary.label) cell.append(el("small", {text: primary.label}));
  cell.append(code);
  if (all.length > 1) cell.title = all.map(item => (item.label ? item.label + " " : "") + item.value).join("\n");
  return cell;
}

/** Source file (basename, full path in the tooltip) and line number cells for an evidence event. */
export function sourceCells(event) {
  if (!event) return [el("td", {class: "cell-file"}, el("span", {class: "cell-empty", text: "—"})), el("td", {class: "cell-num"})];
  const source = displaySource(event);
  const name = source.path.split("/").pop();
  return [
    el("td", {class: "cell-file", title: source.path}, el("code", {text: name})),
    el("td", {class: "cell-num", title: localize("원문 ", "Source ") + lineLabel(event)}, el("code", {text: event.endLine > event.line ? event.line + "–" + event.endLine : String(event.line)}))
  ];
}

export function textCell(text, className = "") {
  return el("td", {class: className, title: text, text});
}

export function tagCell(text, className, data) {
  return el("td", {class: "cell-tag"}, el("span", {class: "tag " + className, text, data}));
}

export const RECORD_COLUMNS = {
  index: ["#", "#"], time: ["시각 (KST · UTC)", "Time (KST · UTC)"], device: ["기기", "Device"], identifier: ["식별자", "Identifier"],
  event: ["이벤트", "Event"], method: ["방식", "Method"], status: ["상태", "Status"], protocol: ["프로토콜", "Protocol"],
  stage: ["유형", "Type"], file: ["출처 파일", "Source file"], line: ["행", "Line"]
};

/**
 * Build a selectable record table.
 * columns: keys of RECORD_COLUMNS; rows: [{record, cells:[td…]}]; onSelect(record, tr) runs after aria-selected is updated.
 */
export function recordTable({columns, rows, selectedId, idOf, onSelect, dataKey}) {
  const table = el("table", {class: "record-table"});
  const head = el("tr");
  for (const key of columns) head.append(el("th", {class: "col-" + key, text: localize(...RECORD_COLUMNS[key]), attrs: {scope: "col"}}));
  table.append(el("thead", {}, head));
  const body = el("tbody");
  const select = (row, record) => {
    for (const other of body.children) other.setAttribute("aria-selected", String(other === row));
    onSelect(record, row);
  };
  for (const {record, cells} of rows) {
    const row = el("tr", {tabIndex: 0, data: {[dataKey]: idOf(record)}, attrs: {"aria-selected": String(idOf(record) === selectedId)}});
    row.append(...cells);
    row.addEventListener("click", () => select(row, record));
    row.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(row, record); }
      if (event.key === "ArrowDown" && row.nextElementSibling) { event.preventDefault(); row.nextElementSibling.focus(); }
      if (event.key === "ArrowUp" && row.previousElementSibling) { event.preventDefault(); row.previousElementSibling.focus(); }
    });
    body.append(row);
  }
  table.append(body);
  return table;
}

/** Human label for an identifier category used by activity records ("request:…", "clip-session:…"). */
const IDENTIFIER_LABELS = {
  request: ["요청 ID", "Request ID"], "clip-session": ["CLIP 세션 ID", "CLIP session ID"], messageid: ["메시지 ID", "Message ID"],
  deviceid: ["기기 ID", "Device ID"], correlationid: ["상관 ID", "Correlation ID"], traceid: ["트레이스 ID", "Trace ID"],
  sessionid: ["세션 ID", "Session ID"], conversationid: ["대화 ID", "Conversation ID"], interactionid: ["상호작용 ID", "Interaction ID"],
  eventid: ["이벤트 ID", "Event ID"], commandid: ["명령 ID", "Command ID"], userid: ["사용자 ID", "User ID"], homeid: ["홈 ID", "Home ID"],
  accountid: ["계정 ID", "Account ID"], deviceuuid: ["기기 UUID", "Device UUID"]
};
export function splitIdentifier(key) {
  const at = key.indexOf(":");
  const category = at < 0 ? "" : key.slice(0, at);
  const value = at < 0 ? key : key.slice(at + 1);
  const label = IDENTIFIER_LABELS[category] ? localize(...IDENTIFIER_LABELS[category]) : category ? uiLabel(category) : "";
  return {label, value};
}
