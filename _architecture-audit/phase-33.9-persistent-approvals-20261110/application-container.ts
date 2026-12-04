import {SalesEngine} from "../../sales/engine/sales-engine";
import {OfferWorkflow} from "../../sales/offer/offer-workflow";
import {ApprovalService} from "../../admin/approval/service/approval-service";
import {EventBus} from "../../events/event-bus";
import {CustomerProfileService} from "../../customer/profile/customer-profile-service";
import {AnalyticsEngine} from "../../analytics/analytics-engine";
import {SecurityService} from "../../security/security-service";
import {ProductService} from "../../product/service/product-service";
import {SalesPipeline} from "../../sales/pipeline/sales-pipeline";
import {SalesExecutor} from "../../../agents/sales-agent/execution/sales-executor";


export class ApplicationContainer{

sales:SalesEngine;
approval:ApprovalService;
offerWorkflow:OfferWorkflow;
events:EventBus;
customer:CustomerProfileService;
analytics:AnalyticsEngine;
security:SecurityService;

product:ProductService;
salesPipeline:SalesPipeline;
salesExecutor:SalesExecutor;


constructor(){

this.events = new EventBus();

this.approval = new ApprovalService();

this.offerWorkflow = new OfferWorkflow(
this.approval,
this.events
);

this.sales = new SalesEngine();

this.product = new ProductService();

this.salesPipeline = new SalesPipeline();

this.salesExecutor = new SalesExecutor(
this.product,
this.salesPipeline
);

this.customer = new CustomerProfileService();

this.analytics = new AnalyticsEngine();

this.security = new SecurityService();

}

}