const photoGrid = document.getElementById('photoGrid');
const emptyState = document.getElementById('emptyState');
const photoCount = document.getElementById('photoCount');
const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');

// Dialog elements
const uploadDialog = document.getElementById('uploadDialog');
const qrDialog = document.getElementById('qrDialog');
const lightboxDialog = document.getElementById('lightboxDialog');
const downloadDialog = document.getElementById('downloadDialog');

// Download modal elements
const openDownloadBtn = document.getElementById('openDownloadBtn');
const downloadForm = document.getElementById('downloadForm');
const downloadPasswordInput = document.getElementById('downloadPasswordInput');
const downloadError = document.getElementById('downloadError');
const downloadSuccess = document.getElementById('downloadSuccess');
const submitDownloadBtn = document.getElementById('submitDownloadBtn');
const cancelDownloadBtn = document.getElementById('cancelDownloadBtn');

// Upload form elements
const uploadForm = document.getElementById('uploadForm');
const photoInput = document.getElementById('photoInput');
const selectedPhotosSection = document.getElementById('selectedPhotosSection');
const selectedCountBadge = document.getElementById('selectedCountBadge');
const multiPreviewGrid = document.getElementById('multiPreviewGrid');
const clearAllPhotosBtn = document.getElementById('clearAllPhotosBtn');
const authorInput = document.getElementById('authorInput');
const captionInput = document.getElementById('captionInput');
const uploadError = document.getElementById('uploadError');
const submitUploadBtn = document.getElementById('submitUploadBtn');

// QR elements
const qrContainer = document.getElementById('qrContainer');
const qrUrlInput = document.getElementById('qrUrlInput');
const copyUrlBtn = document.getElementById('copyUrlBtn');

// Lightbox elements
const lightboxImg = document.getElementById('lightboxImg');
const lightboxBlurBg = document.getElementById('lightboxBlurBg');
const lightboxAuthor = document.getElementById('lightboxAuthor');
const lightboxCaption = document.getElementById('lightboxCaption');
const toggleAutoplayBtn = document.getElementById('toggleAutoplayBtn');
const fullscreenBtn = document.getElementById('fullscreenBtn');
const slideshowQrContainer = document.getElementById('slideshowQrContainer');
const presentationFrameBox = document.getElementById('presentationFrameBox');
const frameRibbonText = document.getElementById('frameRibbonText');
const frameTopCrest = document.getElementById('frameTopCrest');

// Frame style radio selectors (Fallback for browsers without CSS :has() support)
if (!CSS.supports('selector(:has(*))')) {
  document.querySelectorAll('input[name="frameStyle"]').forEach(radio => {
    radio.addEventListener('change', () => {
      document.querySelectorAll('.frame-option').forEach(el => el.classList.remove('is-selected'));
      radio.closest('.frame-option')?.classList.add('is-selected');
    });
  });
}

let photos = [];
let currentLightboxIndex = 0;
let autoplayTimer = null;
let selectedImages = []; // Array of compressed base64 dataURLs

// Fallback for browsers without <dialog closedby="any"> support (per modern-web-guidance)
if (!('closedBy' in HTMLDialogElement.prototype)) {
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    dialog.addEventListener('click', (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const isDialogContent = (
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width
      );
      if (isDialogContent) return;
      dialog.close();
    });
  }
}

