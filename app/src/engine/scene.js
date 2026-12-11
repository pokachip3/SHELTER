/* Scene simulation: direct observations, chronological replay steps built from execution/communication evidence,
 * and the floor-plan layout model (validation, example layout, item sizing). No DOM access.
 */
import {homeyContactCallback} from "./common.js";
import {communicationDevice} from "./communications.js";

/* ---- Direct observations kept outside command execution records ---- */
export function buildSceneObservations(events) {
  const observations = [];
  const playRequest = /\[VrStateManager::vr_send_play_audio_2_audio_service\(\d+\)\]\s+(?:\[[^\]]*\]\s+)*cmd:\s*play,\s*info:\s*TTS,\s*type:\s*wav,\s*[^\r\n]*?\bpath:\s*\/lg_rw\/tts\/(LG_TTS_\d+\.wav)(?=\s*(?:,|$))/i;

  for (const event of events) {
    if (!Number.isFinite(event.ts) || !Number.isInteger(event.line)) continue;
    const service = event.service || "";
    const fileName = event.fileName || "";
    const message = event.message || "";
    const file = event.fileId ?? event.filePath ?? fileName;
    const id = "obs-" + JSON.stringify([file, event.line]);

    if (/^homey-pro$/i.test(service) || /^homey-pro\.log(?:\.\d+)?$/i.test(fileName)) {
      const contact = homeyContactCallback.exec(message);
      if (!contact) continue;
      const identifier = contact[1].toLowerCase();
      const detected = contact[2].toLowerCase() === "true";
      const title = detected ? "도어 센서 문열림 감지" : "도어 센서 문열림 감지 해제";
      observations.push({
        id, ts: event.ts, device: "contact", observation: true, title, statusLabel: "센서 상태 관측",
        observationRole: "observed",
        evidence: [{event, stage: "state", label: title, lineDevice: "contact", lineIdentifier: identifier}]
      });
    } else if (/^clip(?:\.bin)?$/i.test(service) || /^clip\.log(?:\.\d+)?$/i.test(fileName)) {
      const playback = playRequest.exec(message);
      if (!playback) continue;
      const title = "허브 TTS 재생 요청 / " + playback[1];
      observations.push({
        id, ts: event.ts, device: "hub", observation: true, title, statusLabel: "TTS 재생 요청",
        observationRole: "origin",
        evidence: [{event, stage: "request", label: title, lineDevice: "hub", lineOrigin: "hub"}]
      });
    }
  }

  return observations;
}

export const EXECUTION_STAGE_LABELS = {
  intent: "제어 의도",
  request: "제어 요청",
  response: "응답",
  state: "상태 보고",
  context: "관련 기록"
};

export const COMMUNICATION_STAGE_LABELS = {
  discovery: "기기 발견",
  connection: "연결",
  session: "세션 수립",
  sent: "송신",
  received: "수신",
  reported: "상태 보고",
  attempt: "연결 시도",
  socket: "소켓 등록",
  endpoint: "주소 쌍 기록",
  rejoin: "재가입",
  lease: "주소 할당",
  closed: "연결 종료",
  context: "통신 근거"
};

/**
 * Build chronological playback steps.
 * `deviceName(key)` returns a display name for a device key (used only for endpoint labels).
 */
