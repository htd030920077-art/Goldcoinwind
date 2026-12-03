import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const player = await readFile(new URL('index.html', root), 'utf8');
const rules = await readFile(new URL('firestore.rules', root), 'utf8');
let admin = await readFile(new URL('adminandanh.html', root), 'utf8');
// Authentication stays separate: Telegram for players, email for administrators.
const modules = ['payments.js', 'shared-store.js', 'firebase-config.js', 'assets.js',
  'spark-domain.js', 'spark-investments.js', 'spark-launch.js', 'spark-payments.js',
  'spark-extensions.js', 'spark-review.js', 'spark-repository.js', 'ledger-events.js', 'bep20-client.js'];

for (const name of modules) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp('<script data-source="' + escaped + '">[\\s\\S]*?</script>');
  const source = player.match(pattern)?.[0];
  if (!source || !pattern.test(admin)) throw Error('Missing shared module: ' + name);
  admin = admin.replace(pattern, () => source);
}
const rulePattern = /window\.GWSparkBundledRules="(?:[^"\\]|\\.)*";/;
if (!rulePattern.test(admin)) throw Error('Missing bundled admin rules');
admin = admin.replace(rulePattern, () => 'window.GWSparkBundledRules=' + JSON.stringify(rules) + ';');
await writeFile(new URL('adminandanh.html', root), admin);
console.log('Updated shared financial modules and rules in ' + fileURLToPath(new URL('adminandanh.html', root)));