function formatTime(isoString) {
  try {
    const date = new Date(isoString);
    return date.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function updateUIState() {
  photoCount.textContent = String(photos.length);
  emptyState.hidden = photos.length > 0;
}

function createPhotoCard(photo, index) {
  const article = document.createElement('article');
  article.className = 'photo-card';
  article.dataset.id = photo.id;
  article.innerHTML = `
    <div class="photo-img-wrap">
      <img src="${escapeHtml(photo.url)}" alt="Foto subida por ${escapeHtml(photo.author)}" loading="lazy" width="400" height="400">
    </div>
    <div class="photo-body">
      <div class="photo-header">
        <span class="photo-author">
          <img src="/elefante-madisson.png" alt="" class="mini-elephant-avatar" loading="lazy" width="22" height="23">
          ${escapeHtml(photo.author)}
        </span>
        <time class="photo-time">${formatTime(photo.createdAt)}</time>
      </div>
      ${photo.caption ? `<p class="photo-caption">${escapeHtml(photo.caption)}</p>` : ''}
    </div>
  `;
  article.addEventListener('click', () => {
    const idx = photos.findIndex(p => p.id === photo.id);
    openLightbox(idx >= 0 ? idx : index, false);
  });
  return article;
}

function renderAllPhotos() {
  photoGrid.innerHTML = '';
  photos.forEach((photo, idx) => {
    photoGrid.appendChild(createPhotoCard(photo, idx));
  });
  updateUIState();
}

function prependNewPhoto(photo) {
  if (photos.some(p => p.id === photo.id)) return;
  photos.unshift(photo);
  const card = createPhotoCard(photo, 0);
  photoGrid.prepend(card);
  updateUIState();

  if (lightboxDialog.open && autoplayTimer) {
    currentLightboxIndex = 0;
    updateLightboxSlide();
  }
}

async function fetchPhotos() {
  try {
    const res = await fetch('/api/photos');
    if (res.ok) {
      photos = await res.json();
      renderAllPhotos();
    }
  } catch (err) {
    console.error('Error cargando fotos:', err);
  }
}

function connectRealTimeStream() {
  const evtSource = new EventSource('/api/stream');

  evtSource.addEventListener('connected', () => {
    statusDot.style.background = '#2ecc71';
    statusText.textContent = 'Álbum en Vivo';
  });

  evtSource.addEventListener('new-photo', (event) => {
    try {
      const photo = JSON.parse(event.data);
      prependNewPhoto(photo);
    } catch (e) {
      console.error('Error procesando foto en tiempo real:', e);
    }
  });

  evtSource.onerror = () => {
    statusDot.style.background = '#f39c12';
    statusText.textContent = 'Reconectando...';
  };
}

// Preserve high/original quality (up to 4K 3840px at 95% JPEG quality, or untouched original if already <= 4MB JPEG/PNG/WebP)
function compressImageFile(file, maxDimension = 3840, quality = 0.95) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = e.target.result;
      // If it's already a standard web image <= 4MB, keep the exact original bytes (0% quality loss)
      if (
        ['image/jpeg', 'image/png', 'image/webp'].includes(file.type) &&
        file.size <= 4 * 1024 * 1024
      ) {
        resolve(dataUrl);
        return;
      }
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('No se pudo leer la imagen'));
      img.src = dataUrl;
    };
    reader.onerror = () => reject(new Error('Error leyendo archivo'));
    reader.readAsDataURL(file);
  });
}

function renderSelectedPreviews() {
  multiPreviewGrid.innerHTML = '';
  const count = selectedImages.length;

  if (count === 0) {
    selectedPhotosSection.hidden = true;
    submitUploadBtn.textContent = 'Publicar en Vivo ✨';
    return;
  }

  selectedPhotosSection.hidden = false;
  selectedCountBadge.textContent = count === 1 ? '1 foto seleccionada' : `${count} fotos seleccionadas`;
  submitUploadBtn.textContent = count === 1 ? 'Publicar 1 Foto ✨' : `Publicar ${count} Fotos ✨`;

  selectedImages.forEach((dataUrl, idx) => {
    const item = document.createElement('div');
    item.className = 'preview-thumb-item';
    item.innerHTML = `
      <img src="${dataUrl}" alt="Vista previa ${idx + 1}">
      <button type="button" class="remove-thumb-btn" aria-label="Quitar foto ${idx + 1}">✕</button>
    `;
    item.querySelector('.remove-thumb-btn').addEventListener('click', () => {
      selectedImages.splice(idx, 1);
      renderSelectedPreviews();
    });
    multiPreviewGrid.appendChild(item);
  });
}

