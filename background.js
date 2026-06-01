// background.js —— v1.5.0
// 职责：跨域图片下载代理 + 图块拼接侧边栏快捷键入口。

console.log('[background] Service Worker 启动');

configureSidePanel();

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanel();
});

function configureSidePanel() {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch(error => console.error('[sidePanel] 设置点击行为失败:', error));
}

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'open-stitch-panel') return;

  try {
    const currentWindow = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    await chrome.sidePanel.open({ windowId: currentWindow.id });
  } catch (error) {
    console.error('[sidePanel] 快捷键打开失败:', error);
  }
});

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
