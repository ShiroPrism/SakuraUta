import { createApp } from 'vue';
import './styles/globals.css';
import App from './App.vue';
import { i18n } from './i18n/index.js';
import { router } from './router.js';

interface HmrApp {
  unmount: () => void;
  /** Vue app 的内部根实例；卸载后为 null。仅用于开发态重复挂载兜底。 */
  _instance?: unknown;
}

const container = document.querySelector('#app');
const existingApp = (container as (HTMLElement & { __vue_app__?: HmrApp }) | null)?.__vue_app__;
if (existingApp) {
  if (existingApp._instance) {
    existingApp.unmount();
  }
  // 旧 app 已卸载但 DOM 仍残留（或卸载未清理干净）时，入口层兜底清空。
  if (container && container.childElementCount > 0) {
    container.replaceChildren();
  }
}

const app = createApp(App);
app.use(i18n);
app.use(router);
app.mount(container ?? '#app');

let hmrUnmounted = false;
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    if (hmrUnmounted) {
      return;
    }
    hmrUnmounted = true;
    app.unmount();
  });
}