function openUploadModal() {
  uploadError.hidden = true;
  uploadDialog.showModal();
}

document.getElementById('openUploadBtn').addEventListener('click', openUploadModal);
document.getElementById('emptyUploadBtn').addEventListener('click', openUploadModal);
document.getElementById('cancelUploadBtn').addEventListener('click', () => uploadDialog.close());

clearAllPhotosBtn.addEventListener('click', () => {
  selectedImages = [];
  photoInput.value = '';
  renderSelectedPreviews();
});

photoInput.addEventListener('change', async () => {
  const files = Array.from(photoInput.files || []);
  if (files.length === 0) return;

  uploadError.hidden = true;
  submitUploadBtn.disabled = true;
  submitUploadBtn.textContent = 'Procesando fotos...';

  try {
    const compressedBatch = await Promise.all(files.map(file => compressImageFile(file)));
    selectedImages.push(...compressedBatch);
    photoInput.value = '';
    renderSelectedPreviews();
  } catch (err) {
    uploadError.textContent = 'Algunas fotos no se pudieron procesar. Intenta con otras imágenes.';
    uploadError.hidden = false;
  } finally {
    submitUploadBtn.disabled = false;
    renderSelectedPreviews();
  }
});

uploadForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (selectedImages.length === 0) {
    uploadError.textContent = 'Por favor selecciona al menos una foto para subir.';
    uploadError.hidden = false;
    return;
  }

  submitUploadBtn.disabled = true;
  submitUploadBtn.textContent = selectedImages.length > 1
    ? `Subiendo ${selectedImages.length} fotos... 🐘`
    : 'Subiendo foto... 🐘';
  uploadError.hidden = true;

  try {
    const enteredAuthor = authorInput.value.trim();
    const selectedFrame = document.querySelector('input[name="frameStyle"]:checked')?.value || 'elephant-stars';
    const res = await fetch('/api/photos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        author: enteredAuthor || 'Invitado especial',
        caption: captionInput.value.trim(),
        frame: selectedFrame,
        images: selectedImages
      })
    });

    if (!res.ok) {
      throw new Error('Error al subir las fotos');
    }

    const result = await res.json();
    const createdList = Array.isArray(result.photos) ? result.photos : [result];
    for (let i = createdList.length - 1; i >= 0; i--) {
      prependNewPhoto(createdList[i]);
    }

    if (enteredAuthor) {
      localStorage.setItem('madisson_guest_name', enteredAuthor);
    }

    captionInput.value = '';
    photoInput.value = '';
    selectedImages = [];
    renderSelectedPreviews();
    uploadDialog.close();
  } catch (err) {
    uploadError.textContent = 'Hubo un problema al subir tus fotos. Intenta de nuevo.';
    uploadError.hidden = false;
  } finally {
    submitUploadBtn.disabled = false;
    renderSelectedPreviews();
  }
});

// QR Code modal interactions
function updateQrDisplay(url) {
  const cleanUrl = url.trim() || window.location.origin;
  if (window.renderQrSvg) {
    const svg = window.renderQrSvg(cleanUrl);
    if (qrContainer) qrContainer.innerHTML = svg;
    if (slideshowQrContainer) slideshowQrContainer.innerHTML = svg;
  }
}

async function initServerUrlForQr() {
  try {
    const res = await fetch('/api/info');
    if (res.ok) {
      const info = await res.json();
      const targetUrl = window.location.hostname === 'localhost' ? info.defaultUrl : window.location.origin;
      qrUrlInput.value = targetUrl;
      updateQrDisplay(targetUrl);
      return;
    }
  } catch {
    // Fallback to current origin
  }
  qrUrlInput.value = window.location.origin;
  updateQrDisplay(window.location.origin);
}

