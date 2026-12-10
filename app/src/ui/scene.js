/* Scene simulation: floor-plan editor, named layouts (localStorage), and evidence replay. */
import {
  SCENE_DIMENSIONS, SCENE_EXAMPLE_NAMES, SCENE_FURNITURE_TYPES, SCENE_ITEM_LIMIT, SCENE_LAYOUT_FORMAT, SCENE_LAYOUT_NAME_LIMIT,
  SCENE_PERSON_TYPES, SCENE_ROOM_TITLES, buildSceneExample, buildSceneReplay, buildSceneTraceIndex, decodeSceneLayout,
  isDirectedSceneStep, matchSceneDevice, sceneClamp, sceneItemSize, sceneLayoutName, sceneLinkedSteps, sceneMinimumSize,
  sceneResizable, sceneStepDevices, sceneTypeAllowed
} from "../engine/index.js";
import {displayTimeAssumption, localize, onLanguageChange, uiLabel, uiLocale} from "../i18n.js";
import {$, deviceArt, deviceName, displayRaw, downloadBlob, el, formatDateTime, formatTime, isoString, lineLabel} from "./dom.js";
import {appendEvidence, executionMethodName, protocolName} from "./evidence.js";
import {router} from "./router.js";
import {displaySource, inAnalysisDay, on, state} from "./store.js";

/* ---- Editor state ---- */
const editor = {items: [], selectedId: null, history: [], nextId: 1, initialized: false, locked: false};
const layouts = {catalog: null, storageKey: "", activeId: null, drafts: new Map(), pending: false, busy: false, dialog: null};
const replay = {version: -1, sourceSteps: [], steps: [], traceIndex: null, directionCount: 0, index: 0, started: false, playing: false, timer: 0};
let drag = null;
let overlayFrame = 0;

const roleLabels = new Map([
  ["방", "Room"], ["거실", "Living room"], ["주방", "Kitchen"], ["현관", "Entry"], ["침실", "Bedroom"], ["서재", "Study"],
  ["욕실", "Bathroom"], ["복도", "Hallway"], ["소파", "Sofa"], ["침대", "Bed"], ["테이블", "Table"], ["책상", "Desk"],
  ["의자", "Chair"], ["수납장", "Cabinet"], ["문", "Door"], ["용의자", "Suspect"], ["목격자", "Eyewitness"],
  ["참고인", "Interviewee"], ["증인", "Witness"], ["피해자", "Victim"], ["기타", "Other"],
]);

function typeLabel(kind, type) {
  switch (kind) {
    case "room": return SCENE_ROOM_TITLES[type];
    case "furniture": return SCENE_FURNITURE_TYPES[type][0];
    case "person": return SCENE_PERSON_TYPES[type][0];
    case "device": return deviceName(type);
    default: return "";
  }
}

function typeDisplayLabel(kind, type) {
  const role = typeLabel(kind, type);
  const translation = roleLabels.get(role);
  return translation ? localize(role, translation) : uiLabel(role);
}

function itemDisplayName(item) {
  const index = /^scene-example-(\d+)$/.exec(item.id);
  const example = index && SCENE_EXAMPLE_NAMES[Number(index[1]) - 1];
  return example && item.name === example[0] ? localize(item.name, example[1]) : item.name;
}

function layoutDisplayName(layout) {
  if (!layout || (layout.id === "example" && layout.name === "배치 예시 1")) return localize("배치 예시 1", "Example layout 1");
  return layout.name;
}

function itemRoleLabel(item) {
  if (item.kind === "person" && item.type === "other" && item.customRole) return item.customRole;
  return typeDisplayLabel(item.kind, item.type);
}

function personIcon(type) {
  const role = SCENE_PERSON_TYPES[type] || SCENE_PERSON_TYPES.other;
  const icon = el("span", {class: "scene-person-avatar scene-person-" + type, data: {sceneRole: type}, attrs: {"aria-hidden": "true"}});
  icon.style.setProperty("--scene-avatar-background", role[2]);
  icon.style.setProperty("--scene-avatar-color", role[3]);
  icon.style.setProperty("--scene-avatar-hair", role[4]);
  icon.append(el("span", {class: "scene-person-face"}), el("span", {class: "scene-person-badge", text: role[1]}));
  return icon;
}

function furnitureIcon(type, withSymbol = true) {
  const icon = el("span", {class: "scene-furniture-icon", data: {sceneFurniture: type}, attrs: {"aria-hidden": "true"}}, el("span", {class: "scene-furniture-shape"}));
  if (withSymbol) icon.append(el("span", {class: "scene-furniture-symbol", text: SCENE_FURNITURE_TYPES[type]?.[3]}));
  return icon;
}

const selectedItem = () => editor.items.find(item => item.id === editor.selectedId) || null;

function setGeometry(element, item) {
  element.style.left = (item.x / SCENE_DIMENSIONS.width * 100) + "%";
  element.style.top = (item.y / SCENE_DIMENSIONS.height * 100) + "%";
  element.style.width = (item.w / SCENE_DIMENSIONS.width * 100) + "%";
  element.style.height = (item.h / SCENE_DIMENSIONS.height * 100) + "%";
}

const setStatus = text => { $("scene-editor-status").textContent = text; };

function scheduleOverlay() {
  if (overlayFrame) return;
  overlayFrame = window.requestAnimationFrame(() => { overlayFrame = 0; renderReplayOverlay(); });
}

function syncObject(button, item) {
  const role = itemRoleLabel(item);
  const name = itemDisplayName(item);
  const title = name === role ? role : name + " · " + role;
  button.dataset.sceneAngle = String(item.angle);
  button.setAttribute("aria-label", title);
  button.title = title;
  button.querySelector(".scene-room-name, .scene-object-label").textContent = name;
  setGeometry(button, item);
}

function renderObject(item) {
  const button = el("button", {type: "button", class: "scene-object scene-object-" + item.kind, data: {sceneId: item.id, sceneKind: item.kind, sceneType: item.type},
    attrs: {"aria-pressed": String(item.id === editor.selectedId)}});
  if (item.kind === "room") {
    button.append(el("span", {class: "scene-room-name"}));
  } else {
    if (item.kind === "furniture") button.append(furnitureIcon(item.type, false));
    if (item.kind === "person") button.append(personIcon(item.type));
    if (item.kind === "device") button.append(el("span", {class: "scene-device-art"}, deviceArt(item.type)));
    button.append(el("span", {class: "scene-object-label"}));
  }
  if (sceneResizable(item)) button.append(el("span", {class: "scene-resize-handle", data: {sceneResize: ""}, attrs: {"aria-hidden": "true"}}));
  syncObject(button, item);
  return button;
}

function setInspectorRow(id, rowId, show) {
  const input = $(id);
  const row = $(rowId) || input.closest("label") || input;
  row.hidden = !show;
  input.hidden = !show;
}

function renderInspector() {
  const item = selectedItem();
  $("scene-object-editor").hidden = !item;
  $("scene-object-empty").hidden = Boolean(item);
  for (const button of document.querySelectorAll("[data-scene-add-kind][data-scene-add-type]")) {
    button.disabled = editor.locked || editor.items.length >= SCENE_ITEM_LIMIT;
  }
  $("scene-undo").disabled = editor.locked || !editor.history.length;
  for (const id of ["scene-clear", "scene-import", "scene-save", "scene-export"]) $(id).disabled = editor.locked;
  if (!item) return;
  const customRole = item.kind === "person" && item.type === "other";
  const device = item.kind === "device";
  setInspectorRow("scene-item-custom-role", "scene-item-custom-role-row", customRole);
  setInspectorRow("scene-item-identifier", "scene-item-identifier-row", device);
  $("scene-item-duplicate-binding").hidden = !item.requiresIdentifier;
  $("scene-item-name").value = itemDisplayName(item);
  $("scene-item-custom-role").value = item.customRole || "";
  $("scene-item-identifier").value = item.identifier || "";
  $("scene-item-width").value = String(item.w);
  $("scene-item-height").value = String(item.h);
  $("scene-item-width").readOnly = !sceneResizable(item);
  $("scene-item-height").readOnly = !sceneResizable(item);
  $("scene-item-rotate").hidden = item.kind !== "furniture";
  $("scene-item-duplicate").disabled = editor.locked || editor.items.length >= SCENE_ITEM_LIMIT;
  for (const id of ["scene-item-name", "scene-item-custom-role", "scene-item-identifier", "scene-item-width", "scene-item-height", "scene-item-rotate", "scene-item-delete"]) {
    $(id).disabled = editor.locked;
  }
}

