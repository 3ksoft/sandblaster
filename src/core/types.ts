import { type } from "arktype";

export const Game = type.module({
    Id: { id: "string" },
    Name: { name: "string" },
    Tags: { tags: "string[]" },
    Vec2: { x: "number", y: "number" },

    // Traits
    Position: { pos: "Vec2" },
    Mass: { mass: "number" },
    Friction: { friction: "number" },
    Radius: { radius: "number" },
    HalfSize: { halfSize: "Vec2" },
    Color: { color: "string" },
    Scale: { scale: "Vec2" },
    Rotation: { rotation: "number" },
    Transform: "Position & Scale & Rotation",
    Appearance: { appearance: "number" },
    DirtyFlag: { isDirty: "boolean" },
    Flags: { flags: "number" },
    Group: { group: "number" },

    // Geometry & Colliders
    FluidType: "'water' | 'sand' | 'jello' | 'oil'",
    SdfCircle: { "...": "Transform & Radius", shape: "'circle'" },
    SdfBox: { "...": "Transform & HalfSize", shape: "'box'" },
    SdfInvertedBox: { "...": "Transform & HalfSize", shape: "'inverted_box'" },
    SdfRoundedBox: { "...": "Transform & HalfSize & Radius", shape: "'rounded_box'" },
    Sdf: "SdfCircle | SdfBox | SdfInvertedBox | SdfRoundedBox",
    Collider: { collider: "Sdf" },

    // Physics Logic
    Particle: { physicsParticle: { index: "number" } },

    Constraint: {
        type: "number",
        targetA: "string", // Entity ID
        targetB: "string | Vec2", // Entity ID or static point
        "targetC?": "string",
        restValue: "number",
        compliance: "number",
        index: "number",
        "color?": "number",
        "isSynced?": "boolean",
        "isDirty?": "boolean",
        "unbreakable?": "boolean",
        "durability?": "number"
    },

    RopeAnchor: { target: "string | Vec2", offset: "Vec2" },
    Rope: {
        headAnchor: "RopeAnchor",
        tailAnchor: "RopeAnchor",
        segments: "string[]", // List of Entity IDs
        segmentLength: "number",
        compliance: "number"
    },

    // Special Systems
    Smoke: {
        density: "number",
        radius: "number",
        color: "Vec2", // RGB as Vec2 (x=r, y=g) is a bit limited, maybe define Vec3 later, but sticking to Vec2/Float for now
        mode: "'emitter' | 'absorber'"
    },

    Fluid: {
        radius: "number",
        rate: "number",
        type_mat: "number",
        color: "number",
        mass: "number",
        bulk: "number",
        gamma: "number",
        mode: "'emitter' | 'absorber'"
    },

    Mesh: {
        vertices: "number[]",
        indices: "number[]",
        uvs: "number[]",
        "textureUrl?": "string",
        particleIndices: "number[]",
        constraintIndices: "number[]"
    },
    EditorUI: { editor_ui: { visible: "boolean" } }
});

// Traits extraction for Entity composition
const {
    Id, Name, Tags, Transform, Mass, Friction, 
    Appearance, Flags, Group, DirtyFlag, 
    Collider, Particle, EditorUI
} = Game;

// The Main Entity Type (all components are optional via partial)
export const Entity = Id.and(Name)
    .and(Tags)
    .and(Transform)
    .and(Mass)
    .and(Friction)
    .and(Appearance)
    .and(Flags)
    .and(Group)
    .and(DirtyFlag)
    .and(Collider)
    .and(Particle)
    .and({ physicsConstraint: Game.Constraint })
    .and({ physicsRope: Game.Rope })
    .and({ smokeGenerator: Game.Smoke })
    .and({ fluidEmitter: Game.Fluid })
    .and({ mesh: Game.Mesh })
    .and(EditorUI)
    .partial();

export type Entity = typeof Entity.infer;
export type Vec2 = typeof Game.Vec2.infer;
export type Sdf = typeof Game.Sdf.infer;

export const Renderable = type({
    "id?": "string",
    "pos?": Game.Vec2,
    "scale?": Game.Vec2,
    "rotation?": "number",
    "appearance?": "number",
    "collider?": Game.Sdf,
    "mesh?": Game.Mesh,
    "frame?": { x: "number", y: "number", w: "number", h: "number" },
    "textureUrl?": "string",
    "opacity?": "number",
    "tint?": "string",
    "smokeGenerator?": Game.Smoke
});
export type Renderable = typeof Renderable.infer;

