const API_BASE = 'http://127.0.0.1:5005';

const state = {
  activeSlot: 'background',
  background: null,
  crop: null,
  result: null,
  copyTimer: null,
  pasteHandledAt: 0,
  localPasteInFlight: false,
};

const els = {
  serviceStatus: document.getElementById('serviceStatus'),
  backgroundDrop: document.getElementById('backgroundDrop'),
  cropDrop: document.getElementById('cropDrop'),
  backgroundPreview: document.getElementById('backgroundPreview'),
  cropPreview: document.getElementById('cropPreview'),
  fileInput: document.getElementById('fileInput'),
  ratioInput: document.getElementById('ratioInput'),
  ratioValue: document.getElementById('ratioValue'),
  stitchButton: document.getElementById('stitchButton'),
  resultStage: document.getElementById('resultStage'),
  resultPreview: document.getElementById('resultPreview'),
  emptyResult: document.getElementById('emptyResult'),
  metaLine: document.getElementById('metaLine'),
  copyButton: document.getElementById('copyButton'),
  downloadButton: document.getElementById('downloadButton'),
  copyBadge: document.getElementById('copyBadge'),
};

for (const zone of [els.backgroundDrop, els.cropDrop]) {
  zone.addEventListener('click', () => {
    setActiveSlot(zone.dataset.slot);
    zone.focus();
  });

  zone.addEventListener('dblclick', () => {
    setActiveSlot(zone.dataset.slot);
    els.fileInput.click();
  });

  zone.addEventListener('mouseenter', () => {
    setActiveSlot(zone.dataset.slot);
    focusZone(zone);
  });

  zone.addEventListener('pointermove', () => {
    if (state.activeSlot !== zone.dataset.slot) {
      setActiveSlot(zone.dataset.slot);
    }
    if (document.activeElement !== zone) {
      focusZone(zone);
    }
  });

  zone.addEventListener('focus', () => setActiveSlot(zone.dataset.slot));

  zone.addEventListener('dragover', (event) => {
    event.preventDefault();
    zone.classList.add('is-dragging');
    setActiveSlot(zone.dataset.slot);
  });

  zone.addEventListener('dragleave', () => {
    zone.classList.remove('is-dragging');
  });

  zone.addEventListener('drop', async (event) => {
    event.preventDefault();
    zone.classList.remove('is-dragging');
    const file = [...event.dataTransfer.files].find(item => item.type.startsWith('image/'));
    if (file) await setImageFromFile(zone.dataset.slot, file);
  });
}

els.fileInput.addEventListener('change', async () => {
  const file = els.fileInput.files[0];
  if (file) await setImageFromFile(state.activeSlot, file);
  els.fileInput.value = '';
});

els.ratioInput.addEventListener('input', () => {
  els.ratioValue.value = Number(els.ratioInput.value).toFixed(2);
});

els.stitchButton.addEventListener('click', stitchImages);
els.copyButton.addEventListener('click', copyResult);
els.downloadButton.addEventListener('click', downloadResult);

document.addEventListener('paste', async (event) => {
  const item = [...event.clipboardData.items].find(entry => entry.type.startsWith('image/'));
  event.preventDefault();
  state.pasteHandledAt = Date.now();
  await pasteIntoActiveSlot(item ? item.getAsFile() : null);
});

document.addEventListener('keydown', async (event) => {
  const key = event.key.toLowerCase();
  const ctrlOrMeta = event.ctrlKey || event.metaKey;

  if (ctrlOrMeta && key === 'v') {
    window.setTimeout(() => {
      if (Date.now() - state.pasteHandledAt < 350) return;
      pasteFromLocalClipboard().catch(() => {});
    }, 80);
    return;
  }

  if (ctrlOrMeta && key === 'c' && state.result) {
    event.preventDefault();
    await copyResult();
  }
});

setActiveSlot('background');
refreshControls();

function focusZone(zone) {
  try {
    zone.focus({ preventScroll: true });
  } catch {
    zone.focus();
  }
}

function setActiveSlot(slot) {
  state.activeSlot = slot;
  els.backgroundDrop.classList.toggle('is-active', slot === 'background');
  els.cropDrop.classList.toggle('is-active', slot === 'crop');
}

function choosePasteSlot() {
  const active = document.activeElement;
  if (active === els.backgroundDrop) return 'background';
  if (active === els.cropDrop) return 'crop';
  if (!state.background) return 'background';
  if (!state.crop) return 'crop';
  return state.activeSlot;
}

async function pasteIntoActiveSlot(file) {
  const slot = choosePasteSlot();
  if (file) {
    await setImageFromFile(slot, file);
    return;
  }
  await pasteFromLocalClipboard(slot);
}

async function pasteFromLocalClipboard(preferredSlot = choosePasteSlot()) {
  if (state.localPasteInFlight) return;
  state.localPasteInFlight = true;
  try {
    const response = await fetch(`${API_BASE}/clipboard-image`);
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.success) {
      throw new Error(payload?.error || `本地剪贴板接口返回 ${response.status}`);
    }
    await setImageFromDataUrl(
      preferredSlot,
      `data:${payload.mimeType || 'image/png'};base64,${payload.image}`,
      'clipboard.png'
    );
  } catch (error) {
    setMeta(`粘贴失败：${error.message || error}`, true);
    setStatus('错误', 'error');
  } finally {
    state.localPasteInFlight = false;
  }
}

