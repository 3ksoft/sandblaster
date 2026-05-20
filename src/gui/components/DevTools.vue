<script setup lang="ts">
import { ref, reactive, watch, computed } from 'vue';
import type { EditorEngine } from '@/core/EditorEngine';
import { TERRAIN_CONFIG } from '@/mesh/BrowserMeshExtractor';

const props = defineProps<{
  engine: EditorEngine | null;
}>();

// 1. Declarative DevTools Schema with type metadata
const SCHEMA = {
  // Terrain Category
  terrainResolution: { label: "Rozdzielczość", type: "enum", options: ["128x512", "256x1024", "512x2048"], category: "terrain" },
  H_TARGET: { label: "Gęstość (H_TARGET)", type: "number", min: 15, max: 60, step: 1, category: "terrain" },
  SIMPLIFY_TOLERANCE: { label: "Uproszczenie krawędzi", type: "number", min: 1.0, max: 10.0, step: 0.5, category: "terrain" },
  MIN_AREA_THRESHOLD: { label: "Min powierzchnia wysp", type: "number", min: 20, max: 500, step: 10, category: "terrain" },
  // Physics Category
  gravityY: { label: "Grawitacja Y", type: "number", min: -25, max: 0, step: 0.5, category: "physics" },
  substeps: { label: "Substepy", type: "number", min: 1, max: 16, step: 1, category: "physics" },
  constraintIterations: { label: "Iteracje więzów", type: "number", min: 1, max: 16, step: 1, category: "physics" },
  collisionIterations: { label: "Iteracje kolizji", type: "number", min: 1, max: 8, step: 1, category: "physics" },
  globalDamping: { label: "Tłumienie prędkości", type: "number", min: 0.90, max: 1.0, step: 0.001, category: "physics" },
  // Water Category
  waterGravity: { label: "Grawitacja", type: "number", min: -25, max: 0, step: 0.5, category: "water" },
  waterDensityDissipation: { label: "Tłumienie gęstości", type: "number", min: 0.9, max: 1.0, step: 0.001, category: "water" },
  waterVelocityDissipation: { label: "Tłumienie prędkości", type: "number", min: 0.9, max: 1.0, step: 0.001, category: "water" },
  waterPressureIterations: { label: "Iteracje ciśnienia", type: "number", min: 4, max: 80, step: 1, category: "water" },
  waterBrushStrength: { label: "Siła pędzla", type: "number", min: 5, max: 200, step: 5, category: "water" },
  waterThreshold: { label: "Próg free-surface", type: "number", min: 0.005, max: 0.2, step: 0.005, category: "water" },
  waterRenderThreshold: { label: "Próg renderowania", type: "number", min: 0.001, max: 0.1, step: 0.001, category: "water" },
  waterVaporThreshold: { label: "Próg pary", type: "number", min: 0.0, max: 0.05, step: 0.001, category: "water" },
  waterVaporBuoyancy: { label: "Wypór pary", type: "number", min: 0, max: 40, step: 1, category: "water" },
  waterVaporDissipation: { label: "Zanik pary", type: "number", min: 0.9, max: 1.0, step: 0.001, category: "water" },
  // Debug Category
  terrainOpacity: { label: "Przezroczystość terenu", type: "number", min: 0.0, max: 1.0, step: 0.1, category: "debug" },
  showVelocities: { label: "Rysuj wektory prędkości", type: "boolean", category: "debug" },
  enableParticleCollisions: { label: "Kolizje cząstka-cząstka", type: "boolean", category: "debug" },
  enableEdgeCollisions: { label: "Kolizje krawędziowe", type: "boolean", category: "debug" }
} as const;

type SchemaKey = keyof typeof SCHEMA;

// 2. Local Draft State
const draft = reactive<Record<SchemaKey, any>>({
  terrainResolution: "512x2048",
  H_TARGET: 35,
  SIMPLIFY_TOLERANCE: 4.5,
  MIN_AREA_THRESHOLD: 100,
  gravityY: -9.81,
  substeps: 8,
  constraintIterations: 6,
  collisionIterations: 4,
  globalDamping: 0.995,
  waterGravity: -9.81,
  waterDensityDissipation: 1.0,
  waterVelocityDissipation: 0.995,
  waterPressureIterations: 50,
  waterBrushStrength: 60,
  waterThreshold: 0.02,
  waterRenderThreshold: 0.004,
  waterVaporThreshold: 0.006,
  waterVaporBuoyancy: 8,
  waterVaporDissipation: 0.985,
  terrainOpacity: 1.0,
  showVelocities: false,
  enableParticleCollisions: false,
  enableEdgeCollisions: false
});

