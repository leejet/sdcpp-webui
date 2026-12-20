<script setup lang="ts">
import { nextTick, ref } from "vue";
import type { PromptEnhancement } from "../lib/prompt-enhancement";

const props = defineProps<{ enhancement: PromptEnhancement }>();
const nameInput = ref<HTMLInputElement | null>(null);

async function addPreset(duplicate: boolean): Promise<void> {
    if (duplicate) props.enhancement.duplicatePreset();
    else props.enhancement.createPreset();
    await nextTick();
    nameInput.value?.select();
}
</script>

<template>
    <fieldset id="prompt-enhancement-settings" class="settings__group">
        <legend>Prompt Enhancement</legend>
        <div class="settings__grid">
            <div class="field--full">
                <label for="enhance-base-url">API Base URL</label>
                <input id="enhance-base-url" v-model="enhancement.baseUrl" type="url" placeholder="https://your-api.example/v1" spellcheck="false" />
                <span class="hint">Use an OpenAI-compatible API base URL including its version path, or the full /chat/completions URL.</span>
            </div>
            <div class="field">
                <label for="enhance-api-key">API Key</label>
                <input id="enhance-api-key" v-model="enhancement.apiKey" type="password" autocomplete="off" placeholder="Optional for local APIs" />
            </div>
            <div class="field">
                <label for="enhance-model">Model</label>
                <input id="enhance-model" v-model="enhancement.model" placeholder="Model ID from your provider" spellcheck="false" />
            </div>
            <div class="field">
                <label for="enhance-preset">System Prompt Preset</label>
                <select id="enhance-preset" :value="enhancement.activePresetId" @change="enhancement.selectPreset(($event.target as HTMLSelectElement).value)">
                    <option v-for="preset in enhancement.presets" :key="preset.id" :value="preset.id">{{ preset.name.trim() || 'Untitled preset' }}</option>
                </select>
            </div>
            <div class="field">
                <label for="enhance-preset-name">Preset Name</label>
                <input id="enhance-preset-name" ref="nameInput" v-model="enhancement.presetName" placeholder="Untitled preset" />
            </div>
            <div class="field--full">
                <label for="enhance-system-prompt">System Prompt</label>
                <textarea id="enhance-system-prompt" v-model="enhancement.systemPrompt" rows="5" placeholder="Describe how to enhance the prompt. Ask for only the resulting prompt text." />
                <span class="hint">Changes are saved to the selected preset automatically. Duplicate it first to keep the original.</span>
            </div>
            <div class="field--full">
                <div class="enhancement-actions">
                    <button class="btn-secondary" type="button" @click="addPreset(false)">New preset</button>
                    <button class="btn-secondary" type="button" @click="addPreset(true)">Duplicate preset</button>
                    <button v-if="enhancement.canResetPreset" class="btn-secondary" type="button" @click="enhancement.resetPreset">Restore default text</button>
                    <button class="btn-ghost" type="button" :disabled="!enhancement.canDeletePreset" :title="enhancement.canDeletePreset ? undefined : 'At least one preset is required'" @click="enhancement.removePreset">Delete preset</button>
                </div>
            </div>
        </div>
        <p class="hint">API settings, including the API key, and presets are saved in this browser automatically. Enhance sends your prompt and the selected preset's system prompt directly to this API. The provider must allow browser requests (CORS).</p>
    </fieldset>
</template>

<style scoped>
.settings__grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.field { min-width: 0; }

@media (max-width: 720px) {
    .settings__grid { grid-template-columns: minmax(0, 1fr); }
}
</style>
