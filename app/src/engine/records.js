/* Common record parser: ThinQ/BSD syslog, RFC 5424, ISO 8601, Android logcat, JSON/JSONL, journald JSON.
 * Every record keeps its raw text and physical line range so evidence can be cited exactly.
 */
import {ANSI, MONTHS, epochTime, fixedOffset, hubWallTimeInYear, isoTime, makeTime, offsetLabel, suppliedYear} from "./time.js";

const SYSLOG = /^(?:<\d{1,3}>)?(\[?)([A-Za-z]{3})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,9}))?(\]?)(?=$|\s)/;
const DATELESS = /^(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,9}))?(?:\s*([Zz]|[+-]\d{2}:?\d{2}))?(?=$|\s)/;
const LOGCAT_BODY = /^(?:\S+\s+)?(\d+)\s+(\d+)\s+([VDIWEFAS])\s+([^:]+):\s?([\s\S]*)$/;
const LOGCAT_BRIEF = /^([VDIWEFAS])\/([^:(]+)\(\s*(\d+)\s*\):\s?([\s\S]*)$/;
const SERVICE = /^([a-zA-Z0-9_./@-]+)(?:\[(\d+)\])?:\s?([\s\S]*)$/;
const SYSLOG_HOST = /^\S+\s+([a-zA-Z0-9_./@-]+)(?:\[(\d+)\])?:\s?([\s\S]*)$/;
const RFC5424 = /^<\d{1,3}>1\s+(\S+)\s+\S+\s+(\S+)\s+\S+\s+\S+\s*([\s\S]*)$/;

function scalarField(record, keys) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return "";
}

function decodeJournalMessage(value) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value) || !value.every((n) => Number.isInteger(n) && n >= 0 && n < 256)) return "";
  return typeof TextDecoder === "function" ? new TextDecoder().decode(Uint8Array.from(value)) : "";
}

function jsonRecord(record, config, fallback, raw) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  const journal = "__REALTIME_TIMESTAMP" in record || "_SOURCE_REALTIME_TIMESTAMP" in record;
  const keys = journal
    ? ["__REALTIME_TIMESTAMP", "_SOURCE_REALTIME_TIMESTAMP"]
    : ["timestamp", "time", "ts", "t", "@timestamp", "datetime", "date", "createdAt", "created_at"];
  let time;
  for (const key of keys) {
    time = jsonTimeValue(record[key], config, journal);
    if (time) break;
  }
  if (!time) return null;
  const service = scalarField(record, ["SYSLOG_IDENTIFIER", "_SYSTEMD_UNIT", "_COMM", "service", "tag", "logger", "component", "app"]) || fallback;
  return {
    ts: time.ts,
    timeAssumption: time.timeAssumption,
    service,
    message: decodeJournalMessage(record.MESSAGE) || scalarField(record, ["message", "msg", "log", "event"]) || raw.trim(),
    format: journal ? "journald" : "json",
  };
}

function jsonTimeValue(value, config, micros) {
  if (typeof value === "string") {
    const t = isoTime(value, config);
    if (t && t.consumed === value.length) return t;
  }
  return epochTime(value, micros);
}

function messageParts(body, fallback, format) {
  const logcat = LOGCAT_BODY.exec(body);
  if (logcat) return {service: logcat[4].trim(), pid: logcat[1], tid: logcat[2], level: logcat[3], message: logcat[5], format: "logcat"};
  const brief = LOGCAT_BRIEF.exec(body);
  if (brief) return {service: brief[2].trim(), pid: brief[3], level: brief[1], message: brief[4], format: "logcat"};
  const sr = SERVICE.exec(body) || (format === "syslog" ? SYSLOG_HOST.exec(body) : null);
  return sr ? {service: sr[1], ...(sr[2] ? {pid: sr[2]} : {}), message: sr[3], format} :
    {service: fallback, message: body, format};
}

/**
 * Prefer a process-internal clock when the hub log line carries one
 * (Matter CHIP epoch, CPCd ISO, NetworkManager epoch, bt_player monitor epoch, Homey snapshot ISO).
 * The outer header time is kept as `headerTs` for reference.
 */
