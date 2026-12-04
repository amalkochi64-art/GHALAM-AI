import { RAGEngine } from "./core/rag/engine/rag-engine";


const rag =
new RAGEngine();



rag.addKnowledge("rag-test-tenant",
"product-001",
"����� ������� ���� �Ԙ� �� ���� ���� � ����� ���"
);


rag.addKnowledge("rag-test-tenant",
"product-002",
"��� ������ MDF �� ������ �� ��� ��� ���"
);



console.log(
rag.ask("rag-test-tenant",
"����� ��� �������"
)
);

