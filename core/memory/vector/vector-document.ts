export interface VectorDocument {
    tenantId: string;
    id: string;
    text: string;
    embedding: number[];
    metadata?: Record<string, any>;
}