import { ApprovalService } from "../../admin/approval/service/approval-service";
import { EventBus } from "../../events/event-bus";

export class OfferWorkflow {
    constructor(private approval: ApprovalService, private events: EventBus) {}

    async createOffer(data: any) {
        const tenantId = data?.tenantId ?? data?.tenantContext?.tenantId;
        if (typeof tenantId !== "string" || tenantId.trim().length === 0) {
            throw new Error("A valid tenantId is required to create an offer");
        }

        const approval = await this.approval.requestApproval(tenantId, "CREATE_OFFER");
        this.events.emit("OFFER_WAITING_APPROVAL", { offer: data, approval });
        return { status: "WAITING_APPROVAL", offer: data, approval };
    }
}
