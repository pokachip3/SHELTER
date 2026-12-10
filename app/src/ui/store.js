/* Application state: sources, parsed events, analysis results, shared date filter.
 * Views subscribe to change notifications instead of reaching into each other.
 */
import {
  analyzeCommunications, auxiliarySource, buildExecutionRecords, buildSceneObservations, dayFor, decodeLogBytes,
  enrichEvent, indexCommunicationLinks, looksLikeInsightsExport, parseSourceText, reviewHubWallTimes, unsupportedBinary
} from "../engine/index.js";
import {localize} from "../i18n.js";
import {displayCount, tick} from "./dom.js";
import {SAMPLE_SOURCES} from "./sample.js";

export const state = {
  mode: "empty",            // empty | demo | local
  sources: [],
  events: [],
  discoveryTypes: new Map(),
  analysisDays: new Set(),
  analysisDates: new Map(), // day -> {count, sourceIds:Set}
  analysisRecordCount: 0,
  busy: false,
  nextId: 1,
  defaultYear: null,
  defaultOffset: 0,
  status: {message: "", error: false, fn: null},
  analysis: {executions: [], observations: [], communications: [], links: {executionByCommunication: new Map(), communicationsByExecution: new Map()}, version: 0},
};

const listeners = new Map();
export function on(name, listener) {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(listener);
  return () => listeners.get(name).delete(listener);
}
export function emit(name, payload) {
  for (const listener of listeners.get(name) || []) listener(payload);
}

/* ---- Status line ---- */
export function setStatus(message, error = false) {
  state.status = {message: typeof message === "function" ? message() : message, error, fn: typeof message === "function" ? message : null};
  emit("status", state.status);
}

export function refreshStatusLocale() {
  if (state.status.fn) setStatus(state.status.fn, state.status.error);
  else emit("status", state.status);
}

function setBusy(busy) {
  state.busy = busy;
  emit("busy", busy);
}

/* ---- Sources ---- */
function newSource(input, sample, importBatch = null) {
  const name = input.name;
  return {
    id: state.nextId++,
    name,
    path: input.path || input.webkitRelativePath || name,
    importBatch,
    input,
    sample,
    enabled: true,
    yearOverride: null,
    offsetOverride: null,
    digest: null,
    parsedCount: 0,
    formats: "",
    error: "",
    notice: "",
    ignoredSamples: [],
    unresolvedTimes: [],
    duplicateOf: null
  };
}

/** Effective source ids used for analysis (duplicates resolve to their first copy). */
export function selectedSources() {
  return new Set(state.sources.filter(s => s.enabled && !s.error).map(s => s.duplicateOf || s.id));
}

export function sourceById(id) {
  return state.sources.find(s => s.id === id);
}

/** Display path for an event's source, including aliases of identical copies. */
export function displaySource(event) {
  const group = state.sources.filter(s => s.id === event.fileId || s.duplicateOf === event.fileId);
  const source = group.find(s => s.enabled) || group[0];
  if (!source) return {path: event.fileName, name: event.fileName, aliases: []};
  const sameName = state.sources.filter(s => s.name === source.name && s.path === s.name).length;
  const path = source.path === source.name && sameName > 1 ? source.name + localize(" (파일 ", " (file ") + source.id + ")" : source.path;
  return {path, name: source.name, aliases: group.filter(s => s.id !== source.id).map(s => s.path)};
}

function settingsFor(source, now) {
  const offsetMinutes = source.offsetOverride ?? state.defaultOffset;
  const explicitYear = source.yearOverride ?? state.defaultYear;
  const modified = source.input.lastModified;
  const reference = Number.isFinite(modified) && modified >= Date.UTC(2000, 0, 1) ? Math.min(modified, now) : now;
  return {
    year: explicitYear ?? (source.sample ? 2026 : new Date(reference + offsetMinutes * 60_000).getUTCFullYear()),
    offsetMinutes,
    reference,
    autoYear: explicitYear == null
  };
}

