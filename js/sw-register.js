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
    navigator.serviceWorker.register('sw.js').catch(() => { /* PWA is an enhancement; the app works without it */ });
  });
}
