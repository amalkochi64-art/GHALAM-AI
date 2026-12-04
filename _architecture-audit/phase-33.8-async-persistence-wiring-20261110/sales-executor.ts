import { ProductService } from "../../../core/product/service/product-service";
import { SalesPipeline } from "../../../core/sales/pipeline/sales-pipeline";
import { SalesLead } from "../../../core/sales/pipeline/sales-lead";
import {
  TenantContext,
  assertTenantContext
} from "../../../core/tenant/tenant-context";

export interface SalesExecutionInput {
    tenantId: string;
    tenantContext: TenantContext;
    customer?: any;
    products?: any[];
    [key: string]: any;
}

export interface SalesExecutionResult {
  agent: string;
  status: string;
  action: "START_SALES";
  customer: any;
  products: any[];
  lead?: SalesLead;
  message: string;
  timestamp: Date;
}

export class SalesExecutor {
  private readonly productService: ProductService;
  private readonly salesPipeline: SalesPipeline;

  constructor(
    productService = new ProductService(),
    salesPipeline = new SalesPipeline()
  ) {
    this.productService = productService;
    this.salesPipeline = salesPipeline;
  }

  private executeCore(input: SalesExecutionInput): SalesExecutionResult {
    const message = String(input?.message ?? "");
    const tenantId = input.tenantId;
    const tenantContext = input.tenantContext;

    if (!tenantContext) {
      throw new Error(
        "TENANT_CONTEXT_REQUIRED: SalesExecutor requires tenant context"
      );
    }

    assertTenantContext(tenantContext, tenantId);

    const products = this.productService.recommendProducts(
      message,
      {},
      tenantId
    );

    const customerId = String(
      input?.customerId ??
      input?.userId ??
      input?.customer?.id ??
      "anonymous-user"
    );

    let lead: SalesLead | undefined;

    if (products.length > 0) {
      const product = products[0];

      lead = this.salesPipeline.create({
        id: "lead-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
        tenantId,
        customerId,
        stage: "new",
        value: product.price,
        createdAt: new Date()
      });
    }

    const selectedProduct = products[0];

    return {
      agent: "sales-agent",
      status: "EXECUTED",
      action: "START_SALES",
      customer: input,
      products,
      lead,
      message: selectedProduct?.isSample
        ? "نمونهٔ نمایشی پیدا شد: " + selectedProduct.name + ". قیمت و موجودی آن تأییدشده نیست."
        : selectedProduct
          ? "Product found: " + selectedProduct.name +
            "\nPrice: " + selectedProduct.price.toLocaleString() +
            "\nStock: " + selectedProduct.stock
          : "محصول مورد نظر موجود نیست.",
      timestamp: new Date()
    };
  }

  executeSync(input: SalesExecutionInput): SalesExecutionResult {
    return this.executeCore(input);
  }

  async execute(input: SalesExecutionInput): Promise<SalesExecutionResult> {
    return this.executeCore(input);
  }
}