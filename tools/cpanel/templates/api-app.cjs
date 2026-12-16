'use strict';
// Passenger startup file of the API.
const { fail, prepare } = require('./startup.cjs');

const { limit } = prepare('API', { needsSettings: true, heapMb: 256 });
import('./bundle/node_modules/@dokanflow/api/dist/main.js').then(
  () => {
    console.log(`DokanFlow API started (Node ${process.version}, heap limit ${limit} MB)`);
  },
  (error) => {
    console.error(error);
    fail('see the error above');
  },
);
