// Regression checks for the analysis engine. Run: node tests/check-engine.mjs
// Uses synthetic timestamps and identifiers only (no account or captured log data).
import assert from "node:assert/strict";
import * as engine from "../app/src/engine/index.js";

const {
  parseTimelineText, buildCommunicationRecords, buildCommunicationSummaries,
  linkZigbeeLiveness, bindZigbeeReceiptIdentities, linkMatterContactReports, hubCaptureScope,
  linkMatterSubscriptionProof, buildExecutionRecords, discoverTimelineEvent, reviewHubWallTimes,
  buildHubVoiceRecords, organizeHubVoiceRecords, buildHubVoiceMusicRecords, parseSearchQuery, buildTimelineMatches,
  watchdogRecords, enrichEvent, buildSceneObservations, buildSceneReplay, decodeSceneLayout, buildSceneExample,
  SCENE_DIMENSIONS, SCENE_LAYOUT_FORMAT
} = engine;

let nextFile = 1;
function parse(name, lines, importBatch = 1) {
  const file = {name, path: "log/" + name, year: 2026, offsetMinutes: 0};
  const id = nextFile++;
  return parseTimelineText(lines.join("\n"), file).events.map(event =>
    ({...event, fileId: id, importBatch}));
}

/* ---- Zigbee frame ↔ Homey liveness ---- */
function matchZigbee(secondBatch = 1, model = "vendor.new.model", competing = false) {
  const frames = parse("z3gateway.log", [
    "[Nov 08 23:45:27.665] homey-z3gateway[1657]: EmitZclMessageIndication - type: 0x00, nodeId: 17357, sourceEndpoint: 1, clusterId: 64704, length: 4 rssi: -21.",
    "[Nov 08 23:45:27.666] homey-z3gateway[1657]: T000DD976:RX len 4, ep 01, clus 0xFCC0 FC 1C seq 87 cmd 0A payload[00 01 02 03]",
    "[Nov 08 23:46:27.661] homey-z3gateway[1657]: EmitZclMessageIndication - type: 0x00, nodeId: 17357, sourceEndpoint: 2, clusterId: 64704, length: 4 rssi: -21.",
    "[Nov 08 23:46:27.662] homey-z3gateway[1657]: T000DD977:RX len 4, ep 01, clus 0xFCC0 FC 1C seq 88 cmd 0A payload[00 01 02 04]"
  ]);
  const snapshots = [45, 46].map(minute => {
    const devices = [{name: "Test sensor", modelId: model, lastSeen: "2026-11-08T23:" + minute + ":27.663Z"}];
    if (competing) devices.push({...devices[0], name: "Other sensor"});
    const snapshot = {timestamp: "2026-11-08T23:" + minute + ":29.000Z", devices};
    return "[Nov 08 23:" + minute + ":29.000] homey-pro[839]: zigbee:liveness:tracker State=" + JSON.stringify(snapshot);
  });
  const events = [...frames, ...parse("homey-pro.log", snapshots, secondBatch)].sort((a, b) => a.ts - b.ts);
  const records = buildCommunicationRecords(events);
  assert.equal(records.length, 2);
  return records;
}

const knownZigbee = matchZigbee();
assert(knownZigbee.every(record => record.deviceIdentity && record.deviceLabel === "Test sensor"));
assert(knownZigbee.every(record => record.shortAddress === "0x43CD" && !record.ieeeAddress));
assert(knownZigbee.every(record => record.evidence.some(item => item.event.fileName === "homey-pro.log")));
assert(knownZigbee[1].details.some(field => field.label === "출발 엔드포인트" && field.value === "2"));
assert(knownZigbee[1].details.some(field => field.label === "RX 로그 엔드포인트" && field.value === "0x01"));
assert.equal(buildCommunicationSummaries(knownZigbee)[0].deviceLabel, "Test sensor");
assert(matchZigbee(1, "lumi.vibration.agl01").every(record => record.device === "vibration"));
assert(matchZigbee(2).every(record => !record.deviceIdentity));
assert(matchZigbee(1, "vendor.new.model", true).every(record => !record.deviceIdentity));

