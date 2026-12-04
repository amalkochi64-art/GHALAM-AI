import { ProductService } from "../../../core/product/service/product-service";
import { SalesPipeline } from "../../../core/sales/pipeline/sales-pipeline";
import { SalesLead } from "../../../core/sales/pipeline/sales-lead";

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

  execute(input: any) {

    const message =
      String(input?.message ?? "");

    const products =
      this.productService.searchProducts(message);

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

      action: "START_SALES_FLOW",

      customer: input,

      products,

      lead,

      message:
        products.length > 0
          ? `
سلام 🌿

محصول مورد نظر شما پیدا شد:

${products[0].name}

💰 قیمت:
${products[0].price.toLocaleString()} تومان

ویژگی‌ها:

${products[0].features
  .map((feature: string) => "✅ " + feature)
  .join("\n")}

موجودی:
${products[0].stock} عدد

آیا عکس محصول یا اطلاعات بیشتری ارسال کنم؟
`
          : "محصول مورد نظر موجود نیست.",

      timestamp: new Date()
    };
  }
}