import { scope } from "arktype";
import { binary, wgsl } from "@schema-pop/schema";

export const $ = scope({
	...binary.import(),
	...wgsl.import(),

	// --- ZUNIFIKOWANY TEREN I CZĄSTKI XPBD ---
	UnifiedParticle: {
		pos: "vec2f",
		prevPos: "vec2f",
		mass: "f32",
		friction: "f32",
		radius: "f32",
		object_data: "u32",
		temperature: "f32", // Temperatura danej cząstki terenu/podpory
		moisture: "f32",    // Wilgotność skały (przepływy/nasiąkanie)
		salinity: "f32",    // Zawartość soli (rozpuszczanie pod wpływem wody)
		hardness: "f32",    // Wytrzymałość mechaniczna (ciśnienie pękania więzów)
	},

	UnifiedConstraint: {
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

	UnifiedObstacle: {
		pos: "vec2f",
		rotation: "f32",
		object_data: "u32",
		params: "vec4f",
	},

	// --- ZUNIFIKOWANA FIZYKA PŁYNÓW MPM (Woda, Ropa, Błoto) ---
	UnifiedMpmParticle: {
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
		bulkModulus: "f32",
		gamma: "f32",
		temperature: "f32", // Stan termiczny płynu
		salinity: "f32",    // Zasolenie roztworu (ługowanie soli kamiennej)
	},

	// --- ZUNIFIKOWANA SIATKA EULERIANA (64 bajty, Std430) ---
	// Łączy symulację makro-wody (MAC Grid), gazów i pełnej termodynamiki w jednej komórce
	GridCell: {
		solid: "f32",          // 1.0 = pusta przestrzeń (powietrze/płyn), 0.0 = lita skała
		temperature: "f32",    // Wspólna temperatura komórki (termodynamika)
		// Faza ciekła (Woda / MAC):
		water_density: "f32",  
		water_pressure: "f32", 
		water_u: "f32",        
		water_v: "f32",        
		// Faza gazowa (Aerodynamika):
		gas_density: "f32",    
		gas_pressure: "f32",   
		gas_u: "f32",          
		gas_v: "f32",          
		// Stężenia substancji gazowych (Wielogatunkowość):
		o2: "f32",             // Tlen
		ch4: "f32",            // Metan
		co2: "f32",            // Dwutlenek węgla / dym
		h2o_gas: "f32",        // Para wodna / wilgotność powietrza
		div: "f32",            // Roboczy bufor dywergencji (solver Poissona)
		_pad: "f32",           // Dopełnienie struktury do 64B (wyrównanie std430)
	},

	// --- REJESTR ZAPYTAŃ (SDF / Raycast) ---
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

	// --- PARAMETRY GLOBALNE SYMULACJI (Termodynamika + Solver) ---
	UnifiedSimulationParams: {
		dt: "f32",
		substeps: "u32",
		gravity: "vec2f",
		worldBounds: "vec4f",
		collisionIterations: "u32",
		numObstacles: "u32",
		isPaused: "u32",
		phase: "u32",
		numCommands: "u32",
		domainOffset: "vec2f",
		numQueries: "u32",
		mpm_dx: "f32",
		mpm_invDx: "f32",
		mpm_gridRes: "u32",
		mpm_numParticles: "u32",
		eraseActive: "u32",
		eraseRadiusSq: "f32",
		erasePos: "vec2f",
		mpm_damping: "f32",
		numConstraints: "u32",
		globalDamping: "f32",
		enableParticleCollisions: "u32",
		enableEdgeCollisions: "u32",
		// Termodynamika i Chemia:
		ambientTemp: "f32",     // Temperatura bazowa otoczenia (np. 293.15 K)
		ignitionTemp: "f32",    // Temperatura zapłonu metanu (np. 853.15 K)
		reactionRate: "f32",    // Współczynnik szybkości spalania
		heatRelease: "f32",     // Energia wydzielana przy spalaniu
		evaporationRate: "f32", // Szybkość parowania wody pod wpływem ciepła
		condensationRate: "f32",// Szybkość skraplania pary wodnej
		// Solver wody (MAC na GridCell):
		waterDensityDissipation: "f32", // 1.0 = brak parowania numerycznego
		waterVelocityDissipation: "f32",
		waterThreshold: "f32",          // próg free-surface (woda vs powietrze dla solvera)
		waterRenderThreshold: "f32",    // próg rysowania (odsprzężony od symulacji)
		waterVaporThreshold: "f32",     // poniżej tego ciecz → para
		waterBrushStrength: "f32",
		waterBrushPos: "vec2f",
		waterBrushRadius: "f32",
		waterBrushActive: "u32",
	},
});

export const gpu_unified = $.export();
