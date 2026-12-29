// Themes with their own My account layout. Gingerbread has tabs, a device dialog
// and an options menu. Australis has tabs above the toolbar and a menu panel.
// Cheetah has a menu bar and an icon toolbar.
// Move the existing nodes and put them back for other themes. Handlers,
// translations and typed text survive because nothing is copied or redrawn.
import { el } from './panel.ts';

function move(nodes: Element[], place: (node: Element) => void) {
  const undo = nodes.map(node => {
    const mark = document.createComment('');
    node.replaceWith(mark);
    place(node);
    return () => mark.replaceWith(node);
  });
  return () => undo.forEach(restore => restore());
}

export function initLayout() {
  const root = document.documentElement;
  const uses = (...themes: string[]) => themes.includes(root.dataset.theme!);
  const options = el('options');
  const dialog = el('device-menu') as HTMLDialogElement;
  let restoreOptions: (() => void) | undefined;
  let restoreTabs: (() => void) | undefined;
  let restoreDevice: (() => void) | undefined;

  const tabs = document.querySelectorAll<HTMLButtonElement>('#tabs button');
  tabs.forEach(tab => {
    tab.onclick = () => {
      el('dashboard').dataset.view = tab.dataset.view;
      tabs.forEach(other => other.setAttribute('aria-pressed', String(other === tab)));
    };
  });

  function closeDevice() {
    if (dialog.open) dialog.close();
    restoreDevice?.();
    restoreDevice = undefined;
  }
  el('devices').addEventListener('click', event => {
    const row = (event.target as Element).closest('.open')?.closest('.row');
    if (!row || !uses('gingerbread')) return;
    closeDevice();
    el('device-title').textContent = row.querySelector('b')!.textContent;
    restoreDevice = move([...row.querySelectorAll('.meta, .actions')], node => el('device-body').append(node));
    dialog.showModal();
  });
  // Close before the button's own handler runs. A field outside an open modal cannot take focus.
  dialog.addEventListener('click', event => {
    const target = event.target as Element;
    if (target === dialog || target.closest('button')) closeDevice();
  }, true);
  dialog.addEventListener('close', closeDevice);
  options.addEventListener('click', () => options.hidePopover());

  function apply() {
    if (!uses('gingerbread')) closeDevice();
    if (uses('gingerbread', 'australis', 'cheetah')) {
      restoreOptions ??= move([el('refresh'), el('add'), el('logout')], node => options.append(node));
    } else if (restoreOptions) {
      options.hidePopover();
      restoreOptions();
      restoreOptions = undefined;
    }
    if (uses('australis')) {
      restoreTabs ??= move([el('tabs')], node => document.querySelector('.brand')!.after(node));
    } else {
      restoreTabs?.();
      restoreTabs = undefined;
    }
  }
  apply();
  new MutationObserver(apply).observe(root, { attributeFilter: ['data-theme'] });
}
