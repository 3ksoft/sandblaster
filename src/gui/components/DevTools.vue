<script setup lang="ts">
import { ref, reactive, watch, computed } from 'vue';
import type { EditorEngine } from '@/core/EditorEngine';
import { TERRAIN_CONFIG } from '@/mesh/BrowserMeshExtractor';
import { SIM_PARAMS, type ParamKey, defaultParamValues } from '@/core/SimParams';
import { buildMaterialsBuffer, DEFAULT_MATERIALS } from '@/physics/Materials';

const props = defineProps<{
  engine: EditorEngine | null;
}>();

// Local Draft State typed from unified parameter registry
const draft = reactive<Record<ParamKey, any>>({} as any);

// Helper to read the current source-of-truth values directly from master structures
const getActualValues = (): Record<ParamKey, any> => {
  const defaults = defaultParamValues();
  const resStr = props.engine ? `${props.engine.terrainCanvas.width}x${props.engine.terrainCanvas.height}` : (defaults.terrainResolution as string);
  const mpmBulk = props.engine ? ((window as any).mpmBulkModulus || defaults.mpmBulkModulus) : defaults.mpmBulkModulus;
  const mpmGam = props.engine ? ((window as any).mpmGamma || defaults.mpmGamma) : defaults.mpmGamma;
  return {
    terrainResolution: resStr,
    H_TARGET: TERRAIN_CONFIG.H_TARGET,
    SIMPLIFY_TOLERANCE: TERRAIN_CONFIG.SIMPLIFY_TOLERANCE,
    MIN_AREA_THRESHOLD: TERRAIN_CONFIG.MIN_AREA_THRESHOLD,
    dt: props.engine?.params.dt ?? defaults.dt,
    gravityY: props.engine?.params.gravity[1] ?? defaults.gravityY,
    substeps: props.engine?.params.substeps ?? defaults.substeps,
    constraintIterations: props.engine?.params.constraintIterations ?? defaults.constraintIterations,
    collisionIterations: props.engine?.params.collisionIterations ?? defaults.collisionIterations,
    globalDamping: props.engine?.params.globalDamping ?? defaults.globalDamping,
    mpmDamping: props.engine?.params.mpmDamping ?? defaults.mpmDamping,
    mpmBulkModulus: mpmBulk,
    mpmGamma: mpmGam,
    mpmDrag: props.engine?.params.mpmDrag ?? defaults.mpmDrag,
    buoyancyMethane: props.engine ? (DEFAULT_MATERIALS.methane.kind === 'methane' ? DEFAULT_MATERIALS.methane.buoyancy : defaults.buoyancyMethane) : defaults.buoyancyMethane,
    buoyancyFlame: props.engine ? (DEFAULT_MATERIALS.fire.kind === 'fire' ? DEFAULT_MATERIALS.fire.buoyancy : defaults.buoyancyFlame) : defaults.buoyancyFlame,
    flameExpansion: props.engine ? (DEFAULT_MATERIALS.fire.kind === 'fire' ? DEFAULT_MATERIALS.fire.flameExpansion : defaults.flameExpansion) : defaults.flameExpansion,
    flameBurnout: props.engine ? (DEFAULT_MATERIALS.fire.kind === 'fire' ? DEFAULT_MATERIALS.fire.flameBurnout : defaults.flameBurnout) : defaults.flameBurnout,
    terrainOpacity: props.engine?.renderer.terrainOpacity ?? defaults.terrainOpacity,
    showVelocities: props.engine?.renderer.showVelocities ?? defaults.showVelocities,
    enableParticleCollisions: props.engine ? !!props.engine.params.enableParticleCollisions : defaults.enableParticleCollisions,
    enableEdgeCollisions: props.engine ? !!props.engine.params.enableEdgeCollisions : defaults.enableEdgeCollisions
  };
};