export function hubTimestamp(header, fields, config) {
  const source = fields.service.toLowerCase();
  const message = fields.message;
  let time, basis, literal, tid;
  if (source === "homey-matter" || source === "matter") {
    const stamp = /^\s*\[(\d{10}\.\d{3,9})\]\[(\d+):(\d+)\]\s+CHIP:/.exec(message);
    if (stamp && stamp[2] === fields.pid) {
      literal = stamp[1];
      time = epochTime(literal);
      tid = stamp[3];
      basis = "Matter 내부 Unix 시각";
    }
  } else if (source === "cpcd") {
    const stamp = /^\s*\[(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z)\]\s*(?:Info|Warning|Error|Debug|Trace)\s*:/i.exec(message);
    if (stamp) {
      literal = stamp[1];
      time = isoTime(literal, config);
      basis = "CPCd 내부 UTC 시각";
    }
  } else if (source === "networkmanager") {
    const stamp = /^\s*<\w+>\s*\[(\d{10}\.\d{1,9})\]/.exec(message);
    if (stamp) {
      literal = stamp[1];
      time = epochTime(literal);
      basis = "NetworkManager 내부 Unix 시각";
    }
  } else if (source === "bt_player") {
    const stamp = /^\s*\d{2}:\d{2}:\d{2},\s+\w+\s+print_monitor:\d+:\s*(?:BT|MEDIA|TTS)\s+<[^>]*>\s+\[(\d{10})\]/.exec(message);
    if (stamp) {
      literal = stamp[1];
      time = epochTime(literal);
      basis = "플레이어 내부 Unix 시각";
    }
  } else if (source === "homey-pro" || source === "homey") {
    const snapshot = /^\s*zigbee:liveness:tracker\s+State=(\{[^\r\n]+\})\s*$/.exec(message);
    if (snapshot) {
      try { literal = JSON.parse(snapshot[1])?.timestamp; } catch { /* keep the outer header */ }
      if (typeof literal === "string" && /Z$/i.test(literal)) {
        time = isoTime(literal, config);
        basis = "Homey 상태 스냅샷 UTC 시각";
      }
    }
  }
  let headerTs = header.ts;
  let headerTimeAssumption = header.timeAssumption;
  if (time && header.yearInferred) {
    const referenceYear = new Date(time.ts + config.offsetMinutes * 60_000).getUTCFullYear();
    for (const year of [referenceYear, referenceYear - 1, referenceYear + 1]) {
      const fromYear = hubWallTimeInYear(header.ts, config.offsetMinutes, year);
      if (Math.abs(fromYear - time.ts) <= 15 * 60_000) {
        headerTs = fromYear;
        headerTimeAssumption = "시간대 " + offsetLabel(config.offsetMinutes) + " 가정";
        break;
      }
    }
  }
  if (time && basis === "Homey 상태 스냅샷 UTC 시각" && Math.abs(time.ts - headerTs) > 2000) {
    const referenceYear = new Date(time.ts).getUTCFullYear();
    const rawUtc = header.ts + config.offsetMinutes * 60_000;
    const sameSnapshot = header.yearInferred && [referenceYear, referenceYear - 1, referenceYear + 1].some(year =>
      Math.abs(hubWallTimeInYear(rawUtc, 0, year) - time.ts) <= 2000);
    if (!sameSnapshot) time = null;
  }
  if (time && source === "bt_player" && Math.floor(headerTs / 1000) === Number(literal)) time.ts = headerTs;
  return time ? {
    ...fields, ts: time.ts, timeAssumption: "", timeEvidence: basis,
    headerTs, headerTimeAssumption, innerTime: literal, ...(tid ? {tid} : {})
  } : {...header, ...fields};
}