export function buildSceneReplay(executions, communications, observations = [], deviceName = key => key) {
  const byLine = new Map();

  function sourceLine(event) {
    const file = event.fileId ?? event.filePath;
    return file != null && Number.isInteger(event.line) ? JSON.stringify([file, event.line]) : event;
  }

  function endpoint(label, fields = {}) {
    return {label, ...fields};
  }

  function communicationPhase(record, item, primary) {
    const {protocol, device, identifier, stage} = record;
    const message = item.event.message ?? item.event.raw ?? "";
    const hub = endpoint("ThinQ ON 허브", {device: "hub"});
    const phone = endpoint("ThinQ 앱 (휴대폰)", {device: "phone"});
    if (protocol === "websocket" && stage === "received" && record.monitoringReceipt && primary) {
      return {stage, from: record.monitoringPeer === "hub" ? hub : endpoint("미식별 로컬 연결 상대"),
        to: phone, monitoringSubject: record.monitoringSubject,
        directionEvidence: record.evidence.filter(evidenceItem => evidenceItem !== item)};
    }
    if (protocol === "lan" && device === "camera" && primary && identifier) {
      const camera = endpoint(record.deviceLabel || "홈카메라", {device: "camera", identifier});
      if (stage === "sent" && /\blan control send:/.test(message)) {
        return {stage, from: phone, to: camera};
      }
      if (stage === "reported" && /\bmqtt_protocol protocol: 4\b/.test(message) && /\bfromCloud:\s*false\b/.test(message)) {
        return {stage, from: camera, to: phone};
      }
    }
    if (protocol === "matter" && stage === "session") {
      const peerDevice = device && device !== "unknown" && device !== "hub" ? device : null;
      const peer = endpoint(record.deviceLabel || (peerDevice ? deviceName(peerDevice) : "Matter 상대 노드"), {
        ...(peerDevice ? {device: peerDevice} : {}),
        ...(identifier ? {identifier} : {}),
        ...(record.destinationAddress ? {address: record.destinationAddress} : {})
      });
      if (item.label === "Sigma1 송신" && /\bSent Sigma1 msg\b/.test(message)) {
        return {stage: "sent", from: hub, to: peer};
      }
      if (item.label === "Sigma2 수신" && /\bReceived Sigma2 msg\b/.test(message)) {
        return {stage: "received", from: peer, to: hub};
      }
      if (primary) return {stage: "discovery"};
      return {stage: item.label === "세션 수립 결과" ? "session" : "context"};
    }
    if (protocol === "zigbee" && stage === "received" && record.zigbeeReceipt && primary) {
      const known = device && device !== "unknown" && device !== "hub";
      const sender = endpoint(record.deviceLabel || (known ? deviceName(device) : "Zigbee 송신 노드"), {
        ...(known ? {device} : {}), ...(identifier ? {identifier} : {}),
        address: record.shortAddress
      });
      const deviceProof = record.details?.find(field => field.label === "기기 식별 근거");
      return {stage, from: sender, to: hub,
        directionEvidence: [...record.evidence.filter(entry => entry !== item), ...(record.zigbeeIdentityEvidence || [])],
        identitySource: deviceProof?.value};
    }
    if (protocol === "zigbee" && stage === "sent" && record.zigbeeCommand && primary) {
      const known = device && device !== "unknown" && device !== "hub";
      const label = record.deviceLabel || (known ? deviceName(device) : "Zigbee 상대 노드");
      return {stage, from: hub, to: endpoint(label, {
        address: record.shortAddress, ...(identifier ? {identifier} : {}), ...(known ? {device} : {})
      }), directionEvidence: record.zigbeeIdentityEvidence || [],
        identitySource: record.details?.find(field => field.label === "기기 식별 근거")?.value};
    }
    if (protocol === "thread" && primary && record.sourceAddress && record.destinationAddress) {
      const sent = stage === "sent" && /\bSent IPv6 UDP msg\b/i.test(message);
      const received = stage === "received" && /\bReceived IPv6 UDP msg\b/i.test(message);
      if (sent || received) {
        const peer = record.threadPeer;
        const remoteFields = peer ? {device: peer.device, identifier: peer.identifier} : {};
        const remoteAddress = sent ? record.destinationAddress : record.sourceAddress;
        const remoteLabel = peer ? peer.label || deviceName(peer.device) :
          remoteAddress.toLowerCase().startsWith("[ff") ? "Thread 멀티캐스트 주소" : null;
        return {
          stage,
          from: endpoint(sent ? hub.label : remoteLabel || "Thread 출발지", {
            ...(sent ? {device: "hub"} : remoteFields), address: record.sourceAddress
          }),
          to: endpoint(received ? hub.label : remoteLabel || "Thread 목적지", {
            ...(received ? {device: "hub"} : remoteFields), address: record.destinationAddress
          }),
          directionEvidence: [...record.evidence.filter(evidenceItem => evidenceItem !== item), ...(peer?.evidence || [])]
        };
      }
    }
    return {stage: primary ? stage : "context"};
  }

  // The grouped command device is used for filtering. The map follows the current line and its own proof.
  function mapEvidence({record, item, kind, primary, phase}) {
    if (phase.from && phase.to) return undefined;
    const origin = item.lineOrigin || item.event.homeOrigin;
    const source = origin ? {device: origin, role: "origin"} : undefined;
    if (kind === "observation") {
      return item.lineDevice ? {device: item.lineDevice, identifier: item.lineIdentifier, role: record.observationRole} : source;
    }
    if (kind === "execution") {
      if (!item.lineDevice || item.stage === "intent") return source;
      const observed = item.stage === "state" || item.label === "센서 감지 기록" || item.label === "기기 본체 조작 로그";
      if (!observed && item.stage !== "request") return source;
      return {device: item.lineDevice, identifier: item.lineIdentifier, role: observed ? "observed" : "target"};
    }
    if (record.protocol === "matter" && (record.stage === "session" || record.stage === "discovery")) {
      return {device: "hub", role: "origin"};
    }
    if ((primary || record.protocol === "mdns") && record.device && record.device !== "unknown") {
      return {device: record.device, identifier: record.identifier, role: "observed"};
    }
    return source;
  }

  function mergeEvidence(main, groups) {
    const evidence = [];
    const seen = new Set();
    for (const item of [main, ...groups.flat()]) {
      if (!item.event) continue;
      const key = sourceLine(item.event);
      if (seen.has(key)) continue;
      seen.add(key);
      evidence.push(item);
    }
    return evidence;
  }

  function collect(records, kind) {
    for (const record of records) {
      const evidence = record.evidence || [];
      // The communication analyzer sorts evidence by timestamp after building each record.
      // Recover its anchor from the source row in the record ID.
      const anchor = kind === "communication" ? evidence.find(({event}) => {
        if (!event) return false;
        const file = event.fileId ?? event.filePath ?? event.fileName ?? "";
        return record.id?.startsWith("comm-" + file + "-" + event.line + "-" + record.protocol + "-");
      }) ?? evidence.find(({event}) => event?.ts === record.ts) ?? evidence[0] : null;
      for (const item of evidence) {
        if (!Number.isFinite(item.event?.ts)) continue;
        const primary = anchor === item;
        const phase = kind === "communication" ? communicationPhase(record, item, primary) : {stage: item.stage};
        const directed = Boolean(phase.from && phase.to);
        const lifecycle = record.protocol === "matter" &&
          (item.label === "동일 노드와 세션 시작" || item.label === "세션 수립 결과");
        const replayable = kind !== "communication" || primary || directed || lifecycle;
        const priority = directed ? 5 : kind === "observation" ? 4 :
          kind === "communication" && primary ? 3 : kind === "execution" ? 2 : replayable ? 1 : 0;
        const key = sourceLine(item.event);
        if (!byLine.has(key)) byLine.set(key, []);
        byLine.get(key).push({record, item, kind, primary, phase, priority, replayable});
      }
    }
  }

  function uniqueRecordIds(candidates, kind) {
    const ids = new Set();
    for (const candidate of candidates) {
      if (candidate.kind === kind && candidate.record.id != null) ids.add(candidate.record.id);
    }
    return ids.size === 1 ? ids.values().next().value : undefined;
  }

  collect(executions, "execution");
  collect(communications.filter(record => !record.diagnosticOnly), "communication");
  collect(observations, "observation");

  const replayLines = [...byLine.entries()].filter(([, candidates]) => candidates.some(candidate => candidate.replayable));
  return replayLines.map(([lineKey, candidates], index) => {
    candidates.sort((left, right) => right.priority - left.priority);
    const {record, item, kind, phase} = candidates[0];
    const executionId = uniqueRecordIds(candidates, "execution");
    const communicationId = record.protocol && record.id != null
      ? record.id : uniqueRecordIds(candidates, "communication");
    const execution = candidates.find(candidate => candidate.kind === "execution" && candidate.record.id === executionId);
    const device = kind === "communication" ? communicationDevice(record) : record.device;
    const displayDevice = device && device !== "unknown" ? device : execution?.record.device || "unknown";
    const protocol = kind === "communication" ? record.protocol : undefined;
    const title = kind === "communication" && record.protocol === "matter" && phase.stage === "discovery"
      ? "Matter 노드 주소 확인" : record.title;
    const label = item.label || title;
    const executionStatus = item.reply && phase.stage === "intent" ? "제어 의도 / 허브 응답 문구" : EXECUTION_STAGE_LABELS[phase.stage];
    return {
      id: "scene-" + (typeof lineKey === "string" ? lineKey : "event-" + index),
      ts: item.event.ts,
      kind,
      title,
      label,
      statusLabel: kind === "observation" ? record.statusLabel :
        kind === "execution" ? executionStatus : COMMUNICATION_STAGE_LABELS[phase.stage],
      device: displayDevice === "music" ? "hub" : displayDevice,
      method: record.method ?? execution?.record.method,
      protocol,
      identifier: protocol ? record.identifier : undefined,
      addressPair: protocol === "webrtc" && phase.stage === "endpoint" &&
        record.sourceAddress && record.destinationAddress ? [record.sourceAddress, record.destinationAddress] : undefined,
      traceGroups: sceneTraceGroups(candidates, executionId),
      mapEvidence: mapEvidence(candidates[0]),
      ...phase,
      evidence: mergeEvidence(item, [...new Set(candidates.map(candidate => candidate.record.evidence))]),
      ...(executionId != null ? {executionId} : {}),
      ...(communicationId != null ? {communicationId} : {})
    };
  }).sort((left, right) => {
    const a = left.evidence[0].event;
    const b = right.evidence[0].event;
    const aFile = String(a.fileId ?? a.filePath ?? "");
    const bFile = String(b.fileId ?? b.filePath ?? "");
    return left.ts - right.ts || (aFile < bFile ? -1 : aFile > bFile ? 1 : 0) || a.line - b.line;
  });
}

