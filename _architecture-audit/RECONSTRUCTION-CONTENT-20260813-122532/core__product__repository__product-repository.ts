import { Product } from "../models/product-model";

export class ProductRepository {
  private products: Product[] = [];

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
