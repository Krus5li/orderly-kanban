(function () {
  "use strict";

  const storageKey = "orderly-diagram-v1";
  const themeStorageKey = "orderly-theme";
  const MIN_SIZE = 8;
  const GRID = 16;
  const HISTORY_LIMIT = 50;
  const ZOOM_MIN = 0.25;
  const ZOOM_MAX = 3;
  const $ = id => document.getElementById(id);
  const notice = $("notice");
  const themeNotice = $("theme-notice");
  const themeToggle = $("theme-toggle");
  const canvasWrap = $("canvas-wrap");
  const viewportGroup = $("viewport-group");
  const overlayGroup = $("overlay-group");
  const gridGroup = $("grid-group");
  const textDialog = $("text-dialog");
  const textForm = $("text-form");

  let diagram;
  let currentTool = "select";
  let lineRoute = "straight";
  let snapToGrid = false;
  let showGrid = false;
  let selectedIds = [];
  let spacePan = false;
  let editingTextId = null;
  let interaction = null;
  let unsavedChanges = false;
  let undoStack = [];
  let redoStack = [];
  let historySnapshot = null;
  let clipboard = null;
  let pasteSerial = 0;

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    themeToggle.setAttribute("aria-pressed", String(theme === "dark"));
    themeToggle.textContent = theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  }

  try {
    applyTheme(localStorage.getItem(themeStorageKey) === "dark" ? "dark" : "light");
  } catch (error) {
    applyTheme("light");
    themeNotice.textContent = "Could not load the theme preference: " + error.message;
  }

  themeToggle.addEventListener("click", () => {
    const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    applyTheme(theme);
    try {
      localStorage.setItem(themeStorageKey, theme);
      themeNotice.textContent = "";
    } catch (error) {
      themeNotice.textContent = "Could not save the theme preference: " + error.message;
    }
  });

  function id() {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") return globalThis.crypto.randomUUID();
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  }

  try {
    const saved = localStorage.getItem(storageKey);
    diagram = saved ? DiagramData.validate(JSON.parse(saved)) : DiagramData.initialDiagram();
  } catch (error) {
    diagram = DiagramData.initialDiagram();
    notice.textContent = "Could not load saved diagram: " + error.message + " Export a backup if you have one.";
  }

  function cloneNodes() {
    return JSON.parse(JSON.stringify(diagram.nodes));
  }

  function beginHistory() {
    if (!historySnapshot) historySnapshot = cloneNodes();
  }

  function commitHistory() {
    if (!historySnapshot) return;
    if (JSON.stringify(historySnapshot) === JSON.stringify(diagram.nodes)) {
      historySnapshot = null;
      return;
    }
    undoStack.push(historySnapshot);
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    redoStack = [];
    historySnapshot = null;
    updateHistoryButtons();
  }

  function save(options) {
    const record = options && options.history;
    try {
      DiagramData.syncLineEnds(diagram.nodes);
      DiagramData.validate(diagram);
      if (record) commitHistory();
      localStorage.setItem(storageKey, JSON.stringify(diagram));
      notice.textContent = "";
      unsavedChanges = false;
    } catch (error) {
      if (historySnapshot) {
        diagram.nodes = historySnapshot;
        historySnapshot = null;
      }
      notice.textContent = "Could not save diagram: " + error.message + " Export a JSON backup before leaving.";
      unsavedChanges = true;
    }
    render();
  }

  function markUnsaved() {
    unsavedChanges = true;
  }

  function updateHistoryButtons() {
    const undoButton = $("undo-button");
    const redoButton = $("redo-button");
    if (undoButton) undoButton.disabled = !undoStack.length;
    if (redoButton) redoButton.disabled = !redoStack.length;
  }

  function undo() {
    if (!undoStack.length || textDialog.open) return;
    redoStack.push(cloneNodes());
    diagram.nodes = undoStack.pop();
    selectedIds = selectedIds.filter(nodeId => nodeById(nodeId));
    save();
    updateHistoryButtons();
  }

  function redo() {
    if (!redoStack.length || textDialog.open) return;
    undoStack.push(cloneNodes());
    diagram.nodes = redoStack.pop();
    selectedIds = selectedIds.filter(nodeId => nodeById(nodeId));
    save();
    updateHistoryButtons();
  }

  if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", event => {
      if (!unsavedChanges) return;
      event.preventDefault();
      event.returnValue = "";
    });
  }

  function nodeById(nodeId) {
    return diagram.nodes.find(item => item.id === nodeId);
  }

  function isShape(node) {
    return node && (node.type === "rect" || node.type === "ellipse" || node.type === "diamond");
  }

  function isResizable(node) {
    return isShape(node) || (node && node.type === "image");
  }

  function detachLines(nodeId) {
    for (const node of diagram.nodes) {
      if (node.type !== "line") continue;
      if (node.fromId === nodeId) delete node.fromId;
      if (node.toId === nodeId) delete node.toId;
    }
  }

  function nodeIdAt(clientX, clientY) {
    if (!document.elementsFromPoint) return null;
    for (const element of document.elementsFromPoint(clientX, clientY)) {
      const host = element.closest ? element.closest("[data-node-id]") : null;
      if (!host) continue;
      const found = nodeById(host.getAttribute("data-node-id"));
      if (found && found.type !== "line") return found.id;
    }
    return null;
  }

  function attachTarget(clientX, clientY, blockedIds) {
    const found = nodeIdAt(clientX, clientY);
    if (!found || blockedIds.includes(found)) return null;
    return found;
  }

  function setTool(tool) {
    currentTool = tool;
    canvasWrap.dataset.tool = tool;
    document.querySelectorAll(".tool-button[data-tool]").forEach(button => {
      button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
    });
  }

  function setRoute(route) {
    lineRoute = route;
    document.querySelectorAll("[data-route]").forEach(button => {
      button.setAttribute("aria-pressed", String(button.dataset.route === route));
    });
    const lines = selectedIds.map(nodeById).filter(node => node && node.type === "line");
    if (!lines.length) return;
    beginHistory();
    for (const line of lines) {
      if (route === "straight") delete line.route;
      else line.route = route;
    }
    save({ history: true });
  }

  function effectivePanTool() {
    return currentTool === "pan" || spacePan;
  }

  function snap(value) {
    return Math.round(value / GRID) * GRID;
  }

  function screenToWorld(clientX, clientY) {
    const point = $("diagram-svg").createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const matrix = viewportGroup.getScreenCTM();
    if (!matrix) return { x: clientX, y: clientY };
    const transformed = point.matrixTransform(matrix.inverse());
    return { x: transformed.x, y: transformed.y };
  }

  function svgRootPoint(clientX, clientY) {
    const point = $("diagram-svg").createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const matrix = $("diagram-svg").getScreenCTM();
    if (!matrix) return { x: clientX, y: clientY };
    const transformed = point.matrixTransform(matrix.inverse());
    return { x: transformed.x, y: transformed.y };
  }

  function applyViewportTransform() {
    const { x, y, zoom } = diagram.viewport;
    const transform = "translate(" + x + " " + y + ") scale(" + zoom + ")";
    viewportGroup.setAttribute("transform", transform);
    overlayGroup.setAttribute("transform", transform);
    if (gridGroup) gridGroup.setAttribute("transform", transform);
  }

  function normalizeBox(x1, y1, x2, y2) {
    return {
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      w: Math.max(Math.abs(x2 - x1), MIN_SIZE),
      h: Math.max(Math.abs(y2 - y1), MIN_SIZE)
    };
  }

  function rawBox(x1, y1, x2, y2) {
    return {
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      w: Math.abs(x2 - x1),
      h: Math.abs(y2 - y1)
    };
  }

  function intersects(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function selectionBox(node) {
    const box = DiagramData.shapeBox(node, diagram.nodes);
    if (node.type !== "line") return box;
    return { x: box.x - 6, y: box.y - 6, w: box.w + 12, h: box.h + 12 };
  }

  function svgElement(name, attrs) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, value] of Object.entries(attrs)) {
      if (value !== undefined) element.setAttribute(key, String(value));
    }
    return element;
  }

  function paint(element, node) {
    if (node.fill) element.style.fill = node.fill;
    if (node.stroke) element.style.stroke = node.stroke;
  }

  function appendTextLines(parent, text, x, y, className, anchor) {
    const lines = (text || "").split("\n");
    const startY = y + 16;
    lines.forEach((line, index) => {
      const attrs = { class: className, x, y: startY + index * 18, "xml:space": "preserve" };
      if (anchor) attrs["text-anchor"] = anchor;
      parent.append(svgElement("text", attrs));
      parent.lastChild.textContent = line;
    });
  }

  function pathData(points) {
    return points.map((point, index) => (index ? "L" : "M") + point.x + " " + point.y).join(" ");
  }

  function pathMidpoint(points) {
    let total = 0;
    const lengths = [];
    for (let index = 1; index < points.length; index++) {
      const length = Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
      lengths.push(length);
      total += length;
    }
    let remain = total / 2;
    for (let index = 0; index < lengths.length; index++) {
      if (remain <= lengths[index] || index === lengths.length - 1) {
        const scale = lengths[index] ? remain / lengths[index] : 0;
        return {
          x: points[index].x + (points[index + 1].x - points[index].x) * scale,
          y: points[index].y + (points[index + 1].y - points[index].y) * scale
        };
      }
      remain -= lengths[index];
    }
    return points[0];
  }

  function linePoints(node) {
    if (node.route === "elbow") return DiagramData.elbowPoints(node);
    if (node.route === "auto") return DiagramData.autoRoutePoints(node, diagram.nodes);
    return [{ x: node.x, y: node.y }, { x: node.x2, y: node.y2 }];
  }

  function textRuns(node) {
    if (node.runs && node.runs.map(run => run.text).join("") === node.text) return node.runs;
    return [{ text: node.text }];
  }

  function appendRichText(parent, node, place) {
    const fallback = place.fallback || 14;
    const lines = [[]];
    for (const run of textRuns(node)) {
      run.text.split("\n").forEach((part, index) => {
        if (index) lines.push([]);
        if (part) lines[lines.length - 1].push({ part, run });
      });
    }
    let y = place.y;
    lines.forEach((parts, index) => {
      const size = parts.reduce((max, item) => Math.max(max, item.run.size || fallback), fallback);
      y += index === 0 ? size : Math.round(size * 1.25);
      const text = svgElement("text", { class: place.className, x: place.x, y: y });
      if (place.anchor) text.setAttribute("text-anchor", place.anchor);
      for (const item of parts) {
        const span = svgElement("tspan", {});
        if (item.run.bold) span.setAttribute("font-weight", "700");
        if (item.run.italic) span.setAttribute("font-style", "italic");
        if (item.run.underline) span.setAttribute("text-decoration", "underline");
        if (item.run.size) span.setAttribute("font-size", item.run.size);
        span.textContent = item.part;
        text.append(span);
      }
      parent.append(text);
    });
  }

  function renderNode(node) {
    const group = svgElement("g", { "data-node-id": node.id });
    if (interaction && (interaction.kind === "line" || interaction.kind === "endpoint") && interaction.hoverId === node.id) {
      group.classList.add("connect-target");
    }
    if (node.type === "rect" || node.type === "diamond") {
      const shape = node.type === "rect"
        ? svgElement("rect", { class: "shape-fill hit-target", x: node.x, y: node.y, width: node.w, height: node.h, rx: 4 })
        : svgElement("polygon", {
          class: "shape-fill hit-target",
          points: [
            [node.x + node.w / 2, node.y],
            [node.x + node.w, node.y + node.h / 2],
            [node.x + node.w / 2, node.y + node.h],
            [node.x, node.y + node.h / 2]
          ].map(point => point.join(",")).join(" ")
        });
      paint(shape, node);
      group.append(shape);
      if (node.text) {
        appendRichText(group, node, node.type === "diamond"
          ? { x: node.x + node.w / 2, y: node.y + node.h / 2 - 8, className: "shape-label", anchor: "middle", fallback: 13 }
          : { x: node.x + 8, y: node.y + 6, className: "shape-label", fallback: 13 });
      }
    } else if (node.type === "ellipse") {
      const shape = svgElement("ellipse", {
        class: "shape-fill hit-target",
        cx: node.x + node.w / 2,
        cy: node.y + node.h / 2,
        rx: node.w / 2,
        ry: node.h / 2
      });
      paint(shape, node);
      group.append(shape);
      if (node.text) appendRichText(group, node, { x: node.x + 8, y: node.y + node.h / 2 - 10, className: "shape-label", fallback: 13 });
    } else if (node.type === "line") {
      const points = linePoints(node);
      const data = pathData(points);
      const visible = svgElement("path", { class: "shape-line", d: data, "marker-end": "url(#arrowhead)" });
      const hit = svgElement("path", { class: "hit-target", d: data });
      paint(visible, node);
      group.append(visible, hit);
      if (node.label) {
        const middle = pathMidpoint(points);
        const label = svgElement("text", { class: "line-label", x: middle.x, y: middle.y - 6, "text-anchor": "middle" });
        label.textContent = node.label;
        group.append(label);
      }
    } else if (node.type === "image") {
      group.append(svgElement("image", {
        class: "diagram-image",
        x: node.x,
        y: node.y,
        width: node.w,
        height: node.h,
        href: node.src
      }));
    } else if (node.type === "text") {
      appendRichText(group, node, { x: node.x, y: node.y, className: "shape-text", fallback: 14 });
      const box = DiagramData.shapeBox(node);
      const hit = svgElement("rect", { class: "hit-target", x: box.x - 4, y: box.y, width: box.w, height: box.h });
      group.insertBefore(hit, group.firstChild);
    }
    return group;
  }

  function renderSelection() {
    overlayGroup.replaceChildren();
    const selected = selectedIds.map(nodeById).filter(Boolean);
    for (const node of selected) {
      const box = DiagramData.shapeBox(node, diagram.nodes);
      overlayGroup.append(svgElement("rect", {
        class: "selection-box",
        x: box.x - 4,
        y: box.y - 4,
        width: Math.max(box.w, 1) + 8,
        height: Math.max(box.h, 1) + 8,
        rx: node.type === "rect" ? 6 : 0
      }));
      if (node.type === "line") {
        overlayGroup.append(endpointHandle(node.id, "from", node.x, node.y));
        overlayGroup.append(endpointHandle(node.id, "to", node.x2, node.y2));
      }
    }
    if (selected.length === 1 && isResizable(selected[0])) {
      const node = selected[0];
      const handle = svgElement("rect", {
        class: "resize-handle",
        "data-resize-handle": "true",
        x: node.x + node.w - 5,
        y: node.y + node.h - 5,
        width: 10,
        height: 10,
        rx: 2
      });
      handle.addEventListener("pointerdown", event => startResize(event, node.id));
      overlayGroup.append(handle);
    }
    updateSelectionControls();
  }

  function updateSelectionControls() {
    const shapes = selectedIds.map(nodeById).filter(node => node && node.type !== "line");
    document.querySelectorAll("[data-align]").forEach(button => {
      button.disabled = shapes.length < 2;
    });
  }

  function endpointHandle(nodeId, end, x, y) {
    const handle = svgElement("circle", {
      class: "endpoint-handle",
      "data-endpoint": end,
      cx: x,
      cy: y,
      r: 6
    });
    handle.addEventListener("pointerdown", event => startEndpoint(event, nodeId, end));
    return handle;
  }

  function renderDraft() {
    const existing = overlayGroup.querySelector("[data-draft]");
    if (existing) existing.remove();
    if (!interaction) return;
    if (interaction.kind === "marquee") {
      const box = rawBox(interaction.x, interaction.y, interaction.currentX, interaction.currentY);
      overlayGroup.append(svgElement("rect", { class: "marquee", "data-draft": "true", x: box.x, y: box.y, width: box.w, height: box.h }));
      return;
    }
    if (interaction.kind !== "create" && interaction.kind !== "line") return;
    let draft;
    if (interaction.kind === "line") {
      const preview = {
        x: interaction.x,
        y: interaction.y,
        x2: interaction.currentX,
        y2: interaction.currentY,
        fromId: interaction.fromId || undefined,
        route: lineRoute === "straight" ? undefined : lineRoute
      };
      if (preview.route !== "auto" && interaction.fromId) {
        const from = nodeById(interaction.fromId);
        if (from) {
          const point = DiagramData.connectorPoint(from, preview.x2, preview.y2);
          preview.x = point.x;
          preview.y = point.y;
        }
      }
      draft = svgElement("path", {
        class: "draft-preview",
        "data-draft": "true",
        "marker-end": "url(#arrowhead)",
        d: pathData(linePoints(preview))
      });
    } else if (interaction.type === "ellipse") {
      const box = normalizeBox(interaction.x, interaction.y, interaction.currentX, interaction.currentY);
      draft = svgElement("ellipse", {
        class: "draft-preview",
        "data-draft": "true",
        cx: box.x + box.w / 2,
        cy: box.y + box.h / 2,
        rx: box.w / 2,
        ry: box.h / 2
      });
    } else if (interaction.type === "diamond") {
      const box = normalizeBox(interaction.x, interaction.y, interaction.currentX, interaction.currentY);
      draft = svgElement("polygon", {
        class: "draft-preview",
        "data-draft": "true",
        points: [
          [box.x + box.w / 2, box.y],
          [box.x + box.w, box.y + box.h / 2],
          [box.x + box.w / 2, box.y + box.h],
          [box.x, box.y + box.h / 2]
        ].map(point => point.join(",")).join(" ")
      });
    } else {
      const box = normalizeBox(interaction.x, interaction.y, interaction.currentX, interaction.currentY);
      draft = svgElement("rect", {
        class: "draft-preview",
        "data-draft": "true",
        x: box.x,
        y: box.y,
        width: box.w,
        height: box.h,
        rx: 4
      });
    }
    overlayGroup.append(draft);
  }

  function renderGrid() {
    if (!gridGroup) return;
    gridGroup.replaceChildren();
    if (!showGrid) return;
    const rect = $("diagram-svg").getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const origin = screenToWorld(rect.left, rect.top);
    const extent = screenToWorld(rect.right, rect.bottom);
    const x0 = Math.floor(origin.x / GRID) * GRID;
    const y0 = Math.floor(origin.y / GRID) * GRID;
    const x1 = Math.ceil(extent.x / GRID) * GRID;
    const y1 = Math.ceil(extent.y / GRID) * GRID;
    for (let x = x0; x <= x1; x += GRID) {
      gridGroup.append(svgElement("line", {
        class: Math.round(x / GRID) % 5 === 0 ? "grid-line grid-major" : "grid-line",
        x1: x, y1: origin.y, x2: x, y2: extent.y
      }));
    }
    for (let y = y0; y <= y1; y += GRID) {
      gridGroup.append(svgElement("line", {
        class: Math.round(y / GRID) % 5 === 0 ? "grid-line grid-major" : "grid-line",
        x1: origin.x, y1: y, x2: extent.x, y2: y
      }));
    }
  }

  function appendMeasure(box) {
    const label = svgElement("text", {
      class: "measure-label",
      x: box.x + box.w,
      y: box.y + box.h + 16,
      "text-anchor": "end"
    });
    label.textContent = Math.round(box.w) + " × " + Math.round(box.h);
    overlayGroup.append(label);
  }

  function renderMeasure() {
    if (interaction && interaction.kind === "resize") {
      const node = nodeById(interaction.nodeId);
      if (node) appendMeasure(node);
      return;
    }
    if (interaction && interaction.kind === "create") {
      appendMeasure(normalizeBox(interaction.x, interaction.y, interaction.currentX, interaction.currentY));
      return;
    }
    if (!interaction && selectedIds.length === 1) {
      const node = nodeById(selectedIds[0]);
      if (isResizable(node)) appendMeasure(node);
    }
  }

  function render() {
    applyViewportTransform();
    renderGrid();
    viewportGroup.replaceChildren(...diagram.nodes.map(renderNode));
    renderSelection();
    renderDraft();
    renderMeasure();
  }

  function setSelection(ids) {
    selectedIds = [...new Set(ids)].filter(nodeId => nodeById(nodeId));
    renderSelection();
  }

  function deleteSelected() {
    if (!selectedIds.length) return;
    beginHistory();
    const removed = new Set(selectedIds);
    diagram.nodes = diagram.nodes.filter(node => !removed.has(node.id));
    for (const nodeId of removed) detachLines(nodeId);
    selectedIds = [];
    save({ history: true });
  }

  function duplicateSelection() {
    if (!selectedIds.length) return;
    beginHistory();
    selectedIds = DiagramData.duplicateNodes(diagram.nodes, selectedIds, id, 16);
    save({ history: true });
  }

  function copySelection() {
    const nodes = diagram.nodes.filter(node => selectedIds.includes(node.id));
    if (!nodes.length) return;
    clipboard = JSON.parse(JSON.stringify(nodes));
    pasteSerial = 0;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(JSON.stringify(clipboard)).catch(() => {});
    }
  }

  function viewCenter() {
    const rect = canvasWrap.getBoundingClientRect();
    return screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  function isDiagramSelection(text) {
    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) && parsed.length && parsed.every(node => node && typeof node.id === "string" && typeof node.type === "string");
    } catch (error) {
      return false;
    }
  }

  function pasteDiagram(source) {
    beginHistory();
    pasteSerial += 1;
    selectedIds = DiagramData.pasteNodes(diagram.nodes, source, id, 16 * pasteSerial);
    save({ history: true });
  }

  function addPastedText(html, plain) {
    const parsed = html ? DiagramData.runsFromHtml(html) : { text: plain || "" };
    const text = parsed.text && parsed.text.trim() ? parsed.text : (plain || "");
    if (!String(text).trim()) return;
    beginHistory();
    const center = viewCenter();
    const node = { id: id(), type: "text", x: center.x, y: center.y, text };
    if (parsed.runs && parsed.text === text) node.runs = parsed.runs;
    diagram.nodes.push(node);
    selectedIds = [node.id];
    save({ history: true });
  }

  function addImageFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const longest = Math.max(img.naturalWidth, img.naturalHeight) || 1;
        const scale = Math.min(1, 320 / longest);
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        const src = canvas.toDataURL(file.type === "image/jpeg" ? "image/jpeg" : "image/png", 0.92);
        if (src.length > 1500000) {
          notice.textContent = "That image is too large to store in this diagram.";
          return;
        }
        beginHistory();
        const center = viewCenter();
        const node = { id: id(), type: "image", x: center.x - w / 2, y: center.y - h / 2, w, h, src };
        diagram.nodes.push(node);
        selectedIds = [node.id];
        save({ history: true });
      };
      img.onerror = () => {
        notice.textContent = "Could not read that image.";
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function handlePaste(clipboardData) {
    const items = clipboardData ? Array.from(clipboardData.items || []) : [];
    const imageItem = items.find(item => item.type && item.type.indexOf("image/") === 0);
    if (imageItem) {
      const file = imageItem.getAsFile();
      if (file) addImageFile(file);
      return;
    }
    const text = clipboardData ? clipboardData.getData("text/plain") : "";
    const html = clipboardData ? clipboardData.getData("text/html") : "";
    if (text && isDiagramSelection(text)) {
      pasteDiagram(JSON.parse(text));
      return;
    }
    if ((html && html.trim()) || (text && text.trim())) {
      addPastedText(html, text);
      return;
    }
    if (clipboard && clipboard.length) pasteDiagram(clipboard);
  }

  function applyStyle(kind, value) {
    const targets = selectedIds.map(nodeById).filter(node => {
      if (!node || node.type === "text" || node.type === "image") return false;
      if (kind === "fill" && node.type === "line") return false;
      return true;
    });
    if (!targets.length) return;
    beginHistory();
    for (const node of targets) {
      if (kind === "fill" && node.type === "line") continue;
      if (value) node[kind] = value;
      else delete node[kind];
    }
    save({ history: true });
  }

  function alignSelection(edge) {
    const ids = selectedIds.filter(nodeId => {
      const node = nodeById(nodeId);
      return node && node.type !== "line";
    });
    if (ids.length < 2) return;
    beginHistory();
    DiagramData.alignNodes(diagram.nodes, ids, edge);
    save({ history: true });
  }

  function layerSelection(direction) {
    if (!selectedIds.length) return;
    beginHistory();
    DiagramData.reorderNodes(diagram.nodes, selectedIds, direction);
    save({ history: true });
  }

  function styleRun(text, run) {
    let leaf = document.createTextNode(text);
    if (!text) return null;
    if (run.size) {
      const wrap = document.createElement("span");
      wrap.style.fontSize = run.size + "px";
      wrap.append(leaf);
      leaf = wrap;
    }
    if (run.underline) {
      const wrap = document.createElement("u");
      wrap.append(leaf);
      leaf = wrap;
    }
    if (run.italic) {
      const wrap = document.createElement("i");
      wrap.append(leaf);
      leaf = wrap;
    }
    if (run.bold) {
      const wrap = document.createElement("b");
      wrap.append(leaf);
      leaf = wrap;
    }
    return leaf;
  }

  function fillRichEditor(node) {
    const editor = $("rich-editor");
    editor.replaceChildren();
    for (const run of textRuns(node)) {
      run.text.split("\n").forEach((part, index) => {
        if (index) editor.append(document.createElement("br"));
        const leaf = styleRun(part, run);
        if (leaf) editor.append(leaf);
      });
    }
  }

  function pushRun(runs, text, style) {
    text = String(text).replace(/\u200b/g, "");
    if (!text) return;
    const size = style.size || undefined;
    const last = runs[runs.length - 1];
    if (last && !!last.bold === !!style.bold && !!last.italic === !!style.italic && !!last.underline === !!style.underline && last.size === size) {
      last.text += text;
      return;
    }
    const run = { text };
    if (style.bold) run.bold = true;
    if (style.italic) run.italic = true;
    if (style.underline) run.underline = true;
    if (size) run.size = size;
    runs.push(run);
  }

  function collectEditorRuns() {
    const editor = $("rich-editor");
    const runs = [];
    function walk(node, style) {
      if (node.nodeType === Node.TEXT_NODE) {
        pushRun(runs, node.textContent, style);
        return;
      }
      if (node.nodeName === "BR") {
        pushRun(runs, "\n", style);
        return;
      }
      const parsedSize = node.style && node.style.fontSize ? Math.round(parseFloat(node.style.fontSize)) : undefined;
      const next = {
        bold: style.bold || node.nodeName === "B" || node.nodeName === "STRONG",
        italic: style.italic || node.nodeName === "I" || node.nodeName === "EM",
        underline: style.underline || node.nodeName === "U",
        size: parsedSize >= 8 && parsedSize <= 96 ? parsedSize : style.size
      };
      for (const child of node.childNodes) walk(child, next);
      if ((node.nodeName === "DIV" || node.nodeName === "P") && node.parentNode === editor) {
        const last = runs[runs.length - 1];
        if (!last || !last.text.endsWith("\n")) pushRun(runs, "\n", style);
      }
    }
    walk(editor, { bold: false, italic: false, underline: false });
    while (runs.length && runs[runs.length - 1].text.endsWith("\n")) {
      runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/\n+$/, "");
      if (!runs[runs.length - 1].text) runs.pop();
    }
    const text = runs.map(run => run.text).join("");
    const marked = runs.some(run => run.bold || run.italic || run.underline || run.size);
    return { text, runs: marked ? runs : undefined };
  }

  function insertRuns(runs) {
    const editor = $("rich-editor");
    editor.focus();
    const selection = window.getSelection();
    const range = selection && selection.rangeCount ? selection.getRangeAt(0) : null;
    const fragment = document.createDocumentFragment();
    for (const run of runs) {
      run.text.split("\n").forEach((part, index) => {
        if (index) fragment.append(document.createElement("br"));
        const leaf = styleRun(part, run);
        if (leaf) fragment.append(leaf);
      });
    }
    if (range && editor.contains(range.commonAncestorContainer)) {
      range.deleteContents();
      range.insertNode(fragment);
    } else editor.append(fragment);
  }

  function openTextDialog(node) {
    editingTextId = node.id;
    const rich = node.type === "text" || isShape(node);
    $("rich-tools").hidden = !rich;
    $("rich-editor").hidden = !rich;
    $("plain-text-label").hidden = rich;
    if (rich) fillRichEditor(node);
    else {
      textForm.reset();
      textForm.elements.text.value = node.type === "line" ? (node.label || "") : (node.text || "");
    }
    textDialog.showModal();
    if (rich) $("rich-editor").focus();
  }

  function addTextNode(world) {
    beginHistory();
    const textNode = { id: id(), type: "text", x: world.x, y: world.y, text: "Text" };
    diagram.nodes.push(textNode);
    selectedIds = [textNode.id];
    save({ history: true });
    openTextDialog(textNode);
  }

  function movable(node) {
    return node.type !== "line" || (!node.fromId && !node.toId);
  }

  function startInteraction(event) {
    if (event.button !== 0 && event.button !== 1) return;
    const world = screenToWorld(event.clientX, event.clientY);
    const target = event.target;
    const nodeId = target.closest("[data-node-id]")?.getAttribute("data-node-id");

    if (target.closest("[data-resize-handle]")) return;

    if (event.button === 1 || (event.button === 0 && effectivePanTool())) {
      event.preventDefault();
      interaction = {
        kind: "pan",
        startClientX: event.clientX,
        startClientY: event.clientY,
        originX: diagram.viewport.x,
        originY: diagram.viewport.y
      };
      canvasWrap.dataset.panning = "active";
      canvasWrap.setPointerCapture(event.pointerId);
      return;
    }

    if (currentTool === "select") {
      if (nodeId) {
        const selected = nodeById(nodeId);
        if (event.shiftKey) {
          if (selectedIds.includes(nodeId)) selectedIds = selectedIds.filter(item => item !== nodeId);
          else selectedIds.push(nodeId);
          renderSelection();
          return;
        }
        if (!selectedIds.includes(nodeId)) selectedIds = [nodeId];
        renderSelection();
        if (!movable(selected)) return;
        beginHistory();
        interaction = {
          kind: "move",
          startX: world.x,
          startY: world.y,
          origins: selectedIds.map(itemId => {
            const node = nodeById(itemId);
            return { id: itemId, x: node.x, y: node.y, x2: node.x2, y2: node.y2, movable: movable(node) };
          })
        };
        canvasWrap.setPointerCapture(event.pointerId);
      } else {
        interaction = {
          kind: "marquee",
          x: world.x,
          y: world.y,
          currentX: world.x,
          currentY: world.y,
          additive: event.shiftKey,
          base: event.shiftKey ? selectedIds.slice() : []
        };
        canvasWrap.setPointerCapture(event.pointerId);
        renderDraft();
      }
      return;
    }

    if (currentTool === "text") {
      addTextNode(world);
      return;
    }

    if (currentTool === "rect" || currentTool === "ellipse" || currentTool === "diamond" || currentTool === "line") {
      beginHistory();
      interaction = {
        kind: currentTool === "line" ? "line" : "create",
        type: currentTool,
        x: world.x,
        y: world.y,
        currentX: world.x,
        currentY: world.y,
        fromId: currentTool === "line" ? nodeIdAt(event.clientX, event.clientY) : null,
        hoverId: null
      };
      canvasWrap.setPointerCapture(event.pointerId);
      renderDraft();
    }
  }

  function startEndpoint(event, nodeId, end) {
    event.stopPropagation();
    event.preventDefault();
    beginHistory();
    const line = nodeById(nodeId);
    interaction = {
      kind: "endpoint",
      nodeId,
      end,
      hoverId: null,
      originX: line.x,
      originY: line.y,
      originX2: line.x2,
      originY2: line.y2,
      fromId: line.fromId,
      toId: line.toId
    };
    canvasWrap.setPointerCapture(event.pointerId);
  }

  function startResize(event, nodeId) {
    event.stopPropagation();
    beginHistory();
    const node = nodeById(nodeId);
    interaction = {
      kind: "resize",
      nodeId,
      originW: node.w,
      originH: node.h,
      startX: screenToWorld(event.clientX, event.clientY).x,
      startY: screenToWorld(event.clientX, event.clientY).y
    };
    canvasWrap.setPointerCapture(event.pointerId);
  }

  function moveInteraction(event) {
    if (!interaction) return;
    if (interaction.kind === "pan") {
      diagram.viewport.x = interaction.originX + (event.clientX - interaction.startClientX);
      diagram.viewport.y = interaction.originY + (event.clientY - interaction.startClientY);
      markUnsaved();
      applyViewportTransform();
      renderGrid();
      renderSelection();
      renderDraft();
      renderMeasure();
      return;
    }
    const world = screenToWorld(event.clientX, event.clientY);
    if (interaction.kind === "move") {
      let dx = world.x - interaction.startX;
      let dy = world.y - interaction.startY;
      if (snapToGrid) {
        const lead = interaction.origins.find(origin => origin.movable);
        if (lead) {
          dx = snap(lead.x + dx) - lead.x;
          dy = snap(lead.y + dy) - lead.y;
        }
      }
      for (const origin of interaction.origins) {
        if (!origin.movable) continue;
        const node = nodeById(origin.id);
        node.x = origin.x + dx;
        node.y = origin.y + dy;
        if (node.type === "line") {
          node.x2 = origin.x2 + dx;
          node.y2 = origin.y2 + dy;
        }
      }
      DiagramData.syncLineEnds(diagram.nodes);
      markUnsaved();
      render();
      return;
    }
    if (interaction.kind === "resize") {
      const node = nodeById(interaction.nodeId);
      let width = Math.max(MIN_SIZE, interaction.originW + (world.x - interaction.startX));
      let height = Math.max(MIN_SIZE, interaction.originH + (world.y - interaction.startY));
      if (snapToGrid) {
        width = Math.max(MIN_SIZE, snap(node.x + width) - node.x);
        height = Math.max(MIN_SIZE, snap(node.y + height) - node.y);
      }
      node.w = width;
      node.h = height;
      DiagramData.syncLineEnds(diagram.nodes);
      markUnsaved();
      render();
      return;
    }
    if (interaction.kind === "endpoint") {
      const line = nodeById(interaction.nodeId);
      if (interaction.end === "from") {
        delete line.fromId;
        line.x = snapToGrid ? snap(world.x) : world.x;
        line.y = snapToGrid ? snap(world.y) : world.y;
      } else {
        delete line.toId;
        line.x2 = snapToGrid ? snap(world.x) : world.x;
        line.y2 = snapToGrid ? snap(world.y) : world.y;
      }
      DiagramData.syncLineEnds(diagram.nodes);
      const blocked = interaction.end === "from" ? line.toId : line.fromId;
      interaction.hoverId = attachTarget(event.clientX, event.clientY, [line.id, blocked].filter(Boolean));
      markUnsaved();
      render();
      return;
    }
    if (interaction.kind === "marquee" || interaction.kind === "create" || interaction.kind === "line") {
      interaction.currentX = world.x;
      interaction.currentY = world.y;
      if (interaction.kind === "line") {
        interaction.hoverId = attachTarget(event.clientX, event.clientY, [interaction.fromId].filter(Boolean));
      }
      render();
    }
  }

  function endInteraction(event) {
    if (!interaction) return;
    try {
      canvasWrap.releasePointerCapture(event.pointerId);
    } catch (error) {
      /* pointer may already be released */
    }
    if (interaction.kind === "pan") {
      canvasWrap.dataset.panning = "";
      interaction = null;
      save();
      return;
    }
    if (interaction.kind === "marquee") {
      const box = rawBox(interaction.x, interaction.y, interaction.currentX, interaction.currentY);
      const hits = box.w < 3 && box.h < 3 ? [] : diagram.nodes.filter(node => intersects(selectionBox(node), box)).map(node => node.id);
      selectedIds = interaction.additive ? [...new Set(interaction.base.concat(hits))] : hits;
      interaction = null;
      render();
      return;
    }
    if (interaction.kind === "move" || interaction.kind === "resize") {
      interaction = null;
      save({ history: true });
      return;
    }
    if (interaction.kind === "endpoint") {
      const line = nodeById(interaction.nodeId);
      if (line) {
        const blocked = interaction.end === "from" ? line.toId : line.fromId;
        const target = attachTarget(event.clientX, event.clientY, [line.id, blocked].filter(Boolean));
        if (interaction.end === "from") {
          if (target) line.fromId = target;
          else delete line.fromId;
        } else if (target) line.toId = target;
        else delete line.toId;
        DiagramData.syncLineEnds(diagram.nodes);
      }
      interaction = null;
      save({ history: true });
      return;
    }
    if (interaction.kind === "create") {
      const box = normalizeBox(interaction.x, interaction.y, interaction.currentX, interaction.currentY);
      const originX = snapToGrid ? snap(box.x) : box.x;
      const originY = snapToGrid ? snap(box.y) : box.y;
      const shape = {
        id: id(),
        type: interaction.type,
        x: originX,
        y: originY,
        w: snapToGrid ? Math.max(MIN_SIZE, snap(box.x + box.w) - originX) : box.w,
        h: snapToGrid ? Math.max(MIN_SIZE, snap(box.y + box.h) - originY) : box.h,
        text: ""
      };
      diagram.nodes.push(shape);
      selectedIds = [shape.id];
      interaction = null;
      save({ history: true });
      openTextDialog(shape);
      return;
    }
    if (interaction.kind === "line") {
      const dx = interaction.currentX - interaction.x;
      const dy = interaction.currentY - interaction.y;
      if (Math.hypot(dx, dy) >= MIN_SIZE) {
        const toId = attachTarget(event.clientX, event.clientY, [interaction.fromId].filter(Boolean));
        const line = { id: id(), type: "line", x: interaction.x, y: interaction.y, x2: interaction.currentX, y2: interaction.currentY };
        if (interaction.fromId) line.fromId = interaction.fromId;
        if (toId) line.toId = toId;
        if (lineRoute !== "straight") line.route = lineRoute;
        diagram.nodes.push(line);
        DiagramData.syncLineEnds(diagram.nodes);
        selectedIds = [line.id];
      }
      interaction = null;
      save({ history: true });
    }
  }

  function cancelInteraction() {
    if (historySnapshot) {
      diagram.nodes = historySnapshot;
      historySnapshot = null;
      unsavedChanges = false;
    }
    interaction = null;
    selectedIds = [];
    if (canvasWrap) canvasWrap.dataset.panning = spacePan ? "true" : "";
    render();
  }

  function zoomAt(clientX, clientY, factor) {
    const world = screenToWorld(clientX, clientY);
    const anchor = svgRootPoint(clientX, clientY);
    const nextZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, diagram.viewport.zoom * factor));
    if (nextZoom === diagram.viewport.zoom) return;
    diagram.viewport.zoom = nextZoom;
    diagram.viewport.x = anchor.x - world.x * nextZoom;
    diagram.viewport.y = anchor.y - world.y * nextZoom;
    save();
  }

  function typing(event) {
    const tag = event.target && event.target.tagName;
    return textDialog.open || tag === "INPUT" || tag === "TEXTAREA";
  }

  canvasWrap.addEventListener("pointerdown", event => {
    canvasWrap.focus();
    if (event.target.closest("[data-resize-handle]") || event.target.closest("[data-endpoint]")) return;
    if (event.target.closest("[data-node-id]") && currentTool === "select" && event.button === 0) {
      startInteraction(event);
      return;
    }
    if (event.target.closest("[data-node-id]") && currentTool !== "select" && currentTool !== "line") return;
    startInteraction(event);
  });

  canvasWrap.addEventListener("pointermove", moveInteraction);
  canvasWrap.addEventListener("pointerup", endInteraction);
  canvasWrap.addEventListener("pointercancel", endInteraction);

  canvasWrap.addEventListener("dblclick", event => {
    const nodeId = event.target.closest("[data-node-id]")?.getAttribute("data-node-id");
    if (!nodeId) return;
    const node = nodeById(nodeId);
    if (node.type === "text" || node.type === "line" || isShape(node)) openTextDialog(node);
  });

  canvasWrap.addEventListener("wheel", event => {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
    zoomAt(event.clientX, event.clientY, factor);
  }, { passive: false });

  document.querySelectorAll(".tool-button[data-tool]").forEach(button => {
    button.addEventListener("click", () => setTool(button.dataset.tool));
  });
  document.querySelectorAll("[data-route]").forEach(button => {
    button.addEventListener("click", () => setRoute(button.dataset.route));
  });
  document.querySelectorAll("[data-align]").forEach(button => {
    button.addEventListener("click", () => alignSelection(button.dataset.align));
  });
  document.querySelectorAll("[data-fill]").forEach(button => {
    button.addEventListener("click", () => applyStyle("fill", button.dataset.fill));
  });
  document.querySelectorAll("[data-stroke]").forEach(button => {
    button.addEventListener("click", () => applyStyle("stroke", button.dataset.stroke));
  });
  $("undo-button")?.addEventListener("click", undo);
  $("redo-button")?.addEventListener("click", redo);
  $("duplicate-button")?.addEventListener("click", duplicateSelection);
  $("forward-button")?.addEventListener("click", () => layerSelection("forward"));
  $("back-button")?.addEventListener("click", () => layerSelection("back"));
  $("snap-button")?.addEventListener("click", () => {
    snapToGrid = !snapToGrid;
    $("snap-button").setAttribute("aria-pressed", String(snapToGrid));
  });
  $("grid-button")?.addEventListener("click", () => {
    showGrid = !showGrid;
    $("grid-button").setAttribute("aria-pressed", String(showGrid));
    renderGrid();
  });
  window.addEventListener("resize", () => {
    if (showGrid) renderGrid();
  });
  if (window.ResizeObserver) {
    new ResizeObserver(() => {
      if (showGrid) renderGrid();
    }).observe(canvasWrap);
  }

  window.addEventListener("keydown", event => {
    if (event.code === "Space" && !event.repeat && !typing(event)) {
      spacePan = true;
      canvasWrap.dataset.panning = "true";
      event.preventDefault();
    }
    if (typing(event)) return;
    const command = event.ctrlKey || event.metaKey;
    if (command && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (command && event.key.toLowerCase() === "y") {
      event.preventDefault();
      redo();
      return;
    }
    if (command && event.key.toLowerCase() === "d") {
      event.preventDefault();
      duplicateSelection();
      return;
    }
    if (command && event.key.toLowerCase() === "c") {
      event.preventDefault();
      copySelection();
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && selectedIds.length) {
      event.preventDefault();
      deleteSelected();
    }
    if (event.key === "Escape") cancelInteraction();
  });

  window.addEventListener("keyup", event => {
    if (event.code === "Space") {
      spacePan = false;
      if (interaction?.kind !== "pan") canvasWrap.dataset.panning = "";
    }
  });

  textForm.addEventListener("submit", event => {
    event.preventDefault();
    const node = nodeById(editingTextId);
    if (node) {
      beginHistory();
      if (node.type === "line") {
        const value = textForm.elements.text.value;
        if (value) node.label = value;
        else delete node.label;
      } else {
        const collected = collectEditorRuns();
        node.text = collected.text;
        if (collected.runs) node.runs = collected.runs;
        else delete node.runs;
        if (node.type === "text" && !node.text.trim()) {
          detachLines(node.id);
          diagram.nodes = diagram.nodes.filter(item => item.id !== node.id);
          selectedIds = selectedIds.filter(item => item !== node.id);
        }
      }
      save({ history: true });
    }
    textDialog.close();
  });

  document.querySelectorAll("[data-mark]").forEach(button => {
    button.addEventListener("mousedown", event => event.preventDefault());
    button.addEventListener("click", () => {
      $("rich-editor").focus();
      document.execCommand(button.dataset.mark);
    });
  });

  function applyFontSize(size) {
    const editor = $("rich-editor");
    editor.focus();
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount || !editor.contains(selection.anchorNode)) return;
    const range = selection.getRangeAt(0);
    const span = document.createElement("span");
    span.style.fontSize = size + "px";
    if (range.collapsed) span.append(document.createTextNode("\u200b"));
    else span.append(range.extractContents());
    range.insertNode(span);
    const next = document.createRange();
    next.selectNodeContents(span);
    next.collapse(false);
    selection.removeAllRanges();
    selection.addRange(next);
  }

  $("font-size").addEventListener("change", () => applyFontSize(Number($("font-size").value)));

  $("rich-editor").addEventListener("paste", event => {
    event.preventDefault();
    event.stopPropagation();
    const html = event.clipboardData.getData("text/html");
    const plain = event.clipboardData.getData("text/plain");
    const parsed = html ? DiagramData.runsFromHtml(html) : { text: plain || "" };
    const runs = parsed.runs || [{ text: parsed.text || plain || "" }];
    if (runs.some(run => run.text)) insertRuns(runs);
  });

  document.addEventListener("paste", event => {
    if (textDialog.open) return;
    const tag = event.target && event.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    event.preventDefault();
    handlePaste(event.clipboardData);
  });

  document.querySelectorAll(".close-dialog").forEach(button => {
    button.addEventListener("click", () => textDialog.close());
  });

  $("export-button").addEventListener("click", () => {
    try {
      const url = URL.createObjectURL(new Blob([DiagramData.exportJson(diagram)], { type: "application/json;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "orderly-diagram.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      notice.textContent = "Could not export JSON: " + error.message;
    }
  });

  $("import-button").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", async event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      const imported = DiagramData.importJson(await file.text());
      if (!confirm("Importing replaces the entire current diagram. Export a backup first if needed. Continue?")) return;
      diagram = imported;
      selectedIds = [];
      undoStack = [];
      redoStack = [];
      historySnapshot = null;
      save();
      updateHistoryButtons();
    } catch (error) {
      notice.textContent = "Could not import JSON: " + error.message + " The current diagram was not changed.";
    }
  });

  setTool("select");
  setRoute("straight");
  updateHistoryButtons();
  render();
})();
