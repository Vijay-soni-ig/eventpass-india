import { z } from "zod";

export const MAX_PRODUCTS = 8;
export const MAX_PRODUCT_LENGTH = 40;

/**
 * What a business exhibits, typed as "LED lighting, Solar panels": tidied into the same shape, without blanks or
 * repeats. Returns an error in plain words when there are too many products or one is too long.
 */
export function tidyProducts(text: string): { products: string | null } | { error: string } {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const part of text.split(/[,;\n]/)) {
    const product = part.trim().replace(/\s+/g, " ");
    if (!product || seen.has(product.toLowerCase())) continue;
    seen.add(product.toLowerCase());
    list.push(product);
  }
  if (list.length > MAX_PRODUCTS) return { error: `List up to ${MAX_PRODUCTS} products` };
  if (list.some((product) => product.length > MAX_PRODUCT_LENGTH)) return { error: `Keep each product under ${MAX_PRODUCT_LENGTH + 1} characters, with a comma between products` };
  return { products: list.length ? list.join(", ") : null };
}

/** The same rule for a request body: the tidied text, or null when it is empty. */
export const productsSchema = z.string().max(1000).transform((text, ctx) => {
  const tidied = tidyProducts(text);
  if ("products" in tidied) return tidied.products;
  ctx.addIssue({ code: z.ZodIssueCode.custom, message: tidied.error });
  return z.NEVER;
});