// Helper to read the current source-of-truth values
const getActualValues = (): Record<SchemaKey, any> => {
  const resStr = props.engine ? `${props.engine.terrainCanvas.width}x${props.engine.terrainCanvas.height}` : "512x2048";
  return {
    terrainResolution: resStr,
    H_TARGET: TERRAIN_CONFIG.H_TARGET,
    SIMPLIFY_TOLERANCE: TERRAIN_CONFIG.SIMPLIFY_TOLERANCE,
    MIN_AREA_THRESHOLD: TERRAIN_CONFIG.MIN_AREA_THRESHOLD,
    gravityY: props.engine?.params.gravity[1] ?? -9.81,
    substeps: props.engine?.params.substeps ?? 8,
    constraintIterations: props.engine?.params.constraintIterations ?? 6,
    collisionIterations: props.engine?.params.collisionIterations ?? 4,
    globalDamping: props.engine?.params.globalDamping ?? 0.995,
    waterGravity: props.engine?.water?.gravity ?? -9.81,
    waterDensityDissipation: props.engine?.water?.densityDissipation ?? 1.0,
    waterVelocityDissipation: props.engine?.water?.velocityDissipation ?? 0.995,
    waterPressureIterations: props.engine?.water?.pressureIterations ?? 50,
    waterBrushStrength: props.engine?.water?.brushStrength ?? 60,
    waterThreshold: props.engine?.water?.waterThreshold ?? 0.02,
    waterRenderThreshold: props.engine?.water?.renderThreshold ?? 0.004,
    waterVaporThreshold: props.engine?.water?.vaporThreshold ?? 0.006,
    waterVaporBuoyancy: props.engine?.water?.vaporBuoyancy ?? 8,
    waterVaporDissipation: props.engine?.water?.vaporDissipation ?? 0.985,
    terrainOpacity: props.engine?.renderer.terrainOpacity ?? 1.0,
    showVelocities: props.engine?.renderer.showVelocities ?? false,
    enableParticleCollisions: !!props.engine?.params.enableParticleCollisions,
    enableEdgeCollisions: !!props.engine?.params.enableEdgeCollisions
  };
};

const loadActualIntoDraft = () => {
  const actual = getActualValues();
  for (const k of Object.keys(SCHEMA) as SchemaKey[]) {
    draft[k] = actual[k];
  }
};

// Sync draft with engine when engine becomes ready
watch(() => props.engine, loadActualIntoDraft, { immediate: true });

// 3. Dirty Checking
// Most engine targets (engine.params.*, engine.water.*) are plain class fields, not
// reactive — mutating them in applyChanges won't invalidate this computed on its own.
// `rev` is a reactive trigger bumped on apply/cancel so the dirty state re-evaluates.
const rev = ref(0);
const isDirty = computed(() => {
  rev.value;
  const actual = getActualValues();
  return (Object.keys(SCHEMA) as SchemaKey[]).some(key => draft[key] !== actual[key]);
});

// 4. Commit Changes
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

  // Commit Physics
  props.engine.params.gravity[1] = draft.gravityY;
  props.engine.params.substeps = draft.substeps;
  props.engine.params.constraintIterations = draft.constraintIterations;
  props.engine.params.collisionIterations = draft.collisionIterations;
  props.engine.params.globalDamping = draft.globalDamping;

  // Commit Water (takes effect next sim step — no rebuild needed)
  const w = props.engine.water;
  if (w) {
    w.gravity = draft.waterGravity;
    w.densityDissipation = draft.waterDensityDissipation;
    w.velocityDissipation = draft.waterVelocityDissipation;
    w.pressureIterations = draft.waterPressureIterations;
    w.brushStrength = draft.waterBrushStrength;
    w.waterThreshold = draft.waterThreshold;
    w.renderThreshold = draft.waterRenderThreshold;
    w.vaporThreshold = draft.waterVaporThreshold;
    w.vaporBuoyancy = draft.waterVaporBuoyancy;
    w.vaporDissipation = draft.waterVaporDissipation;
  }

  // Commit Toggles
  props.engine.renderer.setTerrainOpacity(draft.terrainOpacity);
  props.engine.renderer.showVelocities = draft.showVelocities;
  props.engine.params.enableParticleCollisions = draft.enableParticleCollisions;
  props.engine.params.enableEdgeCollisions = draft.enableEdgeCollisions;

  if (terrainChanged && !resChanged) {
    props.engine.rebuildTerrainMesh();
  }

  rev.value++; // re-evaluate isDirty against the now-committed values
};

const cancelChanges = () => {
  loadActualIntoDraft();
  rev.value++;
};

// Group schema items by category for structured rendering
const categories = computed(() => {
  const groups: Record<string, { key: SchemaKey; meta: typeof SCHEMA[SchemaKey] }[]> = {
    terrain: [],
    physics: [],
    water: [],
    debug: []
  };
  for (const [k, meta] of Object.entries(SCHEMA)) {
    const key = k as SchemaKey;
    groups[meta.category]?.push({ key, meta });
  }
  return groups;
});

const categoryLabel = (cat: string) => {
  return { terrain: 'Generator Terenu', physics: 'Fizyka XPBD', water: 'Symulacja Wody', debug: 'Debug i Wizualizacja' }[cat] || cat;
};
</script>

<template>
  <div class="flex flex-col h-full relative">
    <div class="flex-1 flex flex-col gap-6 p-4 text-xs font-mono overflow-y-auto select-none pb-20">
      
      <!-- Dynamic Schema Generation -->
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
      <UButton color="neutral" variant="soft" size="xs" label="Cancel" @click="cancelChanges" />
      <UButton color="success" size="xs" label="Apply" @click="applyChanges" />
    </div>
  </div>
</template>
