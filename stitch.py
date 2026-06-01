"""
Automatic image block stitching.

The edited crop is matched back onto the background with SIFT features,
RANSAC homography, and seamless blending.
"""

import cv2
import numpy as np


class StitchError(Exception):
    """Raised when stitching cannot produce a reliable result."""


def _to_gray(img: np.ndarray) -> np.ndarray:
    if img.ndim == 3:
        return cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    return img


def _detect_and_match(crop_gray, bg_gray, ratio=0.75, max_features=4000):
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
    try:
        eroded = cv2.erode(mask, np.ones((3, 3), np.uint8), iterations=1)
        return cv2.seamlessClone(warped, bg, eroded, center, cv2.NORMAL_CLONE)
    except cv2.error:
        blur = cv2.GaussianBlur(mask, (0, 0), sigmaX=3)
        alpha = (blur.astype(np.float32) / 255.0)[..., None]
        out = warped.astype(np.float32) * alpha + bg.astype(np.float32) * (1 - alpha)
        return out.astype(np.uint8)


def stitch(background_bgr: np.ndarray, crop_bgr: np.ndarray, ratio: float = 0.75):
    if background_bgr is None or crop_bgr is None:
        raise StitchError("背景图或图块为空。")

    bg = background_bgr.copy()
    crop = crop_bgr.copy()

    bg_gray = _to_gray(bg)
    crop_gray = _to_gray(crop)

    src_pts, dst_pts, n_good = _detect_and_match(crop_gray, bg_gray, ratio=ratio)

    H, inlier_mask = cv2.findHomography(src_pts, dst_pts, cv2.RANSAC, 5.0)
    if H is None:
        raise StitchError("单应矩阵估计失败，匹配点几何关系不一致。")
    n_inliers = int(inlier_mask.sum()) if inlier_mask is not None else 0
    if n_inliers < 4:
        raise StitchError(f"RANSAC 内点过少（{n_inliers} 个），定位不可靠。")

    bg_h, bg_w = bg.shape[:2]
    warped = cv2.warpPerspective(crop, H, (bg_w, bg_h))

    white = np.full(crop.shape[:2], 255, np.uint8)
    warped_mask = cv2.warpPerspective(white, H, (bg_w, bg_h))
    warped_mask = (warped_mask > 0).astype(np.uint8) * 255

    if warped_mask.sum() == 0:
        raise StitchError("图块投影后落在背景之外，定位失败。")

    ys, xs = np.where(warped_mask > 0)
    center = (int((xs.min() + xs.max()) / 2), int((ys.min() + ys.max()) / 2))
    result = _seamless_or_alpha(bg, warped, warped_mask, center)

    info = {
        "good_matches": n_good,
        "ransac_inliers": n_inliers,
        "homography": H.tolist(),
        "placed_bbox": [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())],
        "warped_bgr": warped,
        "alpha": warped_mask,
    }
    return result, info
