/* Helpers shared by the execution, communication, voice and scene analyzers. */

export function stripAnsi(text) {
  return String(text ?? "").replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "").replace(/\\x1b\[[0-?]*[ -/]*[@-~]/gi, "");
}

/** CLIP conversation fields are evidence only when read from their source payload. */
export function clipUtteranceText(value) {
  if (typeof value !== "string") return "";
  const text = value.replace(/\u001b\[[0-?]*[ -/]*[@-~]|\\x1b\[[0-?]*[ -/]*[@-~]/gi, "").trim();
  return /^(?:null|undefined|none|\[empty\]|\(null\)|\$[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\$)$/i.test(text) ? "" : text;
}

/** Parse `nlp: {...}` payloads, tolerating trailing correlation fields and rotated/truncated envelopes. */
export function readClipNlpPayload(message) {
  const prefix = /^\s*nlp\s*:\s*(\{[\s\S]+)$/i.exec(message);
  if (!prefix) return null;

  function leadingObject(text) {
    let quoted = false, escaped = false, depth = 0;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') quoted = false;
      } else if (char === '"') quoted = true;
      else if (char === "{") depth++;
      else if (char === "}" && --depth === 0) {
        try { return {value: JSON.parse(text.slice(0, i + 1)), tail: text.slice(i + 1).trim()}; }
        catch { return null; }
      }
    }
    return null;
  }

  const body = prefix[1];
  const full = leadingObject(body);
  if (full) {
    const {value, tail} = full;
    if (!value?.info || typeof value.info !== "object" || Array.isArray(value.info)) return null;
    // Some captures append plain correlation fields outside the JSON body.
    const field = /\b(request[_ -]?(?:id|uuid)|req[_ -]?id|correlation[_ -]?id|trace[_ -]?id|session[_ -]?id)\s*[:=]\s*["']?([a-z\d_.:/-]{4,160})["']?/gi;
    const fields = tail ? [...tail.matchAll(field)] : [];
    if (fields.length && !tail.replace(field, "").trim()) {
      const key = name => name.toLowerCase().replace(/[_ -]/g, "").replace(/^(?:requestuuid|reqid)$/, "requestid");
      const keys = new Set(Object.keys(value).map(key));
      const unique = new Map();
      for (const [, name, id] of fields) {
        const normalized = key(name);
        const previous = unique.get(normalized);
        if (previous?.id === id) continue;
        unique.set(normalized, previous === undefined ? {name, id} : null);
      }
      for (const [normalized, entry] of unique) {
        if (entry && !keys.has(normalized)) value[entry.name] = entry.id;
      }
    }
    return value;
  }

  // A rotated line may retain a complete leading info object before truncated outer telemetry.
  const leading = /^\{\s*"info"\s*:\s*(?=\{)/.exec(body);
  const info = leading && leadingObject(body.slice(leading[0].length));
  return info && (!info.tail || /^[,}]/.test(info.tail)) ? {info: info.value, incompleteEnvelope: true} : null;
}

/** The acquisition root of a hub capture (`.../lg_rw/user/` prefix) or "". */
export function evidenceAcquisition(path) {
  const normalized = String(path || "").replace(/\\/g, "/").toLowerCase();
  const match = normalized.match(/(?:^|\/)lg_rw\/user\//);
  return match ? normalized.slice(0, match.index) : "";
}

/** Capture scope key: same acquisition folder and same import batch. */
export function hubCaptureScope(event) {
  const path = String(event?.filePath || "").replace(/\\/g, "/").toLowerCase();
  const scope = evidenceAcquisition(path) || path.slice(0, Math.max(0, path.lastIndexOf("/")));
  return event?.importBatch == null ? scope : JSON.stringify([event.importBatch, scope]);
}

export const homeyContactCallback = /^\s*Homey\s+\[log\]\[ManagerVirtualDevice\]\[VirtualDeviceMatter:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\]\s+\[DeviceCallback\]\s+CapabilityId\s*:\s*alarm_contact,\s*value\s*:\s*(true|false)(?=\s*(?:,|$))/i;

export const fileKeyFor = event => event.fileId ?? event.filePath ?? event.fileName ?? "";

export const sourceLineKey = event => JSON.stringify([event.fileId ?? event.filePath ?? event.fileName, event.line]);