export function sceneTraceGroups(candidates, executionId) {
  const groups = new Set();
  const identityLabels = new Set([
    "Matter 노드 ID와 Homey 기기 식별자 매핑",
    "동일 Homey 기기의 도어 센서 기능",
    "동일 기기 ID의 카메라 SDK 기록",
    "동일 IP에 대한 앱의 기기 발견 기록",
    "동일 기기 ID와 IP의 발견 기록"
  ]);
  for (const {kind, record, item} of candidates) {
    if (record.id == null || kind === "observation") continue;
    if (kind === "execution" && executionId !== record.id) continue;
    if (kind === "communication" && identityLabels.has(item.label)) continue;
    groups.add(kind + ":" + record.id);
  }
  return [...groups];
}

export function buildSceneTraceIndex(steps) {
  const groups = new Map();
  const visible = new Map();
  for (const [index, step] of steps.entries()) {
    const entry = {step, index};
    visible.set(step.id, entry);
    for (const key of step.traceGroups) {
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    }
  }
  return {groups, visible};
}

export function sceneLinkedSteps(step, traceIndex) {
  const current = traceIndex?.visible.get(step.id);
  if (!current) return [];
  const linked = new Map();
  for (const key of step.traceGroups) {
    const kind = key.startsWith("execution:") ? "execution" : "communication";
    for (const {step: candidate, index} of traceIndex.groups.get(key) || []) {
      if (candidate.id === step.id) continue;
      if (!linked.has(candidate.id)) linked.set(candidate.id, {step: candidate, index, kinds: new Set()});
      linked.get(candidate.id).kinds.add(kind);
    }
  }
  const rows = [...linked.values()].sort((a, b) =>
    Math.abs(a.index - current.index) - Math.abs(b.index - current.index) || a.index - b.index
  ).slice(0, 8).map(({step: candidate, index, kinds}) => ({
    step: candidate,
    index,
    relation: kinds.size === 2 ? "실행/통신 공통 근거" :
      kinds.has("execution") ? "실행 기록 근거" : "통신 기록 근거"
  }));
  return [...rows, {...current, relation: "현재 원문"}].sort((a, b) => a.index - b.index);
}

