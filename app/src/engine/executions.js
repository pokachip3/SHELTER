/* Execution records: intents, requests, responses, failures and state reports grouped into one control action.
 * Rules (see docs): request/correlation/trace IDs link within 120 s, CLIP session IDs within 15 s;
 * an ASR utterance is linked to its NLP interpretation only when the candidate is unique
 * within 15 s and 260 lines of the same clip.bin process.
 */
import {clipUtteranceText, readClipNlpPayload, stripAnsi} from "./common.js";

export function buildExecutionRecords(events) {
  const controlIntent = /^GAI_DEVICE_CONTROL$/i;
  const stageSignal = /ASR Result|GAI_DEVICE_CONTROL|\bnlp\s*:|\bTTS\b|제어|실행|동작|감지|열림|닫힘|alarm_(?:contact|vibration)|알림|누름|눌렀|상태|루틴|자동화|\b(?:control|command|invoke\w*|handler|setpoint|request|routine|automation|notification|report\w*|acknowledged|button|setCapabilityValue|writeattributes|setProperty|flowAction)\b/i;
  const deviceAliases = [
    ["fridge", /냉장고|냉장실|냉동실|김치냉장고|특급냉장|특급냉동|\b(?:refrigerator|fridge|freezer)\b/i],
    ["camera", /홈\s*카메라|\b(?:home.?camera|camera|hejcamera|lghehm)\b|카메라/i],
    ["contact", /(?:문|도어|접촉|접점)\s*센서|\balarm_contact\b|\b(?:door|contact)[_ -]sensor\b/i],
    ["vibration", /진동\s*센서|\balarm_vibration\b|\bvibration[_ -]sensor\b/i],
    ["hub", /ThinQ[\s_-]*ON|스마트\s*허브|\b(?:smart|voice)[\s_-]+hub\b|(?:^|\s)허브(?:의|를|가|에|\s|$)/i],
    ["phone", /휴대폰|스마트폰|\b(?:mobile phone|smartphone)\b/i],
    ["light", /조명|전등|\b(?:light|lighting|lamp)\b/i]
  ];
  const actionWord = /켜|꺼|끄|낮춰|높여|줄여|올려|내려|열어|닫아|바꿔|바꾸|재부팅|설정|중지|실행|전환|변경|틀어|꺼줘|\b(?:turn|switch|set|increase|decrease|lower|raise|change|restart|enable|disable|open|close|stop|play)\b/i;
  const nonControlUtterance = /(?:어떻게|방법|몇\s*도|얼마나|몇이|상태\s*(?:확인|알려)|지금.*\?|왜\s|보여\s*줘|\b(?:what|how|why)\b)/i;
  const protocol = /\b(?:matter|homey|zigbee|zwave|thread)\b/i;
  const fromApp = /(?:\bcom\.lgeha\.nuts\b|ThinQ\s*(?:mobile\s*)?(?:app|앱)|휴대폰\s*앱|phone[-_ ]app(?:\.log)?)/i;
  const directLocal = /물리\s*(?:버튼|스위치)|본체\s*버튼|수동\s*(?:버튼|스위치)|\b(?:physical|local|manual)\s+(?:button|switch)\b/i;
  const requestSignal = /\b(?:control\s+(?:request|command)(?!\s*(?:id|Id|ID|completed|result))|(?:request(?:ing)?|send(?:ing)?|submit(?:ted)?|dispatch(?:ed)?|publish(?:ed)?|execute|issued?)\s+(?:an?\s+)?(?:device\s+)?(?:control|command)|(?:InvokeCommandRequest|WriteAttributesRequest|Received command for Endpoint)|handler\s+(?:received|dispatched)\s+.{0,100}\b(?:action|command))\b|\b(?:setCapabilityValue|setProperty)\s*[(=:]|제어\s*(?:요청|명령)(?!\s*(?:ID|결과|완료))|명령\s*(?:전송|요청)|제어\s*전송/i;
  const routineAction = /\b(?:routine|automation|flow)[_ -]+(?:action|command)\b|(?:루틴|자동화)\s*(?:동작|액션|명령)/i;
  const routineTrigger = /\b(?:routine|automation|flow)\s+(?:was\s+)?(?:triggered|started|executed)\b|\bexecut(?:e|ing)\s+(?:a\s+)?(?:routine|automation|flow)\b|(?:루틴|자동화)\s*(?:실행|시작|발동|트리거)/i;
  const notification = /(?:\bnotification\b|알림)\s*(?:수신|발생|전송|received|sent)|(?:\breceived\b|수신)\s*[^.]{0,50}(?:notification|알림)/i;
  const sensor = /\balarm_(?:contact|vibration)\b|(?:도어|접촉|문)\s*센서.{0,20}(?:열림|닫힘)|진동\s*감지|(?:움직임|모션)\s*감지|\bmotion[_ -](?:detected|detection)\b/i;
  const stateReport = /\b(?:(?:endpoint|device|attribute|capability)\s+(?:state\s+)?(?:reports?|status\s+report)|state\s+(?:changed|report(?:ed)?|update(?:d)?)|ReportData)\b|상태\s*(?:변경|보고|갱신|업데이트)/i;
  const stateValue = /\b(?:state|onoff|on_off|setpoint|power|temperature|value|currentValue|targetTemperature)\b["']?\s*[=:]\s*["']?(?:on|off|true|false|-?\d+(?:\.\d+)?)\b|\breports?\s+(?:on|off)\b|상태\s*[=:]\s*(?:열림|닫힘|켜짐|꺼짐)/i;
  const acknowledgement = /\b(?:acknowledged|InvokeResponse|WriteAttributesResponse|control\s+(?:response|result)|command\s+(?:response|completed|result)|handler\s+completed)\b|명령\s*(?:응답|처리\s*완료)|제어\s*(?:응답|결과)/i;
  const failure = /\b(?:failed|failure|rejected|denied|timeout|timed out|unsupported(?:_command)?|status\s*[=:]\s*(?:error|failure|failed)|error(?:Code)?["']?\s*[:=]\s*(?!0\b)\d+)\b|실패|거부|시간\s*초과/i;
  const genericFailure = /\b(?:control|command|invoke|handler|write)\s+(?:failed|rejected|timed out)\b|제어\s*(?:실패|거부)|명령\s*(?:실패|거부)/i;
  const identifyingFields = /(?:^|[^\w.-])["']?(?:(?:request|req|correlation|trace|session|conversation|interaction|event|command|message|msg|device|account|user|home)[-_]?(?:id|uuid)|cagSessionId|x-dtq-session-id)["']?\s*[:=]\s*["']?[a-z0-9][a-z0-9._:/-]*/gi;
  const ttsPlayback = /\b(?:TTS|text.to.speech)\s+(?:playback\s+(?:started|completed|finished|ended)|play(?:ed|ing)?)\b|\bcmd:\s*play,\s*info:\s*TTS\b/i;
  const idPattern = /(?:^|[^\w-])(?:["'])?(request[_ -]?id|request[_ -]?uuid|req[_ -]?id|correlation[_ -]?id|trace[_ -]?id|x-dtq-session-id|cagSessionId|session[_ -]?id)["']?\s*[:=]\s*["']?([a-z0-9][a-z0-9_.:/-]{7,126})/gi;
  const clipFile = /^clip\.log(?:\.\d+)?(?:\.gz)?$/i;
  const clipService = /^clip(?:\.bin)?$/i;
  const clipPrefix = /^\s*(?:\[[^\]\r\n]{1,80}\]\s*)?clip(?:\.bin)?\[\d+\]\s*:/i;
  const homeyDiagnostics = /^\s*(?:zigbee:liveness:tracker\s+State=|Homey\s+\[(?:log|err)\](?:\[ManagerCloud\]\s+Update:|\[ManagerInsights\]\s+Error Updating Number Log\b|\[ManagerMatter\]\s+Failed to upload log\b|\[ManagerVirtualDevice\].*?\[OTA\])|at\s+(?:async\s+)?[^\n]*(?:file:\/\/\/|\/app\/))/i;
  const protocolEnvelope = /^(?:\s*\[[^\]\r\n]+\]){0,3}\s*CHIP:[A-Z0-9]+:/i;
  const nativeMatterRequest = /\b(?:InvokeCommandRequest|WriteAttributesRequest|Received command for Endpoint|InvokeResponse|WriteAttributesResponse|ReportData)\b/i;

  function hasVoiceSource(event) {
    return event.homeOrigin !== "phone" &&
      (clipFile.test(event.fileName || "") || clipService.test(event.service || "") || clipPrefix.test(event.raw || ""));
  }

  function inferTarget(text, allowOrigin = false) {
    const body = text.replace(identifyingFields, " ");
    const found = deviceAliases.filter(([key, pattern]) => (allowOrigin || (key !== "hub" && key !== "phone")) && pattern.test(body));
    return found.length === 1 ? found[0][0] : "unknown";
  }

  function field(text, name) {
    const match = text.match(new RegExp('"' + name + '"\\s*:\\s*("(?:\\\\[\\s\\S]|[^"\\\\])*")'));
    if (!match) return "";
    try {
      const value = JSON.parse(match[1]);
      return typeof value === "string" ? value.trim() : "";
    } catch {
      return "";
    }
  }

  function commandText(value) {
    return stripAnsi(value).replace(/\s+(?:request[_ -]?id|req[_ -]?id|request[_ -]?uuid|correlation[_ -]?id|trace[_ -]?id|session[_ -]?id)\s*[:=][\s\S]*$/i, "").trim().replace(/\s+/g, " ");
  }

  function requestTitle(text, method) {
    const body = commandText(text).replace(identifyingFields, " ");
    const explicit = body.match(/(?:^|\s)(?:ThinQ\s*(?:모바일\s*)?(?:앱|app)\s*)?(?:제어\s*(?:요청|명령)|(?:device\s+)?control\s+(?:request|command))\s*[:·-]?\s+(.{2,100})$/i);
    const action = explicit?.[1]?.trim();
    if (action && (actionWord.test(action) || /\b(?:on|off)$/i.test(action)) && !/[[\]{}"<>]|https?:|password|credential|\b(?:token|authorization|bearer)\b|[a-z0-9_-]{32,}/i.test(action)) return action;
    return method === "app" ? "앱 제어 요청" : method === "routine" ? "자동화 제어 요청" : "기기 제어 요청";
  }

  /* ---- Phone camera (ThinQ app logcat) privacy-mode requests ---- */
  function classifyPhoneCamera(event) {
    const raw = (event.raw || "").slice(0, 4096);
    if (!/\b(?:DpHelper publishDps basic_private|ThingCommPipeline publishDps|lan control send|mqtt_protocol protocol: 4|DPPublishCallManager basic_private)\b/.test(raw)) return null;
    const pid = raw.match(/^\s*(?:\d{9,13}(?:\.\d+)?|\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d+)\s+(\d+)\s+\d+\s+[VDIWEF]\s+Thing\s*:/)?.[1];
    if (!pid) return null;
    const key = event.fileId + ":" + pid;
    const dp = raw.match(/"105"\s*:\s*(true|false)\b/)?.[1];
    if (dp && /\[IPC\]\s+DpHelper publishDps basic_private:/.test(raw)) return {event, key, kind: "command", dp};
    if (dp && /ThingCommPipeline publishDps\(\) called with:.*pipeline = \[LAN\]/.test(raw)) return {event, key, kind: "route", dp};
    const target = raw.match(/ThingHardwareManagerImpl lan control send:\s+devId\s*=\s*([a-z\d_-]{8,100})\s+frameType\s*=\s*13\b/i)?.[1];
    if (target) return {event, key, kind: "send", target};
    const reportedBy = raw.match(/mqtt_protocol protocol: 4 topicId:\s*([a-z\d_-]{8,100})\s/i)?.[1];
    if (dp && reportedBy && /"dps"\s*:/.test(raw) && /fromCloud:\s*false\b/.test(raw)) {
      return {event, key, kind: "state", dp, target: reportedBy};
    }
    if (/\[IPC\]\s+DPPublishCallManager basic_private onPublishDpsSuccess\b/.test(raw)) return {event, key, kind: "success"};
    return null;
  }

  function buildPhoneCameraRecords(items) {
    const byProcess = new Map();
    for (const item of items) {
      if (!byProcess.has(item.key)) byProcess.set(item.key, []);
      byProcess.get(item.key).push(item);
    }
    const result = [];
    const included = {
      command: ["request", "앱의 프라이버시 모드 제어 요청"],
      route: ["request", "같은 설정값의 LAN 발행 경로"],
      send: ["request", "LAN 제어 전송 대상"],
      state: ["state", "동일 기기/설정값의 상태 보고"],
      success: ["response", "앱 발행 성공 콜백"]
    };
    for (const process of byProcess.values()) {
      process.sort((a, b) => a.event.line - b.event.line);
      let previousCommand = null;
      for (let index = 0; index < process.length; index++) {
        const command = process[index];
        if (command.kind !== "command") continue;
        const candidate = [command];
        for (let next = index + 1; next < process.length; next++) {
          const item = process[next];
          if (item.kind === "command" || item.event.ts < command.event.ts || item.event.ts - command.event.ts > 2000) break;
          candidate.push(item);
        }
        const overlaps = previousCommand && command.event.ts - previousCommand.event.ts <= 2000 &&
          command.dp === previousCommand.dp;
        previousCommand = command;
        const evidenceItems = [command];
        if (!overlaps) {
          const routes = candidate.filter(item => item.kind === "route" && item.dp === command.dp);
          if (routes.length === 1) {
            const [route] = routes;
            evidenceItems.push(route);
            const sends = candidate.filter(item => item.kind === "send" && item.event.line > route.event.line &&
              item.event.ts - route.event.ts <= 150);
            if (sends.length === 1) {
              const [send] = sends;
              evidenceItems.push(send);
              const followsSend = item => item.event.line > send.event.line;
              const state = candidate.find(item => followsSend(item) && item.kind === "state" &&
                item.dp === command.dp && item.target === send.target);
              if (state) evidenceItems.push(state);
              const success = candidate.find(item => followsSend(item) && item.kind === "success");
              if (success) evidenceItems.push(success);
            }
          }
        }
        const hasState = evidenceItems.some(item => item.kind === "state");
        const hasResponse = evidenceItems.some(item => item.kind === "success");
        const evidence = evidenceItems.sort((a, b) => a.event.line - b.event.line).map(item => {
          const [stage, label] = included[item.kind];
          return {event: item.event, stage, label, lineOrigin: "phone",
            ...(item.target ? {lineDevice: "camera", lineIdentifier: item.target} : {})};
        });
        result.push({
          ts: command.event.ts,
          device: "camera",
          method: "app",
          title: "홈카메라 프라이버시 모드 " + (command.dp === "true" ? "켜기" : "끄기"),
          status: hasState ? "state" : hasResponse ? "response" : "request",
          statusLabel: hasState ? "기기 상태 보고 기록" : hasResponse ? "앱 발행 응답 기록" : "제어 요청 기록",
          evidence
        });
      }
    }
    return result;
  }

  /* ---- Melon (hub music app) voice commands ---- */
  function classifyMelon(event) {
    const raw = (event.raw || event.message || "").slice(0, 4096);
    const melonPath = /[\\/]e32775bc12af301a56196f1ccad02416[\\/]/.test(event.filePath || "");
    if (!melonPath && !/\[MelonApp\]|\[Driver:melon\]|\[VoiceCommandHandler\]/i.test(raw)) return null;
    const method = raw.match(/\[VoiceCommandHandler\]\s+Executing\s+(on[A-Z][A-Za-z]+)\s+intent\b/);
    const driver = raw.match(/\[Driver:melon\]\s+\[Device:([a-z0-9-]{8,80})\]/i)?.[1] || "";
    if (method) return {event, kind: "request", action: method[1], melonPath};
    if (/\[MelonApp\]\s+voiceCommand\.\.\.\s*body\s*:/i.test(raw)) return {event, kind: "intent"};
    if (/\[MelonApp\]\s+voiceCommand\.\.\.\s*response\s*:/i.test(raw)) return {event, kind: "response"};
    if (!driver) return null;
    if (/\bspeaker_track_changed\b/.test(raw) && /["']?fromVoice["']?\s*[:=]\s*true\b/i.test(raw)) return {event, kind: "voiceTrack", driver};
    if (/\bCapability\s+speaker_track\s+was\s+set\s+to\s*:/i.test(raw)) return {event, kind: "track", driver};
    if (/\bsearchArtist\b|\bsearchSong\b/i.test(raw)) return {event, kind: "search", driver};
    if (/\bspeaker_playing_true\b|\bCapability\s+speaker_playing\s+was\s+set\s+to\s*:\s*true\b/i.test(raw)) return {event, kind: "playing", driver};
    return null;
  }

  function buildMelonGroups(items) {
    const byFile = new Map();
    for (const item of items) {
      if (!Number.isInteger(item.event.fileId)) continue;
      if (!byFile.has(item.event.fileId)) byFile.set(item.event.fileId, []);
      byFile.get(item.event.fileId).push(item);
    }
    const result = [];
    const close = (later, earlier, maxTime, maxLine) =>
      later.ts >= earlier.ts && later.ts - earlier.ts <= maxTime &&
      later.line >= earlier.line && later.line - earlier.line <= maxLine;
    const labels = {
      intent: ["intent", "멜론 앱 음성 요청"],
      request: ["request", "멜론 음성 명령 처리기 실행"],
      response: ["response", "멜론 앱 응답 기록"],
      search: ["context", "멜론 검색 처리 기록"],
      track: ["context", "멜론 트랙 메타데이터 설정"],
      voiceTrack: ["state", "음성 요청 표시가 있는 트랙 변경"],
      playing: ["state", "같은 멜론 재생기의 재생 상태 보고"]
    };
    function include(evidence, item) {
      const [stage, label] = labels[item.kind];
      evidence.push({event: item.event, stage, label, lineOrigin: "hub"});
    }
    for (const file of byFile.values()) {
      file.sort((a, b) => a.event.line - b.event.line);
      for (let index = 0; index < file.length; index++) {
        const request = file[index];
        if (request.kind !== "request") continue;
        const evidence = [];
        const previous = file[index - 1];
        const nativeIntent = previous?.kind === "intent" && close(request.event, previous.event, 1500, 8);
        if (!request.melonPath && !nativeIntent) continue;
        if (nativeIntent) include(evidence, previous);
        include(evidence, request);
        const playAction = /^on(?:Play|Resume)/.test(request.action);
        const trackRows = [];
        let voiceTrack = null;
        let playing = null;
        let response = null;
        for (let next = index + 1; next < file.length; next++) {
          const item = file[next];
          if (item.kind === "intent" || item.kind === "request" || !close(item.event, request.event, 8000, 75)) break;
          if (item.kind === "response") response = item;
          if (playAction && item.kind === "voiceTrack" && !voiceTrack && close(item.event, request.event, 3500, 60)) {
            voiceTrack = item;
            for (const row of trackRows) {
              if (row.driver === item.driver) include(evidence, row);
            }
            include(evidence, item);
          }
          if (item.kind === "track" || item.kind === "search") trackRows.push(item);
          if (item.kind === "playing" && voiceTrack && item.driver === voiceTrack.driver && close(item.event, voiceTrack.event, 7500, 42)) {
            include(evidence, item);
            playing = item;
          }
        }
        if (response) include(evidence, response);
        evidence.sort((a, b) => a.event.ts - b.event.ts || a.event.line - b.event.line);
        const trackTitle = voiceTrack ? field(voiceTrack.event.raw || "", "track") : "";
        const title = trackTitle ? "멜론 / " + trackTitle.slice(0, 100) : playAction ? "멜론 음악 재생" : "멜론 음성 명령";
        result.push({
          ts: evidence[0].event.ts,
          device: "hub",
          method: "voice",
          title,
          status: playing || voiceTrack ? "state" : response ? "response" : "request",
          statusLabel: playing ? "멜론 재생 상태 보고 기록" : voiceTrack ? "멜론 트랙 변경 기록" : response ? "멜론 앱 응답 기록" : "멜론 제어 요청 기록",
          evidence
        });
      }
    }
    return result;
  }

  /* ---- Routine (hub automation app) flowAction requests ---- */
  function routinePayload(body) {
    try {
      return JSON.parse(body);
    } catch {
      // Recover only complete top-level fields before a truncated Routine log suffix.
      let depth = 0, lastComplete = -1, quoted = false, escaped = false;
      for (let index = 0; index < body.length; index++) {
        const char = body[index];
        if (quoted) {
          if (escaped) escaped = false;
          else if (char === "\\") escaped = true;
          else if (char === '"') quoted = false;
        } else if (char === '"') quoted = true;
        else if (char === "{" || char === "[") depth++;
        else if (char === "}" || char === "]") depth--;
        else if (char === "," && depth === 1) lastComplete = index;
      }
      if (lastComplete < 0 || depth <= 0) return null;
      try { return JSON.parse(body.slice(0, lastComplete) + "}"); }
      catch { return null; }
    }
  }

  function routineActionDevice(payload) {
    if (payload.flowType !== "action" || !Array.isArray(payload.actions) || !payload.actions.length) return "unknown";
    const targets = new Set(payload.actions.map(action =>
      typeof action?.code?.target === "string" ? inferTarget(action.code.target) : "unknown"));
    return targets.size === 1 ? targets.values().next().value : "unknown";
  }

  /* ---- Generic stage classification for one record ---- */
  function classify(event) {
    const text = (event.message || event.raw || "").slice(0, 4096);
    if (!stageSignal.test(text)) return null;
    const service = event.service || "";
    const file = event.fileName || "";
    const source = service + " " + file;
    if (protocolEnvelope.test(text) && nativeMatterRequest.test(text)) return null;
    const homeySource = /^homey(?:-pro)?$/i.test(service) || /^homey-pro\.log(?:[.-]|$)/i.test(file);
    if (homeySource && homeyDiagnostics.test(text)) return null;
    const voice = hasVoiceSource(event);
    const app = fromApp.test(source) || (event.homeOrigin === "phone" && fromApp.test(text)) || /(?:\bfrom\b|\bvia\b|에서\s*전송)\s+(?:ThinQ\s*(?:app|앱)|com\.lgeha\.nuts)/i.test(text);
    const homeProtocol = protocol.test(text) || protocol.test(source);
    const classified = (method, device, stage, label, details = {}) => ({event, method, device, stage, label, ...details});
    if (voice && /^\s*nlp\s*:/i.test(text)) {
      const nlpPayload = readClipNlpPayload(text);
      const info = nlpPayload?.info;
      if (!info || info.isProgressEvent === true || !controlIntent.test(String(info.intent || "").trim())) return null;
      const utterance = commandText(clipUtteranceText(info.userText));
      const reply = clipUtteranceText(info.tts);
      if (!reply && nlpPayload.isLastChunk === true) {
        return classified("voice", inferTarget(utterance, true), "context", "음성 응답 종료 로그", {nlpPayload});
      }
      if (!reply && (!utterance || nlpPayload.incompleteEnvelope)) return null;
      return classified("voice", inferTarget(utterance, true), "intent", "음성 제어 의도", {
        title: utterance || "음성 제어 의도",
        kind: "nlp",
        reply,
        nlpPayload
      });
    }
    if (voice) {
      const asr = text.match(/\bASR Result\s*[:=]\s*(.+)$/i);
      if (asr) {
        const utterance = clipUtteranceText(commandText(asr[1]));
        const observedIntent = asrDecisions.get(event);
        const explicitControl = controlIntent.test(observedIntent || "");
        const statusQuestion = /(?:켜져|꺼져|열려|닫혀)\s*(?:있(?:어|어요|나요|니|습니까))\s*[?？.!…]*$/i.test(utterance);
        const fallback = observedIntent === undefined && actionWord.test(utterance) &&
          !nonControlUtterance.test(utterance) && !statusQuestion;
        if (!utterance || (!explicitControl && !fallback)) return null;
        return classified("voice", inferTarget(utterance, true), "intent", "음성 인식문", {
          title: utterance,
          kind: "asr"
        });
      }
      if (ttsPlayback.test(text)) return classified("voice", "unknown", "response", "허브 응답 재생 로그", {assistant: true});
    }
    if (notification.test(text)) return classified("unknown", "unknown", "context", "앱 알림 기록");
    const target = inferTarget(text);
    if (sensor.test(text) && !requestSignal.test(text)) {
      return classified("unknown", "unknown", "context", "센서 감지 기록", {lineDevice: target});
    }
    const flowBody = /\bflowAction\s+body\s*:\s*(\{[\s\S]+)$/i.exec(text);
    if (flowBody) {
      const routine = routinePayload(flowBody[1]);
      if (!routine || typeof routine.ruleId !== "string" || !routine.ruleId.trim() ||
          typeof routine.flowType !== "string" || !routine.flowType.trim()) return null;
      const sourceFields = routine.flowType === "action" &&
        typeof routine.sourceTarget === "string" && typeof routine.deviceId === "string" && typeof routine.homeId === "string";
      if (!sourceFields && typeof routine.hubId !== "string" && !Array.isArray(routine.actions) &&
          !/[\\/]4ed932d84b4e699a89a99f87cfc99cf5[\\/]/.test(event.filePath || "")) return null;
      const device = routineActionDevice(routine);
      const sourceDevice = typeof routine.sourceTarget === "string" ? inferTarget(routine.sourceTarget) : "unknown";
      const title = device !== "unknown" ? "자동화 기기 동작 요청" :
        sourceDevice === "camera" ? "홈카메라 관련 자동화 처리 요청" : "자동화 동작 처리 요청";
      return classified("routine", device, "request", "허브 자동화 flowAction 요청", {title, lineDevice: device});
    }
    if (routineTrigger.test(text) && (homeProtocol || app || routineAction.test(text))) {
      return classified("routine", routineAction.test(text) ? target : "unknown", "request", "자동화 실행 로그", {
        title: "자동화 실행",
        triggerOnly: !routineAction.test(text)
      });
    }
    if (directLocal.test(text) && /누름|눌렀|작동|전환|제어|\b(?:pressed|toggled|activated|executed)\b/i.test(text)) {
      return classified("local", inferTarget(text, true), "request", "기기 본체 조작 로그", {title: "기기 본체 조작"});
    }
    if (stateReport.test(text) && stateValue.test(text)) {
      return classified("unknown", target, "state", "기기 상태값 보고");
    }
    if ((homeProtocol || app || voice) && (acknowledgement.test(text) || genericFailure.test(text))) {
      const failed = genericFailure.test(text) || failure.test(text);
      return classified("unknown", target, "response", failed ? "제어 실패 응답" : "제어 처리 응답", {failed});
    }
    if ((homeProtocol || app || voice || routineAction.test(text)) && requestSignal.test(text)) {
      // Origin is established only by a request in the corresponding log, or by an explicit routine action.
      const method = routineAction.test(text) ? "routine" : app ? "app" : voice ? "voice" : "unknown";
      return classified(method, target, "request", "제어 요청 로그", {
        title: requestTitle(text, method)
      });
    }
    return null;
  }

  function evidenceIds(item) {
    const event = item.event;
    const raw = item.nlpPayload ? Object.entries(item.nlpPayload)
      .filter(([key, value]) => /^(?:request[_ -]?(?:id|uuid)|req[_ -]?id|correlation[_ -]?id|trace[_ -]?id|x-dtq-session-id|cagSessionId|session[_ -]?id)$/i.test(key) &&
        typeof value === "string" && /^[a-z0-9_.:/-]{8,127}$/i.test(value))
      .map(([key, value]) => JSON.stringify(key) + ":" + JSON.stringify(value)).join(" ")
      : (event.raw || event.message || "").slice(0, 8192);
    const ids = [];
    idPattern.lastIndex = 0;
    for (const match of raw.matchAll(idPattern)) {
      const type = match[1].toLowerCase().replace(/[_ -]/g, "");
      const value = match[2].replace(/[.:/-]+$/, "");
      if (value.length < 8 || !/[0-9]/.test(value) || /^(?:0+|unknown|undefined|none|redacted|placeholder)$/i.test(value)) continue;
      if (type === "xdtqsessionid" || type === "cagsessionid" || type === "sessionid") {
        if (hasVoiceSource(event)) ids.push({key: "clip-session:" + value, maxAge: 15000, session: true});
      } else {
        const category = /^(?:req|request)/.test(type) ? "request" : type;
        ids.push({key: category + ":" + value, maxAge: 120000, session: false});
      }
    }
    return ids;
  }

  /** Pair each ASR utterance with its NLP interpretation inside the same clip.bin process stream. */
  function collectClipExecutionMatches(events) {
    const maxAge = 15000;
    const maxLines = 260;
    const streams = new Map();
    const asrDecisions = new Map();
    const linkedAsr = new Map();
    const supported = new Map();
    const ambiguous = new Set();

    function typedIds(item) {
      const types = new Map();
      for (const {key} of evidenceIds(item)) {
        const separator = key.indexOf(":");
        const type = key.slice(0, separator);
        const value = key.slice(separator + 1);
        const prior = types.get(type);
        if (prior === undefined || prior === value) types.set(type, value);
        else types.set(type, null);
      }
      return types;
    }

    function association(left, right) {
      let shared = false;
      for (const [type, value] of left) {
        if (!right.has(type)) continue;
        if (!value || value !== right.get(type)) return null;
        shared = true;
      }
      return {shared};
    }

    for (const event of events) {
      if (!Number.isFinite(event.ts) || !Number.isInteger(event.fileId) ||
          !Number.isInteger(event.line) || !hasVoiceSource(event)) continue;
      const process = /\bclip(?:\.bin)?\[(\d+)\]:/i.exec(event.raw || "")?.[1];
      if (!process) continue;
      const text = (event.message || event.raw || "").slice(0, 4096);
      const asr = /\bASR Result\s*[:=]\s*(.+)$/i.exec(text);
      const nlpPayload = !asr ? readClipNlpPayload(text) : null;
      const info = nlpPayload?.info;
      const intent = typeof info?.intent === "string" ? info.intent.trim().toUpperCase() : "";
      const reply = clipUtteranceText(info?.tts);
      if (!asr && (!/^GAI_[A-Z0-9_]+$/.test(intent) || info.isProgressEvent === true ||
          (!reply && (nlpPayload.isLastChunk === true || nlpPayload.incompleteEnvelope)))) continue;
      const user = clipUtteranceText(commandText(asr ? asr[1] : clipUtteranceText(info.userText))).normalize("NFC");
      if (!user) continue;
      const stream = event.fileId + ":" + process;
      if (!streams.has(stream)) streams.set(stream, []);
      streams.get(stream).push({event, isAsr: Boolean(asr), user, intent,
        ids: typedIds({event, nlpPayload})});
    }

    for (const rows of streams.values()) {
      rows.sort((left, right) => left.event.line - right.event.line);
      const priorByText = new Map();
      for (const row of rows) {
        const prior = (priorByText.get(row.user) || []).filter(other => {
          const age = row.event.ts - other.event.ts;
          const steps = row.event.line - other.event.line;
          return age >= 0 && age <= maxAge && steps > 0 && steps <= maxLines;
        });
        if (row.isAsr) {
          priorByText.set(row.user, [...prior, row]);
          continue;
        }
        priorByText.set(row.user, prior);
        const possible = prior.flatMap(asr => {
          const link = association(asr.ids, row.ids);
          return link ? [{asr, shared: link.shared}] : [];
        });
        const idMatches = possible.filter(item => item.shared);
        const candidates = idMatches.length ? idMatches : possible;
        if (candidates.length > 1) {
          for (const {asr} of candidates) ambiguous.add(asr.event);
          continue;
        }
        if (!candidates.length) continue;
        const [{asr, shared}] = candidates;
        if (!supported.has(asr.event)) supported.set(asr.event, []);
        supported.get(asr.event).push({row, shared});
      }
    }

    for (const event of ambiguous) asrDecisions.set(event, null);
    for (const [asr, options] of supported) {
      const idMatches = options.filter(item => item.shared);
      const candidates = idMatches.length ? idMatches : options;
      if (candidates.length !== 1 || (ambiguous.has(asr) && !idMatches.length)) {
        asrDecisions.set(asr, null);
        continue;
      }
      const [{row}] = candidates;
      asrDecisions.set(asr, row.intent);
      if (controlIntent.test(row.intent)) linkedAsr.set(row.event, asr);
    }
    return {asrDecisions, linkedAsr};
  }

  const {asrDecisions, linkedAsr} = collectClipExecutionMatches(events);
  const identified = [];
  const pending = [];
  const melonItems = [];
  const phoneCameraItems = [];
  let firstSequence = 0;
  for (const event of events) {
    if (!Number.isFinite(event.ts)) continue;
    const phoneCamera = classifyPhoneCamera(event);
    if (phoneCamera) phoneCameraItems.push(phoneCamera);
    const melon = classifyMelon(event);
    if (melon) {
      melonItems.push(melon);
      continue;
    }
    const item = classify(event);
    if (!item) continue;
    item.ids = evidenceIds(item);
    item.sequence = firstSequence++;
    if (item.stage === "context" && !item.ids.length) continue;
    if ((item.stage === "response" || item.stage === "state") && !item.ids.length) continue;
    identified.push(item);
  }
  identified.sort((a, b) => a.event.ts - b.event.ts ||
    (a.event.fileId || 0) - (b.event.fileId || 0) || (a.event.line || 0) - (b.event.line || 0) || a.sequence - b.sequence);

  function isSeed(item) {
    return item.stage === "intent" || item.stage === "request";
  }

  const groups = [];
  const idGroups = new Map();
  const clipAsrGroups = new Map();
  const maxTurns = 40;

  function compatible(group, item, identity, referenceTs) {
    const elapsed = item.event.ts - referenceTs;
    if (elapsed < 0 || elapsed > identity.maxAge) return false;
    if (group.device !== "unknown" && item.device !== "unknown" && group.device !== item.device) return false;
    if (isSeed(item) && group.method !== "unknown" && item.method !== "unknown" && group.method !== item.method) return false;
    if (item.stage === "intent" && group.utterance && item.title !== group.utterance) return false;
    if (isSeed(item) && group.triggerOnly && item.method !== "routine" && item.method !== "unknown") return false;
    return group.items.length < maxTurns;
  }

  function addGroupItem(group, item) {
    group.items.push(item);
    if (isSeed(item)) {
      if (group.device === "unknown" && item.device !== "unknown") group.device = item.device;
      if (group.method === "unknown" && item.method !== "unknown") group.method = item.method;
      if (item.stage === "intent") group.utterance = item.title;
      if (item.triggerOnly) group.triggerOnly = true;
      if (!item.triggerOnly && item.stage === "request") group.triggerOnly = false;
    }
    for (const identity of item.ids) {
      if (!group.refs.has(identity.key)) {
        group.refs.add(identity.key);
        const list = idGroups.get(identity.key);
        if (list) list.push(group);
        else idGroups.set(identity.key, [group]);
      }
    }
  }

  for (const item of identified) {
    if (!isSeed(item)) {
      pending.push(item);
      continue;
    }
    const ts = item.event.ts;
    const possible = new Set();
    for (const identity of item.ids) {
      const list = idGroups.get(identity.key) || [];
      for (let index = list.length - 1; index >= 0; index--) {
        const group = list[index];
        if (ts - group.ts > identity.maxAge) break;
        if (compatible(group, item, identity, group.ts)) possible.add(group);
      }
    }
    const paired = linkedAsr.get(item.event);
    const exactVoiceGroup = paired && clipAsrGroups.get(paired);
    let group = exactVoiceGroup || (possible.size === 1 ? possible.values().next().value : null);
    if (exactVoiceGroup) item.label += " / 같은 CLIP 프로세스의 인식문과 일치";
    if (!group) {
      group = {ts, device: "unknown", method: "unknown", utterance: "", refs: new Set(), items: [], triggerOnly: false};
      groups.push(group);
    }
    if (item.kind === "asr") clipAsrGroups.set(item.event, group);
    addGroupItem(group, item);
  }

  for (const item of pending) {
    const ts = item.event.ts;
    const possible = new Set();
    for (const identity of item.ids) {
      const list = idGroups.get(identity.key) || [];
      for (let index = list.length - 1; index >= 0; index--) {
        const group = list[index];
        const elapsed = ts - group.ts;
        if (elapsed > identity.maxAge) break;
        if (elapsed < 0 && (item.stage !== "context" || elapsed < -10000)) continue;
        if (compatible(group, item, identity, elapsed < 0 ? ts : group.ts)) possible.add(group);
      }
    }
    if (possible.size !== 1) continue;
    const group = possible.values().next().value;
    if (item.stage !== "context" && group.triggerOnly) continue;
    // Keep the target unknown if a response/state has no corroborating request/intent naming it.
    group.items.push(item);
  }

  const controlRecords = groups.map(group => {
    const items = group.items.sort((a, b) => a.event.ts - b.event.ts || a.sequence - b.sequence);
    const main = items.find(item => item.kind === "nlp") || items.find(item => item.stage === "intent") ||
      items.find(item => item.stage === "request" && !item.triggerOnly) || items.find(isSeed);
    const evidence = items.map(({event, stage, label, reply, device, lineDevice = device}) => ({
      event, stage, label, ...(reply ? {reply} : {}),
      ...(lineDevice !== "unknown" ? {lineDevice} : {})
    }));
    const confirmedResponse = items.find(item => item.stage === "response" && !item.assistant && !item.failed);
    const confirmedState = items.find(item => item.stage === "state" && item.device !== "unknown" && item.device === group.device);
    const failed = items.find(item => item.stage === "response" && item.failed);
    const recordedReply = items.find(item => item.reply || item.assistant);
    const dispatched = items.find(item => item.stage === "request" && !item.triggerOnly);
    const status = failed ? "failed" : confirmedState ? "state" : confirmedResponse ? "response" : dispatched || group.triggerOnly ? "request" : recordedReply ? "response" : "intent";
    const statusLabel = failed ? "제어 실패 응답 기록" : confirmedState ? "기기 상태 보고 기록" :
      confirmedResponse ? "제어 처리 응답 기록" : dispatched ? "제어 요청 기록" :
      group.triggerOnly ? "자동화 실행 기록" : recordedReply ? "허브 응답 기록" : "제어 의도 기록";
    return {
      ts: group.ts,
      device: group.device,
      method: group.method,
      identifiers: [...group.refs],
      title: (main.title || "제어 관련 기록").slice(0, 160),
      status, statusLabel, evidence
    };
  });

  return controlRecords.concat(buildMelonGroups(melonItems), buildPhoneCameraRecords(phoneCameraItems))
    .sort((a, b) => a.ts - b.ts)
    .map(record => {
      const anchor = record.evidence.find(item => item.stage === "intent" || item.stage === "request").event;
      return {id: "exec-" + anchor.fileId + "-" + anchor.line, ...record};
    });
}
