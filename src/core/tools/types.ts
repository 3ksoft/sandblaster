export type ToolMode = 'manipulate' | 'rope' | 'obstacle' | 'particle' | 'cut_link' | 'edit_obj' | 'joint' | 'import' | 'fluid' | 'smoke' | 'terrain_brush';

export type PlacementState = {
    
    type: 'obstacle' | 'dynamic' | 'joint' | 'smoke' | 'fluid'| 'spawn_point' | 'select' | 'move'
    shape?: 'circle' | 'box' | 'rounded_box' | 'capsule' | 'vesica' | 'mesh' | 'inverted_box'
    subtype?: 'anchor' | 'distance' | 'inequality' | 'angular' | 'area' | 'water' | 'oil'
} | null;