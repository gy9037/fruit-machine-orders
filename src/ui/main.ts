// 入口：校验配置 → 启动浏览器会话（单写者锁、双槽存档、计时循环）→ 挂载界面。
import { startBrowserGame } from '../app/browser';
import { boot } from '../app/bootstrap';
import { freshResetTarget, isAppStorageKey } from '../app/fresh';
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
import './gift.css';
import './purchase.css';
import './fruit-plate.css';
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

/**
 * #141 R8 测试入口：`?fresh=1` 清掉本 origin 的 fmo:* 键（存档、UI 偏好、引导、音乐进度）后重载到干净地址。
 * localStorage 按 origin（含端口）隔离，因此只影响当前预览端口，不会碰 18765 旧档；最终验收用干净 origin 18772。
 */
function freshReset(): boolean {
  const target = freshResetTarget(location.href);
  if (target === null) return false;
  try {
    for (const key of Object.keys(localStorage)) {
      if (isAppStorageKey(key)) localStorage.removeItem(key);
    }
  } catch {
    // 存储不可用时照常进入游戏（会话会进入只读/恢复路径），不把清档失败当成启动失败。
  }
  location.replace(target);
  return true;
}

if (!freshReset() && root !== null) {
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
