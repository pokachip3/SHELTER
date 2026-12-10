/* Shared rendering for evidence lists, tags and hub-log field summaries. */
import {hubLogTypes} from "../engine/index.js";
import {displayTimeAssumption, localize, uiLabel} from "../i18n.js";
import {displayRaw, el, formatDateTime, formatDate, formatTime, lineLabel} from "./dom.js";
import {displaySource} from "./store.js";

export const EXECUTION_METHODS = {
  voice: ["음성 명령", "Voice command"], app: ["ThinQ 앱", "ThinQ app"],
  routine: ["자동화", "Automation"], local: ["기기 직접 조작", "On-device control"],
  unknown: ["방식 미확인", "Unknown method"]
};
export const executionMethodName = key => localize(...(EXECUTION_METHODS[key] || EXECUTION_METHODS.unknown));

export const COMMUNICATION_PROTOCOLS = {mdns: "mDNS", tcp: "TCP", webrtc: "WebRTC", matter: "Matter", thread: "Thread", zigbee: "Zigbee", dhcp: "DHCP", https: "HTTPS", mqtt: "MQTT", lan: "LAN", websocket: "WebSocket", bluetooth: "Bluetooth"};
export const COMMUNICATION_STAGES = {
  discovery: ["기기 발견", "Device discovery"], connection: ["연결", "Connection"],
  session: ["세션 수립", "Session established"], sent: ["송신", "Sent"],
  attempt: ["연결 시도", "Connection attempt"], socket: ["소켓 등록", "Socket registration"],
  endpoint: ["주소 쌍 기록", "Endpoint pair recorded"], received: ["수신", "Received"],
  reported: ["상태 보고", "State report"], rejoin: ["재가입", "Rejoin"],
  lease: ["주소 할당", "Address assignment"], closed: ["연결 종료", "Connection closed"],
  diagnostic: ["네트워크 진단", "Network diagnostics"], listener: ["수신 대기 설정", "Listening configuration"]
};
export const protocolName = key => COMMUNICATION_PROTOCOLS[key] || localize("방식 미확인", "Unknown method");
export const communicationStageName = key => COMMUNICATION_STAGES[key] ? localize(...COMMUNICATION_STAGES[key]) : localize("통신 기록", "Communication record");

export function executionTags(record) {
  const tags = el("div", {class: "tags"});
  tags.append(el("span", {class: "tag tag-method", text: executionMethodName(record.method), data: {method: record.method}}),
    el("span", {class: "tag tag-status", text: uiLabel(record.statusLabel), data: {status: record.status}}));
  return tags;
}

export function networkTags(record) {
  const tags = el("div", {class: "tags"});
  tags.append(el("span", {class: "tag tag-protocol", text: protocolName(record.protocol), data: {protocol: record.protocol}}),
    el("span", {class: "tag tag-stage", text: communicationStageName(record.stage), data: {stage: record.stage}}));
  return tags;
}

/**
 * Append a clickable evidence list with a shared raw-text panel.
 * `kind` namespaces the data attributes so language refresh can restore the expanded item.
 */
export function appendEvidence(panel, evidenceItems, kind) {
  const list = el("div", {class: "evidence-list"});
  const location = el("div", {class: "evidence-location", id: kind + "-evidence-location"});
  const raw = el("pre", {class: "evidence-raw", id: kind + "-evidence-raw", tabIndex: 0});
  const rawPanel = el("div", {class: "evidence-raw-panel", hidden: true}, location, raw);
  const hint = el("p", {class: "minor evidence-hint", text: localize("로그를 선택하면 해당 파일의 원문과 줄 번호가 표시됩니다.", "Select a log to see the original text and line numbers.")});

  for (const [index, evidence] of evidenceItems.entries()) {
    const event = evidence.event;
    const source = displaySource(event);
    const item = el("button", {type: "button", class: "evidence-item", data: {[kind + "EvidenceIndex"]: String(index), ...(evidence.stage ? {stage: evidence.stage} : {})},
      attrs: {"aria-expanded": "false", "aria-controls": raw.id}});
    if (evidence.lineOrigin) item.dataset.origin = evidence.lineOrigin;
    item.append(el("strong", {class: "evidence-label", text: uiLabel(evidence.label)}),
      el("span", {class: "evidence-time", text: formatDateTime(event.ts)}),
      el("span", {class: "evidence-path", text: source.path + " · " + lineLabel(event)}));
    item.addEventListener("click", () => {
      const opening = item.getAttribute("aria-expanded") !== "true";
      for (const row of list.children) row.setAttribute("aria-expanded", String(opening && row === item));
      rawPanel.hidden = !opening;
      hint.hidden = opening;
      if (!opening) return;
      location.textContent = source.path + " · " + lineLabel(event) + " · " + formatDateTime(event.ts);
      raw.textContent = displayRaw(String(event.raw ?? event.message));
    });
    list.append(item);
  }
  panel.append(list, hint, rawPanel);
}

