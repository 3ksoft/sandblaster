<script setup lang="ts">
import { ref } from 'vue';

const emit = defineEmits<{
  (e: 'select', name: string): void;
}>();

const assets = ref<string[]>([]);
const loading = ref(false);
const open = ref(false);

const loadAssets = async () => {
  loading.value = true;
  try {
    const res = await fetch('/api/assets');
    assets.value = await res.json();
  } catch (e) {
    console.error(e);
  } finally {
    loading.value = false;
  }
};

function onSelect(name: string) {
  emit('select', name);
  open.value = false;
}
</script>

<template>
  <UModal v-model:open="open">
    <UButton 
        color="neutral" 
        variant="solid" 
        icon="i-heroicons-plus-circle" 
        label="Import" 
        @click="loadAssets" 
    />

    <template #content>
      <UCard>
        <template #header>
          <div class="flex justify-between items-center">
            <span>Select Asset to Import</span>
          </div>
        </template>
        <div class="h-full overflow-y-scroll max-h-[70vh]" >
        <div class="grid grid-cols-4 gap-4">
          <div v-if="loading" class="flex justify-center items-center h-32 col-span-4">
            <UIcon name="i-heroicons-arrow-path" class="animate-spin h-8 w-8" />
          </div>
          <div v-else-if="assets.length === 0" class="col-span-4 text-center py-8 text-gray-500">
            No vectorized assets found in assets/trimap/
          </div>
          <UButton
            v-for="asset in assets"
            :key="asset"
            variant="ghost"
            color="neutral"
            class="flex flex-col items-center"
            @click="onSelect(asset)"
          >
            <img :src="`/api/assets/image?name=${asset}`" class="w-full aspect-square object-contain" />
            <span class="truncate w-full text-center">{{ asset }}</span>
          </UButton>
        </div>
        </div>
      </UCard>
    </template>
  </UModal>
</template>