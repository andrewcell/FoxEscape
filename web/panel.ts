import { errorLabel, initLanguage, language, setText, t, UIError, type Key, type Label } from './i18n.ts';

export const el = (id: string) => document.getElementById(id)!;
export const input = (id: string) => el(id) as HTMLInputElement;
export const date = (time: number) => new Date(time).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' });
initLanguage();
el('host').textContent = location.host;
let busy = false;

export function message(text: Label = () => '', error = false) {
  setText(el('notice'), text);
  el('notice').classList.toggle('error', error);
}

export function webRequest(signOut: () => void, resume?: () => Promise<boolean>) {
  return async function request<T>(path: string, body?: object): Promise<T> {
    const send = () => fetch('/api/' + path, {
      method: body ? 'POST' : 'GET', redirect: 'error',
      headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body)
    });
    let res = await send();
    if (res.status === 401 && !body && resume && await resume()) res = await send();
    if (res.ok) return res.json();
    if (res.status === 401) {
      if (path.endsWith('/login')) throw new UIError('loginInvalid');
      signOut();
      throw new UIError('sessionExpired');
    }
    if (res.status === 409 && path === 'admin/setup') {
      signOut();
      throw new UIError('alreadySetup');
    }
    if (res.status === 409) throw new UIError('alreadyRegistered');
    if (res.status === 403 && path === 'admin/setup') throw new UIError('setupInvalid');
    if (res.status === 403) throw new UIError(path === 'account/login' ? 'awaitingApproval' : 'adminRequired');
    if (res.status === 429) throw new UIError('tryLater');
    if (res.status === 404 && /^admin\/(approve|reject)$/.test(path)) throw new UIError('requestGone');
    if (res.status === 404) throw new UIError('notFound');
    if (res.status === 400 && path.includes('/devices/')) throw new UIError('nameLength');
    if (res.status === 400) throw new UIError('checkEmail');
    throw new UIError('requestFailed', res.status);
  }
}

export async function run(action: () => Promise<void>) {
  if (busy) return;
  busy = true;
  message();
  setText(el('error'), () => '');
  document.querySelectorAll('button').forEach(b => b.disabled = true);
  try {
    await action();
  } catch (err) {
    const text = errorLabel(err);
    if (el('auth').hidden) message(text, true);
    else setText(el('error'), text);
  } finally {
    busy = false;
    document.querySelectorAll('button').forEach(b => b.disabled = false);
  }
}

export function item(parent: HTMLElement, email: string, meta: Label, admin = false) {
  const row = document.createElement('div');
  row.className = 'row';
  const info = document.createElement('div');
  const name = document.createElement('b');
  name.textContent = email;
  if (admin) {
    const tag = document.createElement('span');
    tag.className = 'tag';
    setText(tag, 'adminTag');
    name.append(tag);
  }
  const details = document.createElement('div');
  details.className = 'meta';
  setText(details, meta);
  info.append(name, details);
  const buttons = document.createElement('div');
  buttons.className = 'actions';
  row.append(info, buttons);
  parent.append(row);
  return (label: Label, action: () => Promise<void>, danger = false) => {
    const button = document.createElement('button');
    button.className = danger ? 'danger' : 'secondary';
    setText(button, label);
    button.onclick = () => run(action);
    buttons.append(button);
  };
}


export type Device = { id: string; name: string; type: string; lastAccessTime: number; expires: number; isCurrentDevice?: boolean };
export function displayDevices(devices: Device[], change: (op: 'rename' | 'disconnect', id: string, name?: string) => Promise<void>) {
  const list = el('devices');
  list.replaceChildren();
  if (!devices.length) setText(list.appendChild(document.createElement('p')), 'noDevices');
  const types = new Map<string, Key>([['desktop','desktop'],['mobile','phone'],['tablet','tablet']]);
  for (const d of devices) {
    const type = types.get(d.type);
    const button = item(list, d.name, () =>
      (type ? t(type) : d.type) + ' · ' + d.id.slice(-6) + ' · ' + t('lastSeen', date(d.lastAccessTime)));
    const row = list.lastElementChild!;
    if (el('account-page')) {
      const info = row.firstElementChild!;
      if (d.isCurrentDevice) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        setText(tag, 'currentDevice');
        info.querySelector('b')!.after(tag);
      }
      const expiry = document.createElement('div');
      expiry.className = 'meta';
      setText(expiry, () => t('syncExpiry', date(d.expires)));
      info.append(expiry);
      // Only Gingerbread shows this. It covers the row and opens the device dialog.
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'open';
      open.setAttribute('aria-haspopup', 'dialog');
      setText(open, () => t('deviceMenu', d.name));
      row.append(open);
    }
    const form = document.createElement('form');
    form.className = 'rename';
    form.hidden = true;
    const field = document.createElement('input');
    field.maxLength = 80;
    field.required = true;
    field.dataset.aria = 'newName';
    field.setAttribute('aria-label', t('newName'));
    const save = document.createElement('button');
    setText(save, 'save');
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'secondary';
    setText(cancel, 'cancel');
    cancel.onclick = () => { form.hidden = true; };
    form.onsubmit = event => {
      event.preventDefault();
      run(async () => {
        if (!field.value.trim()) throw new UIError('nameRequired');
        await change('rename', d.id, field.value.trim());
        message('renamed');
      });
    };
    form.append(field, save, cancel);
    row.after(form);
    button('rename', async () => {
      field.value = d.name.slice(0, 80);
      form.hidden = false;
      field.focus();
      field.select();
    });
    button('disconnect', async () => {
      if (!confirm(t('confirmDisconnect', d.name))) return;
      await change('disconnect', d.id);
      message('disconnected');
    }, true);
  }
}
