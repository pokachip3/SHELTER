/* Timestamp normalization for ThinQ ON hub and phone logs.
 * All timestamps are Unix milliseconds (UTC). Display conversion to KST is a UI concern.
 */

export const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
export const DAY_MS = 86_400_000;
export const KST_OFFSET_MS = 9 * 3_600_000;

/** KST calendar day index (days since epoch in Asia/Seoul). */
export function dayFor(ts) {
  return Math.floor((ts + KST_OFFSET_MS) / DAY_MS);
}

/** First Unix millisecond of a KST day index. */
export function dayStart(day) {
  return day * DAY_MS - KST_OFFSET_MS;
}

/** Interpret an explicit zone string (Z, +09:00, +0900) or a minute offset; fall back otherwise. */
export function fixedOffset(input, fallback) {
  if (typeof input === "string" && /^[Zz]$/.test(input.trim())) return 0;
  if (typeof input === "string") {
    const match = /^([+-])(\d{2}):?(\d{2})$/.exec(input.trim());
    if (match) {
      const hours = Number(match[2]);
      const minutes = Number(match[3]);
      return hours <= 23 && minutes < 60
        ? (match[1] === "-" ? -1 : 1) * (hours * 60 + minutes)
        : fallback;
    }
  }
  if (input !== undefined && input !== null && String(input).trim() !== "") {
    const value = Number(input);
    if (Number.isInteger(value) && Math.abs(value) <= 1439) return value;
  }
  return fallback;
}

export function suppliedYear(input, fallback) {
  const year = Number(input);
  return Number.isInteger(year) && year >= 1000 && year <= 9999 ? year : fallback;
}

export function offsetLabel(minutes) {
  const magnitude = Math.abs(minutes);
  const pad = (value) => String(value).padStart(2, "0");
  return "UTC" + (minutes < 0 ? "-" : "+") + pad(Math.floor(magnitude / 60)) + ":" + pad(magnitude % 60);
}

/** Build a timestamp from calendar parts. Returns null for impossible dates. */
export function makeTime(year, month, day, hour, minute, second, fraction, zone, config, yearInferred) {
  const parts = [year, month, day, hour, minute, second].map(Number);
  if (parts[0] < 1000 || parts[1] < 1 || parts[1] > 12 ||
      parts[2] < 1 || parts[2] > 31 || parts[3] > 23 || parts[4] > 59 || parts[5] > 59) return null;
  const milliseconds = Number((fraction || "").padEnd(3, "0").slice(0, 3));
  const utc = Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], parts[5], milliseconds);
  const check = new Date(utc);
  if (check.getUTCFullYear() !== parts[0] || check.getUTCMonth() !== parts[1] - 1 ||
      check.getUTCDate() !== parts[2]) return null;

  const offset = zone ? fixedOffset(zone, null) : config.offsetMinutes;
  if (offset === null) return null;
  const assumptions = [];
  if (yearInferred) assumptions.push("연도 " + parts[0]);
  if (!zone) assumptions.push("시간대 " + offsetLabel(offset));
  return {
    ts: utc - offset * 60_000,
    ...(yearInferred ? {yearInferred: true} : {}),
    timeAssumption: assumptions.length ? assumptions.join(" · ") + " 가정" : "",
  };
}

export const ISO = /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,9}))?(?:\s*([Zz]|[+-]\d{2}:?\d{2}))?(?=$|[\s\]])/;

export function isoTime(value, config) {
  const match = ISO.exec(value);
  if (!match) return null;
  const time = makeTime(match[1], match[2], match[3], match[4], match[5], match[6], match[7], match[8], config, false);
  return time ? {...time, consumed: match[0].length} : null;
}

/** Unix seconds / milliseconds / microseconds / nanoseconds, as a number or digit string. */
export function epochTime(value, micros = false) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const match = /^(\d{9,19})(?:\.(\d{1,9}))?$/.exec(String(value));
  if (!match) return null;
  const whole = match[1];
  let ts;
  if (micros) ts = Number(whole.slice(0, -3));
  else if (whole.length <= 11) ts = Number(whole) * 1000 + Number((match[2] || "").padEnd(3, "0").slice(0, 3));
  else if (whole.length <= 14) ts = Number(whole);
  else ts = Number(whole.slice(0, whole.length <= 17 ? -3 : -6));
  return ts >= 0 && ts <= 253402300799999 ? {ts, timeAssumption: ""} : null;
}

export function jsonTime(value, config, micros) {
  if (typeof value === "string") {
    const t = isoTime(value, config);
    if (t && t.consumed === value.length) return t;
  }
  return epochTime(value, micros);
}

