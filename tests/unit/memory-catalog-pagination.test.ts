import { describe, expect, it } from "vitest";
import type { CatalogStorageRecord, ManagedSkuRegistrationClaimRecord } from "@dinkuskit/commerce";
import {
  createMemoryCatalogStorage as createManagedCatalogStorage,
  createMemoryCommerceStorage,
} from "../../src/features/managed-product-availability/memory-catalog-storage.js";
import { createMemoryCatalogStorage as createUnmanagedCatalogStorage } from "../../src/features/unmanaged-product-sellability/memory-storage.js";

function catalogRecord(index: number): CatalogStorageRecord {
  return {
    recordKind: "catalog-item",
    itemId: `item-${index}`,
    commandId: `command-${index}`,
    creationIntent: { manageStock: false },
    kind: "simple-product",
    name: `Product ${index}`,
    sku: `SKU-${index}`,
    skuKey: `sku-${index}`,
    stockManagement: { mode: "unmanaged" },
    state: "draft",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

function claimRecord(index: number): ManagedSkuRegistrationClaimRecord {
  return {
    recordKind: "managed-sku-registration-claim",
    recordId: `claim-${index}`,
    claimKey: `claim-key-${index}`,
    catalogItemId: `item-${index}`,
    operationId: `operation-${index}`,
    request: { poolId: "pool", sku: `SKU-${index}`, displayNameIfNew: `Name ${index}` },
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

interface Page {
  items: readonly { id: string }[];
  cursor?: string;
  hasMore: boolean;
}

async function expectCompletePages(
  seed: () => Promise<void>,
  query: (options?: { limit?: number; cursor?: string }) => Promise<Page>,
  ids: readonly string[],
): Promise<void> {
  await seed();
  const first = await query({ limit: 2 });
  expect(first.hasMore).toBe(true);
  expect(first.cursor).toBe(ids[1]);
  expect(first.items.map((item) => item.id)).toEqual(ids.slice(0, 2));
  const cursor = first.cursor;
  if (cursor === undefined) throw new Error("missing page cursor");
  const second = await query({ limit: 2, cursor });
  expect(second.hasMore).toBe(false);
  expect(second.cursor).toBeUndefined();
  expect(second.items.map((item) => item.id)).toEqual(ids.slice(2));
  await expect(query({ limit: Number.NaN })).rejects.toThrow("query limit must be a positive integer");
  await expect(query({ limit: 0 })).rejects.toThrow("query limit must be a positive integer");
  await expect(query({ limit: -1 })).rejects.toThrow("query limit must be a positive integer");
  await expect(query({ cursor: "missing" })).rejects.toThrow("query cursor is invalid");
  await expect(query({ cursor: "" })).rejects.toThrow("query cursor is invalid");
}

describe("memory catalog pagination", () => {
  it("pages managed catalog rows and rejects a non-positive limit", async () => {
    const storage = createManagedCatalogStorage();
    await expectCompletePages(
      async () => {
        for (let index = 0; index < 3; index += 1) await storage.put(`item-${index}`, catalogRecord(index));
      },
      (options) => storage.query(options),
      ["item-0", "item-1", "item-2"],
    );
  });

  it("pages unmanaged catalog rows and rejects a non-positive limit", async () => {
    const storage = createUnmanagedCatalogStorage();
    await expectCompletePages(
      async () => {
        for (let index = 0; index < 3; index += 1) await storage.put(`item-${index}`, catalogRecord(index));
      },
      (options) => storage.query(options),
      ["item-0", "item-1", "item-2"],
    );
  });

  it("pages managed registration claims instead of dropping the remainder", async () => {
    const storage = createMemoryCommerceStorage().claims;
    await expectCompletePages(
      async () => {
        for (let index = 0; index < 3; index += 1) await storage.put(`claim-${index}`, claimRecord(index));
      },
      (options) => storage.query(options),
      ["claim-0", "claim-1", "claim-2"],
    );
  });
});
