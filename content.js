// content.js —— v1.4.0 (双线分流架构)
// 职责：悬停检测 + 蓝绿点 UI + Ctrl+C 拦截 + 双线分发逻辑

console.log('[图片快捷复制] v1.4.0 内容脚本加载成功 (支持本地中转通道)');

let hoveredImage = null;
let hoveredImagePngPromise = null;
let hoveredImageBase64 = null;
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
      const src = target.src;
      if (src) {
        hoveredImagePngPromise = prefetchAndConvert(src);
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

  if (isCopyKey && hoveredImage && hoveredImagePngPromise) {
    console.log('[图片快捷复制] ✅ 检测到 Ctrl+C，启动双线分发策略');
    e.preventDefault();
    e.stopPropagation();

    const img = hoveredImage;
    const pngPromise = hoveredImagePngPromise;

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
}, true);

// ==================== 本地直连通道逻辑 ====================
function fallbackToLocalServer(pngPromise, img) {
  pngPromise.then(pngBlob => {
    if (!pngBlob) throw new Error('预解析 Blob 数据为空');
    return blobToBase64(pngBlob);
  }).then(base64 => {
    if (!base64) return;
    
    console.log(`[本地通道] 正在发送图片数据至 127.0.0.1:5005... (长度: ${base64.length})`);
    
    return fetch('http://127.0.0.1:5005/copy', {
      method: 'POST',
      body: base64
    });
  }).then(response => {
    if (!response) return;
    if (response.ok) {
      console.log('[本地通道] 🎉 本地 Python 服务写入剪贴板成功！');
      triggerSuccessFeedback(img);
    } else {
      console.error('[本地通道] ❌ 本地 Python 服务返回错误状态码:', response.status);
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
  const padding = 6, dotWidth = 12;
  dotElement.style.top = `${rect.top - bodyRect.top + padding}px`;
  dotElement.style.left = `${rect.right - bodyRect.left - padding - dotWidth}px`;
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
