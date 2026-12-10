/* Device communication records: mDNS, DHCP, MQTT, Matter, Thread, Zigbee, and ThinQ app LAN/HTTPS/WebSocket.
 * Device identity, addresses and direction are independent judgements; each is backed by cited source lines.
 */
import {fileKeyFor, homeyContactCallback, hubCaptureScope} from "./common.js";

/* ---- ThinQ app local monitoring receipt matched with the hub's own send call ---- */
function findPhoneLocalMonitoring(events) {
  const rows = new Map();
  const phonePackets = [];
  const hubPackets = [];
  const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
  const transportReceive = /^\d{10,16}\s+[A-Z]\s+Transport (websocket@\d+) Receive frame: Frame TEXT \(fin=true, buffer len = (\d+)\)\s*$/;
  const transportText = /^\d{10,16}\s+[A-Z]\s+Transport (websocket@\d+) onWsText: /;
  const localMonitoring = /\[Monitoring\]\[LocalConnection\]\s+onNormalizedData\s+skip unsupported DEVICE_MONITORING\s+homeyId=(homey:[a-z\d_-]{8,80})\s+deviceId=([\da-f-]{36})(?=\s|$)/i;
  const hubDecode = /\[CapabilityManagerApp\]\s+convertBinToJson response\s*:\s*(\{[^\r\n]+\})\s*$/;
  const hubSending = /\[CapabilityManagerApp\]\s+sendMonitoring\.\.\.\s+([\da-f-]{36})(?=\s|$)/i;
  const startMessage = String.fromCharCode(96) + "42/api,";
  const endMessage = String.fromCharCode(96);
  const fileOf = event => event.fileId ?? event.filePath ?? event.fileName;
  const keyOf = (id, mid) => id.toLowerCase() + "|" + mid;

  function processOf(event) {
    const prefix = /^(?:\s*\d{9,13}(?:\.\d+)?|\s*\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d+)\s+(\d+)\s+(\d+)\s+[A-Z]\s+/.exec(event.raw || "");
    return prefix ? {pid: prefix[1], tid: prefix[2]} : null;
  }

  function remember(event, row) {
    const file = fileOf(event);
    if (!rows.has(file)) rows.set(file, new Map());
    rows.get(file).set(event.line, {event, ...row});
  }

  function canonicalSnapshot(value) {
    if (!value || typeof value !== "object" || Array.isArray(value) || !Object.keys(value).length) return "";
    return JSON.stringify(value, (_key, entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
      return Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]]));
    });
  }

  function validPacket(id, mid) {
    return typeof id === "string" && uuid.test(id) && Number.isSafeInteger(mid) && mid >= 0;
  }

  function nearby(event, offsets, accepts, maxAge) {
    const fileRows = rows.get(fileOf(event));
    for (const offset of offsets) {
      const row = fileRows?.get(event.line + offset);
      if (!row) continue;
      const elapsed = (row.event.ts - event.ts) * Math.sign(offset);
      if (elapsed >= 0 && elapsed <= maxAge && accepts(row)) return row;
    }
    return null;
  }

  for (const event of events) {
    if (!Number.isFinite(event.ts) || !Number.isInteger(event.line) || fileOf(event) == null) continue;
    const message = event.message ?? "";
    if (event.format === "logcat" && /^System\.out$/i.test(event.service || "")) {
      const frame = transportReceive.exec(message);
      if (frame && Number(frame[2]) > 1) {
        const process = processOf(event);
        if (process) remember(event, {type: "frame", socket: frame[1], process});
        continue;
      }
      const text = transportText.exec(message);
      if (!text) continue;
      const body = message.slice(text[0].length).trimEnd();
      if (body.length > 32768 || !body.startsWith(startMessage) || !body.endsWith(endMessage)) continue;
      const process = processOf(event);
      if (!process) continue;
      try {
        const packet = JSON.parse(body.slice(startMessage.length, -1));
        if (!Array.isArray(packet) || packet.length !== 3 ||
            packet[0] !== "homey:app:com.lge.thinq.capabilitymanager" || packet[1] !== "deviceMonitoring") continue;
        const {deviceId, mid, snapshot} = packet[2] || {};
        if (!validPacket(deviceId, mid)) continue;
        const normalized = canonicalSnapshot(snapshot);
        if (!normalized) continue;
        const ref = snapshot.refState;
        const subject = ref && Number.isFinite(ref.fridgeTemp) && Number.isFinite(ref.freezerTemp) ? "냉장고" : "";
        phonePackets.push({event, socket: text[1], process, deviceId, mid, normalized, subject});
      } catch {
        // Invalid JSON is not directional evidence.
      }
      continue;
    }

    if (event.format === "logcat" && /^TCKAppServiceHelper(?:\$logReporterCallback)?$/i.test(event.service || "")) {
      const handled = localMonitoring.exec(message);
      const process = handled && processOf(event);
      if (process && uuid.test(handled[2])) {
        remember(event, {type: "handled", process, homeyId: handled[1], deviceId: handled[2].toLowerCase()});
      }
      continue;
    }

    if (!message.includes("[CapabilityManagerApp]")) continue;
    const send = hubSending.exec(message);
    if (send && uuid.test(send[1])) {
      remember(event, {type: "send", deviceId: send[1].toLowerCase()});
      continue;
    }
    const decode = message.length <= 32768 && hubDecode.exec(message);
    if (!decode) continue;
    try {
      const {request, response} = JSON.parse(decode[1]);
      const {did, mid, cmd} = request?.packet || {};
      if (cmd !== "device_packet" || !validPacket(did, mid)) continue;
      const normalized = canonicalSnapshot(response?.monitoring);
      if (normalized) hubPackets.push({event, id: did, mid, normalized});
    } catch {
      // An incomplete hub snapshot cannot corroborate the remote endpoint.
    }
  }

  const hubByPacket = new Map();
  for (const hub of hubPackets) {
    const send = nearby(hub.event, [1, 2, 3, 4, 5, 6], row => row.type === "send", 500);
    if (!send || send.deviceId !== hub.id.toLowerCase()) continue;
    const key = keyOf(hub.id, hub.mid);
    if (!hubByPacket.has(key)) hubByPacket.set(key, []);
    hubByPacket.get(key).push({...hub, send: send.event});
  }

  const monitoring = [];
  for (const phone of phonePackets) {
    const {event, socket, process, deviceId, mid, normalized, subject} = phone;
    const frame = nearby(event, [-1, -2], row =>
      row.type === "frame" && row.socket === socket && row.process.pid === process.pid && row.process.tid === process.tid, 20);
    const handled = nearby(event, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], row =>
      row.type === "handled" && row.deviceId === deviceId.toLowerCase() && row.process.pid === process.pid, 500);
    if (!frame || !handled) continue;
    const candidates = (hubByPacket.get(keyOf(deviceId, mid)) || []).filter(hub =>
      hub.normalized === normalized && Math.abs(hub.send.ts - event.ts) <= 2000);
    monitoring.push({event, frame: frame.event, handled: handled.event,
      deviceId, mid, subject, homeyId: handled.homeyId, hub: candidates.length === 1 ? candidates[0] : null});
  }
  return monitoring;
}

/* ---- Matter ReportDataMessage blocks (one file + process/thread), confirmed by the following CHIP dispatch ---- */
export function createMatterReportCollector(add, field, evidence) {
  const reports = new Map();
  const exchanges = new Map();
  const pathValue = /^(Endpoint|Cluster|Attribute) = (0x[\da-f_]{1,12}|\d{1,10}),?$/i;
  const fieldNames = {endpoint: "Matter 엔드포인트", cluster: "Matter 클러스터", attribute: "Matter 속성"};
  const numericValue = text => Number(text.replaceAll("_", ""));
  const pathKey = triplet => [triplet.endpoint, triplet.cluster, triplet.attribute].join(":");

  function addReport(report) {
    const details = [];
    if (report.exchange) details.push(field("Matter 교환 ID", report.exchange.value));
    if (report.subscription) details.push(field("Matter 구독 ID", report.subscription.value));
    const record = add(report.anchor, "unknown", "matter", "reported", "Matter 속성 보고", {details});
    // Matter Boolean State (0x0045), StateValue (attribute 0x0000).
    const binaryStates = report.attributes.filter(attribute => numericValue(attribute.endpoint.value) > 0 &&
      numericValue(attribute.cluster.value) === 0x0045 && numericValue(attribute.attribute.value) === 0 &&
      /^(true|false)$/.test(attribute.data.value));
    if (binaryStates.length === 1) record.matterState = {value: binaryStates[0].data.value, event: binaryStates[0].dispatch};
    if (report.exchange) record.evidence.push(evidence(report.exchange.event, "같은 처리 흐름의 Matter 교환 ID"));
    if (report.subscription) record.evidence.push(evidence(report.subscription.event, "Matter 구독 ID"));

    for (const attribute of report.attributes) {
      for (const [key, label] of Object.entries(fieldNames)) {
        const {value, event} = attribute[key];
        details.push(field(label, value));
        record.evidence.push(evidence(event, label));
      }
      details.push(field("Matter 데이터 원문 값", attribute.data.value));
      if (attribute.version) {
        details.push(field("Matter 데이터 버전", attribute.version.value));
        record.evidence.push(evidence(attribute.version.event, "Matter 데이터 버전"));
      }
      const numericData = /^\d{1,3}$/.test(attribute.data.value) ? Number(attribute.data.value) : NaN;
      if (numericValue(attribute.cluster.value) === 0x002f && numericValue(attribute.attribute.value) === 0x000c &&
          numericData <= 200) {
        // CSA Matter Core, Power Source Cluster / BatPercentRemaining (half-percent units).
        details.push(field("배터리 잔량 (BatPercentRemaining)", numericData / 2 + "%"));
      }
      for (const event of attribute.data.events) {
        record.evidence.push(evidence(event, "Matter 데이터 원문 값"));
      }
      record.evidence.push(evidence(attribute.dispatch, "동일 Matter 속성 경로 처리"));
    }
  }

  return (event, process, message) => {
    const chip = /^\s*\[\d{10}\.\d{3,6}\]\[\d+:\d+\]\s+CHIP:(DMG|EM|-):\s*(.*?)\s*$/.exec(message);
    if (!chip || !process) return;
    const [, module, body] = chip;
    if (module === "EM") {
      const exchange = /^(?:Handling via exchange|Found matching exchange): (\d+[ir])(?:,|$)/.exec(body);
      if (exchange) {
        reports.delete(process);
        exchanges.set(process, {event, value: exchange[1]});
      }
      return;
    }

    if (module === "DMG" && /^ReportDataMessage\s*=\s*$/.test(body)) {
      const preceding = exchanges.get(process);
      const exchange = preceding && event.ts - preceding.event.ts >= 0 && event.ts - preceding.event.ts <= 100 &&
        event.line > preceding.event.line && event.line - preceding.event.line <= 24 ? preceding : null;
      // A preceding exchange must not be reused for the next report.
      exchanges.delete(process);
      reports.set(process, {anchor: event, exchange, subscription: null, attributes: [], attribute: null, depth: 0, closed: false});
      return;
    }

    const report = reports.get(process);
    if (!report) return;
    if (event.ts < report.anchor.ts || event.ts - report.anchor.ts > 750 ||
        event.line <= report.anchor.line || event.line - report.anchor.line > 384) {
      reports.delete(process);
      return;
    }
    if (report.closed) {
      if (module !== "-") {
        reports.delete(process);
        return;
      }
      const dispatch = /^Attribute data for endpoint: (\d+), cluster: (\d+), attribute: (\d+)\s*$/.exec(body);
      if (!dispatch) {
        reports.delete(process);
        return;
      }
      const attribute = report.attributes.find(item => !item.dispatch &&
        pathKey(Object.fromEntries(Object.keys(fieldNames).map(key => [key, numericValue(item[key].value)]))) ===
          dispatch.slice(1).map(Number).join(":"));
      if (!attribute) {
        reports.delete(process);
        return;
      }
      attribute.dispatch = event;
      if (report.attributes.every(item => item.dispatch)) {
        reports.delete(process);
        if (report.attributes.length) addReport(report);
      }
      return;
    }
    if (module !== "DMG") {
      reports.delete(process);
      return;
    }

    function finishAttribute(data) {
      if (Object.keys(fieldNames).every(key => report.attribute[key]) && report.attributes.length < 24) {
        report.attributes.push({...report.attribute, data});
      }
      report.attribute = null;
    }

    if (report.attribute?.block) {
      const block = report.attribute.block;
      if (block.events.length >= 90 || block.size + body.length > 4096) {
        reports.delete(process);
        return;
      }
      block.events.push(event);
      block.parts.push(body);
      block.size += body.length;
      if (/^(?:\[|\{)$/.test(body)) block.stack.push(body);
      const closing = /^(\]|\}),?$/.exec(body);
      if (closing && block.stack.pop() !== (closing[1] === "]" ? "[" : "{")) {
        reports.delete(process);
        return;
      }
      if (!block.stack.length) {
        delete report.attribute.block;
        finishAttribute({value: block.parts.join(" ").replace(/,$/, ""), events: block.events});
      }
      return;
    }

    if (body === "{") report.depth++;
    else if (/^},?$/.test(body)) {
      report.depth--;
      if (report.depth === 0) report.closed = true;
    }

    const subscription = /^SubscriptionId = (0x[\da-f]{1,8}),?$/i.exec(body);
    if (subscription && report.depth === 1) {
      report.subscription = {value: subscription[1], event};
    } else if (/^AttributeDataIB\s*=$/.test(body)) {
      report.attribute = {};
    } else if (report.attribute && !report.closed) {
      const path = pathValue.exec(body);
      if (path) report.attribute[path[1].toLowerCase()] = {value: path[2], event};
      const version = /^DataVersion = (0x[\da-f]{1,8}),?$/i.exec(body);
      if (version) report.attribute.version = {value: version[1], event};
      const data = /^Data = (true|false|null|0x[\da-f]{1,16}|-?\d{1,20}|-?\d{1,20}\.\d{1,12}|"(?:[^"\\]|\\.){0,512}"(?: \(\d+ chars\))?),?$/i.exec(body);
      if (data) finishAttribute({value: data[1], events: [event]});
      const opening = /^Data = (\[|\{)$/.exec(body);
      if (opening && report.attribute) {
        report.attribute.block = {parts: [opening[1]], events: [event], stack: [opening[1]], size: 1};
      }
    }
    if (report.closed && !report.attributes.length) reports.delete(process);
  };
}

