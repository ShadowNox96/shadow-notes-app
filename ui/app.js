"use strict";
const { invoke } = window.__TAURI__.core;
const $ = (s) => document.querySelector(s);
const ed = $("#editor");

// ---------- estado ----------
let tree = [];
let folder = localStorage.getItem("folder") || ""; // "" = todas las notas
let note = null; // ruta relativa de la nota abierta
let dirty = false;
let saveTimer = null;
let query = "";
let hits = [];
const expanded = new Set(JSON.parse(localStorage.getItem("expanded") || "[]"));

const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ICON_FOLDER = '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
const ICON_TWIST = '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>';
const EYE = '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.5 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.8 9.8 0 0 0 4.2-.9"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
const MASK = "••••••••";

// ---------- utilidades de árbol ----------
function findNode(path, nodes = tree) {
  for (const n of nodes) {
    if (n.path === path) return n;
    if (n.is_folder) {
      const r = findNode(path, n.children);
      if (r) return r;
    }
  }
  return null;
}
function notesIn(nodes, recursive) {
  let out = [];
  for (const n of nodes) {
    if (!n.is_folder) out.push(n);
    else if (recursive) out = out.concat(notesIn(n.children, true));
  }
  return out;
}
const countNotes = (nodes) => notesIn(nodes, true).length;
const parentOf = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

function fmtDate(sec) {
  const d = new Date(sec * 1000);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString("es", { day: "2-digit", month: "2-digit", year: "2-digit" });
}
const fmtLong = (sec) => new Date(sec * 1000).toLocaleString("es", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

// ---------- diálogo, menú, aviso ----------
function ask(message, { input = null, fields = null, ok = "Aceptar" } = {}) {
  return new Promise((resolve) => {
    const dlg = $("#dialog");
    const ins = [$("#dialog-input"), $("#dialog-input2")];
    const specs = fields || (input !== null ? [{ value: input }] : []);
    $("#dialog-msg").textContent = message;
    $("#dialog-ok").textContent = ok;
    ins.forEach((el, i) => {
      el.hidden = !specs[i];
      el.value = specs[i]?.value ?? "";
      el.placeholder = specs[i]?.placeholder ?? "";
    });
    dlg.returnValue = "";
    dlg.addEventListener(
      "close",
      () => {
        if (dlg.returnValue !== "ok") return resolve(null);
        if (fields) return resolve(specs.map((_, i) => ins[i].value.trim()));
        resolve(input === null ? true : ins[0].value.trim());
      },
      { once: true }
    );
    dlg.showModal();
    if (specs.length) { const f = ins[specs.findIndex((x) => !x.value) < 0 ? 0 : specs.findIndex((x) => !x.value)]; f.focus(); f.select(); }
  });
}

function showMenu(x, y, items) {
  const m = $("#menu");
  m.innerHTML = "";
  for (const it of items) {
    const b = document.createElement("button");
    b.textContent = it.label;
    if (it.danger) b.className = "danger";
    b.onclick = () => { hideMenu(); it.run(); };
    m.appendChild(b);
  }
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 6) + "px";
  m.style.top = Math.min(y, innerHeight - r.height - 6) + "px";
}
const hideMenu = () => ($("#menu").hidden = true);
document.addEventListener("mousedown", (e) => { if (!e.target.closest("#menu")) hideMenu(); });
document.addEventListener("scroll", hideMenu, true);

let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3500);
}
window.addEventListener("unhandledrejection", (e) => toast(String(e.reason)));

