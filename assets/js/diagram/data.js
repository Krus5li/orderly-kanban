(function (root) {
  "use strict";

  const VERSION = 1;
  const NODE_TYPES = new Set(["rect", "ellipse", "text", "line"]);

  function isFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function validate(diagram) {
    if (!diagram || diagram.version !== VERSION) {
      throw new Error("Diagram must be version " + VERSION + ".");
    }
    const viewport = diagram.viewport;
    if (!viewport || !isFiniteNumber(viewport.x) || !isFiniteNumber(viewport.y) || !isFiniteNumber(viewport.zoom) || viewport.zoom <= 0) {
      throw new Error("Diagram viewport must have numeric x, y, and a positive zoom.");
    }
    if (!Array.isArray(diagram.nodes)) throw new Error("Diagram must have a nodes array.");
    const ids = new Set();
    for (const node of diagram.nodes) {
      if (!node || typeof node.id !== "string" || !node.id.trim() || ids.has(node.id)) {
        throw new Error("Nodes must have unique non-empty ids.");
      }
      if (!NODE_TYPES.has(node.type)) throw new Error("Unknown node type.");
      if (!isFiniteNumber(node.x) || !isFiniteNumber(node.y)) throw new Error("Nodes must have numeric x and y.");
      if (node.type === "rect" || node.type === "ellipse") {
        if (!isFiniteNumber(node.w) || !isFiniteNumber(node.h) || node.w <= 0 || node.h <= 0) {
          throw new Error("Shapes must have positive width and height.");
        }
        if (node.text !== undefined && typeof node.text !== "string") throw new Error("Shape text must be a string.");
      } else if (node.type === "text") {
        if (typeof node.text !== "string") throw new Error("Text nodes must have a text string.");
      } else if (node.type === "line") {
        if (!isFiniteNumber(node.x2) || !isFiniteNumber(node.y2)) throw new Error("Lines must have numeric end coordinates.");
        for (const end of ["fromId", "toId"]) {
          if (node[end] === undefined) continue;
          if (typeof node[end] !== "string" || !node[end].trim()) throw new Error("Line attachments must be shape ids.");
        }
        if (node.fromId && node.toId && node.fromId === node.toId) {
          throw new Error("A line cannot attach both ends to the same shape.");
        }
      }
      ids.add(node.id);
    }
    const byId = new Map(diagram.nodes.map(node => [node.id, node]));
    for (const node of diagram.nodes) {
      if (node.type !== "line") continue;
      for (const end of ["fromId", "toId"]) {
        if (!node[end]) continue;
        if (node[end] === node.id) throw new Error("A line cannot attach to itself.");
        const target = byId.get(node[end]);
        if (!target) throw new Error("A line attachment must point at an existing shape.");
        if (target.type === "line") throw new Error("A line cannot attach to another line.");
      }
    }
    return diagram;
  }

  function textBox(node) {
    const lines = node.text.split("\n");
    return {
      x: node.x,
      y: node.y,
      w: Math.max(40, node.text.length * 8),
      h: Math.max(24, lines.length * 18 + 8)
    };
  }

  function nodeCenter(node) {
    if (node.type === "text") {
      const box = textBox(node);
      return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    }
    return { x: node.x + node.w / 2, y: node.y + node.h / 2 };
  }

  function borderPoint(box, towardX, towardY, elliptical) {
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const dx = towardX - cx;
    const dy = towardY - cy;
    const rx = box.w / 2;
    const ry = box.h / 2;
    if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return { x: cx + rx, y: cy };
    if (elliptical) {
      const scale = 1 / Math.sqrt((dx / rx) ** 2 + (dy / ry) ** 2);
      return { x: cx + dx * scale, y: cy + dy * scale };
    }
    const scaleX = dx === 0 ? Infinity : rx / Math.abs(dx);
    const scaleY = dy === 0 ? Infinity : ry / Math.abs(dy);
    const scale = Math.min(scaleX, scaleY);
    return { x: cx + dx * scale, y: cy + dy * scale };
  }

  function connectorPoint(node, towardX, towardY) {
    if (node.type === "ellipse") return borderPoint(node, towardX, towardY, true);
    if (node.type === "text") return borderPoint(textBox(node), towardX, towardY, false);
    return borderPoint(node, towardX, towardY, false);
  }

  function syncLineEnds(nodes) {
    const byId = new Map(nodes.map(node => [node.id, node]));
    for (const line of nodes) {
      if (line.type !== "line") continue;
      const from = line.fromId ? byId.get(line.fromId) : null;
      const to = line.toId ? byId.get(line.toId) : null;
      const fromTarget = to ? nodeCenter(to) : { x: line.x2, y: line.y2 };
      const toTarget = from ? nodeCenter(from) : { x: line.x, y: line.y };
      if (from && from.type !== "line") {
        const point = connectorPoint(from, fromTarget.x, fromTarget.y);
        line.x = point.x;
        line.y = point.y;
      }
      if (to && to.type !== "line") {
        const point = connectorPoint(to, toTarget.x, toTarget.y);
        line.x2 = point.x;
        line.y2 = point.y;
      }
    }
    return nodes;
  }

  function initialDiagram() {
    return { version: VERSION, viewport: { x: 0, y: 0, zoom: 1 }, nodes: [] };
  }

  function exportJson(diagram) {
    return JSON.stringify(validate(diagram), null, 2) + "\n";
  }

  function importJson(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error("Invalid JSON: " + error.message);
    }
    return validate(parsed);
  }

  const api = { VERSION, validate, initialDiagram, exportJson, importJson, connectorPoint, syncLineEnds };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.DiagramData = api;
})(globalThis);