// Recebe a notificação, busca o texto no servidor e mostra, mesmo com o sistema fechado
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => e.waitUntil((async () => {
  let novas = [];
  try {
    const i = await self.registration.pushManager.getSubscription();
    const r = await fetch('/notificacoes/novas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: i.endpoint }) });
    if (r.ok) novas = await r.json();
  } catch {}
  if (!novas.length) novas = [{ id: 0, texto: 'Há um aviso novo. Toque para ver.', aba: '' }];
  for (const n of novas) await self.registration.showNotification('Bate-Ponto', { body: n.texto, icon: '/icone-192.png', tag: 'aviso-' + n.id, data: n.aba, lang: 'pt-BR', vibrate: [200, 100, 200] });
})()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const aba = e.notification.data || '', [janela] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!janela) return self.clients.openWindow('/#' + aba);
    janela.postMessage({ aba });
    return janela.focus();
  })());
});
