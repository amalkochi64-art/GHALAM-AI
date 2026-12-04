import { ProductService } from "../../../core/product/service/product-service";
import { SalesPipeline } from "../../../core/sales/pipeline/sales-pipeline";
import { SalesLead } from "../../../core/sales/pipeline/sales-lead";
import {
  TenantContext,
  assertTenantContext
} from "../../../core/tenant/tenant-context";

export interface SalesExecutionInput {
    tenantId?: string;
    tenantContext?: TenantContext;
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

    const message =
      String(input?.message ?? "");

    const tenantId =
      String(input?.tenantId ?? "default-tenant");

    const tenantContext =
      input?.tenantContext as TenantContext | undefined;

    if (!tenantContext) {
      throw new Error(
        "TENANT_CONTEXT_REQUIRED: SalesExecutor requires tenant context"
      );
    }

    assertTenantContext(
      tenantContext,
      tenantId
    );

    const products =
      this.productService.recommendProducts(
        message
      );

    const customerId =
      String(
        input?.customerId ??
        input?.userId ??
        input?.customer?.id ??
        "anonymous-user"
      );

    let lead: SalesLead | undefined;

    if (products.length > 0) {

      const product = products[0];

      lead =
        this.salesPipeline.create({

          id:
            `lead-${Date.now()}-${Math.random()
              .toString(36)
              .slice(2, 8)}`,

          customerId,

          stage: "new",

          value: product.price,

          createdAt: new Date()

        });

    }

    return {

      agent: "sales-agent",

      status: "EXECUTED",

      action: "START_SALES",

      customer: input,

      products,

      lead,

      message:
        products.length > 0
          ? `Product found: ${products[0].name}
Price: ${products[0].price.toLocaleString()}
Stock: ${products[0].stock}`
          : "محصول مورد نظر موجود نیست.",

      timestamp: new Date()

    };
  }

  /*
   * Synchronous runtime boundary.
   *
   * AIOrchestrator is currently synchronous, therefore it must
   * use this method instead of awaiting the public async method.
   */
  executeSync(input: SalesExecutionInput): SalesExecutionResult {
    return this.executeCore(input);
  }

  /*
   * Preserve the original public async contract.
   */
  async execute(input: SalesExecutionInput): Promise<SalesExecutionResult> {
    return this.executeCore(input);
  }
}