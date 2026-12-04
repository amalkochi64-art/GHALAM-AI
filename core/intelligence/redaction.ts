/** Conservative redaction for short operational summaries; never treat it as a DLP substitute. */
export function redactSensitiveText(value: string, maxLength = 500): string {
    return String(value)
        .replace(/\bBearer\s+[^\s]+/gi, "Bearer [REDACTED]")
        .replace(/((?:api[_-]?key|password|passwd|secret|access[_-]?token)\s*[:=]\s*)[^\s,;]+/gi, "$1[REDACTED]")
        .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[REDACTED_EMAIL]")
        .slice(0, maxLength);
}
