import "dotenv/config";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { PostgresDatabase } from "./postgres-database";
import { PostgresHrRepository } from "./postgres-hr-repository";
import { closeSharedDatabase } from "./shared-database";

function encodeBase64Url(value: unknown): string {
    return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function issueHrToken(tenantId: string, subject: string, roles: string[]): string {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error("HR_API_TEST_JWT_SECRET_MISSING");
    const header = encodeBase64Url({ alg: "HS256", typ: "JWT" });
    const claims = encodeBase64Url({
        sub: subject,
        tenantId,
        iss: "ghalam-ai",
        aud: "ghalam-ai-api",
        roles,
        exp: Math.floor(Date.now() / 1000) + 180
    });
    const content = `${header}.${claims}`;
    const signature = createHmac("sha256", secret).update(content).digest("base64url");
    return `${content}.${signature}`;
}

async function run(): Promise<void> {
    if (!process.env.DATABASE_URL) {
        throw new Error("DATABASE_URL_REQUIRED_FOR_HR_POSTGRES_INTEGRATION_TEST");
    }

    const database = PostgresDatabase.fromEnvironment();
    const repository = new PostgresHrRepository(database);
    const tenantA = `hr-integration-a-${randomUUID()}`;
    const tenantB = `hr-integration-b-${randomUUID()}`;
    let apiServer: Server | undefined;
    const previousJwtSecret = process.env.JWT_SECRET;
    const previousStorageMode = process.env.GHALAM_STORAGE_MODE;
    const previousLearningPersistence = process.env.GHALAM_LEARNING_PERSISTENCE;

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
        await assert.rejects(
            () => repository.createEmployee(tenantA, "integration-admin-a", {
                employeeNumber: "EMP-EMAIL-DUPLICATE",
                firstName: "Duplicate",
                lastName: "Email",
                workEmail: employeeA.workEmail,
                hireDate: "2026-01-04"
            }),
            /HR_EMPLOYEE_EMAIL_ALREADY_EXISTS/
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
        const overlappingContract = await repository.createContract(tenantA, "integration-admin-a", {
            employeeId: employeeA.id,
            contractNumber: "CON-OVERLAP",
            countryCode: "US",
            workLocationCode: "US-NC",
            legalEmployer: "GHALAM Integration",
            employmentType: "fixed_term",
            startDate: "2026-06-01",
            endDate: "2026-12-31",
            baseSalaryMinor: 110000,
            currencyCode: "USD",
            currencyExponent: 2,
            payFrequency: "monthly"
        });
        await assert.rejects(
            () => repository.activateContract(tenantA, "integration-admin-a", overlappingContract.id),
            /HR_CONTRACT_DATE_OVERLAP/
        );
        assert.equal((await repository.cancelContract(tenantA, "integration-admin-a", overlappingContract.id))?.status, "cancelled");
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

        process.env.JWT_SECRET = "ghalam-hr-postgres-api-integration-secret-2026";
        process.env.GHALAM_STORAGE_MODE = "postgresql";
        process.env.GHALAM_LEARNING_PERSISTENCE = "postgres";
        const { default: apiApp } = await import("../../apps/api/src/app");
        apiServer = apiApp.listen(0, "127.0.0.1");
        await new Promise<void>((resolve, reject) => {
            apiServer!.once("listening", resolve);
            apiServer!.once("error", reject);
        });
        const address = apiServer.address();
        if (!address || typeof address === "string") throw new Error("HR_API_TEST_SERVER_BIND_FAILED");
        const baseUrl = `http://127.0.0.1:${address.port}`;
        const hrToken = issueHrToken(tenantA, "integration-hr-admin", ["hr"]);
        const salesToken = issueHrToken(tenantA, "integration-sales-user", ["sales"]);
        const employeeResponse = await fetch(`${baseUrl}/api/hr/employees`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${hrToken}` },
            body: JSON.stringify({
                employeeNumber: `API-${randomUUID().slice(0, 8)}`,
                firstName: "API",
                lastName: "Employee",
                hireDate: "2026-03-01"
            })
        });
        assert.equal(employeeResponse.status, 201);
        const employeeBody = await employeeResponse.json() as { employee: { id: string } };
        const apiEmployeeId = employeeBody.employee.id;
        const readResponse = await fetch(`${baseUrl}/api/hr/employees/${apiEmployeeId}`, {
            headers: { authorization: `Bearer ${hrToken}` }
        });
        assert.equal(readResponse.status, 200);
        const crossTenantRead = await fetch(`${baseUrl}/api/hr/employees/${apiEmployeeId}`, {
            headers: { authorization: `Bearer ${issueHrToken(tenantB, "integration-hr-b", ["hr"])}` }
        });
        assert.equal(crossTenantRead.status, 404);
        const deniedWrite = await fetch(`${baseUrl}/api/hr/employees`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${salesToken}` },
            body: JSON.stringify({
                employeeNumber: "DENIED-001",
                firstName: "Denied",
                lastName: "User",
                hireDate: "2026-03-01"
            })
        });
        assert.equal(deniedWrite.status, 403);
        const unauthenticatedRead = await fetch(`${baseUrl}/api/hr/employees`);
        assert.equal(unauthenticatedRead.status, 401);
        const apiContractResponse = await fetch(`${baseUrl}/api/hr/contracts`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${hrToken}` },
            body: JSON.stringify({
                employeeId: apiEmployeeId,
                contractNumber: `API-CON-${randomUUID().slice(0, 8)}`,
                countryCode: "US",
                workLocationCode: "US-NC",
                legalEmployer: "GHALAM API Integration",
                employmentType: "fixed_term",
                startDate: "2026-04-01",
                endDate: "2026-12-31",
                baseSalaryMinor: 150000,
                currencyCode: "USD",
                currencyExponent: 2,
                payFrequency: "monthly"
            })
        });
        assert.equal(apiContractResponse.status, 201);
        const apiContractBody = await apiContractResponse.json() as { contract: { id: string } };
        const apiContractId = apiContractBody.contract.id;
        const apiContractRead = await fetch(`${baseUrl}/api/hr/contracts/${apiContractId}`, {
            headers: { authorization: `Bearer ${hrToken}` }
        });
        assert.equal(apiContractRead.status, 200);
        const apiContractActivation = await fetch(`${baseUrl}/api/hr/contracts/${apiContractId}/activate`, {
            method: "POST",
            headers: { authorization: `Bearer ${hrToken}` }
        });
        assert.equal(apiContractActivation.status, 200);
        const apiContractEnd = await fetch(`${baseUrl}/api/hr/contracts/${apiContractId}/end`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${hrToken}` },
            body: JSON.stringify({ endDate: "2026-11-30" })
        });
        assert.equal(apiContractEnd.status, 200);
        const statusResponse = await fetch(`${baseUrl}/api/hr/employees/${apiEmployeeId}/status`, {
            method: "PATCH",
            headers: { "content-type": "application/json", authorization: `Bearer ${hrToken}` },
            body: JSON.stringify({ status: "inactive" })
        });
        assert.equal(statusResponse.status, 200);
        const audit = await database.query<{ count: string }>(
            "SELECT count(*)::text AS count FROM audit_events WHERE tenant_id = $1 AND action LIKE 'hr.%'",
            [tenantA]
        );
        assert.ok(Number(audit.rows[0].count) >= 3, "HR API mutations must be audited");
        console.log("POSTGRES HR AUTHENTICATED EMPLOYEE/CONTRACT API, RBAC, TENANT ISOLATION AND AUDIT: PASS");

        console.log("POSTGRES HR MIGRATION 10: PASS");
        console.log("POSTGRES HR EMPLOYEE CREATE/READ/UPDATE/STATUS AND TENANT ISOLATION: PASS");
        console.log("POSTGRES HR CONTRACT PERSISTENCE AND FULL STATUS LIFECYCLE: PASS");
        console.log("POSTGRES HR CONSTRAINTS AND CROSS-TENANT REFERENCES: PASS");
    } finally {
        if (apiServer) {
            await new Promise<void>(resolve => apiServer!.close(() => resolve()));
        }
        await closeSharedDatabase().catch(() => undefined);
        if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousJwtSecret;
        if (previousStorageMode === undefined) delete process.env.GHALAM_STORAGE_MODE;
        else process.env.GHALAM_STORAGE_MODE = previousStorageMode;
        if (previousLearningPersistence === undefined) delete process.env.GHALAM_LEARNING_PERSISTENCE;
        else process.env.GHALAM_LEARNING_PERSISTENCE = previousLearningPersistence;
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
