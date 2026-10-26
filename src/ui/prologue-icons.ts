import { esc } from './format';

/** 开场专用控制图标；动作与可访问名称独立于图形。 */
export function prologueIcon(action: string, label: string): string {
  const play = '<path d="m9 5 11 7-11 7Z"/>';
  const paths: Record<string, string> = {
    'prologue-start': play,
    'prologue-toggle': label === '暂停' ? '<path d="M8 5v14M16 5v14"/>' : play,
    'prologue-prev': '<path d="M5 5v14m14-14L8 12l11 7Z"/>',
    'prologue-next': '<path d="M19 5v14M5 5l11 7-11 7Z"/>',
    'prologue-skip': '<path d="m4 5 9 7-9 7Zm10 0 9 7-9 7Z"/>',
    'prologue-exit': '<path d="M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5"/>',
    'prologue-more': '<path d="m5 5 7 7-7 7m7-14 7 7-7 7"/>',
    'prologue-to-machine': '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M8 6h8v7H8Zm0 11h1m3 0h4"/>',
    'prologue-sound-settings': '<path d="M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6M10 15v6"/>',
    'prologue-audio-unlock': '<path d="M10 6 5 10H2v4h3l5 4Zm4 3a5 5 0 0 1 0 6m3-10a10 10 0 0 1 0 14"/>',
    'prologue-audio-mute': label === '静音'
      ? '<path d="M10 6 5 10H2v4h3l5 4Zm4 3a5 5 0 0 1 0 6m3-10a10 10 0 0 1 0 14"/>'
      : '<path d="M10 6 5 10H2v4h3l5 4Zm5 3 6 6m0-6-6 6"/>',
    'prologue-silent-start': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M6 9h12M6 13h8"/>',
  };
  return `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" data-icon="${esc(action)}">${paths[action] ?? play}</svg>`;
}