export function addEvidenceAction(panel, text, callback) {
  const bar = el("div", {class: "evidence-actions"});
  bar.append(el("button", {type: "button", class: "pill", text, on: {click: callback}}));
  panel.append(bar);
}

export function identityChip(label, text, target = false) {
  return el("span", {class: "identity-chip" + (target ? " target" : "")}, el("small", {text: label}), el("span", {text}));
}

/** Structured fields extracted for raw-log rows of known hub log types. */
export function hubLogFields(event) {
  const type = event.hubLogType;
  const body = event.message;
  const fields = [];
  const add = (ko, en, value) => {
    if (value !== undefined && value !== null && value !== "") fields.push([localize(ko, en), String(value)]);
  };
  if (event.pid) add("프로세스 PID", "Process PID", event.pid);
  if (event.tid) add("스레드 TID", "Thread TID", event.tid);
  if (type?.startsWith("monitor.")) {
    add("재생 상태값", "Recorded playback state", /\bplay\[([^\]]+)\]/.exec(body)?.[1]);
    add("볼륨 설정값", "Volume setting", /\bvol\[(\d+)\]/.exec(body)?.[1]);
    if (type === "monitor.bt") {
      add("전원 상태값", "Recorded power state", /\bpower\[(\d+)\]/.exec(body)?.[1]);
      add("검색 상태값", "Recorded discovery state", /\bdiscov\[(\d+)\]/.exec(body)?.[1]);
      add("연결 상태값", "Recorded connection state", /\bconn\[(\d+)/.exec(body)?.[1]);
      add("전송 상태값", "Recorded transport state", /\btrans\[([^\]]+)\]/.exec(body)?.[1]);
    }
  } else if (type === "health.clip") {
    const wifi = body.split("\n").find(line => line.startsWith("WIFI==>"));
    add("Wi-Fi 인터페이스", "Wi-Fi interface", /WIFI==>\s*(\S+)/.exec(wifi || "")?.[1]);
    add("SSID", "SSID", /ESSID:"([^"]*)"/.exec(wifi || "")?.[1]);
    add("링크 품질", "Link quality", /Link Quality=(\d+\/\d+)/.exec(wifi || "")?.[1]);
    add("수신 신호", "Signal strength", /Signal level=(-?\d+\s*dBm)/i.exec(wifi || "")?.[1]);
    for (const line of body.split("\n")) {
      const active = /^(CLIP|BT)==>\s*Active:\s*([^\n]+?)(?=\s+since\s|\s+Main PID:|$)/.exec(line);
      if (!active) continue;
      add(active[1] + " 서비스 상태", active[1] + " service state", active[2]);
      add(active[1] + " PID", active[1] + " PID", /\bMain PID:\s*(\d+)/.exec(line)?.[1]);
    }
  } else if (type === "cpc.socket") {
    const socket = /\bEndpoint socket #(\d+): Client (connected|disconnected)\b(?:\.\s*(\d+)\s+connection\(s\))?/i.exec(body);
    add("내부 소켓 채널", "Internal socket channel", socket?.[1]);
    add("로컬 클라이언트 상태", "Local client state", socket?.[2]);
    add("내부 연결 수", "Internal connection count", socket?.[3]);
  } else if (type === "cpc.config") {
    for (const version of body.matchAll(/\[(CPCd|Library API|RCP Protocol) v([\d.]+)\]/g)) add(version[1], version[1], version[2]);
    const setting = /^\s*(?:\[[^\]]+\]\s*\w+\s*:\s*)?(uart_\w+)\s*=\s*(\S[^\n]*)/i.exec(body);
    if (setting) add(setting[1], setting[1], setting[2]);
  } else if (type === "homey.resources" || type === "homey.liveness") {
    const line = body.split("\n", 1)[0];
    const start = line.indexOf("{");
    let data = null;
    try { if (start >= 0) data = JSON.parse(line.slice(start)); } catch { /* see raw text */ }
    if (type === "homey.resources" && data) {
      add("CPU 사용률 (%)", "CPU usage (%)", data.cpuUsage);
      add("CPU 온도 (°C)", "CPU temperature (°C)", data.cpuTemperature);
      add("CPU 클럭 (Hz)", "CPU clock (Hz)", data.cpuClock);
      add("메모리 사용량", "Memory usage", data.memUsage);
    }
    if (type === "homey.liveness" && Array.isArray(data?.devices)) {
      add("기록된 감시 대상 수", "Listed monitored devices", data.devices.length);
      add("기록상의 온라인 수", "Reported online devices", data.devices.filter(device => device?.state === "online").length);
    }
  } else if (type === "homey.error") {
    add("관리 모듈", "Management module", /^\s*Homey\s+\[(?:err|error)\]\[([^\]]+)\]/i.exec(body)?.[1]);
    add("로그 상태 코드", "Recorded status code", /\bStatus:\s*(\d{3})\b/.exec(body)?.[1]);
  } else if (type === "kernel.wifi") {
    add("검색 요청 인터페이스", "Scan interface", /\bwlan:\s+(\w+)\s+START SCAN\b/i.exec(body)?.[1]);
    add("검색된 AP 수", "Scanned access points", /\bscanned AP count=(\d+)/i.exec(body)?.[1]);
  } else if (type === "system.dhcp") {
    const lease = /\b(dhcp[46])\s+\(([^)]*)\):\s*state changed\s+([^\n,]+)/i.exec(body);
    add("프로토콜", "Protocol", lease?.[1]);
    add("인터페이스", "Interface", lease?.[2]);
    add("리스 상태", "Lease state", lease?.[3]);
    add("주소", "Address", /\baddress=([^\s,;]+)/i.exec(body)?.[1]);
  } else if (type === "system.service") {
    const job = /^(Starting|Started|Finished|Stopping|Stopped|Failed)\s+([^\n]+)/i.exec(body);
    add("작업 단계", "Task stage", job?.[1]);
    add("대상 설명", "Task description", job?.[2]);
  } else if (type === "thread.poll") {
    add("송신 노드 단축 주소", "Sender short address", /\bsrc:(0x[0-9a-f]+)/i.exec(body)?.[1]);
    add("대기 메시지 수", "Queued messages", /\bqed_msgs:(\d+)/i.exec(body)?.[1]);
    add("수신 신호 (dBm)", "RSS (dBm)", /\brss:(-?\d+)/i.exec(body)?.[1]);
    add("ACK Frame Pending", "ACK Frame Pending", /\back-fp:(\d+)/i.exec(body)?.[1]);
  }
  if (event.service === "kernel") add("커널 부팅 후 경과 시간 (초)", "Kernel time since boot (s)", /^\s*\[\s*(\d+\.\d+)\]/.exec(body)?.[1]);
  if (event.service === "otbr-agent") add("Thread 내부 경과 시간", "Thread elapsed time", /^\s*(\d+d\.\d{2}:\d{2}:\d{2}\.\d+|\d{2}:\d{2}:\d{2}\.\d+)/.exec(body)?.[1]);
  return fields;
}