/* ---- Main pass over all events ---- */
export function buildCommunicationRecords(events, sources = []) {
  const records = [];
  const sourcesById = new Map(sources.map(source => [source.id, source]));
  const mdnsPackets = new Map();
  const matterAddresses = new Map();
  const matterAddressRecords = [];
  const matterHandshakes = new Map();
  const matterNodeByUuid = new Map();
  const matterContactByUuid = new Map();
  const homeyContactReports = [];
  const threadMessageByProcess = new Map();
  const threadUptimeMs = (value) => {
    const stamp = /^(?:(\d+)d\.)?(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(value);
    if (!stamp) return null;
    const [, days = "0", hours, minutes, seconds, fraction = ""] = stamp;
    if (Number(hours) > 23 || Number(minutes) > 59 || Number(seconds) > 59) return null;
    const ms = ((Number(days) * 24 + Number(hours)) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000
      + Number(fraction.padEnd(3, "0"));
    return Number.isSafeInteger(ms) ? ms : null;
  };
  const threadPollRows = [];
  const zigbeeJoins = new Map();
  const zigbeeIndications = new Map();
  const phoneDiscoveryByIp = new Map();
  const phoneDiscoveryById = new Map();
  const phonePrivateRequest = new Map();
  const phoneLocalSends = new Map();
  const phoneCameraIds = new Map();
  const phoneEvents = [];

  const normalizeHex = value => value.replace(/^0x/i, "").replace(/^0+(?=[\da-f])/i, "").toLowerCase();
  const matterKey = (fabric, node) => String(fabric) + ":" + normalizeHex(node);
  const matterScope = hubCaptureScope;
  const matterScopedKey = (event, key) => JSON.stringify([matterScope(event), key]);
  const field = (label, value) => ({label, value});
  const formatEndpoint = (address, port) => address.includes(":") ? "[" + address + "]:" + port : address + ":" + port;
  const evidence = (event, label) => ({event, label});
  const add = (event, device, protocol, stage, title, properties = {}, label = title) => {
    const record = {
      id: "comm-" + fileKeyFor(event) + "-" + event.line + "-" + protocol + "-" + stage,
      ts: event.ts, device, protocol, stage, title, ...properties, evidence: [evidence(event, label)]
    };
    records.push(record);
    return record;
  };
  const collectMatterReport = createMatterReportCollector(add, field, evidence);

  for (const event of events) {
    if (!Number.isFinite(event.ts)) continue;
    const source = sourcesById.get(event.fileId);
    const services = (event.service || "").toLowerCase();
    const name = (event.fileName || source?.name || "").toLowerCase();
    const message = event.message || "";
    if (/^clip(?:\.bin)?$/.test(services) || /^clip\.log(?:\.|$)/.test(name)) {
      if (!message.includes("_lghub._tcp.local") && !message.includes(":5353")) continue;
      const row = message.match(/^\s*(\d{1,3}(?:\.\d{1,3}){3}):(\d+)\s*:\s*(?:answer|additional)\s+([\w.-]+)\s+(PTR|SRV|A|AAAA|TXT)\s+(.+?)\s*$/i);
      if (!row) continue;
      const key = [fileKeyFor(event), event.ts, row[1], row[2]].join("|");
      if (!mdnsPackets.has(key)) mdnsPackets.set(key, []);
      mdnsPackets.get(key).push({event, address: row[1], port: Number(row[2]), owner: row[3], kind: row[4].toUpperCase(), value: row[5]});
      continue;
    }
    if (services === "networkmanager" || /^system\.log(?:\.|$)/.test(name)) {
      const dhcp = message.match(/\bdhcp([46])\s+\(([\w.-]+)\)\s*:\s*state changed new lease,\s*address=([a-f0-9:.%]+)(?=\s|$)/i);
      if (dhcp) {
        const [, version, networkInterface, address] = dhcp;
        add(event, "hub", "dhcp", "lease", "허브 네트워크 주소 할당", {
          address, details: [field("인터페이스", networkInterface), field("주소 유형", "IPv" + version)]
        });
        continue;
      }
    }
    if (event.format === "json" && /^comqtt\.log(?:\.|$)/.test(name) && message === "attached listener") {
      let listener;
      try { listener = JSON.parse((event.raw || "").replace(/^[\s\x00]+/, "")); }
      catch { continue; }
      const bind = typeof listener?.address === "string" &&
        /^(?:\[([\da-f:.%]+)\]|([a-z\d.-]+)):(\d{1,5})$/i.exec(listener.address);
      if (bind && Number(bind[3]) > 0 && Number(bind[3]) <= 65535 && /^(?:tcp|ws|tls|wss)$/i.test(listener.protocol)) {
        add(event, "hub", "mqtt", "listener", "허브 MQTT 브로커 수신 대기 주소", {
          address: bind[1] || bind[2], port: Number(bind[3]), diagnosticOnly: true,
          details: [field("리스너 전송 방식", listener.protocol), field("리스너 ID", listener.id)]
        });
      }
      continue;
    }
    const protocolService = /^(?:homey-matter|otbr-agent|homey-z3gateway)$/.test(services);
    if (services === "homey-matter" || (!protocolService && /^matter\.log(?:\.|$)/.test(name))) {
      const thread = message.match(/\[(\d+:\d+)\]\s+CHIP:/)?.[1] || "";
      const process = fileKeyFor(event) + ":" + thread;
      if (thread) collectMatterReport(event, process, message);
      const address = message.match(/OperationalSessionSetup\[(\d+):(?:0x)?([a-f0-9]+)\]:\s*Updating device address to\s+UDP:(?:\[([a-f0-9:.%]+)\]|(\d{1,3}(?:\.\d{1,3}){3})):(\d{1,5})\b/i);
      if (address) {
        const [, fabric, node, ipv6, ipv4, port] = address;
        const host = ipv6 || ipv4;
        const record = add(event, "unknown", "matter", "discovery", "Matter 노드 주소 확인", {
          address: host, destinationAddress: formatEndpoint(host, port), port: Number(port),
          identifier: "0x" + normalizeHex(node), nodeId: normalizeHex(node), fabricIndex: Number(fabric),
          details: [field("전송", "UDP"), field("Fabric Index", fabric)]
        }, "Matter 세션 대상 주소 갱신");
        matterAddresses.set(process + "|" + matterKey(fabric, node), record);
        matterAddressRecords.push(record);
        continue;
      }
      const begin = message.match(/CHIP:SC:\s+Initiating session on local FabricIndex (\d+) from (?:0x)?[a-f0-9]+\s*->\s*(?:0x)?([a-f0-9]+)\b/i);
      if (begin) {
        const record = matterAddresses.get(process + "|" + matterKey(begin[1], begin[2]));
        if (record && event.ts - record.ts >= 0 && event.ts - record.ts <= 10000) {
          matterHandshakes.set(process, {record, start: event, sent: null, received: null});
        } else {
          matterHandshakes.delete(process);
        }
        continue;
      }
      if (!message.includes("CHIP:SC:")) continue;
      const handshake = matterHandshakes.get(process);
      if (!handshake || event.ts - handshake.start.ts < 0 || event.ts - handshake.start.ts > 10000) continue;
      if (/\bSent Sigma1 msg\b/.test(message)) handshake.sent = event;
      if (/\bReceived Sigma2 msg\b/.test(message) && handshake.sent) handshake.received = event;
      if (/Success status report received\.\s*Session was established\b/.test(message) && handshake.received) {
        const record = handshake.record;
        record.stage = "session";
        record.title = "Matter 보안 세션 수립";
        record.evidence.push(evidence(handshake.start, "동일 노드와 세션 시작"), evidence(handshake.sent, "Sigma1 송신"),
          evidence(handshake.received, "Sigma2 수신"), evidence(event, "세션 수립 결과"));
        matterHandshakes.delete(process);
      }
      continue;
    }
    if (/^homey-pro$/.test(services) || /^homey-pro\.log(?:\.|$)/.test(name)) {
      const callback = homeyContactCallback.exec(message);
      if (callback) homeyContactReports.push({event, id: callback[1].toLowerCase(), value: callback[2].toLowerCase()});
      if (message.includes("VirtualDeviceMatter:")) {
        const uuid = message.match(/VirtualDeviceMatter:([a-f0-9-]{12,50})\]/i)?.[1]?.toLowerCase();
        const node = message.match(/\bnodeID\s*:\s*(\d+)\b/i)?.[1];
        const identity = uuid && matterScopedKey(event, uuid);
        if (identity && node && node.length <= 20) {
          const nodeHex = BigInt(node).toString(16);
          if (!matterNodeByUuid.has(identity)) matterNodeByUuid.set(identity, new Map());
          matterNodeByUuid.get(identity).set(nodeHex, event);
        }
        if (identity) {
          if (/\bCapabilityId\s*:\s*alarm_contact\b/i.test(message)) {
            matterContactByUuid.set(identity, {event, fabricIndex: null});
          } else if (!matterContactByUuid.has(identity)) {
            const saved = message.match(/\[OTA\] saved store\s*:\s*(\{.+\})\s*$/);
            if (saved) {
              try {
                const {capabilities, fabricIndex} = JSON.parse(saved[1]);
                if (capabilities?.alarm_contact?.deviceClass === "sensor" && Number.isInteger(fabricIndex)) {
                  matterContactByUuid.set(identity, {event, fabricIndex});
                }
              } catch {
                // Incomplete store lines do not identify the peer.
              }
            }
          }
        }
      }
      const cloud = message.match(/\[ManagerCloud\]\s+Connecting to https:\/\/([\w.-]+\.[a-z]{2,})(?::(\d+))?/i);
      if (cloud) add(event, "hub", "https", "attempt", "허브 클라우드 연결 시도", {
        address: cloud[1], ...(cloud[2] ? {port: Number(cloud[2])} : {}),
        details: [field("서비스 호스트", cloud[1])]
      });
      continue;
    }
    if (services === "otbr-agent" || (!protocolService && /^otbr-agent\.log(?:\.|$)/.test(name))) {
      const poll = message.match(/\[[A-Z]\]\s+DataPollHandl(?:e)?r:\s+Rx data poll,\s*src:(0x[\da-f]{1,4}),\s*qed_msgs:(\d+),\s*rss:(-?\d+(?:\.\d+)?),\s*ack-fp:([01])\s*$/i);
      if (poll) {
        const [, child, queued, rss, ack] = poll;
        const pid = /\botbr-agent\[(\d+)\]/i.exec(event.raw || "")?.[1] || "";
        threadPollRows.push({event, name, child, queued, rss, ack, pid});
        continue;
      }
      if (message.includes("MeshForwarder-")) {
        const core = message.match(/((?:\d+d\.)?\d\d:\d\d:\d\d(?:\.\d+)?)\s+\[[A-Z]\]\s+MeshForwarder-:\s*(.+)/);
        if (!core) continue;
        const key = JSON.stringify([fileKeyFor(event), event.pid ?? ""]);
        const age = threadUptimeMs(core[1]);
        if (age === null) continue;
        const body = core[2].trim();
        const direction = body.match(/^(Sent|Received) IPv6 UDP msg,\s*len:(\d+)\b/i);
        if (direction) {
          const metadata = {
            chksum: "UDP 체크섬", ecn: "ECN", from: "무선 출발 주소", to: "무선 목적 주소",
            sec: "무선 보안 표시", prio: "무선 우선순위", rss: "RSSI (dBm)", radio: "무선 인터페이스"
          };
          const details = [field("UDP 메시지 길이", direction[2] + " B")];
          for (const entry of body.matchAll(/,\s*(chksum|ecn|from|to|sec|prio|rss|radio):([^,\s]{1,32})(?=\s*(?:,|$))/g)) {
            details.push(field(metadata[entry[1]], entry[2]));
          }
          threadMessageByProcess.set(key, {event, age, direction: direction[1].toLowerCase(), details});
        } else {
          const endpoint = body.match(/^(src|dst):\s*\[([a-f0-9:.%]+)\]:(\d+)\b/i);
          const pending = threadMessageByProcess.get(key);
          if (!endpoint || !pending) continue;
          const lineGap = event.line - pending.event.line;
          const uptimeGap = age - pending.age;
          const port = Number(endpoint[3]);
          const side = endpoint[1].toLowerCase();
          const adjacent = lineGap === (side === "src" ? 1 : 2) &&
            (side === "src" || pending.from?.event.line === pending.event.line + 1);
          // The log writer can delay an otherwise contiguous native three-line message.
          if (lineGap < 1 || lineGap > 8 || uptimeGap < 0 || uptimeGap > (adjacent ? 5 : 2) ||
              Math.abs(event.ts - pending.event.ts) > (adjacent ? 50 : 10) || port > 65535 ||
              (side === "src" ? pending.from : !pending.from || event.line <= pending.from.event.line || age < pending.from.age)) {
            threadMessageByProcess.delete(key);
            continue;
          }
          const address = {event, host: endpoint[2], port, age};
          if (side === "src") pending.from = address;
          else pending.to = address;
          if (pending.from && pending.to) {
            const from = pending.from;
            const to = pending.to;
            const sent = pending.direction === "sent";
            const record = add(pending.event, "hub", "thread", sent ? "sent" : "received", "허브 Thread IPv6 UDP " + (sent ? "송신" : "수신"), {
              sourceAddress: formatEndpoint(from.host, from.port), destinationAddress: formatEndpoint(to.host, to.port),
              port: to.port, details: pending.details
            });
            record.evidence.push(evidence(from.event, "IPv6 출발지"), evidence(to.event, "IPv6 목적지"));
            threadMessageByProcess.delete(key);
          }
        }
        continue;
      }
    }
    if (services === "homey-z3gateway" || (!protocolService && /^z3gateway\.log(?:\.|$)/.test(name))) {
      const key = fileKeyFor(event);
      const zcl = message.match(/\bEmitZclMessageIndication\s+-\s+type:\s*0x00,\s*nodeId:\s*(\d+),\s*sourceEndpoint:\s*(\d+),\s*clusterId:\s*(\d+),\s*length:\s*(\d+)\s+rssi:\s*(-?\d+)\.\s*$/i);
      if (zcl) {
        const [nodeId, endpoint, cluster, bytes, rssi] = zcl.slice(1).map(Number);
        if (nodeId > 0 && nodeId < 0xfff8 && endpoint > 0 && endpoint <= 240 && cluster <= 0xffff && bytes > 0 && bytes < 256) {
          zigbeeIndications.set(key, {event, nodeId, endpoint, cluster, bytes, rssi});
        }
        continue;
      }
      const rx = message.match(/^\s*T[\da-f]{8}:RX\s+len\s+(\d+),\s+ep\s+([\da-f]{2}),\s+clus\s+0x([\da-f]{4})\b.*\bpayload\[[\da-f ]*\]\s*$/i);
      if (rx) {
        const pending = zigbeeIndications.get(key);
        zigbeeIndications.delete(key);
        if (pending && event.line === pending.event.line + 1 && event.pid === pending.event.pid &&
            event.ts >= pending.event.ts && event.ts - pending.event.ts <= 50 &&
            Number(rx[1]) === pending.bytes && parseInt(rx[3], 16) === pending.cluster) {
          const shortAddress = "0x" + pending.nodeId.toString(16).padStart(4, "0").toUpperCase();
          const details = [field("송신 노드 주소", shortAddress), field("출발 엔드포인트", String(pending.endpoint)),
            field("RX 로그 엔드포인트", "0x" + rx[2].toUpperCase()),
            field("클러스터", "0x" + rx[3].toUpperCase()), field("프레임 길이", pending.bytes + " B"),
            field("수신 신호", pending.rssi + " dBm")];
          const zclFields = /(?:\bmfgId\s+([\da-f]{4})\s+)?\bFC\s+([\da-f]{2})\s+seq\s+([\da-f]{2})\s+cmd\s+([\da-f]{2})\s+payload\[([\da-f ]*)\]/i.exec(message);
          if (zclFields) {
            const [, manufacturer, control, sequence, command, payload] = zclFields;
            if (manufacturer) details.push(field("제조사 ID", "0x" + manufacturer.toUpperCase()));
            details.push(field("ZCL 프레임 제어", "0x" + control.toUpperCase()), field("ZCL 시퀀스", "0x" + sequence.toUpperCase()),
              field("ZCL 명령 식별자", "0x" + command.toUpperCase()), field("ZCL 페이로드 바이트", payload.trim()));
          }
          const record = add(event, "unknown", "zigbee", "received", "Zigbee ZCL 프레임 수신", {
            zigbeeReceipt: true, nodeId: String(pending.nodeId), shortAddress, details
          }, "Zigbee RX 프레임 원문");
          record.evidence.push(evidence(pending.event, "같은 수신 프레임의 송신 노드와 클러스터"));
        }
        continue;
      }
      const command = /^\s*Sent ([\w -]{1,60}) Command to 0x([\da-f]{4}) \((\d+)\s*->\s*(\d+)\) status:\s*(0x[\da-f]{2})\s*$/i.exec(message);
      if (command) {
        const [, label, short, from, to, status] = command;
        const accepted = status.toLowerCase() === "0x00";
        const shortAddress = "0x" + short.toUpperCase();
        const node = parseInt(short, 16);
        if (node > 0 && node < 0xfff8 && Number(from) <= 240 && Number(to) <= 240) {
          add(event, "unknown", "zigbee", accepted ? "sent" : "attempt",
            accepted ? "Zigbee 명령 송신 기록" : "Zigbee 명령 송신 시도", {
              zigbeeCommand: true, shortAddress, nodeId: String(node),
              details: [field("Zigbee 명령", label), field("출발 엔드포인트", from),
                field("목적지 엔드포인트", to), field("게이트웨이 상태 코드", status)]
            });
        }
        continue;
      }
      const join = message.match(/emberAfTrustCenterJoinCallback\s+-\s+status\s+(STANDARD_SECURITY_(?:(?:SECURED|UNSECURED)_)?(?:REJOIN|JOIN)),\s*decision\s+\w+,\s*nodeId:\s*(\d+),\s*eui64:\s*(?:0x)?([a-f0-9]{16})\b/i);
      if (join) {
        const [, status, nodeId, ieee] = join;
        const ieeeAddress = ieee.toLowerCase();
        const nodeHex = Number(nodeId).toString(16).padStart(4, "0");
        const rejoin = /REJOIN$/i.test(status);
        const record = add(event, "unknown", "zigbee", rejoin ? "rejoin" : "connection", rejoin ? "Zigbee 기기 재가입 기록" : "Zigbee 기기 가입 기록", {
          identifier: "0x" + ieeeAddress, ieeeAddress, nodeId,
          details: [field("짧은 노드 주소", "0x" + nodeHex), field("가입 상태", status)]
        });
        zigbeeJoins.set(fileKeyFor(event) + "|" + ieeeAddress, record);
      }
      const indication = message.match(/EmitDeviceJoinedIndication\s+-\s+eui64:\s*(?:0x)?([a-f0-9]{16}),\s*status:\s*(\d+)\b/i);
      if (indication) {
        const record = zigbeeJoins.get(fileKeyFor(event) + "|" + indication[1].toLowerCase());
        if (record && event.ts - record.ts >= 0 && event.ts - record.ts <= 2000) {
          record.evidence.push(evidence(event, "동일 EUI-64 가입 상태"));
        }
      }
      continue;
    }
    if (event.format === "logcat" && (services === "thing" || services === "thing-network")) {
      if (/onFind:\s+HgwBean|NetManager\.AddNewConnection|rtc_ice_state|lan control send:|ThingCommPipeline publishDps|DpHelper publishDps basic_private|mqtt_protocol protocol: 4|HttpEventListener connectEnd:|record mqtt connect success log:/.test(message)) {
        phoneEvents.push(event);
      }
    }
  }

  /* Thread data polls: one diagnostic record per child/minute. */
  const threadPollKey = (event) => JSON.stringify([matterScope(event), event.ts, event.raw ?? event.message]);
  const nativePollKeys = new Set(threadPollRows.filter(({event, name}) =>
    matterScope(event) && /^otbr-agent\.log(?:\.|$)/.test(name)).map(({event}) => threadPollKey(event)));
  const threadPolls = new Map();
  for (const {event, name, child, queued, rss, ack, pid} of threadPollRows) {
    if (/^matter-thread-zigbee\.log(?:\.|$)/.test(name) && nativePollKeys.has(threadPollKey(event))) continue;
    const key = JSON.stringify([fileKeyFor(event), pid, child.toLowerCase(), Math.floor(event.ts / 60000)]);
    let group = threadPolls.get(key);
    if (!group) {
      const record = add(event, "hub", "thread", "diagnostic", "Thread 데이터 폴링 수신", {
        diagnosticOnly: true, details: [field("Thread 단축 주소", child)]
      }, "데이터 폴링 원문");
      group = {record, count: 0, low: Number(rss), high: Number(rss), queued: new Set(), ack: new Set(), last: event};
      threadPolls.set(key, group);
    }
    group.count++;
    group.low = Math.min(group.low, Number(rss));
    group.high = Math.max(group.high, Number(rss));
    group.queued.add(Number(queued));
    group.ack.add(Number(ack));
    group.last = event;
    if (group.count > 1 && group.count <= 63) group.record.evidence.push(evidence(event, "같은 분의 데이터 폴링 원문"));
  }
  for (const group of threadPolls.values()) {
    group.record.details.push(field("같은 분의 폴링 건수", String(group.count)),
      field("RSSI (dBm)", group.low === group.high ? String(group.low) : group.low + " ~ " + group.high),
      field("대기 메시지 수", [...group.queued].sort((a, b) => a - b).join(", ")),
      field("ACK Frame Pending", [...group.ack].sort().join(", ")));
    if (group.count > 63) group.record.evidence.push(evidence(group.last, "이 분의 마지막 데이터 폴링 원문"));
  }

  /* mDNS: PTR + SRV + A/AAAA + TXT of the same response packet. */
  for (const rows of mdnsPackets.values()) {
    for (const response of rows) {
      if (response.kind !== "PTR" || !/^_lghub\._tcp\.local\.?$/i.test(response.owner)) continue;
      const fqdn = response.value.match(/^[\w.-]+/)?.[0];
      if (!fqdn) continue;
      const related = rows.filter(row => row.owner.toLowerCase() === fqdn.toLowerCase());
      const service = related.find(row => row.kind === "SRV");
      const endpoint = service?.value.match(/^([\w.-]+)\s+priority\s+\d+\s+weight\s+\d+\s+port\s+(\d+)\b/i);
      const ipRow = endpoint && rows.find(row => ["A", "AAAA"].includes(row.kind) && row.owner.toLowerCase() === endpoint[1].toLowerCase());
      const macRow = related.find(row => row.kind === "TXT" && /^mac\s*=/i.test(row.value));
      const mac = macRow?.value.match(/^mac\s*=\s*([a-f0-9:.-]{12,24})\b/i)?.[1];
      const device = /^(?:refrigerator|fridge)(?:[_.-]|$)/i.test(fqdn) ? "fridge" : "unknown";
      const record = add(response.event, device, "mdns", "discovery", "로컬 기기와 서비스 주소 발견", {
        identifier: fqdn,
        sourceAddress: formatEndpoint(response.address, response.port),
        ...(endpoint ? {port: Number(endpoint[2])} : {}),
        ...(ipRow ? {address: ipRow.value.trim()} : {}),
        ...(mac ? {mac: (mac.match(/^[a-f0-9]{12}$/i) ? mac.match(/.{2}/g).join(":") : mac).toUpperCase()} : {}),
        details: [field("서비스 유형", response.owner), ...(endpoint ? [field("광고 호스트", endpoint[1])] : [])]
      }, "mDNS 서비스 검색 응답");
      if (service) record.evidence.push(evidence(service.event, "광고된 서비스 포트"));
      if (ipRow) record.evidence.push(evidence(ipRow.event, "광고된 IP 주소"));
      if (mac && macRow) record.evidence.push(evidence(macRow.event, "광고된 MAC 주소"));
    }
  }

  /* Matter node address → Homey virtual device (door sensor) when the node mapping is unique. */
  const identitiesByNode = new Map();
  for (const [identity, nodes] of matterNodeByUuid) {
    for (const [node, mapping] of nodes) {
      const key = matterScopedKey(mapping, node);
      if (!identitiesByNode.has(key)) identitiesByNode.set(key, []);
      identitiesByNode.get(key).push({
        mapping, contact: nodes.size === 1 ? matterContactByUuid.get(identity) : null
      });
    }
  }
  const fabricsByNode = new Map();
  for (const record of matterAddressRecords) {
    const key = matterScopedKey(record.evidence[0].event, record.nodeId);
    if (!fabricsByNode.has(key)) fabricsByNode.set(key, new Set());
    fabricsByNode.get(key).add(record.fabricIndex);
  }
  for (const record of matterAddressRecords) {
    const key = matterScopedKey(record.evidence[0].event, record.nodeId);
    const identities = identitiesByNode.get(key) || [];
    if (identities.length !== 1 || !identities[0].contact) continue;
    const [{mapping, contact: {event: contact, fabricIndex}}] = identities;
    if (fabricIndex !== record.fabricIndex && (fabricIndex !== null || fabricsByNode.get(key).size !== 1)) continue;
    record.device = "contact";
    record.evidence.push(evidence(mapping, "Matter 노드 ID와 Homey 기기 식별자 매핑"),
      evidence(contact, "동일 Homey 기기의 도어 센서 기능"));
  }

  /* ThinQ app (phone) local network records. */
  const phoneSession = (event, message) => {
    if (!message.includes("[IPC]") || !message.includes("ThingSmartP2PSDK")) return null;
    const text = message.match(/\bmsg:\s*(\{[^}\r\n]+\})/)?.[1];
    if (!text) return null;
    try {
      const state = JSON.parse(text);
      if (state.p !== "rtc_ice_state" || typeof state.l !== "string" || typeof state.r !== "string" ||
          typeof state.nl !== "string" || typeof state.nr !== "string") return null;
      const endpoint = /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[[\da-f:.%]+\]):\d{1,5}$/i;
      if (!endpoint.test(state.nl) || !endpoint.test(state.nr)) return null;
      return {event, id: state.r, sourceAddress: state.nl, destinationAddress: state.nr,
        port: Number(state.nr.split(":").pop()), trace: typeof state.tid === "string" && state.tid.length <= 120 ? state.tid : ""};
    } catch {
      return null;
    }
  };

  const cameraSessionByEvent = new Map();
  phoneEvents.forEach(event => {
    if (!event.message.includes("rtc_ice_state")) return;
    const session = phoneSession(event, event.message);
    if (session) {
      const key = fileKeyFor(event) + "|" + session.id;
      if (!phoneCameraIds.has(key)) phoneCameraIds.set(key, event);
      cameraSessionByEvent.set(event, session);
    }
  });

  for (const event of phoneEvents) {
    const message = event.message;
    const fileKey = fileKeyFor(event);
    const found = message.match(/onFind:\s+HgwBean\{ip=['"]([^'"]+)['"],\s*gwId=['"]([a-z\d_-]{6,100})['"]/i);
    if (found) {
      const [, address, identifier] = found;
      if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address)) continue;
      const keyById = fileKey + "|" + identifier;
      const proof = phoneCameraIds.get(keyById);
      const record = add(event, proof ? "camera" : "unknown", "lan", "discovery", "앱에서 로컬 기기 발견", {address, identifier});
      if (proof) record.evidence.push(evidence(proof, "동일 기기 ID의 카메라 SDK 기록"));
      const observation = {address, event, identifier};
      phoneDiscoveryById.set(keyById, observation);
      const keyByIp = fileKey + "|" + address;
      if (!phoneDiscoveryByIp.has(keyByIp)) phoneDiscoveryByIp.set(keyByIp, new Map());
      phoneDiscoveryByIp.get(keyByIp).set(identifier, observation);
      continue;
    }

    const socket = message.match(/NetManager\.AddNewConnection,\s*return sock:\s*(\d+),\s*port:\s*(\d+),\s*ip:\s*(\d{1,3}(?:\.\d{1,3}){3})\b/i);
    if (socket) {
      const [, fd, port, address] = socket;
      const candidates = [...(phoneDiscoveryByIp.get(fileKey + "|" + address)?.values() || [])]
        .filter(item => event.ts - item.event.ts >= 0 && event.ts - item.event.ts <= 2000);
      const observed = candidates.length === 1 ? candidates[0] : null;
      const known = observed && phoneCameraIds.has(fileKey + "|" + observed.identifier);
      const record = add(event, known ? "camera" : "unknown", "tcp", "socket", "앱 LAN 소켓 등록", {
        address, destinationAddress: formatEndpoint(address, port), port: Number(port),
        ...(observed ? {identifier: observed.identifier} : {}), details: [field("소켓 번호", fd)]
      });
      if (observed) record.evidence.push(evidence(observed.event, "동일 IP에 대한 앱의 기기 발견 기록"));
      continue;
    }

    const session = cameraSessionByEvent.get(event);
    if (session) {
      const record = add(event, "camera", "webrtc", "endpoint", "홈카메라 RTC 주소 쌍 기록", {
        identifier: session.id, sourceAddress: session.sourceAddress, destinationAddress: session.destinationAddress,
        port: session.port, ...(session.trace ? {details: [field("RTC 추적 ID", session.trace)]} : {})
      });
      const found = phoneDiscoveryById.get(fileKey + "|" + session.id);
      if (found && session.destinationAddress.startsWith(found.address + ":")) {
        record.evidence.push(evidence(found.event, "동일 기기 ID와 IP의 발견 기록"));
      }
      continue;
    }

    const pid = event.raw?.match(/^\s*(?:\d{9,13}(?:\.\d+)?|\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d+)\s+(\d+)\s+\d+\s+[VDIWEF]\s+Thing\s*:/)?.[1];
    const process = fileKey + "|" + pid;
    const dp = message.match(/"105"\s*:\s*(true|false)\b/)?.[1];
    if (pid && dp && /\[IPC\]\s+DpHelper publishDps basic_private:/.test(message)) {
      phonePrivateRequest.set(process, {event, dp});
      continue;
    }
    if (pid && dp && /ThingCommPipeline publishDps\(\) called with:.*pipeline = \[LAN\]/.test(message)) {
      const request = phonePrivateRequest.get(process);
      if (request?.dp === dp && event.ts - request.event.ts >= 0 && event.ts - request.event.ts <= 150) {
        request.route = event;
      }
      continue;
    }
    const sent = message.match(/ThingHardwareManagerImpl lan control send:\s+devId\s*=\s*([a-z\d_-]{6,100})\s+frameType\s*=\s*(\d+)\b/i);
    if (sent) {
      const [, identifier, frame] = sent;
      const request = phonePrivateRequest.get(process);
      const matchedRequest = pid && frame === "13" && request?.route &&
        event.ts - request.route.ts >= 0 && event.ts - request.route.ts <= 150;
      const target = fileKey + "|" + identifier;
      const known = phoneCameraIds.has(target);
      if (!known && !matchedRequest) continue;
      if (matchedRequest) phonePrivateRequest.delete(process);
      const record = add(event, known || matchedRequest ? "camera" : "unknown", "lan", "sent", "앱에서 LAN 제어 전송", {
        identifier, details: [field("프레임 유형", frame), ...(matchedRequest ? [field("프라이버시 모드 요청", request.dp === "true" ? "켜기" : "끄기")] : [])]
      });
      if (matchedRequest) {
        record.evidence.push(evidence(request.event, "프라이버시 모드 제어 요청"), evidence(request.route, "동일 설정값의 LAN 발행"));
        phoneLocalSends.set(target, {event, request});
      }
      continue;
    }
    const report = message.match(/\bmqtt_protocol protocol: 4 topicId:\s*([a-z\d_-]{6,100})\s/i);
    if (report && dp && /\bfromCloud:\s*false\b/.test(message)) {
      const identifier = report[1];
      const target = fileKey + "|" + identifier;
      const sent = phoneLocalSends.get(target);
      if (!phoneCameraIds.has(target) && !sent) continue;
      const record = add(event, "camera", "lan", "reported", "홈카메라 LAN 상태 보고", {
        identifier, details: [field("프라이버시 모드 상태값", dp === "true" ? "켜짐" : "꺼짐")]
      });
      if (sent && dp === sent.request.dp && event.ts - sent.event.ts >= 0 && event.ts - sent.event.ts <= 2000) {
        record.evidence.push(evidence(sent.event, "동일 기기 ID의 LAN 전송"),
          evidence(sent.request.route, "동일 설정값의 LAN 발행"), evidence(sent.request.event, "동일 값의 프라이버시 모드 요청"));
      }
      continue;
    }
    const https = message.match(/HttpEventListener connectEnd:\s+api\s*=\s*[\w.]+,\s*inetSocketAddress=([\w.-]+)\/([\d.]+):(\d+),\s*proxy=\w+,\s*protocol=([\w./-]+)/i);
    if (https && https[3] === "443") {
      const [, host, address, port, handshake] = https;
      add(event, "phone", "https", "connection", "앱 HTTPS 연결 완료 기록", {
        address, destinationAddress: formatEndpoint(address, port), port: Number(port),
        details: [field("서비스 호스트", host), field("HTTP 프로토콜", handshake)]
      });
      continue;
    }
    if (/\brecord mqtt connect success log:/.test(message)) {
      const host = message.match(/\bhost=([\w.-]+)\b/)?.[1];
      const address = message.match(/\bip=([\d.]+)\b/)?.[1];
      const port = message.match(/\bport=(\d+)\b/)?.[1];
      if (host && address && port) add(event, "phone", "mqtt", "connection", "앱 MQTT 브로커 연결 성공", {
        address, destinationAddress: formatEndpoint(address, port), port: Number(port),
        details: [field("브로커 호스트", host), field("TLS", /\bssl=true\b/.test(message) ? "사용" : "로그에 미표시")]
      });
    }
  }

  for (const item of findPhoneLocalMonitoring(events)) {
    const {event, frame, handled, deviceId, mid, subject, homeyId, hub} = item;
    const record = add(event, "phone", "websocket", "received", subject ? subject + " 상태 수신" : "앱 로컬 상태 수신", {
      monitoringReceipt: true,
      monitoringPeer: hub ? "hub" : null,
      monitoringSubject: subject,
      details: [field("채널", "Socket.IO /api"),
        ...(subject ? [field("상태 대상", subject)] : []),
        field("상태 대상 식별자", deviceId), field("메시지 ID", String(mid)), field("Homey ID", homeyId),
        field("앱 처리 결과", "미지원 (skip unsupported)")]
    });
    record.evidence.push({...evidence(frame, "휴대폰 WebSocket 수신 프레임"), lineOrigin: "phone"},
      {...evidence(handled, "휴대폰 앱 로컬 상태 처리 로그"), lineOrigin: "phone"});
    if (hub) {
      record.evidence.push({...evidence(hub.event, "허브의 동일 메시지 ID·기기 ID·상태값 원문"), lineOrigin: "hub"},
        {...evidence(hub.send, "허브의 동일 기기 상태 전달 호출"), lineOrigin: "hub"});
    }
  }

  for (const record of records) {
    record.evidence.sort((left, right) => left.event.ts - right.event.ts ||
      left.event.fileId - right.event.fileId || left.event.line - right.event.line);
  }
  // The mixed protocol log copies some of the dedicated files' original lines.
  // Keep the raw source files, but suppress only exact copies from a known same acquisition.
  const dedicatedKeys = new Set();
  const mixedKeys = new Map();
  const dedicatedFamily = {matter: "matter", thread: "otbr-agent", zigbee: "z3gateway"};
  for (const record of records) {
    const family = dedicatedFamily[record.protocol];
    if (!family) continue;
    const anchor = record.evidence.find(({event}) =>
      record.id.startsWith("comm-" + fileKeyFor(event) + "-" + event.line + "-"));
    if (!anchor) continue;
    const fileName = anchor.event.fileName || sourcesById.get(anchor.event.fileId)?.name || "";
    const name = fileName.toLowerCase();
    const mixed = /^matter-thread-zigbee\.log(?:\.|$)/.test(name);
    const dedicated = name === family + ".log" || name.startsWith(family + ".log.");
    if (!mixed && !dedicated) continue;
    const scope = matterScope(anchor.event);
    if (!scope) continue;
    const key = JSON.stringify([scope, record.protocol, record.stage, record.details,
      record.evidence.map(({event}) => [event.ts, event.raw ?? event.message])]);
    if (mixed) mixedKeys.set(record, key);
    else dedicatedKeys.add(key);
  }
  const distinct = records.filter(record => !dedicatedKeys.has(mixedKeys.get(record)));
  linkZigbeeLiveness(distinct, events, matterScope);
  linkMatterContactReports(distinct, homeyContactReports);
  linkMatterSubscriptionProof(distinct, events);
  return distinct.sort((left, right) => left.ts - right.ts || left.id.localeCompare(right.id));
}