const zigbeeAddressHistory = [
  "[Nov 08 23:44:26.950] homey-z3gateway[1657]: Sent IAS Zone Client Command to 0x43CD (1 -> 1) status: 0x00",
  "[Nov 08 23:44:27.100] homey-z3gateway[1657]: emberAfTrustCenterJoinCallback - status STANDARD_SECURITY_SECURED_REJOIN, decision 3, nodeId: 17357, eui64: 0x0123456789ABCDEF",
  "[Nov 08 23:44:27.110] homey-z3gateway[1657]: EmitDeviceJoinedIndication - eui64: 0x0123456789ABCDEF, status: 0.",
  "[Nov 08 23:44:28.000] homey-z3gateway[1657]: Sent IAS Zone Client Command to 0x43CD (1 -> 1) status: 0x00"
];
function bindZigbeeTest(importBatch = 1, conflict = false) {
  const history = buildCommunicationRecords(parse("z3gateway.log.1", zigbeeAddressHistory, importBatch));
  const proven = matchZigbee(1, "lumi.vibration.agl01");
  if (conflict) proven[1].deviceLabel = "Other sensor";
  bindZigbeeReceiptIdentities([...history, ...proven]);
  return history;
}
const [beforeJoin, rejoin, afterJoin] = bindZigbeeTest();
assert.equal(beforeJoin.device, "unknown");
assert.equal(rejoin.device, "vibration");
assert.equal(afterJoin.device, "vibration");
assert.equal(afterJoin.ieeeAddress, "0123456789abcdef");
assert(afterJoin.zigbeeIdentityEvidence.some(item => item.event.fileName === "homey-pro.log"));
assert(bindZigbeeTest(2).every(record => record.device === "unknown"));
assert(bindZigbeeTest(1, true).every(record => record.device === "unknown"));

/* ---- Matter contact report ↔ Homey callback ---- */
const matterEvent = {filePath: "log/matter.log", importBatch: 1, ts: 1000};
const report = () => ({device: "unknown", protocol: "matter", matterState: {value: "true", event: matterEvent},
  details: [], evidence: []});
const contact = (importBatch = 1, value = "true", ts = 1012) =>
  ({id: "test-device", value, event: {filePath: "log/homey-pro.log", importBatch, ts}});
for (const callback of [contact(2), contact(1, "false"), contact(1, "true", 1101), contact(1, "true", 999)]) {
  const record = report();
  linkMatterContactReports([record], [callback]);
  assert.equal(record.device, "unknown");
}
const ambiguousReports = [report(), report()];
linkMatterContactReports(ambiguousReports, [contact()]);
assert(ambiguousReports.every(record => record.device === "unknown"));
const identifiedReport = report();
linkMatterContactReports([identifiedReport], [contact()]);
assert.equal(identifiedReport.device, "contact");
assert.equal(identifiedReport.evidence[0].event.filePath, "log/homey-pro.log");
assert.equal(identifiedReport.nodeId, undefined);

