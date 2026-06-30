// content.js —— v1.4.0 (双线分流架构)
// 职责：悬停检测 + 蓝绿点 UI + Ctrl+C 拦截 + 双线分发逻辑

console.log('[图片快捷复制] v1.4.0 内容脚本加载成功 (支持本地中转通道)');

let hoveredImage = null;
let hoveredImagePngPromise = null;
let hoveredImageBase64 = null;
let activeCopyTarget = null;
let dotElement = null;
let successTimeout = null;

// ==================== 鼠标悬停检测 ====================
document.addEventListener('mouseover', (e) => {
  const target = e.target;
  if (target && target.tagName === 'IMG') {
    const rect = target.getBoundingClientRect();
    if (rect.width < 32 || rect.height < 32) return;

    if (hoveredImage !== target) {
      hoveredImage = target;
      hoveredImageBase64 = null;
      hoveredImagePngPromise = null;
      activeCopyTarget = null;
      const src = target.src;
      if (src) {
        hoveredImagePngPromise = prefetchAndConvert(src);
        activeCopyTarget = {
          type: 'page',
          element: target,
          pngPromise: hoveredImagePngPromise,
        };
      }
    }
    showDot(target);
  }
});

document.addEventListener('mouseout', (e) => {
  const target = e.target;
  if (target && target.tagName === 'IMG' && hoveredImage === target) {
    hoveredImage = null;
    hoveredImagePngPromise = null;
    hoveredImageBase64 = null;
    if (activeCopyTarget?.type === 'page' && activeCopyTarget.element === target) {
      activeCopyTarget = null;
    }
    hideDot();
  }
});

window.addEventListener('scroll', () => {
  if (hoveredImage) positionDot(hoveredImage);
}, { capture: true, passive: true });

window.addEventListener('resize', () => {
  if (hoveredImage) positionDot(hoveredImage);
});

// ==================== Ctrl+C 快捷键 ====================
document.addEventListener('keydown', (e) => {
  const isCopyKey = (e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'c' || e.code === 'KeyC');

  if (isCopyKey && activeCopyTarget && isCopyTargetUnderPointer(activeCopyTarget)) {
    console.log('[图片快捷复制] ✅ 检测到 Ctrl+C，启动双线分发策略');
    e.preventDefault();
    e.stopPropagation();

    if (activeCopyTarget.type === 'stitch') {
      copyStitchTarget(activeCopyTarget);
      return;
    }

    copyPageImageTarget(activeCopyTarget);
  }
}, true);

function isCopyTargetUnderPointer(target) {
  if (target.type === 'page') return hoveredImage === target.element;
  if (target.type !== 'stitch') return false;
  if (target.slot === 'result') return stitchState.pointerInsideResult;
  return stitchState.pointerPasteSlot === target.slot;
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'toggleStitchOverlay') {
    toggleStitchOverlay();
    sendResponse({ success: true });
  }
});

// ==================== 本地直连通道逻辑 ====================
function copyPageImageTarget(target) {
  const img = target.element;
  const pngPromise = target.pngPromise;

  // === 策略 1: 安全上下文 (HTTPS) 下直接使用原生现代剪贴板 API ===
  if (window.isSecureContext && navigator.clipboard && window.ClipboardItem) {
    console.log('--> 环境检测: HTTPS 安全上下文，直接调用原生 navigator.clipboard.write');
    pngPromise.then(pngBlob => {
      if (!pngBlob) throw new Error('预解析 Blob 数据为空');
      return navigator.clipboard.write([
        new ClipboardItem({ 'image/png': pngBlob })
      ]);
    }).then(() => {
      console.log('[原生通道] 写入剪贴板成功！');
      triggerSuccessFeedback(img);
    }).catch(err => {
      console.error('[原生通道] 写入失败，将尝试降级到本地通道:', err);
      fallbackToLocalServer(pngPromise, img);
    });
    return;
  }

  // === 策略 2: 非安全上下文 (HTTP) 下直接使用本地直连通道 ===
  console.log('--> 环境检测: HTTP 页面，触发降级，将调用本地直连中转通道');
  fallbackToLocalServer(pngPromise, img);
}

