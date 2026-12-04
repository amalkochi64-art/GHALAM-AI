import { Product } from "../models/product-model";

export interface ProductFilterCriteria {
    category?: string;
    brand?: string;
    tags?: string[];
    features?: string[];
    minPrice?: number;
    maxPrice?: number;
    minStock?: number;
    inStock?: boolean;
    search?: string;
}

export class ProductFilterEngine {

    filter(
        products: Product[],
        criteria: ProductFilterCriteria = {}
    ): Product[] {

        return products.filter((product) => {

            if (
                criteria.category !== undefined &&
                product.category.toLocaleLowerCase() !==
                criteria.category.toLocaleLowerCase()
            ) {
                return false;
            }

            if (
                criteria.brand !== undefined &&
                (product.brand ?? "").toLocaleLowerCase() !==
                criteria.brand.toLocaleLowerCase()
            ) {
                return false;
            }

            if (
                criteria.minPrice !== undefined &&
                product.price < criteria.minPrice
            ) {
                return false;
            }

            if (
                criteria.maxPrice !== undefined &&
                product.price > criteria.maxPrice
            ) {
                return false;
            }

            if (
                criteria.minStock !== undefined &&
                product.stock < criteria.minStock
            ) {
                return false;
            }

            if (
                criteria.inStock === true &&
                product.stock <= 0
            ) {
                return false;
            }

            if (
                criteria.inStock === false &&
                product.stock > 0
            ) {
                return false;
            }

            if (
                criteria.tags !== undefined &&
                criteria.tags.length > 0
            ) {

                const productTags =
                    (product.tags ?? [])
                        .map((tag) => tag.toLocaleLowerCase());

                const requiredTags =
                    criteria.tags.map((tag) =>
                        tag.toLocaleLowerCase()
                    );

                const hasAllTags =
                    requiredTags.every((tag) =>
                        productTags.includes(tag)
                    );

                if (!hasAllTags) {
                    return false;
                }
            }

            if (
                criteria.features !== undefined &&
                criteria.features.length > 0
            ) {

                const productFeatures =
                    (product.features ?? []).map((feature) =>
                        feature.toLocaleLowerCase()
                    );

                const requiredFeatures =
                    criteria.features.map((feature) =>
                        feature.toLocaleLowerCase()
                    );

                const hasAllFeatures =
                    requiredFeatures.every((feature) =>
                        productFeatures.some((item) =>
                            item.includes(feature)
                        )
                    );

                if (!hasAllFeatures) {
                    return false;
                }
            }

            if (
                criteria.search !== undefined &&
                criteria.search.trim().length > 0
            ) {

                const query =
                    criteria.search
                        .trim()
                        .toLocaleLowerCase();

                const searchableText = [
                    product.name,
                    product.category,
                    product.brand ?? "",
                    product.description ?? "",
                    ...(product.features ?? []),
                    ...(product.tags ?? [])
                ]
                    .join(" ")
                    .toLocaleLowerCase();

                if (!searchableText.includes(query)) {
                    return false;
                }
            }

            return true;
        });
    }
}