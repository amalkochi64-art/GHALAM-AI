export interface SalesDecision {
    action: string;
}

export class SalesEngine {

    process(intent: string): SalesDecision {
        const normalized = intent.trim().toUpperCase();

        if (
            normalized === "SALES" ||
            normalized === "START_SALES"
        ) {
            return { action: "START_SALES" };
        }

        if (
            normalized === "OFFER" ||
            normalized === "CREATE_OFFER"
        ) {
            return { action: "CREATE_OFFER" };
        }

        return { action: intent };
    }

}