export const isDirectedSceneStep = step => Boolean(step.from && step.to);
export const sceneStepDevices = step => [step.device, step.mapEvidence?.device, step.from?.device, step.to?.device];

/* ---- Floor-plan layout model ---- */
export const SCENE_DIMENSIONS = {width: 1000, height: 650};
export const SCENE_ITEM_LIMIT = 120;
export const SCENE_LAYOUT_FORMAT = "thinq-scene";
export const SCENE_LAYOUT_NAME_LIMIT = 60;

export const SCENE_ROOM_TITLES = {
  room: "방", living: "거실", kitchen: "주방", entry: "현관",
  bedroom: "침실", office: "서재", bathroom: "욕실", hallway: "복도"
};
export const SCENE_FURNITURE_TYPES = {
  sofa: ["소파", 142, 62, "▱"], bed: ["침대", 111, 131, "▤"],
  table: ["테이블", 115, 74, "●"], desk: ["책상", 122, 52, "▰"],
  chair: ["의자", 45, 49, "▣"], cabinet: ["수납장", 120, 38, "▥"],
  door: ["문", 57, 18, "⌟"]
};
export const SCENE_PERSON_TYPES = {
  suspect: ["용의자", "?", "#f3e4fb", "#744194", "#50375a"],
  eyewitness: ["목격자", "◉", "#e2f4f7", "#277a8e", "#254d62"],
  reference: ["참고인", "≡", "#e3ecff", "#3d65b8", "#3a4b77"],
  witness: ["증인", "✓", "#e5f4e8", "#387c4f", "#3a5946"],
  victim: ["피해자", "♡", "#fbe9ee", "#ab4e6a", "#6d3850"],
  other: ["기타", "+", "#faf0da", "#916921", "#705130"]
};
export const SCENE_DEVICE_TYPES = new Set(["hub", "phone", "fridge", "contact", "vibration", "camera", "light", "music", "unknown"]);

