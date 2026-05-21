import { scope, binary, wgsl, Binding } from "@schema-pop/schema";

const _bin = binary.import() as Record<string, any>;
const _wgl = wgsl.import() as Record<string, any>;
const t = (name: string) => _bin[`#${name}`] ?? _wgl[`#${name}`];

const cs = (typeName: string, def: number, min: number, max: number, step: number, cat: string, label: string) =>
	t(typeName).configure({ default: def, min, max, step, category: cat, description: label });

const cc = (typeName: string, def: number, min: number, max: number, cat: string, label: string) =>
	t(typeName).configure({ default: def, min, max, category: cat, description: label });

const cb = (def: boolean, cat: string, label: string) =>
	t("bool").configure({ default: def, category: cat, description: label });

// GPU atomic scalar (WGSL atomic<u32>/atomic<i32>). CPU layout is unchanged.
const ca = (typeName: string) => t(typeName).configure({ atomic: true });

const util = scope({
	...binary.export(),
	...wgsl.export(),
	Binding:Binding,
})

export const $ = scope({
	...util.import(),
	MpmGridNode: {
		mass_liquid: ca("u32"),
		velX_liquid: ca("u32"),
		velY_liquid: ca("u32"),
		mass_gas: ca("u32"),
		velX_gas: ca("u32"),
		velY_gas: ca("u32"),
	},

	Particle: {
		pos: "vec2f",
		prevPos: "vec2f",
		mass: "f32",
		friction: "f32",
		radius: "f32",
		flags: "ParticleFlags",
	},

	ParticleFlags: {
		selected: "u1",
		isAlwaysSimulated: "u1",
		isStatic: "u1",
		material_type: "u5",
	},

	Constraint: {
		idxA: "i32",
		idxB: "i32",
		idxC: "i32",
		cType_color: "u32",
		restValue: "f32",
		compliance: "f32",
		extra: "vec2f",
		lambda: "f32",
		breakThreshold: "f32",
	},

	Obstacle: {
		pos: "vec2f",
		rotation: "f32",
		object_data: "u32",
		params: "vec4f",
	},

	MpmParticle: {
		pos: "vec2f",
		vel: "vec2f",
		C0: "vec2f",
		C1: "vec2f",
		F0: "vec2f",
		F1: "vec2f",
		mass: "f32",
		volume: "f32",
		type_mat: "u32",
		J: "f32",
		color: "u32",
	},

	// Per-material właściwości — indeksowane przez MpmParticle.type_mat.
	// Pola, których dany materiał "nie ma", przyjmują wartość neutralną
	// (np. buoyancy=0 dla wody, flameBurnout=1e9 dla nie-ognia), więc shader
	// może aplikować je bezwarunkowo — koniec `if (pt.type_mat == X)` w mpm.wgsl.
	MpmMaterial: {
		bulkModulus:              "f32",  // sztywność/ściśliwość (woda: 800)
		gamma:                    "f32",  // wykładnik ciśnienia (woda: 7)
		negativePressureScale:    "f32",  // tłumienie ujemnego ciśnienia (ciecz: 0.01, gaz/ogień: 1.0)
		pressureMultMax:          "f32",  // max mnożnik clampu ciśnienia (ciecz: 5, gaz/ogień: 30)
		buoyancy:                 "f32",  // stała siła wyporu (woda: 0, gaz: 15, ogień: 38)
		compressionBuoyancyCoeff: "f32",  // wypór wynikający ze ściśnięcia (ropa: 150, inne: 0)
		flameExpansion:           "f32",  // dodatek do ciśnienia (ogień: 180, inne: 0)
		flameBurnout:             "f32",  // próg objętości dymu (ogień: 0.08, inne: 1e9)
		volumeExpansionRate:      "f32",  // rozrost objętości na klatkę (ogień: 0.001, inne: 0)
		massLossRate:             "f32",  // utrata masy po wypaleniu (ogień: 0.02, inne: 0)
		smokeColor:               "u32",  // kolor po wypaleniu (ogień: 0x555555)
	},

	Query: {
		qType: "u32",
		mask: "u32",
		origin: "vec2f",
		dir_or_radius: "vec2f",
		maxDist: "f32",
	},

	QueryResult: {
		count: "u32",
		hitType: "u32",
		hitIdx: "i32",
		distance: "f32",
		hitPos: "vec2f",
		hitNormal: "vec2f",
		hits: "i32[] == 16",
	},

	// 4 bind groups (max WebGPU). Per-shader storage ≤ 5 (worst case mpm_g2p,
	// coupled_collision, processQueries) — pod limitem maxStorageBuffersPerShaderStage=8.
	PhysicsPipeline: {
		// group 0 — core sim state (hot, każdy shader dotyka 0-2 z tych)
		particles:      "Binding<0, 0, 'storage-write', Particle[]>",
		constraints:    "Binding<0, 1, 'storage-write', Constraint[]>",
		obstacles:      "Binding<0, 2, 'storage-read',  Obstacle[]>",
		params:         "Binding<0, 3, 'uniform',       SimulationParams>",
		materials:      "Binding<0, 4, 'storage-read',  MpmMaterial[]>",

		// group 1 — terrain SDF (4 bindingi)
		terrainMask:    "Binding<1, 0, 'texture-2d',    'unfilterable-float'>",
		terrain_sdf:    "Binding<1, 1, 'storage-write', f32[] == 131072>",
		jfa_seeds:      "Binding<1, 2, 'storage-write', vec2f[] == 131072>",
		jfa_seeds_ping: "Binding<1, 3, 'storage-write', vec2f[] == 131072>",

		// group 2 — MPM + XPBD particle-particle collision
		mpm_particles:  "Binding<2, 0, 'storage-write', MpmParticle[] == 30000>",
		mpm_grid:       "Binding<2, 1, 'storage-write', MpmGridNode[] == 16384>",
		xpbd_forces:    `Binding<2, 2, 'storage-write', i32[] == 114688>`,
		collision_grid: `Binding<2, 3, 'storage-write', i32[] == 4096>`,
		collision_next: "Binding<2, 4, 'storage-write', i32[] == 16384>",
		particles_snap: "Binding<2, 5, 'storage-read',  Particle[] == 16384>",

		// group 3 — queries (sporadyczne, osobny lifecycle: CPU → async readback)
		queries:        "Binding<3, 0, 'storage-read',  Query[]>",
		queryResults:   "Binding<3, 1, 'storage-write', QueryResult[]>",
	},

	SimulationParams: {
		// Fizyka Globalna
		dt:                       cs("f32", 0.016666667, 0.001,  0.1,    0.001,   "physics", "Krok czasowy (dt)"),
		substeps:                 cs("u32", 8,           1,      16,     1,       "physics", "Substepy"),
		gravityY:                 cs("f32", -9.81,       -25.0,  0.0,    0.5,     "physics", "Grawitacja Y"),
		constraintIterations:     cs("u32", 6,           1,      16,     1,       "physics", "Iteracje więzów"),
		collisionIterations:      cs("u32", 4,           1,      8,      1,       "physics", "Iteracje kolizji"),
		globalDamping:            cs("f32", 0.995,       0.9,    1.0,    0.001,   "physics", "XPBD: Tłumienie prędkości"),

		// Parametry MPM grid-global (nie per-material — fizycznie operują na siatce)
		mpmDamping:               cs("f32", 0.99995,     0.95,   1.0,    0.00005, "water",   "MPM: Tłumienie (lepkość)"),
		mpmDrag:                  cs("f32", 250.0,       0.0,    1000.0, 10,      "water",   "MPM: Współczynnik oporu"),
		// Pozostałe parametry cieczy/gazu/ognia (bulkModulus, gamma, buoyancy, flame*) → MpmMaterial.

		// Debug i Wizualizacja
		terrainOpacity:           cc("f32", 0.5,         0,      1,               "debug",   "Przezroczystość terenu"),
		showVelocities:           cb(false,                                        "debug",   "Rysuj wektory prędkości"),
		enableParticleCollisions: cb(false,                                        "debug",   "Kolizje cząstka-cząstka"),
		enableEdgeCollisions:     cb(false,                                        "debug",   "Kolizje cząstka-krawędź"),

		// Parametry wewnętrzne
		isPaused:         "u32",
		phase:            "u32",
		worldBounds:      "vec4f",
		domainOffset:     "vec2f",
		erasePos:         "vec2f",
		gravity:          "vec2f",
		numCommands:      "u32",
		numConstraints:   "u32",
		numObstacles:     "u32",
		numQueries:       "u32",
		eraseActive:      "u32",
		eraseRadiusSq:    "f32",
		mpm_dx:           "f32",
		mpm_invDx:        "f32",
		mpm_gridRes:      "u32",
		mpm_numParticles: "u32",
		sdfResolutionX:   "u32",
		sdfResolutionY:   "u32",
		sdfDirty:         "u32",
		jfaStep:          "u32",  // licznik kroku JFA (v1 nadużywał params.pad)
	},
});

export const gpu = $.export();
