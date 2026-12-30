/* The fastest of 8 connections to the database, in milliseconds. */
const net = require('net');
const host = new URL(process.env.U).hostname;
(async () => {
  let best = Infinity;
  for (let i = 0; i < 8; i++) {
    const t = performance.now();
    await new Promise((done, fail) => {
      const s = net.connect(5432, host, () => (s.destroy(), done()));
      s.on('error', fail);
    });
    best = Math.min(best, performance.now() - t);
  }
  console.log(Math.round(best));
})();