/* ---- Matter subscription context ---- */
function linkSubscriptionContext({competingId = false, otherFolder = false, otherDevice = false, oneCallback = false} = {}) {
  const subscriptions = parse("matter.log.2", [0, 1, 2].map(index => {
    const second = 45 + index;
    const epoch = Date.parse("2026-11-08T23:45:" + second + "Z") / 1000;
    return "[Nov 08 23:45:" + second + ".000] homey-matter[1956]: [" + epoch +
      ".000000][1956:1960] CHIP:DMG: SubscriptionId = 0xABC12345,";
  }));
  const uuid = "00000000-0000-4000-8000-000000000001";
  const callbacks = parse("homey-pro.log.3", ["true", "false"].map((value, index) =>
    "[Nov 08 23:45:" + (45 + index) + ".010] homey-pro[839]: Homey [log][ManagerVirtualDevice][VirtualDeviceMatter:" +
      (otherDevice && index === 1 ? uuid.slice(0, -1) + "2" : uuid) +
      "] [DeviceCallback] CapabilityId : alarm_contact, value : " + value + ", eventData : undefined"
  ));
  if (otherFolder) callbacks[1].filePath = "other-log/homey-pro.log.3";
  if (oneCallback) callbacks.pop();
  const records = subscriptions.map((sub, index) => {
    const callback = callbacks[index];
    return {
      id: "case-" + index, protocol: "matter", stage: "reported", device: callback ? "contact" : "unknown",
      identifier: callback ? uuid : undefined, details: [],
      matterState: {event: sub, value: index === 1 ? "false" : "true"},
      evidence: [{event: sub, label: "Matter 구독 ID"}, ...(callback ? [{event: callback, label: "동일 상태값의 Homey 도어 센서 콜백"}] : [])]
    };
  });
  const extra = competingId ? [{...subscriptions[2], message: subscriptions[2].message.replace("ABC12345", "ABC00001")}] : [];
  linkMatterSubscriptionProof(records, [...subscriptions, ...extra]);
  return records[2];
}
const contextualReport = linkSubscriptionContext();
assert.equal(contextualReport.device, "contact");
assert.equal(contextualReport.matterSubscriptionProof.kind, "callback-context");
assert.equal(contextualReport.nodeId, undefined);
assert.equal(contextualReport.destinationAddress, undefined);
assert(contextualReport.evidence.some(item => item.label === "동일 구독의 도어 센서 콜백 대조"));
for (const option of ["competingId", "otherFolder", "otherDevice", "oneCallback"]) {
  assert.equal(linkSubscriptionContext({[option]: true}).device, "unknown");
}

/* ---- Thread UDP three-line message ---- */
const packet = parse("otbr-agent.log", [
  "[Nov 08 23:45:27.663] otbr-agent[12]: 02d.23:59:59.999 [I] MeshForwarder-: Sent IPv6 UDP msg, len:53, chksum:00ff",
  "[Nov 08 23:45:27.680] otbr-agent[12]: 03d.00:00:00.000 [I] MeshForwarder-:     src: [fe80::1]:12345",
  "[Nov 08 23:45:27.685] otbr-agent[12]: 03d.00:00:00.001 [I] MeshForwarder-:     dst: [fd00::2]:5540"
]);
const sent = buildCommunicationRecords(packet);
assert.equal(sent.length, 1);
assert.equal(sent[0].destinationAddress, "[fd00::2]:5540");
assert.equal(buildCommunicationRecords(packet.map((event, i) => i === 2 ? {...event, pid: "13"} : event)).length, 0);
assert.equal(buildCommunicationRecords(packet.map((event, i) => i === 2 ? {...event, line: 8} : event)).length, 0);

/* ---- MQTT listener ---- */
const broker = parse("comqtt.log", [
  '{"time":"2026-11-08T23:45:27.663Z","msg":"attached listener","address":"localhost:1883","protocol":"tcp","id":"mqtt"}',
  '{"time":"2026-11-08T23:45:27.664Z","msg":"attached listener","address":"localhost:99999","protocol":"tcp","id":"bad-port"}'
]);
const listeners = buildCommunicationRecords(broker);
assert.equal(listeners.length, 1);
assert.equal(listeners[0].stage, "listener");
assert(listeners[0].diagnosticOnly && !listeners[0].destinationAddress);

/* ---- CLIP voice control intent ---- */
const turn = (intent) => parse("clip.log", [
  "[Nov 08 23:45:27.663] clip.bin[408]: ASR Result: 냉장고 온도 내려 줘",
  "[Nov 08 23:45:29.663] clip.bin[408]: nlp: " + JSON.stringify({info: {userText: "냉장고 온도 내려 줘", intent, tts: "네."}})
]);
assert.equal(buildExecutionRecords(turn("GAI_DEVICE_STATUS")).length, 0);
const commands = buildExecutionRecords(turn("GAI_DEVICE_CONTROL"));
assert.equal(commands.length, 1);
assert.equal(commands[0].evidence.length, 2);
assert.equal(commands[0].device, "fridge");
assert.equal(commands[0].method, "voice");

/* ---- Routine flowAction ---- */
const routinePrefix = "[Nov 08 23:45:29.663] Routine[123]: flowAction body: ";
const sourceOnly = parse("app.log", [routinePrefix +
  '{"ruleId":"rule-1","flowType":"action","homeId":"home-1","deviceId":"source-1","sourceTarget":"INT.IoT.HejCamera","actions":[{"code":{"target":']);
