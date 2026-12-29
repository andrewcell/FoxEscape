import { messages } from './messages.ts';

export type Language = 'ko' | 'en';
export type Key = keyof typeof messages;
export type Label = Key | (() => string);
export let language: Language = 'ko';
const storageKey = 'foxescape.language';

export function chooseLanguage(saved: string | null, preferred: readonly string[]): Language {
  if (saved === 'ko' || saved === 'en') return saved;
  for (const tag of preferred) {
    const base = tag.toLowerCase().split('-')[0];
    if (base === 'ko' || base === 'en') return base;
  }
  return 'en';
}

export function t(key: Key, ...values: (number | string)[]) {
  return messages[key][language === 'ko' ? 0 : 1].replace(/\{(\d+)\}/g, (_, index) => String(values[index]));
}

// Keep dynamic values in memory, never in markup or persistent storage.
const dynamic = new WeakMap<HTMLElement, Label>();
function render(node: HTMLElement, label: Label) {
  node.textContent = typeof label === 'function' ? label() : t(label);
}

export function setText(node: HTMLElement, label: Label) {
  dynamic.set(node, label);
  node.dataset.i18n = '';
  render(node, label);
}

export class UIError extends Error {
  label: Label;
  constructor(key: Key, ...args: (number | string)[]) {
    super(t(key, ...args));
    this.label = () => t(key, ...args);
  }
}

export function errorLabel(error: unknown): Label {
  return error instanceof UIError ? error.label : 'failed';
}

function translate() {
  document.documentElement.lang = language;
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach(node => {
    render(node, dynamic.get(node) ?? node.dataset.i18n as Key);
  });
  document.querySelectorAll<HTMLElement>('[data-aria]').forEach(node => {
    node.setAttribute('aria-label', t(node.dataset.aria as Key));
  });
  document.querySelectorAll<HTMLInputElement>('[data-placeholder]').forEach(node => {
    node.placeholder = t(node.dataset.placeholder as Key);
  });
}

export function initLanguage() {
  const picker = document.querySelector<HTMLSelectElement>('#language')!;
  let saved = null;
  try { saved = localStorage.getItem(storageKey); } catch { /* Storage may be disabled. */ }
  language = chooseLanguage(saved, navigator.languages);
  picker.value = language;
  translate();
  picker.onchange = () => {
    language = chooseLanguage(picker.value, navigator.languages);
    try { localStorage.setItem(storageKey, language); } catch { /* This page still works. */ }
    translate();
  };
}
