<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, toRef, watch } from "vue";

import PromptComposer from "./components/PromptComposer.vue";
import PromptEnhancementSettings from "./components/PromptEnhancementSettings.vue";
import ReferenceInputs from "./components/ReferenceInputs.vue";
import brandSvg from "../icon-preview.svg?raw";
import { dimensionError, fitInputDimensions, sizeMultiple } from "./lib/resolution";
import type { Dimensions, InputResolution } from "./lib/resolution";
import { useVideoLength } from "./lib/video-length";
import CollapsibleSection from "./components/CollapsibleSection.vue";
import ModelSelector from "./components/ModelSelector.vue";
import NumberField from "./components/NumberField.vue";
import SearchableSelect from "./components/SearchableSelect.vue";
import MediaDropzone from "./components/MediaDropzone.vue";
import StatusChip from "./components/StatusChip.vue";
import GenerationProgress from "./components/GenerationProgress.vue";
import ImageCompare from "./components/ImageCompare.vue";
import GeneratingCanvas from "./components/GeneratingCanvas.vue";
import DglWorkspace from "./components/DglWorkspace.vue";
import GenerationScriptDialog from "./components/GenerationScriptDialog.vue";
import { cancelJob, exportDglScript, getCapabilities, getJob, readServerApiKey, saveServerApiKey, submitImageJob, submitVideoJob } from "./lib/api";
import type { DglSource } from "./lib/types";
import { applyRecipeDefaults, buildRequestBodyForMode, createBlankForm, formFromCapabilities } from "./lib/form";
import { availableCacheModes, featuresForMode, supportsEta, supportsFlowShift, usesSCM } from "./lib/generation-features";
import { droppedDglScript } from "./lib/dglMedia";
import { dglSessionKey } from "./lib/dglSession";
import { assignImageEntries, clearImageEntries, filesToImageEntries, removeImageEntry } from "./lib/images";
import { createStoredRef, normalizePollIntervalMs, normalizePreviewInterval } from "./lib/settings";
import { getNotificationPermission, isNotificationSupported, requestNotificationPermission, sendBrowserNotification } from "./lib/notifications";
import { useLoraSelection } from "./lib/lora-selection";
import { useTheme } from "./lib/theme";
import { useMediaInput } from "./lib/media-input";
import { usePromptEnhancement } from "./lib/prompt-enhancement";
import type {
    Capabilities,
    Recipe,
    GenerationForm,
    GenerationFeatures,
    GenerationMode,
    ImageEntry,
    ImageTarget,
    Job,
    SampleParams,
    FormLoraEntry,
} from "./lib/types";

const brandIcon = `data:image/svg+xml,${encodeURIComponent(brandSvg)}`;
const baseUrl = createStoredRef<string>("sdcpp-webui-base-url", "", (value: unknown) => String(value || ""));
const serverApiKey = ref(readServerApiKey(baseUrl.value));
const serverAuthRevision = ref(0);
const pollIntervalMs = createStoredRef<number>("sdcpp-webui-poll-interval-ms", 100, normalizePollIntervalMs);
const preferredPreviewMode = createStoredRef<string>("sdcpp-webui-preview-mode", "none", (value: unknown) => typeof value === "string" ? value : "none");
const previewInterval = createStoredRef<number>("sdcpp-webui-preview-interval", 1, normalizePreviewInterval);
const notifyOnCompletion = createStoredRef<boolean>("sdcpp-webui-notify-on-completion", false, (value: unknown) => typeof value === "boolean" ? value : false);
const notificationPermission = ref<NotificationPermission | "unsupported">(getNotificationPermission());
const notificationSupported = computed(() => isNotificationSupported());
const notificationStatusMessage = computed(() => {
    if (!notificationSupported.value || notificationPermission.value === "unsupported") {
        return "Browser notifications are not supported in this browser.";
    }
    if (!notifyOnCompletion.value) {
        return "Enable to get a browser notification when generation finishes, even if the tab is in the background.";
    }
    if (notificationPermission.value === "granted") {
        return "You will be notified when generation finishes.";
    }
    if (notificationPermission.value === "denied") {
        return "Notifications are blocked. Allow notifications for this site in your browser settings, then enable this option again.";
    }
    return "Browser permission is needed before notifications can be shown.";
});
const settingsOpen = ref(false);
const settingsDialog = ref<HTMLDialogElement>();
// Each tab keeps its own page; a new tab starts on the page last used in any tab.
const lastDglOpen = createStoredRef(dglSessionKey("open"), false, (value: unknown) => value === true);
const dglOpen = createStoredRef(dglSessionKey("open"), lastDglOpen.value, (value: unknown) => value === true, "sessionStorage");
watch(dglOpen, (open) => { lastDglOpen.value = open; });
const dglVisited = ref(dglOpen.value);
const dglWorkspace = ref<InstanceType<typeof DglWorkspace>>();
const scriptDialog = ref<InstanceType<typeof GenerationScriptDialog>>();
const { theme, resolvedTheme, toggleTheme } = useTheme();
const themeToggleLabel = computed(() => resolvedTheme.value === "dark" ? "Switch to light mode" : "Switch to dark mode");
const generationMode = ref<GenerationMode>("image");
const lightbox = ref<HTMLDialogElement>();
const generationDetails = ref<HTMLDialogElement | null>(null);
const lightboxImageSrc = ref("");
const lightboxImageAlt = ref("");
let lightboxTrigger: HTMLElement | null = null;
const sectionState = reactive<Record<string, boolean>>({
    sampleAdvanced: false,
    guidance: true,
    guidanceAdvanced: false,
    highNoise: false,
    highNoiseSample: true,
    highNoiseGuidance: true,
    conditioning: false,
    imageSettings: true,
    referenceMedia: true,
    cache: false,
});
const loadingCapabilities = ref(false);
const capabilitiesError = ref("");
const serviceOnline = ref(false);
const capabilities = ref<Capabilities | null>(null);
const selectedRecipe = ref<Recipe | null>(null);
const dimensionMultiple = computed(() => sizeMultiple(selectedRecipe.value?.size_multiple));
const applyRecipeDefaultsOnSelect = createStoredRef<boolean>("sdcpp-webui-apply-recipe-defaults", true, (value: unknown) => typeof value === "boolean" ? value : true);
const modelSelection = ref<Record<string, string>>({});
const modelSelectionComplete = ref(false);
const defaultModelConfigured = computed(() => Boolean(capabilities.value?.model?.name));
const currentJob = ref<Job | null>(null);
const selectedOutputIndex = ref(0);
const comparisonIndex = ref<number | null>(0);
const submittedComparison = ref<{ jobId: string; initialImage: string | null; referenceImages: string[] } | null>(null);
const submittedAspectRatio = ref<number | null>(null);
const statusMessage = ref("");
const statusTone = ref("");
const cancelling = ref(false);
let pollVersion = 0;
const form = reactive<GenerationForm>(createBlankForm());
const useGeneratedSigmas = ref(false);
const followInputSize = ref(true);
const enhancement = usePromptEnhancement(toRef(form, "prompt"), generationMode);
const videoConstraints = computed(() => selectedRecipe.value?.video_constraints);
const videoLength = reactive(useVideoLength(form, videoConstraints));
const composer = ref<InstanceType<typeof PromptComposer> | null>(null);
const modeDrafts = new Map<GenerationMode, GenerationForm>();
const videoInput = useMediaInput("video", toRef(form, "ref_video"));
const audioInput = useMediaInput("audio", toRef(form, "ref_audio"));
const submitting = ref(false);
const exporting = ref(false);

let pollTimer = 0;
let elapsedTimer = 0;
const nowMilliseconds = ref(Date.now());

const modelName = computed(() => {
    const model = capabilities.value?.model;
    return model?.stem || model?.name || "No default model";
});

const supportedModes = computed(() => capabilities.value?.supported_modes || []);
const useSelectedRecipe = computed(() => selectedRecipe.value?.source === "builtin" || selectedRecipe.value?.source === "user");
const loras = useLoraSelection(baseUrl, computed(() => useSelectedRecipe.value ? selectedRecipe.value?.id : capabilities.value?.runtime?.recipe ?? capabilities.value?.runtime?.runtime_recipe?.id));
const recipeMode = computed<GenerationMode>(() => {
    if (useSelectedRecipe.value && selectedRecipe.value) {
        return selectedRecipe.value.defaults?.video_frames !== undefined ? "video" : "image";
    }
    const mode = capabilities.value?.current_mode || (supportedModes.value.length === 1 ? supportedModes.value[0] : "img_gen");
    return mode === "vid_gen" ? "video" : "image";
});
const selectedModeKey = computed<"img_gen" | "vid_gen">(() => generationMode.value === "video" ? "vid_gen" : "img_gen");
const canGenerate = computed(() => useSelectedRecipe.value
    ? modelSelectionComplete.value && recipeMode.value === generationMode.value
    : defaultModelConfigured.value && supportedModes.value.includes(selectedModeKey.value));
