import { ApplicationContainer } from "../container/v2/application-container";
import { SecurityService } from "../security/security-service";
import { SalesExecutionResult } from "../../agents/sales-agent/execution/sales-executor";
import {
    TenantContext,
    assertTenantContext
} from "../tenant/tenant-context";

export interface AIOrchestrationInput {
    tenantId: string;
    tenantContext: TenantContext;
    roles?: string[];
    [key: string]: any;
}
export interface SalesDecisionResult {
    action: string;
}

export interface OfferExecutionResult {
    status: string;
    offer: any;
    approval: {
        id: string;
        action: string;
        approved: boolean;
        createdAt: Date;
    };
}

export type AIOrchestrationResult =
    | SalesExecutionResult
    | OfferExecutionResult
    | SalesDecisionResult;

export class AIOrchestrator {

    private readonly container: ApplicationContainer;
    private readonly security = new SecurityService();

    constructor(container?: ApplicationContainer) {

        this.container = container ?? new ApplicationContainer();

    }

    async execute(
        intent: string,
        data: AIOrchestrationInput
    ): Promise<AIOrchestrationResult> {

        const tenantId = data.tenantId;

        const identityId =
            String(
                data?.userId ??
                data?.customerId ??
                "anonymous-user"
            );

        const tenantContext = data.tenantContext;

        assertTenantContext(
            tenantContext,
            tenantId
        );

        const executionData = {
            ...data,
            tenantId,
            userId: identityId,
            tenantContext,
            roles: data.roles
        };

        const decision =
            this.container.sales.process(
                intent
            );

        this.container.events.emit(
            "AI_DECISION",
            decision
        );

        if (
            decision.action === "START_SALES"
        ) {

            return this.container.salesExecutor.execute(
                executionData
            );

        }

        if (
            decision.action === "CREATE_OFFER"
        ) {

            const roles = Array.isArray(executionData.roles) ? executionData.roles : [];
            if (!this.security.checkPermission(roles, decision.action)) {
                throw new Error("FORBIDDEN_ACTION");
            }

            return this.container.offerWorkflow.createOffer(
                executionData
            );

        }

        return decision;

    }

    async process(
        input: AIOrchestrationInput
    ): Promise<AIOrchestrationResult> {

        const nestedData =
            input.data &&
            typeof input.data === "object"
                ? input.data
                : {};

        return this.execute(
            String(input.intent ?? "unknown"),
            {
                ...input,
                ...nestedData,
                tenantId: input.tenantId,
                tenantContext: input.tenantContext
            }
        );

    }

}
