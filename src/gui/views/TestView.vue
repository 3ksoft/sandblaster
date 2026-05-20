<script setup lang="ts">
import { ref, watch, onMounted } from 'vue';
import { TestHarness, type FixtureResult, type Fixture } from '@/test/TestHarness';
import { MpmTestHarness, type MpmFixture } from '@/test/MpmTestHarness';
import { UnifiedTestHarness, type UnifiedFixture } from '@/test/UnifiedTestHarness';
import * as fixtures from '@/test/fixtures';
import * as mpmFixtures from '@/test/mpmFixtures';
import * as unifiedFixtures from '@/test/unifiedFixtures';

const ALL_FIXTURES = Object.values(fixtures) as Fixture[];
const ALL_MPM_FIXTURES = Object.values(mpmFixtures) as MpmFixture[];
const ALL_UNIFIED_FIXTURES = Object.values(unifiedFixtures) as UnifiedFixture[];

// Combined list for display: XPBD, then MPM, then unified-engine fixtures.
const DISPLAY_FIXTURES = [
    ...ALL_FIXTURES.map(f => ({ name: f.name })),
    ...ALL_MPM_FIXTURES.map(f => ({ name: f.name })),
    ...ALL_UNIFIED_FIXTURES.map(f => ({ name: f.name })),
];

const results   = ref<FixtureResult[]>([]);
const running   = ref(false);
const progress  = ref({ done: 0, total: 0 });
const selected  = ref<FixtureResult | null>(null);
const frameIdx  = ref(0);
const device    = ref<GPUDevice | null>(null);
const gpuError  = ref('');

onMounted(async () => {
    if (!navigator.gpu) { gpuError.value = 'navigator.gpu undefined'; return; }
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) { gpuError.value = 'requestAdapter() returned null'; return; }
    device.value = await adapter.requestDevice({
        requiredLimits: { maxStorageBuffersPerShaderStage: 10 },
    });
});

async function runAll() {
    if (!device.value || running.value) return;
    running.value = true;
    results.value = [];
    selected.value = null;
    const total = ALL_FIXTURES.length + ALL_MPM_FIXTURES.length + ALL_UNIFIED_FIXTURES.length;
    progress.value = { done: 0, total };

    console.log(`[TestView] runAll: ${ALL_FIXTURES.length} xpbd, ${ALL_MPM_FIXTURES.length} mpm, ${ALL_UNIFIED_FIXTURES.length} unified`);

    let xpbd: FixtureResult[] = [];
    try {
        console.log('[TestView] starting XPBD suite');
        const harness = new TestHarness(device.value as any);
        xpbd = await harness.run(ALL_FIXTURES, (done) => {
            progress.value = { done, total };
        });
        console.log('[TestView] XPBD suite done');
    } catch (e) {
        console.error('[TestView] XPBD suite threw:', e);
        xpbd = ALL_FIXTURES.map(f => ({
            name: f.name, passed: false, message: `harness error: ${e}`,
            durationMs: 0, summary: {}, samples: [],
        }));
    }

    let mpm: FixtureResult[] = [];
    try {
        console.log('[TestView] starting MPM suite');
        const mpmHarness = new MpmTestHarness(device.value as any);
        mpm = await mpmHarness.run(ALL_MPM_FIXTURES, (done) => {
            progress.value = { done: ALL_FIXTURES.length + done, total };
        });
        console.log('[TestView] MPM suite done');
    } catch (e) {
        console.error('[TestView] MPM suite threw:', e);
        mpm = ALL_MPM_FIXTURES.map(f => ({
            name: f.name, passed: false, message: `harness error: ${e}`,
            durationMs: 0, summary: {}, samples: [],
        }));
    }

    let unified: FixtureResult[] = [];
    try {
        console.log('[TestView] starting unified suite');
        const unifiedHarness = new UnifiedTestHarness(device.value as any);
        unified = await unifiedHarness.run(ALL_UNIFIED_FIXTURES, (done) => {
            progress.value = { done: ALL_FIXTURES.length + ALL_MPM_FIXTURES.length + done, total };
        });
        console.log('[TestView] unified suite done');
    } catch (e) {
        console.error('[TestView] unified suite threw:', e);
        unified = ALL_UNIFIED_FIXTURES.map(f => ({
            name: f.name, passed: false, message: `harness error: ${e}`,
            durationMs: 0, summary: {}, samples: [],
        }));
    }

    results.value = [...xpbd, ...mpm, ...unified];
    console.log(`[TestView] runAll complete: ${results.value.length} results`);
    running.value = false;
}

function selectResult(r: FixtureResult) {
    selected.value = r;
    frameIdx.value = r.samples.length - 1;
}

