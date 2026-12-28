const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, 'dist');
const apiOrigin = process.env.API_ORIGIN || 'http://localhost:3000';
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

function sendError(res, status, code, message) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ data: null, error: { code, message } }));
}

function requestPath(url) {
  try {
    return decodeURIComponent((url || '/').split('?')[0] || '/');
  } catch {
    return null;
  }
}

function createApp({ staticRoot = root, upstreamOrigin = apiOrigin } = {}) {
  const resolvedRoot = path.resolve(staticRoot);
  return http.createServer((req, res) => {
    void handleRequest(req, res, { staticRoot: resolvedRoot, upstreamOrigin }).catch(() => sendError(res, 500, 'WEB_SERVICE_ERROR', '服务暂时不可用，请稍后再试'));
  });
}

async function handleRequest(req, res, { staticRoot, upstreamOrigin }) {
  const rawUrl = req.url || '/';
  const pathname = requestPath(rawUrl);
  if (!pathname) return sendError(res, 400, 'REQUEST_INVALID', '请求格式无效');

  if (pathname.startsWith('/api/')) {
    let body = '';
    for await (const chunk of req) body += chunk;
    let upstream;
    try {
      upstream = await fetch(`${upstreamOrigin.replace(/\/$/, '')}${rawUrl}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
    } catch {
      return sendError(res, 502, 'UPSTREAM_UNAVAILABLE', '服务暂时不可用，请稍后再试');
    }
    const headers = {};
    upstream.headers.forEach((value, key) => { headers[key] = value; });
    const setCookies = upstream.headers.getSetCookie?.();
    if (setCookies?.length) headers['set-cookie'] = setCookies;
    res.writeHead(upstream.status, headers);
    return res.end(Buffer.from(await upstream.arrayBuffer()));
  }

  const requested = pathname === '/' || pathname === '//' ? '/index.html' : pathname;
  const file = path.resolve(staticRoot, `.${requested}`);
  if (file !== staticRoot && !file.startsWith(`${staticRoot}${path.sep}`)) { res.writeHead(404); return res.end('Not found'); }
  let stat;
  try {
    stat = await fs.promises.stat(file);
  } catch {
    res.writeHead(404); return res.end('Not found');
  }
  if (!stat.isFile()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  const stream = fs.createReadStream(file);
  stream.on('error', () => { if (res.headersSent) res.destroy(); else sendError(res, 500, 'STATIC_UNAVAILABLE', '页面暂时不可用，请稍后再试'); });
  return stream.pipe(res);
}

if (require.main === module) {
  const port = Number(process.env.WEB_PORT || 4173);
  createApp().listen(port, () => console.log(`web listening on http://localhost:${port}`));
}

module.exports = { createApp };
