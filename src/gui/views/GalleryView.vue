<script setup lang="ts">
import { ref, onMounted } from 'vue';

const catalog = ref<Record<string, any>>({});
const loading = ref(true);

const fetchCatalog = async () => {
  loading.value = true;
  const res = await fetch('/api/builder/catalog');
  if (res.ok) catalog.value = await res.json();
  loading.value = false;
};

const deleteAsset = async (id: string) => {
  if (!confirm(`Purge all files for ${id}?`)) return;
  const res = await fetch(`/api/builder/asset?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (res.ok) fetchCatalog();
};

onMounted(fetchCatalog);
const getUrl = (p: string) => `/api/builder/file?path=${encodeURIComponent(p)}`;
const getMatCol = (m: string) => ({
  metal: '#FFD700', plastic: '#00FFFF', wood: '#A0522D', glass: '#ADD8E6', rubber: '#800080', food: '#008000', flesh: '#FFC0CB'
}[m] || '#808080');
</script>

<template>
  <div class="w-full h-screen flex flex-col font-mono text-[8px] bg-white overflow-hidden">
    <div class="p-1 border-b flex justify-between bg-zinc-900 text-white uppercase font-bold">
      <span>Assets_DB</span>
      <div class="flex gap-4">
        <button @click="fetchCatalog">[Refresh]</button>
        <router-link to="/">[Editor]</router-link>
      </div>
    </div>

    <div v-if="loading" class="p-2">SCANNING_STORAGE...</div>

    <div v-else class="flex flex-1 overflow-x-auto p-1 gap-1">
      <div v-for="(assets, cat) in catalog" :key="cat" class="w-24 flex-shrink-0 flex flex-col gap-1 border-r pr-1">
        <div class="bg-zinc-200 p-0.5 font-black truncate text-[7px] border border-zinc-300 uppercase">{{ cat.replace('_',' ') }}</div>
        
        <div v-for="a in assets" :key="a.id" class="border p-0.5 relative group">
          <button @click="deleteAsset(a.id)" class="absolute top-0 right-0 bg-red-600 text-white px-1 hidden group-hover:block z-10">[X]</button>
          
          <div class="relative aspect-square bg-zinc-100 mb-0.5">
            <img :src="getUrl(a.nobg || a.raw)" class="w-full h-full object-contain" />
            <div class="absolute bottom-0 right-0 p-0.5 flex gap-0.5">
               <div v-for="m in a.maps" :key="m.path" 
                    class="w-1.5 h-1.5 border-[0.5px] border-white" 
                    :style="{ background: getMatCol(m.mat) }" />
            </div>
          </div>
          <div class="truncate opacity-60 uppercase tracking-tighter">{{ a.id.split('_').pop() }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
  ::-webkit-scrollbar { height: 3px; }
  ::-webkit-scrollbar-thumb { background: #000; }
  button, a { cursor: pointer; color: inherit; text-decoration: none; border: none; background: transparent; padding: 0; }
</style>