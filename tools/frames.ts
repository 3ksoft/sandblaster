#!/usr/bin/env bun
// Headless klatki z dowolnej strony WebGPU (sandblaster, salina, gry): prawdziwe GPU przez
// Vulkan, bez okna i bez zależności — surowe Chrome DevTools Protocol po WebSockecie.
//
//   bun ~/Projects/sandblaster/tools/frames.ts <url> [opcje]
//
// Wynik: katalog z frame-NNNN.png, console.log (konsola + wyjątki strony), index.html
// (arkusz klatek) i result.json (gdy --eval). Ścieżkę katalogu wypisuje na stdout.
// Kod wyjścia ≠ 0 przy wyjątku na stronie, braku WebGPU albo przekroczeniu czasu.

import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const HELP = `bun frames.ts <url> [opcje]

  --out DIR          katalog wyniku (domyślnie ./frames/<czas>)
  --size WxH         rozmiar okna (1280x720)
  --scale N          gęstość pikseli (1); przy 2 plik ma 2×W na 2×H, jak zrzut z telefonu
  --wait JS          czekaj, aż wyrażenie będzie prawdziwe (domyślnie: jest <canvas>)
  --settle N         klatek rAF po --wait przed pierwszym zrzutem (10)
  --setup JS|@plik   wykonaj raz po --wait (może być async; wynik idzie do logu)
  --frames N         liczba zrzutów (1)
  --raf K            odstęp między zrzutami w klatkach rAF (30)
  --step JS|@plik    zamiast --raf: wywołaj między zrzutami (np. jeden krok fizyki)
  --canvas SEL       przytnij zrzut do elementu (np. "canvas", "#game canvas")
  --eval JS|@plik    na końcu; wynik JSON do result.json i na stdout
  --start CMD        gdy url nie odpowiada: uruchom CMD (np. "bun run dev") i zabij na końcu
  --timeout S        limit na każde czekanie (90)
  --allow-errors     nie kończ błędem przy wyjątkach strony
  --headed           z oknem zamiast headless (wymaga DISPLAY/WAYLAND)

JS jest wyrażeniem wykonywanym na stronie (await dozwolony). Zmienna i = numer klatki w --step.
Prawdziwe wejście (klawisze, mysz, dotyk, IME, schowek) wysyła await __input(metoda, parametry),
czyli Input.<metoda> z Chrome DevTools Protocol.
Env: CHROME_BIN (domyślnie chromium).`;

type Options = Record<string, string | true>;
const { url, opts } = parseArgs(process.argv.slice(2));
const num = (key: string, fallback: number) => (opts[key] === undefined ? fallback : Number(opts[key]));
const timeoutMs = num("timeout", 90) * 1000;
const [width, height] = String(opts.size ?? "1280x720").split("x").map(Number);
const scale = num("scale", 1);
const frames = num("frames", 1);
const rafGap = num("raf", 30);
const settle = num("settle", 10);

const outDir = resolve(String(opts.out ?? join("frames", new Date().toISOString().replace(/[:.]/g, "-"))));
await mkdir(outDir, { recursive: true });
const logLines: string[] = [];
const log = (line: string) => {
	logLines.push(line);
	console.error(line);
};

let server: ReturnType<typeof Bun.spawn> | undefined;
if (!(await reachable(url))) {
	if (!opts.start) fail(`${url} nie odpowiada (uruchom dev server albo podaj --start "bun run dev")`);
	// setsid: własna grupa procesów, żeby na końcu zabić też dzieci (vite pod bun run).
	server = Bun.spawn(["setsid", "sh", "-c", String(opts.start)], { stdout: "ignore", stderr: "inherit" });
	await waitFor(() => reachable(url), `serwer ${url}`);
}

const profile = await mkdtemp(join(tmpdir(), "sandblaster-frames-"));
const browser = Bun.spawn(
	[
		process.env.CHROME_BIN ?? "chromium",
		...(opts.headed ? [] : ["--headless"]),
		"--no-first-run",
		"--no-default-browser-check",
		"--disable-background-networking",
		"--disable-background-timer-throttling",
		"--disable-renderer-backgrounding",
		"--disable-backgrounding-occluded-windows",
		"--remote-debugging-port=0",
		`--user-data-dir=${profile}`,
		`--window-size=${width},${height}`,
		"--enable-unsafe-webgpu",
		"--ignore-gpu-blocklist",
		// Headless na Linuksie: Vulkan bez powierzchni okna daje prawdziwy adapter zamiast SwiftShadera.
		...(process.platform === "linux"
			? ["--enable-features=Vulkan", "--use-angle=vulkan", ...(opts.headed ? [] : ["--disable-vulkan-surface"])]
			: []),
		"about:blank",
	],
	{ stdout: "ignore", stderr: "ignore" },
);

