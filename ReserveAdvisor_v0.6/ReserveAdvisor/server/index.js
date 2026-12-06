'use strict';

const http = require('node:http');
const { readFile } = require('node:fs/promises');
const { resolve } = require('node:path');
const { TextDecoder } = require('node:util');
const { openStore, AppError, sessionLifetime } = require('./store');
const core = require('../core');
const assistant = require('./assistant');
const models = require('./model');

const root = resolve(__dirname, '..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp'
};
const assets = new Set([
  'index.html', 'styles.css', 'neon.css', 'app.js', 'assistant-ui.js', 'charts.js', 'core.js', 'supply.js', 'dispatch.js', 'demo.js',
  'demo.json', 'advisor-demo.json', 'assets/workspace.webp', 'assets/neon.webp'
]);
const cookieName = 'ra_session';
const demoUser = { username: 'Демо-оператор', role: 'admin' };
const loopbacks = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const secureHeaders = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer'
};

function config(env = process.env) {
  const mode = env.RA_MODE || 'demo', host = env.RA_HOST || '127.0.0.1';
  const port = Number(env.RA_PORT ?? 3080);
  if (!['demo', 'managed'].includes(mode)) throw new Error('RA_MODE должен быть demo или managed.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Укажите порт RA_PORT от 1 до 65535.');
  if (mode === 'demo' && !loopbacks.has(host)) throw new Error('Демо доступно только через loopback.');
  if (mode === 'managed' && !loopbacks.has(host) && env.RA_COOKIE_SECURE !== '1') {
    throw new Error('Для удалённого доступа нужен HTTPS-прокси и RA_COOKIE_SECURE=1.');
  }
  return { mode, host, port, secure: env.RA_COOKIE_SECURE === '1', ai: models.settings(env), path: resolve(env.RA_DB || resolve(root, 'data', `${mode}.sqlite`)) };
}

async function body(request, limit = 2 * 1024 * 1024) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
    request.resume();
    throw new AppError(415, 'Отправьте данные в application/json.');
  }
  if (Number(request.headers['content-length']) > limit) {
    request.resume();
    throw new AppError(413, 'Файл слишком большой. Максимум 2 МиБ.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      request.resume();
      throw new AppError(413, 'Тело запроса превышает допустимый размер.');
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new AppError(400, 'Ожидается корректный объект JSON в UTF-8.');
  }
}

