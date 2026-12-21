import { randomUUID } from "node:crypto";
import { QueryResultRow } from "pg";
import {
    HrEmployee,
    HrEmployeeInput,
    HrEmploymentContract,
    HrEmploymentContractInput
} from "../hr/hr-models";
import {
    validateActorId,
    validateContractInput,
    validateEmployeeInput,
    validateTenantId
} from "../hr/hr-validation";
import { PostgresDatabase } from "./postgres-database";

interface HrEmployeeRow extends QueryResultRow {
    id?: string;
    status?: string;
    payload: HrEmployee;
}

interface HrContractRow extends QueryResultRow {
    id?: string;
    payload: HrEmploymentContract;
}

function mapUniqueViolation(error: unknown, constraint: string, code: string): never {
    if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "23505" &&
        "constraint" in error &&
        error.constraint === constraint
    ) {
        throw new Error(code);
    }
    throw error;
}

export class PostgresHrRepository {
    constructor(private readonly database: PostgresDatabase) {}

    async createEmployee(
        tenantIdInput: string,
        actorIdInput: string,
        input: HrEmployeeInput
    ): Promise<HrEmployee> {
        const tenantId = validateTenantId(tenantIdInput);
        const actorId = validateActorId(actorIdInput);
        const employeeInput = validateEmployeeInput(input);
        const now = new Date().toISOString();
        const employee: HrEmployee = {
            ...employeeInput,
            id: randomUUID(),
            tenantId,
            status: "active",
            createdBy: actorId,
            createdAt: now,
            updatedAt: now
        };

        try {
            return await this.database.transaction(async client => {
                await this.database.ensureTenant(client, tenantId);
                const result = await client.query<HrEmployeeRow>(
                    `INSERT INTO hr_employees
                     (tenant_id, id, employee_number, first_name, last_name, work_email, phone,
                      department, job_title, status, hire_date, created_by, created_at, updated_at, payload)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::date,$12,$13,$14,$15::jsonb)
                     RETURNING payload`,
                    [
                        tenantId, employee.id, employee.employeeNumber, employee.firstName, employee.lastName,
                        employee.workEmail ?? null, employee.phone ?? null, employee.department ?? null,
                        employee.jobTitle ?? null, employee.status, employee.hireDate, actorId,
                        now, now, JSON.stringify(employee)
                    ]
                );
                return { ...result.rows[0].payload };
            });
        } catch (error) {
            mapUniqueViolation(error, "hr_employees_tenant_employee_number_uq", "HR_EMPLOYEE_NUMBER_ALREADY_EXISTS");
        }
    }

    async findEmployee(tenantIdInput: string, employeeIdInput: string): Promise<HrEmployee | undefined> {
        const tenantId = validateTenantId(tenantIdInput);
        const employeeId = validateTenantId(employeeIdInput);
        const result = await this.database.query<HrEmployeeRow>(
            "SELECT payload FROM hr_employees WHERE tenant_id = $1 AND id = $2",
            [tenantId, employeeId]
        );
        return result.rows[0] ? { ...result.rows[0].payload } : undefined;
    }

