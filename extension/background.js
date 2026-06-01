// background.js —— v1.6.0
// 职责：跨域图片下载代理 + 图块拼接悬浮窗入口。

console.log('[background] Service Worker 启动');

chrome.action.onClicked.addListener(() => {
  toggleStitchOverlayInActiveTab();
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'open-stitch-panel') return;
  await toggleStitchOverlayInActiveTab();
});

async function toggleStitchOverlayInActiveTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    await sendToggleMessage(tab.id);
  } catch (error) {
    console.error('[stitchOverlay] 打开失败:', error);
  }
}

async function sendToggleMessage(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { action: 'toggleStitchOverlay' });
  } catch (error) {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['extension/content.js'],
    });
    await chrome.tabs.sendMessage(tabId, { action: 'toggleStitchOverlay' });
  }
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  // ===== 跨域图片下载代理 =====
  if (request.action === 'fetchImage') {
    fetchImage(request.url)
      .then(result => sendResponse({ success: true, data: result.base64, mimeType: result.mimeType }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true; // 保持通道用于异步应答
  }
});

async function fetchImage(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  const mimeType = response.headers.get('content-type') || 'image/png';
  const buffer = await response.arrayBuffer();
  const base64 = arrayBufferToBase64(buffer);
  return { base64, mimeType };
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}
