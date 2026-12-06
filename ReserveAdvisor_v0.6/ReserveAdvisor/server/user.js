'use strict';

const { config } = require('./index');
const { openStore } = require('./store');

try {
  const options = config({ ...process.env, RA_MODE: 'managed' });
  const [username = '', role = 'admin'] = process.argv.slice(2);
  const store = openStore(options.path, 'managed');
  try {
    store.setUser(username, role, process.env.RA_NEW_PASSWORD);
    console.log(`Учётная запись ${username} сохранена с ролью ${role}. Прежние сеансы отозваны.`);
  } finally {
    store.close();
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
