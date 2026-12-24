import { app, BrowserWindow } from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = dirname(fileURLToPath(import.meta.url));
const htmlPath = join(appRoot, 'dist', 'index.html');
const screenshotIndex = process.argv.indexOf('--screenshot');
const screenshotArgument = screenshotIndex >= 0 ? process.argv[screenshotIndex + 1] : undefined;
const screenshotMode = screenshotIndex >= 0;

if (screenshotMode && (!screenshotArgument || screenshotArgument.startsWith('--'))) {
  throw new Error('Uso: electron . --screenshot <archivo.png>');
}
if (!existsSync(htmlPath)) {
  throw new Error('No se encuentra la web compilada. Ejecuta npm run build antes de iniciar la aplicación.');
}

function createWindow() {
  return new BrowserWindow({
    width: 1440,
    height: 920,
    show: false,
    backgroundColor: '#f7f8fa',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
}

async function runScreenshot() {
  const output = resolve(process.cwd(), screenshotArgument);
  const window = createWindow();
  window.webContents.setBackgroundThrottling(false);
  try {
    await window.loadFile(htmlPath);
    window.showInactive();
    await window.webContents.executeJavaScript(`new Promise((resolve) => {
      let frames = 120;
      const draw = () => frames-- <= 0 ? resolve(true) : requestAnimationFrame(draw);
      requestAnimationFrame(draw);
    })`);
    const image = await window.webContents.capturePage();
    const png = image.toPNG();
    if (png.length < 8 || !png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
      throw new Error('Electron no produjo una imagen PNG válida.');
    }
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, png);
    console.log(`Captura guardada en ${output} (${png.length} bytes).`);
  } finally {
    if (!window.isDestroyed()) window.close();
    app.quit();
  }
}

async function run() {
  if (screenshotMode) {
    await runScreenshot();
    return;
  }
  const window = createWindow();
  await window.loadFile(htmlPath);
  window.show();
}

app.whenReady().then(run).catch((error) => {
  console.error(error);
  app.exit(1);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
