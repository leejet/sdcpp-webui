<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import ComposerPanel from "./ComposerPanel.vue";
import AutosizeTextarea from "./AutosizeTextarea.vue";
import ChevronIcon from "./ChevronIcon.vue";
import ResolutionPicker from "./ResolutionPicker.vue";
import { aspectLabel, dimensionError } from "../lib/resolution";
import { createStoredRef } from "../lib/settings";
import type { Dimensions, InputResolution } from "../lib/resolution";
import type { PromptEnhancement } from "../lib/prompt-enhancement";
import type { Capabilities, GenerationForm, GenerationMode } from "../lib/types";

const props = defineProps<{
    form: GenerationForm;
    enhancement: PromptEnhancement;
    mode: GenerationMode;
    modelLabel: string;
    modelSelected: boolean;
    disabled: boolean;
    busy: boolean;
    exporting?: boolean;
    exportEnabled?: boolean;
    canCancel: boolean;
    cancelling: boolean;
    hasLoras: boolean;
    loraCount: number;
    limits?: Capabilities["limits"];
    size: Dimensions;
    sizeMultiple: number;
    recommended: Dimensions;
    inputResolution: InputResolution | null;
    followingInputSize: boolean;
    videoSummary: string;
    videoDetails: string;
    fixedSigmaSteps: number;
}>();
const emit = defineEmits<{
    (event: "generate"): void;
    (event: "export-dgl"): void;
    (event: "cancel"): void;
    (event: "enhancement-settings"): void;
    (event: "resize", size: Dimensions): void;
    (event: "follow-input-size"): void;
}>();
const activePanel = ref("");
const panelAnchor = shallowRef<HTMLElement | null>(null);
const negativeTextarea = ref<HTMLTextAreaElement | null>(null);
const negativeExpanded = createStoredRef<boolean>("sdcpp-webui-negative-prompt-expanded", false, (value: unknown) => value === true);
const negativeSummary = computed(() => props.form.negative_prompt.replace(/\s+/g, " ").trim());
const showNegativePrompt = computed(() => props.form.sample_params.guidance.txt_cfg !== 1);
const titles: Record<string, string> = { models: "Model", resolution: "Aspect Ratio & Resolution", output: "Output", lora: "LoRA", sample: "Sample & Guidance", advanced: "More settings" };
const sizeError = computed(() => dimensionError(props.size, props.limits, props.sizeMultiple));
const buttonLabel = computed(() => props.busy ? "Generating…" : "Generate");
const seedLabel = computed(() => props.form.seed < 0 ? "Random" : String(props.form.seed));
const seedSummary = computed(() => seedLabel.value.length > 10
    ? `${seedLabel.value.slice(0, 6)}…${seedLabel.value.slice(-4)}`
    : seedLabel.value);
const schedulerLabel = computed(() => props.fixedSigmaSteps ? "Preset sigmas" : props.form.sample_params.scheduler || "default");
const samplingSteps = computed(() => props.fixedSigmaSteps || props.form.sample_params.sample_steps);
const samplingSummary = computed(() => {
    const sample = props.form.sample_params;
    return `${schedulerLabel.value} · ${sample.sample_method || 'default'} · CFG ${sample.guidance.txt_cfg} · ${samplingSteps.value} steps`;
});
const samplingTitle = computed(() => {
    const sample = props.form.sample_params;
    const flowShift = sample.flow_shift === "" || sample.flow_shift == null ? "auto" : sample.flow_shift;
    return `Scheduler: ${schedulerLabel.value}; Method: ${sample.sample_method || 'default'}; CFG: ${sample.guidance.txt_cfg}; Steps: ${samplingSteps.value}` +
        (props.fixedSigmaSteps ? "" : `; Flow Shift: ${flowShift}`);
});

function open(panel: string, event?: MouseEvent, toggle = true): void {
    panelAnchor.value = event?.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    activePanel.value = toggle && activePanel.value === panel ? "" : panel;
}

function submit(event?: KeyboardEvent): void {
    if (event?.isComposing) return;
    if (!props.disabled && !props.busy && !props.enhancement.enhancing && !sizeError.value) emit("generate");
}

async function resizeNegativePrompt(): Promise<void> {
    await nextTick();
    if (!showNegativePrompt.value || !negativeExpanded.value || !negativeTextarea.value) return;
    negativeTextarea.value.style.height = "auto";
    negativeTextarea.value.style.height = `${Math.min(96, Math.max(52, negativeTextarea.value.scrollHeight))}px`;
}

