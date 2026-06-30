# 图片快捷复制与拼接工具

Chrome 本地解压扩展，包含网页图片快捷复制和页面内悬浮拼接工具。

## 目录结构

- `manifest.json`：Chrome 扩展入口文件，加载扩展时选择项目根目录。
- `extension/`：扩展脚本和样式。
- `assets/`：扩展图标等静态资源。
- `native/`：Windows 本地 Python 服务、拼接算法和依赖清单。
- `scripts/`：辅助启动脚本。

## 使用

1. 双击 `scripts/install_all.bat`，自动检查 Python、安装依赖、设置开机自启并启动本地服务。
2. 在 `chrome://extensions` 加载项目根目录。
3. 普通网页图片 hover 后按 `Ctrl+C` 复制。
4. 按 `Ctrl+Shift+Y` 打开悬浮拼接工具。

如果只需要手动启动或修复本地服务，可以双击 `scripts/start_server_silent.vbs`。
