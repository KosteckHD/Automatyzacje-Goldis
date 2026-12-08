const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseEnv } = require('node:util');

// First installation only: never replace keys belonging to an existing database.
try {
  const envFile = process.argv[2];
  if (!envFile) throw Error('USAGE: node deploy/secrets/init-production.cjs /etc/goldis/env.production');
  const values = parseEnv(fs.readFileSync(envFile, 'utf8'));
  const dir = values.GOLDIS_SECRETS_DIR;
  if (!dir || !path.isAbsolute(dir) || path.resolve(dir) === path.parse(dir).root) throw Error('GOLDIS_SECRETS_DIR_INVALID');
  const user = values.GOLDIS_ADMIN_USER?.trim();
  const password = values.GOLDIS_ADMIN_PASSWORD;
  if (!user || user.length > 128 || /[\x00-\x1f\x7f]/.test(user) || !password || [...password].length < 15 || [...password].length > 1024 || Buffer.byteLength(password) > 4096 || /^(replace_with_local_password|change_me|change-me|changeme|password|password123|letmein|qwerty|123456789012345)$/i.test(password)) throw Error('ADMIN_CREDENTIALS_INVALID');
  const hex = () => crypto.randomBytes(32).toString('hex');
  const keyring = () => Buffer.from(JSON.stringify({1: crypto.randomBytes(32).toString('base64')})).toString('base64');
  const secrets = {};
  for (const name of ['database', 'migrator_db', 'api_db', 'worker_db', 'enrichment_db', 'commission_db', 'redis_api', 'redis_worker', 'redis_commission']) secrets[`${name}_password`] = hex();
  for (const role of ['migrator', 'api', 'worker', 'enrichment', 'commission']) secrets[`database_url_${role}`] = `postgres://goldis_${role}:${secrets[`${role}_db_password`]}@postgres:5432/goldis`;
  for (const role of ['api', 'worker', 'commission']) secrets[`redis_url_${role}`] = `redis://goldis_${role}:${secrets[`redis_${role}_password`]}@redis:6379/0`;
  for (const name of ['session_secret', 'login_rate_limit_secret', 'privileged_action_binding_key', 'worker_auth_secret', 'import_parser_secret', 'commission_engine_secret', 'registry_cache_key']) secrets[name] = hex();
  for (const name of ['pesel_keyring', 'artifact_keyring', 'auth_mail_keyring']) secrets[name] = keyring();
  secrets.worker_staging_key = crypto.randomBytes(32).toString('base64url');
  secrets.admin_user = user;
  secrets.admin_password = password;
  for (const name of ['pzu_login', 'pzu_password', 'compensa_login', 'compensa_password', 'resend_api_key']) secrets[name] = '';
  fs.mkdirSync(dir, {mode: 0o700});
  for (const [name, value] of Object.entries(secrets)) fs.writeFileSync(path.join(dir, name), value, {mode: 0o600, flag: 'wx'});
  console.log('PRODUCTION_SECRETS_CREATED');
} catch (error) {
  console.error(error.code === 'EEXIST' ? 'SECRETS_DIRECTORY_ALREADY_EXISTS: existing secrets were not overwritten' : error.message);
  process.exitCode = 1;
}