const sourceRequest = buildExecutionRecords(sourceOnly);
assert.equal(sourceRequest.length, 1);
assert.equal(sourceRequest[0].device, "unknown");
const explicitTarget = parse("app.log", [routinePrefix +
  '{"ruleId":"rule-1","flowType":"action","homeId":"home-1","deviceId":"source-1","sourceTarget":"INT.IoT.HejCamera","actions":[{"code":{"target":"REFRIGERATOR"}}]}']);
assert.equal(buildExecutionRecords(explicitTarget)[0].device, "fridge");

/* ---- Discovery types ---- */
const cameraVoice = parse("clip.log", [
  '[Nov 08 23:45:27.663] clip.bin[408]: [VrAsrProcess::downstream_handle_name(3616)] [processSttResultData] {"type":"RESULT","results":["홈카메라 움직임 감지 횟수 알려 줘"]}',
  '[Nov 08 23:45:28.663] clip.bin[408]: [VrAsrProcess::process_nlp_data(3314)] [NLP] LG Text: 홈카메라의 움직임 감지 횟수는 확인할 수 없어요.',
  '[Nov 08 23:45:28.664] clip.bin[408]: nlp: {"info":{"tts":"횟수는 확인할 수 없어요.","userText":"홈카메라 움직임 감지 횟수 알려 줘","intent":"GAI_DEVICE_STATUS"}}'
]);
assert.deepEqual(Array.from(cameraVoice, event => discoverTimelineEvent(event)?.key),
  ["voice.asr", "voice.reply", "voice.statusQuery"]);

const cameraRecords = parse("camera.log", [
  '{"time":"2026-11-08T23:45:27.663Z","event":"motion_detected","detected":true}',
  '{"time":"2026-11-08T23:45:28.663Z","event":"motion_detected","detected":false}',
  '{"time":"2026-11-08T23:45:29.663Z","event":"motion_detected","motionDetected":0}',
  '{"time":"2026-11-08T23:45:30.663Z","message":"홈카메라 움직임 감지 횟수 알려 줘"}',
  '{"time":"2026-11-08T23:45:31.663Z","message":"홈카메라 움직임 감지"}'
]);
assert.deepEqual(Array.from(cameraRecords, event => discoverTimelineEvent(event)?.key === "camera.motion"),
  [true, false, false, false, true]);

/* ---- Wall-clock review (boot-time clock, year end) ---- */
const throughYearEnd = {reference: Date.UTC(2026, 11, 31), offsetMinutes: 0, autoYear: true};
const earlyBoot = parse("kernel.log.2", [
  "[Dec 24 10:50:31.613] kernel: Booting Linux",
  "[Dec 24 10:50:35.440] kernel: audit: type=1325 audit(1703415035.436:2): table=filter",
  "[Sep 29 07:30:33.817] kernel: [  241.409540] wlan: wlan0 START SCAN"
]);
reviewHubWallTimes(earlyBoot, "kernel.log.2", throughYearEnd);
assert(earlyBoot[0].clockUnresolved && earlyBoot[1].clockUnresolved);
assert.match(earlyBoot[1].raw, /1703415035\.436/);
assert.equal(earlyBoot[2].clockUnresolved, undefined);
assert.equal(earlyBoot[2].ts, Date.parse("2026-09-29T07:30:33.817Z"));

const clipReset = parse("clip.log.14", [
  "[Dec 24 10:50:46.109] clip.bin[667]: [VrStateManager::system_time_print(1903)] [NONE] 2023-12-24 10:50:46.096 [listenerCB_onDetected]",
  "[Sep 29 07:30:30.685] clip.bin[667]: Status update"
]);
reviewHubWallTimes(clipReset, "clip.log.14", throughYearEnd);
assert(clipReset[0].clockUnresolved);
assert.equal(clipReset[1].clockUnresolved, undefined);

