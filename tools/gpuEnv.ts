/**
 * Environment for a child process that gets a WebGPU adapter from Dawn (npm `webgpu`), without a browser.
 *
 * Dawn dlopens libvulkan and only looks at LD_LIBRARY_PATH as it was when the process started, so
 * this cannot be fixed from inside the process. NixOS has no libvulkan.so.1 in any profile, only
 * the driver ICDs: without `nix develop` the loader is built from nixpkgs (no download, ~2 s once).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const DRIVER_LIB = "/run/opengl-driver/lib";
const NVIDIA_ICD = "/run/opengl-driver/share/vulkan/icd.d/nvidia_icd.json";
const CACHE_FILE = path.resolve(import.meta.dir, "../node_modules/.cache/sandblaster-gpu/vulkan-loader");

const hasLoader = (dir: string): boolean => existsSync(path.join(dir, "libvulkan.so.1"));

function nixVulkanLoader(): string | undefined {
	if (existsSync(CACHE_FILE)) {
		const cached = readFileSync(CACHE_FILE, "utf8").trim();
		if (hasLoader(cached)) return cached;
	}
	if (!Bun.which("nix")) return undefined;
	const built = Bun.spawnSync(["nix", "build", "--no-link", "--print-out-paths", "nixpkgs#vulkan-loader"]);
	const lib = path.join(built.stdout.toString().trim(), "lib");
	if (built.exitCode !== 0 || !hasLoader(lib)) return undefined;
	mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
	writeFileSync(CACHE_FILE, lib);
	return lib;
}

export function gpuEnv(): Record<string, string | undefined> {
	const env: Record<string, string | undefined> = { ...process.env };
	if (process.platform !== "linux") return env;
	const dirs = (env.LD_LIBRARY_PATH ?? "").split(":").filter(Boolean);
	if (existsSync("/etc/NIXOS") && !dirs.some(hasLoader)) {
		const lib = nixVulkanLoader();
		if (lib) dirs.push(lib);
		else console.warn("[gpu] libvulkan.so.1 not found; run under `nix develop` or set LD_LIBRARY_PATH");
	}
	// The NVIDIA ICD names its driver by file name only, so that directory has to be on the path too.
	if (existsSync(DRIVER_LIB) && !dirs.includes(DRIVER_LIB)) dirs.unshift(DRIVER_LIB);
	if (dirs.length > 0) env.LD_LIBRARY_PATH = dirs.join(":");
	// Otherwise the loader also offers llvmpipe and the other Mesa drivers.
	if (!env.VK_ICD_FILENAMES && !env.VK_DRIVER_FILES && existsSync(NVIDIA_ICD)) env.VK_DRIVER_FILES = NVIDIA_ICD;
	return env;
}
