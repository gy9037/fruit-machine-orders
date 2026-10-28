// 入口：校验配置 → 启动浏览器会话（单写者锁、双槽存档、计时循环）→ 挂载界面。
import { startBrowserGame } from '../app/browser';
import { boot } from '../app/bootstrap';
import { browserPrefs } from '../app/prefs';
import { App } from './app';
import { openingCandidate } from './opening-candidate';
import { render } from './render';
import './style.css';
import './scene.css';
import './machine.css';
import './ledger.css';
import './workshop.css';
import './item-visual.css';
import './visit.css';
import './phone.css';
import './prologue.css';
import './system.css';
import './viewport.css';
import './page-art.css';
import './stage.css';
import './guide.css';
import './shop.css';
import './music.css';
import './hud.css';

const root = document.getElementById('app');
if (root) {
  const result = boot();
  if (!result.ok) {
    render(root, result);
  } else {
    root.innerHTML = '<p class="boot">正在加载进度…</p>';
    void startBrowserGame(result.config, result.legacyConfigs).then((game) => {
      const manifest = import.meta.env.VITE_OPENING_CANDIDATE === '1' ? openingCandidate() : null;
      const app = new App({ root, game, config: result.config, prefs: browserPrefs(), ...(manifest ? { audio: { manifest } } : {}) });
      import.meta.hot?.dispose(() => { app.dispose(); game.close(); });
    });
  }
}
