"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validate, exportCsv, importCsv } = require("../assets/js/board/data.js");

const board = {
  columns: [{ id: "c1", name: "To Do" }, { id: "c2", name: "Empty, column" }],
  tickets: [{ id: "t1", columnId: "c1", title: 'Fix "it", please', project: "Project A", increment: "PI 1", description: "First line\nSecond line", owner: "", dueDate: "2028-02-29", archived: false }]
};

test("CSV preserves fields, quoting, ordering and empty columns", () => {
  assert.deepEqual(importCsv(exportCsv(board)), board);
  assert.deepEqual(importCsv("\uFEFF" + exportCsv(board)), board);
});

test("CSV supports a board without tickets and optional ticket fields", () => {
  const minimal = { columns: [{ id: "c", name: "Only" }], tickets: [] };
  assert.deepEqual(importCsv(exportCsv(minimal)), minimal);
  minimal.tickets.push({ id: "t", columnId: "c", title: "Title", project: "", increment: "", description: "", owner: "", dueDate: "", archived: false });
  assert.deepEqual(importCsv(exportCsv(minimal)), minimal);
});

test("invalid CSV is rejected rather than producing a partial board", () => {
  const csv = exportCsv(board);
  assert.throws(() => importCsv(csv.replace("board,2", "board,9")), /version/);
  assert.throws(() => importCsv(csv.replace("ticket,t1", "ticket,t1,unexpected")), /fields/);
  assert.throws(() => importCsv(csv.replace("ticket,t1,,c1", "ticket,t1,,missing")), /existing column/);
  assert.throws(() => importCsv(csv.replace('Fix ""it"", please"', 'Fix ""it"", please')), /quot/);
  assert.throws(() => importCsv(csv.replace("column,c1,To Do,,,,,,,,0", "column,c1,To Do,,,,,,,,1")), /positions/);
});

test("invalid dates and duplicate IDs are rejected", () => {
  assert.throws(() => validate({ ...board, tickets: [{ ...board.tickets[0], dueDate: "2027-02-29" }] }), /valid dates/);
  assert.throws(() => validate({ ...board, tickets: [board.tickets[0], board.tickets[0]] }), /unique IDs/);
  assert.throws(() => validate({ ...board, tickets: [{ ...board.tickets[0], archived: "false" }] }), /archived/);
});

test("version 1 CSV imports with archived false and version 2 keeps archived true", () => {
  const legacy = [
    "type,id,name,column_id,title,project,increment,description,owner,due_date,position",
    "board,1,,,,,,,,,",
    "column,c1,Backlog,,,,,,,,0",
    "ticket,t1,,c1,Title,Proj,,,,,0",
    ""
  ].join("\r\n");
  const imported = importCsv(legacy);
  assert.equal(imported.tickets[0].archived, false);
  assert.equal(imported.columns[0].name, "Backlog");

  const archived = {
    columns: [{ id: "c", name: "Done" }],
    tickets: [{ id: "t", columnId: "c", title: "Shipped", project: "", increment: "", description: "", owner: "", dueDate: "", archived: true }]
  };
  assert.deepEqual(importCsv(exportCsv(archived)), archived);

  const missing = { columns: board.columns.map(column => ({ ...column })), tickets: [{ ...board.tickets[0] }] };
  delete missing.tickets[0].archived;
  assert.equal(validate(missing).tickets[0].archived, false);
});