const currentJobModeKey = computed<"img_gen" | "vid_gen">(() => currentJob.value?.kind || selectedModeKey.value);
const selectedModeFeatures = computed(() => {
    return capabilities.value?.features_by_mode?.[selectedModeKey.value] || {};
});
const currentJobFeatures = computed(() => {
    return capabilities.value?.features_by_mode?.[currentJobModeKey.value] || selectedModeFeatures.value;
});
const imageOutputFormats = computed(() => {
    return capabilities.value?.output_formats_by_mode?.img_gen || ["png", "jpeg"];
});
const videoOutputFormats = computed(() => {
    return capabilities.value?.output_formats_by_mode?.vid_gen || ["webm", "avi"];
});
const outputFormats = computed(() => generationMode.value === "video" ? videoOutputFormats.value : imageOutputFormats.value);
const samplers = computed(() => capabilities.value?.samplers || ["default"]);
const schedulers = computed(() => capabilities.value?.schedulers || ["default"]);
const presetSigmaScheduler = "preset_sigmas";
const presetSigmaSteps = computed(() => {
    if (generationMode.value !== "image") return 0;
    const sigmas = useSelectedRecipe.value
        ? selectedRecipe.value?.defaults?.custom_sigmas
        : capabilities.value?.defaults_by_mode?.img_gen?.sample_params?.custom_sigmas;
    return Array.isArray(sigmas) && sigmas.length >= 2 ? sigmas.length - 1 : 0;
});
const fixedSigmaSteps = computed(() => useGeneratedSigmas.value ? 0 : presetSigmaSteps.value);
const sampleScheduler = computed({
    get: () => fixedSigmaSteps.value ? presetSigmaScheduler : form.sample_params.scheduler,
    set(scheduler: string) {
        if (presetSigmaSteps.value) useGeneratedSigmas.value = scheduler !== presetSigmaScheduler;
        if (scheduler !== presetSigmaScheduler) form.sample_params.scheduler = scheduler;
    },
});
const availableLoras = computed(() => capabilities.value?.loras || []);
const generationFeatures = computed<GenerationFeatures>(() => {
    const declared = useSelectedRecipe.value ? selectedRecipe.value?.effective_features : capabilities.value?.generation_features;
    const features = { ...declared };
    if (useSelectedRecipe.value) {
        for (const [feature, slots] of Object.entries({
            controlnet: ["control_net"],
            ip_adapter: ["ip_adapter"],
            high_noise: ["high_noise_diffusion_model"],
            preview_tae: ["tae", "taesd"],
            ref_audios: ["audio_vae", "audio_encoder"],
            ref_video_audios: ["audio_vae"],
        })) {
            features[feature] = Boolean(features[feature] && slots.some((slot) => modelSelection.value[slot]));
        }
        if (modelSelection.value.pulid_weights) features.slg = false;
    }
    return featuresForMode(features, generationMode.value);
});
const hasFeature = (name: string): boolean => Boolean(generationFeatures.value[name]);
const inputResolution = computed<InputResolution | null>(() => {
    if (generationMode.value !== "image") return null;
    const initial = hasFeature("init_image") ? form.init_image?.dimensions : undefined;
    const reference = hasFeature("ref_images") ? form.ref_images[0]?.dimensions : undefined;
    const dimensions = initial ?? reference;
    if (!dimensions) return null;
    return {
        label: initial ? "Init image" : "Reference image",
        size: fitInputDimensions(dimensions, capabilities.value?.limits, dimensionMultiple.value),
    };
});
const generationSize = computed(() => followInputSize.value && inputResolution.value
    ? inputResolution.value.size
    : { width: form.width, height: form.height });
const outputAspectRatio = computed(() => {
    if (currentJob.value && submittedAspectRatio.value !== null) return submittedAspectRatio.value;
    const { width, height } = generationSize.value;
    const ratio = width / height;
    return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
});
const mediaProcessing = computed(() => (hasFeature("ref_videos") && form.ref_video?.processing) ||
    (hasFeature("ref_audios") && form.ref_audio?.processing));
const mediaSummary = computed(() => [hasFeature("ref_videos") && form.ref_video ? "1 video" : "",
    hasFeature("ref_audios") && form.ref_audio ? "1 audio" : ""].filter(Boolean).join(" · ") || "No media");
const sampleHasEta = (sample: SampleParams): boolean => supportsEta(sample.sample_method, generationFeatures.value);
const sampleHasFlowShift = (sample: SampleParams): boolean => supportsFlowShift(sample.scheduler, generationFeatures.value);
const sampleHasExtras = (sample: SampleParams): boolean => sampleHasEta(sample) || hasFeature("shifted_timestep");
const hasGuidanceExtras = computed(() => hasFeature("img_cfg") || hasFeature("slg"));
const hasConditioning = computed(() => ["clip_skip", "controlnet", "vace"].some(hasFeature));
const cacheModes = computed(() => availableCacheModes(generationFeatures.value));
const recommendedDimensions = computed(() => {
    const defaults = capabilities.value?.defaults_by_mode?.[selectedModeKey.value] || {};
    const recipeDefaults = recipeMode.value === generationMode.value ? selectedRecipe.value?.defaults : undefined;
    return {
        width: recipeDefaults?.width ?? defaults.width ?? 512,
        height: recipeDefaults?.height ?? defaults.height ?? 512,
    };
});
const queueLimit = computed(() => capabilities.value?.limits?.max_queue_size ?? "unknown");
const canCancelQueued = computed(() => Boolean(currentJobFeatures.value.cancel_queued ?? capabilities.value?.features?.cancel_queued));
const canCancelGenerating = computed(() => Boolean(currentJobFeatures.value.cancel_generating ?? capabilities.value?.features?.cancel_generating));
const supportsPreview = computed(() => hasFeature("preview"));
const previewModes = computed(() => capabilities.value?.preview_modes || ["none", "proj", "tae", "vae"]);
const previewMode = computed(() => supportsPreview.value && previewModes.value.includes(preferredPreviewMode.value) &&
    (preferredPreviewMode.value !== "tae" || hasFeature("preview_tae")) ? preferredPreviewMode.value : "none");

const currentStatus = computed(() => currentJob.value?.status || "idle");
const currentJobKind = computed(() => currentJob.value?.kind || null);
const currentImages = computed(() => currentJobKind.value === "img_gen" ? currentJob.value?.result?.images || [] : []);
const selectedGenerationSource = computed(() => {
    const index = Math.min(selectedOutputIndex.value, currentImages.value.length - 1);
    const source = currentJobKind.value === "vid_gen" ? currentJob.value?.result?.generation_info : currentImages.value[index]?.generation_info;
    return typeof source === "string" && source.trim() ? source : undefined;
});
const selectedImage = computed(() => {
    if (!currentImages.value.length) {
        return null;
    }
    const index = Math.min(selectedOutputIndex.value, currentImages.value.length - 1);
    const image = currentImages.value[index];
    const format = currentJob.value?.result?.output_format || form.output_format || "png";
    return `data:image/${format};base64,${image.b64_json}`;
});
const comparisonInputs = computed(() => {
    const inputs = submittedComparison.value;
    if (currentStatus.value !== "completed" || !selectedImage.value || !inputs || inputs.jobId !== currentJob.value?.id) return null;
    return inputs.initialImage || inputs.referenceImages.length ? inputs : null;
});
const comparisonSource = computed(() => {
    const inputs = comparisonInputs.value;
    const index = comparisonIndex.value;
    return inputs && index !== null ? inputs.initialImage || inputs.referenceImages[index] : null;
});
const videoMimeType = computed(() => currentJobKind.value === "vid_gen" ? currentJob.value?.result?.mime_type || "" : "");
const videoFrameCount = computed(() => currentJobKind.value === "vid_gen" ? currentJob.value?.result?.frame_count || 0 : 0);
const videoFps = computed(() => currentJobKind.value === "vid_gen" ? currentJob.value?.result?.fps || 0 : 0);
const videoPreviewSrc = computed(() => {
    if (currentJobKind.value !== "vid_gen" || !currentJob.value?.result?.b64_json) {
        return null;
    }
    if (currentJob.value?.result?.output_format === "avi") {
        return null;
    }
    if (!videoMimeType.value.startsWith("video/")) {
        return null;
    }
    return `data:${videoMimeType.value};base64,${currentJob.value.result.b64_json}`;
});
const animatedVideoImageSrc = computed(() => {
    if (currentJobKind.value !== "vid_gen" || !currentJob.value?.result?.b64_json) {
        return null;
    }
    if (videoMimeType.value !== "image/webp") {
        return null;
    }
    return `data:image/webp;base64,${currentJob.value.result.b64_json}`;
});
const previewImageSrc = computed(() => animatedVideoImageSrc.value || selectedImage.value);
const livePreviewSrc = computed(() => {
    if (currentStatus.value !== "generating" || !currentJob.value?.preview?.b64_json) {
        return null;
    }
    return `data:image/png;base64,${currentJob.value.preview.b64_json}`;
});
const downloadableSrc = computed(() => {
    const result = currentJob.value?.result;
    if (currentJobKind.value === "vid_gen" && result?.b64_json && videoMimeType.value) {
        return `data:${videoMimeType.value};base64,${result.b64_json}`;
    }
    return selectedImage.value;
});

const canCancelCurrentJob = computed(() => {
    if (!currentJob.value || cancelling.value || currentJob.value.cancel_requested) {
        return false;
    }
    if (currentStatus.value === "queued") {
        return canCancelQueued.value;
    }
    if (currentStatus.value === "generating") {
        return canCancelGenerating.value;
    }
    return false;
});

const isJobRunning = computed(() => {
    return currentStatus.value === "queued" || currentStatus.value === "generating";
});

