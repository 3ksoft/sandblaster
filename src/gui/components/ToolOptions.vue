<script setup lang="ts">
import { computed } from 'vue';
import type { EditorEngine } from '@/core/EditorEngine';
import PropertyEditor from '@/gui/editors/PropertyEditor.vue';

const props = defineProps<{
  engine: EditorEngine | null;
}>();

const tool = computed(() => props.engine?.tool);
const activeToolInstance = computed(() => props.engine?.tools[tool.value!]);

</script>
<template>
  <div v-if="tool && activeToolInstance" class="flex flex-col gap-2 p-3 border-t border-zinc-200 dark:border-zinc-800 shrink-0 bg-zinc-50 dark:bg-zinc-900">
    <div class="font-bold text-[10px] tracking-widest uppercase opacity-50">{{ tool }} OPTIONS</div>
    
    <div v-if="activeToolInstance.toolOptions()" class="flex flex-col gap-2">
      <div v-for="(field, key) in activeToolInstance.toolOptions()" :key="key" class="flex flex-col gap-1">
        <label class="text-[9px] uppercase font-bold">{{ field.label }}</label>
        <PropertyEditor 
          v-model:value="activeToolInstance.options[key]"
          :type="field"
        />
      </div>
    </div>
    <div v-else class="text-xs text-zinc-500">No options available.</div>
  </div>
</template>
