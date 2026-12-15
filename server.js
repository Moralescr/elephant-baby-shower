const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');

const PORT = Number(process.env.PORT) || 3000;
let currentPort = PORT;
const PUBLIC_DIR = path.join(__dirname, 'public');
const STORAGE_ROOT = process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.STORAGE_DIR || __dirname;
const UPLOADS_DIR = path.join(STORAGE_ROOT, 'uploads');
const DATA_DIR = path.join(STORAGE_ROOT, 'data');
const PHOTOS_FILE = path.join(DATA_DIR, 'photos.json');

// Ensure directories exist
fs.mkdirSync(PUBLIC_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });

if (!fs.existsSync(PHOTOS_FILE)) {
  fs.writeFileSync(PHOTOS_FILE, JSON.stringify([], null, 2), 'utf8');
}

function getLocalIp() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost';
}

function loadPhotos() {
  try {
    const raw = fs.readFileSync(PHOTOS_FILE, 'utf8');
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function savePhotos(photos) {
  fs.writeFileSync(PHOTOS_FILE, JSON.stringify(photos, null, 2), 'utf8');
}

// Connected SSE clients for real-time updates
const clients = new Set();

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    res.write(payload);
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.zip': 'application/zip'
};

function makeCrcTable() {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c;
  }
  return table;
}
const crcTable = makeCrcTable();
function getCrc32(buf) {
  if (typeof zlib.crc32 === 'function') {
    return (zlib.crc32(buf) >>> 0);
  }
  let c = -1;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  }
  return (c ^ -1) >>> 0;
}