const itemButton = id => [...$("scene-objects").querySelectorAll("button[data-scene-id]")].find(button => button.dataset.sceneId === id);

function renderEditor(focusId = null) {
  const order = {room: 0, furniture: 1, device: 2, person: 3};
  const items = [...editor.items].sort((a, b) => order[a.kind] - order[b.kind]);
  const layer = document.createDocumentFragment();
  for (const item of items) layer.append(renderObject(item));
  $("scene-objects").replaceChildren(layer);
  renderInspector();
  if (focusId) itemButton(focusId)?.focus({preventScroll: true});
  renderReplayOverlay();
}

function setLocked(locked) {
  if (editor.locked === Boolean(locked)) return;
  if (drag) endDrag(null, true);
  editor.locked = Boolean(locked);
  $("scene-board").toggleAttribute("data-scene-locked", editor.locked);
  renderInspector();
}

function selectItem(id) {
  if (id && !editor.items.some(item => item.id === id)) return;
  editor.selectedId = id;
  for (const element of $("scene-objects").querySelectorAll("button[data-scene-id]")) element.setAttribute("aria-pressed", String(element.dataset.sceneId === id));
  renderInspector();
}

function pushHistory(snapshot = {items: editor.items, selectedId: editor.selectedId}) {
  editor.history.push(snapshot);
  if (editor.history.length > 30) editor.history.shift();
}

function commitItems(items, selectedId, message) {
  if (editor.locked) return;
  pushHistory();
  editor.items = items;
  editor.selectedId = selectedId;
  renderEditor();
  setStatus(message);
}

const replaceItem = item => editor.items.map(current => current.id === item.id ? item : current);

function patchItem(item, patch, message, focus = false) {
  if (editor.locked) return;
  if (Object.keys(patch).every(key => patch[key] === item[key])) { renderInspector(); return; }
  const updated = {...item, ...patch};
  pushHistory();
  editor.items = replaceItem(updated);
  const button = itemButton(item.id);
  if (button) syncObject(button, updated);
  selectItem(item.id);
  if (focus) button?.focus({preventScroll: true});
  renderReplayOverlay();
  setStatus(message);
}

function undo() {
  if (editor.locked) return;
  const previous = editor.history.pop();
  if (!previous) return;
  editor.items = previous.items;
  editor.selectedId = previous.selectedId;
  renderEditor();
  setStatus(localize("직전 배치 변경을 되돌렸습니다.", "Undid the last layout change."));
}

function newId() {
  const ids = new Set(editor.items.map(item => item.id));
  let id;
  do id = "scene-item-" + editor.nextId++; while (ids.has(id));
  return id;
}

function uniqueName(base, suffix = "") {
  const used = new Set(editor.items.map(item => item.name));
  const withSuffix = ending => base.slice(0, 80 - ending.length) + ending;
  let name = withSuffix(suffix);
  for (let index = 2; used.has(name); index++) name = withSuffix(suffix + " " + index);
  return name;
}

function visibleCenter() {
  const board = $("scene-board");
  const layer = $("scene-objects").getBoundingClientRect();
  const area = board.parentElement.getBoundingClientRect();
  if (!layer.width || !layer.height) return [SCENE_DIMENSIONS.width / 2, SCENE_DIMENSIONS.height / 2];
  const visibleStart = Math.max(layer.left, area.left);
  const visibleEnd = Math.min(layer.right, area.right);
  const x = ((visibleStart + visibleEnd) / 2 - layer.left) / layer.width * SCENE_DIMENSIONS.width;
  return [sceneClamp(x, 0, SCENE_DIMENSIONS.width), SCENE_DIMENSIONS.height * 0.46];
}

function addItem(kind, type, desiredName = "") {
  if (editor.locked || !sceneTypeAllowed(kind, type)) return;
  if (editor.items.length >= SCENE_ITEM_LIMIT) {
    setStatus(localize("한 배치에 항목을 120개까지 넣을 수 있습니다.", "A layout can contain up to 120 items."));
    return;
  }
  const [w, h] = sceneItemSize(kind, type);
  const [centerX, centerY] = visibleCenter();
  const shift = (editor.items.length % 5) * 19;
  const baseName = desiredName.trim().slice(0, 80) || typeDisplayLabel(kind, type);
  const item = {id: newId(), kind, type, name: uniqueName(baseName),
    x: Math.round(sceneClamp(centerX - w / 2 + shift, 0, SCENE_DIMENSIONS.width - w)),
    y: Math.round(sceneClamp(centerY - h / 2 + shift, 0, SCENE_DIMENSIONS.height - h)), w, h, angle: 0};
  commitItems([...editor.items, item], item.id, localize(itemDisplayName(item) + " 배치에 추가했습니다.", "Added " + itemDisplayName(item) + " to the layout."));
  return item;
}

function duplicateItem(item) {
  if (!item || editor.locked || editor.items.length >= SCENE_ITEM_LIMIT) return;
  const offset = (value, limit) => limit - value >= Math.min(24, value) ? Math.min(limit, value + 24) : Math.max(0, value - 24);
  const originalName = itemDisplayName(item);
  const copy = {...item, id: newId(), name: uniqueName(originalName, localize(" 복사본", " copy")),
    x: offset(item.x, SCENE_DIMENSIONS.width - item.w), y: offset(item.y, SCENE_DIMENSIONS.height - item.h)};
  if (copy.kind === "device") { delete copy.identifier; copy.requiresIdentifier = true; }
  commitItems([...editor.items, copy], copy.id, localize(originalName + " 항목을 복제했습니다.", "Duplicated “" + originalName + "”."));
}

function removeItem(item) {
  if (!item || editor.locked) return;
  commitItems(editor.items.filter(current => current.id !== item.id), null, localize(itemDisplayName(item) + " 항목을 삭제했습니다.", "Removed " + itemDisplayName(item) + "."));
}

function rotateItem(item) {
  if (!item || item.kind !== "furniture" || editor.locked) return;
  const w = item.h, h = item.w;
  if (w > SCENE_DIMENSIONS.width || h > SCENE_DIMENSIONS.height) {
    setStatus(localize("도면에 들어오도록 가구 크기를 줄인 뒤 회전해 주세요.", "Resize the item so it fits on the floor plan before rotating it."));
    return;
  }
  patchItem(item, {w, h, angle: (item.angle + 90) % 360,
    x: Math.round(sceneClamp(item.x + (item.w - w) / 2, 0, SCENE_DIMENSIONS.width - w)),
    y: Math.round(sceneClamp(item.y + (item.h - h) / 2, 0, SCENE_DIMENSIONS.height - h))},
    localize(itemDisplayName(item) + " 항목을 90도 회전했습니다.", "Rotated " + itemDisplayName(item) + " 90°."));
}

function updateDimensions(item) {
  if (!item || !sceneResizable(item) || editor.locked) return;
  const w = $("scene-item-width").valueAsNumber;
  const h = $("scene-item-height").valueAsNumber;
  const [minW, minH] = sceneMinimumSize(item.kind);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < minW || h < minH) {
    renderInspector();
    setStatus(localize("너비 " + minW + ", 높이 " + minH + " 이상의 크기를 입력해 주세요.", "Enter a width of at least " + minW + " and a height of at least " + minH + "."));
    return;
  }
  const boundedW = Math.min(SCENE_DIMENSIONS.width, Math.round(w));
  const boundedH = Math.min(SCENE_DIMENSIONS.height, Math.round(h));
  patchItem(item, {w: boundedW, h: boundedH, x: sceneClamp(item.x, 0, SCENE_DIMENSIONS.width - boundedW), y: sceneClamp(item.y, 0, SCENE_DIMENSIONS.height - boundedH)},
    localize(itemDisplayName(item) + " 항목 크기를 조정했습니다.", "Resized " + itemDisplayName(item) + "."));
}