/* ---- Parse worker with inline fallback ---- */
let worker = null;
let workerFailed = false;
const pendingReplies = new Map();

function getWorker() {
  if (worker || workerFailed) return worker;
  try {
    worker = new Worker(new URL("../worker.js", import.meta.url), {type: "module"});
    worker.addEventListener("message", event => {
      const reply = event.data;
      const pending = pendingReplies.get(reply.id);
      if (!pending) return;
      pendingReplies.delete(reply.id);
      if (reply.type === "error") pending.reject(new Error(reply.error));
      else pending.resolve(reply);
    });
    worker.addEventListener("error", () => {
      workerFailed = true;
      for (const pending of pendingReplies.values()) pending.reject(new Error("worker"));
      pendingReplies.clear();
      worker = null;
    });
  } catch {
    workerFailed = true;
    worker = null;
  }
  return worker;
}

function askWorker(message, transfer = []) {
  return new Promise((resolve, reject) => {
    pendingReplies.set(message.id, {resolve, reject});
    worker.postMessage(message, transfer);
  });
}

async function inlinePrepare(source, bytes) {
  if (auxiliarySource(source.name, source.path)) throw new Error("로그 분석에서 제외한 부가 자료입니다.");
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream !== "function") throw new Error("이 브라우저는 gzip 해제를 지원하지 않습니다.");
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const problem = unsupportedBinary(bytes, source.name);
  if (problem) throw new Error(problem);
  let hash = null;
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    hash = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, "0")).join("");
  }
  const text = decodeLogBytes(bytes);
  if (looksLikeInsightsExport(text)) throw new Error("로그 분석에서 제외한 부가 자료입니다.");
  return {hash, text, signal: text.includes("�") ? "일부 바이트가 디코딩 대체 문자(�)로 표시됩니다." : ""};
}

/**
 * Read and parse one source. Returns {parsed, hash, signal} or {duplicateOf}.
 * `aliases` maps content keys to already-parsed sources.
 */
async function readAndParse(source, opts, aliases) {
  const keyFor = hash => hash ? JSON.stringify([hash, source.path.replace(/\\/g, "/"), opts.year, opts.offsetMinutes]) : null;
  if (source.sample) {
    const text = source.input.text;
    return {parsed: parseSourceText(text, source, opts), hash: null, signal: ""};
  }
  const priorKey = keyFor(source.digest);
  if (priorKey && aliases.has(priorKey)) return {duplicateOf: aliases.get(priorKey)};
  const bytes = new Uint8Array(await source.input.arrayBuffer());
  const useWorker = Boolean(getWorker());
  if (useWorker) {
    try {
      const prepared = await askWorker({type: "prepare", id: source.id, name: source.name, path: source.path, bytes: bytes.buffer}, [bytes.buffer]);
      source.digest = prepared.hash;
      const key = keyFor(prepared.hash);
      if (key && aliases.has(key)) {
        worker.postMessage({type: "discard", id: source.id});
        return {duplicateOf: aliases.get(key)};
      }
      const parsed = await askWorker({type: "parse", id: source.id, year: opts.year, offsetMinutes: opts.offsetMinutes});
      return {parsed, hash: prepared.hash, signal: prepared.signal};
    } catch (error) {
      if (!workerFailed) throw error;
      // Worker unavailable: fall through to inline parsing with a fresh copy of the bytes.
    }
  }
  const copy = new Uint8Array(await source.input.arrayBuffer());
  const prepared = await inlinePrepare(source, copy);
  source.digest = prepared.hash;
  const key = keyFor(prepared.hash);
  if (key && aliases.has(key)) return {duplicateOf: aliases.get(key)};
  return {parsed: parseSourceText(prepared.text, source, opts), hash: prepared.hash, signal: prepared.signal};
}