export function appendHubLogDetails(container, event) {
  const fields = hubLogFields(event);
  if (fields.length) {
    const summary = el("div", {class: "identity-row"});
    for (const [label, value] of fields) summary.append(identityChip(label, value));
    container.append(summary);
  }
  if (event.timeEvidence) {
    container.append(el("p", {text: localize("적용 시각 · ", "Timestamp used · ") + uiLabel(event.timeEvidence) + " · " + event.innerTime}));
  }
  if (Number.isFinite(event.headerTs)) {
    const clock = formatDate(event.headerTs) + " " + formatTime(event.headerTs) + " KST";
    const assumption = event.headerTimeAssumption ? " · " + displayTimeAssumption(event.headerTimeAssumption) : "";
    container.append(el("p", {text: localize("외부 헤더 시각 · ", "Outer header time · ") + clock + assumption}));
  }
  if (event.kernelClockBoundary) {
    container.append(el("p", {text: localize("직전 기록의 외부 시각이 보정된 구간입니다. 해당 원문은 분석 파일의 날짜 미확정 항목에 있습니다.",
      "The outer clock was corrected after the preceding records. Their original text is available under unresolved dates in Source files.")}));
  }
}

export const hubLogTypeLabel = key => (hubLogTypes[key] ? uiLabel(hubLogTypes[key][0]) : "");
