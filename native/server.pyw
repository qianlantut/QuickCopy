import base64
import io
import json
import sys
import os
import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.dont_write_bytecode = True

# ===== 日志静默记录模块 =====
# 为了支持 pythonw.exe 无黑框运行，我们将所有的 print 输出重定向到 server.log 文件中
LOG_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'server.log')

class LoggerWriter:
    def write(self, message):
        if message.strip():
            try:
                with open(LOG_FILE, 'a', encoding='utf-8') as f:
                    timestamp = datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')
                    f.write(f"[{timestamp}] {message}\n")
            except Exception:
                pass
    def flush(self):
        pass

# 接管标准输出和错误输出
sys.stdout = LoggerWriter()
sys.stderr = LoggerWriter()

try:
    from PIL import Image
except ImportError:
    print("错误: 缺少 Pillow 库。请在命令行运行 'pip install pillow' 进行安装。")
    sys.exit(1)

try:
    import win32clipboard
except ImportError:
    print("错误: 缺少 pywin32 库。请在命令行运行 'pip install pywin32' 进行安装。")
    sys.exit(1)

try:
    import cv2
    import numpy as np
    from stitch import StitchError, stitch
except Exception as e:  # noqa: BLE001
    cv2 = None
    np = None
    StitchError = Exception
    stitch = None
    print(f"[WARN] 拼接模块不可用: {e}")


def decode_base64_payload(value):
    if not value:
        raise ValueError("图片数据为空。")
    if "," in value and value.strip().lower().startswith("data:"):
        value = value.split(",", 1)[1]
    return base64.b64decode(value)


