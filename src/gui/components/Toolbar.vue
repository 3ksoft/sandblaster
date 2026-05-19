<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ToolMode, PlacementState } from '@/core/tools/types';
import ImportModal from './ImportModal.vue';
import type { NavigationMenuItem } from '@nuxt/ui/runtime/components/NavigationMenu.d.vue.js';
import type { ProceduralShape } from '@/core/tools/ImportTool';

const tool = ref<ToolMode>('manipulate');

const emit = defineEmits<{
  (e: 'update:tool', tool: ToolMode, placement?: PlacementState): void;
  (e: 'import', asset: string): void;
  (e: 'insert-procedural', shape: ProceduralShape): void;
}>();

const setTool = (sTool: ToolMode, p: PlacementState = null) => {
  tool.value = sTool;
  emit('update:tool', sTool, p);
};

const items = computed((): NavigationMenuItem[] => {
  return ([
    {
      label: '', icon: 'i-heroicons-cursor-arrow-rays',
      active: tool.value === 'manipulate',
      children: [
        { label: 'Select', icon: 'i-heroicons-cursor-arrow-rays', onSelect: () => setTool('manipulate', { type: 'select' }) },
        { label: 'Move', icon: 'i-heroicons-cursor-arrow-rays', onSelect: () => setTool('manipulate', { type: 'move' }) },
      ],
    },
    {
      label: 'Obstacle', icon: 'i-heroicons-square-3-stack-3d',
      active: tool.value === 'obstacle',
      children: [
        { label: 'Box', icon: 'i-heroicons-stop', id: "create_obj", onSelect: () => setTool('obstacle', { type: 'obstacle', shape: 'box' }) },
        { label: 'Circle', icon: 'i-heroicons-stop-circle', onSelect: () => setTool('obstacle', { type: 'obstacle', shape: 'circle' }) },
        { label: 'Rounded Box', icon: 'i-heroicons-stop', onSelect: () => setTool('obstacle', { type: 'obstacle', shape: 'rounded_box' }) },
      ]
    },
    {
      label: 'Particle', icon: 'i-heroicons-sparkles',
      active: tool.value === 'particle' || tool.value === 'rope',
      children: [
        {
          label: 'Circle',
          icon: 'i-heroicons-stop-circle',
          onSelect: () => setTool('particle', { type: 'dynamic', shape: 'circle' })
        },
        {
          label: 'Rope',
          icon: 'i-heroicons-link',
          onSelect: () => setTool('rope')
        }
      ]
    },
    {
      label: 'Joint', icon: 'i-heroicons-paper-clip',
      active: tool.value === 'joint',
      children: [
        { label: 'Anchor', icon: 'i-heroicons-map-pin', onSelect: () => setTool('joint', { type: 'joint', subtype: 'anchor' }) },
        { label: 'Distance', icon: 'i-heroicons-arrows-right-left', onSelect: () => setTool('joint', { type: 'joint', subtype: 'distance' }) },
        { label: 'Inequality', icon: 'i-heroicons-arrows-pointing-out', onSelect: () => setTool('joint', { type: 'joint', subtype: 'inequality' }) },
        { label: 'Angular', icon: 'i-heroicons-arrow-path', onSelect: () => setTool('joint', { type: 'joint', subtype: 'angular' }) },
        { label: 'Area', icon: 'i-heroicons-stop-circle', onSelect: () => setTool('joint', { type: 'joint', subtype: 'area' }) },
      ]
    },
    {
      label: 'Terrain', icon: 'i-heroicons-globe-europe-africa',
      active: tool.value === 'terrain_brush',
      children: [
        { label: 'Brush', icon: 'i-heroicons-paint-brush', onSelect: () => setTool('terrain_brush', { type: 'dynamic' }) },
      ]
    },
    {
      label: 'Special', icon: 'i-heroicons-beaker',
      active: tool.value === 'smoke' || tool.value === 'fluid',
      children: [
        { label: 'Smoke', icon: 'i-heroicons-cloud', onSelect: () => setTool('smoke', { type: 'smoke' }) },
        { label: 'Water', icon: 'i-lucide-droplet', onSelect: () => setTool('fluid', { type: 'fluid', subtype: 'water' }) },
        { label: 'Oil', icon: 'i-lucide-fuel', onSelect: () => setTool('fluid', { type: 'fluid', subtype: 'oil' }) },
      ]
    },
    {
      label: 'Procedural', icon: 'i-heroicons-cube-transparent',
      active: tool.value === 'import',
      children: [
        { label: 'Circle',    icon: 'i-heroicons-stop-circle',      onSelect: () => emit('insert-procedural', 'circle') },
        { label: 'Rectangle', icon: 'i-heroicons-stop',              onSelect: () => emit('insert-procedural', 'rect') },
        { label: 'L-shape',   icon: 'i-heroicons-arrows-pointing-in',onSelect: () => emit('insert-procedural', 'lshape') },
        { label: 'Ring',      icon: 'i-heroicons-arrow-path',        onSelect: () => emit('insert-procedural', 'ring') },
        { label: 'T-shape',   icon: 'i-heroicons-arrows-up-down',    onSelect: () => emit('insert-procedural', 'tshape') },
      ]
    }
  ])
});

</script>

<template>
  <div class="flex items-center gap-1 select-none">
    <UNavigationMenu :items="items" class="w-full justify-center" content-orientation="vertical" />
    <ImportModal @select="emit('import', $event)" />
  </div>
</template>
