import { ProductRetriever } from "../product/product-retriever";

export class RAGService {
    private readonly retriever = new ProductRetriever();

    async addKnowledge(tenantId: string, id: string, text: string) {
        return this.retriever.addProduct(tenantId, id, text);
    }

    async answer(tenantId: string, query: string) {
        const products = await this.retriever.search(tenantId, query);

        return {
            query,
            products,
            message:
                "محصولات مرتبط:\n\n" +
                products
                    .map((product) => product.document.text)
                    .join("\n")
        };
    }
}
