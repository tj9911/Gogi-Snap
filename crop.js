import {fraction, pixels} from "./geometry.mjs";
import {ImageEffects} from "./image-effects.mjs";
import {makePdf} from "./pdf.mjs";
import {textFamily, textFont, textOutline, textLayout} from "./text-layout.mjs";

const t = (key, ...values) => chrome.i18n.getMessage(key, values.map(String));
document.documentElement.lang = t("ui_language");
for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
for (const [data, attribute] of Object.entries({aria: "aria-label", title: "title", alt: "alt", placeholder: "placeholder"})) {
  const key = "data-i18n-" + data;
  for (const node of document.querySelectorAll("[" + key + "]")) node.setAttribute(attribute, t(node.getAttribute(key)));
}

const get = id => document.getElementById(id);
const shot = get("shot"), frame = get("frame"), scene = get("scene");
const preview = get("preview"), overlay = get("annotations"), status = get("status");
const effectsOverlay = get("image-effects"), effects = new ImageEffects(shot);
const box = get("box"), layerBox = get("layer-box"), textInput = get("text-input");
const doneCrop = get("done-crop"), undo = get("undo"), reset = get("reset");
const savePng = get("save-png"), savePdf = get("save-pdf");
const zoomIn = get("zoom-in"), zoomOut = get("zoom-out"), editTextButton = get("edit-text");
const toolButtons = [...document.querySelectorAll("button[data-tool]")];
const formatButtons = [...document.querySelectorAll("[data-format]")];
const textColorInput = get("text-color"), textBackground = get("text-background"), textFill = get("text-fill");
const highlightColorInput = get("highlight-color");
const brushColorInput = get("brush-color"), strokeWidthInput = get("stroke-width");
const strokeWidthValue = get("stroke-width-value");
const paintWidths = {brush: 14, blur: 56, mosaic: 64};
const effectTools = new Set(["blur", "mosaic"]);
const textPaintControls = new Map([
  [textColorInput, "color"], [textBackground, "background"], [textFill, "backgroundEnabled"]
]);
const textDefaults = {color: textColorInput.value, background: textBackground.value, backgroundEnabled: textFill.checked};
let highlightBrushColor = highlightColorInput.value;

const defaultFontSize = 32;
const minFontSize = 8;
const maxFontSize = 512;
const highlightOpacity = 0.40;
const highlightWidth = 28;
const minZoom = 0.06;
const maxZoom = 4;
const hints = {
  pan: t("hint_pan"),
  crop: t("hint_crop"),
  text: t("hint_text"),
  highlight: t("hint_highlight"),
  brush: t("hint_brush"),
  blur: t("hint_blur"),
  mosaic: t("hint_mosaic")
};
const historyStack = [];
const annotations = [];
let selection, appliedCrop, gesture, selectedText, selectedHighlight, editing;
let tool = "pan";
let zoom = 1;
let fitting = true;
let ready = false;
let saving = false;

function message(text, error = false) {
  status.textContent = text;
  status.classList.toggle("error", error);
}

function updateControls() {
  savePng.disabled = savePdf.disabled = !ready || saving || Boolean(gesture);
  undo.disabled = saving || Boolean(gesture) || (!historyStack.length && !editing?.layer.text.trim());
  reset.disabled = saving || !selection || Boolean(gesture);
  doneCrop.hidden = tool !== "crop" && (!selection || selection === appliedCrop);
  doneCrop.disabled = saving || !selection || Boolean(gesture);
  for (const button of toolButtons) button.disabled = saving;
  editTextButton.disabled = !selectedText || saving || Boolean(gesture);
  editTextButton.textContent = t(editing ? "finish_text" : "edit_text");
  for (const button of formatButtons) {
    button.disabled = !selectedText || saving || Boolean(gesture);
    button.setAttribute("aria-pressed", String(Boolean(selectedText?.[button.dataset.format])));
  }
  const {color, background, backgroundEnabled} = selectedText ?? textDefaults;
  textColorInput.value = color;
  textBackground.value = background;
  textFill.checked = backgroundEnabled;
  highlightColorInput.value = selectedHighlight?.color ?? highlightBrushColor;
  for (const field of [...textPaintControls.keys(), highlightColorInput, brushColorInput, strokeWidthInput]) {
    field.disabled = saving || Boolean(gesture);
  }
  textInput.disabled = saving;
  get("dimensions").textContent = ready
    ? t(selection ? "crop_dimensions" : "full_dimensions", selection?.w ?? shot.naturalWidth, selection?.h ?? shot.naturalHeight)
    : "";
}