/** Parse one physical line into a record, or null when it has no timestamp. */
export function lineRecord(raw, config, fallback) {
  const value = raw.replace(ANSI, "").replace(/^[\s\x00]+/, "");
  if (value.startsWith("{")) {
    try { return jsonRecord(JSON.parse(value), config, fallback, raw); }
    catch { return null; }
  }

  const rfc = RFC5424.exec(value);
  if (rfc) {
    const time = isoTime(rfc[1], config);
    if (time && time.consumed === rfc[1].length) {
      return {ts: time.ts, timeAssumption: time.timeAssumption, service: rfc[2] === "-" ? fallback : rfc[2],
        message: rfc[3].replace(/^-\s+/, ""), format: "syslog"};
    }
  }

  const bracket = value.startsWith("[");
  const iso = isoTime(bracket ? value.slice(1) : value, config);
  if (iso) {
    const remainder = value.slice(iso.consumed + Number(bracket));
    if (!bracket || remainder.startsWith("]")) {
      const body = (bracket ? remainder.slice(1) : remainder).trimStart();
      return hubTimestamp({ts: iso.ts, timeAssumption: iso.timeAssumption}, messageParts(body, fallback, "iso"), config);
    }
  }

  const sys = SYSLOG.exec(value);
  if (sys && Boolean(sys[1]) === Boolean(sys[8])) {
    const month = MONTHS.indexOf(sys[2].toLowerCase()) + 1;
    const time = makeTime(config.year, month, sys[3], sys[4], sys[5], sys[6], sys[7], "", config, true);
    if (time) {
      const body = value.slice(sys[0].length).trimStart();
      const fields = messageParts(body, fallback, sys[1] ? "thinq-syslog" : "syslog");
      return hubTimestamp(time, fields, config);
    }
  }

  const monthDay = DATELESS.exec(value);
  if (monthDay) {
    const body = value.slice(monthDay[0].length).trimStart();
    const logcat = LOGCAT_BODY.test(body) || LOGCAT_BRIEF.test(body);
    if (logcat) {
      const time = makeTime(config.year, monthDay[1], monthDay[2], monthDay[3], monthDay[4], monthDay[5], monthDay[6], monthDay[7], config, true);
      if (time) return {...time, ...messageParts(body, fallback, "logcat")};
    }
  }

  const epochCat = /^(\d{9,13}(?:\.\d{1,9})?)\s+([\s\S]+)$/.exec(value);
  if (epochCat && LOGCAT_BODY.test(epochCat[2])) {
    const time = epochTime(epochCat[1]);
    if (time) return {...time, ...messageParts(epochCat[2], fallback, "logcat")};
  }
  return null;
}

/** Map objects of a pretty-printed JSON document (object or array of objects) to physical line ranges. */
export function scanJsonDocument(text) {
  const trimmed = text.trimStart();
  const array = trimmed.startsWith("[");
  if (!array && !trimmed.startsWith("{")) return null;
  if (array && !/^\[\s*(?:\{|\])/.test(trimmed)) return null;
  if (!array && !text.trimEnd().endsWith("}")) return null;
  if (array && !text.trimEnd().endsWith("]")) return null;
  const ranges = [];
  let depth = 0, line = 1, start = 0, startLine = 1, string = false, escaped = false;
  const level = array ? 1 : 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "\n") line++;
    if (string) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') string = false;
      continue;
    }
    if (char === '"') { string = true; continue; }
    if (char === "{" || char === "[") {
      if (depth === level && char === "{") { start = index; startLine = line; }
      depth++;
    } else if (char === "}" || char === "]") {
      depth--;
      if (depth === level && char === "}") {
        ranges.push({raw: text.slice(start, index + 1), line: startLine, endLine: line});
        if (!array && ranges.length > 1) return null;
      }
    }
  }
  if (depth !== 0 || string || !ranges.length) return null;
  if (!array && text.length > text.indexOf(ranges[0].raw) + ranges[0].raw.length &&
      text.slice(text.indexOf(ranges[0].raw) + ranges[0].raw.length).trim()) return null;
  try {
    const parsed = JSON.parse(text);
    if (array && (!Array.isArray(parsed) || parsed.length !== ranges.length)) return null;
    return ranges.map((range, index) => ({...range, record: array ? parsed[index] : parsed}));
  } catch {
    return null;
  }
}

function isContinuation(raw, previous) {
  return previous && raw.trim() && previous.format !== "json" && previous.format !== "journald" &&
    previous.endLine - previous.line < 80 && previous.raw.length < 150_000 &&
    (/^[\t ]+\S/.test(raw) || /^(?:Caused by:|Suppressed:|Traceback \(most recent call last\):)(?:\s|$)/.test(raw));
}