const actualDecember = parse("kernel.log", ["[Dec 24 10:50:31.613] kernel: Drive ready"]);
reviewHubWallTimes(actualDecember, "kernel.log", throughYearEnd);
assert.equal(actualDecember[0].clockUnresolved, undefined);
const dateWithoutYear = parse("clip.log", ["[Dec 24 10:50:31.613] clip.bin[667]: Status update"]);
reviewHubWallTimes(dateWithoutYear, "clip.log", {...throughYearEnd, reference: Date.UTC(2026, 11, 9)});
assert(dateWithoutYear[0].clockUnresolved);

const newYear = parseTimelineText([
  "[Dec 31 23:59:59.123] kernel: Drive ready",
  "[Jan 01 00:00:00.123] kernel: Status update"
].join("\n"), {name: "kernel.log", year: 2027, offsetMinutes: 0}).events;
reviewHubWallTimes(newYear, "kernel.log", {...throughYearEnd, reference: Date.UTC(2027, 0, 2)});
assert.deepEqual(Array.from(newYear, record => new Date(record.ts).toISOString()),
  ["2026-12-31T23:59:59.123Z", "2027-01-01T00:00:00.123Z"]);

const homeySnapshot = parseTimelineText(
  '[Nov 23 00:46:32.644] homey-pro[839]: zigbee:liveness:tracker State={"timestamp":"2026-11-23T00:46:32.630Z","devices":[{"lastSeen":"2026-11-22T23:58:07.452Z"}]}',
  {name: "homey-pro.log", year: 2027, offsetMinutes: 540}).events[0];
assert.equal(homeySnapshot.ts, Date.parse("2026-11-23T00:46:32.630Z"));
assert.equal(homeySnapshot.timeEvidence, "Homey 상태 스냅샷 UTC 시각");

/* ---- Inner timestamps: Matter, bt_player, cpcd ---- */
const matterLine = parseTimelineText(
  "[Nov 16 20:47:17.191] homey-matter[1956]:  [1794862037.191783][1956:1960] CHIP:CSM: FindOrEstablishSession: PeerId = [1:00000000B42FC167]",
  {name: "matter.log.8", year: 2026, offsetMinutes: 0}).events[0];
assert.equal(matterLine.timeEvidence, "Matter 내부 Unix 시각");
assert.equal(matterLine.tid, "1960");
assert.equal(matterLine.ts, 1794862037191);
const player = parseTimelineText(
  "[Nov 24 14:08:21.944] bt_player[215]:  14:08:21, INFO  print_monitor:191:  BT    <X:X> [1795529301] power[1] discov[0] conn[0[] play[0] trans[BT_TRANSPORT_DISCONNECT:BT_TRANSPORT_IDLE] vol[38])",
  {name: "bt_player.log", year: 2026, offsetMinutes: 0}).events[0];
assert.equal(player.timeEvidence, "플레이어 내부 Unix 시각");
assert.equal(player.ts, Date.parse("2026-11-24T14:08:21.944Z"));
const cpcd = parseTimelineText(
  "[Sep 29 07:30:38.054] cpcd[2236]:  [2026-09-29T07:30:37.054430Z] Info : [CPCd v4.4.2.0] [Library API v3] [RCP Protocol v5]",
  {name: "cpcd.log", year: 2026, offsetMinutes: 0}).events[0];
assert.equal(cpcd.timeEvidence, "CPCd 내부 UTC 시각");
assert.equal(cpcd.ts, Date.parse("2026-09-29T07:30:37.054Z"));

/* ---- Watchdog blocks ---- */
const watchdog = watchdogRecords([
  "==========(Nov 21 07:26:58)=========",
  'WIFI==> wlan0 IEEE 802.11 ESSID:"DFRC" Bit Rate=72.2 Mb/s Tx-Power=24 dBm Link Quality=70/70 Signal level=-36 dBm',
  "  BT==> Active: active (running) since Sun 2023-12-24 10:50:32 UTC; 2 years 10 months ago Main PID: 215 (bt_player)",
  "CLIP==> Active: active (running) since Sun 2023-12-24 10:50:42 UTC; 2 years 10 months ago Main PID: 954 (clip.bin)",
  "==========(Nov 21 07:27:58)========="
].join("\n"), {name: "clip_alive_check.log", year: 2026, offsetMinutes: 0}, {});
assert.equal(watchdog.events.length, 2);
assert.equal(watchdog.events[0].format, "clip-watchdog");
assert.equal(watchdog.events[0].endLine, 4);
assert.match(watchdog.events[0].message, /ESSID:"DFRC"/);

