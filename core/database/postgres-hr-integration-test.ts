import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PostgresDatabase } from "./postgres-database";
import { PostgresHrRepository } from "./postgres-hr-repository";

async function run(): Promise<void> {
    if (!process.env.DATABASE_URL) {
        throw new Error("DATABASE_URL_REQUIRED_FOR_HR_POSTGRES_INTEGRATION_TEST");
    }

    const database = PostgresDatabase.fromEnvironment();
    const repository = new PostgresHrRepository(database);
    const tenantA = `hr-integration-a-${randomUUID()}`;
    const tenantB = `hr-integration-b-${randomUUID()}`;

    try {
        await database.migrate();
        await database.migrate();

        const version = await database.query<{ version: number }>(
            "SELECT version FROM schema_migrations WHERE version = $1",
            [10]
        );
        assert.equal(version.rowCount, 1, "HR migration 10 must be recorded");

        const server = await database.query<{ version: string }>(
            "SELECT current_setting('server_version') AS version"
        );
        assert.match(server.rows[0].version, /^16\./, "Integration test requires PostgreSQL 16");

        const employeeA = await repository.createEmployee(tenantA, "integration-admin-a", {
            employeeNumber: "EMP-001",
            firstName: "Integration",
            lastName: "Employee A",
            workEmail: `employee-a-${randomUUID()}@example.test`,
            hireDate: "2026-01-01"
        });
        const employeeB = await repository.createEmployee(tenantB, "integration-admin-b", {
            employeeNumber: "EMP-001",
            firstName: "Integration",
            lastName: "Employee B",
            hireDate: "2026-01-02"
        });

        assert.equal((await repository.findEmployee(tenantA, employeeA.id))?.id, employeeA.id);
        assert.equal(await repository.findEmployee(tenantB, employeeA.id), undefined);
        const updatedEmployee = await repository.updateEmployee(tenantA, "integration-admin-a", employeeA.id, {
            employeeNumber: "EMP-001",
            firstName: "Updated",
            lastName: "Employee A",
            workEmail: employeeA.workEmail,
            hireDate: "2026-01-01"
        });
        assert.equal(updatedEmployee?.firstName, "Updated");
        assert.equal((await repository.findEmployee(tenantB, employeeB.id))?.id, employeeB.id);
        assert.deepEqual((await repository.listEmployees(tenantA)).map(item => item.id), [employeeA.id]);
        await assert.rejects(
            () => repository.listEmployees(""),
            /TENANT_ID_INVALID/
        );
        await assert.rejects(
            () => repository.createEmployee(tenantA, "integration-admin-a", {
                employeeNumber: "EMP-001",
                firstName: "Duplicate",
                lastName: "Employee",
                hireDate: "2026-01-03"
            }),
            /HR_EMPLOYEE_NUMBER_ALREADY_EXISTS/
        );

        const contractA = await repository.createContract(tenantA, "integration-admin-a", {
            employeeId: employeeA.id,
            contractNumber: "CON-001",
            countryCode: "US",
            workLocationCode: "US-NC",
            legalEmployer: "GHALAM Integration",
            employmentType: "permanent",
            startDate: "2026-01-01",
            baseSalaryMinor: 100000,
            currencyCode: "USD",
            currencyExponent: 2,
            payFrequency: "monthly"
        });
        assert.equal(contractA.status, "draft");
        assert.equal((await repository.listContracts(tenantA, employeeA.id)).length, 1);
        assert.equal((await repository.listContracts(tenantB, employeeA.id)).length, 0);

        await assert.rejects(
            () => repository.createContract(tenantA, "integration-admin-a", {
                employeeId: employeeB.id,
                contractNumber: "CON-CROSS-TENANT",
                countryCode: "US",
                workLocationCode: "US-NC",
                legalEmployer: "GHALAM Integration",
                employmentType: "permanent",
                startDate: "2026-01-01",
                baseSalaryMinor: 100000,
                currencyCode: "USD",
                currencyExponent: 2,
                payFrequency: "monthly"
            }),
            /HR_EMPLOYEE_NOT_FOUND/
        );
        await assert.rejects(
            () => repository.createContract(tenantA, "integration-admin-a", {
                employeeId: employeeA.id,
                contractNumber: "CON-001",
                countryCode: "US",
                workLocationCode: "US-NC",
                legalEmployer: "GHALAM Integration",
                employmentType: "permanent",
                startDate: "2026-01-01",
                baseSalaryMinor: 100000,
                currencyCode: "USD",
                currencyExponent: 2,
                payFrequency: "monthly"
            }),
            /HR_CONTRACT_NUMBER_ALREADY_EXISTS/
        );

        const activated = await repository.activateContract(tenantA, "integration-admin-a", contractA.id);
        assert.equal(activated?.status, "active");
        await assert.rejects(
            () => repository.setEmployeeStatus(tenantA, "integration-admin-a", employeeA.id, "terminated"),
            /HR_ACTIVE_CONTRACT_EXISTS/
        );
        const ended = await repository.endContract(tenantA, "integration-admin-a", contractA.id, "2026-12-01");
        assert.equal(ended?.status, "ended");
        assert.equal((await repository.findContract(tenantA, contractA.id))?.status, "ended");
        const terminated = await repository.setEmployeeStatus(tenantA, "integration-admin-a", employeeA.id, "terminated");
        assert.equal(terminated?.status, "terminated");
        await assert.rejects(
            () => repository.setEmployeeStatus(tenantA, "integration-admin-a", employeeA.id, "active"),
            /HR_EMPLOYEE_TERMINATED/
        );

        const contractB = await repository.createContract(tenantB, "integration-admin-b", {
            employeeId: employeeB.id,
            contractNumber: "CON-B-001",
            countryCode: "US",
            workLocationCode: "US-NC",
            legalEmployer: "GHALAM Integration",
            employmentType: "fixed_term",
            startDate: "2026-02-01",
            endDate: "2026-12-31",
            baseSalaryMinor: 120000,
            currencyCode: "USD",
            currencyExponent: 2,
            payFrequency: "monthly"
        });
        const cancelled = await repository.cancelContract(tenantB, "integration-admin-b", contractB.id);
        assert.equal(cancelled?.status, "cancelled");
        assert.equal((await repository.findContract(tenantB, contractB.id))?.status, "cancelled");
        assert.equal(
            await repository.activateContract(tenantB, "integration-admin-b", contractA.id),
            undefined
        );

        console.log("POSTGRES HR MIGRATION 10: PASS");
        console.log("POSTGRES HR EMPLOYEE CREATE/READ/UPDATE/STATUS AND TENANT ISOLATION: PASS");
        console.log("POSTGRES HR CONTRACT PERSISTENCE AND FULL STATUS LIFECYCLE: PASS");
        console.log("POSTGRES HR CONSTRAINTS AND CROSS-TENANT REFERENCES: PASS");
    } finally {
        await database.query(
            "DELETE FROM tenant_registry WHERE tenant_id = ANY($1::text[])",
            [[tenantA, tenantB]]
        ).catch(() => undefined);
        await database.close();
    }
}

void run().catch(error => {
    console.error("POSTGRES HR INTEGRATION TEST: FAIL", error instanceof Error ? error.message : "UNKNOWN_ERROR");
    process.exitCode = 1;
});