    async listEmployees(tenantIdInput: string, limit = 100): Promise<HrEmployee[]> {
        const tenantId = validateTenantId(tenantIdInput);
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
            throw new Error("HR_EMPLOYEE_LIMIT_INVALID");
        }
        const result = await this.database.query<HrEmployeeRow>(
            "SELECT payload FROM hr_employees WHERE tenant_id = $1 ORDER BY created_at DESC, id LIMIT $2",
            [tenantId, limit]
        );
        return result.rows.map(row => ({ ...row.payload }));
    }

    async createContract(
        tenantIdInput: string,
        actorIdInput: string,
        input: HrEmploymentContractInput
    ): Promise<HrEmploymentContract> {
        const tenantId = validateTenantId(tenantIdInput);
        const actorId = validateActorId(actorIdInput);
        const contractInput = validateContractInput(input);
        const now = new Date().toISOString();
        const contract: HrEmploymentContract = {
            ...contractInput,
            id: randomUUID(),
            tenantId,
            status: "draft",
            createdBy: actorId,
            createdAt: now,
            updatedAt: now
        };

        try {
            return await this.database.transaction(async client => {
                await this.database.ensureTenant(client, tenantId);
                const employee = await client.query<{ id: string; status: string }>(
                    "SELECT id, status FROM hr_employees WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
                    [tenantId, contract.employeeId]
                );
                if (!employee.rows[0]) {
                    throw new Error("HR_EMPLOYEE_NOT_FOUND");
                }
                if (employee.rows[0].status === "terminated") {
                    throw new Error("HR_EMPLOYEE_TERMINATED");
                }

                const result = await client.query<HrContractRow>(
                    `INSERT INTO hr_employment_contracts
                     (tenant_id, id, employee_id, contract_number, country_code, work_location_code,
                      legal_employer, employment_type, start_date, end_date, base_salary_minor,
                      currency_code, currency_exponent, pay_frequency, status, created_by,
                      created_at, updated_at, payload)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::date,$10::date,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb)
                     RETURNING payload`,
                    [
                        tenantId, contract.id, contract.employeeId, contract.contractNumber,
                        contract.countryCode, contract.workLocationCode, contract.legalEmployer,
                        contract.employmentType, contract.startDate, contract.endDate ?? null,
                        contract.baseSalaryMinor, contract.currencyCode, contract.currencyExponent,
                        contract.payFrequency, contract.status, actorId, now, now, JSON.stringify(contract)
                    ]
                );
                return { ...result.rows[0].payload };
            });
        } catch (error) {
            mapUniqueViolation(error, "hr_employment_contracts_tenant_contract_number_uq", "HR_CONTRACT_NUMBER_ALREADY_EXISTS");
        }
    }

    async activateContract(
        tenantIdInput: string,
        actorIdInput: string,
        contractIdInput: string
    ): Promise<HrEmploymentContract | undefined> {
        const tenantId = validateTenantId(tenantIdInput);
        const actorId = validateActorId(actorIdInput);
        const contractId = validateTenantId(contractIdInput);

        return this.database.transaction(async client => {
            const locked = await client.query<HrContractRow>(
                "SELECT payload FROM hr_employment_contracts WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
                [tenantId, contractId]
            );
            const current = locked.rows[0]?.payload;
            if (!current) {
                return undefined;
            }
            if (current.status !== "draft") {
                throw new Error("HR_CONTRACT_NOT_DRAFT");
            }

            const employee = await client.query<{ id: string; status: string }>(
                "SELECT id, status FROM hr_employees WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
                [tenantId, current.employeeId]
            );
            if (!employee.rows[0]) {
                throw new Error("HR_EMPLOYEE_NOT_FOUND");
            }
            if (employee.rows[0].status === "terminated") {
                throw new Error("HR_EMPLOYEE_TERMINATED");
            }

            const overlap = await client.query<{ id: string }>(
                `SELECT id FROM hr_employment_contracts
                 WHERE tenant_id = $1 AND employee_id = $2 AND status = 'active' AND id <> $3
                   AND ($5::date IS NULL OR start_date <= $5::date)
                   AND (end_date IS NULL OR end_date >= $4::date)
                 LIMIT 1`,
                [tenantId, current.employeeId, contractId, current.startDate, current.endDate ?? null]
            );
            if (overlap.rows[0]) {
                throw new Error("HR_CONTRACT_DATE_OVERLAP");
            }

            const updated = {
                ...current,
                status: "active" as const,
                updatedAt: new Date().toISOString()
            };
            const result = await client.query<HrContractRow>(
                `UPDATE hr_employment_contracts
                 SET status = 'active', updated_at = $3, payload = $4::jsonb
                 WHERE tenant_id = $1 AND id = $2 AND status = 'draft'
                 RETURNING payload`,
                [tenantId, contractId, updated.updatedAt, JSON.stringify(updated)]
            );
            if (!result.rows[0]) {
                throw new Error("HR_CONTRACT_ACTIVATION_CONFLICT");
            }
            return { ...result.rows[0].payload };
        });
    }

    async listContracts(
        tenantIdInput: string,
        employeeIdInput: string,
        limit = 100
    ): Promise<HrEmploymentContract[]> {
        const tenantId = validateTenantId(tenantIdInput);
        const employeeId = validateTenantId(employeeIdInput);
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
            throw new Error("HR_CONTRACT_LIMIT_INVALID");
        }
        const result = await this.database.query<HrContractRow>(
            `SELECT payload FROM hr_employment_contracts
             WHERE tenant_id = $1 AND employee_id = $2
             ORDER BY start_date DESC, id LIMIT $3`,
            [tenantId, employeeId, limit]
        );
        return result.rows.map(row => ({ ...row.payload }));
    }
}