function homeyStackFrame(event, previous) {
  return previous && /^homey(?:-pro)?$/i.test(event.service) && previous.service === event.service &&
    event.pid && previous.pid === event.pid && event.ts >= previous.ts && event.ts - previous.ts <= 2000 &&
    previous.endLine - previous.line < 40 && /^\s*at\s+\S/.test(event.message) &&
    /^\s*Homey\s*\[(?:err|error)\]/i.test(previous.message);
}

/**
 * Parse a whole text file into timestamped records.
 * @param {string} text
 * @param {{name?:string, path?:string, index?:number, year?:number, offsetMinutes?:number}} file
 * @param {{year?:number, offsetMinutes?:number}} options
 */
export function parseTimelineText(text, file = {}, options = {}) {
  if (typeof text !== "string") throw new TypeError("Log content must be text.");
  const config = {
    year: suppliedYear(file.year, suppliedYear(options.year, new Date().getUTCFullYear())),
    offsetMinutes: fixedOffset(file.offsetMinutes, fixedOffset(options.offsetMinutes, 0)),
  };
  const fallback = file.name || (file.path || "").split(/[\\/]/).pop() || "log";
  const events = [];
  const formats = {};
  let ignored = 0;
  const ignoredSamples = [];
  const skip = (raw, line, endLine = line) => {
    ignored += endLine - line + 1;
    if (ignoredSamples.length < 8) ignoredSamples.push({line, raw: raw.slice(0, 300)});
  };
  const clean = text.replace(/^\uFEFF/, "");
  const push = (record, raw, line, endLine) => {
    events.push({...record, raw, line, endLine, fileIndex: file.index, fileName: file.name, filePath: file.path});
    formats[record.format] = (formats[record.format] || 0) + 1;
  };
  const document = (clean.includes("\n") || /^\s*\[\s*\{/.test(clean)) && scanJsonDocument(clean);
  if (document) {
    for (const entry of document) {
      const event = jsonRecord(entry.record, config, fallback, entry.raw);
      if (event) push(event, entry.raw, entry.line, entry.endLine);
      else skip(entry.raw, entry.line, entry.endLine);
    }
    return {events, ignored, ignoredSamples, formats};
  }
  const lines = clean.includes("\n") ? clean.split("\n").map((line) => line.replace(/\r$/, "")) : clean.split("\r");
  let previous = null;
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index];
    const event = lineRecord(raw, config, fallback);
    if (event && previous?.endLine === index && homeyStackFrame(event, previous)) {
      previous.raw += "\n" + raw;
      previous.message += "\n" + event.message;
      previous.endLine = index + 1;
    } else if (event) {
      push(event, raw, index + 1, index + 1);
      previous = events[events.length - 1];
    } else if (previous?.endLine === index && isContinuation(raw, previous)) {
      previous.raw += "\n" + raw;
      previous.message += "\n" + raw.replace(ANSI, "");
      previous.endLine = index + 1;
    } else {
      if (raw.trim()) skip(raw, index + 1);
      previous = null;
    }
  }
  return {events, ignored, ignoredSamples, formats};
}

/** clip_alive_check.log blocks: a `=====(Mon DD hh:mm:ss)=====` header followed by WIFI/BT/CLIP lines. */
export function watchdogRecords(text, source, opts) {
  const lines = text.split(/\r?\n/);
  const events = [];
  const delimiter = /^=+\(([A-Za-z]{3}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)\)=+\s*$/;
  const ignoredSamples = [];
  let current = null, section = "", ignored = 0;
  const skip = (raw, line) => {
    ignored++;
    if (ignoredSamples.length < 8) ignoredSamples.push({line, raw: raw.slice(0, 300)});
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const time = delimiter.exec(raw);
    if (time) {
      const row = parseTimelineText("[" + time[1] + "] clipCheck: 점검", source, opts).events[0];
      current = row ? {...row, raw, line: i + 1, endLine: i + 1, message: "", format: "clip-watchdog"} : null;
      section = "";
      if (current) events.push(current);
      else skip(raw, i + 1);
    } else if (current && current.endLine === i && (/^\s*(WIFI|BT|CLIP)==>/.test(raw) ||
               (section === "WIFI" && /^\s*(?:Mode:|Tx-Power=|Link Quality=|Signal level=|Bit Rate=)/.test(raw)))) {
      section = /^\s*(WIFI|BT|CLIP)==>/.exec(raw)?.[1] || section;
      current.raw += "\n" + raw;
      current.message += (current.message ? "\n" : "") + raw.trim();
      current.endLine = i + 1;
    } else if (raw.trim()) {
      skip(raw, i + 1);
      current = null;
    }
  }
  return {events, ignored, ignoredSamples, formats: events.length ? {"clip-watchdog": events.length} : {}};
}

