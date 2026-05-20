// Headless MPM/physics test runner.
//
// Spins up the Vite dev server, drives /test?headless=<suite> in system Chromium via
// playwright-core (real WebGPU, same WGSL pipeline as the app), scrapes the JSON results
// the page publishes on window.__TEST_RESULTS__, prints a table and sets the exit code.
//
//   bun run test:mpm           # MPM suite only (default)
//   bun run test:mpm all       # MPM + XPBD
//   bun run test:mpm xpbd      # XPBD only
//
// Uses the system Chromium at /usr/bin/chromium (no Playwright browser download).

import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';

const CHROMIUM = '/usr/bin/chromium';
const PORT = 5199;
const BASE = `http://localhost:${PORT}`;
const suite = process.argv[2] ?? 'mpm';

type Result = { name: string; passed: boolean; message: string | null; durationMs: number; summary: Record<string, number> };

async function waitForServer(url: string, timeoutMs: number) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try {
            const r = await fetch(url);
            if (r.ok || r.status === 404) return;
        } catch { /* not up yet */ }
        await new Promise(r => setTimeout(r, 250));
    }
    throw new Error(`Vite dev server did not come up at ${url} within ${timeoutMs}ms`);
}

async function main() {
    // 1. Start Vite on a fixed port.
    const vite = spawn('bun', ['run', 'dev', '--', '--port', String(PORT), '--strictPort'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        cwd: process.cwd(),
    });
    vite.stdout.on('data', d => process.stdout.write(`[vite] ${d}`));
    vite.stderr.on('data', d => process.stderr.write(`[vite] ${d}`));

    let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
    let exitCode = 1;
    try {
        await waitForServer(BASE, 30_000);

        // 2. Launch system Chromium with software WebGPU (SwiftShader) for deterministic runs.
        // Non-headless: use the real GPU on the user's X/Wayland display. Headless Chromium on
        // this box has no WebGPU adapter (no SwiftShader build, Vulkan unreachable offscreen),
        // so we drive a real window. Set HEADLESS=1 to try headless anyway.
        const headless = process.env.HEADLESS === '1';
        browser = await chromium.launch({
            executablePath: CHROMIUM,
            headless,
            args: headless
                ? ['--no-sandbox', '--enable-unsafe-swiftshader', '--enable-features=Vulkan', '--use-angle=vulkan']
                : ['--no-sandbox', '--ignore-gpu-blocklist'],
        });
        const page = await browser.newPage();
        page.on('console', msg => {
            const t = msg.text();
            if (t.startsWith('__TEST_RESULTS_JSON__') || t.startsWith('__TEST_ERROR__')) return; // handled below
            console.log(`[page] ${t}`);
        });

        // 3. Run the suite.
        await page.goto(`${BASE}/test?headless=${suite}`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(
            () => (window as any).__TEST_RESULTS__ !== undefined || (window as any).__TEST_ERROR__ !== undefined,
            { timeout: 240_000 },
        );

        const err = await page.evaluate(() => (window as any).__TEST_ERROR__ ?? null);
        if (err) throw new Error(`page reported: ${err}`);

        const results = await page.evaluate(() => (window as any).__TEST_RESULTS__ as Result[]);

        // 4. Report.
        console.log('\n=== Physics test results ===');
        let failed = 0;
        for (const r of results) {
            const tag = r.passed ? 'PASS' : 'FAIL';
            console.log(`${tag}  ${r.name}  (${r.durationMs}ms)`);
            if (!r.passed) { failed++; if (r.message) console.log(`        ↳ ${r.message}`); }
        }
        console.log(`\n${results.length - failed}/${results.length} passed.`);
        exitCode = failed === 0 ? 0 : 1;
    } catch (e) {
        console.error('\nRunner error:', e instanceof Error ? e.message : e);
        exitCode = 1;
    } finally {
        if (browser) await browser.close();
        vite.kill('SIGTERM');
    }
    process.exit(exitCode);
}

main();
