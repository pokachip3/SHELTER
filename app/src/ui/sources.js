/* Sidebar: log import, default time settings and the source file list. */
import {localize, uiLabel} from "../i18n.js";
import {$, displayCount, displayRaw, el, lineLabel} from "./dom.js";
import {clearFiles, loadDemo, on, setDefaults, setSourceEnabled, setSourceOverrides, state, useFiles} from "./store.js";

const yearValue = input => {
  const x = Number(input.value);
  return Number.isInteger(x) && x >= 1970 && x <= 2200 ? x : null;
};

function timeOverride(source) {
  const box = el("details", {class: "source-settings"});
  box.append(el("summary", {text: localize("이 파일의 시간 기준", "Timestamp settings for this file")}));
  const row = el("div", {class: "clock-fields"});
  const yearInput = el("input", {type: "number", placeholder: localize("기본값", "Default"), min: "1970", max: "2200", value: source.yearOverride ?? ""});
  const select = el("select");
  for (const [value, name] of [["", localize("기본값", "Default")], ["0", "UTC"], ["540", "KST"]]) select.append(el("option", {value, text: name}));
  select.value = source.offsetOverride ?? "";
  row.append(el("label", {text: localize("연도", "Year")}, yearInput), el("label", {text: localize("시간대", "Time zone")}, select));
  const apply = el("button", {type: "button", text: localize("시간 적용", "Apply time settings")});
  apply.addEventListener("click", () => {
    const value = yearInput.value === "" ? null : yearValue(yearInput);
    if (yearInput.value !== "" && value === null) {
      setLoadStatus(localize("연도는 1970~2200 범위로 입력하세요.", "Enter a year between 1970 and 2200."), true);
      yearInput.focus();
      return;
    }
    setSourceOverrides(source, value, select.value === "" ? null : Number(select.value));
  });
  box.append(row, apply);
  return box;
}

function setLoadStatus(message, error = false) {
  const node = $("load-status");
  node.textContent = uiLabel(message);
  node.classList.toggle("error", error);
}

function sourceItem(source, inTree) {
  const item = el("div", {class: "source" + (source.error ? " source-disabled" : ""), data: {sourceId: String(source.id)}});
  const active = el("input", {type: "checkbox", checked: source.enabled, disabled: Boolean(source.error),
    attrs: {"aria-label": localize(source.path + " 분석 포함", "Include " + source.path + " in analysis")}});
  active.addEventListener("change", () => setSourceEnabled(source, active.checked));
  const top = el("label", {class: "source-main"}, active,
    el("span", {class: "source-name", text: source.name}),
    el("span", {class: "source-count", text: displayCount(source.parsedCount)}));
  item.append(top);
  if (!inTree && source.path !== source.name) item.append(el("span", {class: "source-dir", text: source.path, title: source.path}));
  if (source.digest) {
    item.append(el("span", {class: "source-hash", title: "SHA-256 " + source.digest, text: "SHA-256 " + source.digest.slice(0, 12) + "…" + source.digest.slice(-6)}));
  }
  const hint = source.error || [source.formats, source.notice].filter(Boolean).join(" · ");
  if (hint) item.append(el("span", {class: "source-remark" + (source.error ? " error" : ""), text: uiLabel(hint)}));
  if (source.ignoredSamples.length) {
    const skipped = el("details", {class: "source-settings"});
    skipped.append(el("summary", {text: localize("시간축 제외 줄 예시", "Sample lines outside the timeline")}));
    for (const sample of source.ignoredSamples) {
      skipped.append(el("p", {class: "source-remark"}, el("strong", {text: localize(sample.line + "행 ", "Line " + sample.line + " ")}), el("code", {text: displayRaw(sample.raw)})));
    }
    item.append(skipped);
  }
  if (source.unresolvedTimes.length) {
    const unresolved = el("details", {class: "source-settings", data: {unresolvedClock: ""}});
    const count = displayCount(source.unresolvedTimes.length);
    unresolved.append(el("summary", {text: localize("날짜 미확정 원문 " + count + "건", count + " original records with an unresolved date")}));
    const reasons = [...new Set(source.unresolvedTimes.map(event => event.clockUnresolved))];
    unresolved.append(el("p", {class: "minor", text: reasons.map(uiLabel).join(" · ")}));
    unresolved.addEventListener("toggle", () => {
      if (!unresolved.open || unresolved.querySelector("pre")) return;
      const text = source.unresolvedTimes.map(event => lineLabel(event) + "  " + displayRaw(event.raw)).join("\n");
      unresolved.append(el("pre", {text}));
    });
    item.append(unresolved);
  }
  if (!source.sample && (!source.error || source.ignoredSamples.length)) item.append(timeOverride(source));
  return item;
}

/** Group sources by the directories in their relative paths (folder drop or directory picker). */
function sourceTree(sources) {
  const makeNode = name => ({name, dirs: new Map(), files: [], records: 0, fileCount: 0});
  const root = makeNode("");
  for (const source of sources) {
    const parts = String(source.path).replace(/\\/g, "/").split("/").filter(Boolean);
    let node = root;
    node.records += source.parsedCount;
    node.fileCount++;
    for (const dir of parts.slice(0, -1)) {
      if (!node.dirs.has(dir)) node.dirs.set(dir, makeNode(dir));
      node = node.dirs.get(dir);
      node.records += source.parsedCount;
      node.fileCount++;
    }
    node.files.push(source);
  }
  return root;
}