function activeView() {
  if (tool !== "crop" && selection && selection === appliedCrop) return selection;
  return null;
}

function showSelection(crop = selection) {
  if (activeView()) crop = null;
  box.hidden = !crop;
  scene.toggleAttribute("data-crop", Boolean(crop));
  if (!crop) return;
  const left = 100 * crop.x / shot.naturalWidth;
  const top = 100 * crop.y / shot.naturalHeight;
  const right = 100 * (crop.x + crop.w) / shot.naturalWidth;
  const bottom = 100 * (crop.y + crop.h) / shot.naturalHeight;
  Object.assign(box.style, {left: left + "%", top: top + "%", width: (right - left) + "%", height: (bottom - top) + "%"});
  scene.style.setProperty("--outside", "polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0," +
    left + "% " + top + "%," + right + "% " + top + "%," + right + "% " + bottom + "%," +
    left + "% " + bottom + "%," + left + "% " + top + "%)");
}

function fitWidth() {
  const width = activeView()?.w ?? shot.naturalWidth;
  const padding = parseFloat(getComputedStyle(preview).paddingLeft) * 2;
  return Math.min(1, Math.max(minZoom, (preview.clientWidth - padding) / width));
}

function viewLayout() {
  const crop = activeView() ?? {x: 0, y: 0, w: shot.naturalWidth, h: shot.naturalHeight};
  frame.style.width = crop.w * zoom + "px";
  frame.style.height = crop.h * zoom + "px";
  Object.assign(scene.style, {
    width: shot.naturalWidth * zoom + "px", height: shot.naturalHeight * zoom + "px",
    left: -crop.x * zoom + "px", top: -crop.y * zoom + "px"
  });
  showTextBox();
}

function setZoom(value, fit = false, atTop = false) {
  if (!ready) return;
  const old = frame.getBoundingClientRect();
  const viewport = preview.getBoundingClientRect();
  const centerX = viewport.left + preview.clientWidth / 2;
  const centerY = viewport.top + preview.clientHeight / 2;
  const anchorX = fraction(centerX - old.left, old.width);
  const anchorY = fraction(centerY - old.top, old.height);
  fitting = fit;
  zoom = Math.max(minZoom, Math.min(maxZoom, value));
  viewLayout();
  if (fit) {
    zoom = fitWidth();
    viewLayout();
  }
  const current = frame.getBoundingClientRect();
  if (atTop) {
    preview.scrollTo({left: 0, top: 0, behavior: "instant"});
  } else {
    preview.scrollLeft += current.left + anchorX * current.width - centerX;
    preview.scrollTop += current.top + anchorY * current.height - centerY;
  }
  get("zoom-level").textContent = Math.round(zoom * 100) + "%";
  zoomOut.disabled = zoom <= minZoom;
  zoomIn.disabled = zoom >= maxZoom;
}

function refreshView(previous) {
  if (previous !== activeView()) setZoom(fitting ? fitWidth() : zoom, fitting, true);
  showSelection();
  showTextBox();
  updateControls();
}

zoomOut.addEventListener("click", () => setZoom(zoom / 1.25));
zoomIn.addEventListener("click", () => setZoom(zoom * 1.25));
get("fit").addEventListener("click", () => setZoom(fitWidth(), true));
window.addEventListener("resize", () => { if (ready && fitting) setZoom(fitWidth(), true); });

