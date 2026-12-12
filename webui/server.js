// WMPF Workbench WebUI 代理服务器（零依赖，Node 18+）
// 用法：node server.js [--remote]
//   默认监听 127.0.0.1:8780；--remote 监听 0.0.0.0（务必配合防火墙仅放行 Tailscale 网段）
// 完全外挂：不读写 WMPFWorkbench-go 仓库任何文件，只读取工作台运行目录的 config.json（取 mcp_token）

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
// 工作台运行目录（截图等落盘文件的白名单根）：
// 优先环境变量 WMPF_WEBUI_WB_DIR；否则按仓库兄弟目录推导（webui -> repo -> ../WMPFWorkbench）
const WB_DIR = process.env.WMPF_WEBUI_WB_DIR || path.resolve(__dirname, '..', '..', 'WMPFWorkbench');
const DUMP_PORT = 8788;   // wxapkg-dump REST API
const MCP_PORT = 18767;   // MCP HTTP server
const LISTEN_PORT = 8780;

const remote = process.argv.includes('--remote');
const host = remote ? '0.0.0.0' : '127.0.0.1';

function readMcpToken() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(WB_DIR, 'data', 'desktop', 'config.json'), 'utf8'));
    return cfg.mcp_token || '';
  } catch (e) { return ''; }
}

function forward(req, res, targetPort, urlPath, extraHeaders) {
  const opts = {
    host: '127.0.0.1', port: targetPort, path: urlPath, method: req.method,
    headers: { ...req.headers, host: `127.0.0.1:${targetPort}`, ...extraHeaders }
  };
  delete opts.headers['connection'];
  const up = http.request(opts, (ur) => {
    const h = { ...ur.headers };
    h['access-control-allow-origin'] = '*';
    h['access-control-allow-headers'] = '*';
    h['access-control-allow-methods'] = 'GET,POST,PUT,DELETE,OPTIONS';
    res.writeHead(ur.statusCode, h);
    ur.pipe(res);
  });
  up.on('error', (e) => {
    res.writeHead(502, { 'Content-Type': 'application/json', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify({ ok: false, error: 'upstream_unreachable', detail: String(e.message) }));
  });
  req.pipe(up);
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1`);
  const p = u.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS'
    });
    return res.end();
  }

  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }

  if (p === '/' || p === '/index.html') {
    try {
      const html = fs.readFileSync(path.join(ROOT, 'webui.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('webui.html 缺失: ' + e.message);
    }
  }

  // MCP token（自动填充前端；本代理默认仅本机可达，--remote 时请自行限网段）
  if (p === '/token' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'access-control-allow-origin': '*' });
    return res.end(JSON.stringify({ token: readMcpToken() }));
  }

  // 转发 MCP（保留会话头与鉴权）
  if (p === '/mcp') {
    const h = {};
    if (req.headers['mcp-session-id']) h['mcp-session-id'] = req.headers['mcp-session-id'];
    return forward(req, res, MCP_PORT, '/mcp', h);
  }

  // 转发 wxapkg-dump REST API： /dump/api/... -> 127.0.0.1:8788/api/...
  if (p.startsWith('/dump/')) {
    const rest = p.slice('/dump'.length) + (u.search || '');
    return forward(req, res, DUMP_PORT, rest, {});
  }

  // 白名单文件读取（截图等落盘路径必须位于 WB_DIR 内）
  if (p === '/file' && req.method === 'GET') {
    const fp = u.searchParams.get('path') || '';
    const norm = path.normalize(fp);
    if (!norm.toLowerCase().startsWith(path.normalize(WB_DIR).toLowerCase())) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: 'path_outside_workbench_dir' }));
    }
    try {
      const data = fs.readFileSync(norm);
      const ext = path.extname(norm).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime, 'access-control-allow-origin': '*' });
      return res.end(data);
    } catch (e) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: 'read_failed', detail: String(e.message) }));
    }
  }

  res.writeHead(404, { 'Content-Type': 'application/json', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify({ ok: false, error: 'not_found', path: p }));
});

server.listen(LISTEN_PORT, host, () => {
  console.log(`WMPF WebUI: http://${host === '0.0.0.0' ? '<本机IP>' : host}:${LISTEN_PORT}`);
  console.log(`  dump -> 127.0.0.1:${DUMP_PORT} | mcp -> 127.0.0.1:${MCP_PORT} | token: ${readMcpToken() ? '已读取' : '未找到(检查 config.json)'}`);
  if (remote) console.log('  注意：--remote 已监听 0.0.0.0，请确保防火墙仅放行 Tailscale 网段(100.64.0.0/10)');
});