/* ---- Matter subscription: recover node/session only from the logger-native setup and Homey callbacks ---- */
export function linkMatterSubscriptionProof(records, events) {
  const nativeMatter = /^matter\.log(?:\.\d+)?(?:\.gz)?$/i;
  const nativeHomey = /^homey-pro\.log(?:\.\d+)?(?:\.gz)?$/i;
  const chip = /^\s*\[\d{10}\.\d{3,6}\]\[(\d+):(\d+)\]\s+CHIP:([A-Z]{2,3}|-):\s*(.*?)\s*$/;
  const activation = /^IN:New secure session activated for device <([\da-f]{16}), (\d+)>, LSID:(\d+) PSID:(\d+)!$/i;
  const got = /^-:Got subscription id: 0x([\da-f]{1,8}) -> 0x([\da-f]{1,8})$/i;
  const subscribeId = /^DMG:SubscriptionId = (0x[\da-f]{1,8}),?$/i;
  const sessionState = /^DIS:OperationalSessionSetup\[(\d+):([\da-f]{16})\]: State change (?:1|4) --> 5$/i;
  const peerHint = /^(?:CSM:FindOrEstablishSession: PeerId = |DIS:Found an existing secure session to )\[(\d+):([\da-f]{16})\]/i;
  const matchedExchange = /^EM:Found matching exchange: (\d+i), Delegate: (0x[\da-f]+)$/i;
  const readState = /^DMG:MoveToState ReadClient\[(0x[\da-f]+)\]: Moving to \[(AwaitingIn|AwaitingSu|Subscripti)\]$/i;
  const closedSession = /^SC:SecureSession\[(?:0x[\da-f]+), LSID:(\d+)\]: State change 'kActive' --> 'k(?!Active')[a-z]+'$/i;
  const peers = new Map();
  const nativeFiles = new Map();

  function folderOf(event) {
    if (event?.importBatch == null) return "";
    const path = String(event.filePath || "").replace(/\\/g, "/").toLowerCase();
    const folderEnd = path.lastIndexOf("/");
    return folderEnd > 0 ? JSON.stringify([event.importBatch, path.slice(0, folderEnd)]) : "";
  }
  function matterLine(event) {
    if (!nativeMatter.test(event?.fileName || "")) return null;
    const folder = folderOf(event);
    const raw = chip.exec(event.message || "");
    if (!folder || !raw) return null;
    const [, pid, tid, module, body] = raw;
    if (event.pid != null && String(event.pid) !== pid) return null;
    return {event, id: JSON.stringify([folder, pid, tid]), tag: module + ":" + body, folder};
  }
  const fileKey = row => JSON.stringify([row.id, row.event.filePath, row.event.fileId ?? null]);
  const samePeer = (session, info) => info[1] === session[2] && info[2].toLowerCase() === session[1].toLowerCase();
  const subscription = value => parseInt(value, 16);
  function one(rows, pattern) {
    const found = rows.flatMap(row => {
      const match = pattern.exec(row.tag);
      return match ? [{row, match}] : [];
    });
    return found.length === 1 ? found[0] : null;
  }

  for (const event of events) {
    const row = matterLine(event);
    if (!row) continue;
    if (!/^(?:IN:New secure|SC:SecureSession|DIS:OperationalSessionSetup|CSM:FindOrEstablishSession: PeerId|DIS:Found an existing secure session|EM:Found matching exchange|DMG:(?:ReportDataMessage|SubscribeResponseMessage|SubscriptionId|MoveToState|MaxInterval)|-:(?:Device connected|Adding subscription|OnDeviceConnected result|Got subscription id))/.test(row.tag)) continue;
    const key = fileKey(row);
    if (!nativeFiles.has(key)) nativeFiles.set(key, []);
    nativeFiles.get(key).push(row);
    if (!peers.has(row.id)) peers.set(row.id, {sessions: [], gotIds: new Map(), proofs: new Map(), peerHints: [], subscriptionIds: new Set()});
    const state = peers.get(row.id);
    const current = activation.exec(row.tag);
    const closed = closedSession.exec(row.tag);
    if (current || closed) state.sessions.push({row, current, closed});
    const hint = peerHint.exec(row.tag) || sessionState.exec(row.tag);
    if (hint) state.peerHints.push({event: row.event, fabric: Number(hint[1]), node: hint[2].toLowerCase()});
    const observedId = subscribeId.exec(row.tag);
    if (observedId && subscription(observedId[1])) state.subscriptionIds.add(subscription(observedId[1]));
  }

  for (const rows of nativeFiles.values()) {
    rows.sort((a, b) => a.event.line - b.event.line);
    const activity = peers.get(rows[0].id);
    let activeIndex = -1;
    for (const [index, row] of rows.entries()) {
      if (activation.test(row.tag)) activeIndex = index;
      const accepted = got.exec(row.tag);
      if (!accepted) continue;
      const id = subscription(accepted[2]);
      if (!id) continue;
      activity.gotIds.set(id, (activity.gotIds.get(id) || 0) + 1);
      if (activeIndex < 0 || subscription(accepted[1]) !== 0) continue;
      const start = rows[activeIndex];
      if (row.event.ts < start.event.ts || row.event.ts - start.event.ts > 2500 ||
          row.event.line - start.event.line > 330) continue;
      const chain = rows.slice(activeIndex + 1, index);
      const confirmed = proofFor(row, start, chain, id);
      if (!confirmed) continue;
      if (!activity.proofs.has(id)) activity.proofs.set(id, []);
      activity.proofs.get(id).push(confirmed);
    }
  }

  function proofFor(accepted, start, chain, id) {
    const session = activation.exec(start.tag);
    if (chain.some(row => {
      const other = sessionState.exec(row.tag) || peerHint.exec(row.tag);
      return other && !samePeer(session, other) || closedSession.exec(row.tag)?.[1] === session[3];
    })) return null;
    const response = one(chain, /^DMG:SubscribeResponseMessage\s*=\s*$/);
    if (!response) return null;
    const replyIndex = chain.indexOf(response.row);
    const tail = chain.slice(replyIndex + 1);
    const replyId = one(tail, subscribeId);
    const setupRead = one(tail, readState);
    if (!replyId || subscription(replyId.match[1]) !== id || !setupRead ||
        setupRead.match[2] !== "Subscripti" || setupRead.row.event.line <= replyId.row.event.line ||
        accepted.event.line - response.row.event.line > 16) return null;

    const samples = chain.slice(0, replyIndex).filter(row => /^DMG:ReportDataMessage\s*=\s*$/.test(row.tag)).flatMap(report => {
      const found = one(chain.filter(row => row.event.line > report.event.line && row.event.line <= report.event.line + 4), subscribeId);
      return found && subscription(found.match[1]) === id ? [{report, sub: found.row}] : [];
    });
    if (samples.length !== 1) return null;
    const [{report, sub}] = samples;
    const fromExchange = latestExchangeBefore(chain, report);
    const replyExchange = latestExchangeBefore(chain, response.row);
    if (Boolean(fromExchange) !== Boolean(replyExchange) || fromExchange &&
        (!fromExchange.match || !replyExchange.match || fromExchange.match[1] !== replyExchange.match[1] ||
          fromExchange.match[2] !== replyExchange.match[2])) return null;

    const preceding = chain.filter(row => row.event.line < report.event.line);
    const clientIndex = preceding.findLastIndex(row => readState.exec(row.tag)?.[2] === "AwaitingIn");
    const client = preceding[clientIndex];
    if (!client || report.event.line - client.event.line > 25 ||
        readState.exec(client.tag)[1] !== setupRead.match[1]) return null;
    const sessionRows = preceding.slice(0, clientIndex).filter(row => client.event.line - row.event.line <= 20);
    const chosenPeer = one(sessionRows, sessionState);
    const connected = one(sessionRows, /^-:Device connected$/);
    const requested = one(sessionRows, /^-:Adding subscription for [1-9]\d*\.69\.0$/);
    const result = one(preceding.slice(clientIndex + 1), /^-:OnDeviceConnected result: .*\/ReadClient\.cpp:\d+: Success$/);
    if (!chosenPeer || !connected || !requested || !result ||
        chosenPeer.row.event.line >= connected.row.event.line ||
        connected.row.event.line >= requested.row.event.line ||
        !samePeer(session, chosenPeer.match)) return null;

    const clientWaiting = one(chain.filter(row => row.event.line > report.event.line && row.event.line < response.row.event.line), readState);
    if (!clientWaiting || clientWaiting.match[2] !== "AwaitingSu" || clientWaiting.match[1] !== setupRead.match[1]) return null;
    const state = peers.get(start.id);
    const end = state.sessions.filter(item => item.row.event.ts > accepted.event.ts &&
      (item.current || item.closed?.[1] === session[3])).reduce((next, item) => Math.min(next, item.row.event.ts), Infinity);
    const evidence = [
      [start, "Matter 보안 세션 노드·LSID 원문"], [chosenPeer.row, "같은 Matter 노드 세션 연결"],
      [requested.row, "구독 요청의 Boolean State 경로"], [client, "Matter ReadClient 구독 시작"],
      [report, "구독의 최초 Matter 속성 보고"], [sub, "최초 보고의 Matter 구독 ID"],
      [clientWaiting.row, "동일 ReadClient 구독 응답 대기"], [response.row, "Matter 구독 응답 원문"],
      [replyId.row, "구독 응답의 동일 Matter 구독 ID"], [setupRead.row, "동일 ReadClient 구독 수립"],
      [accepted, "Matter 구독 ID 등록 결과"]
    ];
    if (fromExchange) evidence.push([fromExchange.row, "최초 보고의 Matter 교환 ID"], [replyExchange.row, "구독 응답의 동일 Matter 교환 ID"]);
    return {node: session[1].toLowerCase(), fabric: Number(session[2]), lsid: Number(session[3]), start: report.event.ts,
      end, evidence};
  }

  function latestExchangeBefore(chain, anchor) {
    const nearby = chain.filter(row => row.event.line < anchor.event.line &&
      anchor.event.line - row.event.line <= 6 && row.tag.startsWith("EM:Found matching exchange:"));
    const row = nearby.at(-1);
    if (!row) return null;
    const match = matchedExchange.exec(row.tag);
    return {row, match};
  }

  const groups = new Map();
  for (const record of records) {
    if (record.protocol !== "matter" || record.stage !== "reported") continue;
    const sub = record.evidence.find(item => item.label === "Matter 구독 ID")?.event;
    const row = matterLine(sub);
    const match = row && subscribeId.exec(row.tag);
    if (!match || !peers.has(row.id)) continue;
    const id = subscription(match[1]);
    if (!id) continue;
    const key = JSON.stringify([row.id, id]);
    if (!groups.has(key)) groups.set(key, {row, id, items: []});
    groups.get(key).items.push({record, sub});
  }

  for (const {row, id, items} of groups.values()) {
    const state = peers.get(row.id);
    const parsed = state.proofs.get(id) || [];
    const setup = parsed.length === 1 && state.gotIds.get(id) === 1 ? parsed[0] : null;
    const eligible = setup ? items.filter(({sub}) => sub.ts >= setup.start && sub.ts < setup.end) : items;
    const confirmations = new Map();
    for (const {record} of eligible) {
      const callback = record.evidence.find(item => item.label === "동일 상태값의 Homey 도어 센서 콜백")?.event;
      if (!callback || !nativeHomey.test(callback.fileName || "") || folderOf(callback) !== row.folder) continue;
      const parsed = homeyContactCallback.exec(callback.message || "");
      if (!parsed || parsed[2].toLowerCase() !== record.matterState?.value) continue;
      confirmations.set(JSON.stringify([callback.ts, callback.raw ?? callback.message]), {callback, key: parsed[1].toLowerCase(), record});
    }
    const proofRecords = [...confirmations.values()];
    const identities = new Set(proofRecords.map(item => item.key));
    if (identities.size !== 1 || new Set(proofRecords.map(item => item.record.id)).size < 2) continue;
    const [identity] = identities;
    // Without setup the native callback match is context, never a node or transport address.
    if (setup && state.peerHints.some(hint => hint.event.ts >= setup.start && hint.event.ts < setup.end &&
        (hint.node !== setup.node || hint.fabric !== setup.fabric))) continue;
    if (!setup && (state.sessions.length || state.gotIds.size || state.subscriptionIds.size !== 1 ||
        new Set(state.peerHints.map(hint => hint.fabric + ":" + hint.node)).size > 1)) continue;

    for (const {record} of eligible) {
      const isKnown = record.device === "contact" && record.identifier === identity;
      if (!isKnown && record.device !== "unknown") continue;
      const kind = setup ? "session-confirmed" : "callback-context";
      const description = setup ? "동일 세션·구독의 도어 센서 콜백 대조" : "동일 구독의 도어 센서 콜백 대조";
      if (!isKnown) {
        record.device = "contact";
        record.title = setup ? "도어 센서 Matter 속성 보고" : "도어 센서 관련 Matter 속성 보고";
        record.identifier = identity;
        record.details.push({label: "Homey 기기 ID", value: identity}, {label: "기기 식별 근거", value: description});
      }
      record.matterSubscriptionProof = {kind};
      if (setup) {
        record.nodeId = setup.node.replace(/^0+(?=[\da-f])/, "");
        record.fabricIndex = setup.fabric;
        record.matterSubscriptionProof.lsid = setup.lsid;
        record.details.push({label: "Matter 보안 세션 노드 ID", value: "0x" + setup.node.toUpperCase()},
          {label: "Fabric Index", value: String(setup.fabric)}, {label: "Matter 로컬 세션 ID", value: String(setup.lsid)});
        for (const [proofRow, label] of setup.evidence) record.evidence.push({event: proofRow.event, label});
      }
      for (const {callback, record: direct} of proofRecords.slice(0, 2)) {
        if (direct === record) continue;
        record.evidence.push({event: direct.matterState.event, label: "동일 구독에서 보고된 도어 상태값"},
          {event: callback, label: description});
      }
    }
  }
}

