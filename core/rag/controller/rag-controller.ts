import { RAGService } from "../service/rag-service";

export class RAGController {
    constructor(
        private readonly rag: RAGService
    ) {}

    handle(tenantId: string, message: string) {
        return this.rag.answer(tenantId, message);
    }
}