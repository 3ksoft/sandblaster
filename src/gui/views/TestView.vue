<script setup lang="ts">
import { ref, watch, onMounted } from 'vue';
import { TestHarness, type FixtureResult, type Fixture } from '@/test/TestHarness';
import { MpmTestHarness, type MpmFixture } from '@/test/MpmTestHarness';
import * as fixtures from '@/test/fixtures';
import * as mpmFixtures from '@/test/mpmFixtures';

const ALL_FIXTURES = Object.values(fixtures) as Fixture[];
const ALL_MPM_FIXTURES = Object.values(mpmFixtures) as MpmFixture[];

// Combined list for display: XPBD and MPM fixtures.
const DISPLAY_FIXTURES = [
    ...ALL_FIXTURES.map(f => ({ name: f.name })),
    ...ALL_MPM_FIXTURES.map(f => ({ name: f.name })),
];

const results   = ref<(FixtureResult | null)[]>([]);
const running   = ref(false);
const progress  = ref({ done: 0, total: 0 });
const selected  = ref<FixtureResult | null>(null);
const frameIdx  = ref(0);
const device    = ref<GPUDevice | null>(null);
const gpuError  = ref('');

onMounted(async () => {
    results.value = Array(DISPLAY_FIXTURES.length).fill(null);
    const headless = new URLSearchParams(location.search).get('headless');
    const fail = (msg: string) => {
        gpuError.value = msg;
        if (headless !== null) {
            (window as any).__TEST_ERROR__ = msg;
            console.error('__TEST_ERROR__' + msg);
        }
    };
    if (!navigator.gpu) return fail('navigator.gpu undefined');
    let adapter = await navigator.gpu.requestAdapter();
    // Headless Chromium often has no hardware adapter; fall back to the software (SwiftShader) one.
    if (!adapter) adapter = await navigator.gpu.requestAdapter({ forceFallbackAdapter: true });
    if (!adapter) return fail('requestAdapter() returned null');
    try {
        device.value = await adapter.requestDevice({
            requiredLimits: { maxStorageBuffersPerShaderStage: 10 },
        });
    } catch (e) {
        return fail(`requestDevice failed: ${e}`);
    }
    if (headless !== null) await runHeadless(headless);
});

// Headless entry for the Playwright runner: runs the requested suite(s) with no UI
// interaction and publishes a compact result array on window + a console sentinel.
// ?headless=mpm runs only MPM; ?headless=xpbd only XPBD; anything else runs both.
async function runHeadless(which: string) {
    const dev = device.value as any;
    const out: any[] = [];
    const emit = (rs: FixtureResult[]) => {
        for (const r of rs) out.push({
            name: r.name, passed: r.passed, message: r.message ?? null,
            durationMs: Math.round(r.durationMs), summary: r.summary,
        });
    };
    try {
        if (which !== 'mpm') emit(await new TestHarness(dev).run(ALL_FIXTURES));
        if (which !== 'xpbd') emit(await new MpmTestHarness(dev).run(ALL_MPM_FIXTURES));
        (window as any).__TEST_RESULTS__ = out;
        console.log('__TEST_RESULTS_JSON__' + JSON.stringify(out));
    } catch (e) {
        (window as any).__TEST_ERROR__ = String(e);
        console.error('__TEST_ERROR__' + String(e));
    }
}

async function runAll() {
    if (!device.value || running.value) return;
    running.value = true;
    results.value = Array(DISPLAY_FIXTURES.length).fill(null);
    selected.value = null;
    const total = ALL_FIXTURES.length + ALL_MPM_FIXTURES.length;
    progress.value = { done: 0, total };

    console.log(`[TestView] runAll: ${ALL_FIXTURES.length} xpbd, ${ALL_MPM_FIXTURES.length} mpm`);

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

    results.value = [...xpbd, ...mpm];
    console.log(`[TestView] runAll complete: ${results.value.length} results`);
    running.value = false;
}

async function runOneTest(idx: number) {
    if (!device.value || running.value) return;
    running.value = true;
    selected.value = null;
    results.value[idx] = null;

    const isXpbd = idx < ALL_FIXTURES.length;
    if (isXpbd) {
        const fixture = ALL_FIXTURES[idx]!;
        const harness = new TestHarness(device.value as any);
        const r = await harness.run([fixture]);
        results.value[idx] = r[0]!;
        selectResult(r[0]!);
    } else {
        const mpmIdx = idx - ALL_FIXTURES.length;
        const fixture = ALL_MPM_FIXTURES[mpmIdx]!;
        const harness = new MpmTestHarness(device.value as any);
        const r = await harness.run([fixture]);
        results.value[idx] = r[0]!;
        selectResult(r[0]!);
    }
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
                <span v-if="running && progress.total > 0" class="text-gray-400 text-xs">
                    {{ progress.done }} / {{ progress.total }}
                </span>
                <button
                    class="px-4 py-1.5 bg-blue-600 hover:bg-blue-500 rounded text-white text-xs disabled:opacity-40 cursor-pointer"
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
                <div class="flex items-center gap-3">
                    <span v-if="results[i]" class="text-gray-500 text-xs">{{ results[i]!.durationMs.toFixed(0) }}ms</span>
                    <button
                        class="px-2.5 py-1 bg-gray-800 hover:bg-gray-700 border border-gray-600 rounded text-[10px] text-gray-200 transition-colors cursor-pointer disabled:opacity-30"
                        :disabled="running"
                        @click.stop="runOneTest(i)"
                    >
                        Uruchom
                    </button>
                </div>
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