const loadActualIntoDraft = () => {
  const actual = getActualValues();
  for (const k of Object.keys(SIM_PARAMS) as ParamKey[]) {
    draft[k] = actual[k];
  }
};

// Sync draft with engine when engine becomes ready
watch(() => props.engine, loadActualIntoDraft, { immediate: true });

// Dirty Checking based on parameters registry keys
const rev = ref(0);
const isDirty = computed(() => {
  rev.value;
  const actual = getActualValues();
  return (Object.keys(SIM_PARAMS) as ParamKey[]).some(key => draft[key] !== actual[key]);
});

// Commit Changes
const applyChanges = () => {
  if (!props.engine) return;

  let resChanged = false;
  if (draft.terrainResolution !== `${props.engine.terrainCanvas.width}x${props.engine.terrainCanvas.height}`) {
    const [w, h] = draft.terrainResolution.split('x').map(Number);
    if (w && h) {
      props.engine.changeTerrainResolution(w, h);
      resChanged = true;
    }
  }

  const terrainChanged =
    TERRAIN_CONFIG.H_TARGET !== draft.H_TARGET ||
    TERRAIN_CONFIG.SIMPLIFY_TOLERANCE !== draft.SIMPLIFY_TOLERANCE ||
    TERRAIN_CONFIG.MIN_AREA_THRESHOLD !== draft.MIN_AREA_THRESHOLD;

  // Commit Terrain
  TERRAIN_CONFIG.H_TARGET = draft.H_TARGET;
  TERRAIN_CONFIG.SIMPLIFY_TOLERANCE = draft.SIMPLIFY_TOLERANCE;
  TERRAIN_CONFIG.MIN_AREA_THRESHOLD = draft.MIN_AREA_THRESHOLD;

  // Commit Physics (XPBD)
  props.engine.params.dt = draft.dt;
  props.engine.params.gravity[1] = draft.gravityY;
  props.engine.params.substeps = draft.substeps;
  props.engine.params.constraintIterations = draft.constraintIterations;
  props.engine.params.collisionIterations = draft.collisionIterations;
  props.engine.params.globalDamping = draft.globalDamping;
  props.engine.params.mpmDamping = draft.mpmDamping;
  props.engine.params.mpmDrag = draft.mpmDrag;

  // Commit static values for live fluid spawning
  (window as any).mpmBulkModulus = draft.mpmBulkModulus;
  (window as any).mpmGamma = draft.mpmGamma;

  // Commit dynamic materials to GPU
  const matWater = DEFAULT_MATERIALS.water;
  if (matWater.kind === 'water') {
    matWater.bulkModulus = draft.mpmBulkModulus;
    matWater.gamma = draft.mpmGamma;
  }
  const matOil = DEFAULT_MATERIALS.oil;
  if (matOil.kind === 'oil') {
    matOil.bulkModulus = draft.mpmBulkModulus;
    matOil.gamma = draft.mpmGamma;
  }
  const matMethane = DEFAULT_MATERIALS.methane;
  if (matMethane.kind === 'methane') {
    matMethane.bulkModulus = draft.mpmBulkModulus;
    matMethane.gamma = draft.mpmGamma;
    matMethane.buoyancy = draft.buoyancyMethane;
  }
  const matFire = DEFAULT_MATERIALS.fire;
  if (matFire.kind === 'fire') {
    matFire.bulkModulus = draft.mpmBulkModulus;
    matFire.gamma = draft.mpmGamma;
    matFire.buoyancy = draft.buoyancyFlame;
    matFire.flameExpansion = draft.flameExpansion;
    matFire.flameBurnout = draft.flameBurnout;
  }

  const rawMaterials = buildMaterialsBuffer(DEFAULT_MATERIALS);
  props.engine.device.queue.writeBuffer(props.engine.physics.materialsBuffer, 0, rawMaterials);

  // Commit Toggles
  props.engine.renderer.setTerrainOpacity(draft.terrainOpacity);
  props.engine.renderer.showVelocities = draft.showVelocities;
  props.engine.params.enableParticleCollisions = draft.enableParticleCollisions ? 1 : 0;
  props.engine.params.enableEdgeCollisions = draft.enableEdgeCollisions ? 1 : 0;
  props.engine.params.showVelocities = draft.showVelocities ? 1 : 0;

  if (terrainChanged && !resChanged) {
    props.engine.rebuildTerrainMesh();
  }

  rev.value++; // re-evaluate isDirty
};

