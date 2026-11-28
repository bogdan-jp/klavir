// Mali lokalni server za probu na računaru: node server.js  ->  http://localhost:8080
const http = require('http');
const fs = require('fs');
const path = require('path');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const root = __dirname;
http.createServer((req, res) => {
  // samo lokalno: log sa računara se snima direktno u folder logs/
  if (req.method === 'POST' && req.url === '/save-log') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      fs.mkdirSync(path.join(root, 'logs'), { recursive: true });
      const name = 'klavir-log-local-' + Date.now() + '.json';
      fs.writeFileSync(path.join(root, 'logs', name), Buffer.concat(chunks));
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('logs/' + name);
    });
    return;
  }
  const url = decodeURIComponent(req.url.split('?')[0]);
  const file = path.join(root, url === '/' ? 'index.html' : url);
  if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Nema'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(process.env.PORT || 8080, () => console.log('Klavir: http://localhost:' + (process.env.PORT || 8080)));
