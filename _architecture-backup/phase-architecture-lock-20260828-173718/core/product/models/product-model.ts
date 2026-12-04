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
}
