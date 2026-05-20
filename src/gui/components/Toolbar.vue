<script setup lang="ts">
import { ref, computed } from 'vue';
import type { ToolMode, PlacementState } from '@/core/tools/types';
import type { NavigationMenuItem } from '@nuxt/ui/runtime/components/NavigationMenu.d.vue.js';

const tool = ref<ToolMode>('manipulate');

const emit = defineEmits<{
  (e: 'update:tool', tool: ToolMode, placement?: PlacementState): void;
}>();

const setTool = (sTool: ToolMode, p: PlacementState = null) => {
  tool.value = sTool;
  emit('update:tool', sTool, p);
};

const items = computed((): NavigationMenuItem[] => [
  {
    label: 'Select',
    icon: 'i-heroicons-cursor-arrow-rays',
    active: tool.value === 'manipulate',
    onSelect: () => setTool('manipulate', { type: 'select' })
  },
  {
    label: 'Terrain',
    icon: 'i-heroicons-cube',
    active: tool.value === 'terrain_brush',
    onSelect: () => setTool('terrain_brush', { type: 'dynamic' })
  },
  {
    label: 'Water',
    icon: 'i-lucide-droplet',
    active: tool.value === 'water_brush',
    onSelect: () => setTool('water_brush', { type: 'dynamic' })
  },
  {
    label: 'Gas',
    icon: 'i-lucide-flame',
    active: tool.value === 'gas_brush',
    onSelect: () => setTool('gas_brush', { type: 'dynamic' })
  }
]);
</script>

<template>
  <div class="flex items-center gap-1 select-none">
    <UNavigationMenu :items="items" class="w-full justify-center" content-orientation="vertical" />
  </div>
</template>
