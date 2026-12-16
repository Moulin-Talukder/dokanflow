'use strict';
// Passenger startup file of the web app.
const { describeLimit, fail, prepare } = require('./startup.cjs');

const { limit } = prepare('web', {
  needsSettings: false,
  hint: 'Set NODE_OPTIONS to --max-old-space-size=256 for this app in cPanel (guide, step 5).',
});
// Some servers set HOSTNAME to their own name; Next.js would try to listen on it.
process.env.HOSTNAME = '127.0.0.1';
import('./bundle/apps/web/server.js').then(
  () => {
    console.log(`DokanFlow web started (Node ${process.version}, ${describeLimit(limit)})`);
  },
  (error) => {
    console.error(error);
    fail('see the error above');
  },
);