// ---------- render: carpetas ----------
function renderFolders() {
  const box = $("#folders");
  box.innerHTML = "";
  const row = (path, name, count, depth, hasKids) => {
    const d = document.createElement("div");
    d.className = "folder" + (path === folder ? " sel" : "");
    d.style.paddingLeft = 8 + depth * 14 + "px";
    const open = expanded.has(path);
    d.innerHTML =
      `<span class="twist ${open ? "open" : ""}">${hasKids ? ICON_TWIST : ""}</span>` +
      ICON_FOLDER +
      `<span class="name">${esc(name)}</span><span class="count">${count}</span>`;
    d.onclick = (e) => {
      if (e.target.closest(".twist") && hasKids) {
        open ? expanded.delete(path) : expanded.add(path);
        localStorage.setItem("expanded", JSON.stringify([...expanded]));
        renderFolders();
        return;
      }
      selectFolder(path);
    };
    d.oncontextmenu = (e) => { e.preventDefault(); folderMenu(e, path, name); };
    box.appendChild(d);
  };
  row("", "Todas las notas", countNotes(tree), 0, false);
  const walk = (nodes, depth) => {
    for (const n of nodes) {
      if (!n.is_folder) continue;
      const kids = n.children.some((c) => c.is_folder);
      row(n.path, n.name, countNotes(n.children), depth, kids);
      if (kids && expanded.has(n.path)) walk(n.children, depth + 1);
    }
  };
  walk(tree, 0);
}

function folderMenu(e, path, name) {
  const items = [{ label: "Nueva carpeta aquí", run: () => newFolder(path) }];
  if (path) {
    items.push({ label: "Nueva nota aquí", run: () => { folder = path; newNote(); } });
    items.push({ label: "Renombrar…", run: () => renameFolder(path, name) });
    items.push({ label: "Eliminar", danger: true, run: () => deleteFolder(path, name) });
  }
  showMenu(e.clientX, e.clientY, items);
}

// ---------- render: lista de notas ----------
function mark(text, q) {
  if (!q) return esc(text);
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  let out = "", last = 0, m;
  while ((m = re.exec(text))) {
    out += esc(text.slice(last, m.index)) + "<mark>" + esc(m[0]) + "</mark>";
    last = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
  }
  return out + esc(text.slice(last));
}

function renderList() {
  const box = $("#notes");
  const title = $("#list-title");
  box.innerHTML = "";
  if (query) {
    title.textContent = `Resultados (${hits.length})`;
    if (!hits.length) box.innerHTML = '<div class="none">Sin resultados</div>';
    for (const h of hits) {
      const d = document.createElement("div");
      d.className = "note hit" + (h.path === note ? " sel" : "");
      d.innerHTML =
        `<div class="t">${mark(h.title, query)}</div>` +
        `<div class="m"><b>${fmtDate(h.modified)}</b>${mark(h.snippet, query)}</div>` +
        `<div class="f">${esc(parentOf(h.path) || "Notas")}</div>`;
      d.onclick = () => selectNote(h.path);
      box.appendChild(d);
    }
    return;
  }
  const sub = folder ? findNode(folder) : null;
  if (folder && !sub) folder = "";
  title.textContent = folder ? sub.name : "Todas las notas";
  const list = (folder ? notesIn(sub.children, false) : notesIn(tree, true)).sort((a, b) => b.modified - a.modified);
  if (!list.length) box.innerHTML = '<div class="none">Sin notas</div>';
  for (const n of list) {
    const d = document.createElement("div");
    d.className = "note" + (n.path === note ? " sel" : "");
    d.innerHTML =
      `<div class="t">${esc(n.title)}</div>` +
      `<div class="m"><b>${fmtDate(n.modified)}</b>${esc(n.preview)}</div>` +
      (folder ? "" : `<div class="f">${esc(parentOf(n.path) || "Notas")}</div>`);
    d.onclick = () => selectNote(n.path);
    d.oncontextmenu = (e) => {
      e.preventDefault();
      showMenu(e.clientX, e.clientY, [{ label: "Eliminar", danger: true, run: () => deleteNote(n.path) }]);
    };
    box.appendChild(d);
  }
}

async function refresh() {
  tree = await invoke("list_tree");
  renderFolders();
  renderList();
  if (note) {
    const n = findNode(note);
    if (n) $("#date").textContent = fmtLong(n.modified);
  }
}

