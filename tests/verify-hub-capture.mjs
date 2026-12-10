// Run the engine over a real hub log folder and print the counts the documentation reports.
// Usage: node --max-old-space-size=4096 tests/verify-hub-capture.mjs <folder containing clip.log etc.> [--json]
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  parseSourceText, reviewHubWallTimes, enrichEvent, decodeLogBytes, unsupportedBinary, auxiliarySource,
  buildExecutionRecords, analyzeCommunications, communicationDevice, buildCommunicationSummaries,
  buildHubVoiceRecords, buildHubVoiceMusicRecords, organizeHubVoiceRecords, buildSceneObservations, buildSceneReplay,
  dayFor
} from "../app/src/engine/index.js";

const folder = process.argv[2];
if (!folder) {
  console.error("usage: node tests/verify-hub-capture.mjs <log folder>");
  process.exit(2);
}
const asJson = process.argv.includes("--json");
const root = path.resolve(folder);
const prefix = path.basename(root);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const started = Date.now();
const files = walk(root).sort();
const now = Date.now();
const sources = [];
const events = [];
let parsedRecords = 0, unresolved = 0, errors = 0;
let nextId = 1;
const importBatch = 1;
for (const full of files) {
  const relative = prefix + "/" + path.relative(root, full).split(path.sep).join("/");
  const name = path.basename(full);
  const source = {id: nextId++, name, path: relative, importBatch};
  sources.push(source);
  if (auxiliarySource(name, relative)) { source.error = "aux"; errors++; continue; }
  let bytes = new Uint8Array(fs.readFileSync(full));
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = new Uint8Array(zlib.gunzipSync(bytes));
  const problem = unsupportedBinary(bytes, name);
  if (problem) { source.error = problem; errors++; continue; }
  const text = decodeLogBytes(bytes);
  const modified = fs.statSync(full).mtimeMs;
  const reference = Number.isFinite(modified) && modified >= Date.UTC(2000, 0, 1) ? Math.min(modified, now) : now;
  const offsetMinutes = 0;
  const opts = {year: new Date(reference + offsetMinutes * 60_000).getUTCFullYear(), offsetMinutes, reference, autoYear: true};
  const parsed = parseSourceText(text, source, opts);
  source.parsedCount = parsed.events.length;
  parsedRecords += parsed.events.length;
  reviewHubWallTimes(parsed.events, name, opts);
  for (const event of parsed.events) {
    if (event.clockUnresolved) { unresolved++; continue; }
    enrichEvent(event, source);
    events.push(event);
  }
}
events.sort((a, b) => a.ts - b.ts || a.fileId - b.fileId || a.line - b.line);
const parseMs = Date.now() - started;

const t1 = Date.now();
const executions = buildExecutionRecords(events);
const t2 = Date.now();
const communications = analyzeCommunications(events, sources.filter(s => !s.error));
const t3 = Date.now();
const unknownDevice = communications.filter(record => communicationDevice(record) === "unknown").length;
const summaries = buildCommunicationSummaries(communications);
const voices = buildHubVoiceRecords(events);
const music = buildHubVoiceMusicRecords(executions, events);
const feeds = organizeHubVoiceRecords(voices, music);
const observations = buildSceneObservations(events);
const steps = buildSceneReplay(executions, communications, observations);
const t4 = Date.now();

const days = new Set(events.map(e => dayFor(e.ts)));
const byProtocol = {};
for (const record of communications) byProtocol[record.protocol] = (byProtocol[record.protocol] || 0) + 1;
const byDevice = {};
for (const record of communications) {
  const key = communicationDevice(record);
  byDevice[key] = (byDevice[key] || 0) + 1;
}
const execByMethod = {};
for (const record of executions) execByMethod[record.method] = (execByMethod[record.method] || 0) + 1;

const result = {
  folder: root, files: files.length, errors, parsedRecords, timelineRecords: events.length, unresolved,
  days: days.size, executions: executions.length, execByMethod, communications: communications.length,
  commUnknownDevice: unknownDevice, byProtocol, byDevice, summaryGroups: summaries.length,
  voiceCommands: feeds.command.length, voicePlayback: feeds.playback.length, observations: observations.length,
  sceneSteps: steps.length, timing: {parseMs, executionsMs: t2 - t1, communicationsMs: t3 - t2, voiceSceneMs: t4 - t3}
};
if (asJson) console.log(JSON.stringify(result, null, 2));
else {
  console.log("folder             ", result.folder);
  console.log("files / errors     ", result.files, "/", result.errors);
  console.log("parsed records     ", result.parsedRecords.toLocaleString("en-US"));
  console.log("timeline records   ", result.timelineRecords.toLocaleString("en-US"));
  console.log("unresolved dates   ", result.unresolved.toLocaleString("en-US"));
  console.log("KST days           ", result.days);
  console.log("executions         ", result.executions, JSON.stringify(execByMethod));
  console.log("communications     ", result.communications, "unknown device:", result.commUnknownDevice);
  console.log("  by protocol      ", JSON.stringify(byProtocol));
  console.log("  by device        ", JSON.stringify(byDevice));
  console.log("voice command/play ", result.voiceCommands, "/", result.voicePlayback);
  console.log("observations/steps ", result.observations, "/", result.sceneSteps);
  console.log("timing ms          ", JSON.stringify(result.timing));
  console.log("\nsample executions:");
  for (const record of executions.slice(-5)) {
    console.log(" -", new Date(record.ts).toISOString(), record.method, record.device, record.status, JSON.stringify(record.title));
  }
}