async function toggleNegativePrompt(): Promise<void> {
    negativeExpanded.value = !negativeExpanded.value;
    if (negativeExpanded.value) {
        await nextTick();
        negativeTextarea.value?.focus();
    }
}

function clearNegativePrompt(): void {
    props.form.negative_prompt = "";
    negativeTextarea.value?.focus();
}

watch([() => props.form.negative_prompt, negativeExpanded, showNegativePrompt], resizeNegativePrompt, { immediate: true });
watch(() => props.mode, () => {
    if (activePanel.value !== "models") activePanel.value = "";
});
watch(() => props.hasLoras, (available) => { if (!available && activePanel.value === "lora") activePanel.value = ""; });
defineExpose({
    close: () => { activePanel.value = ""; },
    openModels: (event?: MouseEvent) => open("models", event, false),
    openMore: (event?: MouseEvent) => open("advanced", event, false),
});
</script>

<template>
    <section class="composer" aria-label="Generation prompt and settings">
        <ComposerPanel :anchor="panelAnchor" :centered="activePanel === 'models' || activePanel === 'lora'" :min-height="activePanel === 'lora' ? 420 : undefined" :open="Boolean(activePanel)" :title="titles[activePanel] || 'Settings'" @close="activePanel = ''">
            <div v-show="activePanel === 'models'"><slot name="models" /></div>
            <div v-show="activePanel === 'resolution'">
                <ResolutionPicker :width="size.width" :height="size.height" :mode="mode" :limits="limits" :size-multiple="sizeMultiple" :recommended="recommended"
                    :input-resolution="inputResolution" :following-input-size="followingInputSize"
                    @change="emit('resize', $event)" @follow-input-size="emit('follow-input-size')" />
            </div>
            <div v-show="activePanel === 'output'"><slot name="output" /></div>
            <div v-show="activePanel === 'lora'"><slot name="lora" /></div>
            <div v-show="activePanel === 'sample'"><slot name="sample" /></div>
            <div v-show="activePanel === 'advanced'"><slot name="advanced" /></div>
        </ComposerPanel>

        <slot name="inputs" />
        <label class="sr-only" for="generation-prompt">Prompt</label>
        <AutosizeTextarea id="generation-prompt" v-model="form.prompt" class="composer-prompt"
            :aria-busy="enhancement.enhancing" :follow-end="enhancement.enhancing"
            :placeholder="mode === 'video' ? 'Describe a scene. Bring it to life…' : 'Describe the image you have in mind…'"
            @keydown.ctrl.enter.prevent="submit" @keydown.meta.enter.prevent="submit" />

        <div class="enhancement-actions composer-enhancement">
            <template v-if="enhancement.enhancing">
                <span class="hint" role="status">Enhancing…</span>
                <button class="composer-enhancement__button" type="button" aria-label="Cancel prompt enhancement" @click="enhancement.cancel">Cancel</button>
            </template>
            <template v-else>
                <button v-if="enhancement.canRestore" class="composer-enhancement__button" type="button" @click="enhancement.restore"><span aria-hidden="true">↶</span> Restore original</button>
                <button class="composer-enhancement__button" type="button" :disabled="enhancement.configured && !enhancement.canRestore && !form.prompt.trim()"
                    :title="!enhancement.configured ? 'Configure prompt enhancement' : enhancement.canRestore ? 'Enhance the original prompt again' : 'Enhance prompt'"
                    @click="enhancement.configured ? enhancement.enhance() : emit('enhancement-settings')">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="m14 3 2.5 6.5L23 12l-6.5 2.5L14 21l-2.5-6.5L5 12l6.5-2.5L14 3ZM4 2l1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3Z" /></svg>
                    {{ enhancement.canRestore ? 'Try again' : 'Enhance' }}
                </button>
            </template>
        </div>
        <p v-if="enhancement.error" class="composer-error composer-enhancement__error" role="alert">{{ enhancement.error }}</p>

        <div v-if="showNegativePrompt" class="composer-negative">
            <div class="composer-negative__header">
                <button class="composer-negative__toggle" type="button" :aria-expanded="negativeExpanded" aria-controls="negative-prompt-region" @click="toggleNegativePrompt">
                    <ChevronIcon class="composer-negative__chevron" />
                    <span id="negative-prompt-label" class="composer-negative__label">Negative prompt</span>
                    <span v-if="!negativeExpanded && negativeSummary" class="composer-negative__summary" :title="negativeSummary">· {{ negativeSummary }}</span>
                </button>
                <button v-if="negativeExpanded && form.negative_prompt" class="composer-negative__clear" type="button" aria-label="Clear negative prompt" @click="clearNegativePrompt">Clear</button>
            </div>
            <div v-show="negativeExpanded" id="negative-prompt-region">
                <textarea id="negative-prompt" ref="negativeTextarea" v-model="form.negative_prompt" class="composer-negative__input" rows="2" aria-labelledby="negative-prompt-label"
                    placeholder="What should be excluded?" @keydown.ctrl.enter.prevent="submit" @keydown.meta.enter.prevent="submit" />
            </div>
        </div>

        <div class="composer-toolbar">
            <div class="composer-toolbar__options">
                <button class="composer-chip composer-chip--model" type="button" :aria-expanded="activePanel === 'models'" aria-controls="composer-panel" @click="open('models', $event)"><span class="model-dot" :class="{ 'model-dot--ready': modelSelected }" aria-hidden="true"></span><span>{{ modelLabel }}</span><ChevronIcon class="composer-chevron" /></button>
                <button v-if="hasLoras" class="composer-chip" type="button" :aria-expanded="activePanel === 'lora'" aria-controls="composer-panel" @click="open('lora', $event)">LoRA<span v-if="loraCount"> · {{ loraCount }}</span></button>
                <button class="composer-chip" type="button" aria-label="Aspect Ratio and Resolution" :aria-expanded="activePanel === 'resolution'" aria-controls="composer-panel" @click="open('resolution', $event)"><span class="toolbar-ratio" aria-hidden="true"></span>{{ aspectLabel(size, sizeMultiple) }} · {{ sizeError ? 'Custom size' : `${size.width} × ${size.height}` }} <ChevronIcon class="composer-chevron" /></button>
                <button class="composer-chip composer-chip--sample" type="button" :title="samplingTitle" :aria-label="`Sample & Guidance. ${samplingTitle}`" :aria-expanded="activePanel === 'sample'" aria-controls="composer-panel" @click="open('sample', $event)"><span class="composer-chip__summary">{{ samplingSummary }}</span><ChevronIcon class="composer-chevron" /></button>
                <button class="composer-chip" type="button" :aria-label="`${mode === 'image' ? 'Number of images and seed' : videoDetails}. Seed: ${seedLabel}`" :title="`${mode === 'video' ? `${videoDetails}; ` : ''}Seed: ${seedLabel}`" :aria-expanded="activePanel === 'output'" aria-controls="composer-panel" @click="open('output', $event)">{{ mode === 'image' ? `${form.batch_count} image${form.batch_count === 1 ? '' : 's'}` : videoSummary }} · {{ seedSummary }} <ChevronIcon class="composer-chevron" /></button>
                <button class="composer-chip" type="button" :aria-expanded="activePanel === 'advanced'" aria-controls="composer-panel" @click="open('advanced', $event)">More <span aria-hidden="true">···</span></button>
            </div>
            <button v-if="busy" class="btn-danger composer-submit" type="button" :disabled="!canCancel || cancelling" @click="emit('cancel')">{{ cancelling ? 'Cancelling…' : 'Cancel' }}</button>
            <template v-else>
                <button v-if="exportEnabled" class="btn-secondary composer-export" type="button" :disabled="disabled || exporting || enhancement.enhancing || Boolean(sizeError)" title="Render the current settings as a standalone DGL script" @click="emit('export-dgl')">{{ exporting ? 'Exporting…' : 'Export DGL' }}</button>
                <button class="btn composer-submit" type="button" :disabled="disabled || enhancement.enhancing || Boolean(sizeError)" @click="submit()">{{ buttonLabel }}</button>
            </template>
        </div>
        <div class="composer-caption" aria-live="polite">
            <span v-if="sizeError" class="composer-error">{{ sizeError }}</span>
            <span v-else-if="busy">Generation in progress. You can prepare the next prompt.</span>
            <span v-else-if="modelSelected">{{ mode === 'video' ? 'Video' : 'Image' }} generation</span>
            <span class="composer-shortcut">Ctrl / ⌘ + Enter</span>
        </div>
    </section>
</template>