function buildSampleSummary(sample: SampleParams, fixedSteps = 0): string {
    const scheduler = fixedSteps ? "Preset sigmas" : sample.scheduler || "default";
    const method = sample.sample_method || "default";
    const steps = fixedSteps || sample.sample_steps || 0;
    const flowShift = sample.flow_shift === "" || sample.flow_shift == null
        ? "flow auto"
        : `flow ${sample.flow_shift}`;
    return [scheduler, ...(!fixedSteps && sampleHasFlowShift(sample) ? [flowShift] : []), method, `${steps} steps`].join(" · ");
}

function buildGuidanceSummary(sample: SampleParams): string {
    const cfg = sample.guidance.txt_cfg;
    const distilled = sample.guidance.distilled_guidance;
    return `cfg ${cfg}` + (hasFeature("distilled_guidance") ? ` · distilled ${distilled}` : "");
}

const sampleSummary = computed(() => buildSampleSummary(form.sample_params, fixedSigmaSteps.value));
const guidanceSummary = computed(() => buildGuidanceSummary(form.sample_params));
const highNoiseSummary = computed(() => {
    return `moe ${formatSummaryNumber(form.moe_boundary)} · ${buildSampleSummary(form.high_noise_sample_params)} · ${buildGuidanceSummary(form.high_noise_sample_params)}`;
});
function loraInactiveReason(item: FormLoraEntry): string {
    if (!item.path.trim()) return "";
    if (!hasFeature("lora")) return "Inactive: this model does not support LoRA.";
    if (item.is_high_noise && !hasFeature("high_noise")) return "Inactive: this model has no high-noise stage.";
    if (capabilities.value && !availableLoras.value.some((lora) => lora.path === item.path)) return "Inactive: file not found. Select another LoRA or refresh files.";
    return "";
}
const showLoras = computed(() => hasFeature("lora") || loras.value.length > 0);
const showLoraHighNoise = computed(() => hasFeature("high_noise") || loras.value.some((item) => item.is_high_noise));
const loraSummary = computed(() => {
    const configured = loras.value.filter((item) => item.path.trim());
    const inactive = configured.filter((item) => loraInactiveReason(item)).length;
    return configured.length ? `${configured.length} LoRA${configured.length === 1 ? "" : "s"}${inactive ? ` (${inactive} inactive)` : ""}` : "No LoRA";
});
const loraOptions = computed(() => [
    ...availableLoras.value.map((lora) => ({ value: lora.path, label: lora.display_path || lora.path })),
    ...[...new Set(loras.value.map((item) => item.path).filter((path) => path && !availableLoras.value.some((lora) => lora.path === path)))].map((path) => ({ value: path, label: `${path} (unavailable)` })),
]);
const imageSettingsSummary = computed(() => {
    const parts: string[] = [];
    if (hasFeature("init_image") && hasFeature("img2img") && form.init_image) parts.push(`Denoising ${formatSummaryNumber(form.strength)}`);
    if (hasFeature("ip_adapter_image")) parts.push(`IP-Adapter ${formatSummaryNumber(form.ip_adapter_strength)}`);
    return parts.join(" · ");
});
const cacheSummary = computed(() => {
    const mode = form.cache.mode || "disabled";
    if (mode === "disabled") {
        return "Disabled";
    }
    const option = String(form.cache.option || "").trim();
    return option ? `${mode} · ${option}` : mode;
});
const conditioningSummary = computed(() => {
    const parts: string[] = [];
    if (hasFeature("clip_skip")) parts.push(`clip_skip ${formatSummaryNumber(form.clip_skip, 0)}`);
    if (hasFeature("controlnet")) parts.push(`control ${formatSummaryNumber(form.control_strength)}`);
    if (hasFeature("vace")) parts.push(`vace ${formatSummaryNumber(form.vace_strength)}`);
    return parts.join(" · ");
});

function defaultOutputFormatForMode(mode: GenerationMode): string {
    if (mode === "video") {
        return videoOutputFormats.value[0] || "webm";
    }
    return imageOutputFormats.value[0] || "png";
}

function ensureOutputFormatForMode(mode = generationMode.value): void {
    const validFormats = mode === "video" ? videoOutputFormats.value : imageOutputFormats.value;
    if (!validFormats.length) {
        return;
    }
    if (!validFormats.includes(form.output_format)) {
        form.output_format = defaultOutputFormatForMode(mode);
    }
}

function setMessage(message: string, tone = ""): void {
    statusMessage.value = message;
    statusTone.value = tone;
}

function randomizeSeed(): void {
    form.seed = crypto.getRandomValues(new Uint32Array(1))[0];
}

function clearMessage(): void {
    setMessage("", "");
}

function deepAssign(target: Record<string, any>, ...sources: Record<string, any>[]): Record<string, any> {
    for (const source of sources) {
        if (!source) continue;
        for (const key of Object.keys(source)) {
            const sv = source[key];
            if (sv !== null && typeof sv === "object" && !Array.isArray(sv) &&
                target[key] !== null && typeof target[key] === "object" && !Array.isArray(target[key])) {
                deepAssign(target[key], sv);
            } else {
                target[key] = sv;
            }
        }
    }
    return target;
}

function applyForm(nextForm: GenerationForm): void {
    deepAssign(form, createBlankForm(), nextForm);
}

function updateCatalogRecipe(recipe: Recipe | null): void {
    if (selectedRecipe.value) {
        selectedRecipe.value = recipe;
        syncGenerationMode(recipeMode.value);
    }
    else if (recipe) selectRecipe(recipe);
}

function updateModelSelection(selection: Record<string, string>, complete: boolean): void {
    modelSelection.value = selection;
    modelSelectionComplete.value = complete;
}

function selectRecipe(recipe: Recipe, refreshCurrent = true): void {
    selectedRecipe.value = recipe;
    syncGenerationMode(recipeMode.value);
    if (applyRecipeDefaultsOnSelect.value) {
        useGeneratedSigmas.value = false;
        if (!useSelectedRecipe.value && capabilities.value?.runtime?.runtime_recipe) {
            const defaults = formFromCapabilities(capabilities.value);
            for (const key of ["width", "height", "video_frames", "fps", "strength"] as const) form[key] = defaults[key];
            deepAssign(form.sample_params, defaults.sample_params);
            deepAssign(form.high_noise_sample_params, defaults.high_noise_sample_params);
        } else {
            applyRecipeDefaults(form, recipe.defaults);
        }
    }
    if (applyRecipeDefaultsOnSelect.value) videoLength.resetDuration();
    ensureOutputFormatForMode(recipeMode.value);
    if (!useSelectedRecipe.value && refreshCurrent) void refreshCapabilities(true);
}

let capabilitiesRequest = 0;

async function refreshCapabilities(preserveMessage = false): Promise<void> {
    const request = ++capabilitiesRequest;
    loadingCapabilities.value = true;
    capabilitiesError.value = "";
    try {
        const response = await getCapabilities(baseUrl.value);
        if (request !== capabilitiesRequest) return;
        const initializeForm = !capabilities.value;
        const modelChanged = response.runtime?.revision !== capabilities.value?.runtime?.revision;
        capabilities.value = response;
        serviceOnline.value = true;
        syncGenerationMode(recipeMode.value);
        if (initializeForm) {
            const defaults = formFromCapabilities(response);
            defaults.prompt = form.prompt || defaults.prompt;
            defaults.negative_prompt = form.negative_prompt || defaults.negative_prompt;
            applyForm(defaults);
            if (selectedRecipe.value && applyRecipeDefaultsOnSelect.value) applyRecipeDefaults(form, selectedRecipe.value.defaults);
            videoLength.resetDuration();
        }
        if (response.runtime?.runtime_recipe && (!selectedRecipe.value || (modelChanged && !useSelectedRecipe.value))) {
            selectRecipe(response.runtime.runtime_recipe, false);
        }
        ensureOutputFormatForMode();
        if (!preserveMessage) clearMessage();
    } catch (error) {
        if (request !== capabilitiesRequest) return;
        capabilitiesError.value = error instanceof Error ? error.message : String(error);
        serviceOnline.value = false;
        if (!preserveMessage) setMessage(capabilitiesError.value, "error");
    } finally {
        if (request === capabilitiesRequest) loadingCapabilities.value = false;
    }
}

function applyServerApiKey(): void {
    try {
        saveServerApiKey(baseUrl.value, serverApiKey.value);
        serverApiKey.value = readServerApiKey(baseUrl.value);
    } catch (error) {
        capabilitiesError.value = error instanceof Error ? error.message : String(error);
        return;
    }
    serverAuthRevision.value += 1;
    void refreshCapabilities();
}

function toggleSection(section: string): void {
    sectionState[section] = !sectionState[section];
}

function syncGenerationMode(mode: GenerationMode): void {
    if (mode !== generationMode.value) {
        modeDrafts.set(generationMode.value, { ...form });
        const draft = modeDrafts.get(mode) || formFromCapabilities({ ...capabilities.value, current_mode: mode === "video" ? "vid_gen" : "img_gen" });
        // Media decoding owns object URLs; keep video/audio references alive across mode switches.
        Object.assign(form, draft, { ref_video: form.ref_video, ref_audio: form.ref_audio });
        if (mode === "video" && !modeDrafts.has(mode)) videoLength.resetDuration();
    }
    generationMode.value = mode;
    ensureOutputFormatForMode(mode);
}

function openSettings(): void {
    refreshNotificationPermission();
    composer.value?.close();
    settingsOpen.value = true;
}

async function onNotifyToggle(): Promise<void> {
    if (notifyOnCompletion.value) {
        await ensureNotificationPermission();
    }
}

