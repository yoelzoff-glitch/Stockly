import { test } from "node:test";
import assert from "node:assert/strict";
let response: any;
const id = require.resolve("../../src/services/meli/client");
require.cache[id] = { id, filename: id, loaded: true, exports: {
  meliFetch: async ({ endpoint }: any) => endpoint.includes("/items/search")
    ? { results: ["MLA1", "MLA2"], paging: { total: 2 } } : response,
} } as any;
const { getProducts } = require("../../src/services/meli/getProducts");

test("partial or failed product batches cannot be marked as successful catalog syncs", async () => {
  response = [{ code: 200, body: { id: "MLA1" } }];
  await assert.rejects(getProducts("t", "1"), /Incomplete/);
  response = [{ code: 200, body: { id: "MLA1" } }, { code: 503 }];
  await assert.rejects(getProducts("t", "1"), /503/);
  response = [{ code: 200, body: { id: "MLA1" } }, { code: 404 }];
  assert.deepEqual(await getProducts("t", "1"), [{ id: "MLA1" }], "removed items do not break remaining catalog updates");
});
