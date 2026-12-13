import { normalizeDglNumber, readDglNumberRules, validateDglNumber, type DglNumberRules, type DglNumberType } from "./dglNumbers";
import { readFileAsDataUrl } from "./images";
import type { DglJobInput } from "./types";

export type DglFormOutput = { name: string; label: string } & ({ binding: "result" } | { binding: "file"; path: string; compare?: string; result?: string });

interface DglFormField {
    name: string;
    label: string;
}

type DglTextInputType = "text" | "textarea";

type DglVariableField = DglFormField & {
    binding: "variable";
    line: number;
    prefix: string;
    suffix: string;
};

export type DglNumberInput = DglVariableField & {
    type: DglNumberType;
    list?: false;
    defaultValue: string;
    rules: DglNumberRules;
};

export type DglModelInput = DglVariableField & {
    type: "model";
    list?: false;
    defaultValue: string;
    categories?: string[];
};

export type DglChoiceInput = DglVariableField & {
    type: "select" | "sampler" | "scheduler";
    defaultValue: string;
    options?: string[];
};

export type DglMediaInput = DglVariableField & {
    type: "image" | "video" | "audio";
    list?: false;
    defaultValue: string;
};

/** A list of file paths. `pair` names a number list edited alongside it, one value per item. */
export type DglListInput = DglVariableField & {
    type: "image" | "video" | "audio" | "model";
    list: true;
    defaultValue: string[];
    min: number;
    max?: number;
    categories?: string[];
    pair?: string;
};

export type DglNumberListInput = DglVariableField & {
    type: DglNumberType;
    list: true;
    defaultValue: string[];
    rules: DglNumberRules;
    itemDefault: string;
};

type DglVariableInput = DglNumberInput | DglModelInput | DglChoiceInput | DglMediaInput | DglListInput | DglNumberListInput | (DglVariableField & {
    type: DglTextInputType | "checkbox";
    defaultValue: string | boolean;
});

type DglParameterInput = DglFormField & { binding: "parameter" } & ({
    type: "file";
    accept?: string;
} | {
    type: DglTextInputType;
    defaultValue: string;
});

export type DglFormInput = DglVariableInput | DglParameterInput;

export interface DglForm {
    inputs: DglFormInput[];
    outputs: DglFormOutput[];
}

export type DglFormValue = string | boolean | string[] | File;

const namePattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
const assignment = /^([ \t]*([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*)("(?:[^"\\\r\n]|\\.)*"|\[[ \t]*(?:"(?:[^"\\\r\n]|\\.)*"[ \t]*(?:,[ \t]*"(?:[^"\\\r\n]|\\.)*"[ \t]*)*,?[ \t]*)?\]|\[[ \t]*(?:[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[ \t]*(?:,[ \t]*[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[ \t]*)*,?[ \t]*)?\]|true|false|[+-]?[ \t]*\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)([ \t]*[,;]?[ \t]*(?:(?:#|\/\/)[^\r\n]*)?\r?)$/;

function stringOption(options: Record<string, unknown>, key: string): string | undefined {
    const value = options[key];
    if (value === undefined) return;
    if (typeof value !== "string" || !value.trim()) throw new Error(`"${key}" must be a nonempty string.`);
    return value;
}

function modelCategories(value: unknown): string[] | undefined {
    if (value === undefined) return;
    const list = Array.isArray(value) ? value : [value];
    if (!list.length || list.some((item) => typeof item !== "string" || !item.trim())) {
        throw new Error('"category" must be a nonempty string or a nonempty list of strings.');
    }
    return list;
}

function countOption(options: Record<string, unknown>, key: string): number | undefined {
    const value = options[key];
    if (value === undefined) return;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw new Error(`"${key}" must be a nonnegative integer.`);
    return value;
}

function listItems(literal: string): unknown[] {
    const inner = literal.slice(1, -1).trim().replace(/,$/, "").trim();
    if (!inner) return [];
    if (inner.startsWith('"')) return JSON.parse("[" + inner + "]") as unknown[];
    // Keep number tokens as text: JSON rejects forms such as +1.0, and Number() rounds large integers.
    return inner.split(",").map((item) => item.trim());
}

function pathListInput(field: DglVariableField, type: DglListInput["type"], options: Record<string, unknown>, literal: string): DglListInput {
    const min = countOption(options, "min") ?? 0;
    const max = countOption(options, "max");
    if (max !== undefined && max < min) throw new Error('"max" must not be less than "min".');
    const defaultValue = listItems(literal);
    if (defaultValue.length && !literal.includes('"')) throw new Error(`The default list for "${field.name}" must contain quoted paths.`);
    if (defaultValue.length < min || (max !== undefined && defaultValue.length > max)) {
        throw new Error(`The default list for "${field.name}" must have ${describeCount(min, max)}.`);
    }
    const pair = stringOption(options, "pair");
    if (pair !== undefined && !namePattern.test(pair)) throw new Error('"pair" must name a number list input.');
    const categories = type === "model" ? modelCategories(options.category) : undefined;
    return { ...field, type, list: true, defaultValue: defaultValue as string[], min, max, categories, pair };
}

function numberListInput(field: DglVariableField, type: DglNumberType, options: Record<string, unknown>, literal: string): DglNumberListInput {
    const rules = readDglNumberRules(options, type);
    const defaultValue = literal.includes('"') ? [""] : listItems(literal).map((item) => normalizeDglNumber(type, String(item)) ?? "");
    if (defaultValue.some((item) => normalizeDglNumber(type, item) === undefined)) {
        throw new Error(`The default list for "${field.name}" must contain ${type === "integer" ? "integers" : "numbers"}.`);
    }
    const raw = options.default;
    const itemDefault = raw === undefined ? defaultValue[0] ?? rules.min ?? "0" : typeof raw === "number" ? String(raw) : "";
    validateDglNumber(type, itemDefault, rules, `"default" for ${field.label}`);
    return { ...field, type, list: true, defaultValue, rules, itemDefault };
}

function describeCount(min: number, max: number | undefined): string {
    if (max === undefined) return `at least ${min} item${min === 1 ? "" : "s"}`;
    return min === max ? `exactly ${min} item${min === 1 ? "" : "s"}` : `${min} to ${max} items`;
}

function fieldName(options: Record<string, unknown>): string {
    const name = stringOption(options, "name");
    if (!name || !namePattern.test(name)) throw new Error('"name" must be a DGL identifier.');
    return name;
}

function parameterInput(options: Record<string, unknown>, type: "file" | DglTextInputType): DglParameterInput {
    const name = fieldName(options);
    const label = stringOption(options, "label") ?? name;
    if (type === "file") {
        return { binding: "parameter", name, label, type, accept: stringOption(options, "accept") };
    }
    const { default: defaultValue = "" } = options;
    if (typeof defaultValue !== "string") throw new Error('"default" must be a string.');
    return { binding: "parameter", name, label, type, defaultValue };
}

function scalarInput(options: Record<string, unknown>, line: number, sourceLine: string | undefined): DglVariableInput {
    const match = sourceLine?.match(assignment);
    if (!match) throw new Error("Put this annotation directly above a one-line scalar assignment.");
    const [, prefix, name, literal, suffix] = match;
    const label = stringOption(options, "label") ?? name;
    const field = { binding: "variable", name, label, line, prefix, suffix } as const;
    const type = options.type;
    if (options.list !== undefined && typeof options.list !== "boolean") throw new Error('"list" must be true or false.');
    if (options.list === true) {
        if (type !== "image" && type !== "video" && type !== "audio" && type !== "model" && type !== "integer" && type !== "number") {
            throw new Error('"list" is only allowed for image, video, audio, model, integer and number inputs.');
        }
        if (!literal.startsWith("[")) throw new Error(`The default assignment for "${name}" must be a list.`);
        return type === "integer" || type === "number" ? numberListInput(field, type, options, literal) : pathListInput(field, type, options, literal);
    }
    switch (type) {
        case "text":
        case "textarea":
            if (literal.startsWith('"')) {
                return { ...field, type, defaultValue: JSON.parse(literal) };
            }
            break;
        case "select":
        case "sampler":
        case "scheduler":
            if (literal.startsWith('"')) {
                const raw = options.options;
                if (type === "select" && (!Array.isArray(raw) || !raw.length || raw.some((item) => typeof item !== "string"))) {
                    throw new Error('"options" must be a nonempty list of strings.');
                }
                if (type !== "select" && raw !== undefined) throw new Error('"options" is only allowed for select inputs.');
                return { ...field, type, defaultValue: JSON.parse(literal), options: raw as string[] | undefined };
            }
            break;
        case "image":
        case "video":
        case "audio":
            if (options.min !== undefined || options.max !== undefined) throw new Error('"min" and "max" are only allowed for list inputs.');
            if (literal.startsWith('"')) {
                return { ...field, type, defaultValue: JSON.parse(literal) };
            }
            break;
        case "model":
            if (literal.startsWith('"')) {
                return { ...field, type, defaultValue: JSON.parse(literal), categories: modelCategories(options.category) };
            }
            break;
        case "checkbox":
            if (literal === "true" || literal === "false") {
                return { ...field, type, defaultValue: literal === "true" };
            }
            break;
        case "integer":
        case "number": {
            const value = literal.replace(/[ \t]/g, "");
            if (normalizeDglNumber(type, value) !== undefined) {
                return { ...field, type, defaultValue: value, rules: readDglNumberRules(options, type) };
            }
            break;
        }
        default:
            throw new Error('Expected input "type" to be text, textarea, integer, number, checkbox, select, sampler, scheduler, model, image, video, audio, or file.');
    }
    throw new Error(`The default assignment for "${name}" must match input type "${type}".`);
}

function fileOutput(options: Record<string, unknown>, sourceLine: string | undefined): DglFormOutput {
    const match = sourceLine?.match(assignment);
    if (!match?.[3].startsWith('"')) {
        throw new Error('Put this annotation directly above a one-line file path assignment, or set "name" to show a returned field.');
    }
    const name = match[2];
    const compare = stringOption(options, "compare");
    if (compare !== undefined && !namePattern.test(compare)) throw new Error('"compare" must name an input or variable; a list compares its first item.');
    const result = stringOption(options, "result");
    if (result !== undefined && !namePattern.test(result)) throw new Error('"result" must name a returned field.');
    return { binding: "file", name, label: stringOption(options, "label") ?? name, path: JSON.parse(match[3]), compare, result };
}

export function parseDglForm(source: string): DglForm | null {
    const form: DglForm = { inputs: [], outputs: [] };
    const lines = source.split("\n");
    for (const [line, text] of lines.entries()) {
        const directive = text.match(/^(?:\uFEFF)?[ \t]*#[ \t]*@(input|output)\b([\s\S]*)$/);
        if (!directive) continue;
        const [, kind, annotation] = directive;
        try {
            const options = JSON.parse(annotation);
            if (!options || typeof options !== "object" || Array.isArray(options)) throw new Error("Expected a JSON object.");
            if (kind === "output") {
                const output = options.name === undefined
                    ? fileOutput(options, lines[line + 1])
                    : { binding: "result", name: fieldName(options), label: stringOption(options, "label") ?? options.name } as const;
                if (form.outputs.some((field) => field.name === output.name)) throw new Error(`Duplicate output "${output.name}".`);
                form.outputs.push(output);
            } else {
                const type = options.type;
                const input = type === "file" || ((type === "text" || type === "textarea") && options.name !== undefined)
                    ? parameterInput(options, type)
                    : scalarInput(options, line + 1, lines[line + 1]);
                if (form.inputs.some((field) => field.name === input.name)) throw new Error(`Duplicate input "${input.name}".`);
                form.inputs.push(input);
            }
        } catch (error) {
            throw new Error(`Line ${line + 1} @${kind}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    validatePairs(form);
    return form.inputs.length || form.outputs.length ? form : null;
}

function validatePairs(form: DglForm): void {
    const paired = new Set<string>();
    for (const input of form.inputs) {
        if (!isDglListInput(input) || input.pair === undefined) continue;
        const values = form.inputs.find((field) => field.name === input.pair);
        if (!values || !isDglNumberListInput(values)) throw new Error(`Line ${input.line} @input: "pair" must name a number list input.`);
        if (paired.has(values.name)) throw new Error(`Line ${values.line} @input: "${values.name}" is paired with more than one list.`);
        if (values.defaultValue.length !== input.defaultValue.length) {
            throw new Error(`Line ${values.line + 1}: "${values.name}" must have one value per item in "${input.name}".`);
        }
        paired.add(values.name);
    }
    const unpaired = form.inputs.find((input) => isDglNumberListInput(input) && !paired.has(input.name));
    if (unpaired) throw new Error(`Line ${(unpaired as DglNumberListInput).line} @input: a number list must be named by another list's "pair".`);
}

export function hasDglNumberSpecifier(path: string): boolean {
    const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
    return /(?:^|[^%])(?:%%)*%(?:0\d{1,2})?d/.test(name);
}

/** Reads a string variable, or the first item of a string list. */
export function readDglStringVariable(source: string, name: string): string | undefined {
    for (const line of source.split("\n")) {
        const match = line.match(assignment);
        if (match?.[2] !== name) continue;
        if (match[3].startsWith('"')) return JSON.parse(match[3]);
        if (/^\[[ \t]*"/.test(match[3])) return listItems(match[3])[0] as string;
    }
}

export function dglInputKey(input: DglFormInput): string {
    return `${input.binding}:${input.type}:${input.name}`;
}

export function isDglListInput(input: DglFormInput): input is DglListInput {
    return input.binding === "variable" && "list" in input && input.list === true && input.type !== "integer" && input.type !== "number";
}

export function isDglNumberListInput(input: DglFormInput): input is DglNumberListInput {
    return input.binding === "variable" && "list" in input && input.list === true && (input.type === "integer" || input.type === "number");
}

function numberLiteral(type: DglNumberType, value: string, rules: DglNumberRules, label: string): string {
    const literal = validateDglNumber(type, value, rules, label);
    return type === "number" && !/[.e]/.test(literal) ? literal + ".0" : literal;
}

function scalarLiteral(input: DglVariableInput, value: DglFormValue): string {
    if (isDglNumberListInput(input)) {
        const items = Array.isArray(value) ? value : [];
        return "[" + items.map((item) => numberLiteral(input.type, item, input.rules, input.label)).join(", ") + "]";
    }
    if (isDglListInput(input)) {
        const items = Array.isArray(value) ? value : [];
        if (items.length < input.min || (input.max !== undefined && items.length > input.max)) {
            throw new Error(`${input.label} needs ${describeCount(input.min, input.max)}.`);
        }
        if (items.some((item) => !item)) throw new Error(`Choose a file for each item in ${input.label}.`);
        return "[" + items.map((item) => JSON.stringify(item)).join(", ") + "]";
    }
    if (input.type === "checkbox") return value === true ? "true" : "false";
    if (input.type === "integer" || input.type === "number") return numberLiteral(input.type, String(value), input.rules, input.label);
    return JSON.stringify(String(value));
}

function tryScalarLiteral(input: DglVariableInput, value: DglFormValue): string | undefined {
    try {
        return scalarLiteral(input, value);
    } catch {
        return undefined;
    }
}

export function canWriteDglFormValue(input: DglFormInput, value: DglFormValue): boolean {
    return input.binding === "variable" && tryScalarLiteral(input, value) !== undefined;
}

export function writeDglFormValue(source: string, input: DglFormInput, value: DglFormValue): string {
    if (input.binding !== "variable") return source;
    const literal = tryScalarLiteral(input, value);
    const lines = source.split("\n");
    if (literal === undefined || lines[input.line]?.match(assignment)?.[2] !== input.name) return source;
    lines[input.line] = input.prefix + literal + input.suffix;
    return lines.join("\n");
}

export function isDglFormValueStale(input: DglFormInput, value: DglFormValue): boolean {
    if (input.binding !== "variable") return false;
    const literal = tryScalarLiteral(input, value);
    return literal !== undefined && literal !== tryScalarLiteral(input, input.defaultValue);
}

export async function prepareDglFormRun(source: string, form: DglForm, values: ReadonlyMap<string, DglFormValue>): Promise<{
    source: string;
    inputs?: Record<string, DglJobInput>;
}> {
    const lines = source.split("\n");
    const strings: [string, DglJobInput][] = [];
    const uploads: { name: string; file: File }[] = [];
    for (const input of form.inputs) {
        const value = values.get(dglInputKey(input));
        if (input.type === "file") {
            if (!(value instanceof File)) throw new Error(`Choose a file for ${input.label}.`);
            uploads.push({ name: input.name, file: value });
        } else if (input.binding === "parameter") {
            strings.push([input.name, { type: "string", value: typeof value === "string" ? value : input.defaultValue }]);
        } else {
            const current = value ?? input.defaultValue;
            const literal = scalarLiteral(input, current);
            if (literal !== scalarLiteral(input, input.defaultValue)) lines[input.line] = input.prefix + literal + input.suffix;
        }
    }
    const files = await Promise.all(uploads.map(async ({ name, file }): Promise<[string, DglJobInput]> => {
        const url = await readFileAsDataUrl(file);
        return [name, { type: "bytes", value: url.slice(url.indexOf(",") + 1) }];
    }));
    const entries = strings.concat(files);
    return { source: lines.join("\n"), inputs: entries.length ? Object.fromEntries(entries) : undefined };
}
