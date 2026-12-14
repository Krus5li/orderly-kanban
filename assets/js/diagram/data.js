(function (root) {
  "use strict";

  const VERSION = 1;
  const NODE_TYPES = new Set(["rect", "ellipse", "diamond", "text", "line", "image"]);
  const SHAPE_TYPES = new Set(["rect", "ellipse", "diamond"]);
  const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
  const IMAGE_SRC = /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/]+={0,2}$/i;
  const MAX_IMAGE_SRC = 1500000;
  const ROUTE_GAP = 16;
  const BLOCK_TAGS = new Set(["p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"]);
  const MARK_TAGS = { b: "bold", strong: "bold", i: "italic", em: "italic", u: "underline" };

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
      if (SHAPE_TYPES.has(node.type)) {
        if (!isFiniteNumber(node.w) || !isFiniteNumber(node.h) || node.w <= 0 || node.h <= 0) {
          throw new Error("Shapes must have positive width and height.");
        }
        if (node.text !== undefined && typeof node.text !== "string") throw new Error("Shape text must be a string.");
        checkRuns(node);
        checkColor(node.fill, "Fill");
        checkColor(node.stroke, "Stroke");
      } else if (node.type === "image") {
        if (!isFiniteNumber(node.w) || !isFiniteNumber(node.h) || node.w <= 0 || node.h <= 0) {
          throw new Error("Images must have positive width and height.");
        }
        if (typeof node.src !== "string" || node.src.length > MAX_IMAGE_SRC || !IMAGE_SRC.test(node.src)) {
          throw new Error("Image source must be a png, jpeg, gif, or webp data URL.");
        }
        if (node.text !== undefined || node.fill !== undefined || node.stroke !== undefined || node.runs !== undefined) {
          throw new Error("Images do not have text, fill, or stroke.");
        }
      } else if (node.type === "text") {
        if (typeof node.text !== "string") throw new Error("Text nodes must have a text string.");
        if (node.fill !== undefined || node.stroke !== undefined) throw new Error("Text nodes do not have fill or stroke.");
        checkRuns(node);
      } else if (node.type === "line") {
        if (!isFiniteNumber(node.x2) || !isFiniteNumber(node.y2)) throw new Error("Lines must have numeric end coordinates.");
        for (const end of ["fromId", "toId"]) {
          if (node[end] === undefined) continue;
          if (typeof node[end] !== "string" || !node[end].trim()) throw new Error("Line attachments must be shape ids.");
        }
        if (node.fromId && node.toId && node.fromId === node.toId) {
          throw new Error("A line cannot attach both ends to the same shape.");
        }
        if (node.route !== undefined && node.route !== "straight" && node.route !== "elbow" && node.route !== "auto") {
          throw new Error("Line route must be straight, elbow, or auto.");
        }
        if (node.runs !== undefined) throw new Error("Line labels are plain text.");
        if (node.label !== undefined && typeof node.label !== "string") throw new Error("Line labels must be text.");
        if (node.fill !== undefined) throw new Error("Lines do not have a fill.");
        checkColor(node.stroke, "Stroke");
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

  function checkColor(value, label) {
    if (value === undefined) return;
    if (typeof value !== "string" || !HEX_COLOR.test(value)) throw new Error(label + " must be a #rrggbb color.");
  }

  function checkRuns(node) {
    if (node.runs === undefined) return;
    if (!Array.isArray(node.runs) || !node.runs.length) throw new Error("Text runs must be a non-empty list.");
    let joined = "";
    for (const run of node.runs) {
      if (!run || typeof run.text !== "string") throw new Error("Each text run must have text.");
      for (const flag of ["bold", "italic", "underline"]) {
        if (run[flag] !== undefined && run[flag] !== true) throw new Error("Text run styles must be true when set.");
      }
      if (run.size !== undefined && (!isFiniteNumber(run.size) || run.size < 8 || run.size > 96)) {
        throw new Error("Text size must be between 8 and 96.");
      }
      joined += run.text;
    }
    if (joined !== node.text) throw new Error("Text runs must match the text.");
  }

  function decodeEntities(text) {
    return text
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, "\"")
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&#(\d+);/g, (_, value) => String.fromCodePoint(Number(value)))
      .replace(/&#x([0-9a-f]+);/gi, (_, value) => String.fromCodePoint(parseInt(value, 16)));
  }

  function styleMarks(tag) {
    const quoted = /style\s*=\s*"([^"]*)"/i.exec(tag) || /style\s*=\s*'([^']*)'/i.exec(tag);
    const css = quoted ? quoted[1].toLowerCase() : "";
    const sized = /font-size\s*:\s*(\d+(?:\.\d+)?)px/.exec(css);
    const size = sized ? Math.round(Number(sized[1])) : undefined;
    return {
      bold: /font-weight\s*:\s*(bold|[6-9]00)/.test(css),
      italic: /font-style\s*:\s*italic/.test(css),
      underline: /text-decoration[^;]*underline/.test(css),
      size: size >= 8 && size <= 96 ? size : undefined
    };
  }

  function runsFromHtml(html) {
    const src = String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "");
    const parts = src.split(/(<[^>]*>)/);
    const stack = [];
    const pieces = [];
    let atLineStart = true;
    function marks() {
      const style = { bold: false, italic: false, underline: false, size: undefined };
      for (const item of stack) {
        if (item.bold) style.bold = true;
        if (item.italic) style.italic = true;
        if (item.underline) style.underline = true;
        if (item.size) style.size = item.size;
      }
      return style;
    }
    function add(text) {
      if (!text) return;
      const style = marks();
      const last = pieces[pieces.length - 1];
      if (last && !!last.bold === style.bold && !!last.italic === style.italic && !!last.underline === style.underline && last.size === style.size) last.text += text;
      else {
        const run = { text };
        if (style.bold) run.bold = true;
        if (style.italic) run.italic = true;
        if (style.underline) run.underline = true;
        if (style.size) run.size = style.size;
        pieces.push(run);
      }
      atLineStart = text.endsWith("\n");
    }
    function newline() {
      if (!pieces.length || atLineStart) return;
      add("\n");
    }
    for (const part of parts) {
      if (!part) continue;
      if (!part.startsWith("<")) {
        let text = decodeEntities(part).replace(/\s+/g, " ");
        if (atLineStart) text = text.replace(/^ /, "");
        add(text);
        continue;
      }
      const name = (/^<\/?\s*([a-z0-9]+)/i.exec(part) || [])[1];
      if (!name) continue;
      const tag = name.toLowerCase();
      const closed = /^<\s*\//.test(part);
      if (tag === "br") {
        add("\n");
        continue;
      }
      if (BLOCK_TAGS.has(tag)) {
        newline();
        continue;
      }
      const mark = MARK_TAGS[tag];
      if (mark) {
        if (closed) {
          for (let index = stack.length - 1; index >= 0; index--) {
            if (stack[index].tag === tag) {
              stack.splice(index, 1);
              break;
            }
          }
        } else stack.push({ tag, bold: mark === "bold", italic: mark === "italic", underline: mark === "underline", size: undefined });
        continue;
      }
      if (tag === "span") {
        if (closed) {
          for (let index = stack.length - 1; index >= 0; index--) {
            if (stack[index].tag === "span") {
              stack.splice(index, 1);
              break;
            }
          }
        } else {
          const style = styleMarks(part);
          stack.push({ tag: "span", bold: style.bold, italic: style.italic, underline: style.underline, size: style.size });
        }
      }
    }
    while (pieces.length && pieces[pieces.length - 1].text.endsWith("\n")) {
      pieces[pieces.length - 1].text = pieces[pieces.length - 1].text.replace(/\n+$/, "");
      if (!pieces[pieces.length - 1].text) pieces.pop();
    }
    const text = pieces.map(piece => piece.text).join("");
    const marked = pieces.some(piece => piece.bold || piece.italic || piece.underline || piece.size);
    return { text, runs: marked ? pieces : undefined };
  }

  function textBox(node) {
    const runs = Array.isArray(node.runs) && node.runs.map(run => run.text).join("") === node.text
      ? node.runs
      : [{ text: node.text || "" }];
    const widths = [0];
    const sizes = [14];
    let line = 0;
    for (const run of runs) {
      String(run.text).split("\n").forEach((part, index) => {
        if (index) {
          line += 1;
          widths[line] = 0;
          sizes[line] = 14;
        }
        const size = run.size || 14;
        widths[line] += part.length * size * 0.56;
        sizes[line] = Math.max(sizes[line] || 14, size);
      });
    }
    return {
      x: node.x,
      y: node.y,
      w: Math.max(40, ...widths),
      h: Math.max(24, sizes.reduce((sum, size) => sum + size + 6, 8))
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
    if (node.type === "diamond") return diamondPoint(node, towardX, towardY);
    if (node.type === "text") return borderPoint(textBox(node), towardX, towardY, false);
    return borderPoint(node, towardX, towardY, false);
  }

  function diamondPoint(node, towardX, towardY) {
    const cx = node.x + node.w / 2;
    const cy = node.y + node.h / 2;
    const dx = towardX - cx;
    const dy = towardY - cy;
    const rx = node.w / 2;
    const ry = node.h / 2;
    if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return { x: cx + rx, y: cy };
    const scale = 1 / (Math.abs(dx) / rx + Math.abs(dy) / ry);
    return { x: cx + dx * scale, y: cy + dy * scale };
  }

  function elbowPoints(line) {
    return [
      { x: line.x, y: line.y },
      { x: line.x, y: line.y2 },
      { x: line.x2, y: line.y2 }
    ];
  }

  function facingSide(box, toward) {
    const dx = toward.x - (box.x + box.w / 2);
    const dy = toward.y - (box.y + box.h / 2);
    if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
    return dy >= 0 ? "bottom" : "top";
  }

  function portOn(box, side) {
    if (side === "left") return { x: box.x, y: box.y + box.h / 2, dx: -1, dy: 0 };
    if (side === "right") return { x: box.x + box.w, y: box.y + box.h / 2, dx: 1, dy: 0 };
    if (side === "top") return { x: box.x + box.w / 2, y: box.y, dx: 0, dy: -1 };
    return { x: box.x + box.w / 2, y: box.y + box.h, dx: 0, dy: 1 };
  }

  function freePort(point, other) {
    const dx = other.x - point.x;
    const dy = other.y - point.y;
    if (Math.abs(dx) >= Math.abs(dy)) return { x: point.x, y: point.y, dx: dx >= 0 ? 1 : -1, dy: 0 };
    return { x: point.x, y: point.y, dx: 0, dy: dy >= 0 ? 1 : -1 };
  }

  function simplifyPath(points) {
    const result = [];
    for (const point of points) {
      const last = result[result.length - 1];
      if (last && last.x === point.x && last.y === point.y) continue;
      const previous = result[result.length - 2];
      if (previous && last && ((previous.x === last.x && last.x === point.x) || (previous.y === last.y && last.y === point.y))) {
        result[result.length - 1] = { x: point.x, y: point.y };
        continue;
      }
      result.push({ x: point.x, y: point.y });
    }
    return result;
  }

  function unionBounds(start, end, fromBox, toBox) {
    const boxes = [fromBox, toBox].filter(Boolean);
    if (!boxes.length) {
      const x = Math.min(start.x, end.x);
      const y = Math.min(start.y, end.y);
      return { x, y, w: Math.max(start.x, end.x) - x, h: Math.max(start.y, end.y) - y };
    }
    const x = Math.min.apply(null, boxes.map(box => box.x));
    const y = Math.min.apply(null, boxes.map(box => box.y));
    const right = Math.max.apply(null, boxes.map(box => box.x + box.w));
    const bottom = Math.max.apply(null, boxes.map(box => box.y + box.h));
    return { x, y, w: right - x, h: bottom - y };
  }

  function orthogonalJoin(start, end, fromBox, toBox) {
    const stub = port => ({ x: port.x + port.dx * ROUTE_GAP, y: port.y + port.dy * ROUTE_GAP });
    const horizontal = start.dx !== 0 && end.dx === -start.dx;
    const vertical = start.dy !== 0 && end.dy === -start.dy;
    const gap = horizontal ? start.dx * (end.x - start.x) : start.dy * (end.y - start.y);
    if ((horizontal || vertical) && gap >= ROUTE_GAP * 2) {
      const first = stub(start);
      const second = stub(end);
      if (horizontal) {
        const mid = (first.x + second.x) / 2;
        return [start, first, { x: mid, y: first.y }, { x: mid, y: second.y }, second, end];
      }
      const mid = (first.y + second.y) / 2;
      return [start, first, { x: first.x, y: mid }, { x: second.x, y: mid }, second, end];
    }
    if (horizontal || vertical) {
      const bounds = unionBounds(start, end, fromBox, toBox);
      if (horizontal) {
        const above = Math.min(start.y, end.y) - bounds.y;
        const below = bounds.y + bounds.h - Math.max(start.y, end.y);
        const channel = above <= below ? bounds.y - ROUTE_GAP : bounds.y + bounds.h + ROUTE_GAP;
        return [start, { x: start.x, y: channel }, { x: end.x, y: channel }, end];
      }
      const left = Math.min(start.x, end.x) - bounds.x;
      const right = bounds.x + bounds.w - Math.max(start.x, end.x);
      const channel = left <= right ? bounds.x - ROUTE_GAP : bounds.x + bounds.w + ROUTE_GAP;
      return [start, { x: channel, y: start.y }, { x: channel, y: end.y }, end];
    }
    const first = stub(start);
    if (start.dx !== 0) return [start, first, { x: first.x, y: end.y }, end];
    return [start, first, { x: end.x, y: first.y }, end];
  }

  function autoRoutePoints(line, nodes) {
    const byId = new Map((nodes || []).map(node => [node.id, node]));
    const fromNode = line.fromId ? byId.get(line.fromId) : null;
    const toNode = line.toId ? byId.get(line.toId) : null;
    const fromBox = fromNode && fromNode.type !== "line" ? shapeBox(fromNode) : null;
    const toBox = toNode && toNode.type !== "line" ? shapeBox(toNode) : null;
    if (!fromBox && !toBox) {
      return simplifyPath([
        { x: line.x, y: line.y },
        { x: line.x2, y: line.y },
        { x: line.x2, y: line.y2 }
      ]);
    }
    const fromCenter = fromBox ? { x: fromBox.x + fromBox.w / 2, y: fromBox.y + fromBox.h / 2 } : { x: line.x, y: line.y };
    const toCenter = toBox ? { x: toBox.x + toBox.w / 2, y: toBox.y + toBox.h / 2 } : { x: line.x2, y: line.y2 };
    const start = fromBox ? portOn(fromBox, facingSide(fromBox, toCenter)) : freePort({ x: line.x, y: line.y }, toCenter);
    const end = toBox ? portOn(toBox, facingSide(toBox, fromCenter)) : freePort({ x: line.x2, y: line.y2 }, fromCenter);
    return simplifyPath(orthogonalJoin(start, end, fromBox, toBox));
  }

  function shapeBox(node, nodes) {
    if (node.type === "text") return textBox(node);
    if (node.type === "line") {
      let points;
      if (node.route === "elbow") points = elbowPoints(node);
      else if (node.route === "auto") points = autoRoutePoints(node, nodes || []);
      else points = [{ x: node.x, y: node.y }, { x: node.x2, y: node.y2 }];
      const xs = points.map(point => point.x);
      const ys = points.map(point => point.y);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    }
    return { x: node.x, y: node.y, w: node.w, h: node.h };
  }

  function alignNodes(nodes, ids, edge) {
    const selected = nodes.filter(node => ids.includes(node.id) && node.type !== "line");
    if (selected.length < 2) return nodes;
    const boxes = selected.map(shapeBox);
    const left = Math.min(...boxes.map(box => box.x));
    const top = Math.min(...boxes.map(box => box.y));
    const right = Math.max(...boxes.map(box => box.x + box.w));
    const bottom = Math.max(...boxes.map(box => box.y + box.h));
    const midX = (left + right) / 2;
    const midY = (top + bottom) / 2;
    selected.forEach((node, index) => {
      const box = boxes[index];
      if (edge === "left") node.x += left - box.x;
      else if (edge === "right") node.x += right - (box.x + box.w);
      else if (edge === "center") node.x += midX - (box.x + box.w / 2);
      else if (edge === "top") node.y += top - box.y;
      else if (edge === "bottom") node.y += bottom - (box.y + box.h);
      else if (edge === "middle") node.y += midY - (box.y + box.h / 2);
    });
    return syncLineEnds(nodes);
  }

  function reorderNodes(nodes, ids, direction) {
    const selected = new Set(ids);
    if (direction === "forward") {
      for (let index = nodes.length - 2; index >= 0; index--) {
        if (selected.has(nodes[index].id) && !selected.has(nodes[index + 1].id)) {
          const next = nodes[index + 1];
          nodes[index + 1] = nodes[index];
          nodes[index] = next;
        }
      }
    } else {
      for (let index = 1; index < nodes.length; index++) {
        if (selected.has(nodes[index].id) && !selected.has(nodes[index - 1].id)) {
          const previous = nodes[index - 1];
          nodes[index - 1] = nodes[index];
          nodes[index] = previous;
        }
      }
    }
    return nodes;
  }

  function pasteNodes(nodes, sourceNodes, createId, offset) {
    const map = new Map(sourceNodes.map(node => [node.id, createId()]));
    const copies = sourceNodes.map(node => {
      const copy = Object.assign({}, node, { id: map.get(node.id), x: node.x + offset, y: node.y + offset });
      if (node.type === "line") {
        copy.x2 = node.x2 + offset;
        copy.y2 = node.y2 + offset;
        if (copy.fromId && map.has(copy.fromId)) copy.fromId = map.get(copy.fromId);
        else delete copy.fromId;
        if (copy.toId && map.has(copy.toId)) copy.toId = map.get(copy.toId);
        else delete copy.toId;
      }
      return copy;
    });
    nodes.push.apply(nodes, copies);
    return copies.map(copy => copy.id);
  }

  function duplicateNodes(nodes, ids, createId, offset) {
    const idSet = new Set(ids);
    return pasteNodes(nodes, nodes.filter(node => idSet.has(node.id)), createId, offset);
  }

  function syncLineEnds(nodes) {
    const byId = new Map(nodes.map(node => [node.id, node]));
    for (const line of nodes) {
      if (line.type !== "line") continue;
      if (line.route === "auto") {
        const points = autoRoutePoints(line, nodes);
        line.x = points[0].x;
        line.y = points[0].y;
        line.x2 = points[points.length - 1].x;
        line.y2 = points[points.length - 1].y;
        continue;
      }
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

  const api = {
    VERSION, validate, initialDiagram, exportJson, importJson, connectorPoint, syncLineEnds,
    elbowPoints, autoRoutePoints, runsFromHtml, shapeBox, alignNodes, reorderNodes, duplicateNodes, pasteNodes
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.DiagramData = api;
})(globalThis);