function showPage(dgl: boolean): void {
    composer.value?.close();
    dglOpen.value = dgl;
    if (dgl) dglVisited.value = true;
}

async function openDglDraft(script: DglSource, name: string): Promise<boolean> {
    dglVisited.value = true;
    await nextTick();
    if (!dglWorkspace.value?.openImportedDraft(script, name)) return false;
    showPage(true);
    return true;
}

watch(settingsOpen, (open) => {
    const dialog = settingsDialog.value;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
}, { flush: "post" });

async function openEnhancementSettings(): Promise<void> {
    composer.value?.close();
    settingsOpen.value = true;
    await nextTick();
    document.getElementById("enhance-base-url")?.focus();
}

function stopPolling(): void {
    if (pollTimer) {
        window.clearTimeout(pollTimer);
        pollTimer = 0;
    }
}

function stopElapsedTimer(): void {
    if (elapsedTimer) {
        window.clearInterval(elapsedTimer);
        elapsedTimer = 0;
    }
}

function startElapsedTimer(): void {
    stopElapsedTimer();
    nowMilliseconds.value = Date.now();
    elapsedTimer = window.setInterval(() => {
        nowMilliseconds.value = Date.now();
    }, 100);
}

function refreshNotificationPermission(): void {
    notificationPermission.value = getNotificationPermission();
}

async function ensureNotificationPermission(): Promise<void> {
    if (!notifyOnCompletion.value || !notificationSupported.value) {
        return;
    }
    notificationPermission.value = await requestNotificationPermission();
}

function notifyJobFinished(status: string, kind: string | null, errorMessage?: string): void {
    if (!notifyOnCompletion.value || !notificationSupported.value || notificationPermission.value !== "granted") {
        return;
    }
    const isVideo = kind === "vid_gen";
    if (status === "completed") {
        sendBrowserNotification(isVideo ? "Video generation completed" : "Image generation completed", {
            body: isVideo ? "Your video is ready." : "Your image is ready.",
            tag: currentJob.value?.id,
        });
    } else if (status === "failed") {
        sendBrowserNotification("Generation failed", {
            body: errorMessage || "Generation failed.",
            tag: currentJob.value?.id,
        });
    } else if (status === "cancelled") {
        sendBrowserNotification("Generation cancelled", {
            body: "The generation job was cancelled.",
            tag: currentJob.value?.id,
        });
    }
}

async function pollJob(id: string): Promise<void> {
    stopPolling();
    const version = ++pollVersion;
    try {
        const job = await getJob(baseUrl.value, id);
        if (version !== pollVersion) return;
        currentJob.value = job;
        serviceOnline.value = true;
        if (currentStatus.value === "queued" || currentStatus.value === "generating") {
            pollTimer = window.setTimeout(() => pollJob(id), normalizePollIntervalMs(pollIntervalMs.value));
            if (job.cancel_requested) {
                setMessage("Cancellation requested. Waiting for generation to stop.", "");
            } else {
                clearMessage();
            }
            return;
        }
        stopElapsedTimer();
        void refreshCapabilities(true);
        if (currentStatus.value === "completed") {
            setMessage(currentJob.value?.kind === "vid_gen" ? "Video generation completed." : "Image generation completed.", "success");
            notifyJobFinished("completed", currentJob.value?.kind || null);
            return;
        }
        if (currentStatus.value === "cancelled") {
            setMessage("Job cancelled.", "error");
            notifyJobFinished("cancelled", currentJob.value?.kind || null);
            return;
        }
        if (currentStatus.value === "failed") {
            const message = currentJob.value?.error?.message || "Generation failed.";
            setMessage(message, "error");
            notifyJobFinished("failed", currentJob.value?.kind || null, message);
        }
    } catch (error) {
        if (version !== pollVersion) return;
        serviceOnline.value = false;
        setMessage(error instanceof Error ? error.message : String(error), "error");
        if (currentJob.value?.id === id && isJobRunning.value) {
            pollTimer = window.setTimeout(() => pollJob(id), normalizePollIntervalMs(pollIntervalMs.value));
        } else {
            stopElapsedTimer();
        }
    }
}

function buildCurrentRequest(): { mode: GenerationMode; request: ReturnType<typeof buildRequestBodyForMode>; body: Record<string, unknown> } | undefined {
    const model = useSelectedRecipe.value && selectedRecipe.value
        ? { recipe: selectedRecipe.value.id, models: { ...modelSelection.value } }
        : undefined;
    if (model && !capabilities.value?.generation_model_selection) {
        setMessage("Recipe selection in generation requires a server that supports it.", "error");
        return undefined;
    }
    const mode = generationMode.value;
    const size = generationSize.value;
    const invalidSize = dimensionError(size, capabilities.value?.limits, dimensionMultiple.value);
    if (invalidSize) { setMessage(invalidSize, "error"); return undefined; }
    if (mode === "video" && videoLength.error) { setMessage(videoLength.error, "error"); return undefined; }
    try {
        const request = buildRequestBodyForMode(mode, {
            ...form,
            ...size,
            ...(mode === "video" ? { video_frames: videoLength.frames, fps: videoLength.fps } : {}),
            lora: loras.value.filter((item) => !loraInactiveReason(item)),
            preview_mode: previewMode.value,
            preview_interval: normalizePreviewInterval(previewInterval.value),
        }, generationFeatures.value);
        if (fixedSigmaSteps.value) {
            // Preset schedules can exceed the step limit for generated schedules.
            request.sample_params.sample_steps = null;
        } else if (presetSigmaSteps.value) {
            request.sample_params.custom_sigmas = [];
        }
        return { mode, request, body: model ? { ...request, model } : request };
    } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error), "error");
        return undefined;
    }
}

async function exportDgl(): Promise<void> {
    if (!capabilities.value?.dgl_export || !canGenerate.value || isJobRunning.value || mediaProcessing.value || submitting.value || exporting.value) return;
    const built = buildCurrentRequest();
    if (!built) return;
    exporting.value = true;
    try {
        clearMessage();
        const result = await exportDglScript(baseUrl.value, built.mode === "video" ? "vid_gen" : "img_gen", built.body);
        scriptDialog.value?.show(
            { source: result.source, warnings: result.warnings },
            selectedRecipe.value?.id || "sdcpp-export",
        );
    } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error), "error");
    } finally {
        exporting.value = false;
    }
}

async function generate(): Promise<void> {
    if (!canGenerate.value || isJobRunning.value || mediaProcessing.value || submitting.value) return;
    const built = buildCurrentRequest();
    if (!built) return;
    const { mode, request, body } = built;
    submitting.value = true;
    try {
        await ensureNotificationPermission();
        clearMessage();
        startElapsedTimer();
        const job = mode === "video"
            ? await submitVideoJob(baseUrl.value, body)
            : await submitImageJob(baseUrl.value, body);
        selectedOutputIndex.value = 0;
        comparisonIndex.value = 0;
        submittedComparison.value = mode === "image" ? {
            jobId: job.id,
            initialImage: request.init_image || null,
            referenceImages: request.init_image ? [] : request.ref_images || [],
        } : null;
        const ratio = Number(request.width) / Number(request.height);
        submittedAspectRatio.value = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
        currentJob.value = job;
        await pollJob(currentJob.value.id);
    } catch (error) {
        stopElapsedTimer();
        setMessage(error instanceof Error ? error.message : String(error), "error");
    } finally {
        submitting.value = false;
    }
}

async function cancelCurrentJob(): Promise<void> {
    if (!currentJob.value?.id || !canCancelCurrentJob.value) {
        return;
    }
    const id = currentJob.value.id;
    cancelling.value = true;
    stopPolling();
    ++pollVersion;
    try {
        currentJob.value = await cancelJob(baseUrl.value, id);
        await pollJob(id);
    } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error), "error");
        pollTimer = window.setTimeout(() => pollJob(id), normalizePollIntervalMs(pollIntervalMs.value));
    } finally {
        cancelling.value = false;
    }
}

async function addLora(): Promise<void> {
    const index = loras.value.length;
    loras.value.push({
        path: "",
        multiplier: 1,
        is_high_noise: false,
    });
    await nextTick();
    document.getElementById(`lora-${index}`)?.focus();
}

function removeLora(index: number): void {
    loras.value.splice(index, 1);
}

async function assignImages(target: ImageTarget, files: FileList): Promise<void> {
    const readDimensions = generationMode.value === "image" && (target === "init_image" || target === "ref_images");
    const images = await filesToImageEntries(files, readDimensions);
    if (!images.length) {
        return;
    }
    assignImageEntries(form, target, images);
}

function clearImage(target: ImageTarget): void {
    clearImageEntries(form, target);
}

function openImageEntry(image: ImageEntry | null): void {
    openLightbox(image?.dataUrl, image?.name);
}

function removeCollectionImage(target: "ref_images" | "control_frames", index: number): void {
    removeImageEntry(form, target, index);
}

async function replaceCollectionImage(target: "ref_images" | "control_frames", image: ImageEntry, files: FileList): Promise<void> {
    if (!files.length) return;
    const [replacement] = await filesToImageEntries([files[0]], generationMode.value === "image" && target === "ref_images");
    const index = form[target].indexOf(image);
    if (replacement && index >= 0) form[target].splice(index, 1, replacement);
}

function selectOutput(index: number): void {
    selectedOutputIndex.value = index;
}

function setGenerationSize(size: Dimensions): void {
    if (inputResolution.value) followInputSize.value = false;
    form.width = size.width;
    form.height = size.height;
}

