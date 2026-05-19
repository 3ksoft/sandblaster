<script setup lang="ts">
import { type Entity } from '@/core/ecs';
import { computed } from 'vue';
import PropertyEditor from '@/gui/editors/PropertyEditor.vue';

const props = defineProps<{
  selectedEntity: Entity;
}>();

const emit = defineEmits<{
  (e: 'update'): void;
  (e: 'delete', entity: Entity): void;
}>();

const update = () => {
  props.selectedEntity.isDirty = true;
  emit('update');
};

const radToDeg = (rad: number) => Math.round(rad * (180 / Math.PI));
const degToRad = (deg: number) => deg * (Math.PI / 180);

const rotationDeg = computed({
  get: () => radToDeg(props.selectedEntity.rotation || 0),
  set: (val: number) => {
    props.selectedEntity.rotation = degToRad(val);
    update();
  }
});
</script>

<template>
  <div class="flex flex-col gap-4 overflow-y-auto p-2 text-xs">
    <div class="font-bold uppercase opacity-50">Object Properties</div>

    <div class="flex flex-col gap-3">
      <div class="flex flex-col gap-1">
        <label class="text-[9px] font-bold uppercase">Name</label>
        <UInput v-model="selectedEntity.name" size="xs" @update:model-value="update" />
      </div>

      <div v-if="selectedEntity.pos" class="flex flex-col gap-2">
        <div class="font-bold opacity-30 uppercase text-[9px]">Transform</div>
        <div class="grid grid-cols-2 gap-1">
          <div class="flex flex-col gap-1">
             <label class="text-[9px]">X</label>
             <UInput type="number" v-model.number="selectedEntity.pos.x" size="xs" @update:model-value="update" />
          </div>
          <div class="flex flex-col gap-1">
             <label class="text-[9px]">Y</label>
             <UInput type="number" v-model.number="selectedEntity.pos.y" size="xs" @update:model-value="update" />
          </div>
        </div>
        <div class="flex flex-col gap-1">
           <label class="text-[9px]">Rotation</label>
           <UInput type="number" v-model.number="rotationDeg" size="xs" />
        </div>
      </div>

      <div class="flex flex-col gap-2">
        <div class="font-bold opacity-30 uppercase text-[9px]">Physics</div>
        <div class="grid grid-cols-2 gap-1">
           <div class="flex flex-col gap-1">
             <label class="text-[9px]">Mass</label>
             <UInput type="number" v-model.number="selectedEntity.mass" size="xs" @update:model-value="update" />
           </div>
           <div class="flex flex-col gap-1">
             <label class="text-[9px]">Friction</label>
             <UInput type="number" v-model.number="selectedEntity.friction" size="xs" @update:model-value="update" />
           </div>
        </div>
      </div>

      <UButton 
        icon="i-heroicons-trash"
        color="error"
        variant="soft"
        size="xs"
        @click="emit('delete', selectedEntity)"
        class="mt-4"
      >
        Delete Object
      </UButton>
    </div>
  </div>
</template>