export type DglNumberType = "integer" | "number";
export type DglNumberRules = Partial<Record<"min" | "max" | "step" | "multipleOf", string>>;

export function normalizeDglNumber(type: DglNumberType, value: string): string | undefined {
    const text = value.trim();
    if (type === "integer") {
        const match = text.match(/^([+-]?)0*(\d+)$/);
        if (!match) return;
        const negative = match[1] === "-";
        const digits = match[2];
        const limit = negative ? "9223372036854775808" : "9223372036854775807";
        if (digits.length < limit.length || (digits.length === limit.length && digits <= limit)) {
            return (negative && digits !== "0" ? "-" : "") + digits;
        }
    } else if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) && Number.isFinite(Number(text))) {
        return String(Number(text));
    }
}

function compare(type: DglNumberType, left: string, right: string): number {
    const a = type === "integer" ? BigInt(left) : Number(left);
    const b = type === "integer" ? BigInt(right) : Number(right);
    return a < b ? -1 : a > b ? 1 : 0;
}

// Use the displayed decimal values for grid arithmetic to preserve both
// signed 64-bit integers and steps such as 0.1 without rounding artifacts.
function decimalGrid(value: string, base: string, stride: string) {
    const parts = [value, base, stride].map((text) => {
        const [coefficient, exponent = "0"] = text.split("e");
        const [whole, fraction = ""] = coefficient.split(".");
        return { digits: BigInt(whole + fraction), exponent: Number(exponent) - fraction.length };
    });
    const exponent = Math.min(...parts.map((part) => part.exponent));
    const [current, origin, increment] = parts.map((part) => part.digits * BigInt(10) ** BigInt(part.exponent - exponent));
    return { current, origin, increment, exponent };
}

function onGrid(value: string, base: string, stride: string): boolean {
    const { current, origin, increment } = decimalGrid(value, base, stride);
    return (current - origin) % increment === BigInt(0);
}

export function readDglNumberRules(options: Record<string, unknown>, type: DglNumberType): DglNumberRules {
    const rules: DglNumberRules = {};
    for (const key of ["min", "max", "step", "multipleOf"] as const) {
        const raw = options[key];
        if (raw === undefined) continue;
        const text = typeof raw === "string" || (typeof raw === "number" && (type === "number" || Number.isSafeInteger(raw)))
            ? String(raw) : "";
        const value = normalizeDglNumber(type, text);
        if (value === undefined) {
            throw new Error(type === "integer"
                ? `"${key}" must be a signed 64-bit integer. Quote integers outside the safe JSON number range.`
                : `"${key}" must be a finite number.`);
        }
        if ((key === "step" || key === "multipleOf") && compare(type, value, "0") <= 0) {
            throw new Error(`"${key}" must be positive.`);
        }
        rules[key] = value;
    }
    if (rules.min !== undefined && rules.max !== undefined && compare(type, rules.min, rules.max) > 0) {
        throw new Error('"min" must be less than or equal to "max".');
    }
    return rules;
}

export function validateDglNumber(type: DglNumberType, value: string, rules: DglNumberRules, label: string): string {
    const normalized = normalizeDglNumber(type, value);
    if (normalized === undefined) {
        throw new Error(type === "integer" ? `${label} must be a signed 64-bit integer.` : `${label} must be a finite number.`);
    }
    if (rules.min !== undefined && compare(type, normalized, rules.min) < 0) {
        throw new Error(`${label} must be at least ${rules.min}.`);
    }
    if (rules.max !== undefined && compare(type, normalized, rules.max) > 0) {
        throw new Error(`${label} must be at most ${rules.max}.`);
    }
    const base = rules.min ?? "0";
    if (rules.step !== undefined && !onGrid(normalized, base, rules.step)) {
        throw new Error(`${label} must use increments of ${rules.step} from ${base}.`);
    }
    if (rules.multipleOf !== undefined && !onGrid(normalized, "0", rules.multipleOf)) {
        throw new Error(`${label} must be a multiple of ${rules.multipleOf}.`);
    }
    return normalized;
}

export function stepDglNumber(type: DglNumberType, value: string, rules: DglNumberRules, direction: 1 | -1): string | undefined {
    const stride = rules.step ?? rules.multipleOf;
    const normalized = normalizeDglNumber(type, value);
    if (stride === undefined || normalized === undefined) return;
    const base = rules.step === undefined ? "0" : rules.min ?? "0";
    const { current, origin, increment, exponent } = decimalGrid(normalized, base, stride);
    const remainder = ((current - origin) % increment + increment) % increment;
    const next = current + (direction === 1 ? increment - remainder : -(remainder || increment));
    const result = normalizeDglNumber(type, exponent === 0 ? String(next) : `${next}e${exponent}`);
    if (result === undefined || result === normalized) return;
    if (rules.min !== undefined && compare(type, result, rules.min) < 0) return;
    if (rules.max !== undefined && compare(type, result, rules.max) > 0) return;
    return result;
}

export function describeDglNumberRules(type: DglNumberType, rules: DglNumberRules): string {
    const { min, max, step, multipleOf } = rules;
    const details = [];
    if (min !== undefined && max !== undefined) details.push(`${min}–${max}`);
    else if (min !== undefined) details.push(`≥ ${min}`);
    else if (max !== undefined) details.push(`≤ ${max}`);
    if (step !== undefined && !(type === "integer" && step === "1")) details.push(`step ${step}`);
    if (multipleOf !== undefined) details.push(`×${multipleOf}`);
    return details.join(" · ");
}
