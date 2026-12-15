import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fitContents,
  initialView,
  maxZoom,
  minZoom,
  screenToWorld,
  worldToScreen,
  zoomAt,
} from "../lib/viewport.ts";

function close(actual, expected) {
  for (const axis of ["x", "y"]) {
    assert.ok(
      Math.abs(actual[axis] - expected[axis]) < 1e-8,
      `${axis}: ${actual[axis]} differs from ${expected[axis]}`,
    );
  }
}

test("world and viewport coordinates round trip with negative and fractional offsets", () => {
  const view = { x: 52.75, y: -300, zoom: 0.375 };
  const world = { x: -180, y: 1200 };
  const screen = { x: -14.75, y: 150 };
  close(worldToScreen(view, world), screen);
  close(screenToWorld(view, screen), world);
});

test("zoom keeps the pointer fixed through repeated steps and both limits", () => {
  let view = { x: -900, y: 20.25, zoom: 0.75 };
  const anchor = { x: 17, y: 321.5 };
  const world = screenToWorld(view, anchor);
  for (const zoom of [1.01, 1.8, 0.001, 3.5, 0.33, 100]) {
    view = zoomAt(view, anchor, zoom);
    assert.equal(view.zoom, Math.min(maxZoom, Math.max(minZoom, zoom)));
    close(worldToScreen(view, world), anchor);
  }
});

test("fit centers all card edges even beyond the manual zoom range", () => {
  const size = { width: 640, height: 480 };
  const cards = [
    { x: -40000, y: 3000, width: 368, height: 600 },
    { x: 45000, y: -7000, width: 400, height: 340 },
  ];
  const view = fitContents(size, cards);
  assert.ok(view.zoom < minZoom);
  for (const { x, y, width, height } of cards) {
    const start = worldToScreen(view, { x, y });
    const end = worldToScreen(view, { x: x + width, y: y + height });
    assert.ok(start.x >= 15.999 && start.y >= 15.999);
    assert.ok(end.x <= size.width - 15.999 && end.y <= size.height - 15.999);
  }
  close(worldToScreen(view, { x: 2700, y: -1700 }), { x: 320, y: 240 });
  assert.deepEqual(fitContents(size, []), initialView);
  assert.deepEqual(fitContents({ width: 0, height: 0 }, cards), initialView);
});
