/* Parse worker: decompress, hash, decode and parse one log file off the main thread.
 * Protocol:
 *   {type:"prepare", id, name, path, bytes}         -> {type:"prepared", id, hash, size, signal, error?}
 *   {type:"parse", id, year, offsetMinutes}         -> {type:"parsed", id, events, ignored, ignoredSamples, formats}
 *   {type:"discard", id}
 */
import {auxiliarySource, decodeLogBytes, looksLikeInsightsExport, parseSourceText, unsupportedBinary} from "./engine/index.js";

const prepared = new Map();

async function gunzip(bytes) {
  if (typeof DecompressionStream !== "function") throw new Error("이 브라우저는 gzip 해제를 지원하지 않습니다.");
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function digest(bytes) {
  if (!globalThis.crypto?.subtle) return null;
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, "0")).join("");
}

async function prepare(message) {
  const {id, name, path} = message;
  if (auxiliarySource(name, path)) throw new Error("로그 분석에서 제외한 부가 자료입니다.");
  let bytes = new Uint8Array(message.bytes);
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = await gunzip(bytes);
  const problem = unsupportedBinary(bytes, name);
  if (problem) throw new Error(problem);
  const hash = await digest(bytes);
  const text = decodeLogBytes(bytes);
  if (looksLikeInsightsExport(text)) throw new Error("로그 분석에서 제외한 부가 자료입니다.");
  const signal = text.includes("�") ? "일부 바이트가 디코딩 대체 문자(�)로 표시됩니다." : "";
  prepared.set(id, {text, name, path});
  return {type: "prepared", id, hash, size: bytes.length, signal};
}

self.addEventListener("message", async event => {
  const message = event.data;
  try {
    if (message.type === "prepare") {
      self.postMessage(await prepare(message));
    } else if (message.type === "parse") {
      const entry = prepared.get(message.id);
      prepared.delete(message.id);
      if (!entry) throw new Error("파일을 읽을 수 없습니다.");
      const source = {name: entry.name, path: entry.path, year: message.year, offsetMinutes: message.offsetMinutes};
      const parsed = parseSourceText(entry.text, source, {year: message.year, offsetMinutes: message.offsetMinutes});
      self.postMessage({type: "parsed", id: message.id, ...parsed});
    } else if (message.type === "discard") {
      prepared.delete(message.id);
    }
  } catch (error) {
    prepared.delete(message.id);
    self.postMessage({type: "error", id: message.id, error: error instanceof Error ? error.message : String(error)});
  }
});