function setTool(value, previous = activeView()) {
  finishGesture(false);
  finishTextEdit();
  tool = value;
  if (value !== "text") selectedText = undefined;
  if (value !== "highlight") selectHighlight();
  frame.dataset.tool = value;
  for (const button of toolButtons) button.setAttribute("aria-pressed", String(button.dataset.tool === value));
  get("hint").textContent = hints[value];
  get("text-options").hidden = value !== "text";
  get("highlight-options").hidden = value !== "highlight";
  const width = paintWidths[value];
  get("brush-options").hidden = width === undefined;
  get("brush-color-option").hidden = value !== "brush";
  if (width !== undefined) {
    strokeWidthInput.value = width;
    strokeWidthValue.value = width + " px";
  }
  refreshView(previous);
}
for (const button of toolButtons) button.addEventListener("click", () => setTool(button.dataset.tool));
strokeWidthInput.addEventListener("input", () => {
  paintWidths[tool] = strokeWidthInput.valueAsNumber;
  strokeWidthValue.value = paintWidths[tool] + " px";
});

function cropState() {
  return {kind: "crop", selection, appliedCrop};
}

function clearCrop() {
  if (!selection || saving || gesture) return;
  const previous = activeView();
  historyStack.push(cropState());
  selection = appliedCrop = undefined;
  refreshView(previous);
  message(t("crop_cleared"));
}

doneCrop.addEventListener("click", () => {
  if (doneCrop.disabled) return;
  const previous = activeView();
  if (appliedCrop !== selection) {
    historyStack.push(cropState());
    appliedCrop = selection;
  }
  setTool("pan", previous);
  message(t("crop_applied"));
});
reset.addEventListener("click", clearCrop);

function position(event) {
  const source = scene.getBoundingClientRect();
  const visible = frame.getBoundingClientRect();
  const x = Math.max(visible.left, Math.min(visible.right, event.clientX));
  const y = Math.max(visible.top, Math.min(visible.bottom, event.clientY));
  return {x: fraction(x - source.left, source.width), y: fraction(y - source.top, source.height)};
}

function imagePosition(point) {
  return {x: point.x * shot.naturalWidth, y: point.y * shot.naturalHeight};
}

function element(name, attributes = {}) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function drawTextPreview(layer, grow = false) {
  const {height, outlineWidth, underlineWidth, lines} = textLayout(layer);
  if (grow) layer.h = Math.max(layer.h, height);
  const label = element("text", {
    "font-family": textFamily, "font-size": layer.size,
    "font-weight": layer.bold ? 700 : 400, "font-style": layer.italic ? "italic" : "normal",
    "fill": layer.color, "stroke": textOutline(layer.color), "stroke-width": outlineWidth,
    "stroke-linejoin": "round", "paint-order": "stroke"
  });
  label.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
  const underlines = [];
  for (const line of lines) {
    const span = element("tspan", {x: layer.x, y: line.y});
    span.textContent = line.text;
    label.append(span);
    if (layer.underline && line.width) {
      underlines.push(element("line", {
        x1: layer.x, x2: layer.x + line.width, y1: line.underlineY, y2: line.underlineY,
        stroke: layer.color, "stroke-width": underlineWidth, "stroke-linecap": "round"
      }));
    }
  }
  layer.node.replaceChildren(label, ...underlines);
  if (layer.backgroundEnabled) {
    layer.node.prepend(element("rect", {x: layer.x, y: layer.y, width: layer.w, height: layer.h, fill: layer.background}));
  }
}

function showTextBox() {
  const draft = gesture?.type === "text-create" ? gesture.rect : undefined;
  const rect = draft ?? (tool === "text" ? selectedText : undefined);
  layerBox.hidden = !rect;
  layerBox.toggleAttribute("data-draft", Boolean(draft));
  if (!rect) return;
  Object.assign(layerBox.style, {
    left: rect.x * zoom + "px", top: rect.y * zoom + "px",
    width: rect.w * zoom + "px", height: rect.h * zoom + "px"
  });
  if (editing) {
    const {size, bold, italic, underline, color, background, backgroundEnabled} = editing.layer;
    Object.assign(textInput.style, {
      fontFamily: textFamily, fontSize: size * zoom + "px", fontWeight: bold ? "700" : "400",
      fontStyle: italic ? "italic" : "normal", textDecoration: underline ? "underline" : "none",
      color, background: backgroundEnabled ? background : "#f7fcfff2",
      textShadow: "0 0 2px " + textOutline(color),
      lineHeight: "1.35"
    });
  }
}