export function sceneTypeAllowed(kind, type) {
  if (typeof type !== "string") return false;
  switch (kind) {
    case "room": return Object.hasOwn(SCENE_ROOM_TITLES, type);
    case "furniture": return Object.hasOwn(SCENE_FURNITURE_TYPES, type);
    case "person": return Object.hasOwn(SCENE_PERSON_TYPES, type);
    case "device": return SCENE_DEVICE_TYPES.has(type);
    default: return false;
  }
}

export function sceneItemSize(kind, type) {
  if (kind === "room") return [245, 170];
  if (kind === "person") return [64, 63];
  if (kind === "device") return type === "fridge" ? [69, 74] : [66, 64];
  return SCENE_FURNITURE_TYPES[type].slice(1, 3);
}

export function sceneMinimumSize(kind) {
  if (kind === "room") return [82, 70];
  return kind === "furniture" ? [12, 12] : [36, 40];
}

export const sceneResizable = item => item.kind === "room" || item.kind === "furniture";
export const sceneClamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function sceneLayoutName(value) {
  if (typeof value !== "string") return "";
  const name = value.trim().normalize("NFC");
  return name.length <= SCENE_LAYOUT_NAME_LIMIT && !/[\x00-\x1f\x7f-\x9f]/.test(name) ? name : "";
}

/** Example layout shipped with the tool (ids `scene-example-N` map to translatable names). */
export const SCENE_EXAMPLE_NAMES = [
  ["현관", "Entry"], ["주방", "Kitchen"], ["거실", "Living room"], ["침실", "Bedroom"],
  ["현관문", "Front door"], ["주방 수납장", "Kitchen cabinets"], ["식탁", "Dining table"],
  ["식탁 의자", "Dining chair"], ["식탁 의자", "Dining chair"], ["소파", "Sofa"],
  ["거실 테이블", "Living room table"], ["책상", "Desk"], ["침대", "Bed"], ["옷장", "Wardrobe"],
  ["ThinQ 허브", "ThinQ hub"], ["휴대폰", "Phone"], ["냉장고", "Refrigerator"], ["도어 센서", "Door sensor"],
  ["진동 센서", "Vibration sensor"], ["홈카메라", "Home camera"], ["목격자", "Eyewitness"], ["참고인", "Interviewee"],
];