/* ---- Boolean State report ↔ Homey alarm_contact callback within 100 ms, unique both ways ---- */
export function linkMatterContactReports(records, callbacks) {
  const reportsByScope = new Map();
  for (const record of records) {
    if (!record.matterState || record.device !== "unknown") continue;
    const scope = hubCaptureScope(record.matterState.event);
    if (!scope) continue;
    if (!reportsByScope.has(scope)) reportsByScope.set(scope, []);
    reportsByScope.get(scope).push(record);
  }
  const candidates = new Map();
  const pairs = new Map();
  for (const callback of callbacks) {
    const scope = hubCaptureScope(callback.event);
    const matches = (reportsByScope.get(scope) || []).filter(({matterState}) =>
      matterState.value === callback.value && callback.event.ts >= matterState.event.ts &&
      callback.event.ts - matterState.event.ts <= 100);
    for (const record of matches) {
      if (!candidates.has(record)) candidates.set(record, []);
      candidates.get(record).push(callback);
    }
    if (matches.length === 1) pairs.set(callback, matches[0]);
  }
  for (const [record, options] of candidates) {
    if (options.length !== 1 || pairs.get(options[0]) !== record) continue;
    const [{event, id}] = options;
    record.device = "contact";
    record.title = "도어 센서 Matter 상태 보고";
    record.identifier = id;
    record.details.push({label: "Homey 기기 ID", value: id},
      {label: "기기 식별 근거", value: "동일 상태값의 Homey 도어 센서 콜백"});
    record.evidence.push({event, label: "동일 상태값의 Homey 도어 센서 콜백"});
  }
}

