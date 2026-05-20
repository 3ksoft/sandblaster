/// <reference types="vite/client" />

declare module "*.vue" {
    import type { DefineComponent } from "vue";
    const component: DefineComponent<{}, {}, any>;
    export default component;
}

declare module "earcut" {
    function earcut(vertices: number[], holes?: number[], dimensions?: number): number[];
    export default earcut;
}
