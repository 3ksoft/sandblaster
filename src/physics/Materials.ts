import {
	SIZEOF_MpmMaterial,
	serializeMpmMaterial,
	type MpmMaterial,
} from "./Codec";

// Indeksy materiałów = wartości MpmParticle.type_mat. MUSI być spójne z założeniami
// shaderów (mpm.wgsl odróżnia fluid vs solid przez pt.type_mat <= 3u).
export const MATERIAL_TYPE = {
	water:   0,
	oil:     1,
	methane: 2,
	fire:    3,
	// 4+ to ciała stałe (XPBD-MPM hybrid); na razie jeden slot.
	solid:   4,
} as const;
export type MaterialKind = keyof typeof MATERIAL_TYPE;

// Discriminated union — każdy materiał deklaruje WYŁĄCZNIE pola które ma sens.
// Pola brakujące w danym wariancie zostają w GPU jako wartość neutralna (no-op).
export type Material =
	| {
		kind: "water";
		bulkModulus: number;   // ~800
		gamma: number;         // ~7
	}
	| {
		kind: "oil";
		bulkModulus: number;
		gamma: number;
		compressionBuoyancyCoeff: number;  // ~150
	}
	| {
		kind: "methane";
		bulkModulus: number;
		gamma: number;
		buoyancy: number;      // ~15
	}
	| {
		kind: "fire";
		bulkModulus: number;
		gamma: number;
		buoyancy: number;      // ~38
		flameExpansion: number;      // ~180 (dodatek ciśnienia)
		flameBurnout: number;        // ~0.08 (próg objętości na dym)
		volumeExpansionRate: number; // ~0.001 (rozrost na klatkę)
		massLossRate: number;        // ~0.02 (utrata masy w dymie)
		smokeColor: number;          // 0x555555 (kolor po wypaleniu)
	}
	| {
		kind: "solid";
		// Solid uses F-tensor elasticity, nie ciśnienie. Pola fluid są zerowe.
	};

// Adapter: DU → flat MpmMaterial. Brakujące pola = wartość no-op.
//   • bulkModulus/gamma: 0 dla solid (i tak nieużywane w jego pasie)
//   • negativePressureScale: 0.01 dla cieczy (tłumi sztuczną kohezję),
//                            1.0 dla gazu/ognia (brak tłumienia)
//   • pressureMultMax: 5 dla cieczy, 30 dla gazu/ognia
//   • flameBurnout = 1e9 → blok cycle-of-life nigdy nie wchodzi dla nie-ognia
//   • smokeColor dla nie-ognia: nieużywany (warunek nie wchodzi), 0
export function pack(m: Material): MpmMaterial {
	switch (m.kind) {
		case "water":
			return {
				bulkModulus: m.bulkModulus,
				gamma: m.gamma,
				negativePressureScale: 0.01,
				pressureMultMax: 5,
				buoyancy: 0,
				compressionBuoyancyCoeff: 0,
				flameExpansion: 0,
				flameBurnout: 1e9,
				volumeExpansionRate: 0,
				massLossRate: 0,
				smokeColor: 0,
			};
		case "oil":
			return {
				bulkModulus: m.bulkModulus,
				gamma: m.gamma,
				negativePressureScale: 0.01,
				pressureMultMax: 5,
				buoyancy: 0,
				compressionBuoyancyCoeff: m.compressionBuoyancyCoeff,
				flameExpansion: 0,
				flameBurnout: 1e9,
				volumeExpansionRate: 0,
				massLossRate: 0,
				smokeColor: 0,
			};
		case "methane":
			return {
				bulkModulus: m.bulkModulus,
				gamma: m.gamma,
				negativePressureScale: 1,
				pressureMultMax: 30,
				buoyancy: m.buoyancy,
				compressionBuoyancyCoeff: 0,
				flameExpansion: 0,
				flameBurnout: 1e9,
				volumeExpansionRate: 0,
				massLossRate: 0,
				smokeColor: 0,
			};
		case "fire":
			return {
				bulkModulus: m.bulkModulus,
				gamma: m.gamma,
				negativePressureScale: 1,
				pressureMultMax: 30,
				buoyancy: m.buoyancy,
				compressionBuoyancyCoeff: 0,
				flameExpansion: m.flameExpansion,
				flameBurnout: m.flameBurnout,
				volumeExpansionRate: m.volumeExpansionRate,
				massLossRate: m.massLossRate,
				smokeColor: m.smokeColor,
			};
		case "solid":
			return {
				bulkModulus: 0,
				gamma: 0,
				negativePressureScale: 1,
				pressureMultMax: 1,
				buoyancy: 0,
				compressionBuoyancyCoeff: 0,
				flameExpansion: 0,
				flameBurnout: 1e9,
				volumeExpansionRate: 0,
				massLossRate: 0,
				smokeColor: 0,
			};
	}
}

// Domyślna tabela — wartości z v1 (PhysicsUtils.spawnFluid + params slidery).
export const DEFAULT_MATERIALS: Record<MaterialKind, Material> = {
	water:   { kind: "water",   bulkModulus: 800, gamma: 7 },
	oil:     { kind: "oil",     bulkModulus: 800, gamma: 7, compressionBuoyancyCoeff: 150 },
	methane: { kind: "methane", bulkModulus: 800, gamma: 7, buoyancy: 15 },
	fire:    {
		kind: "fire",
		bulkModulus: 800, gamma: 7,
		buoyancy: 38,
		flameExpansion: 180,
		flameBurnout: 0.08,
		volumeExpansionRate: 0.001,
		massLossRate: 0.02,
		smokeColor: 0x555555,
	},
	solid:   { kind: "solid" },
};

// MAX wynika z u5 w ParticleFlags.material_type (32 typy). Tabela mpm.wgsl
// indeksuje przez MpmParticle.type_mat (u32) bez clampa — CPU MUSI utrzymać <32.
export const MAX_MATERIALS = 32;

/**
 * Buduje surowy bufor dla `materials` binding (32 × SIZEOF_MpmMaterial = 1408B).
 * Sloty nieprzypisane do nazwanego materiału dostają wartość no-op (solid-default),
 * żeby nieoczekiwany type_mat nie wybuchł GPU side.
 */
export function buildMaterialsBuffer(
	table: Record<MaterialKind, Material> = DEFAULT_MATERIALS,
): ArrayBuffer {
	const buf = new ArrayBuffer(MAX_MATERIALS * SIZEOF_MpmMaterial);
	const view = new DataView(buf);
	const fallback = pack({ kind: "solid" });
	for (let i = 0; i < MAX_MATERIALS; i++) {
		serializeMpmMaterial(fallback, view, i * SIZEOF_MpmMaterial);
	}
	for (const [kind, mat] of Object.entries(table) as [MaterialKind, Material][]) {
		const idx = MATERIAL_TYPE[kind];
		serializeMpmMaterial(pack(mat), view, idx * SIZEOF_MpmMaterial);
	}
	return buf;
}