function selectFolder(path) {
  folder = path;
  localStorage.setItem("folder", folder);
  clearSearch();
  renderFolders();
  renderList();
  document.body.classList.remove("show-sidebar");
}

// ---------- contraseñas {{...}} ----------
const PW_RE = /\{\{([^{}\n]+)\}\}/;

function makePw(val) {
  const s = document.createElement("span");
  s.className = "pw";
  s.contentEditable = "false";
  s.dataset.pw = val;
  s.innerHTML = `<span class="pwv">${MASK}</span><button class="eye" type="button" tabindex="-1" title="Mostrar / ocultar">${EYE}</button>`;
  return s;
}

/** Convierte la primera aparición de {{x}} dentro de un nodo de texto. Devuelve el span o null. */
function convertTextNode(tn) {
  const m = PW_RE.exec(tn.data);
  if (!m) return null;
  const mid = tn.splitText(m.index);
  const rest = mid.splitText(m[0].length);
  const span = makePw(m[1]);
  mid.replaceWith(span);
  if (rest.data === "") rest.data = "​"; // ancla para el cursor tras el span
  return span;
}

function convertAll(root) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (w.nextNode()) nodes.push(w.currentNode);
  for (let tn of nodes) {
    if (tn.parentElement.closest(".pw")) continue;
    let span;
    while (tn && (span = convertTextNode(tn))) tn = span.nextSibling;
  }
}

function caretTo(node, offset) {
  const r = document.createRange();
  r.setStart(node, offset);
  r.collapse(true);
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
}

ed.addEventListener("click", (e) => {
  const eye = e.target.closest(".eye");
  if (!eye) return;
  const span = eye.closest(".pw");
  const shown = span.classList.toggle("shown");
  span.querySelector(".pwv").textContent = shown ? span.dataset.pw : MASK;
  eye.innerHTML = shown ? EYE_OFF : EYE;
});
ed.addEventListener("mousedown", (e) => { if (e.target.closest(".eye")) e.preventDefault(); });

// doble clic en una contraseña: volver a texto {{...}} para editarla
ed.addEventListener("dblclick", (e) => {
  const v = e.target.closest(".pwv");
  if (!v) return;
  const span = v.closest(".pw");
  const t = document.createTextNode("{{" + span.dataset.pw + "}}");
  span.replaceWith(t);
  caretTo(t, t.data.length - 2);
  scheduleSave();
});

// ---------- enlaces ----------
const URL_AT_END = /(?:https?:\/\/|www\.)[^\s]+$/i;

/** Normaliza lo que escribió la persona a una URL permitida, o null. */
function normUrl(u) {
  u = (u || "").trim();
  if (/^(https?:\/\/|mailto:)\S+$/i.test(u)) return u;
  if (/^www\.\S+$/i.test(u) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(u)) return /@/.test(u) && !/\//.test(u) ? "mailto:" + u : "https://" + u;
  return null;
}

function makeLink(url, text) {
  const a = document.createElement("a");
  a.href = url;
  a.title = url;
  a.textContent = text || url;
  return a;
}

/** Convierte en enlace la URL que termina en `end` dentro de un nodo de texto. */
function autolinkBefore(node, end) {
  if (node.parentElement.closest("a, .pw")) return null;
  const m = URL_AT_END.exec(node.data.slice(0, end));
  if (!m) return null;
  const word = m[0].replace(/[.,;:!?)\]]+$/, "");
  const url = normUrl(word);
  if (!url || word.length < 6) return null;
  const mid = node.splitText(m.index);
  const rest = mid.splitText(word.length);
  mid.replaceWith(makeLink(url, word));
  return { rest, wordEnd: m.index + word.length };
}

function lastText(el) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let last = null;
  while (w.nextNode()) last = w.currentNode;
  return last;
}

