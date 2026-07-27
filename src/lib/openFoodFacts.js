const UNIT_TO_G = { g: 1, oz: 28.3495, lb: 453.592, kg: 1000 };

function unitFactor(u) {
  return UNIT_TO_G[u] ?? null;
}

function nutrientsFromSuffix(n, suffix) {
  return {
    calories: n[`energy-kcal${suffix}`] ?? n["energy-kcal_100g"] ?? 0,
    protein: n[`proteins${suffix}`] ?? n["proteins_100g"] ?? 0,
    fat: n[`fat${suffix}`] ?? n["fat_100g"] ?? 0,
    carbs: n[`carbohydrates${suffix}`] ?? n["carbohydrates_100g"] ?? 0,
    fiber: n[`fiber${suffix}`] ?? n["fiber_100g"] ?? 0,
    sugar: n[`sugars${suffix}`] ?? n["sugars_100g"] ?? 0,
    sodium: (n[`sodium${suffix}`] ?? n["sodium_100g"] ?? 0) * 1000,
  };
}

/** Maps a raw Open Food Facts product into this app's flat food shape. Pure, no fetch. */
export function mapOffProductToFood(product) {
  const p = product || {};
  const n = p.nutriments || {};
  const qty = Number(p.serving_quantity) || 0;
  const suffix = qty > 0 ? "_serving" : "_100g";

  const servingUnit = (() => {
    if (p.serving_quantity_unit) return p.serving_quantity_unit.toLowerCase();
    if (!p.serving_size) return "g";
    const pairs = [...p.serving_size.matchAll(/([\d.]+)\s*([a-zA-Z]+)/g)];
    // Prefer the pair whose number matches serving_quantity (e.g. "25 g" in "1 tbsp (25 g)")
    const match = pairs.find(
      ([, num]) => qty > 0 && Math.abs(Number(num) - qty) < 0.5,
    );
    return (match ? match[2] : pairs[0]?.[2] || "g").toLowerCase();
  })();

  let displaySize = qty > 0 ? qty : 100;
  let displayUnit = qty > 0 ? servingUnit : "g";
  // Open Food Facts often converts fl oz -> g (1 fl oz = 28.3495g).
  // Detect that by checking if the gram value is within 2% of a whole fl oz count,
  // and snap back so beverages show a clean unit instead of e.g. "340.194 g".
  if (displayUnit === "g" && displaySize > 0) {
    const flOzEquiv = displaySize / 28.3495;
    if (flOzEquiv >= 0.5 && Math.abs(flOzEquiv - Math.round(flOzEquiv)) < 0.02) {
      displaySize = Math.round(flOzEquiv);
      displayUnit = "fl oz";
    } else {
      displaySize = Math.round(displaySize * 10) / 10;
    }
  }

  return {
    id: p.code || null,
    description: p.product_name || p.abbreviated_product_name || "Unknown product",
    brandOwner: p.brands || null,
    servingSize: displaySize,
    servingSizeUnit: displayUnit,
    nutrients: nutrientsFromSuffix(n, suffix),
    per100g: nutrientsFromSuffix(n, "_100g"),
  };
}

/** Looks up a single product by barcode. Returns null if not found. */
export async function lookupOffProduct(barcode) {
  const res = await fetch(
    `https://world.openfoodfacts.org/api/v0/product/${barcode}.json`,
  );
  const json = await res.json();
  if (json.status !== 1 || !json.product) return null;
  return mapOffProductToFood(json.product);
}

/** Searches Open Food Facts by name/keywords. Returns an array of mapped foods. */
export async function searchOpenFoodFacts(query, { pageSize = 10 } = {}) {
  const res = await fetch(
    `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(query)}&search_simple=1&action=process&json=1&page_size=${pageSize}&fields=code,product_name,brands,nutriments,serving_quantity,serving_quantity_unit,serving_size`,
  );
  const json = await res.json();
  return (json.products || []).map(mapOffProductToFood);
}

export { unitFactor as gramUnitFactor };
