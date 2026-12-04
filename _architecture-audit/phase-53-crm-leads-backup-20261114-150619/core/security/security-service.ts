export type SecurityRole = "admin" | "sales" | "support" | "marketing" | "customer" | "inventory";

export class SecurityService {
    checkPermission(roles: readonly string[], action: string): boolean {
        if (!Array.isArray(roles) || typeof action !== "string" || action.trim().length === 0) {
            return false;
        }

        if (roles.includes("admin")) return true;
        if (action === "CREATE_OFFER") return roles.includes("sales");
        if (["PRODUCT_CREATE", "PRODUCT_UPDATE", "PRODUCT_DELETE", "INVENTORY_MOVEMENT", "RAG_WRITE"].includes(action)) return roles.includes("inventory");
        if (action === "APPROVAL_LIST") return roles.includes("sales");
        if (["CUSTOMER_READ", "CUSTOMER_CREATE"].includes(action)) return roles.includes("sales");

        return false;
    }
}