/* ---- Zigbee RX frame ↔ Homey liveness lastSeen within ±40 ms, repeated for the same short address ---- */
export function linkZigbeeLiveness(records, events, scopeOf) {
  const tolerance = 40;
  const byScope = new Map();
  const bucketOf = ts => Math.floor(ts / tolerance);
  for (const record of records) {
    if (!record.zigbeeReceipt) continue;
    const indication = record.evidence.find(item => item.label === "같은 수신 프레임의 송신 노드와 클러스터")?.event;
    if (!indication) continue;
    const scope = scopeOf(indication);
    if (!scope) continue;
    if (!byScope.has(scope)) byScope.set(scope, new Map());
    const buckets = byScope.get(scope);
    const bucket = bucketOf(indication.ts);
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    buckets.get(bucket).push({record, gatewayTime: indication.ts});
  }
  if (!byScope.size) return;

  // Use the logged last-seen time and the gateway notification preceding RX.
  // The later Homey snapshot time is only the time at which this evidence was logged.
  const isoTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
  const matches = new Map();
  for (const event of events) {
    if (event.service !== "homey-pro") continue;
    const line = /^\s*zigbee:liveness:tracker\s+State=(\{[^\r\n]+\})\s*$/.exec(event.message || "");
    const buckets = line && byScope.get(scopeOf(event));
    if (!buckets) continue;
    let snapshot;
    try { snapshot = JSON.parse(line[1]); } catch { continue; }
    const snapshotTime = isoTime.test(snapshot?.timestamp) ? Date.parse(snapshot.timestamp) : NaN;
    if (!Array.isArray(snapshot?.devices) || !Number.isFinite(snapshotTime)) continue;
    const seenAtSnapshot = new Set();
    for (const device of snapshot.devices) {
      if (!isoTime.test(device?.lastSeen)) continue;
      const seen = Date.parse(device.lastSeen);
      if (!Number.isFinite(seen) || seen > snapshotTime) continue;
      const position = bucketOf(seen);
      const candidates = [-1, 0, 1].flatMap(offset => buckets.get(position + offset) || [])
        .filter(candidate => Math.abs(candidate.gatewayTime - seen) <= tolerance);
      if (candidates.length !== 1) {
        for (const {record} of candidates) matches.set(record, null);
        continue;
      }
      const {record, gatewayTime} = candidates[0];
      const name = typeof device.name === "string" ? device.name.trim() : "";
      const model = typeof device.modelId === "string" ? device.modelId : "";
      const key = JSON.stringify([name, model, seen]);
      const previous = matches.get(record);
      if (seenAtSnapshot.has(record) || (matches.has(record) && previous?.key !== key)) {
        matches.set(record, null);
      } else if (!previous || previous.snapshotTime > snapshotTime) {
        matches.set(record, {key, event, name, model, seen, snapshotTime, lastSeen: device.lastSeen, gap: Math.abs(gatewayTime - seen)});
      }
      seenAtSnapshot.add(record);
    }
  }

  // A device type requires repeated, independent matches for the same observed short address.
  const supported = new Map();
  for (const [record, match] of matches) {
    if (!match || !match.model.trim()) continue;
    const key = "zigbee:" + JSON.stringify([scopeOf(match.event), match.name, match.model, record.shortAddress]);
    if (!supported.has(key)) supported.set(key, []);
    supported.get(key).push({record, match});
  }
  for (const [identity, group] of supported) {
    if (new Set(group.map(({match}) => match.seen)).size < 2) continue;
    for (const {record, match} of group) {
      if (record.device !== "unknown") continue;
      const model = match.model;
      if (/^lumi\.vibration\.[\w-]+$/i.test(model)) record.device = "vibration";
      if (/^lumi\.(?:sensor_)?magnet(?:[._][\w-]+)?$/i.test(model)) record.device = "contact";
      record.deviceIdentity = identity;
      record.deviceLabel = match.name || model;
      record.details.push(
        {label: "Zigbee 기기 모델", value: match.model},
        {label: "Homey 마지막 관측 시각", value: match.lastSeen},
        {label: "게이트웨이와 관측 시각 차이 (ms)", value: String(match.gap)},
        {label: "기기 식별 근거", value: "Homey 마지막 관측 시각 대조"}
      );
      record.evidence.push({event: match.event, label: "Homey 마지막 관측 시각 대조"});
    }
  }
}

