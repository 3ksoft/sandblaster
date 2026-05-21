<script setup lang="ts">
import { ref, watch } from 'vue';
import type { AppEngine } from '@/core/AppEngine';
import { defaultParamValues } from '@/core/SimParams';

const props = defineProps<{ engine: AppEngine | null }>();

const defaults = defaultParamValues();
const gravY        = ref<number>(defaults.gravityY);
const substeps     = ref<number>(defaults.substeps);
const constraintIt = ref<number>(defaults.constraintIterations);
const collisionIt  = ref<number>(defaults.collisionIterations);
const open         = ref(false);

watch(() => props.engine, (eng) => {
    if (!eng) return;
    gravY.value        = eng.params.gravity[1]!;
    substeps.value     = eng.params.substeps;
    constraintIt.value = eng.params.constraintIterations;
    collisionIt.value  = eng.params.collisionIterations;
}, { immediate: true });

watch(gravY,        (v) => { if (props.engine) props.engine.params.gravity[1] = v; });
watch(substeps,     (v) => { if (props.engine) props.engine.params.substeps = Math.round(v); });
watch(constraintIt, (v) => { if (props.engine) props.engine.params.constraintIterations = Math.round(v); });
watch(collisionIt,  (v) => { if (props.engine) props.engine.params.collisionIterations = Math.round(v); });
</script>

<template>
<div class="border-t border-gray-700 text-xs">
    <button
        class="w-full px-3 py-1.5 text-left text-gray-400 hover:text-gray-200 flex justify-between items-center"
        @click="open = !open"
    >
        Engine Settings
        <span>{{ open ? '▲' : '▼' }}</span>
    </button>

    <div v-if="open" class="px-3 pb-3 flex flex-col gap-2">
        <label class="flex flex-col gap-0.5">
            <span class="text-gray-400">Gravity Y <span class="text-gray-500">{{ gravY.toFixed(2) }}</span></span>
            <input type="range" min="-20" max="0" step="0.1" v-model.number="gravY" class="w-full" />
        </label>
        <label class="flex flex-col gap-0.5">
            <span class="text-gray-400">Substeps <span class="text-gray-500">{{ substeps }}</span></span>
            <input type="range" min="1" max="16" step="1" v-model.number="substeps" class="w-full" />
        </label>
        <label class="flex flex-col gap-0.5">
            <span class="text-gray-400">Constraint iter <span class="text-gray-500">{{ constraintIt }}</span></span>
            <input type="range" min="1" max="16" step="1" v-model.number="constraintIt" class="w-full" />
        </label>
        <label class="flex flex-col gap-0.5">
            <span class="text-gray-400">Collision iter <span class="text-gray-500">{{ collisionIt }}</span></span>
            <input type="range" min="1" max="8" step="1" v-model.number="collisionIt" class="w-full" />
        </label>
    </div>
</div>
</template>