function send(res, status, value, headers = {}) {
  res.writeHead(status, { ...secureHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(value));
}

function createServer(options) {
  const store = openStore(options.path, options.mode);
  const model = options.model || models.gateway(options.ai || models.settings({}));
  const attempts = new Map();
  const cookie = (value, maxAge) => `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${options.secure ? '; Secure' : ''}`;

  function limitLogin(address) {
    const now = Date.now();
    for (const [key, value] of attempts) if (value.until < now) attempts.delete(key);
    const entry = attempts.get(address) || { count: 0, until: now + 60_000 };
    if (entry.count >= 12) throw new AppError(429, 'Слишком много попыток входа. Попробуйте через минуту.');
    entry.count++;
    attempts.set(address, entry);
  }

  async function route(req, res) {
    const host = req.headers.host || '';
    const url = new URL(req.url, 'http://local.invalid');
    const path = url.pathname;
    if (options.mode === 'demo' && !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) {
      throw new AppError(403, 'Демо доступно только с локального адреса.');
    }
    if (!path.startsWith('/api/')) {
      const file = path === '/' ? 'index.html' : path.slice(1);
      if (req.method !== 'GET' || !assets.has(file)) throw new AppError(404, 'Страница не найдена.');
      const content = await readFile(resolve(root, file));
      res.writeHead(200, { ...secureHeaders, 'Content-Type': MIME[file.slice(file.lastIndexOf('.'))], 'Cache-Control': 'no-cache' });
      res.end(content);
      return;
    }
    const token = req.headers.cookie?.split(/;\s*/).find(pair => pair.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
    const user = options.mode === 'demo' ? demoUser : store.userFor(token);
    if (req.method === 'POST' && req.headers.origin && !['http://', 'https://'].some(scheme => req.headers.origin === scheme + host)) {
      throw new AppError(403, 'Запрос должен исходить со страницы рабочего пространства.');
    }
    if (req.method === 'GET' && path === '/api/session') {
      send(res, 200, { mode: options.mode, user });
      return;
    }
    if (req.method === 'POST' && path === '/api/login' && options.mode === 'managed') {
      limitLogin(req.socket.remoteAddress);
      const { username, password } = await body(req, 4096);
      if (typeof username !== 'string' || !/^[a-z0-9_.-]{3,48}$/.test(username) || typeof password !== 'string' || password.length > 128) {
        throw new AppError(401, 'Проверьте логин и пароль.');
      }
      const account = store.authenticate(username, password);
      if (!account) throw new AppError(401, 'Проверьте логин и пароль.');
      store.logOut(token);
      attempts.delete(req.socket.remoteAddress);
      send(res, 200, { user: { username: account.username, role: account.role } }, { 'Set-Cookie': cookie(account.token, sessionLifetime) });
      return;
    }
    if (!user) throw new AppError(401, 'Войдите в рабочее пространство.');
    if (req.method === 'POST' && path === '/api/logout' && options.mode === 'managed') {
      await body(req, 4096);
      store.logOut(token);
      send(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
      return;
    }
    if (req.method === 'GET' && path === '/api/assistant/status') {
      send(res, 200, model.status);
      return;
    }
    if (req.method === 'POST' && path === '/api/assistant') {
      const input = await body(req);
      const snapshot = store.read();
      if (input.version !== undefined && input.version !== snapshot.version) throw new AppError(409, 'Набор изменился. Обновите данные для ассистента.');
      send(res, 200, await assistant.handle(snapshot, input, model));
      return;
    }
    if (req.method === 'GET' && path === '/api/workspace') {
      send(res, 200, store.read());
      return;
    }
    if (req.method === 'GET' && path === '/api/version') {
      send(res, 200, { version: store.version() });
      return;
    }
    if (req.method === 'POST' && (path === '/api/requests/save' || path === '/api/warehouse')) {
      if (user.role === 'viewer') throw new AppError(403, 'Для изменения заявки нужна роль диспетчера.');
      const { version, operationId, mode, draft, id, step } = await body(req);
      const action = path === '/api/requests/save' ? 'request' : 'warehouse';
      const payload = action === 'request' ? { mode, draft } : { id, step };
      send(res, 200, store.mutate({ action, actor: user.username, version, operationId, payload }));
      return;
    }
    if (req.method === 'GET' && path === '/api/export') {
      const current = store.read();
      if (url.searchParams.has('version') && url.searchParams.get('version') !== String(current.version)) {
        throw new AppError(409, 'Набор изменился на сервере. Перед выгрузкой обновите данные.');
      }
      send(res, 200, core.exportResult(current.state), { 'Content-Disposition': 'attachment; filename="result.json"' });
      return;
    }
    if (req.method === 'POST' && path === '/api/import') {
      if (user.role !== 'admin') throw new AppError(403, 'Импорт доступен администратору.');
      const { version, operationId, filename, data } = await body(req);
      if (typeof filename !== 'string' || !filename.trim() || filename.length > 160) throw new AppError(400, 'Укажите имя файла до 160 символов.');
      send(res, 200, store.mutate({ action: 'import', actor: user.username, version, operationId, payload: { filename, data } }));
      return;
    }
    if (req.method === 'POST' && path === '/api/reservations/cancel') {
      if (user.role === 'viewer') throw new AppError(403, 'Для отмены резерва нужна роль диспетчера.');
      const { version, operationId, id, reason = '' } = await body(req);
      if (typeof id !== 'string' || !id.trim() || typeof reason !== 'string' || reason.length > 200) {
        throw new AppError(400, 'Укажите заявку и причину длиной до 200 символов.');
      }
      send(res, 200, store.mutate({ action: 'cancel', actor: user.username, version, operationId, payload: { id, reason: reason.trim() } }));
      return;
    }
    throw new AppError(404, 'Маршрут не найден.');
  }

  const server = http.createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, (req, res) => {
    route(req, res).catch(error => {
      if (res.destroyed || res.headersSent) return;
      if (error instanceof AppError) send(res, error.status, { error: error.message });
      else if (/database is locked/i.test(error.message)) send(res, 503, { error: 'База занята. Повторите действие.' });
      else {
        console.error(error);
        send(res, 500, { error: 'Внутренняя ошибка сервера.' });
      }
    });
  });
  server.on('close', () => store.close());
  return server;
}

if (require.main === module) {
  try {
    const options = config();
    const server = createServer(options);
    server.on('error', error => {
      console.error(error.code === 'EADDRINUSE' ? 'Порт занят. Укажите другой RA_PORT.' : error.message);
      server.close();
      process.exitCode = 1;
    });
    server.listen(options.port, options.host, () => {
      const host = options.host.includes(':') ? `[${options.host}]` : options.host;
      console.log(`ReserveAdvisor · http://${host}:${options.port} · ${options.mode}`);
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { createServer, config };
