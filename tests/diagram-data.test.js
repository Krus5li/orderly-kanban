"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validate, initialDiagram, exportJson, importJson, connectorPoint, syncLineEnds } = require("../assets/js/diagram/data.js");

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

test("invalid diagrams are rejected", () => {
  assert.throws(() => validate({ ...sample, version: 2 }), /version/);
  assert.throws(() => validate({ ...sample, nodes: [{ ...sample.nodes[0], w: 0 }] }), /width/);
  assert.throws(() => validate({ ...sample, nodes: [sample.nodes[0], sample.nodes[0]] }), /unique/);
  assert.throws(() => importJson("{"), /JSON/);
});