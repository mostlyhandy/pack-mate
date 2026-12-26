export async function prepareOffline() {
  if (!('serviceWorker' in navigator)) return false;
  try {
    const registration = await navigator.serviceWorker.register('./sw.js', { type: 'module' });
    const installing = registration.installing;
    if (!registration.active && installing) {
      await new Promise<void>((resolve, reject) => {
        const check = () => {
          if (installing.state === 'activated') resolve();
          if (installing.state === 'redundant') reject(new Error('Offline setup failed'));
        };
        installing.addEventListener('statechange', check);
        check();
      });
    }
    return Boolean(registration.active);
  } catch {
    return false;
  }
}
