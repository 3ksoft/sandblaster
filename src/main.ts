import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
// @ts-ignore
import './styles.css'
import ui from '@nuxt/ui/vue-plugin'
import { useColorMode } from '@vueuse/core'

const colorMode = useColorMode()

colorMode.store.value = 'light'
const app = createApp(App)

app.use(createPinia())
app.use(router)
app.use(ui)

app.mount('#app')