export function buildSceneExample() {
  const objects = [
    ["room", "entry", "현관", 31, 29, 224, 216],
    ["room", "kitchen", "주방", 269, 29, 699, 216],
    ["room", "living", "거실", 31, 259, 510, 363],
    ["room", "bedroom", "침실", 555, 259, 413, 363],
    ["furniture", "door", "현관문", 38, 211, 65, 18],
    ["furniture", "cabinet", "주방 수납장", 669, 67, 232, 30],
    ["furniture", "table", "식탁", 491, 115, 123, 68],
    ["furniture", "chair", "식탁 의자", 524, 81, 41, 31],
    ["furniture", "chair", "식탁 의자", 525, 187, 41, 30],
    ["furniture", "sofa", "소파", 61, 490, 164, 62],
    ["furniture", "table", "거실 테이블", 176, 407, 120, 64],
    ["furniture", "desk", "책상", 701, 322, 165, 53],
    ["furniture", "bed", "침대", 773, 443, 141, 139],
    ["furniture", "cabinet", "옷장", 583, 478, 62, 95],
    ["device", "hub", "ThinQ 허브", 87, 358, 66, 63],
    ["device", "phone", "휴대폰", 376, 475, 66, 63],
    ["device", "fridge", "냉장고", 306, 93, 69, 74],
    ["device", "contact", "도어 센서", 85, 120, 66, 64],
    ["device", "vibration", "진동 센서", 640, 342, 66, 64],
    ["device", "camera", "홈카메라", 432, 293, 66, 64],
    ["person", "eyewitness", "목격자", 298, 359, 64, 63],
    ["person", "reference", "참고인", 623, 127, 64, 63]
  ];
  return objects.map(([kind, type, name, x, y, w, h], index) => ({
    id: "scene-example-" + (index + 1), kind, type, name, x, y, w, h, angle: 0
  }));
}

/** Validate a `thinq-scene` v1 document and return clean items; throws on any invalid field. */
export function decodeSceneLayout(content) {
  const documentData = typeof content === "string" ? JSON.parse(content) : content;
  if (!documentData || documentData.format !== SCENE_LAYOUT_FORMAT || documentData.version !== 1 ||
      documentData.size?.width !== SCENE_DIMENSIONS.width || documentData.size?.height !== SCENE_DIMENSIONS.height ||
      !Array.isArray(documentData.items) || documentData.items.length > SCENE_ITEM_LIMIT) throw Error();
  const ids = new Set();
  return documentData.items.map(item => {
    if (!item || !sceneTypeAllowed(item.kind, item.type) ||
        typeof item.id !== "string" || !/^[a-z0-9_-]{1,52}$/i.test(item.id) || ids.has(item.id) ||
        typeof item.name !== "string" || !item.name.trim() || item.name.length > 80 ||
        !["x", "y", "w", "h", "angle"].every(key => Number.isSafeInteger(item[key])) ||
        ![0, 90, 180, 270].includes(item.angle)) throw Error();
    const [minW, minH] = sceneMinimumSize(item.kind);
    if (item.x < 0 || item.y < 0 || item.w < minW || item.h < minH ||
        item.x + item.w > SCENE_DIMENSIONS.width || item.y + item.h > SCENE_DIMENSIONS.height) throw Error();
    for (const field of ["customRole", "identifier"]) {
      if (item[field] !== undefined && (typeof item[field] !== "string" || item[field].length > (field === "identifier" ? 160 : 50))) throw Error();
    }
    ids.add(item.id);
    const output = {id: item.id, kind: item.kind, type: item.type, name: item.name.trim(),
      x: item.x, y: item.y, w: item.w, h: item.h, angle: item.angle};
    if (item.kind === "person" && item.type === "other" && item.customRole?.trim()) output.customRole = item.customRole.trim();
    if (item.kind === "device" && item.identifier?.trim()) output.identifier = item.identifier.trim();
    if (item.kind === "device" && item.requiresIdentifier === true) output.requiresIdentifier = true;
    return output;
  });
}

/** Match a replay endpoint to a floor-plan device: exact identifier first, then a unique item of the same type. */
export function matchSceneDevice(items, endpoint) {
  if (!endpoint?.device || endpoint.device === "unknown") return null;
  const candidates = items.filter(item => item.kind === "device" && item.type === endpoint.device);
  if (endpoint.identifier) {
    const identified = candidates.filter(item => item.identifier?.toLowerCase() === endpoint.identifier.toLowerCase());
    if (identified.length) return identified.length === 1 ? identified[0] : null;
  }
  const typeMatches = candidates.filter(item => !item.requiresIdentifier);
  const unique = typeMatches.length === 1 ? typeMatches[0] : null;
  return unique && !unique.identifier ? unique : null;
}
