// Run in the head before the stylesheet so returning visitors see their saved theme on first paint.
const storageKey = 'foxescape.theme';

const themes = ['flat', 'glass', 'gingerbread', 'cheetah', 'australis'];

export function chooseTheme(value: string | null) {
  return value && themes.includes(value) ? value : 'classic';
}

function initTheme() {
  const root = document.documentElement;
  let saved = null;
  try { saved = localStorage.getItem(storageKey); } catch { /* Storage may be disabled. */ }
  // Flat is the only renamed theme. Migrate a retired preference once on this browser.
  const theme = chooseTheme(saved);
  if (saved && saved !== theme) {
    root.dataset.theme = 'flat';
    try { localStorage.setItem(storageKey, 'flat'); } catch { /* Keep the in-page selection. */ }
  } else {
    root.dataset.theme = theme;
  }

  document.addEventListener('DOMContentLoaded', () => {
    const select = document.querySelector<HTMLSelectElement>('#theme')!;
    const apply = (value: string | null) => {
      select.value = root.dataset.theme = chooseTheme(value);
    };
    apply(root.dataset.theme!);
    select.onchange = () => {
      apply(select.value);
      try { localStorage.setItem(storageKey, select.value); } catch { /* In-page selection still works. */ }
    };
    window.addEventListener('storage', event => {
      if (event.key === storageKey || event.key === null) apply(event.newValue);
    });
  });
}

if (typeof document !== 'undefined') initTheme();