function renderTreeNode(node, depth) {
  const fragment = document.createDocumentFragment();
  for (const dir of [...node.dirs.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    const details = el("details", {class: "source-dir-node", open: true});
    const summary = el("summary", {},
      el("span", {class: "source-folder", attrs: {"aria-hidden": "true"}}),
      el("span", {class: "source-dir-name", text: dir.name + "/", title: dir.name}),
      el("span", {class: "source-dir-count", text: displayCount(dir.fileCount) + localize("개 파일 · ", dir.fileCount === 1 ? " file · " : " files · ") + displayCount(dir.records)}));
    details.append(summary, el("div", {class: "source-children"}, renderTreeNode(dir, depth + 1)));
    fragment.append(details);
  }
  for (const source of [...node.files].sort((a, b) => a.name.localeCompare(b.name))) fragment.append(sourceItem(source, true));
  return fragment;
}

export function renderSources() {
  const host = $("source-list");
  host.replaceChildren();
  $("source-total").textContent = state.sources.length ? displayCount(state.sources.length) + localize("개", state.sources.length === 1 ? " file" : " files") : "";
  $("clear-files").disabled = state.busy || !state.sources.length;
  if (!state.sources.length) {
    host.append(el("p", {class: "minor", text: localize("분석 파일을 선택하면 여기에 표시됩니다.", "Selected files will appear here.")}));
    return;
  }
  const tree = sourceTree(state.sources);
  if (tree.dirs.size) {
    host.classList.add("source-tree");
    host.append(renderTreeNode(tree, 0));
    return;
  }
  host.classList.remove("source-tree");
  const list = document.createDocumentFragment();
  for (const source of state.sources) list.append(sourceItem(source, false));
  host.append(list);
}

export function bindSources() {
  const openInput = id => $(id).click();
  $("pick-top").addEventListener("click", () => openInput("file-input"));
  $("pick-files").addEventListener("click", () => openInput("file-input"));
  $("pick-directory").addEventListener("click", () => openInput("directory-input"));
  for (const id of ["file-input", "directory-input"]) {
    $(id).addEventListener("change", event => { useFiles(event.target.files); event.target.value = ""; });
  }
  const drop = $("drop");
  const cancelFileDrop = event => { if (Array.from(event.dataTransfer?.types || []).includes("Files")) event.preventDefault(); };
  window.addEventListener("dragover", cancelFileDrop);
  window.addEventListener("drop", cancelFileDrop);
  drop.addEventListener("dragover", event => { event.preventDefault(); if (!state.busy) drop.classList.add("drag"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("drag"));
  drop.addEventListener("drop", async event => {
    event.preventDefault();
    drop.classList.remove("drag");
    const files = await collectDroppedFiles(event.dataTransfer);
    useFiles(files);
  });
  $("clear-files").addEventListener("click", () => {
    clearFiles();
    $("default-year").value = "";
    $("default-zone").value = "0";
  });
  $("default-year").addEventListener("change", () => {
    const input = $("default-year");
    if (input.value !== "" && yearValue(input) === null) {
      setLoadStatus(localize("연도는 1970~2200 범위로 입력하세요.", "Enter a year between 1970 and 2200."), true);
      return;
    }
    setDefaults(input.value === "" ? null : yearValue(input), Number($("default-zone").value));
  });
  $("default-zone").addEventListener("change", () => {
    setDefaults(state.defaultYear, Number($("default-zone").value));
  });
  $("load-demo").addEventListener("click", () => {
    $("default-year").value = "";
    $("default-zone").value = "0";
    loadDemo();
  });

  on("status", status => setLoadStatus(status.message, status.error));
  on("sources", renderSources);
  on("busy", busy => {
    for (const id of ["load-demo", "pick-top", "pick-files", "pick-directory", "default-year", "default-zone"]) $(id).disabled = busy;
    $("clear-files").disabled = busy || !state.sources.length;
    const progress = $("progress");
    progress.hidden = !busy;
    if (!busy) $("progress-bar").style.width = "0%";
  });
  on("progress", ({processed, total}) => {
    $("progress-bar").style.width = (total ? Math.round(processed / total * 100) : 0) + "%";
  });
  renderSources();
}

/** Drag-and-drop of folders: walk directory entries when the browser exposes them. */
async function collectDroppedFiles(dataTransfer) {
  const items = Array.from(dataTransfer?.items || []);
  const entries = items.map(item => item.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length || !entries.some(entry => entry.isDirectory)) return dataTransfer.files;
  const files = [];
  async function readEntry(entry, prefix) {
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      try { Object.defineProperty(file, "path", {value: prefix + file.name, configurable: true}); } catch { /* read-only File */ }
      files.push(file);
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) break;
        for (const child of batch) await readEntry(child, prefix + entry.name + "/");
      }
    }
  }
  for (const entry of entries) await readEntry(entry, "");
  return files;
}