/** Recognize file types that are not text logs (reason string) or "" when the bytes may be text. */
export function unsupportedBinary(bytes, sourceName) {
  const header = Array.from(bytes.slice(0, 18), value => String.fromCharCode(value)).join("");
  if (header.startsWith("LPKSHHRH")) return "바이너리 저널입니다. journalctl -o json 출력 파일을 선택하세요.";
  if (header.startsWith("SQLite format 3")) return "SQLite 데이터베이스입니다.";
  if (header.startsWith("RRD\x00")) return "RRD 시계열 파일입니다.";
  if (header.startsWith("PK\x03\x04") || header.startsWith("PK\x05\x06")) return "ZIP입니다. 압축을 푼 로그 파일을 선택하세요.";
  if (header.startsWith("%PDF-") || header.startsWith("RIFF") || header.startsWith("\x7fELF")) return "텍스트 로그 형식이 아닙니다.";
  if (bytes.length > 262 && String.fromCharCode(...bytes.slice(257, 262)) === "ustar") return "TAR입니다. 압축을 푼 로그 파일을 선택하세요.";
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  if (!utf16) {
    let nul = 0;
    const n = Math.min(bytes.length, 8192);
    for (let i = 0; i < n; i++) if (bytes[i] === 0) nul++;
    if (nul > 3 && nul / n > 0.08 && !/\.log(?:\.|$)/i.test(sourceName)) return "텍스트 타임스탬프를 읽을 수 없는 바이너리입니다.";
  }
  return "";
}

/** Insights/RRD/SQLite/APK and app bundles are not log inputs. */
export function auxiliarySource(name, path) {
  const normalized = String(path || name).replace(/\\/g, "/");
  return /(?:^|\/)(?:insights|rrd|sqlite)(?:\/|$)/i.test(normalized) ||
    /(?:\.sqlite(?:3)?(?:[-.](?:wal|shm))?|\.apk|\.rrd)$/i.test(name) ||
    /(?:^|\/)apps(?:\/|$)/i.test(normalized) &&
      !/\.log(?:[.-]|$)|\.jsonl(?:\.gz)?$/i.test(name) && !/\/(?:logs?)\//i.test(normalized);
}

/** Decode UTF-8 or BOM-marked UTF-16 bytes to text. */
export function decodeLogBytes(bytes) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" :
                   bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(encoding).decode(bytes);
}

/** Insights export rows can be mistaken for JSONL when selected individually. */
export function looksLikeInsightsExport(text) {
  const firstRow = text.slice(0, 8192).trimStart().split(/\r?\n/, 1)[0];
  if (!/^\{/.test(firstRow) || !/"oui"\s*:/.test(firstRow) || !/"oun"\s*:/.test(firstRow) ||
      !/"oci"\s*:/.test(firstRow) || !/"ocn"\s*:/.test(firstRow)) return false;
  try {
    const entry = JSON.parse(firstRow);
    return Boolean(entry) && ["t", "v", "oui", "oun", "oci", "ocn", "on", "ou"].every(key => Object.hasOwn(entry, key));
  } catch {
    return false;
  }
}

/** Parse a decoded file into records, choosing the watchdog block parser for clip_alive_check logs. */
export function parseSourceText(text, source, opts) {
  return /^clip_alive_check\.log(?:\.|$)/i.test(source.name)
    ? watchdogRecords(text, source, opts)
    : parseTimelineText(text, source, opts);
}