/** Al teclear espacio o Enter justo después de una URL, la vuelve enlace. */
function autolinkAtCaret(e) {
  const s = getSelection();
  if (!s.rangeCount || !ed.contains(s.anchorNode)) return false;
  const node = s.anchorNode;
  if ((e.inputType === "insertText") && (e.data === " " || e.data === "\u00a0") && node.nodeType === 3) {
    const off = s.anchorOffset;
    const r = autolinkBefore(node, off - 1);
    if (!r) return false;
    caretTo(r.rest, Math.max(0, off - r.wordEnd));
    return true;
  }
  if (e.inputType === "insertParagraph") {
    let blk = node;
    while (blk && blk.parentNode !== ed) blk = blk.parentNode;
    const prev = blk?.previousSibling;
    const tn = prev && (prev.nodeType === 3 ? prev : lastText(prev));
    if (tn) autolinkBefore(tn, tn.data.length);
  }
  return false;
}

/** Diálogo para crear o editar un enlace (nombre + dirección). */
async function linkDialog(existing) {
  const s = getSelection();
  const saved = s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
  const selected = !existing && saved && !saved.collapsed ? saved.toString() : "";
  const res = await ask(existing ? "Editar enlace" : "Agregar enlace", {
    fields: [
      { value: existing ? existing.textContent : selected, placeholder: "Nombre (opcional)" },
      { value: existing ? existing.getAttribute("href") : "", placeholder: "https://…" },
    ],
    ok: existing ? "Guardar" : "Agregar",
  });
  if (!res) return;
  const url = normUrl(res[1]);
  if (!url) { toast("Dirección no válida (usa http, https o mailto)"); return; }
  if (existing) {
    existing.href = url;
    existing.title = url;
    existing.textContent = res[0] || url;
  } else {
    ed.focus();
    if (saved) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(saved); }
    document.execCommand("insertHTML", false, makeLink(url, res[0] || url).outerHTML + "&nbsp;");
  }
  scheduleSave();
}

const linkAtCaret = () => {
  const n = getSelection().anchorNode;
  return n && ed.contains(n) ? (n.nodeType === 3 ? n.parentElement : n).closest("a") : null;
};

ed.addEventListener("click", (e) => {
  const a = e.target.closest("a");
  if (!a || !ed.contains(a)) return;
  e.preventDefault();
  invoke("open_url", { url: a.href });
});
ed.addEventListener("contextmenu", (e) => {
  const a = e.target.closest("a");
  if (!a) return;
  e.preventDefault();
  showMenu(e.clientX, e.clientY, [
    { label: "Abrir enlace", run: () => invoke("open_url", { url: a.href }) },
    { label: "Editar enlace…", run: () => linkDialog(a) },
    { label: "Copiar enlace", run: () => navigator.clipboard.writeText(a.href) },
    { label: "Quitar enlace", run: () => { a.replaceWith(...a.childNodes); scheduleSave(); } },
  ]);
});

// ---------- tareas y tablas ----------
const caretEl = () => {
  const n = getSelection().anchorNode;
  return n && ed.contains(n) ? (n.nodeType === 3 ? n.parentElement : n) : null;
};

function toggleTodo() {
  ed.focus();
  const ul = caretEl()?.closest("ul");
  if (ul?.classList.contains("todo")) document.execCommand("insertUnorderedList"); // quitar la lista
  else if (ul) ul.classList.add("todo"); // viñetas -> tareas
  else {
    document.execCommand("insertUnorderedList");
    caretEl()?.closest("ul")?.classList.add("todo");
  }
  scheduleSave();
  formatState();
}

// clic en la casilla (el hueco a la izquierda del texto) marca / desmarca
ed.addEventListener("click", (e) => {
  const li = e.target;
  if (li.tagName !== "LI" || !li.parentElement.classList.contains("todo") || e.offsetX > 26) return;
  e.preventDefault();
  li.toggleAttribute("data-done");
  scheduleSave();
});

