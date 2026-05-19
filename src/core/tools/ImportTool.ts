import { Tool } from './Tool';
import { importMesh, importMeshFromImageData } from '../Import';
import type { Vec2 } from '../types';
import type { Schema } from './Schema';
import { MATERIAL_NAMES, type MaterialName } from '../materials';
import { circleBitmap, rectBitmap, lShapeBitmap, ringBitmap, tShapeBitmap } from '../../test/bitmap';

export const PROCEDURAL_SHAPES = ['circle', 'rect', 'lshape', 'ring', 'tshape'] as const;
export type ProceduralShape = typeof PROCEDURAL_SHAPES[number];

function getBitmap(shape: ProceduralShape): ImageData {
    switch (shape) {
        case 'circle': return circleBitmap(128, 128);
        case 'rect':   return rectBitmap(128, 96);
        case 'lshape': return lShapeBitmap(128, 128);
        case 'ring':   return ringBitmap(128, 128);
        case 'tshape': return tShapeBitmap(128, 128);
    }
}

// Suffixes used by asset pipeline filenames; same list as the importer.
const KNOWN_MATERIALS = ['metal', 'plastic', 'glass', 'wood', 'rubber', 'food', 'flesh'];

export class ImportTool extends Tool {
    assetName: string | null = null;
    previewUrl: string | null = null;
    rotation = 0;
    scale = 1.0;
    private baseWidth = 1.0;
    private baseHeight = 1.0;
    private isImporting = false;
    private proceduralShape: ProceduralShape | null = null;

    constructor(engine: any) {
        super(engine);
        this.options = { material: 'plastic' as MaterialName };
    }

    override toolOptions(): Schema {
        return {
            material: { label: 'Material', type: 'enum', options: [...MATERIAL_NAMES], default: 'plastic' },
        };
    }

    setAsset(name: string) {
        this.assetName = name;
        this.rotation = 0;
        this.scale = 1.0;
        
        const dotIdx = name.lastIndexOf('.');
        const ext = dotIdx !== -1 ? name.slice(dotIdx) : '';
        const nameOnly = dotIdx !== -1 ? name.slice(0, dotIdx) : name;
        const parts = nameOnly.split('_');
        const lastPart = parts[parts.length - 1];
        
        let baseNameOnly = nameOnly;
        if (parts.length > 1 && lastPart && KNOWN_MATERIALS.includes(lastPart)) {
            baseNameOnly = parts.slice(0, -1).join('_');
        }
        
        this.previewUrl = `/api/assets/image?name=${baseNameOnly + ext}`;
        
        const img = new Image();
        img.onload = () => {
            this.baseWidth = img.width / 100;
            this.baseHeight = img.height / 100;
        };
        img.src = this.previewUrl;

        this.engine.placement = {
            type: 'move',
            shape: 'mesh'
        };
    }

    setProcedural(shape: ProceduralShape) {
        this.assetName = null;
        this.proceduralShape = shape;
        this.rotation = 0;
        this.scale = 1.0;
        const bitmap = getBitmap(shape);
        this.baseWidth = bitmap.width / 100;
        this.baseHeight = bitmap.height / 100;
        const oc = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = oc.getContext('2d')!;
        ctx.putImageData(bitmap, 0, 0);
        oc.convertToBlob({ type: 'image/png' }).then(blob => {
            if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
            this.previewUrl = URL.createObjectURL(blob);
        });

        this.engine.tool = 'import';
        this.engine.placement = { type: 'move', shape: 'mesh' };
    }

    override deactivate() {
        this.engine.placement = null;
        this.assetName = null;
        this.proceduralShape = null;
        if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
        this.previewUrl = null;
        this.isImporting = false;
    }

    override onWheel(e: WheelEvent) {
        if ((!this.assetName && !this.proceduralShape) || this.isImporting) return;

        if (e.shiftKey) {
            e.preventDefault();
            this.rotation += e.deltaY > 0 ? -0.1 : 0.1;
        } else if (e.ctrlKey) {
            e.preventDefault();
            this.scale = Math.max(0.1, this.scale + (e.deltaY > 0 ? -0.05 : 0.05));
        }
    }

    override async onMouseDown(e: MouseEvent, pos: Vec2) {
        if (e.button !== 0 || this.isImporting) { if (e.button === 2) this.engine.tool = 'manipulate'; return; }

        this.isImporting = true;
        try {
            if (this.proceduralShape) {
                const bitmap = getBitmap(this.proceduralShape);
                await importMeshFromImageData(this.engine as any, bitmap, this.proceduralShape, pos, this.rotation, this.scale, this.options.material as MaterialName);
            } else if (this.assetName) {
                await importMesh(this.engine as any, this.assetName, pos, this.rotation, this.scale, this.options.material as MaterialName);
            }
        } finally {
            this.isImporting = false;
        }
    }

    override onUpdate() {
        this.clearRenderables();
        if (this.previewUrl && this.engine.mouse) {
            this.addRenderable({
                pos: { ...this.engine.mouse },
                rotation: this.rotation,
                // Scale preview to match pixel-based world units (divided by 2 because renderer expects half-extents)
                scale: { 
                    x: (this.baseWidth * this.scale) / 2, 
                    y: (this.baseHeight * this.scale) / 2 
                },
                textureUrl: this.previewUrl,
                opacity: this.isImporting ? 0.2 : 0.6,
                tint: "rgba(255, 255, 255, 1.0)"
            });
        }
    }
}