let socket: WebSocket | undefined;
let pageErrors = 0;
let exitCode = 0;
try {
	const port = await waitFor(async () => {
		if (browser.exitCode !== null) throw new Error(`Chromium zakończył pracę z kodem ${browser.exitCode}`);
		return (await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "")).split("\n")[0];
	}, "port DevTools");
	const tab = await waitFor(async () => {
		const tabs = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as any[];
		return tabs.find((t) => t.type === "page");
	}, "kartę");
	socket = new WebSocket(tab.webSocketDebuggerUrl);
	await new Promise((ok, ko) => {
		socket!.onopen = ok;
		socket!.onerror = ko;
	});
	const cdp = connect(socket, (method, params) => {
		if (method === "Runtime.bindingCalled" && params.name === "__framesInput") {
			const { id, method, input } = JSON.parse(params.payload);
			const reply = (error: string | null) =>
				cdp("Runtime.evaluate", { expression: `__framesReply(${id}, ${JSON.stringify(error)})` }).catch(() => {});
			cdp(`Input.${method}`, input).then(() => reply(null), (e: Error) => reply(e.message));
		} else if (method === "Runtime.consoleAPICalled") {
			const text = params.args.map((a: any) => a.value ?? a.description ?? a.type).join(" ");
			log(`[${params.type}] ${text}`);
		} else if (method === "Runtime.exceptionThrown") {
			pageErrors++;
			const d = params.exceptionDetails;
			log(`[pageerror] ${d.exception?.description ?? d.text}`);
		} else if (method === "Log.entryAdded" && ["error", "warning"].includes(params.entry.level)) {
			log(`[${params.entry.source}:${params.entry.level}] ${params.entry.text}`);
		}
	});
	const evaluate = async (expression: string, label = "eval") => {
		const reply = await cdp(
			"Runtime.evaluate",
			{ expression: `(async () => (${expression}))()`, awaitPromise: true, returnByValue: true },
			timeoutMs,
		);
		if (reply.exceptionDetails) {
			const d = reply.exceptionDetails;
			throw new Error(`${label}: ${d.exception?.description ?? d.text}`);
		}
		return reply.result.value;
	};
	const rafs = (n: number) =>
		evaluate(`new Promise(r => { let k = ${n}; const f = () => (--k <= 0 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); })`);

	await cdp("Runtime.enable", {});
	await cdp("Log.enable", {});
	await cdp("Page.enable", {});
	await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
	// Oznacz płótna z kontekstem webgpu — headless z --disable-vulkan-surface liczy WebGPU na GPU,
	// ale kompozytor nie wkleja tych płócien do zrzutu strony (patrz capture()).
	await cdp("Page.addScriptToEvaluateOnNewDocument", {
		source: `{ const get = HTMLCanvasElement.prototype.getContext;
			HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
				const ctx = get.call(this, type, ...rest);
				if (ctx && type === "webgpu") this.__framesWebgpu = true;
				return ctx;
			}; }`,
	});
	// Zapamiętaj, że strona dostała null zamiast adaptera (patrz sonda niżej).
	await cdp("Page.addScriptToEvaluateOnNewDocument", {
		source: `if (window.GPU) { const ask = GPU.prototype.requestAdapter;
			GPU.prototype.requestAdapter = async function (...options) {
				const adapter = await ask.apply(this, options);
				if (!adapter) window.__framesNoAdapter = true;
				return adapter;
			}; }`,
	});
	// __input() ze strony: syntetyczne zdarzenia DOM nie wpisują tekstu, nie ruszają fokusu ani schowka.
	await cdp("Runtime.addBinding", { name: "__framesInput" });
	await cdp("Page.addScriptToEvaluateOnNewDocument", {
		source: `{ const waiting = new Map(); let last = 0;
			window.__framesReply = (id, error) => { const { ok, ko } = waiting.get(id); waiting.delete(id); error ? ko(Error(error)) : ok(); };
			window.__input = (method, input = {}) => new Promise((ok, ko) => {
				waiting.set(++last, { ok, ko });
				__framesInput(JSON.stringify({ id: last, method, input }));
			}); }`,
	});
	await cdp("Page.navigate", { url });
	const loaded = () =>
		waitFor(() => evaluate(`document.readyState === "complete"`).catch(() => false), "załadowanie strony");
	await loaded();

	// Świeży proces GPU w headless potrafi odrzucić pierwsze requestAdapter() (kTransientFailure
	// przy CreateCommandBuffer) — strona dostaje wtedy null i nie wstaje. Sondujemy, aż adapter
	// będzie, a jeśli pierwsza próba nie wyszła, przeładowujemy stronę na rozgrzanym GPU.
	const probe = `navigator.gpu
		? navigator.gpu.requestAdapter().then(a => a ? [a.info.vendor, a.info.architecture, a.info.description].filter(Boolean).join(" ") || "adapter" : null)
		: "brak navigator.gpu"`;
	let gpu = "";
	let cold = false;
	const probeDeadline = Date.now() + Math.min(timeoutMs, 20_000);
	while (!(gpu = await evaluate(probe).catch(() => null)) && Date.now() < probeDeadline) {
		cold = true;
		await Bun.sleep(250);
	}
	if (!gpu || gpu === "brak navigator.gpu") throw new Error(`WebGPU niedostępne (${gpu || "brak adaptera"})`);
	log(`[frames] WebGPU: ${gpu}`);
	// Sonda potrafi trafić na adapter za pierwszym razem, choć strona chwilę wcześniej dostała null.
	cold ||= await evaluate("!!window.__framesNoAdapter");
	if (cold || pageErrors) {
		log(`[frames] GPU nie był gotowy przy starcie strony — przeładowanie`);
		pageErrors = 0;
		await cdp("Page.reload", { ignoreCache: false });
		await Bun.sleep(100);
		await loaded();
	}

	const waitExpr = String(opts.wait ?? `!!document.querySelector("canvas")`);
	await waitFor(async () => {
		if (pageErrors && !opts["allow-errors"]) throw new Error("wyjątek na stronie (patrz console.log)");
		return evaluate(waitExpr, "--wait");
	}, `--wait ${waitExpr}`);
	if (opts.setup) log(`[setup] ${JSON.stringify(await evaluate(await script("setup"), "--setup"))}`);
	await rafs(settle);

	const clip = opts.canvas
		? await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(opts.canvas)})?.getBoundingClientRect();
				return r && { x: r.x, y: r.y, width: r.width, height: r.height, scale: 1 }; })()`)
		: undefined;
	if (opts.canvas && !clip) throw new Error(`brak elementu ${opts.canvas}`);

	// Kopię płócien WebGPU robimy w rAF zarejestrowanym po pętli aplikacji, więc w tej samej klatce
	// co jej render (bieżąca tekstura jeszcze nie zaprezentowana), i podstawiamy jako CSS tło
	// tego samego płótna — miejsce, skala i kolejność warstw z HUD-em zostają jak na ekranie.
	const capture = async () => {
		// toDataURL czyta płótno WebGPU poprawnie (drawImage/createImageBitmap dają tu pustkę).
		// Obraz dekodujemy przed podstawieniem i czekamy dwie klatki, żeby tło było już namalowane.
		const swapped = await evaluate(`new Promise(r => requestAnimationFrame(async () => {
			const list = [...document.querySelectorAll("canvas")].filter(c => c.__framesWebgpu);
			const urls = list.map(c => c.toDataURL("image/png"));
			await Promise.all(urls.map(u => { const im = new Image(); im.src = u; return im.decode(); }));
			list.forEach((c, i) => {
				c.__framesStyle = [c.style.background, c.style.objectPosition];
				c.style.background = "url(" + urls[i] + ") 0 0 / 100% 100% no-repeat";
				// Własna (pusta w headless) warstwa płótna wyjeżdża poza ramkę i odsłania tło.
				c.style.objectPosition = "-100000px 0";
			});
			requestAnimationFrame(() => requestAnimationFrame(() => r(list.length)));
		}))`);
		try {
			const { data } = await cdp("Page.captureScreenshot", { format: "png", ...(clip && { clip }) }, timeoutMs);
			return data as string;
		} finally {
			if (swapped)
				await evaluate(`document.querySelectorAll("canvas").forEach(c => {
					if (c.__framesWebgpu) [c.style.background, c.style.objectPosition] = c.__framesStyle; })`);
		}
	};

	const step = opts.step ? await script("step") : undefined;
	const files: string[] = [];
	for (let i = 0; i < frames; i++) {
		if (i > 0) {
			if (step) await evaluate(`(async (i) => (${step}))(${i})`, "--step");
			else await rafs(rafGap);
		}
		const data = await capture();
		const file = `frame-${String(i).padStart(4, "0")}.png`;
		await writeFile(join(outDir, file), Buffer.from(data, "base64"));
		files.push(file);
	}
	if (opts.eval) {
		const result = await evaluate(await script("eval"), "--eval");
		await writeFile(join(outDir, "result.json"), JSON.stringify(result, null, 2) + "\n");
		console.log(JSON.stringify(result));
	}
	await writeFile(join(outDir, "index.html"), sheet(files));
	if (pageErrors && !opts["allow-errors"]) throw new Error(`${pageErrors} wyjątków na stronie (patrz console.log)`);
	console.log(outDir);
	console.log(`${files.length} PNG, WebGPU: ${gpu}`);
} catch (error) {
	log(`[frames] BŁĄD: ${(error as Error).message}`);
	console.log(outDir);
	exitCode = 1;
} finally {
	await writeFile(join(outDir, "console.log"), logLines.join("\n") + "\n");
	socket?.close();
	if (browser.exitCode === null) browser.kill();
	await browser.exited;
	await rm(profile, { recursive: true, force: true });
	if (server) {
		try {
			process.kill(-server.pid, "SIGTERM");
		} catch {}
	}
}
process.exit(exitCode);

function parseArgs(argv: string[]) {
	const opts: Options = {};
	let url: string | undefined;
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "-h" || a === "--help") {
			console.log(HELP);
			process.exit(0);
		}
		if (!a.startsWith("--")) {
			url = a;
			continue;
		}
		const key = a.slice(2);
		if (key === "headed" || key === "allow-errors") opts[key] = true;
		else if (i + 1 < argv.length) opts[key] = argv[++i];
		else fail(`brak wartości dla ${a}`);
	}
	if (!url) {
		console.error(HELP);
		process.exit(2);
	}
	return { url, opts };
}

async function script(key: string) {
	const value = String(opts[key]);
	return value.startsWith("@") ? (await readFile(value.slice(1), "utf8")).trim() : value;
}

async function reachable(target: string) {
	if (!/^https?:/.test(target)) return true;
	return fetch(target).then((r) => r.ok || r.status < 500, () => false);
}

async function waitFor<T>(read: () => Promise<T>, label: string): Promise<T> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const value = await read();
		if (value) return value;
		await Bun.sleep(200);
	}
	throw new Error(`przekroczono czas oczekiwania na ${label}`);
}

function connect(ws: WebSocket, onEvent: (method: string, params: any) => void) {
	let id = 0;
	const pending = new Map<number, { ok: (v: any) => void; ko: (e: Error) => void; method: string }>();
	ws.onmessage = ({ data }) => {
		const msg = JSON.parse(String(data));
		if (msg.method) return onEvent(msg.method, msg.params);
		const p = pending.get(msg.id);
		if (!p) return;
		pending.delete(msg.id);
		if (msg.error) p.ko(new Error(`${p.method}: ${msg.error.message}`));
		else p.ok(msg.result);
	};
	return (method: string, params: object, ms = 30_000) =>
		new Promise<any>((ok, ko) => {
			const command = ++id;
			const timer = setTimeout(() => {
				pending.delete(command);
				ko(new Error(`brak odpowiedzi na ${method}`));
			}, ms);
			pending.set(command, {
				ok: (v) => (clearTimeout(timer), ok(v)),
				ko: (e) => (clearTimeout(timer), ko(e)),
				method,
			});
			ws.send(JSON.stringify({ id: command, method, params }));
		});
}

function fail(message: string): never {
	console.error(message);
	process.exit(2);
}

function sheet(files: string[]) {
	return `<!doctype html><html lang="pl"><meta charset="utf-8"><title>frames · ${url}</title>
<style>body{margin:1rem;background:#101420;color:#e8ecf4;font:14px system-ui}a{color:#9dcdff}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:1rem}
figure{margin:0;background:#202841}img{display:block;width:100%}figcaption{padding:.4rem}</style>
<h1>${url}</h1><p><a href="console.log">console.log</a></p><main>
${files.map((f, i) => `<figure><a href="${f}"><img loading="lazy" src="${f}" alt="klatka ${i}"></a><figcaption>#${i}</figcaption></figure>`).join("\n")}
</main></html>`;
}
