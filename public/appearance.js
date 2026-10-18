// Apply the saved appearance before the app's first paint.
(() => {
  let preference = 'system';
  try { preference = JSON.parse(localStorage.getItem('pils:appearance') || '"system"'); } catch {}
  const dark = preference === 'dark' || (preference !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
})();
