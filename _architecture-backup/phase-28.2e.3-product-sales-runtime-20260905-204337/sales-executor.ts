import { ProductService } from "../../../core/product/service/product-service";

export class SalesExecutor {
  private productService = new ProductService();

  async execute(input: any) {
    const products = this.productService.searchProducts(
      String(input?.message ?? "")
    );

    return {
      agent: "sales-agent",
      status: "EXECUTED",
      action: "START_SALES_FLOW",
      customer: input,
      products,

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

