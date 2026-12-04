export interface Product {
  id: string;
  name: string;
  category: string;
  price: number;
  stock: number;
  features: string[];
  sales?: number;
  popularity?: number;
  tags?: string[];
  description?: string;
  brand?: string;
  isSample?: boolean;
}

function isNonEmptyString(value: unknown, maxLength = 256): value is string {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= maxLength;
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0;
}

export function assertValidProduct(value: unknown): asserts value is Product {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("INVALID_PRODUCT");
  }

  const product = value as Record<string, unknown>;
  const validStringArray = (candidate: unknown) =>
    candidate === undefined ||
    (
      Array.isArray(candidate) &&
      candidate.every((item) => typeof item === "string")
    );

  if (
    !isNonEmptyString(product.id, 128) ||
    !isNonEmptyString(product.name, 256) ||
    !isNonEmptyString(product.category, 128) ||
    !isNonNegativeNumber(product.price) ||
    !isNonNegativeNumber(product.stock) ||
    !Number.isSafeInteger(product.stock) ||
    product.stock > 2_147_483_647 ||
    !Array.isArray(product.features) ||
    !product.features.every((feature) => typeof feature === "string") ||
    !validStringArray(product.tags) ||
    (product.description !== undefined &&
      typeof product.description !== "string") ||
    (product.brand !== undefined &&
      typeof product.brand !== "string") ||
    (product.sales !== undefined &&
      !isNonNegativeNumber(product.sales)) ||
    (product.popularity !== undefined &&
      !isNonNegativeNumber(product.popularity)) ||
    (product.isSample !== undefined &&
      typeof product.isSample !== "boolean")
  ) {
    throw new Error("INVALID_PRODUCT");
  }
}
