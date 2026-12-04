import { ApplicationContainer } from "../container/v2/application-container";
import { SalesExecutionResult } from "../../agents/sales-agent/execution/sales-executor";
import {
    TenantContext,
    createTenantContext,
    assertTenantContext
} from "../tenant/tenant-context";

export interface AIOrchestrationInput {
    tenantId?: string;
    tenantContext?: TenantContext;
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

    constructor() {

        this.container =
            new ApplicationContainer();

    }

    execute(
        intent: string,
        data: AIOrchestrationInput
    ): AIOrchestrationResult {

        const tenantId =
            String(
                data?.tenantId ??
                "default-tenant"
            );

        const identityId =
            String(
                data?.userId ??
                data?.customerId ??
                "anonymous-user"
            );

        const tenantContext =
            data?.tenantContext ??
            createTenantContext(
                tenantId,
                identityId
            );

        assertTenantContext(
            tenantContext,
            tenantId
        );

        const executionData = {
            ...data,
            tenantId,
            userId: identityId,
            tenantContext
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

            return this.container.salesExecutor.executeSync(
                executionData
            );

        }

        if (
            decision.action === "CREATE_OFFER"
        ) {

            return this.container.offerWorkflow.createOffer(
                executionData
            );

        }

        return decision;

    }

    process(
        input: AIOrchestrationInput
    ): AIOrchestrationResult {

        return this.execute(

            input.intent ??
            "unknown",

            input.data ??
            input

        );

    }

}