import {
  assertValidProduct,
  Product
} from "../models/product-model";

export const DEFAULT_TENANT_ID = "default";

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

  private tenantProducts(tenantId = DEFAULT_TENANT_ID): Product[] {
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

  add(
    product: Product,
    tenantId = DEFAULT_TENANT_ID
  ): Product {
    assertValidProduct(product);

    const products = this.tenantProducts(tenantId);

    if (products.some((existing) => existing.id === product.id)) {
      throw new Error("PRODUCT_ID_ALREADY_EXISTS");
    }

    const storedProduct = this.copy(product);
    products.push(storedProduct);
    return this.copy(storedProduct);
  }

  getAll(tenantId = DEFAULT_TENANT_ID): Product[] {
    return this.tenantProducts(tenantId).map((product) =>
      this.copy(product)
    );
  }

  findById(
    id: string,
    tenantId = DEFAULT_TENANT_ID
  ): Product | undefined {
    const product = this.tenantProducts(tenantId).find(
      (candidate) => candidate.id === id
    );

    return product ? this.copy(product) : undefined;
  }

  search(
    keyword: string,
    tenantId = DEFAULT_TENANT_ID
  ): Product[] {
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
    tenantId = DEFAULT_TENANT_ID
  ): Product | null {
    const product = this.tenantProducts(tenantId).find(
      (candidate) => candidate.id === id
    );

    if (!product) {
      return null;
    }

    const updatedProduct = { ...product, ...data, id: product.id };
    assertValidProduct(updatedProduct);
    Object.assign(product, updatedProduct);
    return this.copy(product);
  }

  remove(
    id: string,
    tenantId = DEFAULT_TENANT_ID
  ): boolean {
    const products = this.tenantProducts(tenantId);
    const remaining = products.filter((product) => product.id !== id);

    if (remaining.length === products.length) {
      return false;
    }

    this.productsByTenant.set(tenantId, remaining);
    return true;
  }
}