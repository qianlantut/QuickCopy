"""
自动拼接算法：把"编辑后的图块"自动定位、拉伸、无缝拼回背景图。

原理：
  编辑只改了物体的一部分（如柜门），柜体/纹理/边缘等没变的部位在
  "图块"和"背景"里长得一样。用 SIFT 特征匹配找到这些相同部位，
  RANSAC 估计单应矩阵（含位置+缩放+旋转），把图块变形对齐回原位，
  最后用泊松融合让接缝不可见。

只需要两个输入：背景图 + 编辑后的图块。不需要坐标，不需要原始切块。
"""

import cv2
import numpy as np


class StitchError(Exception):
    """拼接失败时抛出，附带人类可读的原因。"""


def _to_gray(img: np.ndarray) -> np.ndarray:
    if img.ndim == 3:
        return cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    return img


def _detect_and_match(crop_gray, bg_gray, ratio=0.75, max_features=4000):
    """SIFT 特征 + KNN + Lowe ratio test，返回匹配的点对。"""
    sift = cv2.SIFT_create(nfeatures=max_features)
    kp_c, des_c = sift.detectAndCompute(crop_gray, None)
    kp_b, des_b = sift.detectAndCompute(bg_gray, None)

    if des_c is None or des_b is None or len(kp_c) < 4 or len(kp_b) < 4:
        raise StitchError("图块或背景上几乎检测不到特征点，无法定位。")

    matcher = cv2.BFMatcher(cv2.NORM_L2)
    knn = matcher.knnMatch(des_c, des_b, k=2)

    good = []
    for pair in knn:
        if len(pair) < 2:
            continue
        m, n = pair
        if m.distance < ratio * n.distance:
            good.append(m)

    if len(good) < 4:
        raise StitchError(
            f"可信匹配点太少（{len(good)} 个，至少需要 4 个）。"
            "可能图块改动过大，或图块不属于这张背景。"
        )

    src_pts = np.float32([kp_c[m.queryIdx].pt for m in good]).reshape(-1, 1, 2)
    dst_pts = np.float32([kp_b[m.trainIdx].pt for m in good]).reshape(-1, 1, 2)
    return src_pts, dst_pts, len(good)


def _seamless_or_alpha(bg, warped, mask, center):
    """优先泊松融合；越界/失败时退化为羽化 alpha 混合，保证总能出图。"""
    try:
        # 稍微腐蚀 mask，避免边缘伪影
        eroded = cv2.erode(mask, np.ones((3, 3), np.uint8), iterations=1)
        return cv2.seamlessClone(warped, bg, eroded, center, cv2.NORMAL_CLONE)
    except cv2.error:
        # 羽化边缘做 alpha 混合
        blur = cv2.GaussianBlur(mask, (0, 0), sigmaX=3)
        alpha = (blur.astype(np.float32) / 255.0)[..., None]
        out = warped.astype(np.float32) * alpha + bg.astype(np.float32) * (1 - alpha)
        return out.astype(np.uint8)


def stitch(background_bgr: np.ndarray, crop_bgr: np.ndarray, ratio: float = 0.75):
    """
    把编辑后的图块拼回背景。

    入参均为 BGR 的 uint8 numpy 数组（OpenCV 默认格式）。
    返回 (result_bgr, info_dict)。
    """
    if background_bgr is None or crop_bgr is None:
        raise StitchError("背景图或图块为空。")

    bg = background_bgr.copy()
    crop = crop_bgr.copy()

    bg_gray = _to_gray(bg)
    crop_gray = _to_gray(crop)

    # 1) 特征匹配
    src_pts, dst_pts, n_good = _detect_and_match(crop_gray, bg_gray, ratio=ratio)

    # 2) RANSAC 估计单应矩阵（图块坐标 -> 背景坐标）
    H, inlier_mask = cv2.findHomography(src_pts, dst_pts, cv2.RANSAC, 5.0)
    if H is None:
        raise StitchError("单应矩阵估计失败，匹配点几何关系不一致。")
    n_inliers = int(inlier_mask.sum()) if inlier_mask is not None else 0
    if n_inliers < 4:
        raise StitchError(f"RANSAC 内点过少（{n_inliers} 个），定位不可靠。")

    bg_h, bg_w = bg.shape[:2]

    # 3) 把图块按 H 投影到背景画布
    warped = cv2.warpPerspective(crop, H, (bg_w, bg_h))

    # 用一张纯白图同样投影，得到图块覆盖区域的 mask
    white = np.full(crop.shape[:2], 255, np.uint8)
    warped_mask = cv2.warpPerspective(white, H, (bg_w, bg_h))
    warped_mask = (warped_mask > 0).astype(np.uint8) * 255

    if warped_mask.sum() == 0:
        raise StitchError("图块投影后落在背景之外，定位失败。")

    # mask 的中心（泊松融合需要）
    ys, xs = np.where(warped_mask > 0)
    center = (int((xs.min() + xs.max()) / 2), int((ys.min() + ys.max()) / 2))

    # 4) 无缝融合
    result = _seamless_or_alpha(bg, warped, warped_mask, center)

    info = {
        "good_matches": n_good,
        "ransac_inliers": n_inliers,
        "homography": H.tolist(),
        "placed_bbox": [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())],
        "warped_bgr": warped,       # 图块投影到背景画布后的 BGR（未覆盖处为黑）
        "alpha": warped_mask,       # 0/255，图块覆盖处=255，可作透明通道
    }
    return result, info
