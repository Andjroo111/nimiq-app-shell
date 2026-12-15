import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { createI18n } from '../i18n';
import { mergeLocales, shellLocales } from '../locales';
import { checkTopUp } from './cap';
import { confirmHotTopUp } from './warning';

const cap = { units: 100n, asset: 'NIM', setAt: 0 };
function setup(lang = 'en') {
  const w = new Window();
  const doc = w.document as unknown as Document;
  const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: lang });
  const $ = (s: string) => doc.querySelector(s) as HTMLElement | null;
  return { w, doc, i18n, $ };
}

describe('hot wallet top-up warning', () => {
  test('shows the warning every time and resolves true only on Add funds', async () => {
    const { doc, i18n, $ } = setup();
    const p = confirmHotTopUp(doc, i18n, { amount: '25 NIM', app: 'Hashmark', asset: 'NIM', cap: '100 NIM', check: checkTopUp(10n, 25n, cap) });
    expect($('.nq-hot-card')?.getAttribute('aria-describedby')).toBe('nq-hot-warn nq-hot-safe nq-hot-own');
    expect($('#nq-hot-title')?.textContent).toBe('Add 25 NIM to your hot wallet?');
    expect($('#nq-hot-warn')?.textContent).toBe('Your NIM stays in this browser, so you pay with one tap instead of approving each payment. Anyone who can use this browser can spend it.');
    expect($('#nq-hot-safe')?.textContent).toBe('Closing the browser is safe. Sign back in to Hashmark with the same Nimiq wallet to get your funds back.');
    expect($('#nq-hot-own')?.textContent).toBe('Only add what you can afford to lose. Only you hold these funds. We cannot recover them for you.');
    expect($('#nq-hot-limit')?.textContent).toBe('Your limit: 100 NIM. Change it in Settings.');
    $('#nq-hot-go')!.click();
    expect(await p).toBe(true);
    expect($('#nq-hot-scrim')).toBeNull();
    // the next top-up warns again: nothing is remembered
    const again = confirmHotTopUp(doc, i18n, { amount: '1 NIM', app: 'Hashmark', asset: 'NIM', betting: true, check: checkTopUp(0n, 1n, null) });
    expect($('#nq-hot-own')?.textContent).toBe('Only bet what you can afford to lose. Only you hold these funds. We cannot recover them for you.');
    expect($('#nq-hot-limit')?.textContent).toBe('No limit set. Set one in Settings.');
    $('#nq-hot-cancel')!.click();
    expect(await again).toBe(false);
  });

  test('over the cap: Add funds is disabled and a forced click still refuses', async () => {
    const { doc, i18n, $ } = setup();
    const p = confirmHotTopUp(doc, i18n, { amount: '95 NIM', app: 'Hashmark', asset: 'NIM', cap: '100 NIM', check: checkTopUp(10n, 95n, cap) });
    const go = $('#nq-hot-go') as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    expect($('#nq-hot-limit')?.textContent).toBe('This passes your limit of 100 NIM.');
    go.disabled = false; // a hostile page script re-enabling it
    go.click();
    expect($('#nq-hot-scrim')).not.toBeNull();
    $('#nq-hot-cancel')!.click();
    expect(await p).toBe(false);
  });

  test('Escape and the backdrop cancel; a second sheet cannot stack', async () => {
    const { w, doc, i18n, $ } = setup();
    const opts = { amount: '5 NIM', app: 'Hashmark', asset: 'NIM', check: checkTopUp(0n, 5n, null) };
    const p = confirmHotTopUp(doc, i18n, opts);
    expect(await confirmHotTopUp(doc, i18n, opts)).toBe(false);
    doc.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' }) as unknown as Event);
    expect(await p).toBe(false);
    const q = confirmHotTopUp(doc, i18n, opts);
    $('#nq-hot-scrim')!.dispatchEvent(new w.Event('pointerdown') as unknown as Event);
    expect(await q).toBe(false);
  });

  test('amount, app, and asset are text, never markup', async () => {
    const { doc, i18n, $ } = setup();
    const xss = '<img src=x onerror=alert(1)>';
    const p = confirmHotTopUp(doc, i18n, { amount: xss, app: xss, asset: xss, check: checkTopUp(0n, 1n, null) });
    expect(doc.querySelector('#nq-hot-title img')).toBeNull();
    expect(doc.querySelector('#nq-hot-warn img')).toBeNull();
    expect(doc.querySelector('#nq-hot-safe img')).toBeNull();
    expect($('#nq-hot-warn')?.textContent).toContain(xss);
    expect($('#nq-hot-safe')?.textContent).toContain(xss);
    $('#nq-hot-cancel')!.click();
    await p;
  });

  test('translated, not English, in German', async () => {
    const { doc, i18n, $ } = setup('de');
    const p = confirmHotTopUp(doc, i18n, { amount: '5 NIM', app: 'Hashmark', asset: 'NIM', check: checkTopUp(0n, 5n, null) });
    expect($('#nq-hot-warn')?.textContent).toBe('Dein NIM bleibt in diesem Browser, damit du mit einem Tipp zahlst, statt jede Zahlung einzeln zu bestätigen. Jeder, der diesen Browser nutzen kann, kann es ausgeben.');
    expect($('#nq-hot-safe')?.textContent).toBe('Den Browser zu schließen ist sicher. Melde dich mit derselben Nimiq Wallet wieder bei Hashmark an, um dein Guthaben zurückzubekommen.');
    expect($('#nq-hot-own')?.textContent).toBe('Füge nur so viel hinzu, wie du dir leisten kannst zu verlieren. Nur du hältst dieses Guthaben. Wir können es nicht für dich wiederherstellen.');
    expect($('#nq-hot-go')?.textContent).toBe('Guthaben hinzufügen');
    $('#nq-hot-cancel')!.click();
    await p;

    const bet = confirmHotTopUp(doc, i18n, { amount: '5 NIM', app: 'Hashmark', asset: 'NIM', betting: true, check: checkTopUp(0n, 5n, null) });
    expect($('#nq-hot-own')?.textContent).toBe('Setze nur ein, was du dir leisten kannst zu verlieren. Nur du hältst dieses Guthaben. Wir können es nicht für dich wiederherstellen.');
    $('#nq-hot-cancel')!.click();
    await bet;
  });
});
