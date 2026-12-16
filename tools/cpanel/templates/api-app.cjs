'use strict';
// Passenger startup file of the API.
const { describeLimit, fail, prepare } = require('./startup.cjs');

const { limit } = prepare('API', {
  needsSettings: true,
  hint: 'Set NODE_OPTIONS to --max-old-space-size=256 for this app in cPanel (guide, step 5).',
});
import('./bundle/node_modules/@dokanflow/api/dist/main.js').then(
  () => {
    console.log(`DokanFlow API started (Node ${process.version}, ${describeLimit(limit)})`);
  },
  (error) => {
    console.error(error);
    fail('see the error above');
  },
);
