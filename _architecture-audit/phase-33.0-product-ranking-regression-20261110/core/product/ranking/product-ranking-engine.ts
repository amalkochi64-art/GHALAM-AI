import { Product } from "../models/product-model";

export class ProductRankingEngine {
    rank(products: Product[]): Product[] {
        return products
            .map((product, index) => ({ product, index }))
            .sort((left, right) => {
                const availableDifference =
                    Number(right.product.stock > 0) -
                    Number(left.product.stock > 0);

                if (availableDifference !== 0) {
                    return availableDifference;
                }

                const popularityDifference =
                    (right.product.popularity ?? 0) -
                    (left.product.popularity ?? 0);

                if (popularityDifference !== 0) {
                    return popularityDifference;
                }

                const salesDifference =
                    (right.product.sales ?? 0) -
                    (left.product.sales ?? 0);

                return salesDifference || left.index - right.index;
            })
            .map(({ product }) => product);
    }
}