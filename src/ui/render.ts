// T0／T5 占位页面：现只在配置校验失败时由 main.ts 使用（游戏不启动）；完整界面见 app.ts。

import { playerDiagnostic } from './format';
import type { BootResult } from '../app/bootstrap';
import type { GameStatus } from '../app/game';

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
    status.textContent = `随包配置${sample} 校验通过`;
  } else {
    status.classList.add('error');
    status.textContent = '配置校验失败，游戏未启动。请保留本地资源并联系协作方检查配置。';
  }
  stage.append(status);
  root.append(stage);
}

const MODE_TEXT: Record<GameStatus['mode'], string> = {
  starting: '启动中',
  writer: '存档：本页可写',
  readonly: '存档：只读副本',
  'save-failed': '存档：保存失败，已暂停经营操作',
  verify: '存档：保存结果待核对',
  recovery: '存档：两个槽都无法加载，原文已保留',
  'too-new': '存档：版本高于当前游戏，未加载',
  'migration-paused': '存档：旧规则存档迁移暂缓，未加载、未改动',
  'migration-backup-failed': '存档：迁移前原档备份失败，原存档未改动',
};

/** T5 占位：只显示存档／写者状态；完整界面在 T6。 */
export function renderSession(root: HTMLElement, status: GameStatus): void {
  let line = root.querySelector<HTMLElement>('[data-testid="session"]');
  if (line === null) {
    line = document.createElement('p');
    line.className = 'status';
    line.dataset.testid = 'session';
    (root.querySelector('.stage') ?? root).append(line);
  }
  const notice = status.notices.includes('backup-slot-used') ? '；已从备份槽恢复，可能损失最近一次保存' : '';
  const mode = status.mode === 'migration-backup-failed' && !status.fruitMigrationUnsaved ? '存档：损坏槽原文备份失败，两个存档槽未改动' : MODE_TEXT[status.mode];
  line.textContent = `${mode}${notice}${status.lastError ? `（${playerDiagnostic(status.lastError)}）` : ''}`;
  line.classList.toggle('error', status.mode !== 'writer' && status.mode !== 'starting');
}
