import './styles.css';
import { ControllerView } from './controller/ControllerView.js';
import { DisplayView } from './display/DisplayView.js';
import { InviteView } from './invite/InviteView.js';
import { initLocale, t } from './shared/i18n.js';

initLocale();

const appEl = document.getElementById('app');
if (!appEl) {
  throw new Error('Missing #app mount container');
}

const pathname = window.location.pathname;

if (pathname.startsWith('/controller')) {
  document.title = t('title.controller');
  const ctrl = new ControllerView(appEl);
  ctrl.mount();
} else if (pathname.startsWith('/r/')) {
  const code = pathname.slice(3).replace(/[^a-zA-Z0-9]/g, '').slice(0, 4);
  document.title = t('title.invite', { code: code.toUpperCase() });
  const invite = new InviteView(appEl, code);
  void invite.mount();
} else {
  document.title = t('title.display');
  const display = new DisplayView(appEl);
  void display.mount();
}
