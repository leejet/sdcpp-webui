import { type Ref, ref, watch } from "vue";
import { createBlankForm } from "./form-defaults";
import type { VaeTilingParams } from "./types";

export function normalizePreviewInterval(value: unknown): number {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? Math.max(1, Math.round(numeric)) : 1;
}

export function normalizePollIntervalMs(value: unknown): number {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
        return 100;
    }
    return Math.max(1, Math.round(numeric));
}

export function normalizeVaeTiling(value: unknown): VaeTilingParams | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return null;
    }
    const stored = value as Record<string, unknown>;
    const params = createBlankForm().vae_tiling_params;
    params.enabled = stored.enabled === true;
    for (const key of ["tile_size_w", "tile_size_h", "target_overlap", "rel_size_w", "rel_size_h"] as const) {
        const numeric = stored[key];
        if (typeof numeric === "number" && Number.isFinite(numeric)) params[key] = numeric;
    }
    return params;
}

type StorageName = "localStorage" | "sessionStorage";

export function createStoredRef<T>(key: string, fallbackValue: T, normalize: (value: any) => T = (value) => value,
    storage: StorageName = "localStorage"): Ref<T> {
    const state = ref(readStoredValue(key, fallbackValue, normalize, storage)) as Ref<T>;

    watch(state, (value) => {
        const normalized = normalize(value);
        const serialized = JSON.stringify(normalized);
        // Normalizers may build a new object or array each time; compare content to avoid a write loop.
        if (normalized !== value && serialized !== JSON.stringify(value)) {
            state.value = normalized;
            return;
        }
        try {
            window[storage].setItem(key, serialized);
        } catch {
            // Storage can be unavailable or full.
        }
    }, { flush: storage === "sessionStorage" ? "sync" : "pre" });

    return state;
}

function readStoredValue<T>(key: string, fallbackValue: T, normalize: (value: any) => T, storage: StorageName): T {
    try {
        const storedValue = window[storage].getItem(key);
        if (storedValue == null) {
            return normalize(fallbackValue);
        }
        return normalize(JSON.parse(storedValue));
    } catch {
        return normalize(fallbackValue);
    }
}
