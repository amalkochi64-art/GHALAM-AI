import { RAGService } from "../service/rag-service";

export class KnowledgeLoader {
    constructor(
        private readonly rag: RAGService
    ) {}

    loadProducts(tenantId: string) {
        this.rag.addKnowledge(
            tenantId,
            "chair-001",
            "صندلی مدیریتی چرمی مشکی پایه فلزی طراحی لوکس"
        );

        this.rag.addKnowledge(
            tenantId,
            "chair-002",
            "صندلی کارمندی ارگونومیک تنظیم ارتفاع مناسب کار طولانی"
        );

        this.rag.addKnowledge(
            tenantId,
            "desk-001",
            "میز مدیریت MDF گردویی کشودار طراحی کلاسیک"
        );

        this.rag.addKnowledge(
            tenantId,
            "cabinet-001",
            "کمد بایگانی فلزی مقاوم مناسب سازمان ها"
        );
    }
}