/* ---- Carry a confirmed EUI-64 join onto later frames/commands with the same short address ---- */
export function bindZigbeeReceiptIdentities(records) {
  const scopeOf = hubCaptureScope;
  const bindingsByScope = new Map();
  for (const record of records) {
    if (record.protocol !== "zigbee" || !record.ieeeAddress || record.zigbeeReceipt) continue;
    const joined = record.evidence.find(item => item.label === "동일 EUI-64 가입 상태" && /\bstatus:\s*0\b/i.test(item.event.message || ""));
    if (!joined) continue;
    const scope = scopeOf(joined.event);
    if (!bindingsByScope.has(scope)) bindingsByScope.set(scope, []);
    bindingsByScope.get(scope).push({record, joined});
  }
  for (const receipt of records) {
    if (!receipt.zigbeeReceipt && !receipt.zigbeeCommand) continue;
    const scope = scopeOf(receipt.evidence[0]?.event);
    const prior = (bindingsByScope.get(scope) || []).filter(item => item.joined.event.ts <= receipt.ts);
    const matches = prior.filter(({record}) => record.nodeId === receipt.nodeId);
    const addresses = new Set(matches.map(({record}) => record.ieeeAddress));
    if (addresses.size !== 1) continue;
    const [ieee] = addresses;
    if (prior.some(({record}) => record.ieeeAddress === ieee && record.nodeId !== receipt.nodeId)) continue;
    const binding = matches.reduce((last, next) => next.joined.event.ts > last.joined.event.ts ? next : last);
    receipt.ieeeAddress = ieee;
    receipt.identifier = binding.record.identifier;
    receipt.zigbeeIdentityEvidence = [
      binding.record.evidence.find(item => item !== binding.joined),
      binding.joined
    ].filter(Boolean);
  }
  applyZigbeeNamesByEui(records);
}

