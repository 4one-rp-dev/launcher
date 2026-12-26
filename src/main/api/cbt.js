'use strict';

const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');

const origin = 'https://212.41.15.17';

// Доверие только для этого адреса. Не изменяем системное хранилище и проверку TLS в Electron.
function requestCbt(url, { method = 'GET', headers, body, signal }) {
  return new Promise((resolve, reject) => {
    if (new URL(url).origin !== origin) return reject(new Error('Unknown CBT origin'));
    const request = https.request(url, {
      agent: false, method, headers, signal, rejectUnauthorized: true,
      ca: fs.readFileSync(path.join(__dirname, 'cbt.crt')),
    }, res => {
      const status = res.statusCode;
      if (status >= 300 && status < 400) {
        res.resume();
        return reject(new Error('Unexpected redirect'));
      }
      const chunks = [];
      let size = 0;
      res.on('error', reject);
      res.on('data', part => {
        size += part.length;
        if (size > 2 * 1024 * 1024) return res.destroy(new Error('Core response too large'));
        chunks.push(part);
      });
      res.on('end', () => resolve({
        status, ok: status >= 200 && status < 300,
        json: async () => JSON.parse(Buffer.concat(chunks).toString('utf8')),
      }));
    });
    request.on('error', reject);
    request.end(body);
  });
}

module.exports = { origin, requestCbt };
