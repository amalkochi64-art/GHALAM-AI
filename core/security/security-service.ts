export type SecurityRole = "admin" | "sales" | "support" | "marketing" | "customer" | "inventory" | "purchasing" | "accounting" | "hr";

export class SecurityService {
    checkPermission(roles: readonly string[], action: string): boolean {
        if (!Array.isArray(roles) || typeof action !== "string" || action.trim().length === 0) {
            return false;
        }

        if (roles.includes("admin")) return true;
        if ([
            "HR_EMPLOYEE_READ",
            "HR_EMPLOYEE_CREATE",
            "HR_EMPLOYEE_UPDATE",
            "HR_EMPLOYEE_STATUS_UPDATE",
            "HR_CONTRACT_READ",
            "HR_CONTRACT_CREATE",
            "HR_CONTRACT_ACTIVATE",
            "HR_CONTRACT_END",
            "HR_CONTRACT_CANCEL"
        ].includes(action)) return roles.includes("hr");
        if (action === "DASHBOARD_READ") return roles.some(role => ["accounting", "sales", "purchasing", "inventory", "hr"].includes(role));
        if (action === "CREATE_OFFER") return roles.includes("sales");
        if (["PRODUCT_CREATE", "PRODUCT_UPDATE", "PRODUCT_DELETE", "INVENTORY_MOVEMENT", "RAG_WRITE"].includes(action)) return roles.includes("inventory");
        if (action === "APPROVAL_LIST") return roles.includes("sales");
        if (["CUSTOMER_READ", "CUSTOMER_CREATE", "SALES_LEAD_READ", "SALES_LEAD_CREATE", "SALES_LEAD_UPDATE", "SALES_ORDER_CREATE", "SALES_ORDER_READ"].includes(action)) return roles.includes("sales");
        if (action === "SALES_RETURN_CREATE") return roles.some(role => ["sales", "inventory"].includes(role));
        if (["SUPPLIER_CREATE", "PURCHASE_ORDER_CREATE", "PURCHASE_ORDER_CONFIRM"].includes(action)) return roles.includes("purchasing");
        if (["SUPPLIER_READ", "PURCHASE_RECEIPT_READ"].includes(action)) return roles.some(role => ["purchasing", "accounting", "inventory"].includes(role));
        if (action === "PURCHASE_ORDER_READ") return roles.some(role => ["purchasing", "accounting"].includes(role));
        if (action === "RETURN_READ") return roles.some(role => ["purchasing", "accounting", "inventory", "sales"].includes(role));
        if (["PURCHASE_RECEIVE", "PURCHASE_RETURN_CREATE", "INVENTORY_ADJUSTMENT"].includes(action)) return roles.some(role => ["inventory", "purchasing"].includes(role));
        if (["PURCHASE_INVOICE_CREATE", "SALES_INVOICE_CREATE", "INVOICE_PAYMENT", "RETURN_SETTLEMENT", "ACCOUNTING_READ", "ACCOUNTING_CURRENCY_CONFIGURE"].includes(action)) return roles.includes("accounting");

        return false;
    }
}
