<script setup lang="ts">
import { computed } from "vue";
import type { DglNumberInput } from "../lib/dglForm";
import { stepDglNumber } from "../lib/dglNumbers";
import NumberField from "./NumberField.vue";

const props = defineProps<{ id: string; input: DglNumberInput; modelValue: string; error?: string; random?: boolean }>();
const emit = defineEmits<{ (event: "update:modelValue", value: string): void }>();

const stepValues = computed(() => {
    const { type, rules } = props.input;
    if (rules.step === undefined && rules.multipleOf === undefined) return;
    return {
        decrease: stepDglNumber(type, props.modelValue, rules, -1),
        increase: stepDglNumber(type, props.modelValue, rules, 1),
    };
});

function randomize(): void {
    emit("update:modelValue", String(crypto.getRandomValues(new Uint32Array(1))[0]));
}
</script>

<template>
    <div :class="{ 'seed-input': random }">
        <NumberField :id="id" :label="input.label" :model-value="modelValue" exact :step-values="stepValues"
            :inputmode="input.type === 'integer' ? 'numeric' : 'decimal'" :aria-invalid="error ? 'true' : undefined"
            :aria-describedby="error ? id + '-error' : undefined" @update:model-value="emit('update:modelValue', $event)" />
        <button v-if="random" class="btn-secondary dgl-number__random" type="button" :title="'Random ' + input.label" @click="randomize">Random</button>
    </div>
    <small v-if="error" :id="id + '-error'" class="dgl-number__error">{{ error }}</small>
</template>

<style scoped>
.dgl-number__error { color: var(--danger); font-size: 12px; overflow-wrap: anywhere; }
.dgl-number__random { padding: 0 12px; font-size: 13px; }
:deep(input[aria-invalid="true"]) { border-color: var(--danger) !important; }
</style>
