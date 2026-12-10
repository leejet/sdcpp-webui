<script setup lang="ts" generic="Value extends string | number">
import { computed, ref } from "vue";
import ChevronIcon from "./ChevronIcon.vue";

defineOptions({ inheritAttrs: false });

const props = defineProps<{
    modelValue: Value;
    label: string;
    step?: number | string;
    disabled?: boolean;
    exact?: boolean;
    stepValues?: { decrease?: string; increase?: string };
}>();
const emit = defineEmits<{ (event: "update:modelValue", value: Value): void }>();
const input = ref<HTMLInputElement>();
const value = computed({
    get: () => props.modelValue,
    set: (next) => emit("update:modelValue", next),
});
const hasExactStepper = computed(() => props.exact && !!props.stepValues);

function stepValue(direction: "decrease" | "increase"): void {
    const field = input.value;
    const next = props.stepValues?.[direction];
    if (!field || field.matches(":disabled") || next === undefined) return;
    field.value = next;
    field.dispatchEvent(new Event("input", { bubbles: true }));
}

function onKeydown(event: KeyboardEvent): void {
    if (!hasExactStepper.value || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    stepValue(event.key === "ArrowUp" ? "increase" : "decrease");
}
</script>

<template>
    <div class="number-field" :class="{ 'number-field--exact-stepper': hasExactStepper }">
        <input v-bind="$attrs" ref="input" v-model="value" :type="exact ? 'text' : 'number'" :step="step"
            :disabled="disabled" @keydown="onKeydown" />
        <div v-if="hasExactStepper" class="number-field__stepper">
            <button class="number-field__up" type="button" :aria-label="'Increase ' + label"
                :disabled="disabled || stepValues?.increase === undefined" @click="stepValue('increase')">
                <ChevronIcon />
            </button>
            <button type="button" :aria-label="'Decrease ' + label"
                :disabled="disabled || stepValues?.decrease === undefined" @click="stepValue('decrease')">
                <ChevronIcon />
            </button>
        </div>
    </div>
</template>

<style scoped>
.number-field { position: relative; display: flex; min-width: 0; }
.number-field input { min-width: 0; }
.number-field--exact-stepper input { padding-inline-end: 34px; }
.number-field__stepper {
    position: absolute;
    inset-block: 5px;
    inset-inline-end: 8px;
    display: grid;
    grid-template-rows: repeat(2, minmax(0, 1fr));
    width: 20px;
}
.number-field__stepper button {
    display: grid;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: var(--muted);
}
.number-field__stepper button:hover:enabled { background: var(--panel-subtle); color: var(--text); }
.number-field__stepper button:focus-visible { outline: 2px solid var(--focus-border); outline-offset: -2px; }
.number-field__up svg { transform: rotate(180deg); }
</style>
