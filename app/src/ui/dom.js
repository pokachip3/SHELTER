/* Small DOM and formatting helpers shared by the views. */
import {DEVICE_BY_KEY, DEVICES} from "../engine/index.js";
import {localize, uiLabel, uiLocale} from "../i18n.js";

export const $ = id => document.getElementById(id);

/** el("div", {class:"x", text:"..", attrs:{...}, data:{...}, on:{click}}, ...children) */
export function el(tag, props, ...children) {
  const element = document.createElement(tag);
  if (props && typeof props === "object" && !(props instanceof Node)) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null) continue;
      if (key === "class") {
        element.className = value;
      } else if (key === "text") {
        element.textContent = value;
      } else if (key === "html") {
        element.innerHTML = value;
      } else if (key === "attrs") {
        for (const [name, attr] of Object.entries(value)) {
          if (attr != null) element.setAttribute(name, attr);
        }
      } else if (key === "data") {
        for (const [name, data] of Object.entries(value)) {
          if (data != null) element.dataset[name] = data;
        }
      } else if (key === "on") {
        for (const [name, handler] of Object.entries(value)) element.addEventListener(name, handler);
      } else if (key === "style") {
        for (const [name, style] of Object.entries(value)) element.style.setProperty(name, style);
      } else {
        element[key] = value;
      }
    }
  } else if (props !== undefined) {
    children.unshift(props);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    element.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return element;
}

export const node = (tag, text, className) => el(tag, {text, class: className});

const dateOptions = {timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"};
const timeOptions = {timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", fractionalSecondDigits: 3};
export const dateFmt = new Intl.DateTimeFormat("sv-SE", dateOptions);
export const timeFmt = new Intl.DateTimeFormat("en-GB", timeOptions);
const numberFormatters = {"ko-KR": new Intl.NumberFormat("ko-KR"), "en-US": new Intl.NumberFormat("en-US")};

export const displayCount = n => numberFormatters[uiLocale()].format(n);
export const formatDate = ts => dateFmt.format(ts);
export const formatTime = ts => timeFmt.format(ts);
export const formatDateTime = ts => dateFmt.format(ts) + " " + timeFmt.format(ts) + " KST";
export const isoString = ts => new Date(ts).toISOString();

const DAY_MS = 86_400_000;
const KST_MS = 9 * 3_600_000;
export const dayLabel = day => dateFmt.format(day * DAY_MS - KST_MS);

/** Escape control characters so raw log lines render visibly. */
export function displayRaw(value) {
  return String(value ?? "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ch => "\\x" + ch.charCodeAt(0).toString(16).padStart(2, "0"));
}

export function displayedText(e) {
  const s = String(e.message ?? "").replace(/\u001b\[[0-9;]*m/g, "").replace(/\s+/gu, " ").trim() || e.service || "";
  return s.length > 420 ? s.slice(0, 416) + " …" : s;
}

export function lineLabel(e) {
  const multiple = e.endLine > e.line;
  const number = multiple ? e.line + "–" + e.endLine : String(e.line);
  return localize(number + "행", (multiple ? "lines " : "line ") + number);
}

export function deviceName(key) {
  const device = DEVICE_BY_KEY.get(key);
  if (device) return uiLabel(device.label);
  if (key === "light") return localize("조명", "Lighting");
  if (key === "music") return localize("허브 스피커", "Hub speaker");
  return localize("기기 미확인", "Unknown device");
}

/** Device avatar (sprite art). Unknown keys render a neutral placeholder. */
export function deviceArt(key) {
  const safeKey = DEVICE_BY_KEY.has(key) ? key : key === "music" ? "hub" : "unknown";
  const frame = el("span", {class: "device-avatar device-" + safeKey, attrs: {"aria-hidden": "true"}});
  const photo = el("span", {class: "device-photo", data: {device: safeKey}, text: safeKey === "unknown" ? "···" : undefined});
  frame.append(photo);
  return frame;
}

export const firstDevice = mask => DEVICES.find(d => d.bit & mask)?.key || null;
export const mentionedNames = mask => DEVICES.filter(d => d.bit & mask).map(d => uiLabel(d.label)).join(" · ");

/** Replace <select> options keeping the selection when still available. Returns the effective value. */
export function setSelectOptions(select, items, selected, emptyLabel) {
  const first = el("option", {text: emptyLabel, value: ""});
  select.replaceChildren(first);
  const fragment = document.createDocumentFragment();
  for (const [value, label] of items) fragment.append(el("option", {text: label, value: String(value)}));
  select.append(fragment);
  select.value = selected;
  if (select.selectedIndex < 0) select.value = "";
  return select.value;
}

export function showDialog(dialog, focusTarget) {
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
  focusTarget?.focus();
}

export function hideDialog(dialog) {
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = el("a", {href: url, download: filename});
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const tick = () => new Promise(resolve => setTimeout(resolve, 0));

export function scrollIntoViewSoft(element, block = "start") {
  element.scrollIntoView({behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block});
}
