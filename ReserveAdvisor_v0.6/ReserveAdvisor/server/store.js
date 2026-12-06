'use strict';

const { mkdirSync } = require('node:fs');
const { dirname } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } = require('node:crypto');
const core = require('../core');
const demo = require('../demo.json');
const { scheduleDemo } = require('../dispatch');

class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const digest = value => createHash('sha256').update(value).digest('hex');
const derive = (password, salt) => scryptSync(password, salt, 64);
const roles = new Set(['admin', 'dispatcher', 'viewer']);
const sessionLifetime = 8 * 60 * 60;

function materialIndex(state) {
  const issued = Object.create(null), assigned = new Map();
  for (const order of state.requests) if (order.status === 'reserved') {
    for (const [code, qty] of Object.entries(order.items)) {
      if (order.warehouseStage === 'issued') issued[code] = (issued[code] || 0) + qty;
      if (!assigned.has(code)) assigned.set(code, new Map());
      assigned.get(code).set(order.id, qty);
    }
  }
  return { issued, assigned };
}

function materialChanges(previous, next) {
  const old = materialIndex(previous), current = materialIndex(next);
  const changes = [];
  for (const code of new Set([...Object.keys(previous.free), ...Object.keys(next.free)])) {
    const before = Object.hasOwn(previous.free, code) ? previous.free[code] : 0;
    const after = Object.hasOwn(next.free, code) ? next.free[code] : 0;
    const outBefore = old.issued[code] || 0, outAfter = current.issued[code] || 0;
    const oldOwners = old.assigned.get(code) || new Map();
    const newOwners = current.assigned.get(code) || new Map();
    const reservations = [];
    let changedOrders = 0;
    for (const id of new Set([...oldOwners.keys(), ...newOwners.keys()])) {
      const from = oldOwners.get(id) || 0, to = newOwners.get(id) || 0;
      if (from === to) continue;
      changedOrders++;
      if (reservations.length < 8) reservations.push({ id, from, to });
    }
    if (before !== after || outBefore !== outAfter || changedOrders) {
      changes.push({ code, before, after, issuedBefore: outBefore, issuedAfter: outAfter, reservations, changedOrders });
    }
  }
  return changes;
}

