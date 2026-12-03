import { meliFetch } from "./client";

const ITEM_FETCH_CONCURRENCY = 6;

function isRemovedItemError(error: any): boolean {
  const status = error?.statusCode ?? error?.status;
  return status === 404 || status === 410;
}

export async function getProducts(tenantId: string, meliUserId: string) {
  let allItemIds: string[] = [];
  
  // 1. Fetch all item IDs for the user
  try {
    let offset = 0;
    const limit = 50;
    let hasMore = true;

    while (hasMore) {
      const searchUrl = `/users/${meliUserId}/items/search?offset=${offset}&limit=${limit}`;
      const data = await meliFetch({
        tenantId,
        endpoint: searchUrl,
        method: "GET"
      });
      if (!data || !Array.isArray(data.results)) throw new Error("Invalid product search response");
      
      if (data.results && Array.isArray(data.results) && data.results.length > 0) {
        allItemIds = allItemIds.concat(data.results);
        offset += limit;
      } else {
        hasMore = false;
      }

      if (data.paging) {
        if (offset >= data.paging.total) {
          hasMore = false;
        }
      } else {
        hasMore = false;
      }
    }
  } catch (error) {
    console.error("Error fetching user items from Meli:", error);
    throw error;
  }

  const uniqueItemIds = Array.from(new Set(allItemIds));
  if (uniqueItemIds.length === 0) {
    return [];
  }

  // 2. Fetch full details via /items/:id with bounded concurrency.
  // Mercado Libre is deprecating the /items?ids= multiget endpoint (403 ResourceDeprecated).
  const results: Array<any | null> = new Array(uniqueItemIds.length).fill(null);
  let nextIndex = 0;
  let firstError: unknown = null;

  const workerCount = Math.min(ITEM_FETCH_CONCURRENCY, uniqueItemIds.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (!firstError) {
      const index = nextIndex++;
      if (index >= uniqueItemIds.length) {
        break;
      }

      const itemId = uniqueItemIds[index];
      try {
        const itemData = await meliFetch({
          tenantId,
          endpoint: `/items/${encodeURIComponent(itemId)}`,
          method: "GET"
        });

        if (!itemData || typeof itemData !== "object" || !itemData.id) {
          throw new Error(`Incomplete product detail response: ${itemId}`);
        }

        results[index] = itemData;
      } catch (error: any) {
        if (isRemovedItemError(error)) {
          continue;
        }
        console.error(`Error fetching item details for ${itemId}:`, error);
        if (!firstError) {
          firstError = error;
        }
        break;
      }
    }
  });

  await Promise.all(workers);

  if (firstError) {
    throw firstError;
  }

  return results.filter((item): item is any => item !== null);
}
