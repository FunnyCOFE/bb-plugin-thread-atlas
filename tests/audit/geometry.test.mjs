import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fitBoard,
  frameBounds,
  createFrame,
  subtree,
  move,
  ungroup,
} from "../../lib/group-layout.ts";
import { layout } from "../../lib/layout.ts";
import { cardBounds, freePosition } from "../../lib/card-layout.ts";
import { worldToScreen } from "../../lib/viewport.ts";
// Reproducible mixed sequences of wrapping, nesting, moving and ungrouping.
test("16,000 intermediate board states stay valid, fit and leave usable placement", () => {
  let seed = 716131;
  const rand = (n) =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n;
  const pick = (list) => list[rand(list.length)];

  const view = { x: 0, y: 0, zoom: 1 };
  for (let n = 0; n < 200; n++) {
    const size = { width: 300 + rand(1200), height: 200 + rand(800) };
    let b = { cards: [], groups: [] };
    for (let i = 0; i < 80; i++) {
      const all = [...b.cards, ...b.groups];
      const parentId = pick(b.groups)?.id;
      const choice = rand(7);
      const item = { id: "id" + i, x: rand(1400) - 700, y: rand(1400) - 700 };
      if (!all.length || choice === 0)
        b.cards.push({
          ...item,
          z: b.cards.length,
          ...(parentId ? { parentId } : {}),
        });
      else if (choice < 4)
        b = createFrame(
          b,
          frameBounds(b, size),
          size,
          choice === 1 && parentId
            ? { ...item, name: "Nest", parentId }
            : { ...item, name: "Frame" },
          choice === 2 ? new Set([pick(all).id, pick(all).id]) : new Set(),
        );
      else if (choice === 4 && parentId) b = ungroup(b, pick(b.groups));
      else {
        const id = pick(all).id;
        b = move(b, {
          id,
          moving: subtree(b, id),
          parentId,
          delta: { x: rand(200) - 100, y: rand(200) - 100 },
        });
      }
      const step = "sequence " + n + ", step " + i;
      const value = {
        cards: b.cards.map(({ z, ...c }) => c),
        groups: b.groups,
        view,
      };
      assert.ok(layout.safeParse(value).success, step + " invalid layout");
      const v = fitBoard(b, size);
      assert.ok(Number.isFinite(v.zoom) && v.zoom > 0, step + " invalid zoom");
      const boxes = [
        ...frameBounds(b, size, v.zoom).values(),
        ...b.cards.map((c) => cardBounds(c, size)),
      ];
      const p = freePosition(
        v,
        size,
        boxes.map(({ x, y, width, height }) => ({
          x,
          y,
          size: { width, height },
        })),
      );
      const c = cardBounds(p, size);
      assert.ok(
        !boxes.some(
          (o) =>
            o.x < c.x + c.width &&
            c.x < o.x + o.width &&
            o.y < c.y + c.height &&
            c.y < o.y + o.height,
        ),
        step + " overlapping placement",
      );
      let overflow = 0;
      for (const box of boxes) {
        const pos = worldToScreen(v, box);
        overflow = Math.max(
          overflow,
          -pos.x,
          -pos.y,
          pos.x + box.width * v.zoom - size.width,
          pos.y + box.height * v.zoom - size.height,
        );
      }
      assert.ok(overflow <= 0.1, step + " fit clipped content");
    }
  }
});
