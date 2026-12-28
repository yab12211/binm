(() => {
  'use strict';
  const root = document.documentElement;
  const button = document.getElementById('lobbyThemeToggle');
  function apply(theme, save = false) {
    const selected = theme === 'light' ? 'light' : 'dark';
    root.dataset.theme = selected;
    if (save) {
      try { localStorage.setItem('bingo-theme', selected); } catch {}
    }
    const target = selected === 'dark' ? 'light' : 'dark';
    button.title = 'Switch to ' + target + ' mode';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', String(selected === 'light'));
    document.getElementById('lobbyThemeIcon').setAttribute('href', selected === 'dark' ? '#i-sun' : '#i-moon');
    const color = selected === 'dark' ? '#081810' : '#f2f0e9';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
    try {
      window.Telegram?.WebApp?.setHeaderColor?.(color);
      window.Telegram?.WebApp?.setBackgroundColor?.(color);
    } catch {}
  }
  button.addEventListener('click', () => apply(root.dataset.theme === 'dark' ? 'light' : 'dark', true));
  window.addEventListener('storage', event => {
    if (event.key === 'bingo-theme') apply(event.newValue);
  });
  apply(root.dataset.theme);
})();
