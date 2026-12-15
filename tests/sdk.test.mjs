import assert from "node:assert/strict";
import { test } from "node:test";
import { experimental_scanPublicSdkOnly } from "@get-bb/plugin-sdk/testing";

test("the plugin uses only public BB APIs", async () => {
  const { violations, privateDependencies } = await experimental_scanPublicSdkOnly(
    process.cwd(),
    {
      allow: [
        /^@\/components\/[\w/-]+$/,
        /^react(-dom)?$/,
        /^@radix-ui\/react-(slot|checkbox|dialog)$/,
        /^(clsx|tailwind-merge|class-variance-authority)$/,
        /^(jsdom|@testing-library\/react)$/,
      ],
    },
  );
  assert.deepEqual(violations, []);
  assert.deepEqual(privateDependencies, []);
});
