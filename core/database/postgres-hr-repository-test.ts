import assert from "node:assert/strict";
import { PostgresHrRepository } from "./postgres-hr-repository";
import { PostgresDatabase } from "./postgres-database";
import { HrEmployee, HrEmploymentContract } from "../hr/hr-models";
import { validateContractInput, validateEmployeeInput } from "../hr/hr-validation";

const queries: Array<{ sql: string; values: readonly unknown[] }> = [];
let employee: HrEmployee | undefined;
let contract: HrEmploymentContract | undefined;

const fakeDatabase = {
    query: async (sql: string, values: readonly unknown[] = []) => {
        queries.push({ sql, values });
        if (sql.includes("FROM hr_employees") && sql.includes("id = $2")) {
            return { rows: employee ? [{ payload: employee }] : [], rowCount: employee ? 1 : 0 };
        }
        if (sql.includes("FROM hr_employment_contracts") && sql.includes("employee_id = $2")) {
            return { rows: contract ? [{ payload: contract }] : [], rowCount: contract ? 1 : 0 };
        }
        if (sql.includes("FROM hr_employment_contracts") && sql.includes("id = $2")) {
            return { rows: contract ? [{ payload: contract }] : [], rowCount: contract ? 1 : 0 };
        }
        return { rows: [], rowCount: 0 };
    },
    transaction: async <T>(operation: (client: any) => Promise<T>) => operation({
        query: async (sql: string, values: unknown[] = []) => {
            queries.push({ sql, values });
            if (sql.includes("SELECT id, status FROM hr_employees")) {
                return { rows: employee ? [{ id: employee.id, status: employee.status }] : [], rowCount: employee ? 1 : 0 };
            }
            if (sql.includes("SELECT payload FROM hr_employment_contracts") && sql.includes("FOR UPDATE")) {
                return { rows: contract ? [{ payload: contract }] : [], rowCount: contract ? 1 : 0 };
            }
            if (sql.includes("SELECT id FROM hr_employment_contracts")) {
                return { rows: [], rowCount: 0 };
            }
            if (sql.includes("INSERT INTO hr_employees")) {
                employee = JSON.parse(String(values[14])) as HrEmployee;
                return { rows: [{ payload: employee }], rowCount: 1 };
            }
            if (sql.includes("INSERT INTO hr_employment_contracts")) {
                contract = JSON.parse(String(values[18])) as HrEmploymentContract;
                return { rows: [{ payload: contract }], rowCount: 1 };
            }
            if (sql.includes("UPDATE hr_employment_contracts")) {
                contract = JSON.parse(String(values[3])) as HrEmploymentContract;
                return { rows: [{ payload: contract }], rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
        }
    }),
    ensureTenant: async (_client: unknown, tenantId: string) => {
        if (!tenantId) throw new Error("TENANT_ID_INVALID");
    }
} as unknown as PostgresDatabase;

async function run(): Promise<void> {
    assert.throws(() => validateEmployeeInput({
        employeeNumber: "", firstName: "A", lastName: "B", hireDate: "2026-01-01"
    }), /HR_EMPLOYEE_NUMBER_INVALID/);

    assert.throws(() => validateEmployeeInput({
        employeeNumber: "E-1", firstName: "A", lastName: "B", hireDate: "2026-02-30"
    }), /HR_EMPLOYEE_HIRE_DATE_INVALID/);

    assert.throws(() => validateContractInput({
        employeeId: "employee-1", contractNumber: "C-1", countryCode: "IR",
        workLocationCode: "IR-TEH", legalEmployer: "GHALAM",
        employmentType: "permanent", startDate: "2026-01-01",
        baseSalaryMinor: 1.5, currencyCode: "IRR", currencyExponent: 0,
        payFrequency: "monthly"
    }), /HR_BASE_SALARY_INVALID/);

    assert.throws(() => validateContractInput({
        employeeId: "employee-1", contractNumber: "C-1", countryCode: "IR",
        workLocationCode: "IR-TEH", legalEmployer: "GHALAM",
        employmentType: "permanent", startDate: "2026-02-01", endDate: "2026-01-01",
        baseSalaryMinor: 1000000, currencyCode: "IRR", currencyExponent: 0,
        payFrequency: "monthly"
    }), /HR_CONTRACT_DATE_RANGE_INVALID/);

    const repository = new PostgresHrRepository(fakeDatabase);
    const createdEmployee = await repository.createEmployee("tenant-a", "admin-1", {
        employeeNumber: "EMP-001",
        firstName: "ایوب",
        lastName: "مالکوچی",
        hireDate: "2026-01-01",
        department: "مدیریت",
        jobTitle: "مدیر"
    });

    assert.equal(createdEmployee.tenantId, "tenant-a");
    assert.equal(createdEmployee.status, "active");
    assert.equal(employee?.employeeNumber, "EMP-001");

    const createdContract = await repository.createContract("tenant-a", "admin-1", {
        employeeId: createdEmployee.id,
        contractNumber: "CON-001",
        countryCode: "IR",
        workLocationCode: "IR-LORE",
        legalEmployer: "GHALAM",
        employmentType: "permanent",
        startDate: "2026-01-01",
        baseSalaryMinor: 250000000,
        currencyCode: "IRR",
        currencyExponent: 0,
        payFrequency: "monthly"
    });

    assert.equal(createdContract.status, "draft");
    assert.equal(createdContract.baseSalaryMinor, 250000000);

    const activated = await repository.activateContract("tenant-a", "admin-1", createdContract.id);
    assert.equal(activated?.status, "active");

    const employeeSelects = queries.filter(item => item.sql.includes("FROM hr_employees"));
    assert.ok(employeeSelects.every(item => item.sql.includes("tenant_id = $1") && item.values[0] === "tenant-a"));

    await assert.rejects(() => repository.listEmployees(""), /TENANT_ID_INVALID/);
    await repository.listContracts("tenant-b", createdEmployee.id);
    const tenantBContractQuery = queries.filter(item => item.sql.includes("FROM hr_employment_contracts") && item.sql.includes("employee_id = $2")).at(-1);
    assert.equal(tenantBContractQuery?.values[0], "tenant-b");

    console.log("POSTGRES HR REPOSITORY TEST: PASS");
}

void run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