/* ---- Enrichment and search ---- */
const enriched = parse("clip.log.5", ["[Nov 12 19:23:01.000] clip.bin[408]: ASR Result: 냉장고 온도 1도 내려 줘 requestId=req-abcdef-0001"]);
const type = enrichEvent(enriched[0], {id: 7, name: "clip.log.5", path: "log/clip.log.5", importBatch: 1});
assert.equal(type.key, "voice.asr");
assert.equal(enriched[0].homeOrigin, "hub");
assert.equal(enriched[0].fileId, 7);
const query = parseSearchQuery('"냉장고 온도" | door');
assert.equal(query.match("asr result: 냉장고 온도 1도"), "검색어 일치");
assert.equal(query.match("nothing"), null);
const matches = buildTimelineMatches(enriched, "냉장고", {windowSeconds: 15, includeNearby: true, sourceIds: new Set(["7"])});
assert.equal(matches.counts.direct, 1);

/* ---- Hub voice records ---- */
const voiceEvents = parse("clip.log.2", [
  "[Nov 12 19:23:10.100] clip.bin[408]: ASR Result: 냉장고 온도 1도 내려 줘",
  '[Nov 12 19:23:11.200] clip.bin[408]: nlp: {"info":{"userText":"냉장고 온도 1도 내려 줘","intent":"GAI_DEVICE_CONTROL","tts":"네, 알겠어요."}}',
  "[Nov 12 19:23:11.300] clip.bin[408]:  [VrAsrProcess::process_nlp_data(3314)] [NLP] LG Text: 네, 알겠어요.",
  "[Nov 12 19:23:11.400] clip.bin[408]:  [VrStateManager::system_time_print(1903)] [NONE] 2026-11-12 19:23:11.400 [received TTS]",
  "[Nov 12 19:23:11.500] clip.bin[408]:  [VrAsrProcess::create_new_tts_mp3_file_and_play(474)] [TTS] Created WAV: /lg_rw/tts/LG_TTS_56.wav, pcm size: 56456",
  "[Nov 12 19:23:11.600] clip.bin[408]:  [VrStateManager::vr_send_play_audio_2_audio_service(2315)] cmd: play, info: TTS, type: wav, path: /lg_rw/tts/LG_TTS_56.wav"
]);
for (const event of voiceEvents) enrichEvent(event, {id: event.fileId, name: "clip.log.2", path: "log/clip.log.2", importBatch: 1});
const voice = buildHubVoiceRecords(voiceEvents);
assert.equal(voice.length, 1);
assert.equal(voice[0].kind, "conversation");
assert.equal(voice[0].user.text, "냉장고 온도 1도 내려 줘");
assert.equal(voice[0].reply.text, "네, 알겠어요.");
assert.equal(voice[0].playback.length, 1);
assert.equal(voice[0].playback[0].filename, "LG_TTS_56.wav");
assert(voice[0].evidence.some(item => item.label === "같은 경로의 합성음 WAV 생성"));
const feeds = organizeHubVoiceRecords(voice, buildHubVoiceMusicRecords(buildExecutionRecords(voiceEvents), voiceEvents));
assert.equal(feeds.command.length, 1);
assert.equal(feeds.playback.length, 1);

/* ---- Scene replay and layout ---- */
const observations = buildSceneObservations(voiceEvents);
assert.equal(observations.length, 1);
assert.equal(observations[0].device, "hub");
const steps = buildSceneReplay(buildExecutionRecords(voiceEvents), [], observations, key => key);
assert(steps.length >= 2);
assert(steps.every((step, index) => index === 0 || step.ts >= steps[index - 1].ts));
const example = buildSceneExample();
assert.equal(decodeSceneLayout({format: SCENE_LAYOUT_FORMAT, version: 1, size: SCENE_DIMENSIONS, items: example}).length, example.length);
assert.throws(() => decodeSceneLayout({format: SCENE_LAYOUT_FORMAT, version: 1, size: SCENE_DIMENSIONS, items: [{...example[0], x: -1}]}));

console.log("Engine checks passed.");
