import { computed, onBeforeUnmount, reactive, ref, watch, type Ref } from "vue";
import { createStoredRef } from "./settings";
import { enhancePrompt } from "./prompt-enhancement-api";

interface PromptPreset {
    id: string;
    name: string;
    prompt: string;
}

const defaultPresetPrompt = "Expand the user's image or video prompt into a detailed, coherent visual description. Preserve the subject, intent, and explicit constraints. Add useful composition, lighting, atmosphere, and visual details without unrelated elements. Return only the enhanced prompt, without explanations, headings, or quotation marks.";
const defaultPresets: PromptPreset[] = [{ id: "default", name: "General", prompt: defaultPresetPrompt }];
const legacySystemPromptKey = "sdcpp-webui-enhance-system-prompt";

function normalizePresets(value: unknown): PromptPreset[] {
    if (Array.isArray(value) && value.length > 0 && value.every(item => item && typeof item.id === "string" && item.id &&
        typeof item.name === "string" && typeof item.prompt === "string") && new Set(value.map(item => item.id)).size === value.length) {
        return value;
    }
    return defaultPresets;
}

function newPresetId(): string {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function takeLegacySystemPrompt(): string | null {
    try {
        const stored = window.localStorage.getItem(legacySystemPromptKey);
        window.localStorage.removeItem(legacySystemPromptKey);
        const value = stored == null ? null : JSON.parse(stored);
        return typeof value === "string" ? value : null;
    } catch {
        return null;
    }
}

export function usePromptEnhancement(prompt: Ref<string>, mode: Ref<string>) {
    const storedString = (key: string, fallback = "") => createStoredRef(`sdcpp-webui-enhance-${key}`, fallback,
        (value: unknown) => typeof value === "string" ? value : fallback);
    const baseUrl = storedString("base-url");
    const apiKey = storedString("api-key");
    const model = storedString("model");
    const presets = createStoredRef<PromptPreset[]>("sdcpp-webui-enhance-presets", defaultPresets, normalizePresets);
    const activePresetId = storedString("preset", "default");
    // Older versions kept an unsaved system prompt beside the presets; keep its text as a preset.
    const legacyPrompt = takeLegacySystemPrompt();
    const legacyBase = presets.value.find(item => item.id === activePresetId.value);
    if (legacyPrompt?.trim() && legacyPrompt !== legacyBase?.prompt) {
        const match = presets.value.find(item => item.prompt === legacyPrompt);
        if (match) {
            activePresetId.value = match.id;
        } else {
            const id = newPresetId();
            presets.value = [...presets.value, { id, name: legacyBase ? `${legacyBase.name} (edited)` : "Custom", prompt: legacyPrompt }];
            activePresetId.value = id;
        }
    }
    const activePreset = computed(() => presets.value.find(item => item.id === activePresetId.value) ?? presets.value[0]);
    if (activePreset.value.id !== activePresetId.value) activePresetId.value = activePreset.value.id;

    function updateActive(patch: Partial<PromptPreset>): void {
        const id = activePreset.value.id;
        presets.value = presets.value.map(item => item.id === id ? { ...item, ...patch } : item);
    }

    const systemPrompt = computed({ get: () => activePreset.value.prompt, set: (value: string) => updateActive({ prompt: value }) });
    const presetName = computed({ get: () => activePreset.value.name, set: (value: string) => updateActive({ name: value }) });
    const canDeletePreset = computed(() => presets.value.length > 1);
    const canResetPreset = computed(() => activePreset.value.id === "default" && activePreset.value.prompt !== defaultPresetPrompt);
    const configured = computed(() => Boolean(baseUrl.value.trim() && model.value.trim() && systemPrompt.value.trim()));
    const enhancing = ref(false);
    const error = ref("");
    const original = ref<string | null>(null);
    const canRestore = computed(() => original.value !== null);
    let controller: AbortController | null = null;
    let applying = false;

    function selectPreset(id: string): void {
        if (presets.value.some(item => item.id === id)) activePresetId.value = id;
    }

    function addPreset(base: string, prompt: string): void {
        const id = newPresetId();
        const names = new Set(presets.value.map(item => item.name));
        let name = base;
        for (let index = 2; names.has(name); index++) name = `${base} ${index}`;
        presets.value = [...presets.value, { id, name, prompt }];
        activePresetId.value = id;
    }

    function createPreset(): void {
        addPreset("Untitled preset", "");
    }

    function duplicatePreset(): void {
        addPreset(`${activePreset.value.name.trim() || "Untitled preset"} copy`, activePreset.value.prompt);
    }

    function removePreset(): void {
        if (!canDeletePreset.value) return;
        const index = presets.value.findIndex(item => item.id === activePreset.value.id);
        presets.value = presets.value.filter((_, i) => i !== index);
        activePresetId.value = presets.value[Math.min(index, presets.value.length - 1)].id;
    }

    function resetPreset(): void {
        if (canResetPreset.value) updateActive({ prompt: defaultPresetPrompt });
    }

    function setPrompt(value: string): void {
        applying = true;
        prompt.value = value;
        applying = false;
    }

    function cancel(): void {
        controller?.abort();
        controller = null;
        enhancing.value = false;
    }

    function restore(): void {
        cancel();
        if (original.value !== null) setPrompt(original.value);
        original.value = null;
        error.value = "";
    }

    async function enhance(): Promise<void> {
        if (enhancing.value || !(original.value ?? prompt.value).trim()) return;
        error.value = "";
        if (!configured.value) {
            error.value = "Configure the API URL, model, and system prompt in Settings first.";
            return;
        }
        const previous = prompt.value;
        const previousOriginal = original.value;
        const source = previousOriginal ?? previous;
        const current = new AbortController();
        controller = current;
        enhancing.value = true;
        let timedOut = false;
        const timeout = window.setTimeout(() => { timedOut = true; current.abort(); }, 120_000);
        try {
            await enhancePrompt({
                baseUrl: baseUrl.value, apiKey: apiKey.value, model: model.value,
                systemPrompt: systemPrompt.value, prompt: source,
            }, current.signal, text => {
                if (controller !== current || current.signal.aborted) return;
                original.value = source;
                setPrompt(text);
            });
        } catch (cause) {
            if (controller !== current) return;
            setPrompt(previous);
            original.value = previousOriginal;
            error.value = timedOut ? "The API request timed out. Try again." : cause instanceof TypeError
                ? "Cannot reach the API. Check its URL, connection, and browser CORS access."
                : cause instanceof Error ? cause.message : String(cause);
        } finally {
            window.clearTimeout(timeout);
            if (controller === current) {
                controller = null;
                enhancing.value = false;
            }
        }
    }

    watch([prompt, mode], () => {
        if (applying) return;
        cancel();
        original.value = null;
        error.value = "";
    }, { flush: "sync" });
    onBeforeUnmount(cancel);

    return reactive({
        baseUrl, apiKey, model, systemPrompt, presetName, presets, activePresetId, canDeletePreset, canResetPreset, configured,
        enhancing, error, canRestore, selectPreset, createPreset, duplicatePreset, removePreset, resetPreset, enhance, cancel, restore,
    });
}

export type PromptEnhancement = ReturnType<typeof usePromptEnhancement>;