/* ---- Drag ---- */
function scenePoint(event) {
  const layer = $("scene-objects").getBoundingClientRect();
  if (!layer.width || !layer.height) return null;
  return [(event.clientX - layer.left) / layer.width * SCENE_DIMENSIONS.width, (event.clientY - layer.top) / layer.height * SCENE_DIMENSIONS.height];
}

function beginDrag(event) {
  if (!event.isPrimary || event.button !== 0 || drag) return;
  const button = event.target.closest("button[data-scene-id]");
  if (!button || !$("scene-objects").contains(button)) return;
  const activeField = document.activeElement;
  if (activeField instanceof HTMLInputElement && $("scene-object-editor").contains(activeField)) activeField.blur();
  const original = editor.items.find(item => item.id === button.dataset.sceneId);
  if (!original) return;
  selectItem(original.id);
  if (editor.locked) return;
  const point = scenePoint(event);
  if (!point) return;
  drag = {pointerId: event.pointerId, original, button, point, snapshot: {items: editor.items, selectedId: editor.selectedId},
    resizing: Boolean(event.target.closest("[data-scene-resize]")), moved: false};
  button.setPointerCapture(event.pointerId);
}

function moveDrag(event) {
  if (!drag || drag.pointerId !== event.pointerId) return;
  const point = scenePoint(event);
  if (!point) return;
  const dx = Math.round(point[0] - drag.point[0]);
  const dy = Math.round(point[1] - drag.point[1]);
  if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
  drag.moved = true;
  const current = {...drag.original};
  if (drag.resizing) {
    const [minW, minH] = sceneMinimumSize(current.kind);
    current.w = sceneClamp(current.w + dx, minW, SCENE_DIMENSIONS.width - current.x);
    current.h = sceneClamp(current.h + dy, minH, SCENE_DIMENSIONS.height - current.y);
  } else {
    current.x = sceneClamp(current.x + dx, 0, SCENE_DIMENSIONS.width - current.w);
    current.y = sceneClamp(current.y + dy, 0, SCENE_DIMENSIONS.height - current.h);
  }
  editor.items = replaceItem(current);
  setGeometry(drag.button, current);
  scheduleOverlay();
}

function endDrag(event, canceled = false) {
  const active = drag;
  if (!active || (event && active.pointerId !== event.pointerId)) return;
  drag = null;
  if (active.button.hasPointerCapture(active.pointerId)) active.button.releasePointerCapture(active.pointerId);
  if (!active.moved) return;
  if (canceled) {
    editor.items = active.snapshot.items;
  } else {
    const current = selectedItem();
    if (current && ["x", "y", "w", "h"].some(key => current[key] !== active.original[key])) {
      pushHistory(active.snapshot);
      setStatus(active.resizing ? localize(itemDisplayName(current) + " 크기를 변경했습니다.", "Resized " + itemDisplayName(current) + ".") :
        localize(itemDisplayName(current) + " 위치를 변경했습니다.", "Moved " + itemDisplayName(current) + "."));
    }
  }
  renderEditor(active.original.id);
}

function moveWithKey(event) {
  const button = event.target.closest("button[data-scene-id]");
  if (!button || editor.locked) return;
  const item = editor.items.find(current => current.id === button.dataset.sceneId);
  if (!item) return;
  if (event.key === "Delete") {
    event.preventDefault();
    removeItem(item);
    $("scene-undo").focus();
    return;
  }
  const arrows = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
  const arrow = arrows[event.key];
  if (!arrow) return;
  event.preventDefault();
  const increment = event.shiftKey ? 1 : 10;
  patchItem(item, {x: sceneClamp(item.x + arrow[0] * increment, 0, SCENE_DIMENSIONS.width - item.w), y: sceneClamp(item.y + arrow[1] * increment, 0, SCENE_DIMENSIONS.height - item.h)},
    localize(itemDisplayName(item) + " 위치를 변경했습니다.", "Moved " + itemDisplayName(item) + "."), true);
}

/* ---- Layout catalog ---- */
const exampleCatalog = () => ({activeId: "example", layouts: [{id: "example", name: "배치 예시 1", items: buildSceneExample()}]});
const layoutRecord = (catalog, id) => catalog.layouts.find(layout => layout.id === id);

function readCatalog() {
  if (!layouts.storageKey) return null;
  try {
    const raw = localStorage.getItem(layouts.storageKey);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data?.version !== 1 || !Array.isArray(data.layouts) || !data.layouts.length) return null;
    const ids = new Set();
    const list = [];
    for (const stored of data.layouts) {
      if (!stored || typeof stored.id !== "string" || !/^[a-z0-9_-]{1,52}$/i.test(stored.id) || ids.has(stored.id) || !sceneLayoutName(stored.name)) continue;
      try {
        const items = decodeSceneLayout({format: SCENE_LAYOUT_FORMAT, version: 1, size: SCENE_DIMENSIONS, items: stored.items});
        ids.add(stored.id);
        list.push({id: stored.id, name: sceneLayoutName(stored.name), items});
      } catch { /* skip invalid entries */ }
    }
    return list.length ? {activeId: ids.has(data.activeId) ? data.activeId : list[0].id, layouts: list} : null;
  } catch {
    return null;
  }
}

function draftPending(layout) {
  const items = layout.id === layouts.activeId ? editor.items : layouts.drafts.get(layout.id)?.items;
  return Boolean(items && items !== layout.items && JSON.stringify(items) !== JSON.stringify(layout.items));
}

function renderLayoutPicker() {
  const active = layoutRecord(layouts.catalog, layouts.activeId);
  $("scene-layout-name").textContent = layoutDisplayName(active);
  const entries = document.createDocumentFragment();
  for (const layout of layouts.catalog.layouts) {
    const button = el("button", {type: "button", class: "scene-layout-option", data: {sceneLayoutId: layout.id}}, el("span", {text: layoutDisplayName(layout)}));
    if (layout.id === layouts.activeId) button.setAttribute("aria-current", "true");
    if (draftPending(layout)) button.append(el("small", {text: localize("저장 전", "Unsaved")}));
    entries.append(button);
  }
  $("scene-layout-list").replaceChildren(entries);
}

const storageNotice = (message, saved) => saved ? message : message + localize(" 브라우저 저장소를 사용할 수 없어 이 탭에만 남습니다.", " Browser storage is unavailable. Changes will remain in this tab.");

async function changeCatalog(change) {
  if (layouts.busy || editor.locked) return null;
  layouts.busy = true;
  try {
    const apply = () => {
      const latest = layouts.pending ? layouts.catalog : readCatalog() || layouts.catalog;
      const result = change(latest);
      let stored = false;
      try {
        if (layouts.storageKey) { localStorage.setItem(layouts.storageKey, JSON.stringify({version: 1, ...result.catalog})); stored = true; }
      } catch { /* storage full or blocked */ }
      layouts.pending = !stored;
      layouts.catalog = result.catalog;
      return {...result, stored};
    };
    const lock = layouts.storageKey;
    return lock && navigator.locks ? await navigator.locks.request(lock, apply) : apply();
  } finally {
    layouts.busy = false;
  }
}

function moveToLayout(id, message, forgetId) {
  pauseSceneReplay();
  if (layouts.activeId && layouts.activeId !== forgetId && layouts.activeId !== id) {
    const {items, selectedId, history} = editor;
    layouts.drafts.set(layouts.activeId, {items, selectedId, history});
  }
  if (forgetId) layouts.drafts.delete(forgetId);
  const record = layoutRecord(layouts.catalog, id);
  const draft = layouts.drafts.get(id);
  layouts.activeId = id;
  editor.items = draft?.items ?? record.items;
  editor.selectedId = draft?.selectedId ?? null;
  editor.history = draft?.history ?? [];
  $("scene-layout-picker").open = false;
  renderEditor();
  if (replay.started) renderReplayDetail(replay.steps[replay.index]);
  renderLayoutPicker();
  if (message) setStatus(message);
}

