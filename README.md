# 图片快捷复制与拼接工具

Chrome 本地解压扩展，包含网页图片快捷复制和页面内悬浮拼接工具。

## 目录结构

- `manifest.json`：Chrome 扩展入口文件，加载扩展时选择项目根目录。
- `extension/`：扩展脚本和样式。
- `assets/`：扩展图标等静态资源。
- `native/`：Windows 本地 Python 服务、拼接算法和依赖清单。
- `scripts/`：辅助启动脚本。
- `legacy/`：旧版 Gradio 工具和已废弃的 side panel 版本，仅作备份。
- `logs/`：历史日志；新日志会写入 `native/server.log`，不纳入 Git。

## 使用

1. 安装依赖：`python -m pip install -r native/requirements.txt`
2. 启动本地服务：双击 `scripts/start_server_silent.vbs`
3. 在 `chrome://extensions` 加载项目根目录。
4. 普通网页图片 hover 后按 `Ctrl+C` 复制。
5. 按 `Ctrl+Shift+Y` 打开悬浮拼接工具。