function populate(source, parsed, opts) {
  source.parsedCount = parsed.events.length;
  source.ignoredSamples = parsed.ignoredSamples;
  source.formats = Object.keys(parsed.formats || {}).join(" · ");
  if (parsed.ignored > 0) source.notice = [source.notice, displayCount(parsed.ignored) + "줄 제외"].filter(Boolean).join(" · ");
  if (!parsed.events.length) {
    source.error = parsed.ignored > 0 ? "지원하는 시간표기를 찾지 못했습니다." : "내용이 비어 있습니다.";
    return;
  }
  if (!source.sample) reviewHubWallTimes(parsed.events, source.name, opts);
  for (const e of parsed.events) {
    if (e.clockUnresolved) {
      source.unresolvedTimes.push(e);
      continue;
    }
    const type = enrichEvent(e, source);
    if (!state.discoveryTypes.has(type.key)) state.discoveryTypes.set(type.key, type);
    state.events.push(e);
  }
}

/** Re-read every source and rebuild the event index and analysis. */
export async function indexAll() {
  if (state.busy) return;
  setBusy(true);
  state.events = [];
  const aliases = new Map();
  const readAt = Date.now();
  let processed = 0;
  emit("index-start");
  for (const source of state.sources) {
    source.duplicateOf = null;
    source.parsedCount = 0;
    source.error = "";
    source.notice = "";
    source.formats = "";
    source.ignoredSamples = [];
    source.unresolvedTimes = [];
    try {
      const opts = settingsFor(source, readAt);
      const keyFor = hash => hash ? JSON.stringify([hash, source.path.replace(/\\/g, "/"), opts.year, opts.offsetMinutes]) : null;
      const result = await readAndParse(source, opts, aliases);
      if (result.duplicateOf) {
        const prior = result.duplicateOf;
        source.duplicateOf = prior.id;
        source.parsedCount = prior.parsedCount;
        source.ignoredSamples = prior.ignoredSamples;
        source.unresolvedTimes = prior.unresolvedTimes;
        source.formats = prior.formats;
        source.notice = "동일 내용 · " + prior.name + "과 함께 표시";
      } else {
        source.notice = result.signal;
        populate(source, result.parsed, opts);
        const key = keyFor(result.hash);
        if (key && source.parsedCount) aliases.set(key, source);
      }
    } catch (err) {
      source.error = err instanceof Error ? err.message : "파일을 읽을 수 없습니다.";
    }
    processed++;
    emit("progress", {processed, total: state.sources.length});
    if (processed % 3 === 0 || processed === state.sources.length) {
      const done = processed, total = state.sources.length;
      setStatus(() => localize("읽는 중 " + done + " / " + total + "개", "Reading " + done + " of " + total + " files"));
      await tick();
    }
  }
  const errors = state.sources.filter(s => s.error).length;
  const duplicates = state.sources.filter(s => s.duplicateOf).length;
  const unresolved = state.sources.reduce((total, source) => total + (source.duplicateOf ? 0 : source.unresolvedTimes.length), 0);
  const recordsRead = state.events.length + unresolved;
  setStatus(() => localize(
    displayCount(recordsRead) + "개 기록을 읽었습니다." +
      (unresolved ? " 날짜 미확정 " + displayCount(unresolved) + "건은 분석 파일에서 원문을 볼 수 있습니다." : "") +
      (duplicates ? " 동일 사본 " + duplicates + "개." : "") +
      (errors ? " 읽지 못한 파일 " + errors + "개." : ""),
    "Read " + displayCount(recordsRead) + (recordsRead === 1 ? " record." : " records.") +
      (unresolved ? " Source files retain the original text for " + displayCount(unresolved) + " records with an unresolved date." : "") +
      (duplicates ? " " + displayCount(duplicates) + (duplicates === 1 ? " duplicate." : " duplicates.") : "") +
      (errors ? " Couldn't read " + displayCount(errors) + (errors === 1 ? " file." : " files.") : "")));
  state.events.sort((a, b) => (a.ts - b.ts) || (a.fileId - b.fileId) || (a.line - b.line));
  setBusy(false);
  emit("sources");
  refreshAnalysisDates();
  emit("indexed");
  refreshAnalysis();
}