function textState(layer) {
  const {node, type, ...state} = layer;
  return state;
}

function recordTextChange(layer, previous) {
  if (Object.keys(previous).some(key => layer[key] !== previous[key])) {
    historyStack.push({kind: "text", layer, previous});
  }
}

function beginTextEdit(layer, isNew = false) {
  selectedText = layer;
  editing = {layer, isNew, previous: textState(layer)};
  layer.node.style.display = "none";
  textInput.value = layer.text;
  textInput.hidden = false;
  showTextBox();
  updateControls();
  textInput.focus({preventScroll: true});
  textInput.setSelectionRange(layer.text.length, layer.text.length);
}

function fitText(layer) {
  drawTextPreview(layer, true);
  showTextBox();
}

function finishTextEdit() {
  if (!editing) return;
  const {layer, isNew, previous} = editing;
  editing = undefined;
  textInput.hidden = true;
  layer.node.style.display = "";
  if (!layer.text.trim()) {
    const index = annotations.indexOf(layer);
    annotations.splice(index, 1);
    layer.node.remove();
    if (!isNew) historyStack.push({kind: "remove", layer, index, previous});
    selectedText = undefined;
  } else {
    if (isNew) historyStack.push({kind: "add", layer});
    else recordTextChange(layer, previous);
    message(t("text_saved"));
  }
  showTextBox();
  updateControls();
}

textInput.addEventListener("input", () => {
  if (!editing) return;
  editing.layer.text = textInput.value;
  fitText(editing.layer);
  updateControls();
});
textInput.addEventListener("blur", event => {
  if (!textPaintControls.has(event.relatedTarget)) finishTextEdit();
});
for (const [field, key] of textPaintControls) {
  field.addEventListener("blur", event => {
    if (event.relatedTarget && event.relatedTarget !== textInput && !textPaintControls.has(event.relatedTarget)) {
      finishTextEdit();
    }
  });
  field.addEventListener("change", () => {
    const changes = {[key]: field === textFill ? field.checked : field.value};
    if (field === textBackground) changes.backgroundEnabled = true;
    Object.assign(textDefaults, changes);
    if (selectedText) {
      const previous = textState(selectedText);
      Object.assign(selectedText, changes);
      drawTextPreview(selectedText);
      showTextBox();
      if (!editing) recordTextChange(selectedText, previous);
    }
    updateControls();
  });
}
editTextButton.addEventListener("click", () => {
  if (editing) finishTextEdit();
  else if (selectedText) beginTextEdit(selectedText);
});
for (const button of [...formatButtons, editTextButton]) {
  button.addEventListener("mousedown", event => {
    if (editing) event.preventDefault();
  });
}
for (const button of formatButtons) {
  button.addEventListener("click", () => {
    if (!selectedText) return;
    const previous = textState(selectedText);
    const key = button.dataset.format;
    selectedText[key] = !selectedText[key];
    fitText(selectedText);
    if (!editing) recordTextChange(selectedText, previous);
    updateControls();
  });
}

function undoEdit() {
  finishTextEdit();
  const action = historyStack.pop();
  if (!action) return;
  const previous = activeView();
  if (action.kind === "crop") {
    ({selection, appliedCrop} = action);
  } else if (action.kind === "add") {
    annotations.splice(annotations.indexOf(action.layer), 1);
    action.layer.node.remove();
    if (selectedText === action.layer) selectedText = undefined;
    if (selectedHighlight === action.layer) selectHighlight();
  } else if (action.kind === "highlight-color") {
    setHighlightColor(action.layer, action.previous);
    if (tool === "highlight") selectHighlight(action.layer);
  } else {
    const {layer} = action;
    Object.assign(layer, action.previous);
    if (action.kind === "remove") {
      annotations.splice(action.index, 0, layer);
      const next = annotations.slice(action.index + 1).find(other => !effectTools.has(other.type));
      overlay.insertBefore(layer.node, next?.node ?? null);
    }
    drawTextPreview(layer);
    if (tool === "text") selectedText = layer;
  }
  refreshView(previous);
  message(t("undone"));
}
undo.addEventListener("click", undoEdit);

