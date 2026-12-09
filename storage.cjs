'use strict';

const {mkdirSync, readFileSync, readdirSync} = require('node:fs');
const {homedir} = require('node:os');
const {isAbsolute, join} = require('node:path');
const {DatabaseSync} = require('node:sqlite');

function openStorage() {
  const directory = process.env.SHUTTLE_DATA_DIR || join(homedir(), '.shuttle-club-247');
  if (!isAbsolute(directory)) throw new Error('SHUTTLE_DATA_DIR must be an absolute private directory.');
  process.umask(0o077);
  mkdirSync(directory, {recursive:true, mode:0o700});
  const db = new DatabaseSync(join(directory, 'tournament.sqlite'));
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

  function transaction(callback) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = callback();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  transaction(() => {
    db.exec('CREATE TABLE IF NOT EXISTS hostinger_migrations (filename TEXT PRIMARY KEY)');
    db.exec('CREATE TABLE IF NOT EXISTS hostinger_attachments (key TEXT PRIMARY KEY, body BLOB NOT NULL, ext TEXT NOT NULL)');
    const migrationDirectory = join(__dirname, 'dist', 'server', 'drizzle');
    const applied = db.prepare('SELECT 1 FROM hostinger_migrations WHERE filename=?');
    const record = db.prepare('INSERT INTO hostinger_migrations (filename) VALUES (?)');
    for (const filename of readdirSync(migrationDirectory).filter(name => name.endsWith('.sql')).sort()) {
      if (applied.get(filename)) continue;
      db.exec(readFileSync(join(migrationDirectory, filename), 'utf8'));
      record.run(filename);
    }
  });

  function prepare(sql, args = []) {
    const statement = db.prepare(sql);
    const all = () => ({results:statement.all(...args)});
    const run = () => ({meta:{changes:Number(statement.run(...args).changes)}});
    return {
      bind:(...parameters) => prepare(sql, parameters),
      first:() => statement.get(...args),
      all,
      run,
      execute:() => statement.columns().length ? all() : run()
    };
  }

  return {
    DB:{prepare,batch:statements => transaction(() => statements.map(statement => statement.execute()))},
    BUCKET:{
      put(key, bytes, options) {
        db.prepare('INSERT OR IGNORE INTO hostinger_attachments (key,body,ext) VALUES (?,?,?)')
          .run(key, bytes, options.customMetadata.ext);
      },
      get(key) {
        const row = db.prepare('SELECT body,ext FROM hostinger_attachments WHERE key=?').get(key);
        return row ? {body:row.body, customMetadata:{ext:row.ext}} : null;
      }
    }
  };
}

module.exports = {openStorage};
