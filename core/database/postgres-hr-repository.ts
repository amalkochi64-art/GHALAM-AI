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

function mapEmployeeUniqueViolation(error: unknown): never {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505" && "constraint" in error) {
        if (error.constraint === "hr_employees_tenant_employee_number_uq") {
            throw new Error("HR_EMPLOYEE_NUMBER_ALREADY_EXISTS");
        }
        if (error.constraint === "hr_employees_tenant_work_email_uq") {
            throw new Error("HR_EMPLOYEE_EMAIL_ALREADY_EXISTS");
        }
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
            mapEmployeeUniqueViolation(error);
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
    async updateEmployee(
        tenantIdInput: string,
        actorIdInput: string,
        employeeIdInput: string,
        input: HrEmployeeInput
    ): Promise<HrEmployee | undefined> {
        const tenantId = validateTenantId(tenantIdInput);
        const actorId = validateActorId(actorIdInput);
        const employeeId = validateTenantId(employeeIdInput);
        const employeeInput = validateEmployeeInput(input);

        try {
            return await this.database.transaction(async client => {
                const locked = await client.query<HrEmployeeRow>(
                    "SELECT payload FROM hr_employees WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
                    [tenantId, employeeId]
                );
                const current = locked.rows[0]?.payload;
                if (!current) return undefined;
                const updated: HrEmployee = {
                    ...current,
                    ...employeeInput,
                    updatedAt: new Date().toISOString()
                };
                const result = await client.query<HrEmployeeRow>(
                    `UPDATE hr_employees
                     SET employee_number = $3, first_name = $4, last_name = $5, work_email = $6,
                         phone = $7, department = $8, job_title = $9, hire_date = $10::date,
                         updated_at = $11, payload = $12::jsonb
                     WHERE tenant_id = $1 AND id = $2
                     RETURNING payload`,
                    [
                        tenantId, employeeId, updated.employeeNumber, updated.firstName, updated.lastName,
                        updated.workEmail ?? null, updated.phone ?? null, updated.department ?? null,
                        updated.jobTitle ?? null, updated.hireDate, updated.updatedAt, JSON.stringify(updated)
                    ]
                );
                return result.rows[0] ? { ...result.rows[0].payload } : undefined;
            });
        } catch (error) {
            mapUniqueViolation(error, "hr_employees_tenant_employee_number_uq", "HR_EMPLOYEE_NUMBER_ALREADY_EXISTS");
        }
    }

    async setEmployeeStatus(
        tenantIdInput: string,
        actorIdInput: string,
        employeeIdInput: string,
        status: "active" | "inactive" | "terminated"
    ): Promise<HrEmployee | undefined> {
        const tenantId = validateTenantId(tenantIdInput);
        validateActorId(actorIdInput);
        const employeeId = validateTenantId(employeeIdInput);
        if (!["active", "inactive", "terminated"].includes(status)) {
            throw new Error("HR_EMPLOYEE_STATUS_INVALID");
        }

        return this.database.transaction(async client => {
            const locked = await client.query<HrEmployeeRow>(
                "SELECT payload FROM hr_employees WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
                [tenantId, employeeId]
            );
            const current = locked.rows[0]?.payload;
            if (!current) return undefined;
            if (current.status === "terminated" && status !== "terminated") {
                throw new Error("HR_EMPLOYEE_TERMINATED");
            }
            if (current.status === status) return { ...current };
            if (status === "terminated") {
                const activeContracts = await client.query<{ id: string }>(
                    "SELECT id FROM hr_employment_contracts WHERE tenant_id = $1 AND employee_id = $2 AND status = 'active' LIMIT 1",
                    [tenantId, employeeId]
                );
                if (activeContracts.rows[0]) throw new Error("HR_ACTIVE_CONTRACT_EXISTS");
            }

            const updated: HrEmployee = {
                ...current,
                status,
                updatedAt: new Date().toISOString()
            };
            const result = await client.query<HrEmployeeRow>(
                `UPDATE hr_employees SET status = $3, updated_at = $4, payload = $5::jsonb
                 WHERE tenant_id = $1 AND id = $2 RETURNING payload`,
                [tenantId, employeeId, status, updated.updatedAt, JSON.stringify(updated)]
            );
            return result.rows[0] ? { ...result.rows[0].payload } : undefined;
        });
    }

    async findContract(
        tenantIdInput: string,
        contractIdInput: string
    ): Promise<HrEmploymentContract | undefined> {
        const tenantId = validateTenantId(tenantIdInput);
        const contractId = validateTenantId(contractIdInput);
        const result = await this.database.query<HrContractRow>(
            "SELECT payload FROM hr_employment_contracts WHERE tenant_id = $1 AND id = $2",
            [tenantId, contractId]
        );
        return result.rows[0] ? { ...result.rows[0].payload } : undefined;
    }

    async endContract(
        tenantIdInput: string,
        actorIdInput: string,
        contractIdInput: string,
        endDateInput?: string
    ): Promise<HrEmploymentContract | undefined> {
        const tenantId = validateTenantId(tenantIdInput);
        validateActorId(actorIdInput);
        const contractId = validateTenantId(contractIdInput);
        const endDate = endDateInput ?? new Date().toISOString().slice(0, 10);
        if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(endDate)) {
            throw new Error("HR_CONTRACT_END_DATE_INVALID");
        }
        const [year, month, day] = endDate.split("-").map(Number);
        const parsedEndDate = new Date(Date.UTC(year, month - 1, day));
        if (parsedEndDate.getUTCFullYear() !== year || parsedEndDate.getUTCMonth() !== month - 1 || parsedEndDate.getUTCDate() !== day) {
            throw new Error("HR_CONTRACT_END_DATE_INVALID");
        }

        return this.database.transaction(async client => {
            const locked = await client.query<HrContractRow>(
                "SELECT payload FROM hr_employment_contracts WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
                [tenantId, contractId]
            );
            const current = locked.rows[0]?.payload;
            if (!current) return undefined;
            if (current.status !== "active") throw new Error("HR_CONTRACT_NOT_ACTIVE");
            if (endDate < current.startDate) throw new Error("HR_CONTRACT_DATE_RANGE_INVALID");
            const updated: HrEmploymentContract = {
                ...current,
                endDate,
                status: "ended",
                updatedAt: new Date().toISOString()
            };
            const result = await client.query<HrContractRow>(
                `UPDATE hr_employment_contracts
                 SET end_date = $3::date, status = 'ended', updated_at = $4, payload = $5::jsonb
                 WHERE tenant_id = $1 AND id = $2 AND status = 'active'
                 RETURNING payload`,
                [tenantId, contractId, endDate, updated.updatedAt, JSON.stringify(updated)]
            );
            if (!result.rows[0]) throw new Error("HR_CONTRACT_END_CONFLICT");
            return { ...result.rows[0].payload };
        });
    }

    async cancelContract(
        tenantIdInput: string,
        actorIdInput: string,
        contractIdInput: string
    ): Promise<HrEmploymentContract | undefined> {
        const tenantId = validateTenantId(tenantIdInput);
        validateActorId(actorIdInput);
        const contractId = validateTenantId(contractIdInput);

        return this.database.transaction(async client => {
            const locked = await client.query<HrContractRow>(
                "SELECT payload FROM hr_employment_contracts WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
                [tenantId, contractId]
            );
            const current = locked.rows[0]?.payload;
            if (!current) return undefined;
            if (current.status !== "draft") throw new Error("HR_CONTRACT_NOT_DRAFT");
            const updated: HrEmploymentContract = {
                ...current,
                status: "cancelled",
                updatedAt: new Date().toISOString()
            };
            const result = await client.query<HrContractRow>(
                `UPDATE hr_employment_contracts
                 SET status = 'cancelled', updated_at = $3, payload = $4::jsonb
                 WHERE tenant_id = $1 AND id = $2 AND status = 'draft'
                 RETURNING payload`,
                [tenantId, contractId, updated.updatedAt, JSON.stringify(updated)]
            );
            if (!result.rows[0]) throw new Error("HR_CONTRACT_CANCEL_CONFLICT");
            return { ...result.rows[0].payload };
        });
    }

}
