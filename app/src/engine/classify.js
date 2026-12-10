/* Per-record classification: origin device, mentioned devices, hub log diagnostics, discovery types. */
import {clipUtteranceText, readClipNlpPayload} from "./common.js";

/** Device keys shown across the tool. Bits are used for fast mask filtering of raw-log rows. */
export const DEVICES = [
  {key: "hub", label: "ThinQ 허브"}, {key: "phone", label: "휴대폰"},
  {key: "fridge", label: "냉장고"}, {key: "contact", label: "도어 센서"},
  {key: "vibration", label: "진동 센서"}, {key: "camera", label: "홈카메라"}
].map((device, index) => ({...device, bit: 1 << index}));
export const DEVICE_BY_KEY = new Map(DEVICES.map(device => [device.key, device]));
export const deviceBit = key => DEVICE_BY_KEY.get(key)?.bit || 0;

export const HOME_SEARCH_PRESETS = [
  {id: "fridge", label: "냉장고", terms: ["냉장고", "냉장실", "냉동고", "냉동실", "fridge", "refrigerator", "freezer"]},
  {id: "contact", label: "도어 센서", terms: ["도어 센서", "문센서", "접촉 센서", "문 열림", "문 닫힘", "도어 열림", "도어 닫힘", "alarm_contact", "contact sensor", "door sensor", "door open", "door closed"]},
  {id: "vibration", label: "진동 센서", terms: ["진동 센서", "진동 감지", "진동센서", "alarm_vibration", "vibration sensor", "vibration detected"]},
  {id: "camera", label: "홈카메라", terms: ["홈카메라", "카메라", "home camera", "hejhome", "ipc camera", "privacy mode", "프라이버시 모드", "DP105"]},
  {id: "hub", label: "허브 음성", terms: ["호출어", "ASR Result", "nlp:", "wake word", "wakeword", "HATWD", "TTS", "ThinQ ON"]},
  {id: "phone", label: "휴대폰 앱", terms: ["휴대폰", "스마트폰", "ThinQ 앱", "모바일 앱", "Android app", "com.lgeha.nuts"]}
];

