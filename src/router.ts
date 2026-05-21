import { createRouter, createWebHistory } from 'vue-router'
import EditorView from '@/gui/views/EditorView.vue'
import GalleryView from '@/gui/views/GalleryView.vue'
// import TestView from '@/gui/views/TestView.vue'

export const router = createRouter({
    history: createWebHistory(),
    routes: [
        {
            path: '/editor/:name*',
            component: EditorView,
            props: (route) => ({ initialLevelName: Array.isArray(route.params.name) ? route.params.name.join('/') : (route.params.name || '') })
        },
        {
            path: '/gallery',
            component: GalleryView
        },
        // {
        //     path: '/test',
        //     component: TestView
        // },
        {
            path: '/',
            component: EditorView,
            props: { initialLevelName: '' }
        },
        // Catch-all to root or editor
        {
            path: '/:pathMatch(.*)*',
            redirect: '/'
        }
    ]
})