function sparkPoints(samples: Record<string, number>[], key: string): string {
    if (samples.length < 2) return '';
    const vals = samples.map(s => s[key] ?? 0);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const range = max - min || 1;
    return vals.map((v, i) => {
        const x = (i / (vals.length - 1)) * 200;
        const y = 32 - ((v - min) / range) * 28 - 2;
        return `${x},${y}`;
    }).join(' ');
}

const metricKeys = (r: FixtureResult) =>
    Object.keys(r.samples[0] ?? {}).filter(k => k !== 'frame');
</script>

<template>
<div class="min-h-screen bg-gray-950 text-gray-200 p-6 font-mono text-sm">
    <div class="max-w-4xl mx-auto flex flex-col gap-6">

        <div class="flex items-center justify-between">
            <h1 class="text-lg font-bold text-white">Physics Test Suite</h1>
            <div class="flex gap-3 items-center">
                <span v-if="running" class="text-gray-400 text-xs">
                    {{ progress.done }} / {{ progress.total }}
                </span>
                <button
                    class="px-4 py-1.5 bg-blue-600 hover:bg-blue-500 rounded text-white text-xs disabled:opacity-40"
                    :disabled="running || !device"
                    @click="runAll"
                >
                    {{ running ? 'Running…' : 'Run All' }}
                </button>
            </div>
        </div>

        <div v-if="gpuError" class="text-red-400 text-xs">WebGPU unavailable: {{ gpuError }}</div>
        <div v-else-if="!device" class="text-gray-500 text-xs">Initializing WebGPU…</div>

        <!-- Fixture list -->
        <div class="flex flex-col gap-1">
            <div
                v-for="(fixture, i) in DISPLAY_FIXTURES"
                :key="i"
                class="flex items-center gap-3 px-3 py-2 rounded border cursor-pointer"
                :class="results[i]
                    ? (results[i]!.passed ? 'border-green-700 bg-green-950' : 'border-red-700 bg-red-950')
                    : 'border-gray-700 bg-gray-900 hover:border-gray-500'"
                @click="results[i] && selectResult(results[i]!)"
            >
                <span class="w-4 text-center">
                    <template v-if="results[i]">{{ results[i]!.passed ? '✓' : '✗' }}</template>
                    <template v-else-if="running && i === progress.done">⟳</template>
                    <template v-else>·</template>
                </span>
                <span class="flex-1">{{ fixture.name }}</span>
                <span v-if="results[i]" class="text-gray-500 text-xs">{{ results[i]!.durationMs.toFixed(0) }}ms</span>
            </div>
        </div>

        <!-- Detail panel -->
        <div v-if="selected" class="border border-gray-700 rounded p-4 flex flex-col gap-3">
            <div class="flex items-center justify-between">
                <span class="font-bold">{{ selected.name }}</span>
                <span :class="selected.passed ? 'text-green-400' : 'text-red-400'">
                    {{ selected.passed ? 'PASS' : 'FAIL' }}
                </span>
            </div>

            <p v-if="selected.message" class="text-red-300 text-xs">{{ selected.message }}</p>

            <!-- World summary (static, collected before first frame) -->
            <div class="grid grid-cols-3 gap-x-4 gap-y-0.5 text-xs bg-gray-900 rounded px-3 py-2">
                <template v-for="(v, k) in selected.summary" :key="k">
                    <span class="text-gray-500">{{ k }}</span>
                    <span class="col-span-2 text-gray-300">{{ v }}</span>
                </template>
            </div>

            <div class="flex flex-col gap-1">
                <span class="text-gray-400 text-xs">Frame {{ frameIdx }} / {{ selected.samples.length - 1 }}</span>
                <input
                    type="range" :min="0" :max="selected.samples.length - 1" step="1"
                    v-model.number="frameIdx" class="w-full"
                />
            </div>

            <div v-if="selected.samples[frameIdx]" class="grid grid-cols-2 gap-x-6 gap-y-0.5 text-xs">
                <template v-for="(v, k) in selected.samples[frameIdx]" :key="k">
                    <span class="text-gray-400">{{ k }}</span>
                    <span>{{ typeof v === 'number' ? v.toFixed(6) : v }}</span>
                </template>
            </div>

            <div class="flex flex-col gap-2 mt-1">
                <div v-for="key in metricKeys(selected)" :key="key" class="flex items-center gap-2">
                    <span class="text-gray-500 text-xs w-24 truncate">{{ key }}</span>
                    <svg class="flex-1 h-8 bg-gray-900 rounded" viewBox="0 0 200 32" preserveAspectRatio="none">
                        <polyline
                            :points="sparkPoints(selected.samples, key)"
                            fill="none" stroke="#4af" stroke-width="1"
                        />
                    </svg>
                </div>
            </div>
        </div>

    </div>
</div>
</template>
