import type { EditorEngine } from '../EditorEngine';
import { reactive } from 'vue';
import type { Schema } from './Schema';
import type { Renderable } from '../types';

export abstract class Tool {
    options: Record<string, any> = reactive({});
    renderables: Renderable[] = [];

    constructor(protected engine: EditorEngine) {}
    
    addRenderable(r: Renderable) {
        this.renderables.push(r);
    }

    clearRenderables() {
        this.renderables = [];
    }

    activate() {}
    
deactivate() {
        this.clearRenderables();
    }

    onMouseDown(e: MouseEvent, pos: any) {}
    onMouseMove(e: MouseEvent, pos: any) {}
    onMouseUp() {}
    onUpdate() {}
    onWheel(e: WheelEvent) {}
    onContextMenu(e: MouseEvent) {}
    onKeyDown(e: KeyboardEvent) {}
    onKeyUp(e: KeyboardEvent) {}
    toolOptions(): Schema { return {} }
}