document.addEventListener("keydown", event => {
  if (!ready || saving || event.isComposing) return;
  if (event.target === textInput) {
    if (event.key === "Escape" || (event.ctrlKey && event.key === "Enter")) {
      event.preventDefault();
      finishTextEdit();
      editTextButton.focus();
    }
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
    event.preventDefault();
    undo.click();
  } else if (event.key === "Escape") {
    if (gesture) finishGesture(false);
    else if (editing) {
      finishTextEdit();
      editTextButton.focus();
    } else if (selection && tool === "crop") clearCrop();
    else if (selectedText) {
      selectedText = undefined;
      showTextBox();
      updateControls();
    } else if (selectedHighlight) {
      selectHighlight();
      updateControls();
    }
  }
});

function selectHighlight(layer) {
  selectedHighlight?.node.classList.remove("selected-highlight");
  selectedHighlight = layer;
  layer?.node.classList.add("selected-highlight");
}

function setHighlightColor(layer, color) {
  layer.color = color;
  layer.node.setAttribute("stroke", color);
}

highlightColorInput.addEventListener("change", () => {
  highlightBrushColor = highlightColorInput.value;
  if (selectedHighlight && selectedHighlight.color !== highlightBrushColor) {
    historyStack.push({kind: "highlight-color", layer: selectedHighlight, previous: selectedHighlight.color});
    setHighlightColor(selectedHighlight, highlightBrushColor);
    message(t("highlight_changed"));
  }
  updateControls();
});

function highlightAt(point) {
  return annotations.findLast(layer => layer.type === "highlight" && layer.points.some(({x, y}, index) => {
    const end = layer.points[index + 1] ?? {x, y};
    const dx = end.x - x;
    const dy = end.y - y;
    const projection = fraction((point.x - x) * dx + (point.y - y) * dy, dx * dx + dy * dy);
    return Math.hypot(point.x - x - projection * dx, point.y - y - projection * dy) <= highlightWidth / 2;
  }));
}

function startStroke(type, anchor) {
  let layer;
  if (effectTools.has(type)) {
    layer = effects.create(type, paintWidths[type], anchor);
    effectsOverlay.append(layer.node);
    effects.addSegment(layer, anchor, anchor);
  } else {
    const highlighted = type === "highlight";
    const color = highlighted ? highlightColorInput.value : brushColorInput.value;
    const width = highlighted ? highlightWidth : paintWidths.brush;
    const node = element("path", {
      fill: "none", stroke: color, opacity: highlighted ? highlightOpacity : 1,
      "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round"
    });
    layer = {type, color, width, points: [anchor], node, pathNode: node};
    overlay.append(node);
  }
  const xy = anchor.x + " " + anchor.y;
  gesture.path = "M" + xy + " L" + xy;
  layer.pathNode.setAttribute("d", gesture.path);
  return layer;
}

function extendStroke(point) {
  const {layer} = gesture;
  const previous = layer.points.at(-1);
  if (Math.hypot(point.x - previous.x, point.y - previous.y) < 0.5) return;
  layer.points.push(point);
  gesture.path += " L" + point.x + " " + point.y;
  layer.pathNode.setAttribute("d", gesture.path);
  if (effectTools.has(layer.type)) effects.addSegment(layer, previous, point);
}

function textAt({x, y}) {
  return annotations.findLast(layer => layer.type === "text" &&
    x >= layer.x && x <= layer.x + layer.w && y >= layer.y && y <= layer.y + layer.h);
}

