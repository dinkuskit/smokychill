import { COMMERCE_REGISTRY_RUNTIME_ID } from "../guest-cart/checkout-protocol.js";
import { formatUsdMinor } from "../store-shell/price.js";
import type { PublicCommerceProduct } from "./index.js";
import { readCommerceGallery, readCommerceImage } from "./media.js";

const ROUTE = "catalog/public";
const STATUSES = new Set(["in-stock", "low-stock", "out-of-stock", "available-on-backorder", "availability-unavailable"]);
/** Commerce list reads stop at 100 pages. A longer cursor chain fails closed. */
const MAX_INSTALLED_CATALOG_PAGES = 100;

export interface InstalledCatalogContext {
  request: Request;
  runtime: {
    getPluginRouteMeta(pluginId: string, path: string): { public?: boolean; methods?: readonly string[] } | null;
    handlePublicPluginApiRoute(pluginId: string, method: string, path: string, request: Request): Promise<{ success: boolean; data?: unknown }>;
  } | null | undefined;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function product(value: unknown): PublicCommerceProduct {
  if (!object(value) || typeof value.id !== "string" || !/^[a-zA-Z0-9_-]+$/.test(value.id) ||
      typeof value.name !== "string" || typeof value.sku !== "string" ||
      !object(value.price) || value.price.currency !== "USD" || typeof value.price.minor !== "string" ||
      !object(value.availability) || typeof value.availability.status !== "string" ||
      !STATUSES.has(value.availability.status) || value.availability.listable !== true ||
      typeof value.availability.sellable !== "boolean") throw new Error("Invalid installed catalog projection");
  return {
    id: value.id, name: value.name, sku: value.sku,
    // Commerce projects customerPays only; never reconstruct a regular/sale pair.
    price: { listable: true, regularText: formatUsdMinor(value.price.minor), saleText: null },
    availability: {
      status: value.availability.status as PublicCommerceProduct["availability"]["status"],
      sellable: value.availability.sellable, listable: true,
    },
    // A bad image degrades to a placeholder. It must not hide the price.
    image: readCommerceImage(value.image, value.name),
    gallery: readCommerceGallery(value.gallery, value.name),
  };
}

/**
 * Follow every installed public catalog page, including empty filtered pages.
 * Dispatch stays on the plugin runtime context: no cookies, credentials, or
 * shopper query parameters are forwarded.
 */
export async function readInstalledCatalogPages({ runtime, request }: InstalledCatalogContext): Promise<unknown[][]> {
  const metadata = runtime?.getPluginRouteMeta(COMMERCE_REGISTRY_RUNTIME_ID, ROUTE);
  if (!runtime || metadata?.public !== true || !metadata.methods?.includes("GET")) {
    throw new Error("Installed public catalog unavailable");
  }
  const pages: unknown[][] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    if (pages.length >= MAX_INSTALLED_CATALOG_PAGES) {
      throw new Error("Installed public catalog page cap exceeded");
    }
    const url = new URL(`/_emdash/api/plugins/${COMMERCE_REGISTRY_RUNTIME_ID}/${ROUTE}`, request.url);
    if (cursor) url.searchParams.set("cursor", cursor);
    const result = await runtime.handlePublicPluginApiRoute(
      COMMERCE_REGISTRY_RUNTIME_ID, "GET", ROUTE, new Request(url, { method: "GET" }),
    );
    if (!result.success || !object(result.data) || !Array.isArray(result.data.products) || result.data.products.length > 50) {
      throw new Error("Installed public catalog unavailable");
    }
    pages.push(result.data.products);
    const next = result.data.cursor;
    if (next !== undefined && (typeof next !== "string" || next.length < 1 || next.length > 1024 || cursors.has(next))) {
      throw new Error("Invalid installed catalog cursor");
    }
    cursor = typeof next === "string" ? next : undefined;
    if (cursor) cursors.add(cursor);
  } while (cursor !== undefined);
  return pages;
}

/** Public-only SSR dispatch preserves the installed plugin's original context. */
export async function readInstalledCommerceCatalog(context: InstalledCatalogContext): Promise<PublicCommerceProduct[]> {
  const products: PublicCommerceProduct[] = [];
  const ids = new Set<string>();
  for (const page of await readInstalledCatalogPages(context)) {
    for (const value of page) {
      const item = product(value);
      if (ids.has(item.id)) throw new Error("Duplicate installed catalog identity");
      ids.add(item.id);
      products.push(item);
    }
  }
  return products;
}
