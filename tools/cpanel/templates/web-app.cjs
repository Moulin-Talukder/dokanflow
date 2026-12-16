'use strict';
// Passenger startup file of the web app.
const { fail, prepare } = require('./startup.cjs');

const { limit } = prepare('web', { needsSettings: false, heapMb: 256 });
// Some servers set HOSTNAME to their own name; Next.js would try to listen on it.
process.env.HOSTNAME = '127.0.0.1';
import('./bundle/apps/web/server.js').then(
  () => {
    console.log(`DokanFlow web started (Node ${process.version}, heap limit ${limit} MB)`);
  },
  (error) => {
    console.error(error);
    fail('see the error above');
  },
);