def decode_image_bgr(value):
    if cv2 is None or np is None:
        raise RuntimeError("拼接依赖未加载，请安装 opencv-contrib-python 和 numpy。")
    data = decode_base64_payload(value)
    arr = np.frombuffer(data, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("图片无法解码，请使用 PNG/JPG/WebP 等常见图片格式。")
    return img


def encode_png_base64(img_bgr):
    ok, buf = cv2.imencode(".png", img_bgr)
    if not ok:
        raise RuntimeError("拼接结果 PNG 编码失败。")
    return base64.b64encode(buf.tobytes()).decode("ascii")


def encode_overlay_png_base64(info):
    overlay_bgra = np.dstack([info["warped_bgr"], info["alpha"]])
    ok, buf = cv2.imencode(".png", overlay_bgra)
    if not ok:
        raise RuntimeError("分割图层 PNG 编码失败。")
    return base64.b64encode(buf.tobytes()).decode("ascii")


def clean_stitch_info(info, result_bgr):
    h, w = result_bgr.shape[:2]
    return {
        "good_matches": info.get("good_matches"),
        "ransac_inliers": info.get("ransac_inliers"),
        "placed_bbox": info.get("placed_bbox"),
        "width": int(w),
        "height": int(h),
    }


def dib_to_png_base64(dib_data):
    if len(dib_data) < 40:
        raise ValueError("剪贴板图片数据不完整。")

    header_size = int.from_bytes(dib_data[0:4], "little", signed=False)
    bit_count = int.from_bytes(dib_data[14:16], "little", signed=False)
    compression = int.from_bytes(dib_data[16:20], "little", signed=False)
    colors_used = 0
    if header_size >= 40 and len(dib_data) >= 36:
        colors_used = int.from_bytes(dib_data[32:36], "little", signed=False)

    palette_colors = colors_used or ((1 << bit_count) if bit_count <= 8 else 0)
    palette_size = palette_colors * 4
    bitfield_size = 12 if compression == 3 and header_size == 40 else 0
    pixel_offset = 14 + header_size + palette_size + bitfield_size
    file_size = 14 + len(dib_data)
    bmp_header = (
        b"BM"
        + file_size.to_bytes(4, "little")
        + b"\x00\x00\x00\x00"
        + pixel_offset.to_bytes(4, "little")
    )

    img = Image.open(io.BytesIO(bmp_header + dib_data))
    output = io.BytesIO()
    img.convert("RGBA").save(output, "PNG")
    return base64.b64encode(output.getvalue()).decode("ascii")


def get_clipboard_png_base64():
    win32clipboard.OpenClipboard()
    try:
        if win32clipboard.IsClipboardFormatAvailable(win32clipboard.CF_DIB):
            dib_data = win32clipboard.GetClipboardData(win32clipboard.CF_DIB)
            return dib_to_png_base64(dib_data)

        cf_dibv5 = 17
        if win32clipboard.IsClipboardFormatAvailable(cf_dibv5):
            dib_data = win32clipboard.GetClipboardData(cf_dibv5)
            return dib_to_png_base64(dib_data)
    finally:
        win32clipboard.CloseClipboard()

    raise ValueError("剪贴板里没有可读取的图片。")


def set_clipboard_dib(dib_data):
    """通过 win32clipboard 强制写入 CF_DIB 格式像素到剪贴板"""
    win32clipboard.OpenClipboard()
    try:
        win32clipboard.EmptyClipboard()
        win32clipboard.SetClipboardData(win32clipboard.CF_DIB, dib_data)
    finally:
        win32clipboard.CloseClipboard()

class ClipboardHandler(BaseHTTPRequestHandler):
    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def send_json(self, status, payload):
        data = json.dumps(payload, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path in ('/', '/health'):
            self.send_json(200, {
                "success": True,
                "service": "image-copy-stitch",
                "status": "ok",
            })
        elif self.path == '/clipboard-image':
            try:
                image_base64 = get_clipboard_png_base64()
                self.send_json(200, {
                    "success": True,
                    "image": image_base64,
                    "mimeType": "image/png",
                })
            except Exception as e:  # noqa: BLE001
                print(f"[ERR] 读取剪贴板图片失败: {e}")
                self.send_json(404, {"success": False, "error": str(e)})
        else:
            self.send_json(404, {"success": False, "error": "接口不存在。"})

    def do_POST(self):
        if self.path == '/copy':
            try:
                content_length = int(self.headers['Content-Length'])
                post_data = self.rfile.read(content_length).decode('utf-8')
                
                png_bytes = decode_base64_payload(post_data)
                
                img = Image.open(io.BytesIO(png_bytes))
                output = io.BytesIO()
                img.convert("RGB").save(output, "BMP")
                
                dib_data = output.getvalue()[14:]
                
                set_clipboard_dib(dib_data)
                
                print(f"[OK] 成功从 Chrome 接收图片并写入剪贴板 (大小: {len(dib_data)} bytes)")
                self.send_json(200, {"success": True})
            except Exception as e:
                print(f"[ERR] 处理失败: {e}")
                self.send_json(500, {"success": False, "error": str(e)})
        elif self.path == '/stitch':
            try:
                if stitch is None:
                    raise RuntimeError("拼接模块不可用，请确认依赖已安装。")

                content_length = int(self.headers['Content-Length'])
                body = self.rfile.read(content_length).decode('utf-8')
                payload = json.loads(body)

                background = decode_image_bgr(payload.get("background"))
                crop = decode_image_bgr(payload.get("crop"))
                ratio = float(payload.get("ratio", 0.75))
                ratio = min(max(ratio, 0.5), 0.9)

                result_bgr, info = stitch(background, crop, ratio=ratio)
                result_base64 = encode_png_base64(result_bgr)
                response = {
                    "success": True,
                    "image": result_base64,
                    "overlay": encode_overlay_png_base64(info),
                    "mimeType": "image/png",
                    "info": clean_stitch_info(info, result_bgr),
                }
                print(
                    "[OK] 拼接完成 "
                    f"(匹配点: {info.get('good_matches')}, "
                    f"RANSAC 内点: {info.get('ransac_inliers')})"
                )
                self.send_json(200, response)
            except StitchError as e:
                print(f"[ERR] 拼接失败: {e}")
                self.send_json(422, {"success": False, "error": f"拼接失败：{e}"})
            except Exception as e:  # noqa: BLE001
                print(f"[ERR] 拼接处理失败: {e}")
                self.send_json(500, {"success": False, "error": f"出错了：{e}"})
        else:
            self.send_json(404, {"success": False, "error": "接口不存在。"})

    def log_message(self, format, *args):
        # 屏蔽自带的 HTTP 日志，保持我们自定义日志的干净
        pass

if __name__ == '__main__':
    PORT = 5005
    server = ThreadingHTTPServer(('127.0.0.1', PORT), ClipboardHandler)
    server.daemon_threads = True
    print(f"[START] 图片快捷复制与拼接服务已启动 (端口: {PORT})")
    try:
        server.serve_forever()
    except Exception as e:
        print(f"服务异常退出: {e}")