function moveText(layer, initial, origin, point) {
  if (point.x === origin.x && point.y === origin.y) {
    layer.x = initial.x;
    layer.y = initial.y;
    return;
  }
  const view = activeView() ?? {x: 0, y: 0, w: shot.naturalWidth, h: shot.naturalHeight};
  layer.x = view.x + Math.max(0, Math.min(view.w - layer.w, initial.x + point.x - origin.x - view.x));
  layer.y = view.y + Math.max(0, Math.min(view.h - layer.h, initial.y + point.y - origin.y - view.y));
}

function resizeText(layer, initial, corner, origin, point) {
  const left = corner.endsWith("w");
  const top = corner.startsWith("n");
  const dx = (point.x - origin.x) * (left ? -1 : 1);
  const dy = (point.y - origin.y) * (top ? -1 : 1);
  const scale = 1 + (dx * initial.w + dy * initial.h) / (initial.w ** 2 + initial.h ** 2);
  layer.size = Math.min(maxFontSize, Math.max(minFontSize, initial.size * scale));
  const ratio = layer.size / initial.size;
  layer.w = initial.w * ratio;
  layer.h = initial.h * ratio;
  layer.x = left ? initial.x + initial.w - layer.w : initial.x;
  layer.y = top ? initial.y + initial.h - layer.h : initial.y;
}

function updateGesture() {
  const point = position(gesture.event);
  if (gesture.type === "crop" || gesture.type === "text-create") {
    gesture.rect = pixels(gesture.origin, point, shot.naturalWidth, shot.naturalHeight);
    if (gesture.type === "crop") showSelection(gesture.rect);
    else showTextBox();
  } else if (gesture.layer?.points) {
    extendStroke(imagePosition(point));
  } else {
    const {layer, initial, anchor, corner, type} = gesture;
    const imagePoint = imagePosition(point);
    if (type === "text-move") moveText(layer, initial, anchor, imagePoint);
    else resizeText(layer, initial, corner, anchor, imagePoint);
    drawTextPreview(layer);
    showTextBox();
  }
}

function autoScroll() {
  if (!gesture || gesture.type === "pan") return;
  const rect = preview.getBoundingClientRect();
  const {clientX, clientY} = gesture.event;
  const edge = 32;
  const speed = (value, start, end) => {
    if (value < start + edge) return -Math.min(20, (start + edge - value) / 3);
    if (value > end - edge) return Math.min(20, (value - end + edge) / 3);
    return 0;
  };
  const x = preview.scrollLeft, y = preview.scrollTop;
  preview.scrollLeft += speed(clientX, rect.left, rect.right);
  preview.scrollTop += speed(clientY, rect.top, rect.bottom);
  if (x !== preview.scrollLeft || y !== preview.scrollTop) updateGesture();
  gesture.animation = requestAnimationFrame(autoScroll);
}

function finishGesture(commit) {
  if (!gesture) return;
  const done = gesture;
  gesture = undefined;
  cancelAnimationFrame(done.animation);
  frame.classList.remove("dragging");
  if (frame.hasPointerCapture(done.id)) frame.releasePointerCapture(done.id);

  if (done.type === "crop") {
    if (commit && done.rect && done.rect.w >= 2 && done.rect.h >= 2) {
      historyStack.push(cropState());
      selection = done.rect;
      message(t("crop_selected"));
    }
    showSelection();
  } else if (done.layer?.points) {
    const {layer} = done;
    if (!commit) layer.node.remove();
    else {
      const existing = layer.type === "highlight" &&
        !layer.points.some(({x, y}) => Math.hypot(x - done.anchor.x, y - done.anchor.y) * zoom > 3)
        ? highlightAt(done.anchor) : undefined;
      if (existing) {
        layer.node.remove();
        selectHighlight(existing);
        message(t("highlight_selected"));
      } else {
        annotations.push(layer);
        historyStack.push({kind: "add", layer});
        if (layer.type === "highlight") selectHighlight();
        message(t(layer.type + "_added"));
      }
    }
  } else if (done.type === "text-create") {
    const rect = done.rect;
    if (commit && rect && rect.w * zoom >= 5 && rect.h * zoom >= 5) {
      const layer = {
        type: "text", ...rect, size: Math.max(minFontSize, Math.min(defaultFontSize, rect.h / 1.35)),
        ...textDefaults, text: "", bold: false, italic: false, underline: false, node: element("g")
      };
      annotations.push(layer);
      overlay.append(layer.node);
      beginTextEdit(layer, true);
    } else showTextBox();
  } else if (done.layer) {
    if (commit) recordTextChange(done.layer, done.initial);
    else {
      Object.assign(done.layer, done.initial);
      drawTextPreview(done.layer);
      showTextBox();
    }
  }
  updateControls();
}