function focusCell(td) {
  const r = document.createRange();
  r.selectNodeContents(td);
  r.collapse(true);
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
}
const newCell = () => { const td = document.createElement("td"); td.innerHTML = "<br>"; return td; };

function insertTable(rows = 3, cols = 3) {
  ed.focus();
  const id = "t" + Date.now();
  const row = "<tr>" + "<td><br></td>".repeat(cols) + "</tr>";
  document.execCommand("insertHTML", false, `<table id="${id}"><tbody>${row.repeat(rows)}</tbody></table><div><br></div>`);
  const t = ed.querySelector("#" + id);
  if (t) { t.removeAttribute("id"); focusCell(t.rows[0].cells[0]); }
  scheduleSave();
}

/** Operaciones sobre la tabla donde está el cursor (las usan la barra y el menú). */
function tableOps(td) {
  const table = td.closest("table");
  const tr = td.parentElement;
  const ci = td.cellIndex;
  const newRow = () => { const n = tr.cloneNode(false); [...tr.cells].forEach(() => n.appendChild(newCell())); return n; };
  const addCol = (after) => {
    [...table.rows].forEach((r) => r.cells[Math.min(ci, r.cells.length - 1)][after ? "after" : "before"](newCell()));
    focusCell(tr.cells[after ? ci + 1 : ci]);
  };
  const delTable = () => {
    const next = table.nextElementSibling || table.previousElementSibling;
    table.remove();
    if (next) focusCell(next); else ed.focus();
  };
  return {
    rowAbove: () => { const n = newRow(); tr.before(n); focusCell(n.cells[ci]); },
    rowBelow: () => { const n = newRow(); tr.after(n); focusCell(n.cells[ci]); },
    colLeft: () => addCol(false),
    colRight: () => addCol(true),
    delRow: () => {
      if (table.rows.length === 1) return delTable();
      const near = table.rows[tr.rowIndex + 1] || table.rows[tr.rowIndex - 1];
      tr.remove();
      focusCell(near.cells[Math.min(ci, near.cells.length - 1)]);
    },
    delCol: () => {
      if (tr.cells.length === 1) return delTable();
      [...table.rows].forEach((r) => r.cells[Math.min(ci, r.cells.length - 1)]?.remove());
      focusCell(tr.cells[Math.min(ci, tr.cells.length - 1)]);
    },
    delTable,
  };
}

function updateTableBar() {
  $("#table-bar").hidden = !caretEl()?.closest("td");
}
const tbar = $("#table-bar");
tbar.addEventListener("mousedown", (e) => e.preventDefault()); // no perder el cursor de la celda
tbar.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  const td = caretEl()?.closest("td");
  if (!b || !td) return;
  tableOps(td)[b.dataset.t]();
  scheduleSave();
  updateTableBar();
});

function tableMenu(e, td) {
  const ops = tableOps(td);
  const act = (k) => () => { ops[k](); scheduleSave(); updateTableBar(); };
  showMenu(e.clientX, e.clientY, [
    { label: "Agregar fila arriba", run: act("rowAbove") },
    { label: "Agregar fila abajo", run: act("rowBelow") },
    { label: "Agregar columna a la izquierda", run: act("colLeft") },
    { label: "Agregar columna a la derecha", run: act("colRight") },
    { label: "Eliminar fila", danger: true, run: act("delRow") },
    { label: "Eliminar columna", danger: true, run: act("delCol") },
    { label: "Eliminar tabla", danger: true, run: act("delTable") },
  ]);
}
ed.addEventListener("contextmenu", (e) => {
  if (e.defaultPrevented) return; // ya lo atendió el menú de enlaces
  const td = e.target.closest("td");
  if (!td || !ed.contains(td)) return;
  e.preventDefault();
  tableMenu(e, td);
});

