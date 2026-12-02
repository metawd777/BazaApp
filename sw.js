// Офлайн для «БАЗЫ». Единственный файл приложения кроме самой страницы.
//
// Зачем отдельным файлом: браузер принимает сервис-воркер только как отдельный
// адрес с типом JavaScript. Вложить его в HTML нельзя — `data:` и `blob:`
// браузер отклоняет намеренно, чтобы страница не могла втихую сделать себя
// вечно закэшированной. Это ограничение браузера, обойти его нечем.
//
// Кэшируется ровно одна вещь — сама страница. Внешних ресурсов у приложения
// нет: шрифт системный, иконки вложены в HTML как `data:`, журнал лежит
// в localStorage и от сети не зависит вовсе.
//
// ПОРЯДОК «СНАЧАЛА СЕТЬ, КЭШ НА ПОДХВАТЕ» — выбран намеренно, не по незнанию.
// Обычный для PWA обратный порядок («сначала кэш») оставляет телефон на старой
// сборке месяцами. Для БАЗЫ это опасно: с 27.11 в приложении стоит защита —
// журнал, записанный версией новее открытой сборки, не перезаписывается.
// Старая закэшированная сборка упёрлась бы в эту защиту и перестала бы писать
// тренировки. Поэтому при живой сети всегда берётся свежий файл, а копия
// отвечает только когда сети нет или она не ответила за NET_TIMEOUT.

const CACHE = 'baza-app-v1';
const NET_TIMEOUT = 4000;

self.addEventListener('install', function () {
  // Предзагружать нечего: имя файла страницы здесь не зашито (на GitHub это
  // index.html, в проверках — Base App.html), поэтому в кэш её кладёт сама
  // страница сразу после запуска, а дальше обновляет обработчик ниже.
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    const keys = await caches.keys();
    await Promise.all(keys.map(function (k) {
      return k === CACHE ? null : caches.delete(k);
    }));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (req.method !== 'GET') return;
  const wantsPage = req.mode === 'navigate' ||
    (req.headers.get('accept') || '').indexOf('text/html') !== -1;
  if (!wantsPage) return;   // других запросов у приложения нет — не мешаем
  event.respondWith(pageOrCopy(req));
});

async function pageOrCopy(req) {
  const cache = await caches.open(CACHE);

  // Запрос в сеть живёт своей жизнью: даже если мы его не дождались и отдали
  // копию, успешный ответ всё равно обновит кэш к следующему запуску.
  // `redirected` отсекаем нарочно: `cache.put` на перенаправленном ответе
  // бросает TypeError, и приложение не открылось бы при живой сети. Адрес
  // «/BazaApp» без косой черты как раз даёт 301 на «/BazaApp/».
  const net = fetch(req).then(function (res) {
    if (res && res.ok && !res.redirected) {
      cache.put(req, res.clone()).catch(function () {});
    }
    return res;
  });
  net.catch(function () {});   // отказ разбираем ниже, здесь гасим предупреждение

  try {
    const res = await Promise.race([net, rejectAfter(NET_TIMEOUT)]);
    if (res && res.ok) return res;
    throw new Error('сеть ответила ' + (res && res.status));
  } catch (err) {
    const copy = await fromCache(cache, req);
    if (copy) return copy;
    throw err;   // ни сети, ни копии: пусть браузер скажет это сам
  }
}

async function fromCache(cache, req) {
  const exact = await cache.match(req, { ignoreSearch: true });
  if (exact) return exact;
  // Адрес мог отличаться: «/BazaApp/» и «/BazaApp/index.html» — разные ключи,
  // а страница в кэше одна. Отдаём её, под каким ключом бы она ни лежала.
  const keys = await cache.keys();
  return keys.length ? cache.match(keys[0]) : null;
}

function rejectAfter(ms) {
  return new Promise(function (_, reject) {
    setTimeout(function () { reject(new Error('сеть не ответила за ' + ms + ' мс')); }, ms);
  });
}
