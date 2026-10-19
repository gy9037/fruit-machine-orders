// 最小 1280×800 占位页面。完整界面在 T6 按 docs/plan/03-ui-ux.md 实现。

import type { BootResult } from '../app/bootstrap';

export function render(root: HTMLElement, result: BootResult): void {
  root.replaceChildren();
  const stage = document.createElement('main');
  stage.className = 'stage';
  stage.dataset.testid = 'stage';

  const title = document.createElement('h1');
  title.textContent = 'M1 工程骨架';
  const subtitle = document.createElement('p');
  subtitle.className = 'subtitle';
  subtitle.textContent = '尚无游戏逻辑';
  stage.append(title, subtitle);

  const status = document.createElement('p');
  status.className = 'status';
  if (result.ok) {
    const sample = result.config.isSample ? '（样例配置）' : '';
    status.textContent = `配置 ${result.config.key}${sample} 校验通过`;
  } else {
    status.classList.add('error');
    status.textContent = `配置校验失败，游戏未启动：${result.errors.join('；')}`;
  }
  stage.append(status);
  root.append(stage);
}
