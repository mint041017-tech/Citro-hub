import { initCitroCloud } from './citro-cloud.js';
import { XmasTree } from './ui/xmas-tree.js';

globalThis.__citroCloudTree = !new URLSearchParams(location.search).has('local');
initCitroCloud();

// 设置菜单里点了哪一项，菜单就收起来
document.addEventListener('click', (event) => {
  const item = event.target instanceof Element && event.target.closest('#xmas-settings [data-action]');
  if (item) item.closest('[popover]').hidePopover();
});

customElements.define('xmas-tree', XmasTree);
