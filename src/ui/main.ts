import { startBrowserGame } from '../app/browser';
import { boot } from '../app/bootstrap';
import { render, renderSession } from './render';
import './style.css';

const root = document.getElementById('app');
if (root) {
  const result = boot();
  render(root, result);
  if (result.ok) {
    void startBrowserGame(result.config).then((game) => {
      renderSession(root, game.status());
      game.subscribe((_state, _events, status) => renderSession(root, status));
    });
  }
}
