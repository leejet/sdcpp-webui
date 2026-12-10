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
    defaultValue: string;
    rules: DglNumberRules;
};

export type DglModelInput = DglVariableField & {
    type: "model";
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
    defaultValue: string;
};

type DglVariableInput = DglNumberInput | DglModelInput | DglChoiceInput | DglMediaInput | (DglVariableField & {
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

export type DglFormValue = string | boolean | File;

const namePattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
const assignment = /^([ \t]*([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*)("(?:[^"\\\r\n]|\\.)*"|true|false|[+-]?[ \t]*\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)([ \t]*[,;]?[ \t]*(?:(?:#|\/\/)[^\r\n]*)?\r?)$/;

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
    if (compare !== undefined && !namePattern.test(compare)) throw new Error('"compare" must name an input or variable.');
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
    return form.inputs.length || form.outputs.length ? form : null;
}

export function hasDglNumberSpecifier(path: string): boolean {
    const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
    return /(?:^|[^%])(?:%%)*%(?:0\d{1,2})?d/.test(name);
}

export function readDglStringVariable(source: string, name: string): string | undefined {
    for (const line of source.split("\n")) {
        const match = line.match(assignment);
        if (match?.[2] === name && match[3].startsWith('"')) return JSON.parse(match[3]);
    }
}

export function dglInputKey(input: DglFormInput): string {
    return `${input.binding}:${input.type}:${input.name}`;
}

function scalarLiteral(input: DglVariableInput, value: DglFormValue): string {
    if (input.type === "checkbox") return value === true ? "true" : "false";
    if (input.type === "integer" || input.type === "number") {
        const literal = validateDglNumber(input.type, String(value), input.rules, input.label);
        return input.type === "number" && !/[.e]/.test(literal) ? literal + ".0" : literal;
    }
    return JSON.stringify(String(value));
}

function tryScalarLiteral(input: DglVariableInput, value: DglFormValue): string | undefined {
    try {
        return scalarLiteral(input, value);
    } catch {
        return undefined;
    }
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
            if (current !== input.defaultValue) lines[input.line] = input.prefix + literal + input.suffix;
        }
    }
    const files = await Promise.all(uploads.map(async ({ name, file }): Promise<[string, DglJobInput]> => {
        const url = await readFileAsDataUrl(file);
        return [name, { type: "bytes", value: url.slice(url.indexOf(",") + 1) }];
    }));
    const entries = strings.concat(files);
    return { source: lines.join("\n"), inputs: entries.length ? Object.fromEntries(entries) : undefined };
}