export function applyZigbeeNamesByEui(records) {
  const byEui = new Map();
  function keyOf(record, event) {
    const scope = hubCaptureScope(event);
    const eui = record.ieeeAddress;
    return scope && /^[\da-f]{16}$/i.test(eui || "") ? JSON.stringify([scope, eui.toLowerCase()]) : "";
  }
  // Establish the name from a frame with both a confirmed join and a Homey observation.
  for (const record of records) {
    if (!record.zigbeeReceipt || !record.deviceIdentity || !record.zigbeeIdentityEvidence?.length) continue;
    const frame = record.evidence.find(item => item.label === "Zigbee RX 프레임 원문");
    const homey = record.evidence.find(item => item.label === "Homey 마지막 관측 시각 대조");
    const model = record.details.find(field => field.label === "Zigbee 기기 모델")?.value;
    const key = frame && keyOf(record, frame.event);
    if (!key || !homey || !model || hubCaptureScope(homey.event) !== hubCaptureScope(frame.event)) continue;
    if (!byEui.has(key)) byEui.set(key, new Map());
    const names = byEui.get(key);
    const identity = JSON.stringify([record.device, record.deviceIdentity, record.deviceLabel, model]);
    if (!names.has(identity)) names.set(identity, []);
    names.get(identity).push({record, frame, homey, model});
  }
  for (const record of records) {
    if (record.protocol !== "zigbee" || record.device !== "unknown" || record.deviceIdentity) continue;
    const successfulJoin = record.evidence.find(item => item.label === "동일 EUI-64 가입 상태" &&
      /\bstatus:\s*0\b/i.test(item.event.message || ""));
    if (!successfulJoin && !record.zigbeeIdentityEvidence?.length) continue;
    const names = byEui.get(keyOf(record, record.evidence[0]?.event));
    if (names?.size !== 1) continue;
    const supports = names.values().next().value;
    const proof = supports.reduce((nearest, entry) =>
      Math.abs(record.ts - entry.record.ts) < Math.abs(record.ts - nearest.record.ts) ? entry : nearest);
    record.device = proof.record.device;
    record.deviceIdentity = proof.record.deviceIdentity;
    record.deviceLabel = proof.record.deviceLabel;
    record.details.push(
      {label: "Zigbee 기기 모델", value: proof.model},
      {label: "기기 식별 근거", value: "동일 EUI-64의 Zigbee 기기 기록"}
    );
    record.zigbeeIdentityEvidence = [
      ...(record.zigbeeIdentityEvidence || []),
      {event: proof.frame.event, label: "동일 EUI-64의 Zigbee 수신 원문"},
      {event: proof.homey.event, label: "동일 EUI-64의 Homey 기기 모델"}
    ];
  }
}

/* ---- Thread peer: same IPv6 address+port previously recorded for a Matter node of a known device ---- */
export function linkThreadMatterPeers(records) {
  function unicastEndpoint(value) {
    const match = /^\[([a-f0-9:]+)\]:(\d{1,5})$/i.exec(value || "");
    if (!match) return null;
    const port = Number(match[2]);
    if (port < 1 || port > 65535) return null;
    let host;
    try {
      host = new URL("http://[" + match[1] + "]").hostname;
    } catch {
      return null;
    }
    if (host === "[::]" || host === "[::1]" || host.startsWith("[ff")) return null;
    return host + ":" + port;
  }

  function append(map, key, entry) {
    const entries = map.get(key);
    if (entries) entries.push(entry);
    else map.set(key, [entry]);
  }

  const scopes = new Map();
  for (const record of records) {
    if (record.protocol !== "matter" || !record.nodeId || !Number.isInteger(record.fabricIndex)) continue;
    const address = unicastEndpoint(record.destinationAddress);
    const primary = record.evidence.find(item => item.label === "Matter 세션 대상 주소 갱신");
    if (!primary || !address) continue;
    const scopeKey = hubCaptureScope(primary.event);
    if (!scopes.has(scopeKey)) scopes.set(scopeKey, {byAddress: new Map(), byNode: new Map()});
    const scope = scopes.get(scopeKey);
    const node = record.fabricIndex + ":" + record.nodeId.toLowerCase();
    const entry = {address, node, time: primary.event.ts, primary, record};
    append(scope.byAddress, address, entry);
    append(scope.byNode, node, entry);
  }

  for (const record of records) {
    if (record.protocol !== "thread" || !record.evidence.length) continue;
    const remote = record.stage === "sent" ? record.destinationAddress :
      record.stage === "received" ? record.sourceAddress : null;
    const address = unicastEndpoint(remote);
    if (!address) continue;
    const scopeKey = hubCaptureScope(record.evidence[0].event);
    const scope = scopes.get(scopeKey);
    if (!scope) continue;

    const prior = (scope.byAddress.get(address) || []).filter(entry => entry.time <= record.ts);
    const nodes = new Set(prior.map(entry => entry.node));
    if (nodes.size !== 1) continue;

    // Refuse stale bindings and ties if the same node is observed at another endpoint.
    const node = nodes.values().next().value;
    const history = scope.byNode.get(node).filter(entry => entry.time <= record.ts);
    const latest = history.reduce((time, entry) => Math.max(time, entry.time), -Infinity);
    const current = history.filter(entry => entry.time === latest);
    if (current.some(entry => entry.address !== address)) continue;
    const supported = current.map(entry => {
      const proof = [
        entry.primary,
        entry.record.evidence.find(item => item.label === "Matter 노드 ID와 Homey 기기 식별자 매핑"),
        entry.record.evidence.find(item => item.label === "동일 Homey 기기의 도어 센서 기능")
      ];
      return proof.every(item => item && hubCaptureScope(item.event) === scopeKey && item.event.ts <= record.ts)
        ? {record: entry.record, proof} : null;
    }).filter(Boolean);

    const kinds = new Set(supported.map(entry => entry.record.device));
    if (kinds.size !== 1) continue;
    const [{record: matter, proof}] = supported;
    if (!matter.device || matter.device === "unknown" || matter.device === "hub") continue;
    record.threadPeer = {
      device: matter.device,
      label: matter.deviceLabel,
      identifier: matter.identifier,
      evidence: proof
    };
  }
}

export function communicationDevice(record) {
  return record.threadPeer?.device || record.device || "unknown";
}

export function communicationDeviceLabel(record) {
  return record.threadPeer?.label || record.deviceLabel;
}

