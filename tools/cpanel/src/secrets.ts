/** `pnpm cpanel:secrets`: creates .env.cpanel with strong random secrets. Safe to re-run. */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fillSecrets, PACKAGE_DIR, runMain, SETTINGS_FILE, writePrivate } from './settings.ts';

runMain(() => {
  const source = existsSync(SETTINGS_FILE)
    ? SETTINGS_FILE
    : resolve(PACKAGE_DIR, 'cpanel.env.example');
  const { text, generated } = fillSecrets(readFileSync(source, 'utf8'));
  writePrivate(SETTINGS_FILE, text);
  console.log(
    generated.length > 0
      ? `Generated ${generated.join(', ')}.`
      : 'Every secret already has a value; nothing changed.',
  );
  console.log(`They are in ${SETTINGS_FILE} (readable only by you, ignored by git).`);
  console.log('Next: open that file and paste NEON_ADMIN_URL and REDIS_URL.');
});