/** Origin device (hub/phone) and mentioned devices from file location, service and body text. */
export const inferHomeEvent = (() => {
  const phoneSource = /(?:^|[\/ _-])(?:fresh[ _-]?phone[ _-]?adb|phone(?:[ _-](?:adb|capture|logcat))?|smartphone|휴대폰|스마트폰|안드로이드[ _-]?앱|lg[ _-]thinq[ _-]app)(?:$|[\/ _.-])/i;
  const hubSource = /(?:^|[\/ _-])(?:lg_rw|fresh[ _-]?hub[ _-]?adb|hub(?:[ _-](?:adb|logs?|capture))?|허브)(?:$|[\/ _.-])/i;
  const hubFile = /^(?:clip(?:_alive_check)?|homey-pro|matter(?:-thread-zigbee)?|otbr-agent|z3gateway|bt_player|comqtt|cpcd)\.log(?:[.-]|$)/i;
  const hubService = /^(?:clip(?:\.bin)?|homey(?:-pro)?|otbr-agent|z3gateway|bt_player|comqtt|cpcd)(?:\[\d+\])?$/i;
  const phonePackage = /\bcom\.lgeha\.nuts\b/i;

  const fridge = /냉장고|냉동고|냉[장동]실|\b(?:fridge|refrigerator|freezer)(?:temperature|setpoint|door|temp)?\b/i;
  const explicitContact = /(?:문|도어|접촉|열림)\s*센서|\b(?:alarm[_ -]?contact|contact[_ -]?sensor|door[_ -]?sensor)\b/i;
  const genericDoor = /(?:문|도어)\s*(?:열림|닫힘|열렸|닫혔)|\bdoor[ _-]?(?:open(?:ed)?|clos(?:e|ed))\b/i;
  const vibration = /진동\s*(?:센서|감지)|\b(?:alarm[_ -]?vibration|vibration[_ -]?sensor|vibration[_ -]?detected)\b/i;
  const camera = /카메라|홈\s*캠|스마트\s*캠|\b(?:hejhome|ipcam|camera|cctv)(?:[_ -]?status)?\b/i;
  const hub = /(?:AI|ThinQ|스마트홈|LG|홈)\s*허브|음성\s*허브|허브(?:가|에서|의|를|에)\s|\b(?:thinq[ _-]*on|voicehub|smart[ _-]?home[ _-]?hub)\b/i;
  const phone = /휴대폰|스마트폰|핸드폰|아이폰|모바일\s*앱|안드로이드\s*앱|ThinQ\s*앱|\b(?:android|mobile|phone)[ _-]?app\b/i;

  function recordAction(body, devices) {
    if (/\bASR\s+Result\s*:|음성\s*인식\s*결과/i.test(body)) return "발화 인식";
    if (/\bnlp\s*:/i.test(body) && /["']tts["']\s*:/i.test(body)) return "응답문 기록";
    if (/\bwake[ _-]?word\b.{0,25}\b(?:detected|recognized)\b|호출어\s*(?:감지|인식)/i.test(body)) return "호출어 감지";
    if (/\b(?:tts|voice|speech)[ _-]+playback\b.{0,25}\b(?:completed|finished|ended)\b|(?:응답|음성)\s*재생\s*(?:완료|종료)/i.test(body)) return "음성 재생 종료";
    if (/\b(?:tts|voice|speech)[ _-]+playback\b|(?:응답|음성)\s*재생/i.test(body)) return "음성 재생";

    if (devices.includes("contact") || devices.includes("fridge")) {
      const closed = /(?:문|도어)\s*닫힘|\bdoor[ _-]?closed\b/i;
      const opened = /(?:문|도어)\s*열림|\bdoor[ _-]?opened\b/i;
      const statusKey = /(?:(?:문|도어)\s*(?:열림|닫힘)|\bdoor[ _-]?(?:opened|closed)\b)["']?\s*[:=]\s*(?:false|true|[01])\b/i;
      if ((closed.test(body) || opened.test(body)) && statusKey.test(body)) return "도어 상태 기록";
      if (closed.test(body)) return "닫힘 기록";
      if (opened.test(body)) return "열림 기록";
    }
    if (devices.includes("fridge") &&
        /온도.{0,24}(?:설정|내려|올려|변경)|\bsetpoint\b.{0,32}\b(?:change|set|acknowledged)/i.test(body)) return "온도 설정 기록";
    if (devices.includes("vibration") && /진동\s*감지|\bvibration[ _-]?detected\b/i.test(body)) return "진동 감지";
    if (devices.includes("camera") && /프라이버시\s*모드|사생활\s*모드|\b(?:privacy|private)[ _-]?mode\b/i.test(body)) return "프라이버시 모드";
    if (/\b(?:attribute|state|status)\s+report\b|(?:기기|센서)\s*상태\s*(?:보고|갱신)/i.test(body)) return "상태 보고";
    if (/\b(?:automation|routine)\b.{0,24}\b(?:trigger|execute|run)\w*|\b(?:trigger|execute|run)\w*.{0,24}\b(?:automation|routine)\b|자동화\s*(?:실행|동작)|루틴\s*(?:실행|동작)/i.test(body)) return "자동화 실행";
    if (/\bpush[ _-]?notification\b|알림\s*(?:발송|수신|전송)/i.test(body)) return "알림 기록";
    return "";
  }

  return function (event) {
    if (!event || typeof event !== "object") return {origin: null, devices: [], action: ""};
    const source = String(event.filePath || event.sourcePath || event.path || event.fileName || "").replace(/\\/g, "/");
    const filename = String(event.fileName || source.slice(source.lastIndexOf("/") + 1));
    const service = String(event.service || "");
    const raw = typeof event.raw === "string" ? event.raw : "";
    const message = typeof event.message === "string" ? event.message : "";
    const text = raw.includes(message) ? raw || message : message + "\n" + raw;
    const body = text.replace(/(?:^|[^\w.-])["']?(?:(?:request|req|correlation|trace|session|conversation|interaction|event|command|message|msg|device|account|user|home)[-_]?(?:id|uuid)|cagSessionId|x-dtq-session-id)["']?\s*[:=]\s*["']?[a-z0-9][a-z0-9._:/-]*/gi, " ");
    const format = String(event.format || "");

    let origin = null;
    // A bare logcat or syslog format can come from either physical device.
    if (phoneSource.test(source)) origin = "phone";
    else if (hubSource.test(source) || hubFile.test(filename) || hubService.test(service) ||
             format === "clip-watchdog" || (format === "thinq-syslog" && /^(?:system|kernel)\.log(?:[.-]|$)/i.test(filename))) origin = "hub";
    else if (phonePackage.test(service) || (/^logcat/i.test(format) && phonePackage.test(body))) origin = "phone";

    const devices = [];
    const hasFridge = fridge.test(body);
    if (hasFridge) devices.push("fridge");
    if (explicitContact.test(body) || (!hasFridge && genericDoor.test(body))) devices.push("contact");
    if (vibration.test(body)) devices.push("vibration");
    if (camera.test(body)) devices.push("camera");
    if (hub.test(body)) devices.push("hub");
    if (phone.test(body)) devices.push("phone");

    return {origin, devices, action: recordAction(body, devices)};
  };
})();

/** Diagnostic record types recognized in the hub's own process logs. */
export function hubLogType(event) {
  const service = String(event.service || "").toLowerCase();
  const file = String(event.fileName || "").toLowerCase();
  const body = event.message || "";
  if (event.format === "clip-watchdog") return "health.clip";
  if (/^clip(?:\.bin)?$/.test(service) || /^clip\.log(?:\.|$)/.test(file)) {
    const asr = /\bASR Result\s*[:=]\s*(.*)$/i.exec(body);
    if (asr && !clipUtteranceText(asr[1].split(/\s+(?:request|session|correlation)[_ -]*id\s*[:=]/i, 1)[0])) return "voice.diagnostic";
    if (/^\s*nlp\s*:/i.test(body)) {
      const payload = readClipNlpPayload(body);
      if (payload?.info?.isProgressEvent === true || (payload?.isLastChunk === true && !clipUtteranceText(payload.info.tts))) {
        return "voice.diagnostic";
      }
      if (/^GAI_DEVICE_STATUS$/i.test(String(payload?.info?.intent || "").trim()) &&
          (clipUtteranceText(payload.info.userText) || clipUtteranceText(payload.info.tts))) return "voice.statusQuery";
    }
    const stt = /\[VrAsrProcess::downstream_handle_name\(\d+\)\][^\r\n]*?\[processSttResultData\]\s*(\{[^\r\n]{1,16000}\})\s*$/i.exec(body);
    if (stt) {
      let parsed;
      try { parsed = JSON.parse(stt[1]); } catch { /* Malformed CLIP wrapper remains raw. */ }
      if (parsed?.type === "RESULT" && Array.isArray(parsed.results)) {
        return parsed.results.some(clipUtteranceText) ? "voice.asr" : "voice.diagnostic";
      }
    }
    const reply = /\[VrAsrProcess::process_nlp_data\(\d+\)\][^\r\n]*?\[NLP\]\s+LG Text:\s*([^\r\n]+)\s*$/i.exec(body);
    if (reply && clipUtteranceText(reply[1])) return "voice.reply";
  }
  if (service === "bt_player" || /^bt_player\.log(?:\.|$)/.test(file)) {
    const monitor = /\bprint_monitor:\d+:\s*(BT|MEDIA|TTS)\s+</.exec(body);
    if (monitor) return "monitor." + monitor[1].toLowerCase();
  }
  if (service === "cpcd" || /^cpcd\.log(?:\.|$)/.test(file)) {
    if (/\bEndpoint socket #\d+: Client (?:connected|disconnected)\b/i.test(body)) return "cpc.socket";
    if (/\b(?:Connecting to|Connected to|Disconnected from) Secondary\b/i.test(body)) return "cpc.secondary";
    if (/\[(?:CPCd|Library API|RCP Protocol) v[\d.]+\]|\b(?:uart_\w+\s*=|UART\s+(?:baudrate|hardware))\b/i.test(body)) return "cpc.config";
  }
  if (/^homey(?:-pro)?$/.test(service)) {
    if (/^\s*zigbee:liveness:tracker\s+State=/.test(body)) return "homey.liveness";
    if (/^\s*Homey\s+\[log\]\[ManagerCloud\]\s+Update:\s*\{/.test(body)) return "homey.resources";
    if (/^\s*Homey\s+\[(?:err|error)\]\[[^\]]+\]/i.test(body)) return "homey.error";
  }
  if (service === "kernel") {
    if (/\bwlan:\s+(?:\w+\s+START SCAN\b|SCAN COMPLETED\b)/i.test(body)) return "kernel.wifi";
    if (/^\s*(?:\[\s*\d+\.\d+\]\s*)?(?:Booting Linux|Linux version|Machine model:)/i.test(body)) return "kernel.boot";
    if (/\b(?:USB disconnect|new (?:low|full|high|Super) speed USB device|registered new interface driver)\b/i.test(body)) return "kernel.usb";
  }
  if (service === "networkmanager" && /\bdhcp[46]\s+\([^)]*\):\s+state changed\b/i.test(body)) return "system.dhcp";
  if (service === "systemd" && /^(?:Starting|Started|Finished|Stopping|Stopped|Failed)\s+/i.test(body)) return "system.service";
  if (service === "rc.local" && /\b(?:wireless extensions|IEEE 802\.11|Link Quality=)\b/i.test(body)) return "system.netcheck";
  if (service === "otbr-agent" && /\bRx data poll,\s*src:0x[0-9a-f]+/i.test(body)) return "thread.poll";
  if (/^(?:homey-)?z3gateway$/.test(service) && /\b(?:RX len|EmitZclMessageIndication)\b/i.test(body)) return "zigbee.frame";
  if (/^(?:homey-)?matter$/.test(service) && /\bCHIP:DMG:\s*(?:ReportDataMessage|AttributeDataIB|(?:Endpoint|Cluster|Attribute|Data)\s*=)/.test(body)) {
    return "matter.attribute";
  }
  return "";
}

export const hubLogTypes = {
  "health.clip": ["허브 상태 점검", 45],
  "voice.diagnostic": ["CLIP 음성 처리 진단", 33],
  "voice.asr": ["발화 인식", 1],
  "voice.reply": ["허브 응답", 2],
  "voice.statusQuery": ["허브 기기 상태 질의 기록", 2],
  "monitor.bt": ["블루투스 상태 스냅샷", 30],
  "monitor.media": ["미디어 플레이어 상태", 31],
  "monitor.tts": ["TTS 플레이어 상태", 32],
  "cpc.socket": ["CPC 내부 소켓 연결", 34],
  "cpc.secondary": ["CPC 보조 프로세서 연결", 35],
  "cpc.config": ["CPC 버전 및 초기 설정", 36],
  "homey.liveness": ["Homey Zigbee 생존 상태", 37],
  "homey.resources": ["허브 자원 상태 보고", 38],
  "homey.error": ["Homey 오류 및 스택", 39],
  "kernel.wifi": ["커널 Wi-Fi 검색", 40],
  "kernel.boot": ["커널 부팅 기록", 41],
  "kernel.usb": ["커널 USB 장치 기록", 42],
  "system.dhcp": ["시스템 DHCP 상태", 43],
  "system.service": ["시스템 서비스 작업", 44],
  "system.netcheck": ["시스템 네트워크 점검", 46],
  "thread.poll": ["Thread 데이터 폴링", 46],
  "zigbee.frame": ["Zigbee 프레임 수신", 47],
  "matter.attribute": ["Matter 속성 보고 원문", 48]
};

export function isCameraMotionObservation(event, body, message) {
  const cameraName = /^(?:홈\s*카메라|카메라|홈\s*캠|(?:home|hej)[ ._-]*camera|camera|ipcam|cctv)(?:[ ._-]log(?:[.-]\d+)?(?:\.gz)?)?$/i;
  let namedSource = cameraName.test(event.service || "") || cameraName.test(event.fileName || "");
  const raw = String(event.raw || "").replace(/^[\s\x00]+/, "");
  const parsedMessage = message.trim();
  const structured = raw.startsWith("{") ? raw.trimEnd() : parsedMessage.startsWith("{") ? parsedMessage : "";
  if (structured) {
    if (structured.length > 16000) return false;
    try {
      const row = JSON.parse(structured);
      if (!row || typeof row !== "object" || Array.isArray(row)) return false;
      const values = [row.detected, row.motionDetected, row.active, row.state, row.value];
      if (values.some(value => value === false || value === 0 ||
          (typeof value === "string" && /^(?:false|0|off|inactive|cleared|not[_ -]detected)$/i.test(value.trim())))) return false;
      const kinds = [row.eventType, row.event, row.type].filter(value => typeof value === "string").map(value => value.trim());
      const detection = /^motion[_ -]detected$/i;
      const motionKinds = kinds.filter(value => /^motion[_ -]/i.test(value));
      if (motionKinds.some(value => !detection.test(value))) return false;
      namedSource ||= typeof row.deviceType === "string" && cameraName.test(row.deviceType.trim());
      if (kinds.some(value => detection.test(value))) return namedSource;
    } catch {
      return false;
    }
  }
  const literal = /^(?:(홈\s*카메라|카메라|홈\s*캠|(?:home|hej)[ ._-]*camera|camera|ipcam|cctv)\s*[:·]?\s*)?(?:움직임\s*감지|모션\s*감지|motion[ _-]+detected)(?:\s*[:=·]\s*(?:true|1|on))?[.!]?$/i.exec(body.trim());
  return Boolean(literal && (literal[1] || namedSource));
}

/** Bounded discovery type for the raw-log picker: {key, label, priority}. */
export function discoverTimelineEvent(event) {
  if (!event || typeof event !== "object") return null;
  const message = String(event.message || event.raw || "");
  const body = /(?:id|uuid)["']?\s*[:=]/i.test(message)
    ? message.replace(/(?:^|[^\w.-])["']?(?:(?:request|req|correlation|trace|session|conversation|interaction|event|command|message|msg|device|account|user|home)[-_]?(?:id|uuid)|cagSessionId|x-dtq-session-id)["']?\s*[:=]\s*["']?[a-z0-9][a-z0-9._:/-]*/gi, " ")
    : message;
  const file = String(event.fileName || "").toLowerCase();
  const path = String(event.filePath || "").replace(/\\/g, "/").toLowerCase();
  const service = String(event.service || "").toLowerCase();
  const action = event.homeAction || "";
  const contact = /(?:문|도어|접촉|열림)\s*센서|\b(?:alarm[_ -]?contact|contact[_ -]?sensor|door[_ -]?sensor)\b/i;
  const vibration = /진동\s*(?:센서|감지)|\b(?:alarm[_ -]?vibration|vibration[_ -]?sensor|vibration[_ -]?detected)\b/i;
  const camera = /카메라|홈\s*캠|\b(?:hejhome|camera|ipcam|cctv)\b/i;
  const fridge = /냉장고|냉동고|냉[장동]실|\b(?:fridge|freezer|refrigerator)\b/i;
  const stateReport = /(?:기기|센서)\s*상태\s*(?:보고|갱신)|\b(?:attribute|state|status)\s+(?:update[d]?|change[d]?|report(?:ed)?)\b/i;
  const kind = (key, label, priority) => ({key, label, priority});
  const clip = /^clip\.log(?:[.-]|$)/.test(file) || /(?:^|\/)clip\.log(?:[.-]|$)/.test(path) || /^clip(?:\.bin)?$/.test(service);
  const diagnostic = event.hubLogType || hubLogType(event);

  if (diagnostic) return kind(diagnostic, ...hubLogTypes[diagnostic]);
  if (action === "발화 인식" || /\bASR\s+Result\s*[:=]|음성\s*인식\s*결과/i.test(body)) {
    return kind("voice.asr", "발화 인식", 1);
  }
  if (action === "응답문 기록" || (/\bnlp\s*:/i.test(body) && /["'](?:tts|userText)["']\s*:/i.test(body))) {
    return kind("voice.reply", "허브 응답", 2);
  }
  if (action === "호출어 감지" || /호출어\s*(?:감지|인식)|\bwake[ _-]?word\b.{0,25}\b(?:detected|recognized)\b/i.test(body)) {
    return kind("voice.wake", "호출어 감지", 9);
  }
  if (action === "음성 재생 종료" || action === "음성 재생" ||
      (/\bTTS\b.{0,30}\b(?:playback|started|finished|completed)\b/i.test(body) && clip)) {
    return kind("voice.playback", "허브 음성 재생", 10);
  }
  if (!clip && (action === "프라이버시 모드" || (camera.test(body) && /(?:프라이버시|사생활)\s*모드|\b(?:privacy|private)[ _-]?mode\b|\bDP105\b/i.test(body)))) {
    return kind("camera.privacy", "홈카메라 프라이버시 상태", 7);
  }
  if (!clip && isCameraMotionObservation(event, body, message)) {
    return kind("camera.motion", "홈카메라 움직임 기록", 8);
  }
  if (action === "온도 설정 기록" || (fridge.test(body) && /온도.{0,32}(?:설정|내려|올려|변경)|\bsetpoint\b|\btemperature\b.{0,32}\b(?:set|chang(?:e|ed)|adjust(?:ed)?)\b/i.test(body))) {
    return kind("fridge.temperature", "냉장고 온도 설정", 4);
  }
  if (action === "진동 감지" || (vibration.test(body) && (/\balarm[_ -]?vibration\b|진동\s*감지|\bvibration[ _-]?detected\b/i.test(body) || stateReport.test(body)))) {
    return kind("sensor.vibration", "진동 센서 기록", 6);
  }
  if (/\balarm[_ -]?contact\b/i.test(body) || (contact.test(body) &&
      (/열림|닫힘|\b(?:opened|closed|open|closed)\b/i.test(body) || stateReport.test(body)))) {
    return kind("sensor.contact", "도어 센서 상태", 3);
  }
  if (action === "자동화 실행" || /\b(?:automation|routine)\b.{0,28}\b(?:trigger|execute|start|run)\w*|(?:자동화|루틴)\s*(?:실행|동작)/i.test(body)) {
    return kind("automation.run", "자동화 실행", 5);
  }
  if (action === "알림 기록" || /\b(?:push[ _-]?notification)\b|알림\s*(?:발송|수신|전송)/i.test(body)) {
    return kind("app.notification", "알림 기록", 11);
  }
  if (fridge.test(body) && /(?:문|도어)\s*(?:열림|닫힘)|\bdoor[ _-]?(?:open(?:ed)?|clos(?:e|ed))\b/i.test(body)) {
    return kind("fridge.door", "냉장고 문 상태", 12);
  }
  if (action === "도어 상태 기록" || action === "열림 기록" || action === "닫힘 기록") {
    return kind("door.state", "문 열림·닫힘 기록", 13);
  }
  if (/\b(?:commissioning|pairing)\b.{0,32}\b(?:started|completed|failed|success)\b|\bdevice\s+(?:joined|paired|registered)\b|(?:기기|장치)\s*등록\s*(?:완료|실패|시작)/i.test(body)) {
    return kind("device.join", "기기 등록·페어링", 14);
  }
  if (action === "상태 보고" || stateReport.test(body)) {
    return kind("device.status", "기기 상태 보고", 15);
  }
  if (clip && /\bGAI_(?:DEVICE_CONTROL|FUNCTION[0-9_]*|ACTION|QUERY)\b|\bdevice control\b/i.test(body)) {
    return kind("voice.command", "허브 음성 명령", 16);
  }
  if (/^(?:bt_player|bluetoothd)(?:\.|$)/.test(file) || service === "bluetoothd") {
    if (/\b(?:connected|disconnected|connect(?:ion)? (?:failed|lost)|bluetooth\s+pairing)\b|블루투스\s*연결/i.test(body)) {
      return kind("bluetooth.link", "블루투스 연결 상태", 17);
    }
    if (/\b(?:playback|playing|paused|track(?: changed)?|AVRCP)\b/i.test(body)) {
      return kind("bluetooth.media", "블루투스 미디어 재생", 18);
    }
    return kind("bluetooth.log", "블루투스 로그", 52);
  }

  if (clip) return kind("voice.log", "허브 음성 로그", 50);
  if (/^matter\.log(?:[.-]|$)/.test(file) || /^(?:homey-)?matter(?:d|service)?(?:[-. ]|$)/.test(service)) {
    return kind("matter.log", "Matter 로그", 51);
  }
  if (/^otbr-agent\.log(?:[.-]|$)/.test(file) || /^otbr-agent(?:[.\s]|$)/.test(service)) {
    return kind("thread.log", "Thread 로그", 51);
  }
  if (/^z3gateway\.log(?:[.-]|$)/.test(file) || /^(?:homey-z3gateway|z3gateway|zigbee2mqtt)(?:[.\s]|$)/.test(service)) {
    return kind("zigbee.log", "Zigbee 로그", 51);
  }
  if (/^matter-thread-zigbee\.log(?:[.-]|$)/.test(file)) return kind("multiprotocol.log", "Matter·Thread·Zigbee 통합 로그", 53);
  if (/^(?:comqtt|mqtt)(?:\.|$)/.test(file) || /^(?:comqtt|mqtt)(?:[.\s]|$)/.test(service)) {
    return kind("mqtt.log", "MQTT 브로커 로그", 52);
  }
  if (/^homey-pro\.log(?:[.-]|$)/.test(file) || /^homey(?:-pro)?$/.test(service)) {
    return kind("homey.log", "Homey 프로세스 로그", 54);
  }
  if (event.homeOrigin === "phone") return kind("app.log", "휴대폰 앱 로그", 54);
  if (/^(?:fota|ota)(?:[.-]|$)/.test(file) || /\/(?:fota_log|fct)\//.test(path)) return kind("maintenance.log", "펌웨어·장치 점검 로그", 57);
  if (/^(?:kernel|dmesg)(?:\.|$)/.test(file) || /^kernel(?:[.\s]|$)/.test(service)) return kind("kernel.log", "커널 로그", 58);
  if (/^system\.log(?:[.-]|$)/.test(file) || /^(?:systemd|journald|syslog-ng|logcat)(?:[.\s]|$)/.test(service)) {
    return kind("system.log", "시스템 로그", 59);
  }
  if (/\/userdata\/logs\//.test(path) || /^std_.*\.log(?:[.-]|$)/.test(file)) {
    return kind("app.service", "앱 실행 로그", 58);
  }
  if (/^cpcd\.log(?:[.-]|$)/.test(file) || service === "cpcd") return kind("cpcd.log", "무선 프로세서 로그", 57);
  if (body || file || service) return kind("other.log", "기타 로그", 90);
  return null;
}

/** Coarse category used for the raw-log row tag when no finer label applies. */
export function categoryFor(e) {
  const name = String(e.fileName || "").toLowerCase();
  const context = name + " " + e.service + " " + e.message.slice(0, 420);
  if (name.startsWith("clip_alive_check")) return "상태";
  if (/alarm_contact|door.?sensor|contact sensor|motion.detect|감지/i.test(context)) return "센서";
  if (/clip\.log|clip\.bin|asr result|\btts\b|\bnlp:/i.test(context)) return "음성";
  if (/homey-pro|routine|automation|capabilitymanager|자동화/i.test(context)) return "자동화";
  if (/matter\.log|otbr-agent|z3gateway|zigbee|setpoint|endpoint/i.test(context)) return "기기";
  if (/bt_player|melon|media|playback|멜론/i.test(context)) return "미디어";
  if (/systemd|kernel|system\.log|logcat|journald/i.test(context)) return "시스템";
  return "로그";
}

/**
 * Attach source identity and classification fields to a parsed record (mutates and returns the discovery type).
 * `source` = {id, name, path, importBatch}.
 */
export function enrichEvent(e, source) {
  e.fileId = source.id;
  e.fileName = source.name;
  e.filePath = source.path;
  e.importBatch = source.importBatch ?? null;
  const diagnostic = hubLogType(e);
  if (diagnostic) e.hubLogType = diagnostic;
  e.category = categoryFor(e);
  const home = inferHomeEvent(e);
  e.homeOrigin = home.origin || (diagnostic ? "hub" : home.origin);
  e.homeTargets = home.devices.reduce((mask, key) => mask | deviceBit(key), 0);
  e.homeMask = e.homeTargets | deviceBit(e.homeOrigin);
  e.homeAction = diagnostic ? "" : home.action;
  const type = discoverTimelineEvent(e) || {key: "other.log", label: "기타 로그", priority: 90};
  e.discoveryKey = type.key;
  return type;
}