// Tab / Shift+Tab se mueven entre celdas; Tab en la última celda agrega una fila
ed.addEventListener("keydown", (e) => {
  if (e.key !== "Tab" || e.metaKey || e.ctrlKey || e.altKey) return;
  const td = caretEl()?.closest("td");
  if (!td) return;
  e.preventDefault();
  const cells = [...td.closest("table").querySelectorAll("td")];
  let i = cells.indexOf(td) + (e.shiftKey ? -1 : 1);
  if (i < 0) return;
  if (i >= cells.length) {
    const tr = td.parentElement.cloneNode(false);
    [...td.parentElement.cells].forEach(() => tr.appendChild(newCell()));
    td.closest("tbody, table").lastElementChild.after(tr);
    i = cells.length;
    focusCell(tr.cells[0]);
    scheduleSave();
    return;
  }
  focusCell(cells[i]);
});

// ---------- imágenes y pegado ----------
function insertImage(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = async () => {
      try {
        const url = fr.result;
        const ext = (file.type.split("/")[1] || "png").replace("jpeg", "jpg").replace(/\W.*/, "");
        const name = await invoke("save_image", { data: url.split(",")[1], ext });
        document.execCommand("insertHTML", false, `<img data-asset="${name}" src="${url}"><br>`);
        scheduleSave();
        resolve();
      } catch (err) { reject(err); }
    };
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
}

ed.addEventListener("paste", async (e) => {
  e.preventDefault(); // siempre texto plano: la tipografía es una sola
  const cd = e.clipboardData;
  const text = cd.getData("text/plain");
  const url = text && !/\s/.test(text.trim()) ? normUrl(text) : null;
  if (url && /^(https?:|www\.|mailto:)/i.test(text.trim())) {
    const sel = getSelection();
    if (sel.rangeCount && !sel.getRangeAt(0).collapsed) document.execCommand("createLink", false, url);
    else document.execCommand("insertHTML", false, makeLink(url, text.trim()).outerHTML + "&nbsp;");
    scheduleSave();
    return;
  }
  if (text) { document.execCommand("insertText", false, text); return; }
  const item = [...cd.items].find((i) => i.type.startsWith("image/"));
  if (item) await insertImage(item.getAsFile());
});
ed.addEventListener("dragover", (e) => e.preventDefault());
ed.addEventListener("drop", async (e) => {
  const f = [...(e.dataTransfer?.files || [])].filter((x) => x.type.startsWith("image/"));
  if (!f.length) return;
  e.preventDefault();
  for (const file of f) await insertImage(file);
});

// ---------- guardado ----------
const isEmpty = () => ed.textContent.replace(/​/g, "").trim() === "" && !ed.querySelector("img,.pw");

function serialize() {
  if (isEmpty()) return "";
  const c = ed.cloneNode(true);
  c.querySelectorAll(".pw").forEach((p) => p.replaceWith(document.createTextNode("{{" + p.dataset.pw + "}}")));
  c.querySelectorAll("img[data-asset]").forEach((i) => i.removeAttribute("src"));
  return c.innerHTML.replace(/​/g, "");
}

function scheduleSave() {
  if (!note) return;
  dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 600); // autoguardado
}

async function flush() {
  clearTimeout(saveTimer);
  if (!dirty || !note) return;
  dirty = false;
  await invoke("write_note", { path: note, content: serialize() });
  await refresh();
}

/** Sale de la nota actual: guarda, o la descarta si quedó vacía (como Apple Notes). */
async function leave() {
  clearTimeout(saveTimer);
  if (!note) return;
  if (isEmpty()) await invoke("delete_entry", { path: note });
  else if (dirty) await invoke("write_note", { path: note, content: serialize() });
  dirty = false;
  note = null;
}

// ---------- notas ----------
function setEditor(html) {
  ed.innerHTML = html;
  convertAll(ed);
  ed.querySelectorAll("img[data-asset]").forEach(async (img) => {
    try { img.src = await invoke("read_image", { name: img.dataset.asset }); } catch { img.alt = "imagen no encontrada"; }
  });
}

