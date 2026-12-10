/* Raw-log search: query syntax, direct matches, shared-identifier links and nearby-in-time candidates. */

/** Compile user search syntax: quoted phrases, `|`/OR alternatives, free tokens. */
export function parseSearchQuery(text) {
  const normalize = value => String(value ?? "")
    .normalize("NFKC")
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  const tokenPattern = /[\p{L}\p{N}]+(?:[._:/-][\p{L}\p{N}]+)*/gu;
  const input = String(text ?? "").trim();
  const lexical = [];
  for (let i = 0; i < input.length;) {
    const ch = input[i];
    if (/\s/u.test(ch)) { i++; continue; }
    if (ch === "|") { lexical.push(null); i++; continue; }
    if (ch === '"' || ch === "'") {
      let cursor = i + 1;
      let phrase = "";
      while (cursor < input.length && input[cursor] !== ch) {
        if (input[cursor] === "\\" && [ch, "\\"].includes(input[cursor + 1])) cursor++;
        phrase += input[cursor++];
      }
      if (input[cursor] === ch && (cursor + 1 === input.length || /[\s|]/u.test(input[cursor + 1]))) {
        lexical.push({text: phrase, quoted: true});
        i = cursor + 1;
        continue;
      }
    }
    let end = i + 1;
    while (end < input.length && !/[\s|]/u.test(input[end])) end++;
    const value = input.slice(i, end);
    lexical.push(value === "OR" ? null : {text: value, quoted: false});
    i = end;
  }
  const groups = [];
  let pending = [];
  function addGroup() {
    const parts = pending.map(part => ({...part, normalized: normalize(part.text)}))
      .filter(part => part.normalized);
    pending = [];
    if (!parts.length) return;
    const required = parts.filter(part => part.quoted).map(part => part.normalized);
    const free = parts.filter(part => !part.quoted).map(part => part.normalized);
    const exact = parts.map(part => part.normalized).join(" ");
    const tokens = [...new Set(free.join(" ").match(tokenPattern) || [])];
    groups.push({required, free, exact, tokens, allowTokens: tokens.length > 1 && tokens.some(token => token.length > 1)});
  }
  for (const token of lexical) {
    if (token) pending.push(token);
    else addGroup();
  }
  addGroup();
  const highlightTerms = [...new Set(groups.flatMap(group => [group.exact, ...group.required, ...group.free]))]
    .filter(Boolean)
    .sort((left, right) => right.length - left.length);
  function match(searchable) {
    for (const group of groups) {
      if (searchable.includes(group.exact)) return "검색어 일치";
    }
    for (const group of groups) {
      if (!group.required.every(phrase => searchable.includes(phrase))) continue;
      if (group.required.length && group.free.every(term => searchable.includes(term))) return "검색어 조합 일치";
      if (group.allowTokens && group.tokens.every(token => searchable.includes(token))) return "검색어 토큰 일치";
    }
    return null;
  }
  return {empty: !groups.length, highlightTerms, match, normalize};
}

export const ID_PREFIX_LABELS = {
  clipSession: "CLIP 세션 ID",
  request: "요청 ID",
  correlation: "상관 ID",
  trace: "트레이스 ID",
  session: "세션 ID",
  conversation: "대화 ID",
  interaction: "상호작용 ID",
  event: "이벤트 ID",
  command: "명령 ID",
  message: "메시지 ID",
};

/**
 * Build timeline rows for the raw-log view.
 * options: {windowSeconds, includeNearby, sourceIds, anchorEvent, maxRows}
 * Returns {rows:[{event, kind, reason, anchor, distanceMs, sharedIds}], counts, omitted, sourceCount}
 */