frame.addEventListener("pointerdown", event => {
  if (!ready || saving || event.button !== 0 || !event.isPrimary || event.target === textInput) return;
  finishGesture(false);
  finishTextEdit();
  event.preventDefault();
  const point = position(event);
  const anchor = imagePosition(point);
  gesture = {type: tool, id: event.pointerId, event, origin: point, anchor};
  frame.setPointerCapture(event.pointerId);
  frame.classList.add("dragging");

  if (tool === "pan") {
    gesture.left = preview.scrollLeft;
    gesture.top = preview.scrollTop;
  } else {
    if (tool === "text") {
      const corner = event.target.dataset.corner;
      const layer = corner || event.target === layerBox ? selectedText : textAt(anchor);
      selectedText = layer;
      if (layer) Object.assign(gesture, {type: corner ? "text-resize" : "text-move", layer, initial: textState(layer), corner});
      else gesture.type = "text-create";
      showTextBox();
    } else if (tool === "highlight" || paintWidths[tool] !== undefined) {
      gesture.layer = startStroke(tool, anchor);
    }
    gesture.animation = requestAnimationFrame(autoScroll);
  }
  updateControls();
});

frame.addEventListener("dblclick", event => {
  if (tool !== "text" || !selectedText || editing || gesture || event.target.dataset.corner) return;
  const clicked = textAt(imagePosition(position(event)));
  if (clicked === selectedText) beginTextEdit(clicked);
});
window.addEventListener("pointermove", event => {
  if (event.pointerId !== gesture?.id) return;
  if (gesture.type === "pan") {
    preview.scrollLeft = gesture.left + gesture.event.clientX - event.clientX;
    preview.scrollTop = gesture.top + gesture.event.clientY - event.clientY;
  } else {
    gesture.event = event;
    updateGesture();
  }
});
window.addEventListener("pointerup", event => {
  if (event.pointerId !== gesture?.id) return;
  if (gesture.type !== "pan") {
    gesture.event = event;
    updateGesture();
  }
  finishGesture(true);
});
window.addEventListener("pointercancel", event => {
  if (event.pointerId === gesture?.id) finishGesture(false);
});
window.addEventListener("blur", () => finishGesture(false));