const cancelChanges = () => {
  loadActualIntoDraft();
  rev.value++;
};

// Group schema items dynamically by category based on registry metadata
const categories = computed(() => {
  const groups: Record<string, { key: ParamKey; meta: typeof SIM_PARAMS[ParamKey] }[]> = {
    terrain: [],
    physics: [],
    water: [],
    debug: []
  };
  for (const [k, meta] of Object.entries(SIM_PARAMS)) {
    const key = k as ParamKey;
    groups[meta.category]?.push({ key, meta });
  }
  return groups;
});

const categoryLabel = (cat: string) => {
  return { terrain: 'Generator Terenu', physics: 'Fizyka (Global)', water: 'Parametry Cząstek MPM (Woda & Metan)', debug: 'Debug i Wizualizacja' }[cat] || cat;
};
</script>

<template>
  <div class="flex flex-col h-full relative">
    <div class="flex-1 flex flex-col gap-6 p-4 text-xs font-mono overflow-y-auto select-none pb-20">
      
      <!-- Dynamic Schema Generation directly from SimParams registry -->
      <div v-for="(fields, cat) in categories" :key="cat" class="flex flex-col gap-3">
        <div class="font-bold uppercase tracking-wider text-[10px] text-zinc-500 border-b pb-1 dark:border-zinc-800">
          {{ categoryLabel(cat) }}
        </div>
        
        <div v-for="f in fields" :key="f.key">
          <!-- Number Sliders -->
          <div v-if="f.meta.type === 'number'" class="flex flex-col gap-1">
            <div class="flex justify-between">
              <span>{{ f.meta.label }}</span>
              <span class="text-emerald-500 font-bold">{{ draft[f.key] }}</span>
            </div>
            <input 
              type="range" 
              :min="(f.meta as any).min" 
              :max="(f.meta as any).max" 
              :step="(f.meta as any).step" 
              v-model.number="draft[f.key]" 
              class="w-full h-1 bg-zinc-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer focus:outline-none"
            />
          </div>

          <!-- Enum Select Dropdown -->
          <div v-else-if="f.meta.type === 'enum'" class="flex flex-col gap-1 py-1">
            <span>{{ f.meta.label }}</span>
            <select v-model="draft[f.key]" class="w-full text-xs p-1 bg-zinc-100 dark:bg-zinc-800 border dark:border-zinc-700 rounded text-zinc-800 dark:text-zinc-200 focus:outline-none">
              <option v-for="opt in (f.meta as any).options" :key="opt" :value="opt">{{ opt }}</option>
            </select>
          </div>

          <!-- Booleans (Toggles) -->
          <div v-else-if="f.meta.type === 'boolean'" class="flex items-center justify-between py-1">
            <span>{{ f.meta.label }}</span>
            <UCheckbox v-model="draft[f.key]" size="md" color="neutral" />
          </div>
        </div>
      </div>

    </div>

    <!-- Bottom Action Bar (Appears only when changes are made) -->
    <div 
      v-if="isDirty" 
      class="absolute bottom-0 left-0 right-0 p-3 bg-zinc-50 dark:bg-zinc-900 border-t border-zinc-200 dark:border-zinc-800 flex gap-2 justify-end shadow-lg transition-all"
    >
      <UButton color="neutral" variant="soft" size="xs" label="Anuluj" @click="cancelChanges" />
      <UButton color="success" size="xs" label="Zastosuj" @click="applyChanges" />
    </div>
  </div>
</template>
