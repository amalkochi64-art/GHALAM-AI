import { RAGService } from "./core/rag/service/rag-service";
import { KnowledgeLoader } from "./core/rag/loader/knowledge-loader";
import { RAGController } from "./core/rag/controller/rag-controller";


const rag =
new RAGService();


const loader =
new KnowledgeLoader(rag);


loader.loadProducts("GHALAM-001");


const controller =
new RAGController(rag);


console.log(

controller.handle("GHALAM-001",
"میز مدیریت لوکس میخواهم"
)

);