function dialogError(message = "") {
  const target = $("scene-layout-dialog-error");
  target.textContent = message;
  target.hidden = !message;
}

function openLayoutDialog(action) {
  if (layouts.busy || editor.locked) return;
  const record = layoutRecord(layouts.catalog, layouts.activeId);
  const dialog = $("scene-layout-dialog");
  const input = $("scene-layout-input");
  const deleting = action === "delete";
  layouts.dialog = {action, id: record?.id};
  $("scene-layout-picker").open = false;
  $("scene-layout-dialog-title").textContent = ({create: localize("새 배치 만들기", "Create layout"), rename: localize("배치 이름 변경", "Rename layout"), delete: localize("배치 삭제", "Delete layout")})[action];
  $("scene-layout-dialog-note").textContent = deleting ? localize("‘" + layoutDisplayName(record) + "’ 배치를 이 브라우저에서 삭제할까요?", "Delete “" + layoutDisplayName(record) + "” from this browser?") : "";
  $("scene-layout-dialog-note").hidden = !deleting;
  $("scene-layout-dialog-fields").hidden = deleting;
  input.required = !deleting;
  input.value = action === "rename" ? layoutDisplayName(record) : "";
  const apply = $("scene-layout-apply");
  apply.textContent = ({create: localize("만들기", "Create"), rename: localize("변경", "Rename"), delete: localize("삭제", "Delete")})[action];
  apply.classList.toggle("danger", deleting);
  apply.classList.toggle("accent", !deleting);
  dialogError();
  dialog.showModal();
  (deleting ? $("scene-layout-cancel") : input).focus();
  if (!deleting) input.select();
}

const nameExists = (list, name, exceptId) => list.some(layout => layout.id !== exceptId && layout.name.toLocaleLowerCase("ko") === name.toLocaleLowerCase("ko"));

function addToCatalog(catalog, name, items) {
  const id = "layout-" + crypto.randomUUID();
  return {id, catalog: {activeId: id, layouts: [...catalog.layouts, {id, name, items}]}};
}

async function submitLayoutDialog(event) {
  event.preventDefault();
  const dialog = layouts.dialog;
  if (!dialog || layouts.busy) return;
  const {action, id} = dialog;
  const name = sceneLayoutName($("scene-layout-input").value);
  if (action !== "delete" && !name) {
    dialogError(localize("1~60자의 배치 이름을 입력해 주세요.", "Enter a layout name from 1 to 60 characters."));
    return;
  }
  const apply = $("scene-layout-apply");
  apply.disabled = true;
  try {
    const result = await changeCatalog(catalog => {
      const current = layoutRecord(catalog, id);
      if (action !== "create" && !current) throw new Error(localize("이 배치가 다른 창에서 삭제되었습니다.", "This layout was deleted in another window."));
      if (action !== "delete" && nameExists(catalog.layouts, name, action === "rename" ? id : null)) {
        throw new Error(localize("같은 이름의 배치가 이미 있습니다.", "A layout with this name already exists."));
      }
      if (action === "create") return addToCatalog(catalog, name, []);
      if (action === "rename") return {id, catalog: {activeId: id, layouts: catalog.layouts.map(layout => layout.id === id ? {...layout, name} : layout)}};
      const remaining = catalog.layouts.filter(layout => layout.id !== id);
      const replacement = remaining.length ? {activeId: remaining[0].id, layouts: remaining} : exampleCatalog();
      return {id: replacement.activeId, catalog: replacement};
    });
    if (!result) return;
    const message = storageNotice(({create: localize("빈 배치를 만들었습니다.", "Created a blank layout."), rename: localize("배치 이름을 변경했습니다.", "Renamed the layout."), delete: localize("배치를 삭제했습니다.", "Deleted the layout.")})[action], result.stored);
    if (action === "rename") { renderLayoutPicker(); setStatus(message); }
    else moveToLayout(result.id, message, action === "delete" ? id : null);
    $("scene-layout-dialog").close();
  } catch (error) {
    dialogError(error.message || localize("배치를 변경하지 못했습니다.", "Could not update the layout."));
  } finally {
    apply.disabled = false;
  }
}

async function switchLayout(id) {
  if (id === layouts.activeId) { closeLayoutPicker(true); return; }
  try {
    const result = await changeCatalog(catalog => {
      if (!layoutRecord(catalog, id)) throw new Error(localize("이 배치가 다른 창에서 삭제되었습니다.", "This layout was deleted in another window."));
      return {id, catalog: {...catalog, activeId: id}};
    });
    if (result) {
      moveToLayout(id);
      const layout = layoutRecord(result.catalog, id);
      setStatus(localize("‘" + layoutDisplayName(layout) + "’ 배치로 이동했습니다.", "Opened “" + layoutDisplayName(layout) + "”.") +
        (draftPending(layout) ? localize(" 이 탭에 남겨 둔 저장 전 변경을 불러왔습니다.", " Restored the unsaved changes from this tab.") : ""));
      closeLayoutPicker(true);
    }
  } catch (error) {
    setStatus(error.message || localize("배치로 이동하지 못했습니다.", "Could not open the layout."));
  }
}

async function saveLayout() {
  const id = layouts.activeId;
  const items = editor.items;
  try {
    const result = await changeCatalog(catalog => {
      const layout = layoutRecord(catalog, id);
      if (!layout) throw new Error(localize("이 배치가 다른 창에서 삭제되었습니다. 배치 파일을 내려받아 보관할 수 있습니다.", "This layout was deleted in another window. You can still export the layout file."));
      return {catalog: {activeId: id, layouts: catalog.layouts.map(entry => entry.id === id ? {...entry, items} : entry)}};
    });
    if (!result) return;
    renderLayoutPicker();
    const name = layoutDisplayName(layoutRecord(result.catalog, id));
    setStatus(storageNotice(localize("‘" + name + "’ 배치를 저장했습니다.", "Saved “" + name + "”."), result.stored));
  } catch (error) {
    setStatus(error.message || localize("배치를 저장하지 못했습니다.", "Could not save the layout."));
  }
}

async function registerImported(items, suggestedName) {
  const base = sceneLayoutName(suggestedName) || localize("불러온 배치", "Imported layout");
  const result = await changeCatalog(catalog => {
    let name = base;
    for (let index = 2; nameExists(catalog.layouts, name); index++) {
      const suffix = " (" + index + ")";
      name = base.slice(0, SCENE_LAYOUT_NAME_LIMIT - suffix.length) + suffix;
    }
    return addToCatalog(catalog, name, items);
  });
  if (result) moveToLayout(result.id, storageNotice(localize("현장 배치를 불러왔습니다. 항목 " + items.length + "개", "Imported the scene layout (" + items.length.toLocaleString(uiLocale()) + (items.length === 1 ? " item)." : " items).")), result.stored));
}