/** Full pipeline used by the app: build, bind EUI-64 identities, link Thread peers. */
export function analyzeCommunications(events, sources = []) {
  const records = buildCommunicationRecords(events, sources);
  bindZigbeeReceiptIdentities(records);
  linkThreadMatterPeers(records);
  return records;
}

/* ---- Per-device summary: protocols, stages, endpoints and identifiers with record references ---- */
export const ENDPOINT_ROLE_LABELS = {
  advertised: "광고된 서비스 주소",
  response: "mDNS 응답 출발지",
  assigned: "할당된 주소",
  listener: "허브 수신 대기 주소",
  "rtc-local": "RTC 로컬 주소",
  "rtc-peer": "RTC 상대 주소",
  source: "출발지",
  destination: "목적지",
  "multicast-source": "멀티캐스트 출발지",
  "multicast-destination": "멀티캐스트 목적지",
  observed: "관찰된 주소",
  "service-host": "서비스 호스트"
};

export function buildCommunicationSummaries(records) {
  const groups = new Map();
  const seen = new Set();
  const deviceOrder = ["camera", "fridge", "contact", "vibration", "hub", "phone"];
  const endpointLabels = ENDPOINT_ROLE_LABELS;

  function validPort(value) {
    if (value == null || value === "") return null;
    const port = Number(value);
    return Number.isInteger(port) && port >= 0 && port <= 65535 ? port : null;
  }

  function ipv4Octets(address) {
    const octets = address.split(".");
    return octets.length === 4 && octets.every(octet => /^\d{1,3}$/.test(octet) && Number(octet) <= 255) ? octets.map(Number) : null;
  }

  function canonicalIPv6(address) {
    const [base, zone, invalidZone] = address.split("%");
    if (!base.includes(":") || zone === "" || invalidZone !== undefined) return null;
    const ipv4 = ipv4Octets(base.split(":").at(-1));
    const hex = ipv4 ?
      base.slice(0, base.lastIndexOf(":") + 1) + ((ipv4[0] << 8) | ipv4[1]).toString(16) + ":" + ((ipv4[2] << 8) | ipv4[3]).toString(16) : base;
    const segments = hex.split("::");
    if (segments.length > 2) return null;
    const words = segments.map(segment => segment ? segment.split(":") : []);
    const count = words.reduce((sum, segment) => sum + segment.length, 0);
    if (segments.length === 1 ? count !== 8 : count >= 8) return null;
    if (!words.every(segment => segment.every(word => /^[0-9a-f]{1,4}$/i.test(word)))) return null;
    const normalized = segments.length === 1 ? words[0] : [...words[0], ...Array(8 - count).fill("0"), ...words[1]];
    return normalized.map(word => word.toLowerCase().padStart(4, "0")).join(":") + (zone === undefined ? "" : "%" + zone);
  }

  function endpointFrom(value, defaultPort = null) {
    if (typeof value !== "string" || !value.trim()) return null;
    const text = value.trim();
    const bracketed = text.match(/^\[([^\]]+)\](?::(\d{1,5}))?$/);
    const hostPort = bracketed ? null : text.match(/^([^:]+):(\d{1,5})$/);
    const address = bracketed?.[1] || hostPort?.[1] || text;
    const port = validPort(bracketed?.[2] ?? hostPort?.[2] ?? defaultPort);
    const ipv4 = ipv4Octets(address);
    const ipv6 = canonicalIPv6(address);
    if (!ipv4 && !ipv6 && !/^[a-z0-9][a-z0-9_.-]*$/i.test(address)) return null;
    const canonical = ipv4 ? ipv4.join(".") : ipv6 || address.replace(/\.$/, "").toLowerCase();
    const scope = ipv4 ? (ipv4[0] >= 224 && ipv4[0] <= 239 ? "multicast" : "ipv4") :
      ipv6 ? (ipv6.startsWith("ff") ? "multicast" : "ipv6") : "hostname";
    return {
      address,
      port,
      canonical,
      scope,
      value: port == null ? address : (ipv6 ? "[" + address + "]" : address) + ":" + port
    };
  }

  function update(bucket, record) {
    bucket.count++;
    bucket.recordIds.push(record.id);
    bucket.firstTs = Math.min(bucket.firstTs, record.ts);
    if (record.ts >= bucket.lastTs) {
      bucket.lastTs = record.ts;
      bucket.latestRecordId = record.id;
    }
  }

  function add(map, key, fields, record) {
    if (!map.has(key)) {
      map.set(key, {
        key, ...fields, count: 0, firstTs: Infinity, lastTs: -Infinity, recordIds: [], latestRecordId: null
      });
    }
    const item = map.get(key);
    if (item.recordIds.at(-1) !== record.id) update(item, record);
  }

  function noteEndpoint(group, role, endpoint, record) {
    if (!endpoint) return;
    const qualifiedRole = endpoint.scope === "multicast" && (role === "source" || role === "destination") ?
      "multicast-" + role : role;
    const key = qualifiedRole + "|" + endpoint.canonical + "|" + (endpoint.port ?? "");
    add(group.endpoints, key, {kind: "endpoint", role: qualifiedRole, label: endpointLabels[qualifiedRole], ...endpoint}, record);
  }

  function noteIdentity(group, role, label, value, record, discriminator = "") {
    const key = role + "|" + value + "|" + discriminator;
    add(group.identifiers, key, {kind: role === "mac" ? "mac" : "identifier", role, label, value}, record);
  }

  function observations(group, record) {
    const source = endpointFrom(record.sourceAddress);
    const destination = endpointFrom(record.destinationAddress);
    if (record.protocol === "mdns") {
      noteEndpoint(group, "advertised", endpointFrom(record.address, record.port), record);
      noteEndpoint(group, "response", source, record);
    } else {
      const address = endpointFrom(record.address, record.port);
      const sameDestination = address && destination &&
        address.canonical === destination.canonical && address.port === destination.port;
      const addressRole = record.stage === "lease" ? "assigned" : record.stage === "listener" ? "listener" : "observed";
      if (!sameDestination) noteEndpoint(group, addressRole, address, record);
      noteEndpoint(group, record.protocol === "webrtc" ? "rtc-local" : "source", source, record);
      noteEndpoint(group, record.protocol === "webrtc" ? "rtc-peer" : "destination", destination, record);
    }
    for (const field of record.details || []) {
      if (!["서비스 호스트", "브로커 호스트", "광고 호스트"].includes(field.label)) continue;
      const host = endpointFrom(field.value, record.port);
      if (!host) continue;
      if (record.address && host.canonical === endpointFrom(record.address)?.canonical) continue;
      noteEndpoint(group, record.protocol === "mdns" ? "advertised" : "service-host", host, record);
    }

    const rawMac = typeof record.mac === "string" ? record.mac.replace(/[.:-]/g, "") : "";
    if (/^[\da-f]{12}$/i.test(rawMac)) {
      const mac = rawMac.toUpperCase().match(/.{2}/g).join(":");
      noteIdentity(group, "mac", "MAC 주소", mac, record);
    }

    const id = record.identifier == null ? "" : String(record.identifier).trim();
    if (record.protocol === "matter" && record.nodeId) {
      const fabric = record.fabricIndex;
      const value = "0x" + String(record.nodeId).toUpperCase().replace(/^0X/, "");
      noteIdentity(group, "matter-node", fabric ? "Matter 노드 ID (Fabric " + fabric + ")" : "Matter 노드 ID",
        value, record, String(fabric ?? ""));
    } else if (record.protocol === "zigbee") {
      if (record.ieeeAddress) {
        const ieee = String(record.ieeeAddress).replace(/^0x/i, "").toUpperCase();
        noteIdentity(group, "zigbee-eui", "Zigbee EUI-64", "0x" + ieee, record);
      }
      const short = record.shortAddress || (record.ieeeAddress && record.nodeId != null
        ? "0x" + Number(record.nodeId).toString(16).toUpperCase().padStart(4, "0") : "");
      if (/^0x[\da-f]{4}$/i.test(short)) {
        noteIdentity(group, "zigbee-short", "Zigbee 짧은 노드 주소", short, record, hubCaptureScope(record.evidence[0]?.event));
      }
    } else if (record.protocol === "mdns" && id) {
      noteIdentity(group, "service-instance", "mDNS 서비스 이름", id.replace(/\.$/, "").toLowerCase(), record);
    } else if (id) {
      noteIdentity(group, "device-id", "로그에 기록된 기기 ID", id, record);
    }
  }

  for (const record of records) {
    if (!record || typeof record.id !== "string" || seen.has(record.id) || !Number.isFinite(record.ts)) continue;
    seen.add(record.id);
    const device = communicationDevice(record);
    const key = record.deviceIdentity || device;
    if (!groups.has(key)) {
      groups.set(key, {
        id: key, device, labels: new Set(), labeledCount: 0, count: 0, firstTs: Infinity, lastTs: -Infinity,
        latestRecordId: null, recordIds: [], protocols: new Map(), stages: new Map(), endpoints: new Map(), identifiers: new Map()
      });
    }
    const group = groups.get(key);
    const label = communicationDeviceLabel(record);
    if (typeof label === "string" && label.trim()) {
      group.labels.add(label.trim());
      group.labeledCount++;
    }
    update(group, record);
    const protocol = record.protocol || "unknown";
    const stage = record.stage || "unknown";
    add(group.protocols, protocol, {}, record);
    add(group.stages, stage, {}, record);
    observations(group, record);
  }

  const rankGroup = ({id, device}) => id === "unknown" ? Infinity :
    deviceOrder.includes(device) ? deviceOrder.indexOf(device) : deviceOrder.length;
  const evidenceEntries = map => [...map.values()].sort((a, b) => b.count - a.count || b.lastTs - a.lastTs || a.key.localeCompare(b.key));
  return [...groups.values()].map(({labels, labeledCount, protocols, stages, endpoints, identifiers, ...group}) => ({
    ...group,
    deviceLabel: labels.size === 1 && labeledCount === group.count ? labels.values().next().value : null,
    protocols: evidenceEntries(protocols),
    stages: evidenceEntries(stages),
    endpoints: evidenceEntries(endpoints),
    identifiers: evidenceEntries(identifiers)
  })).sort((a, b) => (rankGroup(a) - rankGroup(b)) || a.id.localeCompare(b.id));
}

/**
 * Link executions and communications that cite the same source line, when the execution is unique.
 * Returns {executionByCommunication: Map<commId, execution>, communicationsByExecution: Map<execId, record[]>}.
 */
export function indexCommunicationLinks(executions, communications) {
  const evidenceKey = event => event.fileId + ":" + event.line;
  const evidence = new Map();
  for (const execution of executions) {
    for (const item of execution.evidence) {
      const key = evidenceKey(item.event);
      const prior = evidence.get(key);
      if (prior === undefined || prior === execution) evidence.set(key, execution);
      else evidence.set(key, null);
    }
  }
  const executionByCommunication = new Map();
  const communicationsByExecution = new Map();
  for (const record of communications) {
    if (record.diagnosticOnly) continue;
    const linked = new Set(record.evidence.map(item => evidence.get(evidenceKey(item.event))).filter(Boolean));
    if (linked.size !== 1) continue;
    const execution = linked.values().next().value;
    executionByCommunication.set(record.id, execution);
    const entries = communicationsByExecution.get(execution.id) || [];
    entries.push(record);
    communicationsByExecution.set(execution.id, entries);
  }
  return {executionByCommunication, communicationsByExecution};
}
