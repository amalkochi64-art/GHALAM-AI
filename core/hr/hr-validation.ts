import {
    HrEmployeeInput,
    HrEmploymentContractInput,
    HrEmploymentType,
    HrPayFrequency
} from "./hr-models";

function requiredText(value: unknown, code: string, maxLength: number): string {
    if (typeof value !== "string") {
        throw new Error(code);
    }

    const normalized = value
        .normalize("NFC")
        .replace(/\u064A/g, "\u06CC")
        .replace(/\u0643/g, "\u06A9")
        .replace(/\u200C/g, "")
        .trim();

    if (!normalized || normalized.length > maxLength) {
        throw new Error(code);
    }

    return normalized;
}

function optionalText(value: unknown, code: string, maxLength: number): string | undefined {
    if (value === undefined || value === null || value === "") {
        return undefined;
    }
    return requiredText(value, code, maxLength);
}

function validIsoDate(value: unknown, code: string): string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new Error(code);
    }

    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));

    if (
        !Number.isFinite(date.getTime()) ||
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
    ) {
        throw new Error(code);
    }

    return value;
}

export function validateTenantId(tenantId: unknown): string {
    return requiredText(tenantId, "TENANT_ID_INVALID", 128);
}

export function validateActorId(actorId: unknown): string {
    return requiredText(actorId, "ACTOR_ID_INVALID", 128);
}

export function validateEmployeeInput(input: HrEmployeeInput): HrEmployeeInput {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
        throw new Error("HR_EMPLOYEE_INPUT_INVALID");
    }

    const employeeNumber = requiredText(input.employeeNumber, "HR_EMPLOYEE_NUMBER_INVALID", 64);
    const firstName = requiredText(input.firstName, "HR_EMPLOYEE_FIRST_NAME_INVALID", 120);
    const lastName = requiredText(input.lastName, "HR_EMPLOYEE_LAST_NAME_INVALID", 120);
    const hireDate = validIsoDate(input.hireDate, "HR_EMPLOYEE_HIRE_DATE_INVALID");
    const workEmail = optionalText(input.workEmail, "HR_EMPLOYEE_EMAIL_INVALID", 254)?.toLowerCase();

    if (workEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(workEmail)) {
        throw new Error("HR_EMPLOYEE_EMAIL_INVALID");
    }

    return {
        employeeNumber,
        firstName,
        lastName,
        hireDate,
        ...(workEmail && { workEmail }),
        ...(optionalText(input.phone, "HR_EMPLOYEE_PHONE_INVALID", 40) && {
            phone: optionalText(input.phone, "HR_EMPLOYEE_PHONE_INVALID", 40)
        }),
        ...(optionalText(input.department, "HR_EMPLOYEE_DEPARTMENT_INVALID", 120) && {
            department: optionalText(input.department, "HR_EMPLOYEE_DEPARTMENT_INVALID", 120)
        }),
        ...(optionalText(input.jobTitle, "HR_EMPLOYEE_JOB_TITLE_INVALID", 120) && {
            jobTitle: optionalText(input.jobTitle, "HR_EMPLOYEE_JOB_TITLE_INVALID", 120)
        })
    };
}

const EMPLOYMENT_TYPES = new Set<HrEmploymentType>([
    "permanent", "fixed_term", "part_time", "hourly", "contractor"
]);

const PAY_FREQUENCIES = new Set<HrPayFrequency>([
    "monthly", "weekly", "biweekly", "hourly"
]);

export function validateContractInput(input: HrEmploymentContractInput): HrEmploymentContractInput {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
        throw new Error("HR_CONTRACT_INPUT_INVALID");
    }

    const employeeId = requiredText(input.employeeId, "HR_EMPLOYEE_ID_INVALID", 128);
    const contractNumber = requiredText(input.contractNumber, "HR_CONTRACT_NUMBER_INVALID", 64);
    const countryCode = requiredText(input.countryCode, "HR_COUNTRY_CODE_INVALID", 2).toUpperCase();
    const workLocationCode = requiredText(input.workLocationCode, "HR_WORK_LOCATION_INVALID", 64);
    const legalEmployer = requiredText(input.legalEmployer, "HR_LEGAL_EMPLOYER_INVALID", 180);
    const startDate = validIsoDate(input.startDate, "HR_CONTRACT_START_DATE_INVALID");
    const endDate = input.endDate === undefined
        ? undefined
        : validIsoDate(input.endDate, "HR_CONTRACT_END_DATE_INVALID");

    if (!/^[A-Z]{2}$/.test(countryCode)) {
        throw new Error("HR_COUNTRY_CODE_INVALID");
    }
    if (endDate && endDate < startDate) {
        throw new Error("HR_CONTRACT_DATE_RANGE_INVALID");
    }
    if (!EMPLOYMENT_TYPES.has(input.employmentType)) {
        throw new Error("HR_EMPLOYMENT_TYPE_INVALID");
    }
    if (!PAY_FREQUENCIES.has(input.payFrequency)) {
        throw new Error("HR_PAY_FREQUENCY_INVALID");
    }
    if (!Number.isSafeInteger(input.baseSalaryMinor) || input.baseSalaryMinor < 0) {
        throw new Error("HR_BASE_SALARY_INVALID");
    }
    if (
        typeof input.currencyCode !== "string" ||
        !/^[A-Za-z]{3}$/.test(input.currencyCode.trim())
    ) {
        throw new Error("HR_CURRENCY_CODE_INVALID");
    }
    if (!Number.isInteger(input.currencyExponent) || input.currencyExponent < 0 || input.currencyExponent > 4) {
        throw new Error("HR_CURRENCY_EXPONENT_INVALID");
    }

    return {
        employeeId,
        contractNumber,
        countryCode,
        workLocationCode,
        legalEmployer,
        employmentType: input.employmentType,
        startDate,
        ...(endDate && { endDate }),
        baseSalaryMinor: input.baseSalaryMinor,
        currencyCode: input.currencyCode.trim().toUpperCase(),
        currencyExponent: input.currencyExponent,
        payFrequency: input.payFrequency
    };
}