async function selectNote(path) {
  if (path === note) { document.body.classList.add("show-editor"); return; }
  await leave();
  note = path;
  setEditor(await invoke("read_note", { path }));
  document.body.classList.remove("no-note");
  document.body.classList.add("show-editor");
  await refresh();
}

async function newNote() {
  await leave();
  const path = await invoke("create_note", { parent: folder });
  note = path;
  ed.innerHTML = "";
  dirty = false;
  clearSearch();
  document.body.classList.remove("no-note");
  document.body.classList.add("show-editor");
  await refresh();
  ed.focus();
}

async function deleteNote(path) {
  if (!(await ask("¿Eliminar esta nota?", { ok: "Eliminar" }))) return;
  if (path === note) { dirty = false; clearTimeout(saveTimer); note = null; ed.innerHTML = ""; document.body.classList.add("no-note"); document.body.classList.remove("show-editor"); }
  await invoke("delete_entry", { path });
  await refresh();
}

// ---------- carpetas: acciones ----------
async function newFolder(parent) {
  const name = await ask("Nombre de la carpeta", { input: "", ok: "Crear" });
  if (!name) return;
  const p = await invoke("create_folder", { parent, name });
  if (parent) { expanded.add(parent); localStorage.setItem("expanded", JSON.stringify([...expanded])); }
  folder = p;
  localStorage.setItem("folder", folder);
  await refresh();
}

async function renameFolder(path, oldName) {
  const name = await ask("Renombrar carpeta", { input: oldName, ok: "Guardar" });
  if (!name || name === oldName) return;
  await flush();
  const np = await invoke("rename_folder", { path, newName: name });
  const re = (p) => (p === path || p.startsWith(path + "/") ? np + p.slice(path.length) : p);
  folder = re(folder);
  if (note) note = re(note);
  for (const e of [...expanded]) if (re(e) !== e) { expanded.delete(e); expanded.add(re(e)); }
  localStorage.setItem("expanded", JSON.stringify([...expanded]));
  await refresh();
}

async function deleteFolder(path, name) {
  const n = countNotes(findNode(path)?.children || []);
  if (!(await ask(`¿Eliminar la carpeta "${name}" y sus ${n} nota(s)?`, { ok: "Eliminar" }))) return;
  if (note && note.startsWith(path + "/")) { dirty = false; clearTimeout(saveTimer); note = null; ed.innerHTML = ""; document.body.classList.add("no-note"); }
  if (folder === path || folder.startsWith(path + "/")) folder = "";
  await invoke("delete_entry", { path });
  await refresh();
}

// ---------- búsqueda global ----------
let searchTimer;
const searchEl = $("#search");
function clearSearch() { query = ""; hits = []; searchEl.value = ""; }
searchEl.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    query = searchEl.value.trim();
    hits = query ? await invoke("search", { query }) : [];
    renderList();
  }, 150);
});
searchEl.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { clearSearch(); renderList(); searchEl.blur(); }
});

// ---------- formato ----------
const fmt = $("#format");
fmt.addEventListener("mousedown", (e) => e.preventDefault()); // no perder la selección
fmt.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || !note) return;
  if (b.dataset.link) { linkDialog(linkAtCaret()); return; }
  if (b.dataset.todo) { toggleTodo(); return; }
  if (b.dataset.table) { insertTable(); return; }
  ed.focus();
  if (b.dataset.cmd) document.execCommand(b.dataset.cmd);
  else if (b.dataset.block) {
    const cur = (document.queryCommandValue("formatBlock") || "").toLowerCase();
    document.execCommand("formatBlock", false, cur === b.dataset.block ? "div" : b.dataset.block);
  }
  scheduleSave();
  formatState();
});