function exportLayout() {
  const name = layoutRecord(layouts.catalog, layouts.activeId).name;
  const data = JSON.stringify({format: SCENE_LAYOUT_FORMAT, version: 1, name, size: SCENE_DIMENSIONS, items: editor.items}, null, 2);
  downloadBlob(new Blob([data], {type: "application/json;charset=utf-8"}), "ThinQ_ON_" + name.replace(/[<>:"/\\|?*]/g, "_") + ".json");
  setStatus(localize("현장 배치 파일을 저장했습니다.", "Exported the scene layout file."));
}

async function importLayout(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file || editor.locked) return;
  if (file.size > 256 * 1024) {
    setStatus(localize("256KB 이하의 현장 배치 JSON을 선택해 주세요.", "Select a scene layout JSON file of 256 KB or less."));
    return;
  }
  try {
    const contents = JSON.parse(await file.text());
    const items = decodeSceneLayout(contents);
    const filename = file.name.replace(/\.json$/i, "").replace(/^ThinQ_ON_/i, "").replace(/_/g, " ");
    await registerImported(items, sceneLayoutName(contents.name) || filename);
  } catch {
    setStatus(localize("ThinQ ON에서 저장한 현장 배치 JSON인지 확인해 주세요.", "Select a scene layout JSON file exported from ThinQ ON."));
  }
}

function closeLayoutPicker(restoreFocus = false) {
  const picker = $("scene-layout-picker");
  picker.open = false;
  if (restoreFocus) picker.querySelector("summary").focus();
}

/* ---- Replay ---- */
function updateDeviceChoices(steps) {
  const select = $("scene-replay-device");
  const selected = select.value;
  const devices = new Set();
  for (const step of steps) for (const device of sceneStepDevices(step)) if (device && device !== "unknown") devices.add(device);
  select.replaceChildren(new Option(localize("모든 기기", "All devices"), ""));
  for (const device of [...devices].sort((a, b) => deviceName(a).localeCompare(deviceName(b), uiLocale()))) select.append(new Option(deviceName(device), device));
  if (devices.has(selected)) select.value = selected;
}

function updateIdentifierChoices() {
  const identifiers = new Map();
  for (const record of state.analysis.communications) if (record.identifier && record.device !== "unknown") identifiers.set(record.identifier, deviceName(record.device));
  for (const step of replay.sourceSteps) if (step.kind === "observation" && step.mapEvidence?.identifier) identifiers.set(step.mapEvidence.identifier, deviceName(step.mapEvidence.device));
  const options = document.createDocumentFragment();
  for (const [identifier, device] of [...identifiers].slice(0, 400)) options.append(new Option(device, identifier));
  $("scene-device-identifiers").replaceChildren(options);
}

function scopedSteps() {
  const kind = $("scene-replay-kind").value;
  return replay.sourceSteps.filter(step => inAnalysisDay(step.ts) && (!kind || (kind === "direction" ? isDirectedSceneStep(step) : step.kind === kind)));
}

export function refreshSceneReplay() {
  pauseSceneReplay(false);
  const current = replay.started ? replay.steps[replay.index]?.id : null;
  if (replay.version !== state.analysis.version) {
    replay.version = state.analysis.version;
    replay.sourceSteps = buildSceneReplay(state.analysis.executions, state.analysis.communications, state.analysis.observations, deviceName);
    updateIdentifierChoices();
  }
  const scoped = scopedSteps();
  updateDeviceChoices(scoped);
  const device = $("scene-replay-device").value;
  replay.steps = scoped.filter(step => !device || sceneStepDevices(step).includes(device));
  replay.directionCount = replay.steps.reduce((count, step) => count + Number(isDirectedSceneStep(step)), 0);
  replay.traceIndex = buildSceneTraceIndex(replay.steps);
  const retained = current ? replay.steps.findIndex(step => step.id === current) : -1;
  replay.started = Boolean(current && replay.steps.length);
  replay.index = Math.max(0, retained);
  renderPlayback();
}

const cueLabel = role => ({origin: localize("로그 출처", "Log source"), target: localize("제어 대상", "Control target"), observed: localize("관측 기기", "Observed device")})[role];

function mapRoute(step) {
  const hasRoute = isDirectedSceneStep(step);
  const source = matchSceneDevice(editor.items, step.from);
  const target = matchSceneDevice(editor.items, step.to);
  return {hasRoute, source, target, typeMatch: Boolean(source && target && (!source.identifier || !target.identifier)), marked: hasRoute ? null : matchSceneDevice(editor.items, step.mapEvidence)};
}

function renderReplayOverlay() {
  const links = $("scene-links");
  links.replaceChildren();
  const markers = new Map();
  for (const marker of $("scene-objects").querySelectorAll('[data-scene-kind="device"]')) {
    delete marker.dataset.sceneReplay;
    marker.querySelector(".scene-device-signal")?.remove();
    markers.set(marker.dataset.sceneId, marker);
  }
  const step = replay.started ? replay.steps[replay.index] : null;
  if (!step) return;
  const {source, target, marked, typeMatch} = mapRoute(step);
  const signals = new Map();
  if (marked) { const {role} = step.mapEvidence; signals.set(marked.id, [role, cueLabel(role)]); }
  if (source) signals.set(source.id, ["from", localize("송신", "Sent")]);
  if (target) signals.set(target.id, ["to", localize("수신", "Received")]);
  for (const [id, [role, label]] of signals) {
    const marker = markers.get(id);
    if (!marker) continue;
    marker.dataset.sceneReplay = role;
    marker.append(el("span", {class: "scene-device-signal", text: label, attrs: {"aria-hidden": "true"}}));
  }
  if (!source || !target || source.id === target.id) return;
  const x = source.x + source.w / 2;
  const y = source.y + source.h / 2;
  const dx = target.x + target.w / 2 - x;
  const dy = target.y + target.h / 2 - y;
  const distance = Math.hypot(dx, dy);
  if (distance < 3) return;
  const sourceGap = Math.min(distance * 0.30, 38);
  const targetGap = Math.min(distance * 0.33, 60);
  const link = el("span", {class: "scene-link", data: {match: typeMatch ? "type" : "identifier"}});
  link.style.left = ((x + dx * sourceGap / distance) / SCENE_DIMENSIONS.width * 100) + "%";
  link.style.top = ((y + dy * sourceGap / distance) / SCENE_DIMENSIONS.height * 100) + "%";
  link.style.width = ((distance - sourceGap - targetGap) / SCENE_DIMENSIONS.width * 100) + "%";
  link.style.transform = "translateY(-50%) rotate(" + Math.atan2(dy, dx) + "rad)";
  links.append(link);
}

function logLabel(value) {
  return uiLabel(value);
}

function describeStep(step) {
  const primary = step.evidence[0];
  const message = (primary.event.message || primary.event.raw || "").slice(0, 4096);
  const {protocol, stage, from, to} = step;
  const base = {label: logLabel(step.statusLabel || primary.label), observation: "", quote: "", quoteLabel: "", authority: "related", action: ""};
  if (step.kind === "observation") return {...base, authority: "state", action: logLabel(step.title)};
  const asr = step.method === "voice" && /\bASR Result\s*[:=]\s*(.+)$/i.exec(message);
  if (asr) {
    const text = asr[1].replace(/\s+(?:request[_ -]?id|req[_ -]?id|request[_ -]?uuid|correlation[_ -]?id|trace[_ -]?id|session[_ -]?id)\s*[:=][\s\S]*$/i, "");
    return {...base, label: localize("허브 음성 인식", "Hub speech recognition"), authority: "voice", quoteLabel: localize("인식 문장", "Recognized speech"),
      quote: text.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "").replace(/\\x1b\[[0-?]*[ -/]*[@-~]/gi, "").trim(),
      observation: localize("허브의 음성 인식 결과에 이 문장이 기록됐습니다.", "The hub logged this speech recognition result.")};
  }
  if (step.method === "voice" && primary.reply) {
    return {...base, label: localize("허브 응답 문구", "Hub reply text"), authority: "voice", quoteLabel: localize("응답 문구", "Reply text"), quote: primary.reply,
      observation: localize("허브 로그에 응답 문구가 기록됐습니다. 재생 요청과 기기 상태는 각각의 원문에서 확인할 수 있습니다.", "The hub logged this reply. See the corresponding source lines for the playback request and device state.")};
  }
  if (step.method === "voice" && primary.label === "허브 응답 재생 로그") {
    return {...base, label: localize("허브 응답 재생", "Hub reply playback"), authority: "voice", observation: localize("허브 음성 응답 재생 기록입니다.", "The log records playback of the hub’s spoken reply.")};
  }
  if (from && to) {
    const labels = [logLabel(from.label), logLabel(to.label)].join(" → ");
    const privacy = protocol === "lan" && /"105"\s*:\s*(true|false)\b/.exec(message);
    const action = privacy && stage === "reported" ? (privacy[1] === "true" ? localize("프라이버시 모드 켜짐", "Privacy mode on") : localize("프라이버시 모드 꺼짐", "Privacy mode off")) : "";
    const label = stage === "reported" ? localize("기기 상태 수신", "Device status received") : stage === "received" ? localize("통신 수신", "Traffic received") : localize("통신 송신", "Traffic sent");
    const observation = protocol === "lan" && stage === "reported" ? localize("ThinQ 앱 로그에 홈카메라의 로컬 상태 보고가 기록됐습니다.", "The ThinQ app logged a local status report from the home camera.")
      : protocol === "thread" ? localize("Thread 로그에 IPv6 출발지·목적지가 기록됐습니다.", "The Thread log records the IPv6 source and destination.")
      : protocol === "matter" ? localize("Matter 세션 로그에 보안 메시지 방향이 기록됐습니다.", "The Matter session log records the direction of a secure message.")
      : protocol === "zigbee" ? localize("허브의 Zigbee RX 프레임과 송신 노드가 기록됐습니다.", "The hub logged the Zigbee RX frame and its sender node.")
      : protocol === "websocket" ? (from.device === "hub"
        ? localize("허브 전송 로그와 앱 수신 로그에서 메시지 ID·기기 ID·상태값이 일치합니다.", "The message ID, device ID, and status match between the hub’s send log and the app’s receive log.")
        : localize("앱의 로컬 WebSocket에서 상태 메시지 수신이 기록됐습니다.", "The app logged a status message received over a local WebSocket."))
      : localize("ThinQ 앱 로그에 기기로 보낸 LAN 제어가 기록됐습니다.", "The ThinQ app logged a LAN control message sent to the device.");
    return {...base, label, authority: "route", action, observation, route: labels};
  }
  if (protocol) {
    if (stage === "endpoint") return {...base, label: localize("통신 주소 쌍", "Communication address pair"), authority: "address", observation: localize("로컬·원격 주소가 기록됐습니다. 패킷별 송수신 방향은 미확인입니다.", "The log records local and remote addresses. The direction of individual packets is unknown.")};
    if (stage === "discovery" || stage === "lease") return {...base, authority: "address", observation: stage === "lease" ? localize("기기에 할당된 주소 기록입니다.", "The log records an address assigned to the device.") : localize("기기나 서비스 주소를 확인한 기록입니다.", "The log records a device or service address.")};
    if (protocol === "matter" && (stage === "session" || primary.label === "세션 수립 결과")) {
      return {...base, label: localize("Matter 세션 수립", "Matter session established"), authority: "response", observation: localize("Matter 로그에 보안 세션 수립 결과가 기록됐습니다.", "The Matter log records the secure session establishment result.")};
    }
    return {...base, observation: localize("현재 줄은 통신 상황을 보여주는 관련 근거입니다.", "This line provides context for the communication record.")};
  }
  if (primary.label === "자동화 실행 로그") return {...base, label: localize("자동화 실행", "Automation run"), authority: "request", observation: localize("자동화가 시작된 기록입니다. 개별 기기 동작은 연결된 실행 원문에서 확인할 수 있습니다.", "The log records the automation start. See the linked execution logs for individual device actions.")};
  if (primary.label === "기기 본체 조작 로그") return {...base, label: localize("기기 본체 조작", "Physical device control"), authority: "request", observation: localize("기기 본체의 조작이 로그에 기록됐습니다.", "The log records an action performed on the device itself.")};
  if (stage === "request") return {...base, label: localize("제어 요청", "Control request"), authority: "request", action: primary.label === "같은 설정값의 LAN 발행 경로" ? "" : logLabel(step.title), observation: localize("기기 동작을 요청하거나 처리기로 전달한 기록입니다.", "The log records a device action requested or sent to the handler.")};
  if (stage === "state") return {...base, label: localize("기기 상태 보고", "Device status report"), authority: "state", observation: localize("기기가 보고한 상태를 확인할 수 있습니다.", "This line records the status reported by the device.")};
  if (primary.label === "제어 실패 응답") return {...base, label: localize("제어 실패 응답", "Control failure response"), authority: "response", observation: localize("제어 요청에 대한 실패 또는 거부가 이 줄에 기록됐습니다.", "This line records a failed or rejected control request.")};
  if (stage === "response") return {...base, label: localize("처리 응답", "Processing response"), authority: "response", observation: localize("제어 처리 단계에서 남은 응답입니다. 기기 상태는 상태 보고 원문에서 확인할 수 있습니다.", "This is a response from control processing. See the source status report for the final device state.")};
  if (stage === "intent") return {...base, label: localize("제어 의도", "Control intent"), authority: "voice", observation: localize("허브가 해석한 제어 의도입니다.", "This is the control intent interpreted by the hub.")};
  return base;
}

function renderRoute(step, route, destination) {
  if (route.hasRoute) {
    const pair = el("div", {class: "scene-route-pair"});
    for (const [tone, label, endpoint] of [["from", localize("송신", "Sent"), step.from], ["to", localize("수신", "Received"), step.to]]) {
      if (tone === "to") pair.append(el("span", {class: "scene-route-arrow", text: "→", attrs: {"aria-hidden": "true"}}));
      const card = el("div", {class: "scene-route-end", data: {tone}}, el("small", {text: label}), el("strong", {text: logLabel(endpoint.label)}));
      if (endpoint.address) card.append(el("small", {text: endpoint.address}));
      if (!endpoint.device && endpoint.identifier) card.append(el("small", {text: endpoint.identifier}));
      pair.append(card);
    }
    destination.append(pair);
    if (!route.source || !route.target) {
      const note = step.from.device && step.to.device ? localize("도면에 양쪽 기기를 배치하면 연결선이 표시됩니다.", "Place both devices on the floor plan to show the route.") :
        localize("송수신 방향 확인 · 도면에 연결할 상대 기기 미식별", "Direction confirmed · peer device unidentified");
      destination.append(el("p", {class: "scene-route-coverage", text: note}));
    } else {
      const match = route.typeMatch ? localize("기기 유형 기준", "matched by device type") : localize("식별자 일치", "matched by identifier");
      destination.append(el("p", {class: "scene-route-coverage", text: localize("도면 연결 · ", "Floor-plan route · ") + match + " · " + itemDisplayName(route.source) + " → " + itemDisplayName(route.target)}));
    }
  } else {
    if (step.addressPair) destination.append(el("p", {class: "scene-route-coverage", text: localize("기록된 주소 · ", "Logged addresses · ") + step.addressPair.join(" / ")}));
    if (route.marked) destination.append(el("p", {class: "scene-route-coverage", text: cueLabel(step.mapEvidence.role) + " · " + itemDisplayName(route.marked)}));
  }
}

function renderTrace(step, detail) {
  const related = el("section", {class: "scene-related"}, el("h4", {text: localize("같은 처리 흐름", "Related log lines")}));
  const rows = sceneLinkedSteps(step, replay.traceIndex);
  related.append(el("p", {text: rows.length < 2 ? localize("현재 범위에서 이 줄과 연결된 추가 로그가 없습니다.", "No other lines are linked to this line within the current filters.") :
    localize("같은 실행 또는 통신 기록에 연결된 로그입니다.", "These lines belong to the same execution or communication record.")}));
  const list = el("ol", {class: "scene-flow-list", id: "scene-flow-list"});
  for (const entry of rows) {
    const selected = entry.step.id === step.id;
    const button = el("button", {type: "button", data: {sceneFlowIndex: String(entry.index)}, title: formatDateTime(entry.step.ts) + " · " + logLabel(entry.relation)});
    if (selected) button.setAttribute("aria-current", "step");
    const description = describeStep(entry.step);
    const label = description.action || description.route || logLabel(entry.step.label);
    button.append(el("time", {text: formatTime(entry.step.ts), attrs: {datetime: isoString(entry.step.ts)}}),
      el("span", {class: "scene-flow-text"}, el("b", {text: label || description.label}), el("small", {text: (selected ? localize("현재 원문 · ", "Current line · ") : "") + description.label})));
    list.append(el("li", {}, button));
  }
  related.append(list);
  detail.append(related);
}

function renderReplayDetail(step) {
  const detail = $("scene-replay-detail");
  const clock = $("scene-time");
  const selected = document.activeElement?.closest("[data-scene-flow-index]");
  const restoreFocus = selected && detail.contains(selected) ? selected.dataset.sceneFlowIndex : null;
  detail.replaceChildren();
  clock.textContent = step ? formatDateTime(step.ts) : localize("재생 대기", "Ready to replay");
  if (!step) {
    clock.removeAttribute("datetime");
    detail.append(el("p", {class: "minor", text: localize("시뮬레이션을 시작하거나 도면 위 시간순 목록에서 로그를 선택하세요.", "Start the simulation or select a log entry from the list above the floor plan.")}));
    return;
  }
  clock.dateTime = isoString(step.ts);
  const description = describeStep(step);
  const active = el("article", {class: "scene-primary"});
  active.append(el("div", {class: "scene-primary-header"}, el("span", {class: "scene-primary-stage", text: description.label}),
    el("span", {class: "scene-primary-kind", text: step.protocol ? protocolName(step.protocol) : step.kind === "observation" ? localize("직접 관측", "Direct observation") : step.method ? executionMethodName(step.method) : localize("실행 기록", "Execution record")})));
  const title = step.kind === "execution" && step.mapEvidence?.role === "origin" ? logLabel(step.label) : description.action || logLabel(step.title);
  active.append(el("strong", {class: "scene-replay-title", text: title}));
  if (description.observation) active.append(el("p", {class: "scene-replay-label", text: description.observation}));
  if (description.quote) active.append(el("blockquote", {}, el("small", {text: description.quoteLabel}), document.createTextNode(description.quote)));
  renderRoute(step, mapRoute(step), active);
  if (step.identitySource) active.append(el("p", {class: "scene-route-coverage", text: localize("기기 식별 근거 · ", "Device identification evidence · ") + uiLabel(step.identitySource)}));
  if (step.protocol === "websocket" && step.directionEvidence?.length) {
    const subject = step.monitoringSubject ? localize("상태 대상 · ", "Status subject · ") + uiLabel(step.monitoringSubject) + " / " : "";
    active.append(el("p", {class: "scene-route-coverage", text: subject + localize("앱 처리 · 미지원으로 건너뜀", "App handling · skipped as unsupported")}));
    const send = step.directionEvidence.find(item => item.label === "허브의 동일 기기 상태 전달 호출");
    const difference = send ? send.event.ts - step.ts : 0;
    if (difference > 0) active.append(el("p", {class: "scene-route-coverage", text: localize("기기별 기록 시각 차이 · 앱 수신 로그가 허브 전송 호출 로그보다 " + difference + "ms 앞섭니다.", "Device clock difference · the app logged receipt " + difference + " ms before the hub logged its send call.")}));
  }
  const original = step.evidence[0].event;
  const timeBasis = original.timeEvidence || original.timeAssumption;
  if (timeBasis) active.append(el("p", {class: "scene-route-coverage", text: localize("시각 기준 · ", "Timestamp basis · ") + (original.timeEvidence ? uiLabel(timeBasis) : displayTimeAssumption(timeBasis))}));
  const source = displaySource(original);
  active.append(el("span", {class: "scene-source", text: source.path + " · " + lineLabel(original)}));
  active.append(el("pre", {id: "scene-primary-raw", text: displayRaw(String(original.raw ?? original.message)), tabIndex: 0, attrs: {"aria-label": localize("현재 로그 원문", "Current source log line")}}));
  detail.append(active);
  renderTrace(step, detail);
  if (step.directionEvidence?.length) {
    const proof = el("details", {class: "scene-related-more"}, el("summary", {text: localize("송수신 식별 근거 (" + step.directionEvidence.length + "줄)", "Evidence for message direction (" + step.directionEvidence.length + ")")}));
    appendEvidence(proof, step.directionEvidence, "simulation-direction");
    detail.append(proof);
  }
  const bound = new Set(step.directionEvidence?.map(({event}) => event));
  const more = step.evidence.slice(1).filter(({event}) => !bound.has(event) && event.ts <= step.ts && inAnalysisDay(event.ts));
  if (more.length) {
    const disclosure = el("details", {class: "scene-related-more"}, el("summary", {text: localize("이 시점까지의 다른 근거 줄 (" + more.length + ")", "Other evidence up to this point (" + more.length + ")")}));
    appendEvidence(disclosure, more, "simulation");
    detail.append(disclosure);
  }
  if (restoreFocus !== null) detail.querySelector('[data-scene-flow-index="' + restoreFocus + '"]')?.focus({preventScroll: true});
}

function renderTransport() {
  const total = replay.steps.length;
  const index = replay.index;
  const atEnd = replay.started && index === total - 1;
  const label = replay.playing ? localize("일시 정지", "Pause") : replay.started ? localize("처음부터 재생", "Replay from start") : localize("시뮬레이션 시작", "Start simulation");
  $("simulation-pane").classList.toggle("scene-is-playing", replay.playing);
  $("scene-start").disabled = !total;
  $("scene-start").textContent = label;
  const toggle = $("scene-play-toggle");
  toggle.disabled = !total;
  toggle.textContent = replay.playing ? "Ⅱ" : "▶";
  toggle.title = label;
  toggle.setAttribute("aria-label", label);
  $("scene-prev").disabled = !total || index === 0;
  $("scene-next").disabled = !total || atEnd;
  const range = $("scene-range");
  range.disabled = total < 2;
  range.max = String(Math.max(0, total - 1));
  range.value = String(index);
  range.setAttribute("aria-valuetext", total ? (index + 1) + " / " + total : localize("로그 없음", "No logs"));
  $("scene-play-position").textContent = total ? (replay.started ? index + 1 : 0) + " / " + total : "";
}

function renderStepList() {
  const steps = $("scene-steps");
  const currentButton = document.activeElement?.closest("[data-scene-step-index]");
  const restoreIndex = steps.contains(currentButton) ? currentButton.dataset.sceneStepIndex : null;
  const first = Math.max(0, Math.min(replay.index - 2, replay.steps.length - 6));
  const rows = document.createDocumentFragment();
  for (const [offset, step] of replay.steps.slice(first, first + 6).entries()) {
    const index = first + offset;
    const button = el("button", {type: "button", data: {sceneStepIndex: String(index)}, title: formatDateTime(step.ts) + " · " + logLabel(step.label || step.title)});
    const current = replay.started && index === replay.index;
    if (current) button.setAttribute("aria-current", "step");
    button.append(el("span", {class: "scene-step-time", text: formatTime(step.ts)}), el("strong", {class: "scene-step-title", text: describeStep(step).label}));
    if (current) button.append(el("span", {class: "scene-step-current", text: localize("현재", "Current")}));
    rows.append(el("li", {}, button));
  }
  steps.replaceChildren(rows);
  if (restoreIndex !== null) steps.querySelector('[data-scene-step-index="' + restoreIndex + '"]')?.focus({preventScroll: true});
}

function renderPlayback() {
  const total = replay.steps.length;
  $("scene-replay-count").textContent = total ? localize("재생 이벤트 " + total.toLocaleString(uiLocale()) + "건 · 송수신 확인 " + replay.directionCount.toLocaleString(uiLocale()) + "건 · KST",
    total.toLocaleString(uiLocale()) + (total === 1 ? " replay event" : " replay events") + " · " + replay.directionCount.toLocaleString(uiLocale()) + " with confirmed direction · KST") :
    state.sources.length ? localize("선택한 날짜와 필터에 해당하는 로그가 없습니다.", "No logs match the selected dates and filters.") : localize("로그 파일을 가져오면 재생할 기록이 표시됩니다.", "Import log files to see events to replay.");
  $("simulation-pane").classList.toggle("scene-is-replay", replay.started);
  $("scene-return-edit").hidden = !replay.started;
  $("scene-objects").inert = replay.started;
  setLocked(replay.started);
  renderTransport();
  renderStepList();
  renderReplayDetail(replay.started ? replay.steps[replay.index] : null);
  renderReplayOverlay();
}

export function pauseSceneReplay(update = true) {
  clearTimeout(replay.timer);
  replay.timer = 0;
  replay.playing = false;
  if (update) renderTransport();
}

function scheduleReplay() {
  clearTimeout(replay.timer);
  const current = replay.steps[replay.index];
  const next = replay.steps[replay.index + 1];
  if (!next) { pauseSceneReplay(); return; }
  const speed = Number($("scene-speed").value);
  const delay = Math.min(2400, Math.max(750, next.ts - current.ts));
  replay.timer = setTimeout(() => {
    if (!replay.playing || router.current !== "simulation") return;
    replay.index++;
    renderPlayback();
    scheduleReplay();
  }, delay / speed);
}

function togglePlayback() {
  if (!replay.steps.length) return;
  if (replay.playing) { pauseSceneReplay(); return; }
  const entering = !replay.started;
  replay.index = 0;
  replay.started = true;
  replay.playing = replay.steps.length > 1;
  renderPlayback();
  if (entering && window.matchMedia("(min-width:801px)").matches) {
    const map = $("scene-map");
    map.focus({preventScroll: true});
    map.scrollIntoView({block: "start"});
  }
  if (replay.playing) scheduleReplay();
}

function seek(index) {
  if (!replay.steps.length || !Number.isInteger(index)) return;
  pauseSceneReplay(false);
  replay.started = true;
  replay.index = Math.max(0, Math.min(index, replay.steps.length - 1));
  renderPlayback();
}

/* ---- Bindings ---- */
function bindLayoutPicker() {
  layouts.storageKey = "thinq-scene-layouts:v1";
  layouts.catalog = readCatalog() || exampleCatalog();
  layouts.activeId = layouts.catalog.activeId;
  editor.items = layoutRecord(layouts.catalog, layouts.activeId).items;
  const picker = $("scene-layout-picker");
  const dialog = $("scene-layout-dialog");
  picker.addEventListener("toggle", () => { if (picker.open) renderLayoutPicker(); if (picker.open && replay.playing) pauseSceneReplay(); });
  picker.addEventListener("keydown", event => { if (event.key === "Escape" && picker.open) { event.preventDefault(); closeLayoutPicker(true); } });
  document.addEventListener("click", event => { if (picker.open && !picker.contains(event.target)) closeLayoutPicker(); });
  $("scene-layout-list").addEventListener("click", event => {
    const button = event.target.closest("[data-scene-layout-id]");
    if (button) void switchLayout(button.dataset.sceneLayoutId);
  });
  for (const action of ["create", "rename", "delete"]) $("scene-layout-" + action).addEventListener("click", () => openLayoutDialog(action));
  $("scene-layout-form").addEventListener("submit", submitLayoutDialog);
  $("scene-layout-cancel").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => { layouts.dialog = null; picker.querySelector("summary").focus(); });
  renderLayoutPicker();
}

function bindEditor() {
  bindLayoutPicker();
  const canvas = $("scene-objects");
  canvas.addEventListener("pointerdown", beginDrag);
  canvas.addEventListener("pointermove", moveDrag);
  canvas.addEventListener("pointerup", event => endDrag(event));
  for (const type of ["pointercancel", "lostpointercapture"]) canvas.addEventListener(type, event => endDrag(event, true));
  canvas.addEventListener("keydown", moveWithKey);
  $("scene-board").addEventListener("click", event => {
    const button = event.target.closest("button[data-scene-id]");
    selectItem(button?.dataset.sceneId || null);
  });
  for (const button of document.querySelectorAll("[data-scene-add-kind][data-scene-add-type]")) {
    button.addEventListener("click", () => addItem(button.dataset.sceneAddKind, button.dataset.sceneAddType, button.dataset.sceneAddName || ""));
  }
  $("scene-undo").addEventListener("click", undo);
  $("scene-clear").addEventListener("click", () => { if (editor.items.length) commitItems([], null, localize("빈 현장 배치로 바꿨습니다.", "Cleared the floor plan.")); });
  $("scene-save").addEventListener("click", saveLayout);
  $("scene-export").addEventListener("click", exportLayout);
  $("scene-import").addEventListener("change", importLayout);
  $("scene-item-delete").addEventListener("click", () => { removeItem(selectedItem()); if (!$("scene-undo").disabled) $("scene-undo").focus(); });
  $("scene-item-rotate").addEventListener("click", () => rotateItem(selectedItem()));
  $("scene-item-duplicate").addEventListener("click", () => duplicateItem(selectedItem()));
  for (const id of ["scene-item-width", "scene-item-height"]) $(id).addEventListener("change", () => updateDimensions(selectedItem()));
  for (const [id, key, limit] of [["scene-item-name", "name", 80], ["scene-item-custom-role", "customRole", 50], ["scene-item-identifier", "identifier", 160]]) {
    $(id).addEventListener("change", event => {
      const item = selectedItem();
      if (!item || editor.locked) return;
      const value = event.target.value.trim().slice(0, limit);
      patchItem(item, {[key]: key === "name" ? value && value !== itemDisplayName(item) ? value : item.name : value},
        localize(itemDisplayName(item) + " 항목 정보를 수정했습니다.", "Updated " + itemDisplayName(item) + "."));
    });
  }
  renderEditor();
}

function bindReplay() {
  for (const icon of $("simulation-pane").querySelectorAll("[data-scene-icon]")) {
    const {sceneAddKind: kind, sceneAddType: type} = icon.parentElement.dataset;
    icon.setAttribute("aria-hidden", "true");
    icon.append(kind === "device" ? deviceArt(type) : kind === "person" ? personIcon(type) : furnitureIcon(type, false));
  }
  for (const id of ["scene-start", "scene-play-toggle"]) $(id).addEventListener("click", togglePlayback);
  $("scene-return-edit").addEventListener("click", () => {
    pauseSceneReplay(false);
    replay.started = false;
    replay.index = 0;
    renderPlayback();
    $("scene-start").focus({preventScroll: true});
  });
  const detail = $("scene-replay-detail");
  for (const type of ["pointerdown", "focusin"]) {
    detail.addEventListener(type, event => { if (replay.playing && event.target.closest(".scene-primary,.scene-related-more")) pauseSceneReplay(); });
  }
  detail.addEventListener("click", event => {
    const button = event.target.closest("[data-scene-flow-index]");
    if (button) seek(Number(button.dataset.sceneFlowIndex));
  });
  $("scene-prev").addEventListener("click", () => seek(replay.index - 1));
  $("scene-next").addEventListener("click", () => seek(replay.started ? replay.index + 1 : 0));
  $("scene-range").addEventListener("input", event => seek(Number(event.target.value)));
  $("scene-steps").addEventListener("click", event => {
    const button = event.target.closest("[data-scene-step-index]");
    if (button) seek(Number(button.dataset.sceneStepIndex));
  });
  for (const id of ["scene-replay-kind", "scene-replay-device"]) $(id).addEventListener("change", refreshSceneReplay);
  $("scene-speed").addEventListener("change", () => { if (replay.playing) scheduleReplay(); });
}

function restoreLocale() {
  const openEvidence = Array.from($("scene-replay-detail").querySelectorAll("details"), details => details.open);
  renderEditor();
  renderLayoutPicker();
  if (router.current === "simulation") {
    updateDeviceChoices(scopedSteps());
    updateIdentifierChoices();
    renderPlayback();
    $("scene-replay-detail").querySelectorAll("details").forEach((details, index) => { if (openEvidence[index]) details.open = true; });
  }
}

export function bindScene() {
  if (editor.initialized) return;
  editor.initialized = true;
  bindReplay();
  bindEditor();
  on("analysis", () => { if (router.current === "simulation") refreshSceneReplay(); });
  on("filter", () => { if (router.current === "simulation") refreshSceneReplay(); });
  on("busy", busy => { $("simulation-pane").inert = busy; if (busy) pauseSceneReplay(); });
  onLanguageChange(restoreLocale);
}

export function activateScene() {
  refreshSceneReplay();
}

export function deactivateScene() {
  pauseSceneReplay();
}