function formatUnixTime(milliseconds: number | undefined): string {
    if (!milliseconds) {
        return "No job";
    }
    return new Date(milliseconds).toLocaleString();
}

function formatElapsed(job: Job | null): string {
    if (!job?.started) return "Idle";
    const elapsed = ((job.completed || nowMilliseconds.value) - job.started) / 1000;
    const total = Math.round(Math.max(0, elapsed) * 100) / 100;
    if (total < 60) return `${total.toFixed(2)}s`;
    const minutes = Math.floor(total / 60);
    return `${minutes}m ${(total - minutes * 60).toFixed(2)}s`;
}

function formatSummaryNumber(value: number, digits = 3): string {
    const numeric = Number(value ?? 0);
    if (!Number.isFinite(numeric)) {
        return "0";
    }
    return Number(numeric.toFixed(digits)).toString();
}

function downloadSelected(): void {
    if (!downloadableSrc.value) {
        return;
    }
    const link = document.createElement("a");
    link.href = downloadableSrc.value;
    link.download = `${currentJob.value?.id || "output"}.${currentJob.value?.result?.output_format || form.output_format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
}

function openLightbox(src: string | null | undefined = previewImageSrc.value, alt = "Expanded image"): void {
    if (!src) {
        return;
    }
    lightboxTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    composer.value?.close();
    lightboxImageSrc.value = src;
    lightboxImageAlt.value = alt;
    void nextTick(() => {
        if (lightbox.value && !lightbox.value.open) lightbox.value.showModal();
    });
}

function closeLightbox(): void {
    lightboxImageSrc.value = "";
    lightboxImageAlt.value = "";
    if (lightboxTrigger?.getClientRects().length) lightboxTrigger.focus();
    else document.getElementById("generation-prompt")?.focus();
}

async function onPaste(event: ClipboardEvent): Promise<void> {
    if (!event.clipboardData?.files?.length || settingsOpen.value) return;
    await acceptReferenceFiles(event.clipboardData.files);
}

function onReferenceDragover(event: DragEvent): void {
    if (event.dataTransfer?.types.includes("Files")) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
    }
}

async function onReferenceDrop(event: DragEvent): Promise<void> {
    const files = event.dataTransfer?.files;
    if (event.defaultPrevented || !files?.length) return;
    event.preventDefault();
    const script = droppedDglScript(event);
    if (script) {
        try {
            await openDglDraft({ source: await script.text() }, script.name);
        } catch (error) {
            setMessage(error instanceof Error ? error.message : String(error), "error");
        }
        return;
    }
    await acceptReferenceFiles(files);
}

async function acceptReferenceFiles(files: FileList): Promise<void> {
    const target = hasFeature("init_image") ? "init_image" : hasFeature("ref_images") ? "ref_images" : null;
    if (!target) {
        setMessage("The selected model does not support initial or reference images.", "error");
        return;
    }
    try {
        await assignImages(target, files);
    } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error), "error");
    }
}

watch(baseUrl, (value) => {
    selectedRecipe.value = null;
    serverApiKey.value = readServerApiKey(value);
});

watch(cacheModes, (modes) => { if (!modes.includes(form.cache.mode)) form.cache.mode = "disabled"; });
watch(generationFeatures, (features) => {
    if (generationMode.value === "video" && !features.ref_video_audios) videoInput.setUseAudio(false);
});

watch(generationMode, (mode) => {
    ensureOutputFormatForMode(mode);
});

watch(imageOutputFormats, () => {
    ensureOutputFormatForMode();
});

watch(videoOutputFormats, () => {
    ensureOutputFormatForMode();
});

onMounted(() => {
    refreshNotificationPermission();
    window.addEventListener("paste", onPaste);
    refreshCapabilities();
});

onBeforeUnmount(() => {
    stopPolling();
    stopElapsedTimer();
    window.removeEventListener("paste", onPaste);
});
</script>

<template>
    <div class="shell studio-shell" :class="{ 'studio-shell--creating': !dglOpen }">
        <header class="studio-header">
            <a class="studio-brand" href="#" aria-label="stable-diffusion.cpp home" @click.prevent="showPage(false)"><img class="studio-brand__mark" :src="brandIcon" alt="" /><span>stable-diffusion.cpp</span></a>
            <nav class="segmented studio-nav" :class="{ 'studio-nav--second': dglOpen }" aria-label="Pages">
                <span class="studio-nav__indicator" aria-hidden="true"></span>
                <button type="button" :aria-pressed="!dglOpen" @click="showPage(false)">Studio</button>
                <button type="button" :aria-pressed="dglOpen" @click="showPage(true)">DGL</button>
            </nav>
            <div class="studio-header__actions">
                <StatusChip :status="serviceOnline ? 'online' : 'offline'" :label="serviceOnline ? 'Online' : 'Offline'" />
                <button class="btn-ghost studio-theme-toggle" type="button" :aria-label="themeToggleLabel" :title="themeToggleLabel" @click="toggleTheme">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
                        <template v-if="resolvedTheme === 'dark'">
                            <circle cx="12" cy="12" r="4" />
                            <path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" />
                        </template>
                        <path v-else d="M20.9 13.3A9 9 0 0 1 10.7 3.1a9 9 0 1 0 10.2 10.2Z" />
                    </svg>
                </button>
                <button class="btn-ghost studio-theme-toggle" type="button" aria-label="Settings" title="Settings" aria-haspopup="dialog" @click="openSettings">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
                        <circle cx="12" cy="12" r="3" />
                        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
                    </svg>
                </button>
            </div>
        </header>
        <dialog ref="settingsDialog" class="generation-details studio-settings" aria-labelledby="settings-title" @close="settingsOpen = false">
            <div class="generation-details__header">
                <h2 id="settings-title">Settings</h2>
                <div class="settings-heading">
                    <button class="btn-secondary" type="button" @click="refreshCapabilities()" :disabled="loadingCapabilities">{{ loadingCapabilities ? 'Refreshing…' : 'Refresh server info' }}</button>
                    <form method="dialog"><button class="btn-ghost" type="submit">Close</button></form>
                </div>
            </div>
            <div v-if="settingsOpen" class="settings generation-details__body">
                <div class="settings__grid">
                    <div class="field">
                        <label for="theme">Theme</label>
                        <select id="theme" v-model="theme">
                            <option value="system">Device</option>
                            <option value="light">Light</option>
                            <option value="dark">Dark</option>
                        </select>
                    </div>
                    <div class="field">
                        <label for="server-base-url">Base URL</label>
                        <input id="server-base-url" v-model="baseUrl" placeholder="Leave blank to use same origin" />
                    </div>
                    <div class="field">
                        <label for="server-api-key">Server API Key</label>
                        <div class="settings__api-key">
                            <input id="server-api-key" v-model="serverApiKey" type="password" autocomplete="off" spellcheck="false"
                                placeholder="Optional" aria-describedby="server-api-key-note" @keydown.enter.prevent="applyServerApiKey" />
                            <button class="btn-secondary" type="button" @click="applyServerApiKey">Apply</button>
                        </div>
                        <span id="server-api-key-note" class="hint">Saved in this tab for the selected server.</span>
                    </div>
                    <div class="field">
                        <label>Queue Limit</label>
                        <input :value="queueLimit" readonly />
                    </div>
                    <div class="field">
                        <label>Output Formats ({{ generationMode === "video" ? "video" : "image" }})</label>
                        <input :value="outputFormats.join(', ')" readonly />
                    </div>
                    <div class="field">
                        <label>Output Format</label>
                        <select v-model="form.output_format">
                            <option v-for="format in outputFormats" :key="format" :value="format">{{ format }}</option>
                        </select>
                    </div>
                    <div class="field">
                        <label>Output Compression</label>
                        <input v-model.number="form.output_compression" type="number" min="0" max="100" />
                    </div>
                    <div class="field">
                        <label>Job Poll Interval (ms)</label>
                        <input v-model.number="pollIntervalMs" type="number" min="1" step="1" />
                    </div>
                </div>
                <PromptEnhancementSettings :enhancement="enhancement" />
                <fieldset class="settings__group">
                    <legend>Live Preview</legend>
                    <div class="settings__grid">
                        <div class="field">
                            <label for="preview-mode">Preview Mode</label>
                            <select id="preview-mode" v-model="preferredPreviewMode">
                                <option v-for="mode in previewModes" :key="mode" :value="mode">{{ mode }}</option>
                            </select>
                        </div>
                        <div class="field">
                            <label for="preview-interval">Interval (steps)</label>
                            <input id="preview-interval" v-model.number="previewInterval" type="number" min="1" step="1" :disabled="preferredPreviewMode === 'none'" />
                        </div>
                    </div>
                    <div v-if="(selectedRecipe || defaultModelConfigured) && preferredPreviewMode !== previewMode" class="hint stack-top">
                        The selected preview mode is unavailable for the current model configuration. Preview will be disabled; your preference is saved.
                    </div>
                </fieldset>

                <fieldset class="settings__group stack-top">
                    <legend>Notifications</legend>
                    <label class="checkbox settings__notification-toggle">
                        <input v-model="notifyOnCompletion" type="checkbox" :disabled="!notificationSupported" aria-describedby="notification-status" @change="onNotifyToggle" />
                        <span>Notify me when generation finishes</span>
                    </label>
                    <div id="notification-status" class="hint settings__notification-status">{{ notificationStatusMessage }}</div>
                </fieldset>

                <fieldset v-if="hasFeature('vae_tiling')" class="settings__group stack-top">
                    <legend>VAE Tiling</legend>
                    <label class="checkbox"><input v-model="form.vae_tiling_params.enabled" type="checkbox" /><span>Enabled</span></label>
                    <div class="settings__grid stack-top">
                        <div class="field">
                            <label for="vae-tile-width">Tile Width (px)</label>
                            <input id="vae-tile-width" v-model.number="form.vae_tiling_params.tile_size_w" type="number" :disabled="!form.vae_tiling_params.enabled" />
                        </div>
                        <div class="field">
                            <label for="vae-tile-height">Tile Height (px)</label>
                            <input id="vae-tile-height" v-model.number="form.vae_tiling_params.tile_size_h" type="number" :disabled="!form.vae_tiling_params.enabled" />
                        </div>
                        <div class="field">
                            <label for="vae-tile-overlap">Target Overlap</label>
                            <input id="vae-tile-overlap" v-model.number="form.vae_tiling_params.target_overlap" type="number" step="0.01" :disabled="!form.vae_tiling_params.enabled" />
                        </div>
                        <div class="field">
                            <label for="vae-tile-relative-width">Relative Width</label>
                            <input id="vae-tile-relative-width" v-model.number="form.vae_tiling_params.rel_size_w" type="number" step="0.01" :disabled="!form.vae_tiling_params.enabled" />
                        </div>
                        <div class="field">
                            <label for="vae-tile-relative-height">Relative Height</label>
                            <input id="vae-tile-relative-height" v-model.number="form.vae_tiling_params.rel_size_h" type="number" step="0.01" :disabled="!form.vae_tiling_params.enabled" />
                        </div>
                    </div>
                </fieldset>
                <div v-if="capabilitiesError" class="status-message status-message--error">{{ capabilitiesError }}</div>
            </div>
        </dialog>
        <DglWorkspace v-if="dglVisited" v-show="dglOpen" ref="dglWorkspace" :active="dglOpen" :poll-interval-ms="pollIntervalMs"
            :server-auth-revision="serverAuthRevision" @expand-image="openLightbox" />
        <main v-show="!dglOpen" class="studio-workspace">
            <section class="output-stage" aria-label="Generated output" @dragover="onReferenceDragover" @drop="onReferenceDrop">
                <div class="output-canvas" :style="{ '--output-ratio': outputAspectRatio }">
                    <div v-if="livePreviewSrc" class="hero-frame hero-frame--media hero-frame--preview">
                        <img class="hero-frame__image" :src="livePreviewSrc" alt="Live preview" />
                        <div class="hero-frame__preview-overlay">
                            <span class="hero-frame__preview-label">Preview</span>
                        </div>
                    </div>
                    <div v-else-if="currentStatus === 'queued' || currentStatus === 'generating'" class="hero-frame hero-frame--generating">
                        <GeneratingCanvas :label="currentStatus === 'queued' ? 'Waiting in queue' : currentJobKind === 'vid_gen' ? 'Creating video' : 'Creating image'" />
                    </div>
                    <div v-else-if="videoPreviewSrc" class="hero-frame hero-frame--media">
                        <video class="hero-frame__video" :src="videoPreviewSrc" controls autoplay loop muted playsinline />
                    </div>
                    <ImageCompare v-else-if="comparisonSource && selectedImage"
                        :before-src="comparisonSource" :before-label="comparisonInputs?.initialImage ? 'Before' : 'Reference'" :result-src="selectedImage"
                        @expand="openLightbox(selectedImage, 'Generated output')" />
                    <button v-else-if="previewImageSrc" class="hero-frame hero-frame--button" type="button" @click="openLightbox(previewImageSrc, 'Generated output')">
                        <img :src="previewImageSrc" alt="Generated output" />
                    </button>
                    <div v-else class="hero-frame hero-frame--empty">
                        <div v-if="!canGenerate" class="hero-placeholder hero-placeholder--model">
                            <div aria-live="polite">
                                <h2>Choose a model to get started</h2>
                                <p>Select a recipe and its required model files.</p>
                            </div>
                            <button class="btn model-start-action" type="button" aria-haspopup="dialog" aria-controls="composer-panel" @click="composer?.openModels($event)">Choose model</button>
                        </div>
                        <div v-else class="hero-placeholder">
                            <h2>{{ generationMode === "video" ? "Imagine it in motion" : "Make room for imagination" }}</h2>
                            <p>
                                {{ generationMode === "video"
                                    ? "Describe a scene below, add a reference, and create your next video."
                                    : "Start with a few words. Your next image will appear here." }}
                            </p>
                        </div>
                    </div>

                    <div class="canvas-overlays">
                        <div v-if="statusMessage && statusTone !== 'success'" class="status-message stage-message" role="status" :class="statusTone === 'error' ? 'status-message--error' : ''">{{ statusMessage }}</div>
                        <div v-else-if="currentJob?.error?.message" class="status-message status-message--error stage-message" role="alert">{{ currentJob.error.message }}</div>

                        <div v-if="currentImages.length > 1" class="thumb-row">
                            <button v-for="(image, index) in currentImages" :key="image.index" class="thumb" :class="{ 'thumb--active': index === selectedOutputIndex }" type="button" @click="selectOutput(index)">
                                <img :src="`data:image/${currentJob?.result?.output_format || 'png'};base64,${image.b64_json}`" :alt="`Output ${index + 1}`" />
                            </button>
                        </div>
                    </div>
                </div>

                <div class="stage-footer">
                    <GenerationProgress v-if="currentJob" :job="currentJob" :now="nowMilliseconds">
                        <template #actions>
                            <div class="stage-actions">
                                <select v-if="comparisonInputs && comparisonInputs.referenceImages.length > 1" v-model="comparisonIndex"
                                    class="btn-ghost stage-compare-select" aria-label="Comparison reference image">
                                    <option :value="null">Result</option>
                                    <option v-for="(_, index) in comparisonInputs.referenceImages" :key="index" :value="index">Ref. {{ index + 1 }}</option>
                                </select>
                                <button v-else-if="comparisonInputs" class="btn-ghost stage-compare-button" type="button" :aria-pressed="comparisonIndex !== null"
                                    @click="comparisonIndex = comparisonIndex === null ? 0 : null">Compare</button>
                                <button class="btn-ghost" type="button" aria-haspopup="dialog" @click="generationDetails?.showModal()">Details</button>
                                <button v-if="selectedGenerationSource" class="btn-ghost" type="button" aria-haspopup="dialog"
                                    @click="scriptDialog?.show({ source: selectedGenerationSource }, currentJob?.id ?? '')">Script</button>
                                <button v-if="downloadableSrc" class="btn-secondary" type="button" @click="downloadSelected">Download</button>
                            </div>
                        </template>
                    </GenerationProgress>
                </div>
            </section>
            <PromptComposer ref="composer" :form="form" :mode="generationMode" :model-label="selectedRecipe?.name || (defaultModelConfigured ? modelName : 'Choose model')"
                :enhancement="enhancement" @enhancement-settings="openEnhancementSettings"
                :model-selected="canGenerate" :disabled="!canGenerate || mediaProcessing || submitting || exporting || (generationMode === 'video' && Boolean(videoLength.error))" :busy="isJobRunning"
                :exporting="exporting" :export-enabled="Boolean(capabilities?.dgl_export)"
                :video-summary="videoLength.summary" :video-details="videoLength.details"
                :fixed-sigma-steps="fixedSigmaSteps"
                :can-cancel="canCancelCurrentJob" :cancelling="cancelling || Boolean(currentJob?.cancel_requested)"
                :has-loras="showLoras" :lora-count="loras.filter(item => item.path).length"
                :limits="capabilities?.limits" :size="generationSize" :size-multiple="dimensionMultiple" :recommended="recommendedDimensions"
                :input-resolution="inputResolution" :following-input-size="followInputSize"
                @resize="setGenerationSize" @follow-input-size="followInputSize = true" @generate="generate" @export-dgl="exportDgl" @cancel="cancelCurrentJob"
                @dragover="onReferenceDragover" @drop="onReferenceDrop">
                <template #inputs>
                    <ReferenceInputs :form="form" :mode="generationMode" :features="generationFeatures"
                        @select-image="assignImages" @clear-image="clearImage" @remove-image="removeCollectionImage" @replace-image="replaceCollectionImage" @preview="openImageEntry"
                        @select-media="(kind, files) => kind === 'video' ? videoInput.select(files) : audioInput.select(files)"
                        @clear-media="kind => kind === 'video' ? videoInput.clear() : audioInput.clear()" @preview-media="sectionState.referenceMedia = true; composer?.openMore($event)" />
                </template>
                <template #models>
        <ModelSelector embedded v-model:apply-defaults="applyRecipeDefaultsOnSelect" :base-url="baseUrl" :server-auth-revision="serverAuthRevision"
            :busy="isJobRunning || submitting" :current-recipe="capabilities?.runtime?.runtime_recipe" :lora-summary="loraSummary"
            @changed="refreshCapabilities()" @recipe="selectRecipe" @selection="updateModelSelection" @catalog-recipe="updateCatalogRecipe">
        </ModelSelector>
                </template>
                <template #lora>

                <section v-if="showLoras" class="model-loras" aria-labelledby="model-loras-title">
                    <div>
                        <h3 id="model-loras-title" class="model-loras__title">LoRAs <span>Optional</span></h3>
                        <div class="hint">Saved for this recipe. Applies on generation without reloading models.</div>
                    </div>
                    <div v-if="!loras.length" class="hint">{{ availableLoras.length ? 'No LoRAs selected.' : 'No LoRA files found. Add files and refresh.' }}</div>
                    <div v-for="(item, index) in loras" :key="index" class="lora-row" :class="{ 'lora-row--high-noise': showLoraHighNoise }">
                        <div class="field">
                            <label :for="'lora-' + index">LoRA {{ index + 1 }}</label>
                            <SearchableSelect :id="'lora-' + index" v-model="item.path" :aria-label="'LoRA ' + (index + 1)" :options="loraOptions" placeholder="Select a LoRA" contained />
                        </div>
                        <div class="field">
                            <label :for="'lora-multiplier-' + index">Strength</label>
                            <input :id="'lora-multiplier-' + index" v-model.number="item.multiplier" type="number" step="0.1" />
                        </div>
                        <div v-if="showLoraHighNoise" class="field">
                            <label :for="'lora-high-noise-' + index">High Noise</label>
                            <label class="checkbox lora-row__target">
                                <input :id="'lora-high-noise-' + index" v-model="item.is_high_noise" type="checkbox" />
                                <span>{{ item.is_high_noise ? "On" : "Off" }}</span>
                            </label>
                        </div>
                        <button class="btn-ghost lora-row__remove" type="button" :aria-label="'Remove LoRA ' + (index + 1)" @click="removeLora(index)">Remove</button>
                        <div v-if="loraInactiveReason(item)" class="hint lora-row__notice">{{ loraInactiveReason(item) }}</div>
                    </div>
                    <div class="actions">
                        <button class="btn-secondary" type="button" @click="addLora" :disabled="!hasFeature('lora') || !availableLoras.length">Add LoRA</button>
                    </div>
                </section>

                </template>
                <template #output>
                <div v-if="generationMode === 'image'" class="fields stack-top">
                    <div class="field"><label>Number of Images</label><input v-model.number="form.batch_count" type="number" min="1" /></div>
                    <div class="field">
                        <label for="image-seed">Seed</label>
                        <div class="seed-input">
                            <NumberField id="image-seed" v-model="form.seed" label="Seed" />
                            <button class="btn-secondary" type="button" title="Generate a random seed" @click="randomizeSeed">Random</button>
                        </div>
                    </div>
                </div>
                <div v-else>
                    <div class="video-length-modes" role="group" aria-label="Video length input">
                        <button type="button" :aria-pressed="videoLength.mode === 'frames'" @click="videoLength.setMode('frames')">Frames</button>
                        <button type="button" :aria-pressed="videoLength.mode === 'duration'" @click="videoLength.setMode('duration')">Duration</button>
                    </div>
                    <div v-if="videoLength.mode === 'frames'" class="field stack-top">
                        <label for="video-frames">Frames</label>
                        <input id="video-frames" v-model.number="form.video_frames" type="number" min="1" max="4096" step="1" />
                    </div>
                    <div v-else class="field stack-top">
                        <label for="video-duration">Duration (seconds)</label>
                        <input id="video-duration" v-model.number="videoLength.duration" type="number" min="0" :max="4096 / videoLength.fps" step="any" />
                    </div>
                    <p v-if="videoLength.error" class="status-message status-message--error" role="alert">{{ videoLength.error }}</p>
                    <p v-else class="hint" aria-live="polite">{{ videoLength.frames }} frames · ≈{{ Number(videoLength.seconds.toFixed(3)) }} seconds after alignment</p>
                    <div class="fields stack-top">
                        <div class="field">
                            <label for="video-fps">FPS</label>
                            <input id="video-fps" v-model.number="videoLength.fps" type="number" min="1" max="240" step="1" :disabled="Boolean(videoConstraints?.fixed_fps)" />
                            <span v-if="videoConstraints?.fixed_fps" class="hint">Fixed by this recipe</span>
                        </div>
                        <div class="field">
                            <label for="video-seed">Seed</label>
                            <div class="seed-input">
                                <NumberField id="video-seed" v-model="form.seed" label="Seed" />
                                <button class="btn-secondary" type="button" title="Generate a random seed" @click="randomizeSeed">Random</button>
                            </div>
                        </div>
                    </div>
                    <p class="hint">Estimated playback length. Audio-driven generation or temporal upscaling may change the final length.</p>
                </div>
                </template>
                <template #sample>
                    <p class="hint">{{ sampleSummary }}</p>
                    <div class="fields">
                        <div class="field">
                            <label for="sample-scheduler">Scheduler</label>
                            <select id="sample-scheduler" v-model="sampleScheduler">
                                <option v-if="presetSigmaSteps" :value="presetSigmaScheduler">Preset sigmas</option>
                                <option value="default">default</option>
                                <option v-for="scheduler in schedulers" :key="scheduler" :value="scheduler">{{ scheduler }}</option>
                            </select>
                        </div>
                        <div v-if="!fixedSigmaSteps && sampleHasFlowShift(form.sample_params)" class="field"><label>Flow Shift</label><input v-model="form.sample_params.flow_shift" type="number" step="0.01" placeholder="blank = default" /></div>
                        <div class="field">
                            <label for="sample-method">Method</label>
                            <select id="sample-method" v-model="form.sample_params.sample_method">
                                <option value="default">default</option>
                                <option v-for="sampler in samplers" :key="sampler" :value="sampler">{{ sampler }}</option>
                            </select>
                        </div>
                        <div class="field">
                            <label for="sample-steps">Steps</label>
                            <NumberField v-if="fixedSigmaSteps" id="sample-steps" :model-value="fixedSigmaSteps" label="Steps"
                                disabled aria-describedby="preset-sigma-hint" />
                            <NumberField v-else id="sample-steps" v-model="form.sample_params.sample_steps" label="Steps" />
                        </div>
                    </div>
                    <p v-if="fixedSigmaSteps" id="preset-sigma-hint" class="hint">Select another scheduler to change the step count.</p>
                    <div v-if="sampleHasExtras(form.sample_params)" class="sample-panel__extras">
                        <button class="module-card__link" type="button" @click="toggleSection('sampleAdvanced')">
                            {{ sectionState.sampleAdvanced ? "Hide extras" : "Show extras" }}
                        </button>
                    </div>
                    <div v-if="sectionState.sampleAdvanced && sampleHasExtras(form.sample_params)" class="fields">
                        <div v-if="sampleHasEta(form.sample_params)" class="field"><label>Eta</label><input v-model="form.sample_params.eta" type="number" step="0.01" placeholder="blank = default" /></div>
                        <div v-if="hasFeature('shifted_timestep')" class="field"><label>Shifted Timestep</label><input v-model.number="form.sample_params.shifted_timestep" type="number" /></div>
                    </div>
                <CollapsibleSection class="stack-top" eyebrow="Guidance" :summary="guidanceSummary" :open="sectionState.guidance" variant="module" @toggle="toggleSection('guidance')">
                    <div class="fields">
                        <div class="field">
                            <label for="sample-cfg-scale">CFG Scale</label>
                            <NumberField id="sample-cfg-scale" v-model="form.sample_params.guidance.txt_cfg" label="CFG Scale" :step="0.1" />
                        </div>
                        <div v-if="hasFeature('distilled_guidance')" class="field"><label>Distilled Guidance</label><input v-model.number="form.sample_params.guidance.distilled_guidance" type="number" step="0.1" /></div>
                    </div>
                    <div v-if="hasGuidanceExtras" class="sample-panel__extras">
                        <button class="module-card__link" type="button" @click="toggleSection('guidanceAdvanced')">
                            {{ sectionState.guidanceAdvanced ? "Hide extras" : "Show extras" }}
                        </button>
                    </div>
                    <div v-if="sectionState.guidanceAdvanced && hasGuidanceExtras" class="fields">
                        <div v-if="hasFeature('img_cfg')" class="field"><label>Image CFG</label><input v-model="form.sample_params.guidance.img_cfg" type="number" step="0.1" placeholder="blank = follow text cfg" /></div>
                        <div v-if="hasFeature('slg')" class="field"><label>SLG Layers</label><input v-model="form.sample_params.guidance.slg_layers" placeholder="7,8,9" /></div>
                        <div v-if="hasFeature('slg')" class="field"><label>SLG Layer Start</label><input v-model.number="form.sample_params.guidance.layer_start" type="number" step="0.01" /></div>
                        <div v-if="hasFeature('slg')" class="field"><label>SLG Layer End</label><input v-model.number="form.sample_params.guidance.layer_end" type="number" step="0.01" /></div>
                        <div v-if="hasFeature('slg')" class="field"><label>SLG Scale</label><input v-model.number="form.sample_params.guidance.scale" type="number" step="0.01" /></div>
                    </div>
                </CollapsibleSection>

                <CollapsibleSection v-if="hasFeature('high_noise')" class="stack-top" eyebrow="High Noise Pass" :summary="highNoiseSummary" :open="sectionState.highNoise" variant="module" @toggle="toggleSection('highNoise')">
                    <div class="field">
                        <label>MoE Boundary</label>
                        <input v-model.number="form.moe_boundary" type="number" step="0.001" />
                    </div>
                    <CollapsibleSection eyebrow="Sample" :summary="buildSampleSummary(form.high_noise_sample_params)" :open="sectionState.highNoiseSample" variant="plain" @toggle="toggleSection('highNoiseSample')">
                        <div class="fields">
                            <div class="field">
                                <label>Scheduler</label>
                                <select v-model="form.high_noise_sample_params.scheduler">
                                    <option value="default">default</option>
                                    <option v-for="scheduler in schedulers" :key="`high-noise-${scheduler}`" :value="scheduler">{{ scheduler }}</option>
                                </select>
                            </div>
                            <div v-if="sampleHasFlowShift(form.high_noise_sample_params)" class="field"><label>Flow Shift</label><input v-model="form.high_noise_sample_params.flow_shift" type="number" step="0.01" placeholder="blank = default" /></div>
                            <div class="field">
                                <label>Method</label>
                                <select v-model="form.high_noise_sample_params.sample_method">
                                    <option value="default">default</option>
                                    <option v-for="sampler in samplers" :key="`high-noise-${sampler}`" :value="sampler">{{ sampler }}</option>
                                </select>
                            </div>
                            <div class="field">
                                <label for="high-noise-steps">Steps</label>
                                <NumberField id="high-noise-steps" v-model="form.high_noise_sample_params.sample_steps" label="Steps" />
                            </div>
                            <div v-if="sampleHasEta(form.high_noise_sample_params)" class="field"><label>Eta</label><input v-model="form.high_noise_sample_params.eta" type="number" step="0.01" placeholder="blank = auto" /></div>
                            <div v-if="hasFeature('shifted_timestep')" class="field"><label>Shifted Timestep</label><input v-model.number="form.high_noise_sample_params.shifted_timestep" type="number" /></div>
                        </div>
                    </CollapsibleSection>
                    <CollapsibleSection class="stack-top" eyebrow="Guidance" :summary="buildGuidanceSummary(form.high_noise_sample_params)" :open="sectionState.highNoiseGuidance" variant="plain" @toggle="toggleSection('highNoiseGuidance')">
                        <div class="fields">
                            <div class="field">
                                <label for="high-noise-cfg-scale">CFG Scale</label>
                                <NumberField id="high-noise-cfg-scale" v-model="form.high_noise_sample_params.guidance.txt_cfg" label="CFG Scale" :step="0.1" />
                            </div>
                            <div v-if="hasFeature('distilled_guidance')" class="field"><label>Distilled Guidance</label><input v-model.number="form.high_noise_sample_params.guidance.distilled_guidance" type="number" step="0.1" /></div>
                            <div v-if="hasFeature('img_cfg')" class="field"><label>Image CFG</label><input v-model="form.high_noise_sample_params.guidance.img_cfg" type="number" step="0.1" placeholder="blank = follow text cfg" /></div>
                            <div v-if="hasFeature('slg')" class="field"><label>SLG Layers</label><input v-model="form.high_noise_sample_params.guidance.slg_layers" placeholder="7,8,9" /></div>
                            <div v-if="hasFeature('slg')" class="field"><label>SLG Layer Start</label><input v-model.number="form.high_noise_sample_params.guidance.layer_start" type="number" step="0.01" /></div>
                            <div v-if="hasFeature('slg')" class="field"><label>SLG Layer End</label><input v-model.number="form.high_noise_sample_params.guidance.layer_end" type="number" step="0.01" /></div>
                            <div v-if="hasFeature('slg')" class="field"><label>SLG Scale</label><input v-model.number="form.high_noise_sample_params.guidance.scale" type="number" step="0.01" /></div>
                        </div>
                    </CollapsibleSection>
                </CollapsibleSection>

                </template>
                <template #advanced>
                <CollapsibleSection v-if="(hasFeature('init_image') && hasFeature('img2img') && form.init_image) || hasFeature('ip_adapter_image')" class="stack-top" eyebrow="Image Settings" :summary="imageSettingsSummary" :open="sectionState.imageSettings" @toggle="toggleSection('imageSettings')">
                    <div class="fields">
                        <div v-if="hasFeature('init_image') && hasFeature('img2img') && form.init_image" class="field">
                            <label for="denoising-strength">Denoising Strength</label>
                            <input id="denoising-strength" v-model.number="form.strength" type="number" min="0" max="1" step="0.01" />
                            <div class="hint">Lower values preserve more of the initial image; higher values allow larger changes.</div>
                        </div>
                        <div v-if="hasFeature('ip_adapter_image')" class="field">
                            <label for="ip-adapter-strength">IP-Adapter Strength</label>
                            <input id="ip-adapter-strength" v-model.number="form.ip_adapter_strength" type="number" min="0" step="0.01" />
                        </div>
                    </div>
                </CollapsibleSection>

                <CollapsibleSection v-if="(hasFeature('ref_videos') && form.ref_video) || (hasFeature('ref_audios') && form.ref_audio)" class="stack-top" eyebrow="Reference Media" :summary="mediaSummary" :open="sectionState.referenceMedia" @toggle="toggleSection('referenceMedia')">
                    <MediaDropzone v-if="hasFeature('ref_videos') && form.ref_video" kind="video" :entry="form.ref_video" :allow-soundtrack="hasFeature('ref_video_audios')" @select="videoInput.select" @clear="videoInput.clear" @soundtrack="videoInput.setUseAudio" />
                    <MediaDropzone v-if="hasFeature('ref_audios') && form.ref_audio" kind="audio" :entry="form.ref_audio" @select="audioInput.select" @clear="audioInput.clear" />
                </CollapsibleSection>

                <CollapsibleSection v-if="hasConditioning" class="stack-top" eyebrow="Conditioning" :summary="conditioningSummary" :open="sectionState.conditioning" @toggle="toggleSection('conditioning')">
                    <div class="fields">
                        <div v-if="hasFeature('clip_skip')" class="field"><label>CLIP Skip</label><input v-model.number="form.clip_skip" type="number" /></div>
                        <div v-if="hasFeature('controlnet')" class="field"><label>Control Strength</label><input v-model.number="form.control_strength" type="number" step="0.01" /></div>
                        <div v-if="hasFeature('vace')" class="field"><label>VACE Strength</label><input v-model.number="form.vace_strength" type="number" step="0.01" /></div>
                    </div>
                </CollapsibleSection>

                <CollapsibleSection v-if="hasFeature('cache')" class="stack-top" eyebrow="Cache" :summary="cacheSummary" :open="sectionState.cache" @toggle="toggleSection('cache')">
                    <div class="field">
                        <label>Mode</label>
                        <select v-model="form.cache.mode">
                            <option v-for="mode in cacheModes" :key="mode" :value="mode">{{ mode }}</option>
                        </select>
                    </div>
                    <div v-if="form.cache.mode !== 'disabled'" class="field field--full"><label>Cache Option</label><input v-model="form.cache.option" placeholder="threshold=0.25,start=0.15,end=0.95" /></div>
                    <div v-if="usesSCM(form.cache.mode)" class="field"><label>SCM Mask</label><input v-model="form.cache.scm_mask" /></div>
                    <label v-if="usesSCM(form.cache.mode)" class="checkbox"><input v-model="form.cache.scm_policy_dynamic" type="checkbox" /><span>Dynamic SCM Policy</span></label>
                </CollapsibleSection>


                </template>
            </PromptComposer>
        </main>
        <dialog ref="generationDetails" class="generation-details" aria-labelledby="generation-details-title">
            <div class="generation-details__header">
                <h2 id="generation-details-title">Generation details</h2>
                <form method="dialog"><button class="btn-ghost" autofocus>Close</button></form>
            </div>
            <div v-if="currentJob" class="generation-details__body">
                <div class="metrics output-metrics">
                    <div class="metric">
                        <div class="metric__label">Status</div>
                        <div class="metric__value">{{ currentStatus }}</div>
                    </div>
                    <div class="metric">
                        <div class="metric__label">Queue</div>
                        <div class="metric__value">{{ currentJob?.queue_position ?? 0 }}</div>
                    </div>
                    <div class="metric">
                        <div class="metric__label">Created</div>
                        <div class="metric__value mono">{{ formatUnixTime(currentJob?.created) }}</div>
                    </div>
                    <div class="metric">
                        <div class="metric__label">Elapsed</div>
                        <div class="metric__value">{{ formatElapsed(currentJob) }}</div>
                    </div>
                    <div v-if="currentJobKind === 'vid_gen'" class="metric">
                        <div class="metric__label">FPS</div>
                        <div class="metric__value">{{ videoFps || "-" }}</div>
                    </div>
                    <div v-if="currentJobKind === 'vid_gen'" class="metric">
                        <div class="metric__label">Frames</div>
                        <div class="metric__value">{{ videoFrameCount || "-" }}</div>
                    </div>
                </div>
                <p v-if="currentJobKind === 'vid_gen' && currentJob.result?.output_format === 'avi'" class="hint">Browser playback for AVI depends on codec support. Download the file if the preview cannot play.</p>
                <p v-if="statusMessage" class="hint">{{ statusMessage }}</p>
            </div>
        </dialog>
        <GenerationScriptDialog ref="scriptDialog" open-label="Open in DGL" :open-draft="openDglDraft" />
        <dialog ref="lightbox" class="lightbox image-lightbox" aria-label="Expanded image"
            @click.self="lightbox?.close()" @close="closeLightbox" @keydown.tab.prevent>
            <button class="lightbox__close" type="button" autofocus @click="lightbox?.close()">Close</button>
            <img v-if="lightboxImageSrc" class="lightbox__image" :src="lightboxImageSrc" :alt="lightboxImageAlt" />
        </dialog>
    </div>
</template>