function formatState() {
  updateTableBar();
  const s = getSelection();
  if (!s.anchorNode || !ed.contains(s.anchorNode)) return;
  const block = (document.queryCommandValue("formatBlock") || "").toLowerCase();
  const inTodo = !!caretEl()?.closest("ul.todo");
  fmt.querySelectorAll("button").forEach((b) => {
    if (b.dataset.todo) { b.classList.toggle("on", inTodo); return; }
    if (b.dataset.link || b.dataset.table) return;
    const on = b.dataset.cmd ? document.queryCommandState(b.dataset.cmd) : block === b.dataset.block;
    b.classList.toggle("on", !!on);
  });
}
document.addEventListener("selectionchange", formatState);

ed.addEventListener("input", (e) => {
  if (e.inputType === "insertParagraph") {
    const li = caretEl()?.closest("li");
    if (li?.parentElement.classList.contains("todo")) li.removeAttribute("data-done");
  }
  if (!autolinkAtCaret(e)) convertAtCaret();
  scheduleSave();
});

/** Si el cursor está justo después de un {{...}} completo, lo convierte en ****** con ojito. */
function convertAtCaret() {
  const s = getSelection();
  if (!s.rangeCount || !ed.contains(s.anchorNode)) return;
  const node = s.anchorNode;
  if (node.nodeType !== 3) { // cursor en un elemento: revisa todo el editor
    if (/\{\{[^{}\n]+\}\}/.test(ed.textContent)) convertAll(ed);
    return;
  }
  if (node.parentElement.closest(".pw")) return;
  const m = PW_RE.exec(node.data);
  if (!m) return;
  const end = m.index + m[0].length;
  // solo al terminar de escribir "}}" (o al pegar); si se está editando por dentro, se deja en paz
  if (s.anchorOffset < end && s.anchorOffset !== node.data.length) return;
  let tn = node, span, last = null;
  while (tn && (span = convertTextNode(tn))) { last = span; tn = span.nextSibling; }
  if (last && last.nextSibling) caretTo(last.nextSibling, last.nextSibling.data === "\u200b" ? 1 : 0);
}

ed.addEventListener("blur", () => { convertAll(ed); flush(); });

// ---------- atajos ----------
document.addEventListener("keydown", (e) => {
  if (!e.metaKey) return;
  const k = e.key.toLowerCase();
  if (document.activeElement === ed && ["b", "i", "u"].includes(k) && !e.shiftKey) {
    e.preventDefault();
    document.execCommand({ b: "bold", i: "italic", u: "underline" }[k]);
    scheduleSave();
    formatState();
  } else if (k === "k" && document.activeElement === ed) { e.preventDefault(); linkDialog(linkAtCaret()); }
  else if (k === "l" && e.shiftKey && document.activeElement === ed) { e.preventDefault(); toggleTodo(); }
  else if (k === "n" && !e.shiftKey) { e.preventDefault(); newNote(); }
  else if (k === "n" && e.shiftKey) { e.preventDefault(); newFolder(folder); }
  else if (k === "f") { e.preventDefault(); searchEl.focus(); searchEl.select(); }
});

// ---------- botones y responsive ----------
$("#btn-new").onclick = newNote;
$("#btn-folder").onclick = () => newFolder(folder);
$("#btn-delete").onclick = () => note && deleteNote(note);
$("#btn-back").onclick = () => document.body.classList.remove("show-editor");
$("#btn-sidebar").onclick = () => {
  if (innerWidth <= 780) document.body.classList.toggle("show-sidebar");
  else document.body.classList.toggle("hide-sidebar");
};
$("#scrim").onclick = () => document.body.classList.remove("show-sidebar");

addEventListener("beforeunload", () => { if (dirty) flush(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });

// ---------- arranque ----------
(async () => {
  document.body.classList.add("no-note");
  await refresh();
  const first = (folder ? notesIn(findNode(folder)?.children || [], false) : notesIn(tree, true)).sort((a, b) => b.modified - a.modified)[0];
  if (first) {
    note = first.path;
    setEditor(await invoke("read_note", { path: note }));
    document.body.classList.remove("no-note");
    renderList();
    $("#date").textContent = fmtLong(first.modified);
  }
})();
