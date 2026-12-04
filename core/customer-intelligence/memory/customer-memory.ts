import { CustomerProfile } from "../models/customer-profile";


export class CustomerMemory {

    private customers: CustomerProfile[] = [];

    private requireTenantId(tenantId: string): string {
        if (typeof tenantId !== "string" || tenantId.trim().length === 0) {
            throw new Error("A valid tenantId is required");
        }
        return tenantId;
    }

    private copy(customer: CustomerProfile): CustomerProfile {
        return { ...customer, interests: [...customer.interests] };
    }


    save(customer: CustomerProfile){

        this.requireTenantId(customer?.tenantId);
        if (typeof customer.id !== "string" || customer.id.trim().length === 0) {
            throw new Error("A valid customer id is required");
        }

        const existing = this.customers.find(item => item.tenantId === customer.tenantId && item.id === customer.id);
        if (existing) throw new Error("Customer already exists for this tenant");

        const saved = this.copy(customer);
        this.customers.push(saved);

        return this.copy(saved);

    }



    find(tenantId: string, id:string){

        this.requireTenantId(tenantId);

        return this.customers.find(
            customer => customer.tenantId === tenantId && customer.id === id
        ) && this.copy(this.customers.find(customer => customer.tenantId === tenantId && customer.id === id)!);

    }



    get(tenantId: string, id:string){

        return this.find(tenantId, id);

    }



    update(tenantId: string, id:string,data:Partial<CustomerProfile>){

        this.requireTenantId(tenantId);

        const customer = this.customers.find(item => item.tenantId === tenantId && item.id === id);


        if(!customer){

            return null;

        }


        const { tenantId: _ignoredTenantId, id: _ignoredId, ...safeData } = data;
        Object.assign(customer, safeData);


        return this.copy(customer);

    }



    getAll(tenantId: string){

        this.requireTenantId(tenantId);

        return this.customers.filter(customer => customer.tenantId === tenantId).map(customer => this.copy(customer));

    }



    clear(){

        this.customers=[];

    }


}