document.getElementById('openQrBtn').addEventListener('click', () => {
  qrDialog.showModal();
});

qrUrlInput.addEventListener('input', () => {
  updateQrDisplay(qrUrlInput.value);
});

copyUrlBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(qrUrlInput.value);
    copyUrlBtn.textContent = '¡Copiado!';
    setTimeout(() => { copyUrlBtn.textContent = 'Copiar'; }, 1800);
  } catch {
    qrUrlInput.select();
  }
});

// Lightbox / Presentation Mode
function getPhotoFrame(photo, index) {
  if (photo && photo.frame) return photo.frame;
  const frames = ['elephant-stars', 'elephant-balloons', 'elephant-floral', 'elephant-clouds', 'classic-pastel'];
  return frames[(index || 0) % frames.length];
}

function updatePresentationFrame(photo, index) {
  if (!presentationFrameBox) return;
  const frame = getPhotoFrame(photo, index);
  presentationFrameBox.className = `presentation-frame-box frame-theme-${frame}`;

  if (frameRibbonText) {
    if (frame === 'elephant-balloons') {
      frameRibbonText.textContent = '¡Fiesta de Madisson! 🎈';
    } else if (frame === 'elephant-floral') {
      frameRibbonText.textContent = 'Madisson 🌸';
    } else if (frame === 'elephant-clouds') {
      frameRibbonText.textContent = 'Dulces Sueños 🌙';
    } else if (frame === 'classic-pastel') {
      frameRibbonText.textContent = 'Baby Shower ✨';
    } else {
      frameRibbonText.textContent = 'Madisson 🐘🎀';
    }
  }

  if (frameTopCrest) {
    if (frame === 'elephant-balloons') {
      frameTopCrest.textContent = '🎈 ✨ 🎈';
    } else if (frame === 'elephant-floral') {
      frameTopCrest.textContent = '🌸 🎀 🌸';
    } else if (frame === 'elephant-clouds') {
      frameTopCrest.textContent = '🌙 ⭐ ☁️';
    } else if (frame === 'classic-pastel') {
      frameTopCrest.textContent = '✨ 👑 ✨';
    } else {
      frameTopCrest.textContent = '⭐ 🐘 ⭐';
    }
  }
}

function updateLightboxSlide() {
  if (photos.length === 0) return;
  const item = photos[currentLightboxIndex];
  lightboxImg.src = item.url;
  if (lightboxBlurBg) {
    lightboxBlurBg.style.backgroundImage = `url("${item.url}")`;
  }
  lightboxAuthor.textContent = `🐘 ${item.author}`;
  lightboxCaption.textContent = item.caption || '¡Un hermoso recuerdo para Madisson!';
  updatePresentationFrame(item, currentLightboxIndex);
}

function startAutoplay() {
  stopAutoplay();
  toggleAutoplayBtn.textContent = '⏸ Pausar';
  autoplayTimer = setInterval(() => {
    if (photos.length > 0) {
      currentLightboxIndex = (currentLightboxIndex + 1) % photos.length;
      updateLightboxSlide();
    }
  }, 4500);
}

function stopAutoplay() {
  if (autoplayTimer) {
    clearInterval(autoplayTimer);
    autoplayTimer = null;
  }
  toggleAutoplayBtn.textContent = '▶ Reproducir';
}

function isFullscreenActive() {
  return Boolean(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement ||
    document.msFullscreenElement ||
    (lightboxDialog && lightboxDialog.classList.contains('is-presentation-fullscreen'))
  );
}

function enterFullscreen() {
  lightboxDialog.classList.add('is-presentation-fullscreen');
  updateFullscreenBtnText();

  // Try native fullscreen on documentElement (or dialog fallback)
  const doc = document.documentElement;
  try {
    if (doc.requestFullscreen) {
      doc.requestFullscreen().catch(() => {});
    } else if (doc.webkitRequestFullscreen) {
      doc.webkitRequestFullscreen();
    } else if (doc.msRequestFullscreen) {
      doc.msRequestFullscreen();
    } else if (lightboxDialog.requestFullscreen) {
      lightboxDialog.requestFullscreen().catch(() => {});
    }
  } catch (_) {}
}

