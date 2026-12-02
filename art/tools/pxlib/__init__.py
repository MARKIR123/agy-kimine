"""Shared pixel-art restoration, pixelization, and editor handoff library (pxlib)."""

from .bg_clean import (
    clean_native_sulk_mask,
    clean_orphans_and_align,
    is_shelf_or_floor_bg,
    remove_white_background,
)
from .editor_handoff import register_editor_frame
from .eyewhite import (
    DEFAULT_EYE_WHITE_HEX,
    DEFAULT_EYE_WHITE_RGB,
    clean_eye_whites,
    locate_eye_pair,
    render_eyewhite_review,
    resolve_eye_white_rgb,
)
from .grid_sample import (
    build_edge_locked_lines,
    detect_grid_params,
    downsample_on_grid,
    sample_uniform_grid,
)
from .model_sheet import (
    DEFAULT_HEIGHT_LINES,
    build_turnaround_sheets,
    check_height_alignment,
    measure_view_extents,
)
from .palette import (
    load_palette,
    outline_aware_pixel_rescale,
    prep_reference_image,
    quantize_to_ref_palette,
    scale_sprite_checked,
)
from .review_set import (
    CHANGED_RGBA,
    UNCERTAIN_RGBA,
    build_review_set,
    load_uncertain_map,
)
from .speckle import (
    detect_speckles,
    render_speckle_review,
    save_speckle_json,
)
from .summary import format_check_summary
from .whites import (
    ALL_WHITE_REGIONS,
    DEFAULT_WHITE_SCALE,
    clean_whites,
    parse_regions,
    render_whites_review,
)

__all__ = [
    "ALL_WHITE_REGIONS",
    "CHANGED_RGBA",
    "DEFAULT_EYE_WHITE_HEX",
    "DEFAULT_EYE_WHITE_RGB",
    "DEFAULT_HEIGHT_LINES",
    "DEFAULT_WHITE_SCALE",
    "UNCERTAIN_RGBA",
    "build_edge_locked_lines",
    "build_review_set",
    "build_turnaround_sheets",
    "check_height_alignment",
    "clean_eye_whites",
    "clean_native_sulk_mask",
    "clean_orphans_and_align",
    "clean_whites",
    "detect_grid_params",
    "detect_speckles",
    "downsample_on_grid",
    "format_check_summary",
    "is_shelf_or_floor_bg",
    "load_palette",
    "load_uncertain_map",
    "locate_eye_pair",
    "measure_view_extents",
    "outline_aware_pixel_rescale",
    "parse_regions",
    "prep_reference_image",
    "quantize_to_ref_palette",
    "register_editor_frame",
    "remove_white_background",
    "render_eyewhite_review",
    "render_speckle_review",
    "render_whites_review",
    "resolve_eye_white_rgb",
    "sample_uniform_grid",
    "save_speckle_json",
    "scale_sprite_checked",
]
