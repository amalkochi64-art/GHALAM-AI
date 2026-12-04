import { Product } from "../models/product-model";

export type StockMovementType = "receive" | "issue";

export interface StockMovement {
    id: string;
    tenantId: string;
    productId: string;
    actorId: string;
    type: StockMovementType;
    quantity: number;
    delta: number;
    reason: string;
    requestKey: string;
    stockAfter: number;
    createdAt: string;
}

export interface StockMovementResult {
    movement: StockMovement;
    product: Product;
    replayed: boolean;
}

export function validateStockMovementInput(type: StockMovementType, quantity: number, reason: string, requestKey: string): void {
    if (type !== "receive" && type !== "issue") throw new Error("STOCK_MOVEMENT_TYPE_INVALID");
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1_000_000) throw new Error("STOCK_MOVEMENT_QUANTITY_INVALID");
    if (typeof reason !== "string" || !reason.trim() || reason.trim().length > 256) throw new Error("STOCK_MOVEMENT_REASON_INVALID");
    if (typeof requestKey !== "string" || !requestKey.trim() || requestKey.length > 128) throw new Error("STOCK_MOVEMENT_REQUEST_KEY_INVALID");
}