function openStore(path, mode) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 2500;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS workspace (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        revision INTEGER NOT NULL,
        name TEXT NOT NULL,
        state_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS audit (
        revision INTEGER PRIMARY KEY,
        operation_id TEXT NOT NULL UNIQUE,
        fingerprint TEXT NOT NULL,
        created_at TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        detail_json TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS users (
        username TEXT PRIMARY KEY,
        role TEXT NOT NULL CHECK (role IN ('admin', 'dispatcher', 'viewer')),
        salt TEXT NOT NULL,
        password_hash TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        username TEXT NOT NULL REFERENCES users(username) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
      ) STRICT;
    `);
  } catch (error) {
    db.close();
    throw error;
  }

  function transaction(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = action();
      db.exec('COMMIT');
      return value;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  try {
    transaction(() => {
      db.prepare("INSERT OR IGNORE INTO settings VALUES ('mode', ?)").run(mode);
      const configured = db.prepare("SELECT value FROM settings WHERE key = 'mode'").get();
      if (configured.value !== mode) throw new Error('Выбран файл БД другого режима. Укажите отдельный RA_DB.');
      const data = mode === 'demo' ? scheduleDemo(demo, Date.now()) : { stock: {}, requests: [] };
      db.prepare('INSERT OR IGNORE INTO workspace VALUES (1, 0, ?, ?, ?)').run(
        mode === 'demo' ? 'demo.json' : 'Нет набора', JSON.stringify(core.create(data)), new Date().toISOString());
    });
  } catch (error) {
    db.close();
    throw error;
  }

  const getWorkspace = db.prepare('SELECT revision, name, state_json, updated_at FROM workspace WHERE id = 1');
  const getRevision = db.prepare('SELECT revision FROM workspace WHERE id = 1');
  const auditRows = db.prepare('SELECT revision, created_at, actor, action, detail_json FROM audit WHERE revision <= ? ORDER BY revision DESC LIMIT 40');
  const getOperation = db.prepare('SELECT revision, fingerprint FROM audit WHERE operation_id = ?');
  const save = db.prepare('UPDATE workspace SET revision = ?, name = ?, state_json = ?, updated_at = ? WHERE id = 1');
  const addAudit = db.prepare('INSERT INTO audit VALUES (?, ?, ?, ?, ?, ?, ?)');

  function read() {
    const row = getWorkspace.get();
    return {
      version: row.revision,
      filename: row.name,
      updatedAt: row.updated_at,
      state: JSON.parse(row.state_json),
      events: auditRows.all(row.revision).map(item => ({
        version: item.revision, at: item.created_at, actor: item.actor,
        action: item.action, ...JSON.parse(item.detail_json)
      }))
    };
  }

  function mutate({ action, actor, version, operationId, payload }) {
    if (!Number.isSafeInteger(version) || version < 0 || typeof operationId !== 'string' || !/^[a-f\d-]{36}$/i.test(operationId)) {
      throw new AppError(400, 'Нужны корректная версия набора и идентификатор операции.');
    }
    const fingerprint = digest(JSON.stringify([action, actor, version, payload]));
    return transaction(() => {
      const existing = getOperation.get(operationId);
      if (existing) {
        if (existing.fingerprint !== fingerprint) throw new AppError(409, 'Идентификатор операции уже занят.');
        return { ...read(), operationVersion: existing.revision, replayed: true };
      }
      const previous = getWorkspace.get();
      if (previous.revision !== version) {
        throw new AppError(409, 'Набор изменился на сервере. Обновите данные и проверьте действие ещё раз.');
      }
      let next, detail, name = previous.name;
      const current = JSON.parse(previous.state_json);
      try {
        if (action === 'import') {
          if (current.requests.some(r => r.warehouseStage === 'picked' || r.warehouseStage === 'issued')) {
            throw new Error('Перед загрузкой набора закройте собранные и выданные комплекты.');
          }
          next = core.create(payload.data);
          name = payload.filename;
          detail = { filename: name, reserved: core.stats(next).reserved };
        } else if (action === 'request') {
          next = core.upsert(current, payload.draft, payload.mode);
          const { id, status, departureAt } = next.requests.find(r => r.id === payload.draft.id);
          detail = { id, status, departureAt, mode: payload.mode };
        } else if (action === 'warehouse') {
          next = core.warehouse(current, payload.id, payload.step);
          const waiting = new Set(current.requests.filter(r => r.status === 'waiting').map(r => r.id));
          const newIds = next.requests.filter(r => r.status === 'reserved' && waiting.has(r.id)).map(r => r.id);
          detail = { id: payload.id, step: payload.step, newIds };
        } else if (action === 'cancel') {
          next = core.cancel(current, payload.id);
          const newIds = next.requests.filter((r, i) => r.status === 'reserved' && current.requests[i].status === 'waiting').map(r => r.id);
          detail = { id: payload.id, reason: payload.reason, newIds };
        } else throw new Error('Неизвестное действие.');
      } catch (error) {
        throw new AppError(422, error.message);
      }
      const at = new Date().toISOString(), revision = version + 1;
      save.run(revision, name, JSON.stringify(next), at);
      addAudit.run(revision, operationId, fingerprint, at, actor, action, JSON.stringify({ ...detail, materialChanges: materialChanges(current, next) }));
      return { ...read(), operationVersion: revision, replayed: false };
    });
  }

  function setUser(username, role, password) {
    if (!/^[a-z0-9_.-]{3,48}$/.test(username) || !roles.has(role) || typeof password !== 'string' || password.length < 12 || password.length > 128) {
      throw new Error('Логин: 3–48 символов a–z, 0–9, . _ -. Роль: admin, dispatcher или viewer. Пароль: 12–128 символов.');
    }
    const salt = randomBytes(16).toString('hex');
    const hash = derive(password, salt).toString('hex');
    transaction(() => {
      db.prepare(`INSERT INTO users VALUES (?, ?, ?, ?)
        ON CONFLICT(username) DO UPDATE SET role=excluded.role, salt=excluded.salt, password_hash=excluded.password_hash`)
        .run(username, role, salt, hash);
      db.prepare('DELETE FROM sessions WHERE username = ?').run(username);
    });
  }

  function authenticate(username, password) {
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    const actual = derive(password, user?.salt || 'reserve-advisor-invalid-user');
    const expected = user ? Buffer.from(user.password_hash, 'hex') : Buffer.alloc(64);
    if (!timingSafeEqual(actual, expected) || !user) return null;
    const token = `${randomUUID()}${randomBytes(32).toString('hex')}`;
    const expires = Date.now() + sessionLifetime * 1000;
    transaction(() => {
      db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
      db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(digest(token), username, expires);
    });
    return { token, username, role: user.role };
  }

  function userFor(token) {
    if (!token) return null;
    return db.prepare(`SELECT users.username, users.role FROM sessions
      JOIN users USING (username) WHERE token_hash = ? AND expires_at > ?`).get(digest(token), Date.now()) || null;
  }

  function logOut(token) {
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(digest(token));
  }

  return { read, version: () => getRevision.get().revision, mutate, setUser, authenticate, userFor, logOut, close: () => db.close() };
}

module.exports = { openStore, AppError, sessionLifetime };