/** Move a wall-clock timestamp to another year while keeping month/day/time. NaN if the date does not exist. */
export function hubWallTimeInYear(ts, offsetMinutes, year) {
  const offset = offsetMinutes * 60_000;
  const date = new Date(ts + offset);
  const day = date.getUTCDate();
  const month = date.getUTCMonth();
  date.setUTCFullYear(year);
  return date.getUTCMonth() === month && date.getUTCDate() === day ? date.getTime() - offset : NaN;
}

/**
 * Review the outer `[Mon DD hh:mm:ss.mmm]` wall clock of hub rotation logs.
 * - Logs collected in January can carry December dates of the previous year.
 * - Dates later than the capture reference cannot be resolved.
 * - kernel.log / clip.log segments written before the device clock was corrected
 *   (boot-time 2023-12-24 clock) are flagged `clockUnresolved`.
 */
export function reviewHubWallTimes(events, name, {offsetMinutes, reference, autoYear}) {
  if (!/^(?:bt_player|clip(?:_alive_check)?|cpcd|homey-pro|kernel|matter(?:-thread-zigbee)?|otbr-agent|system|z3gateway)\.log(?:\.\d+)?(?:\.gz)?$/i.test(name)) return;
  const day = DAY_MS;
  const clockOffset = offsetMinutes * 60_000;
  const referenceWall = new Date(reference + clockOffset);
  const january = autoYear && referenceWall.getUTCMonth() === 0;
  const upperBound = reference + day;
  const kernel = /^kernel\.log/i.test(name);
  const clip = /^clip\.log/i.test(name);
  const periods = [];
  for (const event of events) {
    if (event.yearInferred && january && event.ts > upperBound) {
      const date = new Date(event.ts + clockOffset);
      if (date.getUTCMonth() === 11 && date.getUTCFullYear() === referenceWall.getUTCFullYear()) {
        const year = date.getUTCFullYear() - 1;
        const previous = hubWallTimeInYear(event.ts, offsetMinutes, year);
        if (reference - previous <= 62 * day && previous <= reference) {
          event.ts = previous;
          event.timeAssumption = event.timeAssumption.replace(/연도 \d{4}/, "연도 " + year);
        }
      }
    }
    if (event.yearInferred && event.ts > upperBound) event.clockUnresolved = "수집 기준보다 뒤인 외부 시각";
    if (!kernel && !clip) continue;
    const wallTs = event.headerTs ?? event.ts;
    const wallDay = Math.floor((wallTs + clockOffset) / day);
    let period = periods.at(-1);
    if (period?.wallDay !== wallDay) {
      period = {wallDay, items: [], firstTime: wallTs, lastTime: wallTs, boot: false, earlierClock: false};
      periods.push(period);
    }
    period.items.push(event);
    period.lastTime = wallTs;
    if (kernel && /^\s*(?:\[\s*\d+\.\d+\]\s*)?Booting Linux\b/.test(event.message)) period.boot = true;
    if (!event.yearInferred || period.earlierClock) continue;
    const audit = kernel ? /\baudit\((\d{10})(?:\.\d+)?:\d+\)/.exec(event.message) : null;
    const clipClock = clip ? /\bsystem_time_print\(\d+\)\][^\r\n]*?\b(\d{4})-(\d{2})-(\d{2})\s+\d{2}:\d{2}:\d{2}/.exec(event.message) : null;
    if (audit || clipClock) {
      const printed = new Date(wallTs + clockOffset);
      const deviceClock = audit ? new Date(Number(audit[1]) * 1000) :
        new Date(Date.UTC(Number(clipClock[1]), Number(clipClock[2]) - 1, Number(clipClock[3])));
      period.earlierClock = deviceClock.getUTCFullYear() < printed.getUTCFullYear() &&
        deviceClock.getUTCMonth() === printed.getUTCMonth() && deviceClock.getUTCDate() === printed.getUTCDate();
    }
  }

  for (let index = 0; index + 1 < periods.length; index++) {
    const period = periods[index], after = periods[index + 1], before = periods[index - 1];
    if (period.lastTime - after.firstTime <= day) continue;
    // The raw wall clock moved backwards inside this file: the earlier segment has no trustworthy UTC date.
    const bootBetweenKnownTimes = period.boot && before && after.firstTime >= before.lastTime &&
      after.firstTime - before.lastTime <= day;
    const earlierDeviceClock = period.earlierClock && (clip || period.boot);
    if (!bootBetweenKnownTimes && !earlierDeviceClock) continue;
    for (const event of period.items) if (event.yearInferred) event.clockUnresolved = "재부팅·시계 보정 전 외부 시각";
    if (kernel) after.items[0].kernelClockBoundary = true;
  }
}