function exitFullscreen() {
  lightboxDialog.classList.remove('is-presentation-fullscreen');
  updateFullscreenBtnText();

  const isNativeFs = Boolean(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement ||
    document.msFullscreenElement
  );
  if (isNativeFs) {
    try {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      } else if (document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      } else if (document.msExitFullscreen) {
        document.msExitFullscreen();
      }
    } catch (_) {}
  }
}

function toggleFullscreen() {
  if (isFullscreenActive()) {
    exitFullscreen();
  } else {
    enterFullscreen();
  }
}

function updateFullscreenBtnText() {
  if (!fullscreenBtn) return;
  fullscreenBtn.textContent = isFullscreenActive() ? '🗗 Salir' : '⛶ Pantalla Completa';
}

['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange'].forEach((evt) => {
  document.addEventListener(evt, () => {
    if (!document.fullscreenElement && !document.webkitFullscreenElement) {
      lightboxDialog.classList.remove('is-presentation-fullscreen');
    }
    updateFullscreenBtnText();
  });
});

function openLightbox(index, startPlaying = false, requestFullscreen = false) {
  if (photos.length === 0) {
    openUploadModal();
    return;
  }
  currentLightboxIndex = index;
  updateLightboxSlide();
  updateQrDisplay(qrUrlInput ? qrUrlInput.value : window.location.origin);
  lightboxDialog.showModal();
  if (startPlaying) {
    startAutoplay();
  } else {
    stopAutoplay();
  }
  if (requestFullscreen) {
    enterFullscreen();
  } else {
    exitFullscreen();
  }
}

document.getElementById('slideshowBtn').addEventListener('click', () => {
  openLightbox(0, true, true);
});

if (fullscreenBtn) {
  fullscreenBtn.addEventListener('click', () => {
    toggleFullscreen();
  });
}

document.getElementById('prevPhotoBtn').addEventListener('click', () => {
  if (photos.length === 0) return;
  currentLightboxIndex = (currentLightboxIndex - 1 + photos.length) % photos.length;
  updateLightboxSlide();
});

document.getElementById('nextPhotoBtn').addEventListener('click', () => {
  if (photos.length === 0) return;
  currentLightboxIndex = (currentLightboxIndex + 1) % photos.length;
  updateLightboxSlide();
});

toggleAutoplayBtn.addEventListener('click', () => {
  if (autoplayTimer) {
    stopAutoplay();
  } else {
    startAutoplay();
  }
});

lightboxDialog.addEventListener('close', () => {
  stopAutoplay();
  exitFullscreen();
});

// Touch swipe navigation on mobile devices for Lightbox & Presentation Mode
const lightboxStage = document.querySelector('.lightbox-image-Stage');
if (lightboxStage) {
  let touchStartX = 0;
  let touchStartY = 0;

  lightboxStage.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    }
  }, { passive: true });

  lightboxStage.addEventListener('touchend', (e) => {
    if (photos.length === 0 || e.changedTouches.length === 0) return;
    const deltaX = e.changedTouches[0].clientX - touchStartX;
    const deltaY = e.changedTouches[0].clientY - touchStartY;

    if (Math.abs(deltaX) > 45 && Math.abs(deltaX) > Math.abs(deltaY)) {
      if (deltaX < 0) {
        currentLightboxIndex = (currentLightboxIndex + 1) % photos.length;
      } else {
        currentLightboxIndex = (currentLightboxIndex - 1 + photos.length) % photos.length;
      }
      updateLightboxSlide();
    }
  }, { passive: true });
}

// Client-side ZIP fallback implementation
let clientCrcTable = null;
function makeClientCrcTable() {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
}

