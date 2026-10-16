// Match the app while it starts; offer recovery only if the bundle never mounts.
setTimeout(() => {
  const launch = document.querySelector('.app-launch');
  if (!launch) return;
  launch.classList.add('is-slow');
  document.getElementById('app-reload')?.addEventListener('click', () => window.location.reload());
  document.getElementById('app-basic')?.addEventListener('click', () => {
    const content = document.getElementById('app-basic-content');
    const root = document.getElementById('root');
    if (content && root) {
      root.style.overflow = 'auto';
      root.style.display = 'block';
      root.innerHTML = content.textContent;
    }
  });
}, 12000);

if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(error => {
      console.warn('Offline setup is unavailable:', error.message);
    });
  });
}
