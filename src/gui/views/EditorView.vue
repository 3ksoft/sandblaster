<script setup lang="ts">
import { ref, shallowRef, onMounted, onUnmounted, watch, computed } from 'vue';
import { EditorEngine } from '@/core/EditorEngine';
import { world, type Entity } from '@/core/ecs';
import ObjectList from '@/gui/components/ObjectList.vue';
import ObjectProperties from '@/gui/components/ObjectProperties.vue';
import ToolOptions from '@/gui/components/ToolOptions.vue';
import Toolbar from '@/gui/components/Toolbar.vue';
import TopMenu from '@/gui/components/TopMenu.vue';
import type { ToolMode, PlacementState } from '@/core/tools/types';
import { importMesh } from '@/core/Import';
import { loadLevel } from '@/core/LevelSystem';
import EngineSettings from '@/gui/components/EngineSettings.vue';
import DevTools from '@/gui/components/DevTools.vue';

const props = defineProps<{
  initialLevelName: string;
}>();

const activeTab = ref<'hierarchy' | 'devtools'>('devtools');

const canvasRef = ref<HTMLDivElement | null>(null);
const engine = shallowRef<EditorEngine | null>(null);
const fps = ref(0);
const selectedEntities = shallowRef<Entity[]>([]);
const selectedEntity = computed(() => selectedEntities.value[0] || null);
const isPaused = ref(true);
const levelName = ref(props.initialLevelName);
const particleCount = ref(0);
const mpmCount = ref(0);
const currentTool = ref<ToolMode>('manipulate');


onMounted(async () => {
  if (!canvasRef.value) return;
  
  const editor = new EditorEngine(canvasRef.value);
  editor.onFpsUpdate = (val) => {
    fps.value = val;
    if (editor.physics) {
      particleCount.value = editor.physics.activeParticleIndices.length;
      mpmCount.value = editor.physics.state.numMpmParticles;
    }
  };
  editor.onSelectionChanged = (ents) => selectedEntities.value = ents;
  editor.onToolChange = (t) => { currentTool.value = t; };

  await editor.init();
  engine.value = editor;
  editor.isPaused = isPaused.value;

  if (levelName.value) await loadLevel(levelName.value);
});

onUnmounted(() => {
  if (engine.value) {
    engine.value.dispose();
  }
});

watch(isPaused, (newPaused) => {
  if (engine.value) engine.value.isPaused = newPaused;
});

const handleDelete = (ent: Entity) => {
  const realEnt = world.entities.find(e => e.id === ent.id);
  if (!realEnt) return;

  if (realEnt.physicsRope) {
    for (const segId of realEnt.physicsRope.segments) {
        const seg = world.entities.find(e => e.id === segId);
        if (seg) world.remove(seg);
    }
    const ropeConstraints = world.entities.filter(e => 
      e.physicsConstraint && 
      (realEnt.physicsRope!.segments.includes(e.physicsConstraint.targetA) || 
       (typeof e.physicsConstraint.targetB === 'string' && realEnt.physicsRope!.segments.includes(e.physicsConstraint.targetB)))
    );
    for (const c of ropeConstraints) world.remove(c);
  }

  const attachedConstraints = world.entities.filter(e => 
    e.physicsConstraint && 
    (e.physicsConstraint.targetA === realEnt.id || 
     e.physicsConstraint.targetB === realEnt.id ||
     e.physicsConstraint.targetC === realEnt.id)
  );
  for (const c of attachedConstraints) world.remove(c);

  world.remove(realEnt);
  
  if (engine.value) {
    const sel = engine.value.selectedEntities;
    for (const s of sel) {
       if (s.id === realEnt.id) sel.delete(s);
    }
    if (engine.value.draggedEntity?.id === realEnt.id) engine.value.draggedEntity = null;
    engine.value.onSelectionChanged?.(Array.from(engine.value.selectedEntities));
  }
};

const handleImportAsset = async (assetName: string) => {
  if (!engine.value) return;
  engine.value.tool = 'import';
  const importTool = engine.value.tools['import'] as any;
  if (importTool) {
    importTool.setAsset(assetName);
  }
};

const handleUpdateTool = async (tool: ToolMode, state?: PlacementState) => {
  if (engine.value) {
    engine.value.tool = tool;
    engine.value.placement = state ?? null;
    currentTool.value = tool;
  }
}

const handleInsertProcedural = (shape: string) => {
  if (!engine.value) return;
  const importTool = engine.value.tools['import'] as any;
  if (importTool?.setProcedural) importTool.setProcedural(shape);
};

const handleUpdate = () => {
  // Trigger any necessary engine updates if needed, though most properties are reactive via shared objects
};

watch(() => props.initialLevelName, (newName) => {
  levelName.value = newName;
});
const open = ref(true);
</script>

<template>
<UDashboardGroup>
  <UDashboardSidebar id="default" v-model:open="open" collapsible resizable>
    <template #header="{ collapsed }">
      <TopMenu v-model:level-name="levelName" v-model:is-paused="isPaused"
        :engine="engine" />
    </template>

    <template #default="{ collapsed }">
      <div class="flex flex-col h-full overflow-hidden">
        <!-- Tab Selectors -->
        <div class="flex border-b border-zinc-200 dark:border-zinc-800 shrink-0 p-1 bg-zinc-50 dark:bg-zinc-950">
          <button 
            @click="activeTab = 'hierarchy'" 
            :class="[
              'flex-1 py-1 text-[10px] font-bold uppercase tracking-widest text-center transition-colors',
              activeTab === 'hierarchy' ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 rounded' : 'text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200'
            ]"
          >
            Hierarchia
          </button>
          <button 
            @click="activeTab = 'devtools'" 
            :class="[
              'flex-1 py-1 text-[10px] font-bold uppercase tracking-widest text-center transition-colors',
              activeTab === 'devtools' ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 rounded' : 'text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200'
            ]"
          >
            DevTools
          </button>
        </div>

        <!-- Tab Content -->
        <div class="flex-1 overflow-y-auto">
          <!-- HIERARCHY TAB -->
          <div v-if="activeTab === 'hierarchy'" class="flex flex-col h-full justify-between">
            <ObjectList      
              :selected-entity="selectedEntity" 
              @select="(ent) => { if(engine) { engine.selectedEntities.clear(); if(ent) engine.selectedEntities.add(ent); engine.onSelectionChanged?.(Array.from(engine.selectedEntities)); } }"
              @delete="handleDelete" 
              class="flex-1 overflow-y-auto"
            />
            <ObjectProperties v-if="selectedEntity" class="border-t border-zinc-200 dark:border-zinc-800 shrink-0 bg-zinc-50 dark:bg-zinc-950"
              :selected-entity="selectedEntity" @update="handleUpdate" @delete="handleDelete" />
          </div>

          <!-- DEV TOOLS TAB -->
          <div v-else class="h-full">
            <DevTools :engine="engine" />
          </div>
        </div>
      </div>
    </template>
  </UDashboardSidebar>
  <div class="absolute top-8 left-1/2 -translate-x-1/2 z-10">
    <div class="flex flex-row gap-1 justify-start items-start">
      <ToolOptions :engine="engine" :tool="currentTool" />
      <Toolbar @import="handleImportAsset" @update:tool="handleUpdateTool" @insert-procedural="handleInsertProcedural" />
    </div>
  </div>

  <div class="absolute right-5 top-1 z-10 text-xs font-mono">
    PARTICLES: {{ particleCount }} | MPM: {{ mpmCount }} | FPS: {{ fps }} | [V] vel | [.] step
  </div>
  <div ref="canvasRef" class="w-full h-full" />
</UDashboardGroup>
</template>