function getClientCrc32(bytes) {
  if (!clientCrcTable) clientCrcTable = makeClientCrcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = (crc >>> 8) ^ clientCrcTable[(crc ^ bytes[i]) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildClientZip(files) {
  const encoder = new TextEncoder();
  const localHeaders = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.filename);
    const dataBytes = file.data;
    const crc = getClientCrc32(dataBytes);
    const size = dataBytes.length;

    const header = new Uint8Array(30 + nameBytes.length);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0x0800, true);
    view.setUint16(8, 0, true);
    view.setUint16(10, 0, true);
    view.setUint16(12, 0, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, size, true);
    view.setUint32(22, size, true);
    view.setUint16(26, nameBytes.length, true);
    view.setUint16(28, 0, true);
    header.set(nameBytes, 30);

    localHeaders.push({
      header,
      data: dataBytes,
      nameBytes,
      crc,
      size,
      offset
    });

    offset += header.length + dataBytes.length;
  }

  const centralDirOffset = offset;
  const centralHeaders = [];
  let centralDirSize = 0;

  for (const item of localHeaders) {
    const cdHeader = new Uint8Array(46 + item.nameBytes.length);
    const view = new DataView(cdHeader.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 20, true);
    view.setUint16(8, 0x0800, true);
    view.setUint16(10, 0, true);
    view.setUint16(12, 0, true);
    view.setUint16(14, 0, true);
    view.setUint32(16, item.crc, true);
    view.setUint32(20, item.size, true);
    view.setUint32(24, item.size, true);
    view.setUint16(28, item.nameBytes.length, true);
    view.setUint16(30, 0, true);
    view.setUint16(32, 0, true);
    view.setUint16(34, 0, true);
    view.setUint16(36, 0, true);
    view.setUint32(38, 0, true);
    view.setUint32(42, item.offset, true);
    cdHeader.set(item.nameBytes, 46);

    centralHeaders.push(cdHeader);
    centralDirSize += cdHeader.length;
  }

  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, files.length, true);
  eocdView.setUint16(10, files.length, true);
  eocdView.setUint32(12, centralDirSize, true);
  eocdView.setUint32(16, centralDirOffset, true);
  eocdView.setUint16(20, 0, true);

  const parts = [];
  for (const item of localHeaders) {
    parts.push(item.header);
    parts.push(item.data);
  }
  for (const cd of centralHeaders) {
    parts.push(cd);
  }
  parts.push(eocd);

  return new Blob(parts, { type: 'application/zip' });
}

async function downloadAllPhotosClientFallback(photosList, onProgress) {
  let list = photosList;
  if (!list || list.length === 0) {
    const res = await fetch('/api/photos');
    list = await res.json();
  }

  if (!list || list.length === 0) {
    throw new Error('No hay fotos para descargar.');
  }

  const files = [];
  const usedNames = new Set();
  let doneCount = 0;

  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const baseName = p.filename || `foto-${i + 1}.jpg`;
    let finalName = baseName;
    let counter = 1;
    while (usedNames.has(finalName)) {
      const extMatch = baseName.lastIndexOf('.');
      if (extMatch !== -1) {
        finalName = `${baseName.slice(0, extMatch)}_${counter}${baseName.slice(extMatch)}`;
      } else {
        finalName = `${baseName}_${counter}`;
      }
      counter++;
    }
    usedNames.add(finalName);

    try {
      const imgRes = await fetch(p.url);
      if (imgRes.ok) {
        const buf = await imgRes.arrayBuffer();
        files.push({
          filename: finalName,
          data: new Uint8Array(buf)
        });
      }
    } catch (e) {
      console.warn('No se pudo obtener imagen:', p.url, e);
    }

    doneCount++;
    if (onProgress) {
      onProgress(doneCount, list.length);
    }
  }

  if (files.length === 0) {
    throw new Error('No se pudo descargar ninguna foto.');
  }

  return buildClientZip(files);
}

