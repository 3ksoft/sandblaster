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

const props = defineProps<{
  initialLevelName: string;
}>();

const canvasRef = ref<HTMLDivElement | null>(null);
const engine = ref<EditorEngine | null>(null);
const fps = ref(0);
const selectedEntities = shallowRef<Entity[]>([]);
const selectedEntity = computed(() => selectedEntities.value[0] || null);
const isPaused = ref(true);
const levelName = ref(props.initialLevelName);
const ropeState = ref<{ mode: string, segments: number } | null>(null);


onMounted(async () => {
  if (!canvasRef.value) return;
  
  const editor = new EditorEngine(canvasRef.value);
  editor.onFpsUpdate = (val) => fps.value = val;
  editor.onSelectionChanged = (ents) => selectedEntities.value = ents;
  editor.onRopeStateChange = () => {
    const ropeTool = editor.tools['rope'] as any;
    if (ropeTool && ropeTool.activeRope) {
      ropeState.value = { 
        mode: ropeTool.ropeMode.toUpperCase(), 
        segments: ropeTool.activeRope.physicsRope?.segments.length || 0 
      };
    } else {
      ropeState.value = null;
    }
  };
  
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

    <!-- <template #default="{ collapsed }">
      <ObjectList      
        :selected-entity="selectedEntity" 
        @select="(ent) => { if(engine) { engine.selectedEntities.clear(); if(ent) engine.selectedEntities.add(ent); engine.onSelectionChanged?.(Array.from(engine.selectedEntities)); } }"
        @delete="handleDelete" />
    </template> -->
<!-- 
    <template #footer="{ collapsed }">
      <div class="flex flex-col h-full overflow-hidden">
        <ObjectProperties v-if="selectedEntity" class="flex-1 overflow-y-auto"
          :selected-entity="selectedEntity" @update="handleUpdate" @delete="handleDelete" />
        <EngineSettings :engine="engine" />
      </div>
    </template> -->
  </UDashboardSidebar>
  <div class="absolute top-8 left-1/2 -translate-x-1/2 z-10">
    <div class="flex flex-row gap-1 justify-start items-start">
      <ToolOptions :engine="engine" />
      <Toolbar @import="handleImportAsset" @update:tool="handleUpdateTool" @insert-procedural="handleInsertProcedural" />
    </div>
  </div>

  <div class="absolute right-5 top-1 z-10 text-xs font-mono">
    ROPE: {{ ropeState ? `${ropeState.mode} (${ropeState.segments})` : 'OFF' }} | FPS: {{ fps }} | [V] vel | [.] step
  </div>
  <div ref="canvasRef" class="w-full h-full" />
</UDashboardGroup>
</template>