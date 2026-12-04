export type AuditOutcome = "STARTED" | "SUCCEEDED" | "FAILED";

export interface AuditEvent {
    id: string;
    tenantId: string;
    actorId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    outcome: AuditOutcome;
    details: Record<string, string | number | boolean | null>;
    createdAt: Date;
}
