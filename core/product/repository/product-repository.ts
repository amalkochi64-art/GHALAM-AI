import {
  assertValidProduct,
  Product
} from "../models/product-model";
import { randomUUID } from "node:crypto";
import { StockMovementResult, StockMovementType, validateStockMovementInput } from "../inventory/stock-movement";

const INITIAL_PRODUCTS: Product[] = [
  {
    id: "chair-001",
    name: "صندلی مدیریتی چرمی",
    category: "office-chair",
    price: 8500000,
    stock: 12,
    isSample: true,
    features: [
      "پشتی بلند",
      "روکش چرم",
      "تنظیم ارتفاع",
      "مکانیزم سینکرون"
    ]
  },
  {
    id: "desk-001",
    name: "میز مدیریت کلاسیک",
    category: "management-desk",
    price: 25000000,
    stock: 5,
    isSample: true,
    features: [
      "صفحه MDF",
      "طراحی لوکس",
      "کشوی قفل‌دار"
    ]
  }
];

export class ProductRepository {
  private readonly productsByTenant = new Map<string, Product[]>();
  private readonly stockMovementsByRequest = new Map<string, StockMovementResult>();

  private tenantProducts(tenantId: string): Product[] {
    if (typeof tenantId !== "string" || tenantId.trim().length === 0) {
      throw new Error("PRODUCT_TENANT_REQUIRED");
    }

    let products = this.productsByTenant.get(tenantId);

    if (!products) {
      products = process.env.NODE_ENV === "production"
        ? []
        : INITIAL_PRODUCTS.map((product) => this.copy(product));
      this.productsByTenant.set(tenantId, products);
    }

    return products;
  }

  private copy(product: Product): Product {
    return {
      ...product,
      features: [...product.features],
      ...(product.tags && { tags: [...product.tags] })
    };
  }

  add(product: Product, tenantId: string, actorId = "system"): Product {
    assertValidProduct(product);
    if (typeof actorId !== "string" || !actorId.trim() || actorId.length > 128) throw new Error("ACTOR_ID_INVALID");
    const products = this.tenantProducts(tenantId);

    if (products.some((existing) => existing.id === product.id)) {
      throw new Error("PRODUCT_ID_ALREADY_EXISTS");
    }

    const openingStock = product.stock;
    const storedProduct = this.copy({ ...product, stock: 0 });
    products.push(storedProduct);
    if (openingStock > 0) {
      return this.recordStockMovement({
        id: product.id, tenantId, actorId, type: "receive", quantity: openingStock,
        reason: "Opening stock at product creation", requestKey: `opening-${randomUUID()}`
      }).product;
    }
    return this.copy(storedProduct);
  }

  getAll(tenantId: string): Product[] {
    return this.tenantProducts(tenantId).map((product) =>
      this.copy(product)
    );
  }

  findById(id: string, tenantId: string): Product | undefined {
    const product = this.tenantProducts(tenantId).find(
      (candidate) => candidate.id === id
    );

    return product ? this.copy(product) : undefined;
  }

  search(keyword: string, tenantId: string): Product[] {
    const products = this.tenantProducts(tenantId);
    const key = keyword.trim().toLowerCase();

    if (!key) {
      return products.map((product) => this.copy(product));
    }

    const stopWords = new Set([
      "قیمت", "چنده", "چقدر", "هست", "است", "خرید", "میخوام",
      "می‌خوام", "لطفا", "برای", "این", "اون", "یک", "با", "از",
      "که", "را", "the", "a", "an", "price", "how", "much"
    ]);

    const tokens = key
      .split(/[\s،,؟?!.]+/)
      .map((token) => token.trim())
      .filter((token) => token.length >= 2 && !stopWords.has(token));

    const searchableText = (product: Product) =>
      [
        product.name,
        product.category,
        ...(product.features ?? []),
        ...(product.tags ?? [])
      ]
        .join(" ")
        .toLowerCase();

    return products
      .filter((product) => {
        const text = searchableText(product);
        return text.includes(key) || tokens.some((token) => text.includes(token));
      })
      .map((product) => this.copy(product));
  }

  update(
    id: string,
    data: Partial<Product>,
    tenantId: string
  ): Product | null {
    const product = this.tenantProducts(tenantId).find(
      (candidate) => candidate.id === id
    );

    if (!product) {
      return null;
    }

    if (Object.prototype.hasOwnProperty.call(data, "stock") && data.stock !== product.stock) {
      throw new Error("USE_STOCK_MOVEMENT_ENDPOINT");
    }

    const updatedProduct = { ...product, ...data, id: product.id };
    assertValidProduct(updatedProduct);
    Object.assign(product, updatedProduct);
    return this.copy(product);
  }

  remove(id: string, tenantId: string): boolean {
    const products = this.tenantProducts(tenantId);
    const remaining = products.filter((product) => product.id !== id);

    if (remaining.length === products.length) {
      return false;
    }

    this.productsByTenant.set(tenantId, remaining);
    return true;
  }

  recordStockMovement(input: { id: string; tenantId: string; actorId: string; type: StockMovementType; quantity: number; reason: string; requestKey: string }): StockMovementResult {
    validateStockMovementInput(input.type, input.quantity, input.reason, input.requestKey);
    if (typeof input.actorId !== "string" || !input.actorId.trim() || input.actorId.length > 128) throw new Error("ACTOR_ID_INVALID");
    const key = `${input.tenantId}\0${input.requestKey}`;
    const prior = this.stockMovementsByRequest.get(key);
    if (prior) {
      if (prior.movement.productId !== input.id || prior.movement.type !== input.type || prior.movement.quantity !== input.quantity || prior.movement.reason !== input.reason.trim()) {
        throw new Error("IDEMPOTENCY_KEY_REUSED");
      }
      return { ...prior, movement: { ...prior.movement }, product: this.copy(prior.product), replayed: true };
    }
    const product = this.findById(input.id, input.tenantId);
    if (!product) throw new Error("PRODUCT_NOT_FOUND");
    const delta = input.type === "receive" ? input.quantity : -input.quantity;
    const stockAfter = product.stock + delta;
    if (stockAfter < 0) throw new Error("INSUFFICIENT_STOCK");
    const stored = this.tenantProducts(input.tenantId).find(candidate => candidate.id === input.id);
    if (!stored) throw new Error("PRODUCT_NOT_FOUND");
    stored.stock = stockAfter;
    const updated = this.copy(stored);
    const movement = {
      id: randomUUID(), tenantId: input.tenantId, productId: input.id, actorId: input.actorId,
      type: input.type, quantity: input.quantity, delta, reason: input.reason.trim(),
      requestKey: input.requestKey, stockAfter, createdAt: new Date().toISOString()
    };
    const result: StockMovementResult = { movement, product: updated, replayed: false };
    this.stockMovementsByRequest.set(key, result);
    return { ...result, movement: { ...movement }, product: this.copy(updated) };
  }

  getStockMovements(id: string, tenantId: string, limit: number): StockMovementResult["movement"][] {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("STOCK_MOVEMENT_LIMIT_INVALID");
    if (!this.findById(id, tenantId)) throw new Error("PRODUCT_NOT_FOUND");
    return [...this.stockMovementsByRequest.values()]
      .filter(result => result.movement.tenantId === tenantId && result.movement.productId === id)
      .map(result => ({ ...result.movement }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .slice(0, limit);
  }
}