function fallbackToLocalServer(pngPromise, img) {
  pngPromise.then(pngBlob => {
    if (!pngBlob) throw new Error('预解析 Blob 数据为空');
    return blobToBase64(pngBlob);
  }).then(base64 => {
    if (!base64) return;
    
    console.log(`[本地通道] 正在发送图片数据至 127.0.0.1:5005... (长度: ${base64.length})`);
    
    return callLocalApi('/copy', {
      method: 'POST',
      body: base64,
    });
  }).then(response => {
    if (!response) return;
    if (response.payload?.success) {
      console.log('[本地通道] 🎉 本地 Python 服务写入剪贴板成功！');
      triggerSuccessFeedback(img);
    } else {
      console.error('[本地通道] ❌ 本地 Python 服务返回错误:', response.payload?.error || response.status);
      alert("HTTP 跨域拷贝失败：请确保已经运行了本地的 server.py 脚本！");
    }
  }).catch(err => {
    console.error('[本地通道] ❌ 无法连接到本地服务:', err);
    alert("HTTP 跨域拷贝失败：无法连接到本地 5005 端口，请检查 server.py 脚本是否已经启动！");
  });
}

// ==================== 蓝绿点 UI ====================
function showDot(img) {
  if (!document.body) return;
  if (!dotElement) {
    dotElement = document.createElement('div');
    dotElement.className = 'image-copy-dot';
    document.body.appendChild(dotElement);
  }
  if (successTimeout) { clearTimeout(successTimeout); successTimeout = null; }
  dotElement.classList.remove('green');
  dotElement.classList.add('blue');
  positionDot(img);
  dotElement.offsetHeight;
  dotElement.classList.add('visible');
}

function positionDot(img) {
  if (!dotElement || !img || !document.body) return;
  const rect = img.getBoundingClientRect();
  const bodyRect = document.body.getBoundingClientRect();
  const padding = 6;
  const dotWidth = 12;
  const left = rect.right - bodyRect.left - padding - dotWidth;
  dotElement.style.top = `${rect.top - bodyRect.top + padding}px`;
  dotElement.style.left = `${left}px`;
}

function hideDot() {
  if (dotElement) dotElement.classList.remove('visible');
}

function triggerSuccessFeedback(img) {
  if (dotElement && hoveredImage === img) {
    dotElement.classList.remove('blue');
    dotElement.classList.add('green');
    if (successTimeout) clearTimeout(successTimeout);
    successTimeout = setTimeout(() => {
      if (hoveredImage === img && dotElement) {
        dotElement.classList.remove('green');
        dotElement.classList.add('blue');
      }
    }, 1500);
  }
}

// ==================== 网络与图片处理 ====================
async function prefetchAndConvert(src) {
  try {
    let blob;
    if (src.startsWith('data:') || src.startsWith('blob:')) {
      blob = await fetchLocal(src);
    } else {
      try {
        blob = await fetchLocal(src);
      } catch (err) {
        console.log('[图片快捷复制] Fetch 跨域，使用后台代理:', src);
        blob = await fetchViaBackground(src);
      }
    }
    if (!blob) throw new Error('Blob 下载失败');

    const pngBlob = await convertToPng(blob);
    hoveredImageBase64 = await blobToBase64(pngBlob);
    console.log('[图片快捷复制] 预解析成功, 大小:', pngBlob.size, '字节');
    return pngBlob;
  } catch (err) {
    console.error('[图片快捷复制] 预解析失败:', err);
    return null;
  }
}

async function fetchLocal(url) {
  return await (await fetch(url)).blob();
}

function fetchViaBackground(url) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ action: 'fetchImage', url: url }, (response) => {
      if (chrome.runtime.lastError) { reject(new Error(chrome.runtime.lastError.message)); return; }
      if (response && response.success) {
        const bin = atob(response.data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        resolve(new Blob([bytes], { type: response.mimeType }));
      } else {
        reject(new Error(response ? response.error : '后台获取图片失败'));
      }
    });
  });
}

