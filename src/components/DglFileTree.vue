<script setup lang="ts">
import { computed } from "vue";
import ChevronIcon from "./ChevronIcon.vue";

const props = defineProps<{
    items: string[];
    current: string;
    openFolders: ReadonlySet<string>;
    /** Prefix for folder keys, so two trees can share one open-folder set. */
    scope: string;
    expandAll: boolean;
    disabled: boolean;
}>();
const emit = defineEmits<{
    (event: "open", id: string): void;
    (event: "toggle-folder", key: string): void;
}>();

type Folder = { name: string; key: string; items: string[] };

const tree = computed(() => {
    const root: string[] = [];
    const folders = new Map<string, Folder>();
    for (const item of props.items) {
        const slash = item.lastIndexOf("/");
        if (slash < 0) {
            root.push(item);
            continue;
        }
        const name = item.slice(0, slash);
        let folder = folders.get(name);
        if (!folder) folders.set(name, folder = { name, key: props.scope + ":" + name, items: [] });
        folder.items.push(item);
    }
    return { root, folders: [...folders.values()].sort((a, b) => a.name.localeCompare(b.name)) };
});

function isOpen(folder: Folder): boolean {
    return props.expandAll || props.openFolders.has(folder.key);
}

function displayName(id: string): string {
    return id.slice(id.lastIndexOf("/") + 1).replace(/\.dgl$/i, "");
}
</script>

<template>
    <ul class="dgl-tree">
        <li v-for="folder in tree.folders" :key="folder.key">
            <button class="dgl-tree__folder" type="button" :title="folder.name" :aria-expanded="isOpen(folder)"
                :disabled="expandAll" @click="emit('toggle-folder', folder.key)">
                <ChevronIcon class="dgl-tree__chevron" />
                <span class="dgl-tree__folder-name">{{ folder.name }}</span>
                <span class="dgl-tree__count">{{ folder.items.length }}</span>
            </button>
            <ul v-if="isOpen(folder)" class="dgl-tree__items">
                <li v-for="id in folder.items" :key="id">
                    <button class="dgl-tree__item" type="button" :title="id" :aria-current="current === id ? 'true' : undefined"
                        :disabled="disabled" @click="emit('open', id)">{{ displayName(id) }}</button>
                </li>
            </ul>
        </li>
        <li v-for="id in tree.root" :key="id">
            <button class="dgl-tree__item dgl-tree__item--root" type="button" :title="id" :aria-current="current === id ? 'true' : undefined"
                :disabled="disabled" @click="emit('open', id)">{{ displayName(id) }}</button>
        </li>
    </ul>
</template>

<style scoped>
.dgl-tree, .dgl-tree ul { padding: 0; margin: 0; list-style: none; }
.dgl-tree__folder {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 5px 8px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--text);
    font-size: 13px;
    line-height: 18px;
    text-align: left;
}
.dgl-tree__folder:hover:not(:disabled) { background: var(--panel-subtle); }
.dgl-tree__folder:disabled { cursor: default; opacity: 1; }
.dgl-tree__chevron { flex: none; color: var(--muted); transform: rotate(-90deg); transition: transform 120ms ease; }
.dgl-tree__folder[aria-expanded="true"] .dgl-tree__chevron { transform: none; }
.dgl-tree__folder-name { flex: 1; min-width: 0; overflow-wrap: anywhere; font-weight: 600; }
.dgl-tree__count { flex: none; color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.dgl-tree__items { margin: 1px 0 4px 14px !important; padding-left: 6px !important; border-left: 1px solid var(--border); }
.dgl-tree__item {
    display: block;
    width: 100%;
    padding: 4px 8px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--text);
    font-size: 13px;
    line-height: 18px;
    text-align: left;
    overflow-wrap: anywhere;
}
.dgl-tree__item--root { padding-left: 26px; }
.dgl-tree__item:hover { background: var(--panel-subtle); }
.dgl-tree__item[aria-current] { background: var(--select-option-selected-bg); font-weight: 600; }
</style>
