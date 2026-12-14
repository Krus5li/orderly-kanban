"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validate, initialDiagram, exportJson, importJson, connectorPoint, syncLineEnds, elbowPoints, autoRoutePoints, runsFromHtml, alignNodes, duplicateNodes, reorderNodes } = require("../assets/js/diagram/data.js");

const sample = {
  version: 1,
  viewport: { x: 12, y: -4, zoom: 1.25 },
  nodes: [
    { id: "n1", type: "rect", x: 0, y: 0, w: 120, h: 80, text: "Step" },
    { id: "n2", type: "line", x: 10, y: 10, x2: 90, y2: 50 },
    { id: "n3", type: "text", x: 40, y: 200, text: "Hello\nWorld" }
  ]
};

test("JSON round trip preserves diagram data", () => {
  assert.deepEqual(importJson(exportJson(sample)), sample);
});

test("initial diagram is valid", () => {
  assert.deepEqual(validate(initialDiagram()), initialDiagram());
});

test("connector points sit on the facing border and round-trip with attachments", () => {
  const rect = { id: "r", type: "rect", x: 0, y: 0, w: 100, h: 50 };
  const right = connectorPoint(rect, 200, 25);
  assert.ok(Math.abs(right.x - 100) < 1e-6);
  assert.ok(Math.abs(right.y - 25) < 1e-6);
  const ellipse = { id: "e", type: "ellipse", x: 0, y: 0, w: 100, h: 50 };
  const east = connectorPoint(ellipse, 200, 25);
  assert.ok(Math.abs(east.x - 100) < 1e-6);
  assert.ok(Math.abs(east.y - 25) < 1e-6);

  const diagram = {
    version: 1,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [
      { id: "a", type: "rect", x: 0, y: 0, w: 100, h: 40, text: "" },
      { id: "b", type: "ellipse", x: 200, y: 0, w: 80, h: 40 },
      { id: "l", type: "line", x: 0, y: 0, x2: 0, y2: 0, fromId: "a", toId: "b" }
    ]
  };
  assert.deepEqual(importJson(exportJson(diagram)), diagram);
  syncLineEnds(diagram.nodes);
  assert.ok(Math.abs(diagram.nodes[2].x - 100) < 1e-6);
  assert.ok(Math.abs(diagram.nodes[2].y - 20) < 1e-6);
  assert.ok(Math.abs(diagram.nodes[2].x2 - 200) < 1e-6);
  assert.ok(Math.abs(diagram.nodes[2].y2 - 20) < 1e-6);
  assert.throws(() => validate({
    ...diagram,
    nodes: diagram.nodes.map(node => node.id === "l" ? { ...node, toId: "missing" } : node)
  }), /existing shape/);
  assert.throws(() => validate({
    ...diagram,
    nodes: diagram.nodes.concat([{ id: "l2", type: "line", x: 0, y: 0, x2: 8, y2: 8, fromId: "l" }])
  }), /another line/);
});

