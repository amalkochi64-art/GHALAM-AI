export type HrEmployeeStatus = "active" | "inactive" | "terminated";

export type HrContractStatus = "draft" | "active" | "ended" | "cancelled";

export type HrEmploymentType = "permanent" | "fixed_term" | "part_time" | "hourly" | "contractor";

export type HrPayFrequency = "monthly" | "weekly" | "biweekly" | "hourly";

export interface HrEmployeeInput {
    employeeNumber: string;
    firstName: string;
    lastName: string;
    workEmail?: string;
    phone?: string;
    department?: string;
    jobTitle?: string;
    hireDate: string;
}

export interface HrEmployee extends HrEmployeeInput {
    id: string;
    tenantId: string;
    status: HrEmployeeStatus;
    createdBy: string;
    createdAt: string;
    updatedAt: string;
}

export interface HrEmploymentContractInput {
    employeeId: string;
    contractNumber: string;
    countryCode: string;
    workLocationCode: string;
    legalEmployer: string;
    employmentType: HrEmploymentType;
    startDate: string;
    endDate?: string;
    baseSalaryMinor: number;
    currencyCode: string;
    currencyExponent: number;
    payFrequency: HrPayFrequency;
}

export interface HrEmploymentContract extends HrEmploymentContractInput {
    id: string;
    tenantId: string;
    status: HrContractStatus;
    createdBy: string;
    createdAt: string;
    updatedAt: string;
}
