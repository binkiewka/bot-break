import { assetUrl } from '@bot-break/shared';
import type { RoomSummaryResponse } from '@bot-break/shared';
import { t, toggleLocale } from '../shared/i18n.js';

export class InviteView {
  private readonly root: HTMLElement;
  private readonly roomCode: string;

  constructor(root: HTMLElement, roomCode: string) {
    this.root = root;
    this.roomCode = roomCode.toUpperCase();
  }

  async mount(): Promise<void> {
    this.root.innerHTML = `
      <main class="invite-shell">
        <section class="invite-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
            <img src="${assetUrl('/assets/depot_logo.png')}" alt="BOT BREAK" style="border-radius:12px;max-width:140px;" />
            <button type="button" id="bb-invite-lang-btn" title="${t('lang.toggleTitle')}">${t('lang.toggleBtn')}</button>
          </div>
          <h1 style="font-size:1.35rem;">${t('inv.heading', { code: `<span style="color:var(--accent-orange);">${this.roomCode}</span>` })}</h1>
          <p id="bb-invite-status" style="color:var(--text-muted);font-size:0.95rem;">
            ${t('inv.checking')}
          </p>
          <div style="display:flex;flex-direction:column;gap:0.65rem;" id="bb-invite-actions" hidden>
            <a id="bb-inv-mouse" href="/display?room=${this.roomCode}&mouse=1" style="text-decoration:none;">
              <button type="button" class="btn-primary" style="width:100%;">${t('inv.playMouse')}</button>
            </a>
            <a href="/display?room=${this.roomCode}&pair=1" style="text-decoration:none;">
              <button type="button" style="width:100%;">${t('inv.openPair')}</button>
            </a>
            <a href="/display?room=${this.roomCode}" style="text-decoration:none;">
              <button type="button" style="width:100%;">${t('inv.watchDisplay')}</button>
            </a>
            <a href="/controller?room=${this.roomCode}" style="text-decoration:none;">
              <button type="button" style="width:100%;">${t('inv.usePhone')}</button>
            </a>
          </div>
        </section>
      </main>
    `;

    this.root.querySelector('#bb-invite-lang-btn')?.addEventListener('click', () => {
      toggleLocale();
    });

    const statusEl = this.root.querySelector('#bb-invite-status')!;
    const actionsEl = this.root.querySelector('#bb-invite-actions') as HTMLElement;
    const mouseLink = this.root.querySelector('#bb-inv-mouse') as HTMLElement;

    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(this.roomCode)}/summary`);
      if (!res.ok) {
        statusEl.textContent = res.status === 429 ? t('inv.rateLimited') : t('inv.expired');
        return;
      }
      const data = (await res.json()) as RoomSummaryResponse;
      statusEl.textContent = t('inv.status', {
        count: data.playerCount,
        max: data.maxPlayers,
        phones: data.phonesOnly ? t('inv.phonesOnlySuffix') : '',
      });
      if (data.phonesOnly) mouseLink.hidden = true;
      actionsEl.hidden = false;
    } catch {
      statusEl.textContent = t('inv.unreachable');
    }
  }
}
