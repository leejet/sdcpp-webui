import { ref, watch, type Ref } from "vue";
import { fetchServerMedia, readServerApiKey } from "./api";

export function useMediaSource(url: () => string | undefined): { src: Ref<string>; failed: Ref<boolean> } {
    const src = ref("");
    const failed = ref(false);
    watch(url, (current, _, onCleanup) => {
        const abort = new AbortController();
        let objectUrl = "";
        failed.value = false;
        src.value = "";
        onCleanup(() => {
            abort.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        });
        if (!current) return;
        if (current.startsWith("blob:") || !readServerApiKey("")) {
            src.value = current;
            return;
        }
        void fetchServerMedia(current, { signal: abort.signal }).then(async (response) => {
            if (!response.ok) throw new Error("Cannot load media");
            const blob = await response.blob();
            if (abort.signal.aborted) return;
            objectUrl = URL.createObjectURL(blob);
            src.value = objectUrl;
        }).catch(() => {
            if (!abort.signal.aborted) failed.value = true;
        });
    }, { immediate: true });
    return { src, failed };
}