function createZipArchive(files) {
  const localHeaders = [];
  const centralHeaders = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const crc = getCrc32(file.data);
    const size = file.data.length;

    // Local file header (30 bytes)
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8 filename
    lh.writeUInt16LE(0, 8); // STORE method
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(size, 18);
    lh.writeUInt32LE(size, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localHeaders.push(lh, nameBuf, file.data);

    // Central directory file header (46 bytes)
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(size, 20);
    ch.writeUInt32LE(size, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    centralHeaders.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + file.data.length;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const b of centralHeaders) cdSize += b.length;

  // End of central directory record (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localHeaders, ...centralHeaders, eocd]);
}

function saveDataUrlImage(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    return null;
  }
  const matches = dataUrl.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
  if (!matches) return null;

  const ext = matches[1] === 'jpeg' ? 'jpg' : matches[1];
  const buffer = Buffer.from(matches[2], 'base64');
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const filename = `${id}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, filename), buffer);
  return { id, url: `/uploads/${filename}` };
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  // 1. Server-Sent Events (SSE) endpoint for real-time photo stream
  if (req.method === 'GET' && url.pathname === '/api/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  // 2. Server info (local IP for QR code)
  if (req.method === 'GET' && url.pathname === '/api/info') {
    const ip = getLocalIp();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ip, port: currentPort, defaultUrl: `http://${ip}:${currentPort}` }));
    return;
  }

  // 3. List all photos
  if (req.method === 'GET' && url.pathname === '/api/photos') {
    const photos = loadPhotos();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(photos));
    return;
  }

  // 3b. Download all photos as ZIP (Password protected: 1234567890)
  if (req.method === 'GET' && url.pathname === '/api/download-all') {
    try {
      const password = (url.searchParams.get('password') || '').trim();
      if (password !== '1234567890') {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Contraseña incorrecta. Verifica e intenta de nuevo.' }));
        return;
      }

      const photos = loadPhotos();
      if (photos.length === 0) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Aún no hay fotos en el álbum para descargar.' }));
        return;
      }

      const filesToZip = [];
      const usedNames = new Set();

      photos.forEach((photo, idx) => {
        const filename = path.basename(photo.url || '');
        const filePath = path.join(UPLOADS_DIR, filename);
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const ext = path.extname(filename).toLowerCase() || '.jpg';
          const rawAuthor = String(photo.author || 'Invitado')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-zA-Z0-9_-]/g, '_')
            .slice(0, 25) || 'Invitado';

          let zipName = `Madisson-${String(idx + 1).padStart(3, '0')}-${rawAuthor}${ext}`;
          let counter = 1;
          while (usedNames.has(zipName)) {
            zipName = `Madisson-${String(idx + 1).padStart(3, '0')}-${rawAuthor}-${counter}${ext}`;
            counter++;
          }
          usedNames.add(zipName);

          try {
            const data = fs.readFileSync(filePath);
            filesToZip.push({ name: zipName, data });
          } catch (e) {
            console.error(`Error leyendo ${filePath}:`, e);
          }
        }
      });

      if (filesToZip.length === 0) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'No se encontraron archivos de fotos en el servidor.' }));
        return;
      }

      const zipBuffer = createZipArchive(filesToZip);
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="Baby-Shower-Madisson-Fotos.zip"',
        'Content-Length': zipBuffer.length,
        'Cache-Control': 'no-cache'
      });
      res.end(zipBuffer);
      return;
    } catch (err) {
      console.error('Error generando zip en servidor:', err);
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Error interno al generar el archivo ZIP.' }));
      return;
    }
  }

  // 4. Upload single or multiple photos (JSON with images[] or imageData)
  if (req.method === 'POST' && url.pathname === '/api/photos') {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      // Allow up to 150MB for multi-photo high-res uploads
      if (body.length > 150 * 1024 * 1024) {
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        const payload = JSON.parse(body);
        const cleanAuthor = (payload.author || 'Invitado especial').trim().slice(0, 50) || 'Invitado especial';
        const cleanCaption = (payload.caption || '').trim().slice(0, 220);
        const allowedFrames = ['elephant-stars', 'elephant-balloons', 'elephant-floral', 'elephant-clouds', 'classic-pastel'];
        const cleanFrame = allowedFrames.includes(payload.frame) ? payload.frame : 'elephant-stars';

        const rawImages = Array.isArray(payload.images)
          ? payload.images
          : (payload.imageData ? [payload.imageData] : []);

        if (rawImages.length === 0) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Selecciona al menos una imagen válida' }));
          return;
        }

        const createdPhotos = [];
        for (const dataUrl of rawImages) {
          const saved = saveDataUrlImage(dataUrl);
          if (saved) {
            createdPhotos.push({
              id: saved.id,
              url: saved.url,
              author: cleanAuthor,
              caption: cleanCaption,
              frame: cleanFrame,
              createdAt: new Date().toISOString()
            });
          }
        }

        if (createdPhotos.length === 0) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Formato de imagen no soportado' }));
          return;
        }

        const photos = loadPhotos();
        // Prepend in reverse so the first selected appears cleanly or newest first
        for (let i = createdPhotos.length - 1; i >= 0; i--) {
          photos.unshift(createdPhotos[i]);
          broadcast('new-photo', createdPhotos[i]);
        }
        savePhotos(photos);

        res.writeHead(201, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ photos: createdPhotos }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Error al guardar las fotos' }));
      }
    });
    return;
  }

  // 5. Serve uploaded images
  if (req.method === 'GET' && url.pathname.startsWith('/uploads/')) {
    const safeName = path.basename(url.pathname);
    const filePath = path.join(UPLOADS_DIR, safeName);
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  // 6. Serve static files from /public
  let reqPath = url.pathname === '/' ? '/index.html' : url.pathname;
  if (reqPath === '/elefante-madisson.jpg') {
    reqPath = '/elefante-madisson.png';
  }
  const filePath = path.join(PUBLIC_DIR, path.normalize(reqPath).replace(/^(\.\.[\/\\])+/, ''));
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

function startServer(portToTry) {
  currentPort = portToTry;
  server.listen(portToTry, '0.0.0.0', () => {
    const ip = getLocalIp();
    console.log(`🐘 Baby Shower de Madisson corriendo en:`);
    console.log(`   Local:     http://localhost:${portToTry}`);
    console.log(`   Red Wi-Fi: http://${ip}:${portToTry}`);
  });
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    startServer(currentPort + 1);
  } else {
    throw err;
  }
});

startServer(Number(process.env.PORT) || 3000);

