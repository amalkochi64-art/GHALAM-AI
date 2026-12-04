import { ProductRetriever } from "../product/product-retriever";

export class RAGService {
    private readonly retriever = new ProductRetriever();

    addKnowledge(tenantId: string, id: string, text: string) {
        return this.retriever.addProduct(tenantId, id, text);
    }

    answer(tenantId: string, query: string) {
        const products = this.retriever.search(tenantId, query);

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