function convertToPng(blob) {
  return new Promise((resolve, reject) => {
    if (blob.type === 'image/png') { resolve(blob); return; }
    const img = new Image();
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      canvas.getContext('2d').drawImage(img, 0, 0);
      canvas.toBlob((pngBlob) => {
        URL.revokeObjectURL(url);
        pngBlob ? resolve(pngBlob) : reject(new Error('Canvas toBlob 失败'));
      }, 'image/png');
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Canvas 加载图片失败')); };
    img.src = url;
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// ==================== 页面内悬浮拼接工具 ====================
let stitchOverlay = null;

const stitchState = {
  visible: false,
  activeSlot: 'background',
  pointerInside: false,
  pointerInsideResult: false,
  pointerPasteSlot: null,
  background: null,
  crop: null,
  result: null,
  comparePercent: 50,
  copyTimer: null,
  copyDot: null,
  pasteHandledAt: 0,
  localPasteInFlight: false,
};

document.addEventListener('paste', async (event) => {
  if (!isStitchOverlayVisible()) return;

  const pasteSlot = getActiveStitchPasteSlot();
  if (!pasteSlot) return;

  event.preventDefault();
  event.stopPropagation();
  stitchState.pasteHandledAt = Date.now();

  const items = [...(event.clipboardData?.items || [])];
  const imageItem = items.find(entry => entry.type.startsWith('image/'));
  await pasteIntoStitchSlot(imageItem ? imageItem.getAsFile() : null, pasteSlot);
}, true);

document.addEventListener('keydown', (event) => {
  if (!isStitchOverlayVisible()) return;

  const key = event.key.toLowerCase();
  const ctrlOrMeta = event.ctrlKey || event.metaKey;

  if (ctrlOrMeta && key === 'v') {
    const pasteSlot = getActiveStitchPasteSlot();
    if (!pasteSlot) return;

    window.setTimeout(() => {
      if (Date.now() - stitchState.pasteHandledAt < 350) return;
      pasteFromWindowsClipboard(pasteSlot).catch(() => {});
    }, 80);
    return;
  }

}, true);

function isStitchOverlayVisible() {
  return Boolean(stitchOverlay?.host?.isConnected && stitchState.visible);
}

function getActiveStitchPasteSlot() {
  const slot = stitchState.pointerPasteSlot;
  return slot === 'background' || slot === 'crop' ? slot : null;
}

function toggleStitchOverlay() {
  if (!stitchOverlay) createStitchOverlay();
  setStitchOverlayVisible(!stitchState.visible);
  if (stitchState.visible) {
    setStitchActiveSlot(stitchState.activeSlot);
    setStitchMeta('鼠标移到左/右区域后直接 Ctrl+V。');
  }
}

function setStitchOverlayVisible(isVisible) {
  stitchState.visible = isVisible;
  stitchOverlay.host.style.display = isVisible ? 'block' : 'none';
  if (!isVisible) {
    stitchState.pointerInside = false;
    stitchState.pointerInsideResult = false;
    stitchState.pointerPasteSlot = null;
    clearStitchCopyTarget();
  }
}

function createStitchOverlay() {
  const host = document.createElement('div');
  host.id = 'image-stitch-overlay-host';
  host.style.cssText = [
    'position:fixed',
    'top:88px',
    'right:24px',
    'width:min(430px, calc(100vw - 32px))',
    'z-index:2147483647',
    'display:none',
  ].join(';');

  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host { color-scheme: dark; }
      * { box-sizing: border-box; }
      button, input { font: inherit; }
      .panel {
        color: #f2f5ec;
        background:
          linear-gradient(135deg, rgba(183,255,74,.11), transparent 30%),
          radial-gradient(circle at 100% 0%, rgba(57,217,138,.16), transparent 36%),
          #111312;
        border: 1px solid #343b32;
        border-radius: 10px;
        box-shadow: 0 22px 70px rgba(0,0,0,.48);
        font-family: "Segoe UI", "Microsoft YaHei UI", sans-serif;
        overflow: hidden;
      }
      .topbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 12px 12px 10px;
        cursor: move;
        user-select: none;
      }
      .eyebrow {
        margin: 0 0 3px;
        color: #b7ff4a;
        font-size: 10px;
        font-weight: 800;
        letter-spacing: 0;
      }
      h1, h2 { margin: 0; font-weight: 750; letter-spacing: 0; }
      h1 { font-size: 18px; }
      h2 { font-size: 14px; }
      .close {
        width: 30px;
        height: 30px;
        border: 1px solid #343b32;
        border-radius: 7px;
        background: rgba(255,255,255,.05);
        color: #f2f5ec;
        cursor: pointer;
      }
      .body { padding: 0 12px 12px; }
      .drop-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 9px;
      }
      .drop-zone {
        position: relative;
        display: grid;
        min-height: 142px;
        padding: 10px;
        overflow: hidden;
        border: 1px solid #343b32;
        border-radius: 8px;
        background: linear-gradient(135deg, rgba(255,255,255,.05), rgba(255,255,255,.015)), #191c1a;
        color: #f2f5ec;
        cursor: default;
        text-align: left;
      }
      .drop-zone::after {
        content: "";
        position: absolute;
        inset: 0;
        border: 2px solid transparent;
        border-radius: 8px;
        pointer-events: none;
        transition: border-color 120ms ease, box-shadow 120ms ease;
      }
      .drop-zone.is-active::after,
      .drop-zone.is-dragging::after {
        border-color: #b7ff4a;
        box-shadow: inset 0 0 0 1px rgba(183,255,74,.35);
      }
      .drop-zone img, .result-stage img {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: contain;
        opacity: 0;
        transition: opacity 140ms ease;
      }
      .drop-zone.has-image img, .result-stage.has-image img { opacity: 1; }
      .drop-title, .drop-hint { position: relative; z-index: 1; text-shadow: 0 1px 10px rgba(0,0,0,.8); }
      .drop-title { align-self: start; font-size: 13px; font-weight: 800; }
      .drop-hint { align-self: end; color: #aab1a4; font-size: 11px; }
      .slot-dot {
        position: absolute;
        top: 7px;
        right: 7px;
        z-index: 2;
        width: 8px;
        height: 8px;
        border: 2px solid #ffffff;
        border-radius: 50%;
        background: #007aff;
        box-shadow: 0 1px 4px rgba(0,0,0,.35), 0 0 7px rgba(0,122,255,.65);
        opacity: 0;
        transform: scale(0);
        transition: background-color 160ms ease, box-shadow 160ms ease, transform 180ms cubic-bezier(.2,1.4,.35,1), opacity 160ms ease;
      }
      .has-image > .slot-dot,
      .result-stage.has-image > .slot-dot {
        opacity: 1;
        transform: scale(1);
      }
      .slot-dot.is-green {
        background: #39d98a;
        box-shadow: 0 1px 4px rgba(0,0,0,.35), 0 0 12px rgba(57,217,138,1);
        transform: scale(1.65);
      }
      .controls {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 9px;
        margin: 10px 0;
        padding: 9px;
        border: 1px solid #343b32;
        border-radius: 8px;
        background: #20241f;
      }
      .ratio {
        display: grid;
        grid-template-columns: auto minmax(80px, 1fr) 34px;
        align-items: center;
        gap: 7px;
        width: 100%;
        color: #aab1a4;
        font-size: 12px;
      }
      input[type="range"] { accent-color: #b7ff4a; }
      .primary, .ghost {
        min-height: 33px;
        border-radius: 7px;
        cursor: pointer;
        font-weight: 800;
      }
      .primary {
        min-width: 70px;
        border: 0;
        background: #b7ff4a;
        color: #101510;
      }
      .primary:disabled, .ghost:disabled { cursor: not-allowed; opacity: .42; }
      .result {
        padding: 10px;
        border: 1px solid #343b32;
        border-radius: 8px;
        background: rgba(25,28,26,.92);
      }
      .result-head, .actions {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .result-stage {
        position: relative;
        height: 208px;
        margin: 10px 0 8px;
        overflow: hidden;
        border: 1px solid #343b32;
        border-radius: 8px;
        background: #161816;
      }
      .compare-layer {
        position: absolute;
        inset: auto;
        overflow: hidden;
        opacity: 0;
      }
      .result-stage.has-image .compare-layer { opacity: 1; }
      .compare-layer.overlay {
        width: 50%;
        border-right: 2px solid #b7ff4a;
      }
      .compare-layer img {
        position: absolute;
        inset: 0 auto auto 0;
        object-fit: fill;
        max-width: none;
        max-height: none;
      }
      .compare-range {
        position: absolute;
        left: 10px;
        right: 10px;
        bottom: 10px;
        z-index: 3;
        width: calc(100% - 20px);
        accent-color: #b7ff4a;
        opacity: 0;
        transition: opacity 140ms ease;
      }
      .result-stage.has-image .compare-range { opacity: 1; }
      .empty {
        position: absolute;
        inset: 0;
        display: grid;
        margin: 0;
        place-items: center;
        color: #aab1a4;
        font-size: 12px;
      }
      .result-stage.has-image .empty { display: none; }
      .meta {
        min-height: 32px;
        margin: 0 0 9px;
        color: #aab1a4;
        font-size: 12px;
        line-height: 1.45;
      }
      .meta.is-error { color: #ff6b5f; }
      .ghost {
        flex: 1;
        border: 1px solid #343b32;
        background: rgba(255,255,255,.04);
        color: #f2f5ec;
      }
      .file { display: none; }
      @media (max-width: 380px) {
        .drop-grid { grid-template-columns: 1fr; }
        .controls { flex-direction: column; align-items: stretch; }
        .primary { width: 100%; }
      }
    </style>
    <section class="panel" role="dialog" aria-label="图块拼接悬浮工具">
      <header class="topbar" data-drag-handle>
        <div>
          <p class="eyebrow">FLOAT STITCH</p>
          <h1>图块拼接</h1>
        </div>
        <button class="close" type="button" title="关闭">×</button>
      </header>
      <div class="body">
        <div class="drop-grid">
          <button class="drop-zone is-active" type="button" data-slot="background">
            <span class="drop-title">背景图</span>
            <span class="drop-hint">悬停后 Ctrl+V / 拖放 / 双击选文件</span>
            <span class="slot-dot" aria-hidden="true"></span>
            <img class="background-preview" alt="">
          </button>
          <button class="drop-zone" type="button" data-slot="crop">
            <span class="drop-title">分割图</span>
            <span class="drop-hint">悬停后 Ctrl+V / 拖放 / 双击选文件</span>
            <span class="slot-dot" aria-hidden="true"></span>
            <img class="crop-preview" alt="">
          </button>
        </div>
        <div class="controls">
          <label class="ratio">
            <span>匹配严格度</span>
            <input class="ratio-input" type="range" min="0.5" max="0.9" step="0.05" value="0.75">
            <output class="ratio-value">0.75</output>
          </label>
          <button class="primary stitch-button" type="button" disabled>拼接</button>
        </div>
        <div class="result">
          <div class="result-head">
            <div>
              <p class="eyebrow">RESULT</p>
              <h2>完整拼接图</h2>
            </div>
          </div>
          <div class="result-stage">
            <span class="slot-dot result-dot" aria-hidden="true"></span>
            <div class="compare-layer base">
              <img class="result-base-preview" alt="">
            </div>
            <div class="compare-layer overlay">
              <img class="result-overlay-preview" alt="">
            </div>
            <input class="compare-range" type="range" min="0" max="100" value="50" aria-label="分割图显示比例">
            <p class="empty">结果会显示在这里</p>
          </div>
          <p class="meta">鼠标移到左/右区域后直接 Ctrl+V。</p>
          <div class="actions">
            <button class="ghost copy-button" type="button" disabled>复制</button>
            <button class="ghost download-button" type="button" disabled>导出 PNG</button>
          </div>
        </div>
      </div>
      <input class="file" type="file" accept="image/*">
    </section>
  `;

  document.documentElement.appendChild(host);

  const ui = {
    host,
    shadow,
    panel: shadow.querySelector('.panel'),
    close: shadow.querySelector('.close'),
    zones: [...shadow.querySelectorAll('.drop-zone')],
    backgroundDrop: shadow.querySelector('[data-slot="background"]'),
    cropDrop: shadow.querySelector('[data-slot="crop"]'),
    backgroundPreview: shadow.querySelector('.background-preview'),
    cropPreview: shadow.querySelector('.crop-preview'),
    backgroundDot: shadow.querySelector('[data-slot="background"] .slot-dot'),
    cropDot: shadow.querySelector('[data-slot="crop"] .slot-dot'),
    fileInput: shadow.querySelector('.file'),
    ratioInput: shadow.querySelector('.ratio-input'),
    ratioValue: shadow.querySelector('.ratio-value'),
    stitchButton: shadow.querySelector('.stitch-button'),
    resultStage: shadow.querySelector('.result-stage'),
    resultDot: shadow.querySelector('.result-dot'),
    resultBaseLayer: shadow.querySelector('.compare-layer.base'),
    resultBasePreview: shadow.querySelector('.result-base-preview'),
    resultOverlayPreview: shadow.querySelector('.result-overlay-preview'),
    resultOverlayLayer: shadow.querySelector('.compare-layer.overlay'),
    compareRange: shadow.querySelector('.compare-range'),
    meta: shadow.querySelector('.meta'),
    copyButton: shadow.querySelector('.copy-button'),
    downloadButton: shadow.querySelector('.download-button'),
  };

  stitchOverlay = ui;
  bindStitchOverlayEvents(ui);
}

function bindStitchOverlayEvents(ui) {
  ui.close.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
  });
  ui.close.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    setStitchOverlayVisible(false);
  });

  ui.panel.addEventListener('mouseenter', () => {
    stitchState.pointerInside = true;
    activeCopyTarget = null;
  });
  ui.panel.addEventListener('mouseleave', () => {
    stitchState.pointerInside = false;
    stitchState.pointerInsideResult = false;
    stitchState.pointerPasteSlot = null;
    clearStitchCopyTarget();
  });
  ui.resultStage.addEventListener('mouseenter', () => {
    stitchState.pointerInsideResult = true;
    setStitchCopyTarget('result');
  });
  ui.resultStage.addEventListener('pointermove', () => {
    setStitchCopyTarget('result');
  });
  ui.resultStage.addEventListener('mouseleave', () => {
    stitchState.pointerInsideResult = false;
    clearStitchCopyTarget('result');
  });

  for (const zone of ui.zones) {
    zone.addEventListener('mouseenter', () => {
      stitchState.pointerPasteSlot = zone.dataset.slot;
      setStitchActiveSlot(zone.dataset.slot);
      setStitchCopyTarget(zone.dataset.slot);
    });
    zone.addEventListener('pointermove', () => {
      stitchState.pointerPasteSlot = zone.dataset.slot;
      setStitchActiveSlot(zone.dataset.slot);
      setStitchCopyTarget(zone.dataset.slot);
    });
    zone.addEventListener('mouseleave', () => {
      if (stitchState.pointerPasteSlot === zone.dataset.slot) stitchState.pointerPasteSlot = null;
      clearStitchCopyTarget(zone.dataset.slot);
    });
    zone.addEventListener('click', () => setStitchActiveSlot(zone.dataset.slot));
    zone.addEventListener('dblclick', () => {
      setStitchActiveSlot(zone.dataset.slot);
      ui.fileInput.click();
    });
    zone.addEventListener('dragover', (event) => {
      event.preventDefault();
      zone.classList.add('is-dragging');
      stitchState.pointerPasteSlot = zone.dataset.slot;
      setStitchActiveSlot(zone.dataset.slot);
    });
    zone.addEventListener('dragleave', () => {
      zone.classList.remove('is-dragging');
      if (stitchState.pointerPasteSlot === zone.dataset.slot) stitchState.pointerPasteSlot = null;
    });
    zone.addEventListener('drop', async (event) => {
      event.preventDefault();
      zone.classList.remove('is-dragging');
      const file = [...event.dataTransfer.files].find(item => item.type.startsWith('image/'));
      if (file) await setStitchImageFromFile(zone.dataset.slot, file);
    });
  }

  ui.fileInput.addEventListener('change', async () => {
    const file = ui.fileInput.files[0];
    if (file) await setStitchImageFromFile(stitchState.activeSlot, file);
    ui.fileInput.value = '';
  });

  ui.ratioInput.addEventListener('input', () => {
    ui.ratioValue.value = Number(ui.ratioInput.value).toFixed(2);
  });
  ui.compareRange.addEventListener('input', () => {
    setComparePercent(Number(ui.compareRange.value));
  });
  window.addEventListener('resize', fitResultComparison);

  ui.stitchButton.addEventListener('click', runStitchOverlay);
  ui.copyButton.addEventListener('click', copyStitchResult);
  ui.downloadButton.addEventListener('click', downloadStitchResult);
  bindOverlayDrag(ui);
}

function setStitchCopyTarget(slot) {
  const record = getStitchCopyRecord(slot);
  if (!record) {
    activeCopyTarget = null;
    return;
  }
  activeCopyTarget = { type: 'stitch', slot };
}

function clearStitchCopyTarget(slot = null) {
  if (activeCopyTarget?.type !== 'stitch') return;
  if (slot && activeCopyTarget.slot !== slot) return;
  activeCopyTarget = null;
}

function getStitchCopyRecord(slot) {
  if (slot === 'background') {
    return stitchState.background && {
      base64: stitchState.background.base64,
      mimeType: 'image/png',
      dot: stitchOverlay.backgroundDot,
    };
  }
  if (slot === 'crop') {
    return stitchState.crop && {
      base64: stitchState.crop.base64,
      mimeType: 'image/png',
      dot: stitchOverlay.cropDot,
    };
  }
  if (slot === 'result') {
    return stitchState.result && {
      base64: stitchState.result.base64,
      mimeType: stitchState.result.mimeType || 'image/png',
      dot: stitchOverlay.resultDot,
    };
  }
  return null;
}

function bindOverlayDrag(ui) {
  const handle = ui.shadow.querySelector('[data-drag-handle]');
  let drag = null;

  handle.addEventListener('pointerdown', (event) => {
    if (event.target.closest?.('button, input, textarea, select, a')) return;
    drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left: ui.host.getBoundingClientRect().left,
      top: ui.host.getBoundingClientRect().top,
    };
    handle.setPointerCapture(event.pointerId);
  });

  handle.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const nextLeft = Math.min(Math.max(8, drag.left + event.clientX - drag.startX), window.innerWidth - 80);
    const nextTop = Math.min(Math.max(8, drag.top + event.clientY - drag.startY), window.innerHeight - 80);
    ui.host.style.left = `${nextLeft}px`;
    ui.host.style.top = `${nextTop}px`;
    ui.host.style.right = 'auto';
    fitResultComparison();
  });

  handle.addEventListener('pointerup', () => {
    drag = null;
  });
}

function setStitchActiveSlot(slot) {
  if (!stitchOverlay) return;
  stitchState.activeSlot = slot;
  stitchOverlay.backgroundDrop.classList.toggle('is-active', slot === 'background');
  stitchOverlay.cropDrop.classList.toggle('is-active', slot === 'crop');
}

function chooseStitchPasteSlot() {
  if (!stitchState.background) return 'background';
  if (!stitchState.crop) return 'crop';
  return stitchState.activeSlot;
}

async function pasteIntoStitchSlot(file, preferredSlot = chooseStitchPasteSlot()) {
  const slot = preferredSlot;
  if (file) {
    await setStitchImageFromFile(slot, file);
    return;
  }
  await pasteFromWindowsClipboard(slot);
}

async function pasteFromWindowsClipboard(preferredSlot = chooseStitchPasteSlot()) {
  if (stitchState.localPasteInFlight) return;
  stitchState.localPasteInFlight = true;
  try {
    const payload = await callLocalJson('/clipboard-image');
    if (!payload?.success) {
      throw new Error(payload?.error || '本地剪贴板接口返回失败');
    }
    await setStitchImageFromDataUrl(
      preferredSlot,
      `data:${payload.mimeType || 'image/png'};base64,${payload.image}`,
      'clipboard.png'
    );
  } catch (error) {
    setStitchMeta(`粘贴失败：${error.message || error}`, true);
  } finally {
    stitchState.localPasteInFlight = false;
  }
}

async function setStitchImageFromFile(slot, file) {
  if (!file) return;
  const dataUrl = await fileToDataUrl(file);
  await setStitchImageFromDataUrl(slot, dataUrl, file.name || `${slot}.png`);
}

async function setStitchImageFromDataUrl(slot, dataUrl, name) {
  const record = {
    dataUrl,
    base64: dataUrl.split(',')[1],
    name,
  };

  stitchState[slot] = record;
  stitchState.result = null;
  updateStitchPreview(slot, dataUrl);
  clearStitchResult();
  setStitchActiveSlot(slot === 'background' ? 'crop' : 'background');
  setStitchCopyTarget(slot);
  setStitchMeta('两张图准备好后点击拼接。');
  refreshStitchControls();
}

function updateStitchPreview(slot, dataUrl) {
  const drop = slot === 'background' ? stitchOverlay.backgroundDrop : stitchOverlay.cropDrop;
  const preview = slot === 'background' ? stitchOverlay.backgroundPreview : stitchOverlay.cropPreview;
  preview.src = dataUrl;
  drop.classList.add('has-image');
}

async function runStitchOverlay() {
  if (!stitchState.background || !stitchState.crop) return;

  setStitchBusy(true);
  setStitchMeta('正在匹配特征点并叠放图块。');

  try {
    const payload = await callLocalJson('/stitch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        background: stitchState.background.base64,
        crop: stitchState.crop.base64,
        ratio: Number(stitchOverlay.ratioInput.value),
      }),
    });
    if (!payload?.success) {
      throw new Error(payload?.error || '本地服务返回失败');
    }

    const dataUrl = `data:${payload.mimeType || 'image/png'};base64,${payload.image}`;
    stitchState.result = {
      dataUrl,
      base64: payload.image,
      overlayDataUrl: `data:${payload.mimeType || 'image/png'};base64,${payload.overlay}`,
      overlayBase64: payload.overlay,
      mimeType: payload.mimeType || 'image/png',
      info: payload.info || {},
    };

    stitchOverlay.resultBasePreview.src = stitchState.background.dataUrl;
    stitchOverlay.resultOverlayPreview.src = stitchState.result.overlayDataUrl;
    stitchOverlay.resultStage.classList.add('has-image');
    fitResultComparison();
    setComparePercent(stitchState.comparePercent);
    if (stitchState.pointerInsideResult) setStitchCopyTarget('result');
    stitchOverlay.copyButton.disabled = false;
    stitchOverlay.downloadButton.disabled = false;
    setStitchInfoMeta(stitchState.result.info);
  } catch (error) {
    stitchState.result = null;
    setStitchMeta(error.message || String(error), true);
    refreshStitchControls();
  } finally {
    setStitchBusy(false);
  }
}

async function copyStitchResult() {
  await copyStitchTarget({ type: 'stitch', slot: 'result' });
}

async function copyStitchTarget(target) {
  const record = getStitchCopyRecord(target.slot);
  if (!record) return;

  try {
    const blob = await base64ToBlob(record.base64, record.mimeType);
    if (navigator.clipboard && window.ClipboardItem) {
      await navigator.clipboard.write([
        new ClipboardItem({ [record.mimeType]: blob }),
      ]);
    } else {
      await copyStitchBase64ViaLocalServer(record.base64);
    }
    showStitchCopySuccess(record.dot);
  } catch (error) {
    try {
      await copyStitchBase64ViaLocalServer(record.base64);
      showStitchCopySuccess(record.dot);
    } catch (fallbackError) {
      setStitchMeta(`复制失败：${fallbackError.message || error.message}`, true);
    }
  }
}

async function copyStitchBase64ViaLocalServer(base64) {
  const payload = await callLocalJson('/copy', {
    method: 'POST',
    body: base64,
  });
  if (!payload?.success) {
    throw new Error(payload?.error || '本地复制接口返回失败');
  }
}

function downloadStitchResult() {
  if (!stitchState.result) return;
  const link = document.createElement('a');
  link.href = stitchState.result.dataUrl;
  link.download = `stitch_result_${Date.now()}.png`;
  document.documentElement.appendChild(link);
  link.click();
  link.remove();
}

function showStitchCopySuccess(dot) {
  if (stitchState.copyDot && stitchState.copyDot !== dot) {
    stitchState.copyDot.classList.remove('is-green');
  }
  stitchState.copyDot = dot;
  dot.classList.add('is-green');
  if (stitchState.copyTimer) clearTimeout(stitchState.copyTimer);
  stitchState.copyTimer = setTimeout(() => {
    dot.classList.remove('is-green');
    if (stitchState.copyDot === dot) stitchState.copyDot = null;
  }, 1300);
}

function clearStitchResult() {
  stitchOverlay.resultBasePreview.removeAttribute('src');
  stitchOverlay.resultOverlayPreview.removeAttribute('src');
  stitchOverlay.resultStage.classList.remove('has-image');
  stitchOverlay.copyButton.disabled = true;
  stitchOverlay.downloadButton.disabled = true;
  stitchOverlay.resultDot.classList.remove('is-green');
  clearStitchCopyTarget('result');
}

function setComparePercent(value) {
  const percent = Math.min(100, Math.max(0, Number.isFinite(value) ? value : 50));
  stitchState.comparePercent = percent;
  if (!stitchOverlay) return;
  stitchOverlay.compareRange.value = String(percent);
  if (stitchState.result?.info?.width) {
    fitResultComparison();
  } else {
    stitchOverlay.resultOverlayLayer.style.width = `${percent}%`;
  }
}

function fitResultComparison() {
  if (!stitchOverlay || !stitchState.result?.info) return;

  const stage = stitchOverlay.resultStage;
  const info = stitchState.result.info;
  const imageWidth = Number(info.width);
  const imageHeight = Number(info.height);
  if (!imageWidth || !imageHeight) return;

  const stageRect = stage.getBoundingClientRect();
  const availableWidth = stageRect.width;
  const availableHeight = stageRect.height;
  const scale = Math.min(availableWidth / imageWidth, availableHeight / imageHeight);
  const displayWidth = Math.max(1, imageWidth * scale);
  const displayHeight = Math.max(1, imageHeight * scale);
  const left = (availableWidth - displayWidth) / 2;
  const top = (availableHeight - displayHeight) / 2;

  for (const layer of [stitchOverlay.resultBaseLayer, stitchOverlay.resultOverlayLayer]) {
    layer.style.left = `${left}px`;
    layer.style.top = `${top}px`;
    layer.style.height = `${displayHeight}px`;
  }

  stitchOverlay.resultBaseLayer.style.width = `${displayWidth}px`;
  stitchOverlay.resultOverlayLayer.style.width = `${displayWidth * (stitchState.comparePercent / 100)}px`;

  for (const image of [stitchOverlay.resultBasePreview, stitchOverlay.resultOverlayPreview]) {
    image.style.width = `${displayWidth}px`;
    image.style.height = `${displayHeight}px`;
  }
}

function refreshStitchControls() {
  stitchOverlay.stitchButton.disabled = !(stitchState.background && stitchState.crop);
}

function setStitchBusy(isBusy) {
  stitchOverlay.stitchButton.disabled = isBusy || !(stitchState.background && stitchState.crop);
  stitchOverlay.stitchButton.textContent = isBusy ? '拼接中' : '拼接';
}

function setStitchInfoMeta(info) {
  const bbox = Array.isArray(info.placed_bbox) ? info.placed_bbox.join(', ') : '未知';
  setStitchMeta(
    `匹配点 ${info.good_matches ?? '-'}，RANSAC 内点 ${info.ransac_inliers ?? '-'}，` +
    `输出 ${info.width ?? '-'}×${info.height ?? '-'}，区域 ${bbox}。`
  );
}

function setStitchMeta(text, isError = false) {
  if (!stitchOverlay) return;
  stitchOverlay.meta.textContent = text;
  stitchOverlay.meta.classList.toggle('is-error', isError);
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

function callLocalApi(path, options = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({
      action: 'localApi',
      path,
      method: options.method || 'GET',
      headers: options.headers || {},
      body: options.body,
    }, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!response?.success) {
        reject(new Error(response?.error || '本地服务连接失败'));
        return;
      }
      resolve(response);
    });
  });
}

async function callLocalJson(path, options = {}) {
  const response = await callLocalApi(path, options);
  return response.payload;
}
