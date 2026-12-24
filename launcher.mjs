import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.join(appRoot, 'dist');
const screenshotIndex = process.argv.indexOf('--screenshot');
const screenshotPath = screenshotIndex >= 0 ? process.argv[screenshotIndex + 1] : undefined;
const browserPath = process.env.BROWSER_BIN ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const screenshotWidth = Math.min(3840, Math.max(320, Number(process.env.SCREENSHOT_WIDTH) || 1440));
const screenshotHeight = Math.min(2160, Math.max(320, Number(process.env.SCREENSHOT_HEIGHT) || 920));
const mimeTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
};

if (screenshotIndex >= 0 && (!screenshotPath || screenshotPath.startsWith('--'))) {
  throw new Error('Uso: node launcher.mjs --screenshot <archivo.png>');
}
if (!existsSync(path.join(siteRoot, 'index.html'))) {
  throw new Error('No se encuentra la web compilada. Ejecuta npm run build antes de iniciar Trama.');
}
if (!existsSync(browserPath) && browserPath.includes(path.sep)) {
  throw new Error(`No se encontró el navegador: ${browserPath}. Configura BROWSER_BIN con la ruta de Edge o Chromium.`);
}

const server = createServer(async (request, response) => {
  const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
  let requestedPath;
  try { requestedPath = decodeURIComponent(requestUrl.pathname); } catch {
    response.writeHead(400).end('Ruta no válida');
    return;
  }
  const candidate = path.resolve(siteRoot, `.${requestedPath}`);
  if (candidate !== siteRoot && !candidate.startsWith(`${siteRoot}${path.sep}`)) {
    response.writeHead(403).end('Acceso denegado');
    return;
  }
  let filePath = candidate;
  try {
    const details = await stat(filePath);
    if (details.isDirectory()) filePath = path.join(filePath, 'index.html');
  } catch {
    if (path.extname(candidate)) {
      response.writeHead(404).end('No encontrado');
      return;
    }
    filePath = path.join(siteRoot, 'index.html');
  }
  try {
    const contents = await readFile(filePath);
    response.writeHead(200, { 'Content-Type': mimeTypes[path.extname(filePath)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    response.end(contents);
  } catch {
    response.writeHead(404).end('No encontrado');
  }
});

await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const address = server.address();
if (!address || typeof address === 'string') throw new Error('No se pudo iniciar el servidor local.');
const url = `http://127.0.0.1:${address.port}/`;

if (screenshotPath) {
  const output = path.resolve(process.cwd(), screenshotPath);
  const profile = path.join(appRoot, '.screenshot-profile');
  await mkdir(path.dirname(output), { recursive: true });
  await rm(profile, { recursive: true, force: true });
  await mkdir(profile, { recursive: true });
  let result;
  try {
    result = await new Promise((resolve, reject) => {
      const browser = spawn(browserPath, [
        `--user-data-dir=${profile}`, '--headless=new', '--disable-gpu', '--disable-extensions', '--disable-background-networking',
        '--disable-renderer-backgrounding', '--hide-scrollbars', '--run-all-compositor-stages-before-draw',
        '--virtual-time-budget=2200', `--window-size=${screenshotWidth},${screenshotHeight}`, `--screenshot=${output}`, '--no-first-run',
        '--no-default-browser-check', url,
      ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      let stderr = '';
      browser.stderr.setEncoding('utf8');
      browser.stderr.on('data', (chunk) => { stderr += chunk; });
      const timer = setTimeout(() => { browser.kill(); reject(new Error('El navegador tardó demasiado al crear la captura.')); }, 30000);
      browser.once('error', (error) => { clearTimeout(timer); reject(error); });
      browser.once('close', (status) => { clearTimeout(timer); resolve({ status, stderr }); });
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(profile, { recursive: true, force: true });
  }
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || `El navegador terminó con el código ${result.status}.`);
  const image = await readFile(output);
  if (image.length < 8 || !image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    throw new Error('El navegador no creó una captura PNG válida.');
  }
  console.log(`Captura guardada en ${output} (${image.length} bytes).`);
} else {
  const browser = spawn(browserPath, [url], { detached: true, stdio: 'ignore', windowsHide: false });
  browser.once('error', (error) => { server.close(); console.error(error.message); process.exitCode = 1; });
  browser.unref();
  console.log(`Trama está abierta en ${url}. Cierra la ventana para terminar.`);
}