export function buildTimelineMatches(events, query, options = {}) {
  const PREFIX = ID_PREFIX_LABELS;
  const idPattern = /(?:^|[^\w.-])["']?((?:x[-_]dtq[-_]session[-_]id|cag[-_]?session[-_]?id)|(?:x[-_])?(?:request[-_]?(?:id|uuid)|req[-_]?id|correlation[-_]?id|trace[-_]?id|session[-_]?id|conversation[-_]?id|interaction[-_]?id|event[-_]?id|command[-_]?id|message[-_]?id|msg[-_]?id))["']?\s*[:=]\s*["']?([a-z0-9][a-z0-9._:/-]{7,127})/gi;
  const omittedValues = new Set(["undefined", "unknown", "anonymous", "notavailable", "placeholder", "null-value", "test-session"]);

  const normalize = (text) => String(text ?? "")
    .normalize("NFKC")
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const sourceKey = (event) => String(event.fileId ?? event.sourceId ?? event.fileName ?? event.file ?? "");
  const allowed = options.sourceIds === undefined || options.sourceIds === null
    ? null
    : new Set((typeof options.sourceIds === "string" ? [options.sourceIds] : [...options.sourceIds]).map(String));
  const configuredWindow = Number(options.windowSeconds);
  const windowMs = Math.max(0, Number.isFinite(configuredWindow) ? configuredWindow : 120) * 1000;
  const records = events
    .filter(event => event && Number.isFinite(event.ts) && (!allowed || allowed.has(sourceKey(event))))
    .map((event, index) => ({event, index}))
    .sort((left, right) => (left.event.ts - right.event.ts)
      || compare(sourceKey(left.event), sourceKey(right.event))
      || ((left.event.line ?? 0) - (right.event.line ?? 0))
      || (left.index - right.index));

  function idKind(key) {
    const normalized = key.replace(/[-_]/g, "").toLowerCase();
    // The two CLIP fields carry the same session UUID across the captured request path.
    if (normalized === "xdtqsessionid" || normalized === "cagsessionid") return "clipSession";
    const clean = normalized.replace(/^x/, "");
    if (clean === "reqid" || clean === "requestuuid") return "request";
    if (clean === "msgid") return "message";
    return clean.replace(/id$/, "");
  }

  function idsIn(event) {
    const text = [event.message, event.raw].filter(Boolean).join("\n");
    const found = new Map();
    for (const match of text.matchAll(idPattern)) {
      const kind = idKind(match[1]);
      let value = match[2].replace(/[.:/]+$/, "");
      const lower = value.toLowerCase();
      if (!PREFIX[kind] || value.length < 8 || omittedValues.has(lower) || /^([a-z\d])\1+$/i.test(value)) continue;
      // Short command/message identifiers can name a protocol code rather than an occurrence.
      if ((kind === "command" || kind === "message" || kind === "event") && value.length < 16) continue;
      if (/^\d+$/.test(value)) {
        if (value.length < 16) continue;
      } else if (!/\d/.test(value) && !/^[a-f]{8,}$/i.test(value) && value.length < 16) continue;
      if (/^[a-f0-9]{8,}$/i.test(value) || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) value = lower;
      // Keys with different types remain independent. Device, user, and account IDs never enter this index.
      const slot = kind + ":" + value;
      if (!found.has(slot)) found.set(slot, {type: kind, value, key: match[1]});
    }
    return found;
  }

  function nearest(list, ts) {
    if (!list?.length) return null;
    let low = 0;
    let high = list.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (list[middle].event.ts < ts) low = middle + 1;
      else high = middle;
    }
    const right = list[low];
    if (right?.event.ts === ts) return right;
    const left = list[low - 1];
    if (!left) return right ?? null;
    if (!right) return left;
    return ts - left.event.ts <= right.event.ts - ts ? left : right;
  }

  const counts = {direct: 0, identifier: 0, nearby: 0, browse: 0};
  const search = parseSearchQuery(query);
  const picked = options.anchorEvent || null;
  const makeRow = (record, kind, reason, anchor = null, sharedIds = []) => {
    counts[kind]++;
    return {
      event: record.event,
      kind,
      reason,
      anchor: anchor?.event ?? null,
      distanceMs: anchor ? record.event.ts - anchor.event.ts : null,
      sharedIds,
    };
  };

  let rows;
  if (search.empty && !picked) {
    rows = records.map(record => makeRow(record, "browse", "전체 기록"));
  } else {
    const directByIndex = new Map();
    const anchors = [];
    const anchorsById = new Map();
    for (const record of records) {
      const e = record.event;
      const reason = picked
        ? (e === picked ? "선택한 원본 기록" : null)
        : search.match(normalize([e.message, e.raw, e.service, e.category, e.fileName].filter(Boolean).join(" ")));
      if (!reason) continue;
      directByIndex.set(record.index, reason);
      record.ids = idsIn(e);
      anchors.push(record);
      for (const slot of record.ids.keys()) {
        if (!anchorsById.has(slot)) anchorsById.set(slot, []);
        anchorsById.get(slot).push(record);
      }
    }

    rows = [];
    for (const record of records) {
      const direct = directByIndex.get(record.index);
      if (direct) {
        rows.push(makeRow(record, "direct", direct, record));
        continue;
      }
      const candidate = nearest(anchors, record.event.ts);
      if (!candidate || Math.abs(record.event.ts - candidate.event.ts) > windowMs) continue;
      let sharedAnchor = null;
      let sharedDistance = Infinity;
      let sharedIds = [];
      if (anchorsById.size) {
        const evidence = idsIn(record.event);
        for (const slot of evidence.keys()) {
          const anchor = nearest(anchorsById.get(slot), record.event.ts);
          if (!anchor) continue;
          const distance = Math.abs(record.event.ts - anchor.event.ts);
          if (distance > windowMs) continue;
          if (distance < sharedDistance || (distance === sharedDistance && sharedAnchor && anchor.event.ts < sharedAnchor.event.ts)) {
            sharedAnchor = anchor;
            sharedDistance = distance;
          }
        }
        if (sharedAnchor) {
          sharedIds = [...evidence]
            .filter(([slot]) => sharedAnchor.ids.has(slot))
            .map(([slot, own]) => ({
              type: own.type,
              label: PREFIX[own.type],
              value: own.value,
              eventKey: own.key,
              anchorKey: sharedAnchor.ids.get(slot).key,
            }));
        }
      }
      if (sharedAnchor) {
        const kinds = [...new Set(sharedIds.map(id => id.label))];
        rows.push(makeRow(record, "identifier", "공통 " + kinds.join(" · "), sharedAnchor, sharedIds));
      } else if (options.includeNearby === true) {
        const differentSource = sourceKey(record.event) !== sourceKey(candidate.event);
        rows.push(makeRow(record, "nearby", differentSource ? "다른 파일 · 시간 근접" : "같은 파일 · 시간 근접", candidate));
      }
    }
  }

  const sourceCount = new Set(rows.map(row => sourceKey(row.event))).size;
  const limit = options.maxRows > 0 ? Math.floor(options.maxRows) : Infinity;
  const omitted = Math.max(0, rows.length - limit);
  if (omitted) {
    const ranked = {direct: 0, identifier: 1, nearby: 2, browse: 0};
    rows = rows.map((row, index) => ({row, index}))
      .sort((left, right) => ranked[left.row.kind] - ranked[right.row.kind] || left.index - right.index)
      .slice(0, limit)
      .sort((left, right) => left.index - right.index)
      .map(item => item.row);
  }

  return {rows, counts, omitted, sourceCount};
}
