"""
Automatic image block stitching.

The edited crop is matched back onto the background with SIFT features,
RANSAC homography, and direct overlay.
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


def _projected_size(homography, width, height):
    corners = np.float32([
        [0, 0],
        [width, 0],
        [width, height],
        [0, height],
    ]).reshape(-1, 1, 2)
    projected = cv2.perspectiveTransform(corners, homography).reshape(-1, 2)
    projected_width = (
        np.linalg.norm(projected[1] - projected[0])
        + np.linalg.norm(projected[2] - projected[3])
    ) / 2
    projected_height = (
        np.linalg.norm(projected[3] - projected[0])
        + np.linalg.norm(projected[2] - projected[1])
    ) / 2
    return max(projected_width, 1), max(projected_height, 1)


def _prepare_crop_for_warp(crop, homography, projected_width, projected_height):
    crop_h, crop_w = crop.shape[:2]
    projected_scale = max(projected_width / crop_w, projected_height / crop_h)
    if projected_scale >= 0.75:
        return crop, homography

    pre_scale = min(1.0, max(projected_scale * 1.5, 0.05))
    resized_w = max(1, int(round(crop_w * pre_scale)))
    resized_h = max(1, int(round(crop_h * pre_scale)))
    resized = cv2.resize(crop, (resized_w, resized_h), interpolation=cv2.INTER_AREA)
    scale_to_original = np.array(
        [
            [1.0 / pre_scale, 0, 0],
            [0, 1.0 / pre_scale, 0],
            [0, 0, 1],
        ],
        dtype=np.float64,
    )
    return resized, homography @ scale_to_original


def _warp_crop_antialiased(crop, homography, output_size):
    projected_width, projected_height = _projected_size(
        homography,
        crop.shape[1],
        crop.shape[0],
    )
    crop_for_warp, adjusted_homography = _prepare_crop_for_warp(
        crop,
        homography,
        projected_width,
        projected_height,
    )
    warped = cv2.warpPerspective(
        crop_for_warp,
        adjusted_homography,
        output_size,
        flags=cv2.INTER_LANCZOS4,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(0, 0, 0),
    )
    alpha_src = np.full(crop_for_warp.shape[:2], 255, np.uint8)
    alpha = cv2.warpPerspective(
        alpha_src,
        adjusted_homography,
        output_size,
        flags=cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=0,
    )
    return warped, alpha


def _direct_overlay(bg, warped, alpha):
    result = bg.copy()
    full = alpha >= 255
    partial = (alpha > 0) & (alpha < 255)
    result[full] = warped[full]
    if np.any(partial):
        blend = (alpha[partial].astype(np.float32) / 255.0)[:, None]
        result[partial] = (
            warped[partial].astype(np.float32) * blend
            + bg[partial].astype(np.float32) * (1.0 - blend)
        ).round().clip(0, 255).astype(np.uint8)
    return result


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
    warped, warped_mask = _warp_crop_antialiased(crop, H, (bg_w, bg_h))

    if warped_mask.sum() == 0:
        raise StitchError("图块投影后落在背景之外，定位失败。")

    ys, xs = np.where(warped_mask > 0)
    result = _direct_overlay(bg, warped, warped_mask)

    info = {
        "good_matches": n_good,
        "ransac_inliers": n_inliers,
        "homography": H.tolist(),
        "placed_bbox": [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())],
        "warped_bgr": warped,
        "alpha": warped_mask,
    }
    return result, info
