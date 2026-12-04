import { Product } from "../models/product-model";

export class ProductRecommendationEngine {

    recommend(products: Product[]): Product[] {

        return products.slice(0, 5);

    }

}