/* ---- Analysis ---- */
export function enabledEvents() {
  const enabled = selectedSources();
  return state.events.filter(event => enabled.has(event.fileId));
}

export function refreshAnalysis() {
  const events = enabledEvents();
  const executions = buildExecutionRecords(events).sort((a, b) => a.ts - b.ts);
  const observations = buildSceneObservations(events);
  const sources = state.sources.filter(source => source.enabled && !source.error);
  const communications = analyzeCommunications(events, sources);
  const links = indexCommunicationLinks(executions, communications);
  state.analysis = {executions, observations, communications, links, events, version: state.analysis.version + 1};
  emit("analysis", state.analysis);
}

/* ---- Shared KST date filter ---- */
export function inAnalysisDay(timestamp) {
  return !state.analysisDays.size || state.analysisDays.has(dayFor(timestamp));
}

export function dateScopedSources() {
  if (!state.analysisDays.size) return selectedSources();
  const sources = new Set();
  for (const day of state.analysisDays) {
    for (const source of state.analysisDates.get(day)?.sourceIds || []) sources.add(source);
  }
  return sources;
}

export function refreshAnalysisDates() {
  const enabled = selectedSources();
  state.analysisDates = new Map();
  state.analysisRecordCount = 0;
  for (const event of state.events) {
    if (!enabled.has(event.fileId)) continue;
    const day = dayFor(event.ts);
    const entry = state.analysisDates.get(day) || {count: 0, sourceIds: new Set()};
    entry.count++;
    entry.sourceIds.add(event.fileId);
    state.analysisDates.set(day, entry);
    state.analysisRecordCount++;
  }
  const availableDays = [...state.analysisDays].filter(day => state.analysisDates.has(day));
  if (availableDays.length !== state.analysisDays.size) state.analysisDays = new Set(availableDays);
  emit("dates");
}

export function selectAnalysisDays(days) {
  if (state.busy) return false;
  const selection = new Set(days.filter(day => state.analysisDates.has(day)));
  if (selection.size === state.analysisDays.size && [...selection].every(day => state.analysisDays.has(day))) return false;
  state.analysisDays = selection;
  emit("dates");
  emit("filter");
  return true;
}

export function includeLinkedDay(timestamp) {
  if (!inAnalysisDay(timestamp)) selectAnalysisDays([...state.analysisDays, dayFor(timestamp)]);
}

/* ---- Public mutations ---- */
export function useFiles(files) {
  const list = Array.from(files || []);
  if (!list.length || state.busy) return;
  if (state.mode !== "local") {
    state.analysisDays = new Set();
    state.sources = [];
    emit("reset");
  }
  state.mode = "local";
  const importBatch = state.nextId;
  for (const file of list) state.sources.push(newSource(file, false, importBatch));
  emit("sources");
  void indexAll();
}

export function loadDemo() {
  if (state.busy) return;
  state.mode = "demo";
  state.analysisDays = new Set();
  state.sources = SAMPLE_SOURCES.map(input => newSource(input, true));
  state.defaultYear = null;
  state.defaultOffset = 0;
  emit("reset");
  emit("sources");
  void indexAll();
}

export function clearFiles() {
  if (state.busy) return;
  state.sources = [];
  state.events = [];
  state.mode = "empty";
  state.analysisDays = new Set();
  state.discoveryTypes = new Map();
  setStatus("");
  emit("reset");
  emit("sources");
  refreshAnalysisDates();
  emit("indexed");
  refreshAnalysis();
}

export function setSourceEnabled(source, enabled) {
  source.enabled = enabled;
  emit("sources");
  refreshAnalysisDates();
  emit("indexed");
  refreshAnalysis();
}

export function setSourceOverrides(source, yearOverride, offsetOverride) {
  source.yearOverride = yearOverride;
  source.offsetOverride = offsetOverride;
  void indexAll();
}

export function setDefaults(year, offsetMinutes) {
  state.defaultYear = year;
  state.defaultOffset = offsetMinutes;
  if (state.sources.length) void indexAll();
}
