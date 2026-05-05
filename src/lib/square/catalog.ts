import "server-only";
import { squareClient, squareLocationId } from "./client";
import {
  mergeCannoliItems,
  serializeDiscount,
  serializeItem,
  serializeModifierList,
  serializePricingRule,
  serializeProductSet,
} from "./serializers";
import type {
  SnapshotDiscount,
  SnapshotItem,
  SnapshotPricingRule,
  SnapshotProductSet,
} from "./types";

// Square now models cannoli as three separate items so each filling type can
// own its own modifier lists (Square modifier lists don't scope to specific
// variations). The frontend re-merges Ice Cream + Ricotta back into one
// composite "Cannoli" item with a filling-type picker — see mergeCannoliItems.
//
// The Square Cannoli category also contains legacy items ("Cannoli",
// "Cannoli Kit (Per 6)", etc.) that aren't part of the online flow. Items in
// CANNOLI_CATEGORY_NAME are dropped unless their name is in
// CANNOLI_ALLOWED_NAMES — i.e. the Cannoli category is opt-in.
const CANNOLI_CATEGORY_NAME = "Cannoli";
const CANNOLI_ICE_CREAM_NAME = "Cannoli Online - Ice Cream";
const CANNOLI_RICOTTA_NAME = "Cannoli Online - Ricotta";
const CANNOLI_KIT_NAME = "Cannoli Online - Kit";
const CANNOLI_ALLOWED_NAMES = new Set<string>([
  CANNOLI_ICE_CREAM_NAME,
  CANNOLI_RICOTTA_NAME,
  CANNOLI_KIT_NAME,
]);
const CANNOLI_COMPOSITE_NAME = "Cannoli";
const CANNOLI_COMPOSITE_ID = "cannoli__composite";
const CANNOLI_KIT_DISPLAY_NAME = "Cannoli Kit";

export async function getCatalog(): Promise<{
  items: SnapshotItem[];
  discounts: SnapshotDiscount[];
  pricingRules: SnapshotPricingRule[];
  productSets: SnapshotProductSet[];
}> {
  const client = squareClient();
  const locationId = squareLocationId();

  const search = await client.catalog.search({
    objectTypes: [
      "ITEM",
      "CATEGORY",
      "DISCOUNT",
      "PRICING_RULE",
      "PRODUCT_SET",
    ],
    includeRelatedObjects: true,
  });

  const objects = search.objects ?? [];
  const related = search.relatedObjects ?? [];

  const allObjects = [...objects, ...related];
  const categoriesById = new Map<string, string>();
  for (const o of allObjects) {
    if (o.type === "CATEGORY") {
      categoriesById.set(o.id!, (o as any).categoryData?.name ?? "");
    }
  }

  const modifierListsRaw = allObjects.filter(
    (o) => o.type === "MODIFIER_LIST"
  );
  const allModifierLists = modifierListsRaw.map(serializeModifierList);

  const itemObjects = objects.filter((o) => o.type === "ITEM");

  const variationIds = itemObjects.flatMap(
    (i: any) =>
      (i.itemData?.variations ?? []).map((v: any) => v.id) as string[]
  );

  const stockByVariationId: Record<string, number> = {};
  if (variationIds.length > 0) {
    // batchGetCounts returns a Page<InventoryCount>; first page is exposed as `.data`.
    // For our small catalog (~10s of variations) one page is plenty.
    const page = await client.inventory.batchGetCounts({
      catalogObjectIds: variationIds,
      locationIds: [locationId],
    });
    for (const c of page.data ?? []) {
      if (c.catalogObjectId && c.quantity != null) {
        stockByVariationId[c.catalogObjectId] = Number(c.quantity);
      }
    }
  }

  const items: SnapshotItem[] = [];
  for (const raw of itemObjects) {
    const data = (raw as any).itemData ?? {};
    const categoryId: string | undefined =
      data.categoryId ?? data.categories?.[0]?.id;
    const categoryName = categoryId
      ? categoriesById.get(categoryId)
      : undefined;

    if (
      categoryName === CANNOLI_CATEGORY_NAME &&
      !CANNOLI_ALLOWED_NAMES.has(data.name)
    ) {
      continue;
    }

    items.push(
      serializeItem(raw, categoryName, allModifierLists, stockByVariationId)
    );
  }

  const mergedItems = mergeCannoliItems(items, {
    iceCreamItemName: CANNOLI_ICE_CREAM_NAME,
    ricottaItemName: CANNOLI_RICOTTA_NAME,
    kitItemName: CANNOLI_KIT_NAME,
    kitDisplayName: CANNOLI_KIT_DISPLAY_NAME,
    compositeName: CANNOLI_COMPOSITE_NAME,
    compositeId: CANNOLI_COMPOSITE_ID,
  });

  const discounts = allObjects
    .filter((o) => o.type === "DISCOUNT")
    .map(serializeDiscount);
  const pricingRules = allObjects
    .filter((o) => o.type === "PRICING_RULE")
    .map(serializePricingRule);
  const productSets = allObjects
    .filter((o) => o.type === "PRODUCT_SET")
    .map(serializeProductSet);

  return { items: mergedItems, discounts, pricingRules, productSets };
}
