// Register the service worker (as in DeLaClaw's js/sw-register.js),
// with one refinement: the reload on controllerchange only happens
// when this page already had a controller — i.e. a new version took
// over mid-session and the page must not keep running a mixed shell.
// A first install must NOT reload: the page just loaded the current
// shell from the network, and a surprise reload would interrupt
// whatever the user (or the OAuth return) is doing.
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      // Ask, don't wait. Browsers throttle their own update checks, and
      // an installed iOS app that mostly resumes rather than reloads
      // can sit on an old shell for hours — long enough to show a hero
      // example that was replaced two releases ago. Checking on load
      // and on return to the foreground costs one conditional request;
      // a new worker then takes over through skipWaiting, and the
      // controllerchange handler above reloads onto the fresh shell.
      const check = () => { if (navigator.onLine) reg.update().catch(() => {}); };
      check();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
    }).catch(() => { /* PWA is an enhancement; the app works without it */ });
  });
}
