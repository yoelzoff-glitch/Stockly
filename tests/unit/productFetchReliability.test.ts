import { test } from "node:test";
import assert from "node:assert/strict";

let searchResults: string[] = ["MLA1", "MLA2"];
let itemHandler: (endpoint: string) => Promise<any>;
const calledEndpoints: string[] = [];

const id = require.resolve("../../src/services/meli/client");
require.cache[id] = {
  id,
  filename: id,
  loaded: true,
  exports: {
    meliFetch: async ({ endpoint }: any) => {
      calledEndpoints.push(endpoint);
      if (endpoint.includes("/items/search")) {
        return { results: searchResults, paging: { total: searchResults.length } };
      }
      return itemHandler(endpoint);
    },
  },
} as any;

const { getProducts } = require("../../src/services/meli/getProducts");

test("getProducts fetches /items/:id without using deprecated /items?ids= multiget", async () => {
  calledEndpoints.length = 0;
  searchResults = ["MLA1", "MLA2", "MLA1"];
  itemHandler = async (endpoint: string) => ({ id: endpoint.replace("/items/", "") });

  const items = await getProducts("t", "1");
  assert.deepEqual(items, [{ id: "MLA1" }, { id: "MLA2" }]);
  assert.ok(!calledEndpoints.some((e) => e.startsWith("/items?ids=")), "must not call deprecated multiget");
  assert.deepEqual(
    calledEndpoints.filter((e) => e.startsWith("/items/")),
    ["/items/MLA1", "/items/MLA2"]
  );
});

test("partial or failed item fetches cannot be marked as successful catalog syncs", async () => {
  searchResults = ["MLA1", "MLA2"];

  // Incomplete payload (missing id)
  itemHandler = async (endpoint: string) => (endpoint === "/items/MLA1" ? { id: "MLA1" } : {});
  await assert.rejects(getProducts("t", "1"), /Incomplete/);

  // Transient/server error (503) must fail the catalog sync
  itemHandler = async (endpoint: string) => {
    if (endpoint === "/items/MLA2") {
      const err: any = new Error("Mercado Libre API Error: Service Unavailable");
      err.statusCode = 503;
      throw err;
    }
    return { id: "MLA1" };
  };
  await assert.rejects(getProducts("t", "1"), /Service Unavailable/);

  // Removed items (404/410) do not break remaining catalog updates
  searchResults = ["MLA1", "MLA2", "MLA3"];
  itemHandler = async (endpoint: string) => {
    if (endpoint === "/items/MLA2") {
      const err: any = new Error("Not found");
      err.statusCode = 404;
      throw err;
    }
    if (endpoint === "/items/MLA3") {
      const err: any = new Error("Gone");
      err.statusCode = 410;
      throw err;
    }
    return { id: "MLA1" };
  };
  assert.deepEqual(
    await getProducts("t", "1"),
    [{ id: "MLA1" }],
    "removed items do not break remaining catalog updates"
  );
});

test("getProducts bounds concurrency and preserves item order", async () => {
  searchResults = Array.from({ length: 15 }, (_, idx) => `MLA${idx + 1}`);
  let inFlight = 0;
  let maxInFlight = 0;

  itemHandler = async (endpoint: string) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    const num = Number(endpoint.replace("/items/MLA", ""));
    await new Promise((resolve) => setTimeout(resolve, (16 - num) * 2));
    inFlight--;
    return { id: `MLA${num}` };
  };

  const items = await getProducts("t", "1");
  assert.ok(maxInFlight <= 6, `expected bounded concurrency <= 6, got ${maxInFlight}`);
  assert.deepEqual(
    items.map((item: any) => item.id),
    searchResults
  );
});
