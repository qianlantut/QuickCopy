"""
最简工具：上传背景图 + 上传编辑后的图块 -> 自动拼接 -> 滑动对比 + 导出。

运行：
    python app.py
然后浏览器打开终端里显示的本地地址（默认 http://127.0.0.1:7860）。
"""

import os
import tempfile

# 本机若配了代理，需让 127.0.0.1/localhost 绕过，否则 Gradio 启动自检会 502。
# 必须在导入 gradio 之前设置。
os.environ.setdefault("NO_PROXY", "127.0.0.1,localhost")
os.environ.setdefault("no_proxy", "127.0.0.1,localhost")

import cv2
import numpy as np
import gradio as gr

from stitch import stitch, StitchError


def _save_png(img_bgr_or_bgra, name):
    """存成 PNG 到临时目录，返回路径（带 alpha 的会保留透明）。"""
    path = os.path.join(tempfile.gettempdir(), f"stitch_{name}.png")
    cv2.imwrite(path, img_bgr_or_bgra)
    return path


def run(background_rgb, crop_rgb, ratio):
    # 输出顺序：对比滑块, 完整图下载, 匹配图下载, 日志
    if background_rgb is None or crop_rgb is None:
        return None, None, None, "请同时上传背景图和图块。"

    # Gradio 给的是 RGB，OpenCV 用 BGR
    bg_bgr = cv2.cvtColor(background_rgb, cv2.COLOR_RGB2BGR)
    crop_bgr = cv2.cvtColor(crop_rgb, cv2.COLOR_RGB2BGR)

    try:
        result_bgr, info = stitch(bg_bgr, crop_bgr, ratio=ratio)
    except StitchError as e:
        return None, None, None, f"拼接失败：{e}"
    except Exception as e:  # noqa: BLE001
        return None, None, None, f"出错了：{e}"

    result_rgb = cv2.cvtColor(result_bgr, cv2.COLOR_BGR2RGB)

    # 完整拼接图 PNG
    full_path = _save_png(result_bgr, "full")

    # 匹配图：透明背景 + 拉伸后的图块（BGRA，alpha=覆盖区域）
    match_bgra = np.dstack([info["warped_bgr"], info["alpha"]])
    match_path = _save_png(match_bgra, "match")

    msg = (
        f"拼接成功 ✓\n"
        f"匹配点：{info['good_matches']}　RANSAC 内点：{info['ransac_inliers']}\n"
        f"放置区域 (x1,y1,x2,y2)：{info['placed_bbox']}"
    )

    # ImageSlider 接收 (左图, 右图)
    return (background_rgb, result_rgb), full_path, match_path, msg


with gr.Blocks(title="图块自动拼接") as demo:
    gr.Markdown(
        "## 图块自动拼接\n"
        "上传**背景图**和**编辑后的图块**，自动定位、拉伸并无缝拼回原位。\n"
        "拼接后可拖动滑块对比效果，并选择导出完整图或透明匹配图。"
    )
    with gr.Row():
        bg_in = gr.Image(label="背景图", type="numpy")
        crop_in = gr.Image(label="编辑后的图块", type="numpy")
    ratio = gr.Slider(
        0.5, 0.9, value=0.75, step=0.05,
        label="匹配严格度 (越小越严格，误匹配越少；定位不到时可调大)",
    )
    btn = gr.Button("拼接", variant="primary")

    compare = gr.ImageSlider(label="拖动对比：左=背景　右=拼接后", type="numpy")
    out_msg = gr.Textbox(label="日志", lines=4)
    with gr.Row():
        dl_full = gr.DownloadButton("导出完整拼接图 (PNG)")
        dl_match = gr.DownloadButton("导出匹配图 (透明背景 PNG)")

    btn.click(
        run,
        inputs=[bg_in, crop_in, ratio],
        outputs=[compare, dl_full, dl_match, out_msg],
    )


if __name__ == "__main__":
    demo.launch()