function render(crop, top, height) {
  const canvas = document.createElement("canvas");
  canvas.width = crop.w;
  canvas.height = height;
  const context = canvas.getContext("2d", {alpha: false, willReadFrequently: true});
  if (!context) throw new Error("Could not allocate a canvas");
  context.drawImage(shot, crop.x, crop.y + top, crop.w, height, 0, 0, crop.w, height);
  context.translate(-crop.x, -crop.y - top);
  context.lineJoin = "round";
  context.lineCap = "round";

  const region = {left: crop.x, top: crop.y + top, right: crop.x + crop.w, bottom: crop.y + top + height};
  // Effects operate on the captured pixels. Text, highlights and brush strokes stay above them.
  for (const layer of annotations) {
    if (effectTools.has(layer.type)) effects.draw(context, layer, region);
  }
  for (const layer of annotations) {
    if (effectTools.has(layer.type)) continue;
    context.beginPath();
    if (layer.points) {
      const first = layer.points[0];
      context.globalAlpha = layer.type === "highlight" ? highlightOpacity : 1;
      if (layer.points.length > 1) {
        context.strokeStyle = layer.color;
        context.lineWidth = layer.width;
        context.moveTo(first.x, first.y);
        for (let index = 1; index < layer.points.length; index++) {
          const {x, y} = layer.points[index];
          context.lineTo(x, y);
        }
        context.stroke();
      } else {
        context.fillStyle = layer.color;
        context.arc(first.x, first.y, layer.width / 2, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = 1;
    } else {
      const {outlineWidth, underlineWidth, lines} = textLayout(layer);
      if (layer.backgroundEnabled) {
        context.fillStyle = layer.background;
        context.fillRect(layer.x, layer.y, layer.w, layer.h);
      }
      context.font = textFont(layer);
      context.fillStyle = layer.color;
      for (const line of lines) {
        context.strokeStyle = textOutline(layer.color);
        context.lineWidth = outlineWidth;
        context.strokeText(line.text, layer.x, line.y);
        context.fillText(line.text, layer.x, line.y);
        if (layer.underline && line.width) {
          context.beginPath();
          context.strokeStyle = layer.color;
          context.lineWidth = underlineWidth;
          context.moveTo(layer.x, line.underlineY);
          context.lineTo(layer.x + line.width, line.underlineY);
          context.stroke();
        }
      }
    }
  }
  return canvas;
}

async function save(format) {
  if (!ready || saving || gesture) return;
  finishTextEdit();
  saving = true;
  updateControls();
  const crop = selection ?? {x: 0, y: 0, w: shot.naturalWidth, h: shot.naturalHeight};
  const label = format.toUpperCase();
  message(t("export_preparing", label));

  try {
    let blob;
    if (format === "png") {
      const canvas = render(crop, 0, crop.h);
      blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      canvas.width = canvas.height = 1;
    } else {
      blob = await makePdf(crop.w, crop.h, (top, height) => render(crop, top, height),
        (page, count) => message(t("export_pdf_progress", page, count)));
    }
    if (!blob?.size) throw new Error("Empty export");
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "gogi-snap-" + new Date().toISOString().slice(0, 23).replace(/[:.]/g, "-") + "." + format;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    message(t("export_started", label));
  } catch {
    message(t("export_failed", label), true);
  } finally {
    saving = false;
    updateControls();
  }
}
savePng.addEventListener("click", () => save("png"));
savePdf.addEventListener("click", () => save("pdf"));

const source = location.hash.slice(1);
if (source.startsWith("error=")) {
  document.querySelector("h1").textContent = t("capture_failed");
  message(t(source.slice(6)) || t("error_generic"), true);
} else {
  try {
    if (!source) throw new Error("Missing capture");
    const request = params => chrome.runtime.sendMessage({type: "gogi-capture", token: source, ...params});
    const header = await request({});
    if (!header?.size) throw new Error("Capture expired");
    const parts = [];
    for (let offset = 0; offset < header.size; offset += header.chunkSize) {
      const encoded = await request({offset});
      if (typeof encoded !== "string") throw new Error("Missing image data");
      const binary = atob(encoded);
      const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
      if (bytes.length !== Math.min(header.chunkSize, header.size - offset)) throw new Error("Truncated image data");
      parts.push(bytes);
    }
    const url = URL.createObjectURL(new Blob(parts, {type: "image/png"}));
    shot.src = url;
    try {
      await shot.decode();
    } finally {
      URL.revokeObjectURL(url);
      await request({done: true}).catch(() => {});
    }
    history.replaceState(null, "", location.pathname);
    const viewBox = "0 0 " + shot.naturalWidth + " " + shot.naturalHeight;
    overlay.setAttribute("viewBox", viewBox);
    effectsOverlay.setAttribute("viewBox", viewBox);
    get("workspace").hidden = false;
    ready = true;
    setZoom(fitWidth(), true, true);
    updateControls();
    message(t("capture_ready"));
  } catch {
    document.querySelector("h1").textContent = t("capture_open_failed");
    message(t("capture_missing"), true);
  }
}
