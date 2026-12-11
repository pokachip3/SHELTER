/* Hub voice history: recognized speech, NLP replies, TTS receipt/WAV/playback, and Melon music records.
 * Only observations recorded by the hub's CLIP process (and the Melon app) are reconstructed.
 */
import {clipUtteranceText, readClipNlpPayload} from "./common.js";

export function buildHubVoiceRecords(events) {
  const streams = new Map();
  const rows = [];
  const clipFile = /^clip\.log(?:\.\d+)?(?:\.gz)?$/i;
  const clipService = /^clip(?:\.bin)?$/i;
  const recordedPlay = /\[VrStateManager::vr_send_play_audio_2_audio_service\(\d+\)\]\s+(?:\[[^\]]*\]\s+)*cmd:\s*play,\s*info:\s*TTS,\s*type:\s*wav,\s*[^\r\n]*?\bpath:\s*(\/lg_rw\/tts\/(LG_TTS_\d+\.wav))(?=\s*(?:,|$))/i;
  const createdWave = /\[TTS\]\s+Created WAV:\s*(\/lg_rw\/tts\/LG_TTS_\d+\.wav)(?=\s*(?:,|$))/i;
  const requestKey = /\b(request[_ -]?(?:id|uuid)|req[_ -]?id|correlation[_ -]?id|trace[_ -]?id|session[_ -]?id)\s*[:=]\s*["']?([a-z\d_.:/-]{4,160})/gi;
  const keyName = name => name.toLowerCase().replace(/[_ -]/g, "").replace(/^(?:requestuuid|reqid)$/, "requestid");
  const clean = value => typeof value === "string"
    ? value.replace(/\u001b\[[0-?]*[ -/]*[@-~]|\\x1b\[[0-?]*[ -/]*[@-~]/gi, "").trim()
    : "";
  const comparable = value => value.normalize("NFC").replace(/\s+/g, " ");
  const fileOf = event => event.fileId ?? event.filePath ?? event.fileName;

  function classify(message) {
    const asr = /\bASR Result\s*[:=]\s*(.+)$/i.exec(message);
    if (asr) {
      const ids = new Map(Array.from(asr[1].matchAll(requestKey), match => [keyName(match[1]), match[2]]));
      const cut = asr[1].search(requestKey);
      const user = clipUtteranceText(cut < 0 ? asr[1] : asr[1].slice(0, cut));
      if (user) return {type: "asr", user, ids};
      return null;
    }
    const payload = readClipNlpPayload(message);
    if (payload?.info && typeof payload.info === "object") {
      const info = payload.info;
      const ids = new Map();
      for (const [name, value] of Object.entries(payload)) {
        const key = keyName(name);
        if (/^(?:requestid|correlationid|traceid|sessionid)$/.test(key) &&
            typeof value === "string" && /^[a-z\d_.:/-]{4,160}$/i.test(value)) ids.set(key, value);
      }
      return {
        type: "nlp", user: clipUtteranceText(info.userText), reply: clipUtteranceText(info.tts), intent: clean(info.intent),
        progress: info.isProgressEvent === true, last: payload.isLastChunk === true, ids
      };
    }
    const evidence = /\[NLP\]\s+LG Text:\s*(.+)$/i.exec(message);
    if (evidence) return {type: "replyProof", reply: clean(evidence[1])};
    if (/\[VrStateManager::system_time_print\(\d+\)\].*\[received TTS\]\s*$/i.test(message)) return {type: "ttsReceive"};
    const created = createdWave.exec(message);
    if (created) return {type: "created", path: created[1]};
    const play = recordedPlay.exec(message);
    if (play) return {type: "play", path: play[1], filename: play[2]};
    if (/^\s*TTS playback (?:started|completed|finished|ended)\b/i.test(message)) {
      const ids = new Map(Array.from(message.matchAll(requestKey), match => [keyName(match[1]), match[2]]));
      return {type: "play", ids, completion: /\b(?:completed|finished|ended)\b/i.test(message)};
    }
    return null;
  }

  function addEvidence(row, item, label) {
    if (!row.evidence.some(entry => entry.event === item.event)) row.evidence.push({event: item.event, label});
    row.endTs = Math.max(row.endTs, item.event.ts);
  }

  function openRecord(item, kind) {
    const {event} = item;
    const row = {id: "hub-voice-" + JSON.stringify([fileOf(event), event.line]), ts: event.ts, endTs: event.ts,
      kind, evidence: []};
    rows.push(row);
    return row;
  }

  function openTurn(item, basis) {
    const row = openRecord(item, "conversation");
    if (item.user) row.user = {text: item.user, event: item.event, basis};
    row.replies = [];
    addEvidence(row, item, basis === "asr" ? "음성 인식문 / ASR Result" :
      item.reply ? "요청/응답 문구 / NLP" : "요청 문구 / NLP userText");
    return {row, first: item, ids: new Map(item.ids), basis};
  }

  function compatibleId(left, right) {
    for (const [key, value] of left) if (right.has(key) && right.get(key) !== value) return false;
    return true;
  }

  function sharesId(left, right) {
    return left.size > 0 && right.size > 0 && compatibleId(left, right) &&
      [...left].some(([key, value]) => right.get(key) === value);
  }

  function near(first, next, duration, lines) {
    const time = next.event.ts - first.event.ts;
    return time >= 0 && time <= duration && next.event.line >= first.event.line &&
      next.event.line - first.event.line <= lines;
  }

  for (const event of events) {
    if (!Number.isFinite(event.ts) || !Number.isInteger(event.line) || fileOf(event) == null || event.homeOrigin === "phone") continue;
    if (!clipFile.test(event.fileName || String(event.filePath || "").split(/[\/]/).at(-1)) && !clipService.test(event.service || "")) continue;
    const message = clean(event.message || "");
    if (!message) continue;
    const raw = event.raw || "";
    const process = /\bclip(?:\.bin)?\[(\d+)\]:/i.exec(raw)?.[1];
    const item = classify(message);
    if (!item) continue;
    const stream = JSON.stringify([fileOf(event), process ?? null]);
    if (!streams.has(stream)) streams.set(stream, []);
    streams.get(stream).push({...item, event, process});
  }

  for (const stream of streams.values()) {
    stream.sort((a, b) => a.event.line - b.event.line);
    let recent = [];
    let latestAsr, active, latestNlp, replyProof, receive, created;
    for (const item of stream) {
      recent = recent.filter(turn => near(turn.first, item, 20_000, 320));
      if (item.type === "asr") {
        latestAsr = active = openTurn(item, "asr");
        recent.push(active);
        latestNlp = replyProof = receive = created = undefined;
        continue;
      }

      if (item.type === "nlp") {
        if (!item.user && !item.reply) continue;
        const sameText = turn => turn.row.user && item.user &&
          comparable(turn.row.user.text) === comparable(item.user);
        const idCandidates = recent.filter(turn => sharesId(turn.ids, item.ids) &&
          (!item.user || !turn.row.user || sameText(turn)));
        const withoutId = recent.filter(turn => turn.basis === "asr" && sameText(turn) &&
          compatibleId(turn.ids, item.ids) && near(turn.first, item, 15_000, 260));
        let owner;
        if (idCandidates.length === 1) owner = idCandidates[0];
        else if (idCandidates.length === 0 && withoutId.length === 1 && withoutId[0] === latestAsr && item.process) owner = latestAsr;

        if (item.progress || (item.last && !item.reply)) continue;
        if (!owner && active?.basis === "nlp" && item.process && sameText(active) &&
            compatibleId(active.ids, item.ids) && near(active.first, item, 8_000, 140)) owner = active;
        if (!owner) {
          owner = openTurn(item, "nlp");
          recent.push(owner);
        }
        active = owner;
        for (const [key, value] of item.ids) owner.ids.set(key, value);
        if (item.intent && !owner.row.intent) owner.row.intent = item.intent;
        if (item.reply) {
          addEvidence(owner.row, item, "허브 응답 문구 / NLP TTS");
          if (!owner.row.replies.some(reply => reply.text === item.reply)) {
            const reply = {text: item.reply, event: item.event};
            owner.row.replies.push(reply);
            owner.row.reply ||= reply;
          }
          latestNlp = {item, owner};
          replyProof = receive = created = undefined;
        } else {
          addEvidence(owner.row, item, "요청 해석 / NLP");
        }
        continue;
      }

      if (item.type === "replyProof") {
        const matchingText = latestNlp && comparable(latestNlp.item.reply) === comparable(item.reply);
        // Short contiguous CLIP records can be emitted in adjacent delayed syslog batches.
        const sameTurnBatch = matchingText && item.process && latestNlp.item.process === item.process &&
          latestNlp.owner === active && /\[VrAsrProcess::process_nlp_data\(\d+\)\]/i.test(item.event.message || "") &&
          near(latestNlp.item, item, 5000, 6);
        if (matchingText && (near(latestNlp.item, item, 3000, 12) || sameTurnBatch)) {
          replyProof = {...item, owner: latestNlp.owner};
          addEvidence(latestNlp.owner.row, item, "CLIP에서 처리한 동일 응답 문구 / LG Text");
        }
        continue;
      }

      if (item.type === "ttsReceive") {
        if (replyProof && near(replyProof, item, 6500, 45)) receive = item;
        continue;
      }

      if (item.type === "created") {
        created = item;
        continue;
      }

      const encoded = item.ids ? recent.filter(turn => sharesId(turn.ids, item.ids)) : [];
      let owner = encoded.length === 1 ? encoded[0] : null;
      if (!owner && item.path && latestNlp && replyProof && receive && created?.path === item.path &&
          replyProof.owner === active && near(latestNlp.item, item, 8500, 86) &&
          near(receive, created, 8000, 72) && near(created, item, 2000, 5)) owner = active;

      const row = owner?.row || openRecord(item, "playback");
      const title = item.completion ? "허브 TTS 재생 완료 로그" : "허브 TTS 재생 요청";
      if (!owner) {
        row.title = title;
        row.path = item.path;
      }
      if (owner && !encoded.length && item.path && receive) addEvidence(row, receive, "CLIP의 TTS 수신 기록");
      if (item.path && created?.path === item.path && near(created, item, 2000, 5)) {
        addEvidence(row, created, "같은 경로의 합성음 WAV 생성");
      }
      addEvidence(row, item, title);
      (row.playback ||= []).push({event: item.event, path: item.path, filename: item.filename, title});
      created = undefined;
    }
  }

  return rows.sort((a, b) => a.ts - b.ts || a.evidence[0].event.line - b.evidence[0].event.line ||
    a.id.localeCompare(b.id, undefined, {numeric: true}));
}

export function buildHubVoiceMusicRecords(executions, events = []) {
  const records = [];
  const groupedTracks = new Map();
  const groupedPlayback = new Map();
  const eventKey = event => JSON.stringify([event.fileId ?? event.filePath ?? event.fileName, event.line]);
  const fromPhone = event => event.homeOrigin === "phone" || event.format === "logcat";
  const chronological = (a, b) => a.event.ts - b.event.ts || a.event.line - b.event.line;
  const cleanText = value => typeof value === "string" ? value.replace(/[\r\n]+/g, " ").trim().slice(0, 180) : "";
  function payload(event, marker) {
    const message = event.message || event.raw || "";
    const start = message.indexOf(marker);
    if (start === -1) return undefined;
    try {
      const result = JSON.parse(message.slice(start + marker.length).trim());
      return result && typeof result === "object" ? result : undefined;
    } catch {
      return undefined;
    }
  }

  for (const record of executions) {
    if (record.device !== "hub" || record.method !== "voice") continue;
    const original = record.evidence || [];
    const request = original.find(item => item.label === "멜론 음성 명령 처리기 실행");
    if (!request || fromPhone(request.event)) continue;
    const intent = original.find(item => item.label === "멜론 앱 음성 요청");
    const response = original.find(item => item.label === "멜론 앱 응답 기록");
    const trackRow = original.find(item => item.label === "음성 요청 표시가 있는 트랙 변경");
    const playing = original.find(item => item.label === "같은 멜론 재생기의 재생 상태 보고");
    const track = trackRow ? cleanText(payload(trackRow.event, "speaker_track_changed -")?.track) : "";
    const artist = response ? cleanText(payload(response.event, "response :")?.result?.data?.artist) : "";
    const parameters = intent && payload(intent.event, "body :")?.parameters;
    const requestedArtist = cleanText(parameters?.artist);
    const requestedSong = cleanText(parameters?.song || parameters?.songName);
    const summary = requestedArtist ? "음성 요청에서 인식된 아티스트 / " + requestedArtist :
      requestedSong ? "음성 요청에서 인식된 곡 / " + requestedSong :
      "멜론 앱의 음성 명령 처리 기록";
    const evidence = original.filter(item => item.stage !== "context").sort(chronological);
    const row = {
      id: "voice-music-" + record.id,
      ts: evidence[0].event.ts,
      endTs: evidence[evidence.length - 1].event.ts,
      kind: "music",
      voiceCommand: true,
      title: track ? "멜론 / " + track : "멜론 음성 요청",
      summary,
      statusLabel: playing ? "재생 상태 보고" : trackRow ? "트랙 변경 기록" : response ? "앱 응답 기록" : "음성 요청 처리",
      ...(track ? {track} : {}),
      ...(track && artist ? {artist} : {}),
      evidence
    };
    records.push(row);
    if (trackRow) groupedTracks.set(eventKey(trackRow.event), row);
    for (const item of original) {
      if (item.label === "같은 멜론 재생기의 재생 상태 보고") groupedPlayback.set(eventKey(item.event), row);
    }
  }

  const devices = new Map();
  const pending = [];
  const driverPattern = /\[Driver:melon\]\s+\[Device:([a-z0-9-]{8,80})\]\s*/i;
  const playingPattern = /^melon:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\s+changed to playing\b/i;
  const near = (later, earlier, age) => later && earlier && later.line > earlier.line &&
    later.ts >= earlier.ts && later.ts - earlier.ts <= age;
  for (const event of events) {
    if (fromPhone(event) || !Number.isFinite(event.ts) || !Number.isInteger(event.line)) continue;
    const message = event.message || event.raw || "";
    const driver = driverPattern.exec(message);
    if (!driver) continue;
    const file = event.fileId ?? event.filePath ?? event.fileName;
    if (file == null) continue;
    const key = JSON.stringify([file, driver[1].toLowerCase()]);
    if (!devices.has(key)) devices.set(key, {});
    const source = devices.get(key);
    const body = message.slice(driver.index + driver[0].length);
    if (/^playNextTrack isUserAction\s*=\s*false\b/i.test(body)) {
      source.next = event;
    } else if (/^\[Trigger\] speaker_track_changed\s*-/i.test(body)) {
      const track = cleanText(payload(event, "speaker_track_changed -")?.track);
      source.track = track ? {track, event, next: near(event, source.next, 10000) ? source.next : undefined} : undefined;
    } else if (playingPattern.test(body)) {
      const track = near(event, source.track?.event, 10000) ? source.track : undefined;
      const player = {event, track, state: undefined};
      pending.push(player);
      source.player = player;
      source.track = undefined;
      source.next = undefined;
    } else if (/^Capability speaker_playing was set to:\s*true\s*$/i.test(body)) {
      if (near(event, source.player?.event, 1000)) source.player.state = event;
    }
  }

  for (const observed of pending) {
    const {event, track, state} = observed;
    const matched = (state && groupedPlayback.get(eventKey(state))) ||
      (track && groupedTracks.get(eventKey(track.event)));
    const evidence = [{event, label: "멜론 플레이어 재생 상태 원문"}];
    if (state) evidence.push({event: state, label: "같은 멜론 기기의 재생 상태 보고"});
    if (matched) {
      const seen = new Set(matched.evidence.map(item => eventKey(item.event)));
      for (const item of evidence) {
        if (!seen.has(eventKey(item.event))) matched.evidence.push(item);
      }
      matched.evidence.sort(chronological);
      matched.endTs = matched.evidence[matched.evidence.length - 1].event.ts;
      matched.statusLabel = "플레이어 재생 상태 확인";
      continue;
    }
    if (track) evidence.push({event: track.event, label: "같은 멜론 기기의 트랙 변경"});
    if (track?.next) evidence.push({event: track.next, label: "자동 다음 곡 처리 기록"});
    evidence.sort(chronological);
    records.push({
      id: "voice-music-player-" + eventKey(event),
      ts: event.ts,
      endTs: state?.ts ?? event.ts,
      kind: "music",
      title: track ? "멜론 / " + track.track : "멜론 재생 상태",
      summary: track?.next ? "자동 다음 곡 처리와 재생 상태가 기록됐습니다." : "멜론 플레이어가 재생 상태로 바뀐 기록입니다.",
      statusLabel: "플레이어 재생 상태 확인",
      ...(track ? {track: track.track} : {}),
      evidence
    });
  }
  return records.sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
}

/** Split voice rows into the two tab feeds: conversations (commands) and playback. */
export function organizeHubVoiceRecords(voices, music) {
  const commands = voices.filter(record => record.kind === "conversation");
  const playback = voices.filter(record => record.kind === "playback");
  for (const record of commands) {
    for (const item of record.playback || []) {
      playback.push({
        id: record.id + "-play-" + item.event.line,
        ts: item.event.ts,
        kind: "playback",
        title: item.title,
        path: item.path,
        user: record.user,
        evidence: record.evidence.filter(entry => entry.event === item.event)
      });
    }
  }
  for (const record of music) {
    if (record.voiceCommand) commands.push(record);
    const playing = record.evidence.find(item =>
      item.label === "멜론 플레이어 재생 상태 원문" ||
      item.label === "같은 멜론 재생기의 재생 상태 보고");
    if (playing) playback.push({...record, ts: playing.event.ts});
  }
  const compare = (left, right) => left.ts - right.ts ||
    left.evidence[0].event.fileId - right.evidence[0].event.fileId ||
    left.evidence[0].event.line - right.evidence[0].event.line;
  return {command: commands.sort(compare), playback: playback.sort(compare)};
}

export const hubVoiceReplies = record => record.replies?.length ? record.replies : record.reply ? [record.reply] : [];
