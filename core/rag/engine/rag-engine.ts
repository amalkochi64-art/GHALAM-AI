import { ContextRetriever } from "../retriever/context-retriever";
import { ResponseGenerator } from "../generator/response-generator";

export class RAGEngine {
    private readonly retriever = new ContextRetriever();
    private readonly generator = new ResponseGenerator();

    async addKnowledge(tenantId: string, id: string, text: string) {
        return this.retriever.addContext(tenantId, id, text);
    }

    async ask(tenantId: string, question: string) {
        const context = await this.retriever.retrieve(tenantId, question);

        return this.generator.generate(
            question,
            context
        );
    }
}