async function setImageFromFile(slot, file) {
  if (!file) return;
  const dataUrl = await fileToDataUrl(file);
  await setImageFromDataUrl(slot, dataUrl, file.name || `${slot}.png`);
}

async function setImageFromDataUrl(slot, dataUrl, name) {
  const record = {
    dataUrl,
    base64: dataUrl.split(',')[1],
    name,
  };

  state[slot] = record;
  state.result = null;
  updatePreview(slot, dataUrl);
  clearResult();
  setActiveSlot(slot === 'background' ? 'crop' : 'background');
  setMeta('两张图准备好后点击拼接。');
  refreshControls();
}

function updatePreview(slot, dataUrl) {
  const drop = slot === 'background' ? els.backgroundDrop : els.cropDrop;
  const preview = slot === 'background' ? els.backgroundPreview : els.cropPreview;
  preview.src = dataUrl;
  drop.classList.add('has-image');
}

async function stitchImages() {
  if (!state.background || !state.crop) return;

  setBusy(true);
  setStatus('处理中', 'ready');
  setMeta('正在匹配特征点并融合图块。');

  try {
    const response = await fetch(`${API_BASE}/stitch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        background: state.background.base64,
        crop: state.crop.base64,
        ratio: Number(els.ratioInput.value),
      }),
    });
    const payload = await response.json().catch(() => null);

    if (!response.ok || !payload?.success) {
      throw new Error(payload?.error || `本地服务返回 ${response.status}`);
    }

    const dataUrl = `data:${payload.mimeType || 'image/png'};base64,${payload.image}`;
    state.result = {
      dataUrl,
      base64: payload.image,
      mimeType: payload.mimeType || 'image/png',
      info: payload.info || {},
    };

    els.resultPreview.src = dataUrl;
    els.resultStage.classList.add('has-image');
    els.copyButton.disabled = false;
    els.downloadButton.disabled = false;
    setStatus('完成', 'ready');
    setInfoMeta(state.result.info);
  } catch (error) {
    state.result = null;
    setStatus('错误', 'error');
    setMeta(error.message || String(error), true);
    refreshControls();
  } finally {
    setBusy(false);
  }
}

async function copyResult() {
  if (!state.result) return;

  try {
    const blob = await base64ToBlob(state.result.base64, state.result.mimeType);

    if (navigator.clipboard && window.ClipboardItem) {
      await navigator.clipboard.write([
        new ClipboardItem({ [state.result.mimeType]: blob }),
      ]);
    } else {
      await copyViaLocalServer();
    }

    showCopySuccess();
  } catch (error) {
    try {
      await copyViaLocalServer();
      showCopySuccess();
    } catch (fallbackError) {
      setMeta(`复制失败：${fallbackError.message || error.message}`, true);
      setStatus('错误', 'error');
    }
  }
}

async function copyViaLocalServer() {
  const response = await fetch(`${API_BASE}/copy`, {
    method: 'POST',
    body: state.result.base64,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error || `本地复制接口返回 ${response.status}`);
  }
}

function downloadResult() {
  if (!state.result) return;
  const link = document.createElement('a');
  link.href = state.result.dataUrl;
  link.download = `stitch_result_${Date.now()}.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function showCopySuccess() {
  setStatus('已复制', 'ready');
  els.copyBadge.classList.add('is-visible');
  if (state.copyTimer) clearTimeout(state.copyTimer);
  state.copyTimer = setTimeout(() => {
    els.copyBadge.classList.remove('is-visible');
  }, 1300);
}

function clearResult() {
  els.resultPreview.removeAttribute('src');
  els.resultStage.classList.remove('has-image');
  els.copyButton.disabled = true;
  els.downloadButton.disabled = true;
  els.copyBadge.classList.remove('is-visible');
}

function refreshControls() {
  els.stitchButton.disabled = !(state.background && state.crop);
}

function setBusy(isBusy) {
  els.stitchButton.disabled = isBusy || !(state.background && state.crop);
  els.stitchButton.textContent = isBusy ? '拼接中' : '拼接';
}

function setInfoMeta(info) {
  const bbox = Array.isArray(info.placed_bbox) ? info.placed_bbox.join(', ') : '未知';
  setMeta(
    `匹配点 ${info.good_matches ?? '-'}，RANSAC 内点 ${info.ransac_inliers ?? '-'}，` +
    `输出 ${info.width ?? '-'}×${info.height ?? '-'}，区域 ${bbox}。`
  );
}

function setMeta(text, isError = false) {
  els.metaLine.textContent = text;
  els.metaLine.classList.toggle('is-error', isError);
}

function setStatus(text, kind = 'idle') {
  els.serviceStatus.textContent = text;
  els.serviceStatus.classList.toggle('is-ready', kind === 'ready');
  els.serviceStatus.classList.toggle('is-error', kind === 'error');
  els.serviceStatus.classList.toggle('is-idle', kind === 'idle');
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function base64ToBlob(base64, mimeType) {
  const response = await fetch(`data:${mimeType};base64,${base64}`);
  return response.blob();
}
