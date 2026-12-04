import { Product } from "../models/product-model";

const INITIAL_PRODUCTS: Product[] = [
  {
    id: "chair-001",
    name: "صندلی مدیریتی چرمی",
    category: "office-chair",
    price: 8500000,
    stock: 12,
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
    features: [
      "صفحه MDF",
      "طراحی لوکس",
      "کشوی قفل‌دار"
    ]
  }
];

export class ProductRepository {
  private products: Product[] = [...INITIAL_PRODUCTS];

  add(product: Product): Product {
    this.products.push(product);
    return product;
  }

  getAll(): Product[] {
    return [...this.products];
  }

  findById(id: string): Product | undefined {
    return this.products.find(
      (product) => product.id === id
    );
  }

  search(keyword: string): Product[] {
    const key = keyword.trim().toLowerCase();

    if (!key) {
      return this.getAll();
    }

    return this.products.filter(
      (product) =>
        product.name.toLowerCase().includes(key) ||
        product.category.toLowerCase().includes(key) ||
        product.features.some(
          (feature) => feature.toLowerCase().includes(key)
        ) ||
        (product.tags?.some(
          (tag) => tag.toLowerCase().includes(key)
        ) ?? false)
    );
  }

  update(
    id: string,
    data: Partial<Product>
  ): Product | null {
    const product = this.findById(id);

    if (!product) {
      return null;
    }

    Object.assign(product, data);

    return product;
  }

  remove(id: string): boolean {
    const originalLength = this.products.length;

    this.products = this.products.filter(
      (product) => product.id !== id
    );

    return this.products.length < originalLength;
  }
}