// Download all photos logic (password protected)
if (openDownloadBtn) {
  openDownloadBtn.addEventListener('click', () => {
    downloadError.hidden = true;
    downloadSuccess.hidden = true;
    downloadPasswordInput.value = '';
    submitDownloadBtn.disabled = false;
    submitDownloadBtn.textContent = 'Descargar ZIP 📥';
    downloadDialog.showModal();
    downloadPasswordInput.focus();
  });
}

if (cancelDownloadBtn) {
  cancelDownloadBtn.addEventListener('click', () => {
    downloadDialog.close();
  });
}

if (downloadForm) {
  downloadForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pwd = downloadPasswordInput.value.trim();
    if (!pwd) {
      downloadError.textContent = 'Por favor ingresa la contraseña.';
      downloadError.hidden = false;
      return;
    }

    if (pwd !== '1234567890') {
      downloadError.textContent = 'Contraseña incorrecta. Verifica e intenta de nuevo.';
      downloadError.hidden = false;
      submitDownloadBtn.disabled = false;
      submitDownloadBtn.textContent = 'Descargar ZIP 📥';
      downloadPasswordInput.focus();
      downloadPasswordInput.select();
      return;
    }

    downloadError.hidden = true;
    downloadSuccess.hidden = true;
    submitDownloadBtn.disabled = true;
    submitDownloadBtn.textContent = 'Generando ZIP... ⏳';

    function triggerDownload(blob) {
      const blobUrl = window.URL.createObjectURL(blob);
      const tempLink = document.createElement('a');
      tempLink.href = blobUrl;
      tempLink.download = 'Baby-Shower-Madisson-Fotos.zip';
      document.body.appendChild(tempLink);
      tempLink.click();
      tempLink.remove();
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 30000);

      downloadSuccess.textContent = '¡Descarga iniciada con éxito! 🐘🎀';
      downloadSuccess.hidden = false;
      submitDownloadBtn.textContent = '¡Completado! ✓';

      setTimeout(() => {
        downloadDialog.close();
      }, 1600);
    }

    try {
      // 1. Intento por backend si el servidor está actualizado
      let serverBlob = null;
      try {
        const res = await fetch(`/api/download-all?password=${encodeURIComponent(pwd)}`);
        if (res.status === 401) {
          downloadError.textContent = 'Contraseña incorrecta. Verifica e intenta de nuevo.';
          downloadError.hidden = false;
          submitDownloadBtn.disabled = false;
          submitDownloadBtn.textContent = 'Descargar ZIP 📥';
          return;
        }
        if (res.ok) {
          serverBlob = await res.blob();
        }
      } catch (netErr) {
        console.warn('Servidor no respondió a /api/download-all, usando respaldo directo del navegador:', netErr);
      }

      if (serverBlob) {
        triggerDownload(serverBlob);
        return;
      }

      // 2. Respaldo directo en el navegador (en caso de que node server.js no haya sido reiniciado en la terminal)
      submitDownloadBtn.textContent = 'Empacando fotos (0%)... ⏳';
      const clientBlob = await downloadAllPhotosClientFallback(photos, (done, total) => {
        const pct = Math.round((done / total) * 100);
        submitDownloadBtn.textContent = `Empacando fotos (${pct}%)... ⏳`;
      });

      triggerDownload(clientBlob);
    } catch (err) {
      console.error('Error generando descarga:', err);
      downloadError.textContent = err.message || 'No se pudo generar la descarga de fotos.';
      downloadError.hidden = false;
      submitDownloadBtn.disabled = false;
      submitDownloadBtn.textContent = 'Descargar ZIP 📥';
    }
  });
}

const savedGuest = localStorage.getItem('madisson_guest_name');
if (savedGuest) {
  authorInput.value = savedGuest;
}

fetchPhotos();
connectRealTimeStream();
initServerUrlForQr();

