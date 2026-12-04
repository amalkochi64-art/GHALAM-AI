import { Product } from "../models/product-model";

interface RankedProduct {
    product: Product;
    index: number;
    relevance: number;
}

function normalizeText(value: string): string {
    return value
        .normalize("NFKC")
        .toLocaleLowerCase()
        .replace(/[ك]/g, "ک")
        .replace(/[يى]/g, "ی")
        .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
        .replace(/[\u200c]/g, " ");
}

function tokenize(value: string): string[] {
    return normalizeText(value)
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean);
}

function phraseMatch(
    fieldTokens: string[],
    queryTokens: string[]
): boolean {
    if (queryTokens.length === 0 || fieldTokens.length < queryTokens.length) {
        return false;
    }

    return fieldTokens.some((_, start) =>
        queryTokens.every(
            (token, offset) => fieldTokens[start + offset] === token
        )
    );
}

function relevanceScore(
    product: Product,
    queryTokens: string[]
): number {
    if (queryTokens.length === 0) {
        return 0;
    }

    const weightedFields = [
        { weight: 100, tokens: tokenize(product.name) },
        { weight: 85, tokens: tokenize(product.category) },
        { weight: 75, tokens: tokenize(product.brand ?? "") },
        { weight: 60, tokens: tokenize((product.features ?? []).join(" ")) },
        { weight: 55, tokens: tokenize((product.tags ?? []).join(" ")) },
        { weight: 35, tokens: tokenize(product.description ?? "") }
    ];

    let score = 0;
    let matchedTokens = 0;

    for (const queryToken of queryTokens) {
        let bestScore = 0;

        for (const field of weightedFields) {
            if (field.tokens.includes(queryToken)) {
                bestScore = Math.max(bestScore, field.weight);
                continue;
            }

            if (
                field.tokens.some((token) => token.startsWith(queryToken))
            ) {
                bestScore = Math.max(bestScore, Math.floor(field.weight * 0.4));
                continue;
            }

            if (
                queryToken.length >= 3 &&
                field.tokens.some((token) => token.includes(queryToken))
            ) {
                bestScore = Math.max(bestScore, Math.floor(field.weight * 0.15));
            }
        }

        if (bestScore > 0) {
            score += bestScore;
            matchedTokens += 1;
        }
    }

    if (matchedTokens === queryTokens.length) {
        score += queryTokens.length * 10;
    }

    if (
        phraseMatch(tokenize(product.name), queryTokens)
    ) {
        score += 25;
    }

    return score;
}

export class ProductRankingEngine {
    rank(products: Product[], query = ""): Product[] {
        const queryTokens = tokenize(query);

        return products
            .map((product, index): RankedProduct => ({
                product,
                index,
                relevance: relevanceScore(product, queryTokens)
            }))
            .sort((left, right) => {
                const relevanceDifference =
                    right.relevance - left.relevance;

                if (relevanceDifference !== 0) {
                    return relevanceDifference;
                }

                const availabilityDifference =
                    Number(right.product.stock > 0) -
                    Number(left.product.stock > 0);

                if (availabilityDifference !== 0) {
                    return availabilityDifference;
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