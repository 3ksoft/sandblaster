export type ToolMode = 'manipulate' | 'terrain_brush' | 'water_brush' | 'gas_brush' | 'import';

export type PlacementState = {
    type: 'select' | 'move' | 'dynamic';
    shape?: string;
} | null;