test("diamonds, elbow routes, colors, duplicate, and align", () => {
  const diamond = { id: "d", type: "diamond", x: 0, y: 0, w: 100, h: 50, text: "" };
  const tip = connectorPoint(diamond, 200, 25);
  assert.ok(Math.abs(tip.x - 100) < 1e-6);
  assert.ok(Math.abs(tip.y - 25) < 1e-6);
  assert.deepEqual(elbowPoints({ x: 0, y: 0, x2: 10, y2: 20 }), [
    { x: 0, y: 0 },
    { x: 0, y: 20 },
    { x: 10, y: 20 }
  ]);

  const styled = {
    version: 1,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [
      { id: "a", type: "rect", x: 0, y: 0, w: 40, h: 20, text: "", fill: "#ff0000", stroke: "#112233" },
      { id: "b", type: "diamond", x: 80, y: 10, w: 30, h: 30, text: "Go" },
      { id: "l", type: "line", x: 0, y: 0, x2: 8, y2: 8, route: "elbow", label: "yes", stroke: "#336699", fromId: "a", toId: "b" }
    ]
  };
  assert.deepEqual(importJson(exportJson(styled)), styled);
  assert.throws(() => validate({ ...styled, nodes: [{ ...styled.nodes[2], route: "curve" }] }), /route/);
  assert.throws(() => validate({ ...styled, nodes: [{ ...styled.nodes[0], fill: "red" }] }), /#rrggbb/);

  const board = {
    nodes: [
      { id: "a", type: "rect", x: 0, y: 0, w: 40, h: 20, text: "" },
      { id: "b", type: "rect", x: 80, y: 30, w: 20, h: 20, text: "" },
      { id: "l", type: "line", x: 40, y: 10, x2: 80, y2: 40, fromId: "a", toId: "b" }
    ]
  };
  const copied = duplicateNodes(board.nodes, ["a", "l"], (() => { let n = 0; return () => "c" + (++n); })(), 16);
  assert.deepEqual(copied, ["c1", "c2"]);
  const lineCopy = board.nodes.find(node => node.id === "c2");
  assert.equal(lineCopy.fromId, "c1");
  assert.equal(lineCopy.toId, undefined);
  assert.equal(lineCopy.x, 56);

  alignNodes(board.nodes, ["a", "b"], "left");
  assert.equal(board.nodes[0].x, 0);
  assert.equal(board.nodes[1].x, 0);
  reorderNodes(board.nodes, ["a"], "forward");
  assert.equal(board.nodes[0].id, "b");
  assert.equal(board.nodes[1].id, "a");
});

test("rich text, images, and auto routes", () => {
  const rich = {
    version: 1,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [{ id: "t", type: "text", x: 0, y: 0, text: "Hi", runs: [{ text: "H", bold: true }, { text: "i", italic: true }] }]
  };
  assert.deepEqual(importJson(exportJson(rich)), rich);
  assert.throws(() => validate({ ...rich, nodes: [{ ...rich.nodes[0], runs: [{ text: "Hello" }] }] }), /match the text/);
  const parsed = runsFromHtml("<div>Hello <b>there</b></div><p>One</p><p>Two</p>");
  assert.equal(parsed.text, "Hello there\nOne\nTwo");
  assert.deepEqual(parsed.runs[1], { text: "there", bold: true });
  const sized = runsFromHtml('<span style="font-size: 24px">Big</span>');
  assert.equal(sized.text, "Big");
  assert.equal(sized.runs[0].size, 24);
  const shape = {
    version: 1,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [{ id: "s", type: "rect", x: 0, y: 0, w: 80, h: 40, text: "Go", runs: [{ text: "Go", bold: true, size: 24 }] }]
  };
  assert.deepEqual(importJson(exportJson(shape)), shape);
  assert.throws(() => validate({ ...shape, nodes: [{ ...shape.nodes[0], runs: [{ text: "Go", size: 4 }] }] }), /size/);

  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const image = { version: 1, viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ id: "i", type: "image", x: 1, y: 2, w: 20, h: 10, src: png }] };
  assert.deepEqual(importJson(exportJson(image)), image);
  assert.throws(() => validate({ ...image, nodes: [{ ...image.nodes[0], src: "https://example.com/a.png" }] }), /data URL/);

  const sideBySide = [
    { id: "a", type: "rect", x: 0, y: 0, w: 100, h: 40, text: "" },
    { id: "b", type: "rect", x: 200, y: 20, w: 80, h: 40, text: "" },
    { id: "l", type: "line", x: 0, y: 0, x2: 1, y2: 1, fromId: "a", toId: "b", route: "auto" }
  ];
  const through = autoRoutePoints(sideBySide[2], sideBySide);
  assert.equal(through[0].x, 100);
  assert.equal(through[0].y, 20);
  assert.equal(through[through.length - 1].x, 200);
  assert.equal(through[through.length - 1].y, 40);
  for (let index = 1; index < through.length; index++) {
    assert.ok(through[index].x === through[index - 1].x || through[index].y === through[index - 1].y);
    assert.ok(through[index].x >= 100 && through[index].x <= 200);
  }
  syncLineEnds(sideBySide);
  assert.equal(sideBySide[2].x, 100);
  assert.equal(sideBySide[2].x2, 200);

  const tight = [
    { id: "a", type: "rect", x: 0, y: 0, w: 100, h: 40, text: "" },
    { id: "b", type: "rect", x: 110, y: 0, w: 80, h: 40, text: "" }
  ];
  const around = autoRoutePoints({ type: "line", x: 0, y: 0, x2: 1, y2: 1, fromId: "a", toId: "b", route: "auto" }, tight);
  assert.equal(around[0].x, 100);
  assert.equal(around[around.length - 1].x, 110);
  assert.ok(around.some(point => point.y < 0 || point.y > 40));
  for (let index = 1; index < around.length; index++) {
    assert.ok(around[index].x === around[index - 1].x || around[index].y === around[index - 1].y);
  }
});

test("invalid diagrams are rejected", () => {
  assert.throws(() => validate({ ...sample, version: 2 }), /version/);
  assert.throws(() => validate({ ...sample, nodes: [{ ...sample.nodes[0], w: 0 }] }), /width/);
  assert.throws(() => validate({ ...sample, nodes: [sample.nodes[0], sample.nodes[0]] }), /unique/);
  assert.throws(() => importJson("{"), /JSON/);
});