#!/usr/bin/env python3
"""
Gravity Studio Local Video Creation, Animation, Editing & Probe Worker.
100% local rendering using Pillow + NumPy + OpenCV + bundled static FFmpeg.
Streams NDJSON events:
  {"type": "progress", "stage": "...", "percent": 0-100, "message": "..."}
  {"type": "result", "ok": true|false, ...}
"""

import argparse
import base64
import io
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import traceback
import wave
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont


def emit(payload):
    cap = globals().get("_EMIT_CAPTURE")
    if cap is not None and isinstance(payload, dict) and payload.get("type") == "result":
        cap.append(payload)
        return
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def progress(stage, percent, message):
    emit({
        "type": "progress",
        "stage": stage,
        "percent": max(0, min(100, int(round(percent)))),
        "message": str(message),
    })


def resolve_ffmpeg():
    explicit = os.environ.get("FFMPEG_BIN", "").strip()
    if explicit and Path(explicit).exists():
        return explicit
    win_sys = Path(r"M:\Tools\ffmpeg\bin\ffmpeg.exe")
    if win_sys.exists():
        return str(win_sys)
    which = shutil.which("ffmpeg")
    if which:
        return which
    try:
        import imageio_ffmpeg
        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).exists():
            return exe
    except Exception:
        pass
    return ""


def _ffmpeg_escape_filter_path(p):
    # Escape backslashes, drive colon, and single quotes for FFmpeg filter options on Windows
    return str(Path(p).resolve()).replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


def _win_flags():
    return subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0


def _load_font(size, bold=False):
    size = max(10, int(size))
    win_fonts = Path(os.environ.get("WINDIR", "C:\\Windows")) / "Fonts"
    candidates = (
        ["segoeuib.ttf", "arialbd.ttf", "calibrib.ttf", "impact.ttf", "verdanab.ttf"]
        if bold
        else ["segoeui.ttf", "arial.ttf", "calibri.ttf", "verdana.ttf"]
    )
    for name in candidates:
        fp = win_fonts / name
        if fp.exists():
            try:
                return ImageFont.truetype(str(fp), size)
            except Exception:
                pass
    try:
        return ImageFont.load_default(size=size)
    except Exception:
        return ImageFont.load_default()


def _hex_rgb(val, fallback=(11, 87, 208)):
    s = str(val or "").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(ch * 2 for ch in s)
    if len(s) == 6:
        try:
            return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
        except Exception:
            pass
    return fallback


def _ease_out_cubic(t):
    t = max(0.0, min(1.0, float(t)))
    return 1.0 - (1.0 - t) ** 3


def _ease_in_out(t):
    t = max(0.0, min(1.0, float(t)))
    return t * t * (3.0 - 2.0 * t)


def _ease_out_back(t):
    t = max(0.0, min(1.0, float(t)))
    c1 = 1.70158
    c3 = c1 + 1.0
    return 1.0 + c3 * ((t - 1.0) ** 3) + c1 * ((t - 1.0) ** 2)


def _wrap_text(draw, text, font, max_w):
    words = str(text or "").split()
    if not words:
        return []
    lines = []
    cur = words[0]
    for w in words[1:]:
        cand = cur + " " + w
        bbox = draw.textbbox((0, 0), cand, font=font)
        if bbox[2] - bbox[0] <= max_w:
            cur = cand
        else:
            lines.append(cur)
            cur = w
    lines.append(cur)
    return lines


def _resolve_dimensions(spec):
    aspect = str(spec.get("aspect") or "").strip().lower()
    res = str(spec.get("resolution") or "720p").strip().lower()
    explicit_w = spec.get("width")
    explicit_h = spec.get("height")
    if explicit_w and explicit_h:
        w = max(240, int(explicit_w) // 2 * 2)
        h = max(240, int(explicit_h) // 2 * 2)
        return w, h
    if aspect in ("9:16", "reels", "shorts", "vertical", "portrait", "tiktok"):
        return (1080, 1920) if res == "1080p" else (720, 1280) if res in ("720p", "hd") else (480, 854)
    if aspect in ("1:1", "square"):
        return (1080, 1080) if res == "1080p" else (720, 720) if res in ("720p", "hd") else (540, 540)
    if aspect in ("4:5",):
        return (864, 1080) if res == "1080p" else (576, 720)
    if res in ("1080p", "fhd"):
        return 1920, 1080
    if res in ("480p", "sd"):
        return 854, 480
    if res in ("360p",):
        return 640, 360
    return 1280, 720


def _parse_ffmpeg_probe(ffmpeg_exe, input_path):
    res = subprocess.run(
        [ffmpeg_exe, "-hide_banner", "-i", str(input_path)],
        capture_output=True,
        text=True,
        errors="replace",
        creationflags=_win_flags(),
    )
    stderr = res.stderr or ""
    info = {
        "durationSec": 0.0,
        "videoCodec": "",
        "audioCodec": "",
        "hasAudio": False,
        "width": 0,
        "height": 0,
        "fps": 0.0,
        "raw": stderr[-1600:],
    }
    m_dur = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", stderr)
    if m_dur:
        info["durationSec"] = round(
            int(m_dur.group(1)) * 3600 + int(m_dur.group(2)) * 60 + float(m_dur.group(3)),
            3,
        )
    m_vid = re.search(r"Video:\s*([a-zA-Z0-9_]+).*?(\d{2,5})x(\d{2,5})", stderr)
    if m_vid:
        info["videoCodec"] = m_vid.group(1)
        info["width"] = int(m_vid.group(2))
        info["height"] = int(m_vid.group(3))
    m_fps = re.search(r"(\d+(?:\.\d+)?)\s*fps", stderr)
    if m_fps:
        info["fps"] = round(float(m_fps.group(1)), 3)
    m_aud = re.search(r"Audio:\s*([a-zA-Z0-9_]+)", stderr)
    if m_aud:
        info["audioCodec"] = m_aud.group(1)
        info["hasAudio"] = True
    return info


_NVENC_CACHE = {}


def _nvenc_available(ffmpeg_exe):
    if not ffmpeg_exe:
        return False
    if ffmpeg_exe in _NVENC_CACHE:
        return _NVENC_CACHE[ffmpeg_exe]
    ok = False
    try:
        r = subprocess.run(
            [
                ffmpeg_exe, "-y", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", "color=c=black:s=160x90:d=0.1:r=24",
                "-frames:v", "1", "-c:v", "h264_nvenc", "-f", "null", "-",
            ],
            capture_output=True,
            text=True,
            timeout=10,
            creationflags=_win_flags(),
        )
        ok = r.returncode == 0
    except Exception:
        ok = False
    _NVENC_CACHE[ffmpeg_exe] = ok
    return ok


def _resolve_video_encoder(ffmpeg_exe, prefer="auto"):
    pref = str(prefer or "auto").strip().lower()
    if pref in ("nvenc", "gpu", "auto") and _nvenc_available(ffmpeg_exe):
        return ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "21"], "h264_nvenc"
    return ["-c:v", "libx264", "-preset", "fast", "-crf", "20"], "libx264"


def _spec_encoder(spec):
    """Encoder preference from a spec; `cpu: true` forces libx264 (Retry CPU)."""
    if spec.get("cpu") or spec.get("forceCpu"):
        return "cpu"
    return spec.get("encoder") or "auto"


def _swap_encoder(cmd, from_args, to_args):
    """Replace the exact encoder argument block inside an FFmpeg command (no fragile fixed-width slice)."""
    cmd = list(cmd)
    from_args = list(from_args)
    n = len(from_args)
    for i in range(len(cmd) - n + 1):
        if cmd[i:i + n] == from_args:
            return cmd[:i] + list(to_args) + cmd[i + n:]
    return cmd


def _run_ffmpeg_enc(cmd, enc_args, used_enc):
    """Run FFmpeg; if NVENC was used and fails, retry once with the libx264 CPU encoder."""
    r = subprocess.run(cmd, capture_output=True, text=True, creationflags=_win_flags())
    if r.returncode != 0 and used_enc == "h264_nvenc":
        cpu_args, _ = _resolve_video_encoder(None, "cpu")
        r = subprocess.run(_swap_encoder(cmd, enc_args, cpu_args), capture_output=True, text=True, creationflags=_win_flags())
    return r


def _measure_audio_loudness(ffmpeg_exe, path_obj, duration_sec=0.0):
    try:
        cmd = [ffmpeg_exe, "-hide_banner"]
        if duration_sec > 90:
            cmd += ["-t", "60"]
        cmd += ["-i", str(path_obj), "-vn", "-af", "volumedetect", "-f", "null", "-"]
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=25, creationflags=_win_flags())
        txt = r.stderr or ""
        mm = re.search(r"mean_volume:\s*(-?[\d.]+)\s*dB", txt)
        mx = re.search(r"max_volume:\s*(-?[\d.]+)\s*dB", txt)
        return {
            "meanVolumeDb": float(mm.group(1)) if mm else None,
            "maxVolumeDb": float(mx.group(1)) if mx else None,
        }
    except Exception:
        return {"meanVolumeDb": None, "maxVolumeDb": None}


def _probe_video_file(input_path, contact_sheet_path="", frames_count=6, inline_sheet=False):
    import cv2

    p = Path(input_path).resolve()
    if not p.exists() or not p.is_file():
        return {"ok": False, "error": f"Video file not found: {p}"}
    if p.stat().st_size == 0:
        return {"ok": False, "error": f"Video file is empty (0 bytes): {p}"}

    ffmpeg_exe = resolve_ffmpeg()
    ff_info = _parse_ffmpeg_probe(ffmpeg_exe, p) if ffmpeg_exe else {}

    cap = cv2.VideoCapture(str(p))
    if not cap.isOpened():
        return {"ok": False, "error": f"Could not decode video (corrupt or unsupported): {p.name}"}

    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or ff_info.get("width") or 0)
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or ff_info.get("height") or 0)
    fps = float(cap.get(cv2.CAP_PROP_FPS) or ff_info.get("fps") or 0.0)
    frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    duration = float(ff_info.get("durationSec") or 0.0)
    if duration <= 0 and fps > 0 and frame_count > 0:
        duration = round(frame_count / fps, 3)

    n_samples = max(2, min(12, int(frames_count or 6)))
    if frame_count > 0:
        indices = [min(frame_count - 1, int(round(i * (frame_count - 1) / max(1, n_samples - 1)))) for i in range(n_samples)]
    else:
        indices = list(range(n_samples))

    sampled_imgs = []
    timestamps = []
    brights = []
    vars_ = []
    prev_arr = None
    deltas = []

    for idx in indices:
        cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
        ok, frame = cap.read()
        if not ok or frame is None:
            continue
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        arr = rgb.astype(np.float32)
        brights.append(float(arr.mean()))
        vars_.append(float(arr.std()))
        if prev_arr is not None and prev_arr.shape == arr.shape:
            deltas.append(float(np.abs(arr - prev_arr).mean()))
        prev_arr = arr
        sampled_imgs.append(Image.fromarray(rgb))
        timestamps.append(round(idx / fps, 2) if fps > 0 else 0.0)
    cap.release()

    if not sampled_imgs:
        return {"ok": False, "error": f"No readable video frames found in {p.name}"}

    mean_bright = round(sum(brights) / len(brights), 2)
    mean_std = round(sum(vars_) / len(vars_), 2)
    motion_delta = round(sum(deltas) / len(deltas), 3) if deltas else 0.0
    is_blank = mean_std < 3.5
    is_frozen = (frame_count > 5 or duration > 0.5) and len(deltas) > 0 and motion_delta < 0.25
    size_bytes = p.stat().st_size
    bitrate_kbps = int(round((size_bytes * 8.0 / max(0.1, duration)) / 1000.0)) if duration > 0 else 0
    aspect_ratio = ""
    if width > 0 and height > 0:
        g = math.gcd(width, height)
        aspect_ratio = f"{width // g}:{height // g}"
    vol_info = _measure_audio_loudness(ffmpeg_exe, p, duration) if (ffmpeg_exe and ff_info.get("hasAudio")) else {"meanVolumeDb": None, "maxVolumeDb": None}

    sheet_out = None
    sheet_data_url = None
    if contact_sheet_path or inline_sheet:
        cols = 2 if len(sampled_imgs) <= 4 else 3
        rows = math.ceil(len(sampled_imgs) / cols)
        tile_w = 480
        aspect_r = (height / float(width)) if width > 0 else 0.5625
        tile_h = max(180, min(520, int(round(tile_w * aspect_r))))
        pad = 12
        hdr_h = 38
        canvas = Image.new("RGB", (cols * tile_w + (cols + 1) * pad, rows * tile_h + (rows + 1) * pad + hdr_h), (20, 22, 28))
        d = ImageDraw.Draw(canvas)
        f_hdr = _load_font(16, bold=True)
        f_tag = _load_font(14, bold=True)
        d.text(
            (pad, 10),
            f"{p.name}  |  {width}x{height}  |  {fps:.1f}fps  |  {duration:.2f}s  |  audio:{'yes' if ff_info.get('hasAudio') else 'no'}  |  motion:{motion_delta:.1f}",
            fill=(235, 238, 245),
            font=f_hdr,
        )
        for i, im in enumerate(sampled_imgs):
            r = i // cols
            c = i % cols
            x = pad + c * (tile_w + pad)
            y = hdr_h + pad + r * (tile_h + pad)
            thumb = im.resize((tile_w, tile_h), Image.Resampling.LANCZOS)
            canvas.paste(thumb, (x, y))
            ts_label = f"t={timestamps[i]:.2f}s"
            d.rounded_rectangle([x + 8, y + 8, x + 98, y + 32], radius=6, fill=(0, 0, 0))
            d.text((x + 16, y + 12), ts_label, fill=(255, 255, 255), font=f_tag)
        if contact_sheet_path:
            out_cs = Path(contact_sheet_path).resolve()
            out_cs.parent.mkdir(parents=True, exist_ok=True)
            canvas.save(str(out_cs), quality=90)
            sheet_out = str(out_cs)
        if inline_sheet:
            buf = io.BytesIO()
            canvas.convert("RGB").save(buf, format="JPEG", quality=82)
            sheet_data_url = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

    return {
        "ok": True,
        "inputPath": str(p),
        "sizeBytes": size_bytes,
        "bitrateKbps": bitrate_kbps,
        "aspectRatio": aspect_ratio,
        "width": width,
        "height": height,
        "fps": round(fps, 3),
        "frameCount": frame_count,
        "durationSec": round(duration, 3),
        "videoCodec": ff_info.get("videoCodec", ""),
        "audioCodec": ff_info.get("audioCodec", ""),
        "hasAudio": bool(ff_info.get("hasAudio")),
        "meanVolumeDb": vol_info.get("meanVolumeDb"),
        "maxVolumeDb": vol_info.get("maxVolumeDb"),
        "meanBrightness": mean_bright,
        "meanContrast": mean_std,
        "motionDelta": motion_delta,
        "isBlank": is_blank,
        "isFrozen": is_frozen,
        "isBlankOrFrozen": bool(is_blank or is_frozen),
        "contactSheetPath": sheet_out,
        **({"contactSheetDataUrl": sheet_data_url} if sheet_data_url else {}),
    }


def _cmd_health(_args):
    ff = resolve_ffmpeg()
    enc = ""
    flt = ""
    if ff:
        enc = subprocess.run([ff, "-hide_banner", "-encoders"], capture_output=True, text=True, creationflags=_win_flags()).stdout
        flt = subprocess.run([ff, "-hide_banner", "-filters"], capture_output=True, text=True, creationflags=_win_flags()).stdout
    has_edge = False
    try:
        import edge_tts  # noqa: F401
        has_edge = True
    except Exception:
        pass
    has_cv2 = False
    try:
        import cv2  # noqa: F401
        has_cv2 = True
    except Exception:
        pass
    nvenc_ok = _nvenc_available(ff) if ff else False
    emit({
        "type": "result",
        "ok": bool(ff and has_cv2 and "libx264" in enc),
        "ffmpeg": ff,
        "nvencAvailable": nvenc_ok,
        "encoders": {"libx264": "libx264" in enc, "h264_nvenc": nvenc_ok, "aac": " aac " in enc},
        "filters": {"xfade": " xfade " in flt, "acrossfade": " acrossfade " in flt, "palettegen": " palettegen " in flt, "amix": " amix " in flt, "atempo": " atempo " in flt, "loudnorm": " loudnorm " in flt, "hqdn3d": " hqdn3d " in flt},
        "packages": {"cv2": has_cv2, "PIL": True, "numpy": True, "edge_tts": has_edge},
        "offlineTtsAvailable": os.name == "nt",
    })


# ─────────────────────────────────────────────────────────────
# PROCEDURAL AUDIO (MUSIC + SFX + OFFLINE SAPI5 / EDGE TTS)
# ─────────────────────────────────────────────────────────────

def _synthesize_music_wav(output_wav, duration_sec, mood="ambient", sr=44100):
    dur = max(0.5, float(duration_sec))
    n = int(sr * dur)
    t = np.linspace(0.0, dur, n, endpoint=False, dtype=np.float32)
    mood_key = str(mood or "ambient").strip().lower()

    progressions = {
        "ambient": [[220.0, 261.63, 329.63], [174.61, 220.0, 261.63], [196.0, 246.94, 293.66], [164.81, 196.0, 246.94]],
        "cinematic": [[110.0, 164.81, 220.0, 261.63], [87.31, 130.81, 174.61, 220.0], [130.81, 196.0, 261.63, 329.63], [98.0, 146.83, 196.0, 246.94]],
        "upbeat": [[261.63, 329.63, 392.0], [293.66, 369.99, 440.0], [329.63, 392.0, 493.88], [261.63, 329.63, 392.0]],
        "playful": [[293.66, 369.99, 440.0], [329.63, 415.30, 493.88], [261.63, 329.63, 392.0], [392.0, 493.88, 587.33]],
        "lofi": [[196.0, 246.94, 293.66, 369.99], [164.81, 196.0, 246.94, 293.66], [174.61, 220.0, 261.63, 329.63], [146.83, 174.61, 220.0, 261.63]],
    }
    chords = progressions.get(mood_key, progressions["ambient"])
    chord_len = max(1.2, dur / max(2, min(8, len(chords))))
    sig = np.zeros(n, dtype=np.float32)

    for ci in range(int(math.ceil(dur / chord_len))):
        s_idx = int(ci * chord_len * sr)
        e_idx = min(n, int((ci + 1) * chord_len * sr))
        if e_idx <= s_idx:
            continue
        seg_t = t[s_idx:e_idx] - t[s_idx]
        seg_len = max(0.01, (e_idx - s_idx) / sr)
        chord = chords[ci % len(chords)]
        env = np.sin(np.pi * np.clip(seg_t / seg_len, 0.0, 1.0)) ** 0.55
        if mood_key in ("upbeat", "playful"):
            arp_rate = 4.0 if mood_key == "playful" else 3.5
            beat = np.sin(2.0 * np.pi * arp_rate * seg_t) * 0.5 + 0.5
            env = env * (0.55 + 0.45 * beat)
        block = np.zeros_like(seg_t)
        for fi, freq in enumerate(chord):
            w = 0.5 if fi == 0 else 0.32
            block += w * (np.sin(2.0 * np.pi * freq * seg_t) + 0.22 * np.sin(4.0 * np.pi * freq * seg_t))
        if mood_key in ("cinematic",):
            # Subtle warm sub-pulse
            block += 0.35 * np.sin(2.0 * np.pi * (chord[0] * 0.5) * seg_t)
        sig[s_idx:e_idx] += block * env

    # Master gentle fade-in & fade-out
    fi = min(n // 2, int(0.4 * sr))
    fo = min(n // 2, int(0.75 * sr))
    if fi > 0:
        sig[:fi] *= np.linspace(0.0, 1.0, fi, dtype=np.float32)
    if fo > 0:
        sig[-fo:] *= np.linspace(1.0, 0.0, fo, dtype=np.float32)

    peak = float(np.max(np.abs(sig))) or 1.0
    sig = (sig / peak) * 0.38
    pcm = np.clip(sig * 32767.0, -32767, 32767).astype(np.int16)
    with wave.open(str(output_wav), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    return str(output_wav)


def _generate_offline_tts_wav(text, output_wav):
    clean = str(text or "").strip()
    if not clean or os.name != "nt":
        return None
    tmp_txt = Path(output_wav).with_suffix(".tts.txt")
    tmp_txt.write_text(clean, encoding="utf-8")
    ps_script = (
        "Add-Type -AssemblyName System.Speech; "
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
        "$s.Rate = 0; $s.Volume = 100; "
        f"$s.SetOutputToWaveFile('{str(output_wav).replace(chr(39), chr(39)*2)}'); "
        f"$t = Get-Content -Path '{str(tmp_txt).replace(chr(39), chr(39)*2)}' -Raw -Encoding UTF8; "
        "$s.Speak($t); $s.Dispose();"
    )
    try:
        res = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=60,
            creationflags=_win_flags(),
        )
        if res.returncode == 0 and Path(output_wav).exists() and Path(output_wav).stat().st_size > 200:
            return str(output_wav)
    except Exception:
        pass
    finally:
        try:
            tmp_txt.unlink(missing_ok=True)
        except Exception:
            pass
    return None


def _generate_edge_tts_mp3(text, output_mp3, voice="en-US-AriaNeural"):
    clean = str(text or "").strip()
    if not clean:
        return None
    try:
        import asyncio
        import edge_tts

        async def _run():
            comm = edge_tts.Communicate(clean, voice)
            await comm.save(str(output_mp3))

        asyncio.run(_run())
        if Path(output_mp3).exists() and Path(output_mp3).stat().st_size > 200:
            return str(output_mp3)
    except Exception:
        pass
    return None


def _mix_audio_into_video(ffmpeg_exe, video_no_audio, output_mp4, music_path="", vo_path="", music_vol=0.35, duration_sec=0.0):
    has_music = bool(music_path and Path(music_path).exists())
    has_vo = bool(vo_path and Path(vo_path).exists())
    if not has_music and not has_vo:
        shutil.copy2(str(video_no_audio), str(output_mp4))
        return True

    cmd = [ffmpeg_exe, "-y", "-i", str(video_no_audio)]
    filter_parts = []
    if has_music and has_vo:
        duck_vol = max(0.08, min(0.32, float(music_vol) * 0.55))
        cmd += ["-i", str(music_path), "-i", str(vo_path)]
        filter_parts.append(f"[1:a]volume={duck_vol:.3f}[m]")
        filter_parts.append(f"[2:a]volume=1.0[v]")
        filter_parts.append("[m][v]amix=inputs=2:duration=first:dropout_transition=2[aout]")
        cmd += ["-filter_complex", ";".join(filter_parts), "-map", "0:v", "-map", "[aout]"]
    elif has_music:
        cmd += ["-i", str(music_path)]
        filter_parts.append(f"[1:a]volume={max(0.05, min(1.0, float(music_vol))):.3f}[aout]")
        cmd += ["-filter_complex", ";".join(filter_parts), "-map", "0:v", "-map", "[aout]"]
    else:
        cmd += ["-i", str(vo_path)]
        cmd += ["-map", "0:v", "-map", "1:a"]

    cmd += ["-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", str(output_mp4)]
    res = subprocess.run(cmd, capture_output=True, text=True, creationflags=_win_flags())
    if res.returncode != 0 or not Path(output_mp4).exists():
        # Fallback: copy silent video so user never loses rendered visuals
        shutil.copy2(str(video_no_audio), str(output_mp4))
        return False
    return True


# ─────────────────────────────────────────────────────────────
# 5 ART-DIRECTED RENDERING ENGINES
# ─────────────────────────────────────────────────────────────

_PAPER_TEX_CACHE = {}


def _get_paper_texture(w, h, base_rgb=(246, 239, 224)):
    key = (w, h, base_rgb)
    if key in _PAPER_TEX_CACHE:
        return _PAPER_TEX_CACHE[key].copy()
    rng = np.random.default_rng(42)
    noise = rng.normal(0.0, 6.0, (h, w, 1)).astype(np.float32)
    # Subtle horizontal paper fibers
    fibers = rng.normal(0.0, 2.8, (h, 1, 1)).astype(np.float32)
    arr = np.zeros((h, w, 3), dtype=np.float32)
    arr[:, :, 0] = base_rgb[0]
    arr[:, :, 1] = base_rgb[1]
    arr[:, :, 2] = base_rgb[2]
    arr = np.clip(arr + noise + fibers, 0, 255).astype(np.uint8)
    img = Image.fromarray(arr, mode="RGB")
    _PAPER_TEX_CACHE[key] = img
    return img.copy()


def _make_gradient_bg(w, h, c_top, c_bot):
    y = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None, None]
    top = np.array(c_top, dtype=np.float32)[None, None, :]
    bot = np.array(c_bot, dtype=np.float32)[None, None, :]
    arr = (top * (1.0 - y) + bot * y).clip(0, 255).astype(np.uint8)
    return Image.fromarray(np.broadcast_to(arr, (h, w, 3)).copy(), mode="RGB")


def _draw_shadow_text(draw, xy, text, font, fill, shadow=(0, 0, 0, 160), offset=2):
    x, y = int(xy[0]), int(xy[1])
    if shadow:
        draw.text((x + offset, y + offset), text, fill=shadow, font=font)
    draw.text((x, y), text, fill=fill, font=font)


def _draw_title_overlay(img, title, subtitle, t_norm, style="2d", accent=(66, 133, 244), caption=""):
    w, h = img.size
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    in_p = _ease_out_back(min(1.0, t_norm / 0.22))
    alpha = int(255 * min(1.0, t_norm / 0.14))
    if t_norm > 0.88:
        alpha = int(alpha * max(0.0, (1.0 - t_norm) / 0.12))

    if title or subtitle:
        f_title = _load_font(max(26, int(min(w, h) * 0.068)), bold=True)
        f_sub = _load_font(max(16, int(min(w, h) * 0.032)), bold=False)
        max_tw = int(w * 0.82)
        t_lines = _wrap_text(d, title, f_title, max_tw)[:3] if title else []
        s_lines = _wrap_text(d, subtitle, f_sub, max_tw)[:2] if subtitle else []

        if style == "realistic":
            # Broadcast lower-third with dark translucent plate & crisp accent bar
            bx = int(w * 0.06)
            by = int(h * 0.72)
            slide = int((1.0 - _ease_out_cubic(min(1.0, t_norm / 0.22))) * 36)
            plate_h = max(84, len(t_lines) * int(f_title.size * 1.15) + len(s_lines) * int(f_sub.size * 1.35) + 28)
            plate_w = min(int(w * 0.88), int(max([d.textbbox((0, 0), ln, font=f_title)[2] for ln in t_lines] + [d.textbbox((0, 0), ln, font=f_sub)[2] for ln in s_lines] + [260]) + 44))
            d.rounded_rectangle([bx - slide, by, bx - slide + plate_w, by + plate_h], radius=10, fill=(10, 12, 18, int(alpha * 0.72)))
            d.rectangle([bx - slide, by + 10, bx - slide + 6, by + plate_h - 10], fill=(accent[0], accent[1], accent[2], alpha))
            cy = by + 14
            for ln in t_lines:
                _draw_shadow_text(d, (bx - slide + 22, cy), ln, f_title, (255, 255, 255, alpha), (0, 0, 0, int(alpha * 0.6)))
                cy += int(f_title.size * 1.12)
            for ln in s_lines:
                d.text((bx - slide + 22, cy + 4), ln, fill=(224, 228, 236, alpha), font=f_sub)
                cy += int(f_sub.size * 1.28)
        elif style == "cartoon":
            # Comic pill banner with bold dark ink border
            cy = int(h * 0.09) - int((1.0 - min(1.1, in_p)) * 32)
            for ln in t_lines:
                bb = d.textbbox((0, 0), ln, font=f_title)
                tw = bb[2] - bb[0]
                tx = (w - tw) // 2
                d.rounded_rectangle([tx - 18, cy - 6, tx + tw + 18, cy + bb[3] + 10], radius=18, fill=(255, 240, 102, alpha), outline=(25, 25, 32, alpha), width=4)
                d.text((tx, cy), ln, fill=(25, 25, 32, alpha), font=f_title)
                cy += int(f_title.size * 1.32)
            if s_lines:
                sy = cy + 6
                for ln in s_lines:
                    bb = d.textbbox((0, 0), ln, font=f_sub)
                    tw = bb[2] - bb[0]
                    tx = (w - tw) // 2
                    d.rounded_rectangle([tx - 12, sy - 3, tx + tw + 12, sy + bb[3] + 6], radius=12, fill=(255, 255, 255, alpha), outline=(25, 25, 32, alpha), width=3)
                    d.text((tx, sy), ln, fill=(32, 34, 42, alpha), font=f_sub)
                    sy += int(f_sub.size * 1.35)
        elif style == "paper-plane":
            # Tactile cut-paper banner with drop shadow and generous bottom padding
            cy = int(h * 0.08) + int((1.0 - _ease_out_cubic(min(1.0, t_norm / 0.25))) * -28)
            tx = int(w * 0.06)
            for ln in t_lines:
                bb = d.textbbox((0, 0), ln, font=f_title)
                tw = bb[2] - bb[0]
                th = bb[3] - bb[1]
                box_h = th + 20
                d.rounded_rectangle([tx + 5, cy + 5, tx + tw + 35, cy + box_h + 5], radius=7, fill=(75, 62, 48, int(alpha * 0.26)))
                d.rounded_rectangle([tx, cy, tx + tw + 30, cy + box_h], radius=7, fill=(252, 248, 238, alpha), outline=(218, 206, 186, alpha), width=2)
                d.text((tx + 15, cy + 8 - bb[1]), ln, fill=(52, 44, 38, alpha), font=f_title)
                cy += box_h + 10
            for ln in s_lines:
                bb = d.textbbox((0, 0), ln, font=f_sub)
                d.text((tx + 6, cy + 2), ln, fill=(84, 70, 56, alpha), font=f_sub)
                cy += int(f_sub.size * 1.32)
        else:
            # Clean editorial / 2D / 3D centered or top-aligned kinetic typography
            y_base = int(h * 0.09) if style == "3d" else int(h * 0.14)
            y_shift = int((1.0 - _ease_out_cubic(min(1.0, t_norm / 0.24))) * 26)
            cy = y_base + y_shift
            for ln in t_lines:
                bb = d.textbbox((0, 0), ln, font=f_title)
                tx = (w - (bb[2] - bb[0])) // 2
                _draw_shadow_text(d, (tx, cy), ln, f_title, (255, 255, 255, alpha), (0, 0, 0, int(alpha * 0.55)), offset=3)
                cy += int(f_title.size * 1.18)
            for ln in s_lines:
                bb = d.textbbox((0, 0), ln, font=f_sub)
                tx = (w - (bb[2] - bb[0])) // 2
                _draw_shadow_text(d, (tx, cy + 6), ln, f_sub, (226, 232, 244, alpha), (0, 0, 0, int(alpha * 0.45)), offset=2)
                cy += int(f_sub.size * 1.32)

    if caption:
        f_cap = _load_font(max(18, int(min(w, h) * 0.036)), bold=True)
        c_lines = _wrap_text(d, caption, f_cap, int(w * 0.84))[:2]
        line_h = int(f_cap.size * 1.3)
        total_ch = len(c_lines) * line_h + 14
        max_cw = max(d.textbbox((0, 0), ln, font=f_cap)[2] for ln in c_lines) + 28
        cx = (w - max_cw) // 2
        cy = int(h * 0.86) - total_ch // 2
        d.rounded_rectangle([cx, cy, cx + max_cw, cy + total_ch], radius=10, fill=(10, 12, 18, 195))
        ty = cy + 7
        for ln in c_lines:
            tw = d.textbbox((0, 0), ln, font=f_cap)[2]
            d.text(((w - tw) // 2, ty), ln, fill=(255, 255, 255, 255), font=f_cap)
            ty += line_h

    return Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")


def _apply_color_grade_np(rgb_arr, preset="none", brightness=0.0, contrast=1.0, saturation=1.0, vignette=0.0):
    arr = rgb_arr.astype(np.float32)
    p = str(preset or "none").lower()
    if p in ("cinematic", "teal-orange"):
        arr[:, :, 0] *= 1.07
        arr[:, :, 2] *= 0.94
        contrast = max(contrast, 1.08)
        vignette = max(vignette, 0.35)
    elif p == "golden-hour":
        arr[:, :, 0] *= 1.12
        arr[:, :, 1] *= 1.03
        arr[:, :, 2] *= 0.82
        vignette = max(vignette, 0.25)
    elif p == "warm":
        arr[:, :, 0] *= 1.09
        arr[:, :, 2] *= 0.90
    elif p == "cool":
        arr[:, :, 0] *= 0.91
        arr[:, :, 2] *= 1.11
    elif p == "noir":
        gray = arr[:, :, 0] * 0.299 + arr[:, :, 1] * 0.587 + arr[:, :, 2] * 0.114
        arr = np.stack([gray, gray, gray], axis=-1)
        contrast = max(contrast, 1.25)
        vignette = max(vignette, 0.5)
    elif p == "vintage":
        r = arr[:, :, 0] * 0.393 + arr[:, :, 1] * 0.769 + arr[:, :, 2] * 0.189
        g = arr[:, :, 0] * 0.349 + arr[:, :, 1] * 0.686 + arr[:, :, 2] * 0.168
        b = arr[:, :, 0] * 0.272 + arr[:, :, 1] * 0.534 + arr[:, :, 2] * 0.131
        arr = np.stack([r, g, b], axis=-1)
        vignette = max(vignette, 0.38)
    elif p == "vivid":
        saturation = max(saturation, 1.35)
        contrast = max(contrast, 1.08)

    if abs(contrast - 1.0) > 0.001 or abs(brightness) > 0.001:
        arr = (arr - 128.0) * contrast + 128.0 + brightness * 255.0
    if abs(saturation - 1.0) > 0.001:
        gray = (arr[:, :, 0] * 0.299 + arr[:, :, 1] * 0.587 + arr[:, :, 2] * 0.114)[:, :, None]
        arr = gray + (arr - gray) * saturation

    if vignette > 0.01:
        h, w = arr.shape[:2]
        yy, xx = np.ogrid[:h, :w]
        ny = (yy - h * 0.5) / (h * 0.5)
        nx = (xx - w * 0.5) / (w * 0.5)
        dist = nx * nx + ny * ny
        mask = np.clip(1.0 - dist * vignette * 0.52, 0.25, 1.0)[:, :, None]
        arr = arr * mask

    return np.clip(arr, 0, 255).astype(np.uint8)


def _render_realistic_frame(w, h, t_norm, scene, accent, img_cache):
    img_path = scene.get("imagePath") or ""
    if img_path and Path(img_path).exists():
        if img_path not in img_cache:
            img_cache[img_path] = Image.open(img_path).convert("RGB")
        src = img_cache[img_path]
        # Smooth Ken Burns zoom & pan
        zoom = 1.0 + 0.14 * _ease_in_out(t_norm)
        sw, sh = src.size
        target_ar = w / float(h)
        src_ar = sw / float(sh)
        if src_ar > target_ar:
            base_h = sh
            base_w = sh * target_ar
        else:
            base_w = sw
            base_h = sw / target_ar
        crop_w = base_w / zoom
        crop_h = base_h / zoom
        pan_x = (sw - crop_w) * (0.2 + 0.6 * _ease_in_out(t_norm))
        pan_y = (sh - crop_h) * (0.35 + 0.3 * _ease_in_out(t_norm))
        frame = src.crop((pan_x, pan_y, pan_x + crop_w, pan_y + crop_h)).resize((w, h), Image.Resampling.LANCZOS)
    else:
        # Studio-lit atmospheric cinematic scene with volumetric beam & bokeh orbs
        c1 = _hex_rgb(scene.get("bgTop"), (14, 22, 36))
        c2 = _hex_rgb(scene.get("bgBottom"), (36, 52, 74))
        frame = _make_gradient_bg(w, h, c1, c2).convert("RGBA")
        ov = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        d = ImageDraw.Draw(ov)
        # Soft volumetric light shaft
        sx = int(w * (0.18 + 0.55 * _ease_in_out(t_norm)))
        d.polygon([(sx - 120, 0), (sx + 160, 0), (sx + 480, h), (sx - 20, h)], fill=(255, 232, 190, 26))
        # Depth-of-field bokeh orbs drifting slowly
        for i in range(14):
            phase = i * 1.7 + t_norm * 2.1
            ox = int((w * ((i * 0.173) % 1.0) + math.sin(phase) * 38) % w)
            oy = int((h * ((i * 0.289) % 1.0) + math.cos(phase * 0.8) * 26) % h)
            rad = int(min(w, h) * (0.04 + (i % 4) * 0.028))
            col = (255, 210, 150, 24) if i % 2 == 0 else (accent[0], accent[1], accent[2], 26)
            d.ellipse([ox - rad, oy - rad, ox + rad, oy + rad], fill=col)
        ov = ov.filter(ImageFilter.GaussianBlur(radius=14))
        frame = Image.alpha_composite(frame, ov).convert("RGB")

    # Apply cinema color grade + gentle organic film grain
    arr = _apply_color_grade_np(
        np.asarray(frame),
        preset=scene.get("grade") or "golden-hour",
        vignette=0.38,
    )
    rng = np.random.default_rng(int(t_norm * 10000) + 7)
    grain = rng.normal(0.0, 3.2, arr.shape[:2])[:, :, None]
    arr = np.clip(arr.astype(np.float32) + grain, 0, 255).astype(np.uint8)
    frame = Image.fromarray(arr, mode="RGB")
    return _draw_title_overlay(frame, scene.get("title", ""), scene.get("subtitle", ""), t_norm, style="realistic", accent=accent, caption=scene.get("caption", ""))


def _render_cartoon_frame(w, h, t_norm, scene, accent, _img_cache):
    frame = _make_gradient_bg(w, h, _hex_rgb(scene.get("bgTop"), (96, 198, 255)), _hex_rgb(scene.get("bgBottom"), (215, 246, 255)))
    d = ImageDraw.Draw(frame, "RGBA")
    ink = (26, 26, 36, 255)
    # Sunburst comic rays rotating softly
    cx, cy = int(w * 0.82), int(h * 0.2)
    for k in range(12):
        a0 = k * (math.pi / 6.0) + t_norm * 0.8
        a1 = a0 + math.pi / 14.0
        r = max(w, h) * 0.9
        d.polygon([(cx, cy), (cx + math.cos(a0) * r, cy + math.sin(a0) * r), (cx + math.cos(a1) * r, cy + math.sin(a1) * r)], fill=(255, 245, 165, 42))
    # Bright outlined sun
    sr = int(min(w, h) * 0.085)
    d.ellipse([cx - sr, cy - sr, cx + sr, cy + sr], fill=(255, 224, 62, 255), outline=ink, width=4)

    # Drifting cartoon clouds with thick outlines
    for ci in range(3):
        clx = int(((ci * 0.42 + t_norm * (0.14 + ci * 0.03)) % 1.25 - 0.12) * w)
        cly = int(h * (0.18 + ci * 0.11))
        cw = int(min(w, h) * (0.09 + ci * 0.015))
        d.ellipse([clx - cw, cly - cw // 2, clx + cw, cly + cw // 2], fill=(255, 255, 255, 255), outline=ink, width=3)
        d.ellipse([clx - cw // 2, cly - cw * 0.85, clx + cw * 0.7, cly + cw // 3], fill=(255, 255, 255, 255))
        d.ellipse([clx - cw + 4, cly - cw // 2 + 4, clx + cw - 4, cly + cw // 2 - 4], fill=(255, 255, 255, 255))

    # Ground hills
    gh = int(h * 0.76)
    d.ellipse([-int(w * 0.15), gh - int(h * 0.06), int(w * 0.7), h + int(h * 0.28)], fill=(104, 212, 92, 255), outline=ink, width=4)
    d.ellipse([int(w * 0.35), gh - int(h * 0.03), int(w * 1.18), h + int(h * 0.28)], fill=(78, 190, 74, 255), outline=ink, width=4)

    # Bouncing cel-shaded hero character with squash-and-stretch + blinking eyes
    jump_phase = (t_norm * 2.5) % 1.0
    jump_arc = abs(math.sin(jump_phase * math.pi))
    bx = int(w * (0.28 + 0.44 * _ease_in_out(t_norm)))
    by_ground = int(h * 0.78)
    by = by_ground - int(jump_arc * min(w, h) * 0.14)
    squash_x = 1.0 + (0.18 if jump_arc < 0.12 else -0.08 * jump_arc)
    squash_y = 1.0 / squash_x
    rad = int(min(w, h) * 0.095)
    rx, ry = int(rad * squash_x), int(rad * squash_y)

    # Shadow shrinking as hero jumps higher
    sh_w = int(rad * (0.95 - 0.38 * jump_arc))
    d.ellipse([bx - sh_w, by_ground - 10, bx + sh_w, by_ground + 14], fill=(35, 92, 34, 145))

    # Waving arms
    arm_ang = math.sin(t_norm * 14.0) * 0.55
    for side in (-1, 1):
        ax0, ay0 = bx + side * int(rx * 0.85), by - int(ry * 0.9)
        ax1 = ax0 + side * int(math.cos(arm_ang * side - 0.4) * rad * 0.8)
        ay1 = ay0 + int(math.sin(arm_ang * side - 0.6) * rad * 0.8)
        d.line([(ax0, ay0), (ax1, ay1)], fill=ink, width=9)
        d.ellipse([ax1 - 9, ay1 - 9, ax1 + 9, ay1 + 9], fill=(255, 224, 130, 255), outline=ink, width=3)

    # Body with cel highlight
    body_col = (accent[0], accent[1], accent[2], 255)
    d.ellipse([bx - rx, by - ry * 2, bx + rx, by], fill=body_col, outline=ink, width=5)
    d.arc([bx - rx + 12, by - ry * 2 + 12, bx + rx - 12, by - 12], start=200, end=275, fill=(255, 255, 255, 190), width=6)

    # Blinking eyes & smile
    blinking = (jump_phase > 0.86 and jump_phase < 0.93)
    ey = by - int(ry * 1.18)
    for side in (-1, 1):
        ex = bx + side * int(rx * 0.34)
        if blinking:
            d.line([(ex - 10, ey), (ex + 10, ey)], fill=ink, width=4)
        else:
            d.ellipse([ex - 12, ey - 14, ex + 12, ey + 14], fill=(255, 255, 255, 255), outline=ink, width=3)
            d.ellipse([ex - 4, ey - 5, ex + 6, ey + 5], fill=ink)
    d.arc([bx - int(rx * 0.38), by - int(ry * 0.92), bx + int(rx * 0.38), by - int(ry * 0.4)], start=15, end=165, fill=ink, width=4)

    # Speech bubble
    speech = scene.get("speech") or ""
    if speech:
        f_sp = _load_font(max(15, int(min(w, h) * 0.032)), bold=True)
        bb = d.textbbox((0, 0), speech, font=f_sp)
        sw, sh = bb[2] - bb[0] + 24, bb[3] - bb[1] + 18
        sx = min(w - sw - 20, bx + rx + 18)
        sy = max(40, by - ry * 2 - sh + 16)
        d.rounded_rectangle([sx, sy, sx + sw, sy + sh], radius=14, fill=(255, 255, 255, 255), outline=ink, width=3)
        d.polygon([(sx + 10, sy + sh - 2), (sx - 8, sy + sh + 12), (sx + 26, sy + sh - 2)], fill=(255, 255, 255, 255))
        d.text((sx + 12, sy + 7), speech, fill=ink, font=f_sp)

    # Sparkle stars
    for si in range(6):
        stx = int((bx + math.cos(t_norm * 6.0 + si * 1.1) * rad * 1.55))
        sty = int((by - ry + math.sin(t_norm * 6.0 + si * 1.1) * rad * 1.25))
        if jump_arc > 0.35:
            d.ellipse([stx - 5, sty - 5, stx + 5, sty + 5], fill=(255, 232, 74, 255), outline=ink, width=2)

    return _draw_title_overlay(frame, scene.get("title", ""), scene.get("subtitle", ""), t_norm, style="cartoon", accent=accent, caption=scene.get("caption", ""))


def _bezier(p0, p1, p2, p3, u):
    inv = 1.0 - u
    x = inv**3 * p0[0] + 3 * inv**2 * u * p1[0] + 3 * inv * u**2 * p2[0] + u**3 * p3[0]
    y = inv**3 * p0[1] + 3 * inv**2 * u * p1[1] + 3 * inv * u**2 * p2[1] + u**3 * p3[1]
    return x, y


def _render_paper_plane_frame(w, h, t_norm, scene, accent, _img_cache):
    # Optional authentic 12fps stop-motion quantization
    if scene.get("stopMotion"):
        t_eff = math.floor(t_norm * 18.0) / 18.0
    else:
        t_eff = t_norm

    base = _get_paper_texture(w, h, _hex_rgb(scene.get("bgTop"), (241, 234, 218)))
    d = ImageDraw.Draw(base, "RGBA")

    # Warm cut-paper sun with offset drop shadow
    sun_x, sun_y, sun_r = int(w * 0.80), int(h * 0.22), int(min(w, h) * 0.095)
    d.ellipse([sun_x - sun_r + 6, sun_y - sun_r + 7, sun_x + sun_r + 6, sun_y + sun_r + 7], fill=(95, 78, 56, 52))
    d.ellipse([sun_x - sun_r, sun_y - sun_r, sun_x + sun_r, sun_y + sun_r], fill=(242, 186, 98, 255))

    # Multi-plane parallax cut-paper clouds with soft offset shadows
    for ci in range(4):
        cx = int(((ci * 0.34 - t_eff * (0.04 + ci * 0.015)) % 1.3 - 0.15) * w)
        cy = int(h * (0.20 + (ci % 2) * 0.14))
        cw = int(min(w, h) * (0.09 + (ci % 3) * 0.018))
        for off, col in ((6, (90, 74, 58, 42)), (0, (253, 250, 244, 255))):
            d.rounded_rectangle([cx - cw + off, cy - cw * 0.35 + off, cx + cw + off, cy + cw * 0.32 + off], radius=int(cw * 0.35), fill=col)
            d.ellipse([cx - cw * 0.55 + off, cy - cw * 0.72 + off, cx + cw * 0.45 + off, cy + cw * 0.2 + off], fill=col)

    # Layered cut-paper mountain ridges with cast shadows
    layers = [
        (0.60, 0.10, (194, 210, 204), 0.06),
        (0.69, 0.14, (148, 178, 168), 0.12),
        (0.79, 0.18, (108, 146, 134), 0.20),
    ]
    for base_y, amp, col, drift in layers:
        pts = [(0, h)]
        sh_pts = [(0, h)]
        steps = 24
        for i in range(steps + 1):
            u = i / float(steps)
            px = int(u * w)
            py = int(h * (base_y + math.sin(u * 5.2 + t_eff * drift * 6.2 + base_y * 10) * amp * 0.55 + math.cos(u * 9.0 - base_y * 7) * amp * 0.2))
            pts.append((px, py))
            sh_pts.append((px, py - 6))
        pts.append((w, h))
        sh_pts.append((w, h))
        d.polygon(sh_pts, fill=(45, 42, 36, 38))
        d.polygon(pts, fill=(col[0], col[1], col[2], 255))

    # Cubic Bezier trajectory for the folded origami paper plane
    p0 = (-w * 0.08, h * 0.62)
    p1 = (w * 0.28, h * 0.18)
    p2 = (w * 0.66, h * 0.66)
    p3 = (w * 1.08, h * 0.28)

    # Dashed paper trail drawn up to current plane position
    n_trail = 56
    for ti in range(n_trail):
        u = (ti / float(n_trail)) * t_eff
        if ti % 2 == 0:
            x0, y0 = _bezier(p0, p1, p2, p3, u)
            x1, y1 = _bezier(p0, p1, p2, p3, min(t_eff, u + 0.014))
            d.line([(x0, y0), (x1, y1)], fill=(255, 252, 245, 220), width=4)

    # Plane position & real tangent pitch angle
    u_now = 0.08 + 0.84 * _ease_in_out(t_eff)
    px, py = _bezier(p0, p1, p2, p3, u_now)
    px2, py2 = _bezier(p0, p1, p2, p3, min(1.0, u_now + 0.01))
    ang = math.atan2(py2 - py, px2 - px)
    scale = min(w, h) * 0.105

    def _rot(lx, ly):
        ca, sa = math.cos(ang), math.sin(ang)
        return (px + (lx * ca - ly * sa) * scale, py + (lx * sa + ly * ca) * scale)

    # Ground/backdrop drop shadow underneath paper plane
    sh_off = scale * 0.22
    nose = _rot(1.15, 0.0)
    top_wing = _rot(-0.95, -0.58)
    fold_top = _rot(-0.78, -0.05)
    keel = _rot(-0.92, 0.34)
    bot_wing = _rot(-0.95, 0.08)

    d.polygon([(nose[0] + sh_off * 0.6, nose[1] + sh_off), (top_wing[0] + sh_off * 0.6, top_wing[1] + sh_off), (keel[0] + sh_off * 0.6, keel[1] + sh_off)], fill=(65, 55, 42, 68))
    # Crisp 3-facet folded origami paper plane
    d.polygon([nose, top_wing, fold_top], fill=(255, 253, 248, 255), outline=(185, 174, 158, 255))  # sunlit top wing
    d.polygon([nose, fold_top, keel], fill=(214, 206, 192, 255), outline=(165, 154, 138, 255))  # shaded inner fold
    d.polygon([nose, keel, bot_wing], fill=(238, 231, 218, 255), outline=(175, 164, 148, 255))  # underside wing
    # Accent stripe on top wing
    s_a = _rot(0.45, -0.18)
    s_b = _rot(-0.62, -0.45)
    s_c = _rot(-0.56, -0.26)
    d.polygon([s_a, s_b, s_c], fill=(accent[0], accent[1], accent[2], 235))

    return _draw_title_overlay(base, scene.get("title", ""), scene.get("subtitle", ""), t_norm, style="paper-plane", accent=accent, caption=scene.get("caption", ""))


def _project_3d(pts, rx, ry, rz, dist=4.6, w=1280, h=720, fov=560):
    cx, sx = math.cos(rx), math.sin(rx)
    cy, sy = math.cos(ry), math.sin(ry)
    cz, sz = math.cos(rz), math.sin(rz)
    out = []
    for x, y, z in pts:
        # Rotate Y
        x1 = x * cy + z * sy
        z1 = -x * sy + z * cy
        y1 = y
        # Rotate X
        y2 = y1 * cx - z1 * sx
        z2 = y1 * sx + z1 * cx
        x2 = x1
        # Rotate Z
        x3 = x2 * cz - y2 * sz
        y3 = x2 * sz + y2 * cz
        z3 = z2 + dist
        scale = fov / max(0.3, z3)
        out.append((w * 0.5 + x3 * scale, h * 0.52 - y3 * scale, z3, (x3, y3, z2)))
    return out


def _render_3d_frame(w, h, t_norm, scene, accent, _img_cache):
    frame = _make_gradient_bg(w, h, _hex_rgb(scene.get("bgTop"), (12, 16, 28)), _hex_rgb(scene.get("bgBottom"), (28, 38, 62)))
    d = ImageDraw.Draw(frame, "RGBA")
    fov = min(w, h) * 0.92
    shape = str(scene.get("shape") or "cube").lower()

    # Perspective studio grid floor
    horizon = int(h * 0.56)
    for gi in range(-8, 9):
        x_far = w * 0.5 + gi * (w * 0.04)
        x_near = w * 0.5 + gi * (w * 0.24)
        d.line([(x_far, horizon), (x_near, h)], fill=(accent[0], accent[1], accent[2], 42), width=1)
    for ri in range(1, 10):
        u = (ri / 10.0) ** 1.8
        gy = int(horizon + u * (h - horizon))
        d.line([(0, gy), (w, gy)], fill=(accent[0], accent[1], accent[2], int(25 + u * 45)), width=1)

    # Subtle ambient starfield
    rng = np.random.default_rng(101)
    for _ in range(42):
        sx = int(rng.random() * w)
        sy = int(rng.random() * horizon)
        tw = int(120 + 120 * math.sin(t_norm * 8.0 + sx))
        d.ellipse([sx - 1, sy - 1, sx + 1, sy + 1], fill=(220, 232, 255, tw))

    light_dir = np.array([0.45, 0.72, -0.52], dtype=np.float32)
    light_dir /= np.linalg.norm(light_dir)

    # Draw soft translucent floor shadow ONCE per frame (not per-bar)
    sh_ov = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    sh_d = ImageDraw.Draw(sh_ov)
    sh_rx = fov * (0.42 if shape == "3d-bars" else 0.28)
    sh_d.ellipse([w * 0.5 - sh_rx, h * 0.74, w * 0.5 + sh_rx, h * 0.85], fill=(4, 6, 14, 115))
    sh_ov = sh_ov.filter(ImageFilter.GaussianBlur(radius=max(6, int(min(w, h) * 0.02))))
    frame = Image.alpha_composite(frame.convert("RGBA"), sh_ov)
    d = ImageDraw.Draw(frame, "RGBA")

    def _draw_mesh(verts, faces, rx, ry, rz, dist=4.6, base_color=accent):
        proj = _project_3d(verts, rx, ry, rz, dist=dist, w=w, h=h, fov=fov)
        draw_list = []
        for f_idx, face in enumerate(faces):
            p_world = [np.array(proj[i][3], dtype=np.float32) for i in face]
            z_avg = sum(proj[i][2] for i in face) / float(len(face))
            n_vec = np.cross(p_world[1] - p_world[0], p_world[2] - p_world[0])
            n_norm = np.linalg.norm(n_vec)
            if n_norm > 1e-6:
                n_vec /= n_norm
            # Flip normal towards camera if needed for consistent double-sided shading
            diff = abs(float(np.dot(n_vec, light_dir)))
            spec = diff ** 8 * 0.55
            shade = min(1.35, 0.28 + diff * 0.78 + spec)
            c_src = base_color[f_idx % len(base_color)] if isinstance(base_color[0], (list, tuple)) else base_color
            col = (
                int(min(255, c_src[0] * shade + spec * 140)),
                int(min(255, c_src[1] * shade + spec * 140)),
                int(min(255, c_src[2] * shade + spec * 140)),
                246,
            )
            pts_2d = [(proj[i][0], proj[i][1]) for i in face]
            draw_list.append((z_avg, pts_2d, col))
        draw_list.sort(key=lambda x: -x[0])  # painter's algorithm back-to-front
        for _, pts_2d, col in draw_list:
            d.polygon(pts_2d, fill=col, outline=(255, 255, 255, 85))

    ry = t_norm * math.pi * 2.0
    rx = 0.42 + math.sin(t_norm * math.pi * 2.0) * 0.16

    if shape == "3d-bars":
        heights = scene.get("values") or [0.55, 0.92, 0.74, 1.15, 0.86]
        n = len(heights)
        bar_w = 0.36
        gap = 0.58
        x_start = -((n - 1) * gap) * 0.5
        for bi, hv in enumerate(heights):
            grow = _ease_out_cubic(min(1.0, max(0.0, (t_norm - bi * 0.08) / 0.42)))
            bh = max(0.08, float(hv) * grow)
            xc = x_start + bi * gap
            x0, x1 = xc - bar_w * 0.5, xc + bar_w * 0.5
            y0, y1 = -0.65, -0.65 + bh
            z0, z1 = -bar_w * 0.5, bar_w * 0.5
            verts = [(x0,y0,z0),(x1,y0,z0),(x1,y1,z0),(x0,y1,z0),(x0,y0,z1),(x1,y0,z1),(x1,y1,z1),(x0,y1,z1)]
            faces = [(0,1,2,3),(4,5,6,7),(0,1,5,4),(2,3,7,6),(0,3,7,4),(1,2,6,5)]
            col = (
                (accent[0] + bi * 22) % 255,
                max(80, (accent[1] + 240 - bi * 28) % 255),
                min(255, accent[2] + bi * 15),
            )
            _draw_mesh(verts, faces, 0.34, -0.45 + t_norm * 0.95, 0.0, dist=4.8, base_color=col)
    elif shape == "octahedron":
        verts = [(1.1,0,0),(-1.1,0,0),(0,1.25,0),(0,-1.25,0),(0,0,1.1),(0,0,-1.1)]
        faces = [(0,2,4),(4,2,1),(1,2,5),(5,2,0),(4,3,0),(1,3,4),(5,3,1),(0,3,5)]
        _draw_mesh(verts, faces, rx, ry, 0.12, dist=4.5, base_color=[accent, (72, 202, 228), (129, 140, 248)])
    else:
        # Crisp multi-tone lit 3D cube with floating inner satellite
        s = 0.88
        verts = [(-s,-s,-s),(s,-s,-s),(s,s,-s),(-s,s,-s),(-s,-s,s),(s,-s,s),(s,s,s),(-s,s,s)]
        faces = [(0,1,2,3),(4,5,6,7),(0,1,5,4),(2,3,7,6),(0,3,7,4),(1,2,6,5)]
        _draw_mesh(verts, faces, rx, ry, t_norm * 0.4, dist=4.6, base_color=[accent, (52, 168, 255), (124, 92, 255), (36, 204, 178)])

    return _draw_title_overlay(frame, scene.get("title", ""), scene.get("subtitle", ""), t_norm, style="3d", accent=accent, caption=scene.get("caption", ""))


def _render_2d_frame(w, h, t_norm, scene, accent, img_cache):
    frame = _make_gradient_bg(w, h, _hex_rgb(scene.get("bgTop"), (16, 22, 34)), _hex_rgb(scene.get("bgBottom"), (34, 42, 64))).convert("RGBA")
    ov = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)

    # Animated mesh gradient orbs
    for i, col in enumerate([accent, (124, 92, 255), (32, 196, 178)]):
        ox = int(w * (0.2 + 0.3 * i) + math.sin(t_norm * 3.1 + i * 2.0) * w * 0.1)
        oy = int(h * (0.35 + (i % 2) * 0.3) + math.cos(t_norm * 2.5 + i) * h * 0.08)
        rr = int(min(w, h) * 0.32)
        d.ellipse([ox - rr, oy - rr, ox + rr, oy + rr], fill=(col[0], col[1], col[2], 58))
    ov = ov.filter(ImageFilter.GaussianBlur(radius=38))
    frame = Image.alpha_composite(frame, ov)
    d = ImageDraw.Draw(frame, "RGBA")

    img_path = scene.get("imagePath") or ""
    if img_path and Path(img_path).exists():
        # Screenshot / UI demo frame with animated cursor + click ripple
        if img_path not in img_cache:
            img_cache[img_path] = Image.open(img_path).convert("RGB")
        src = img_cache[img_path]
        card_w = int(w * 0.72)
        card_h = int(h * 0.54)
        src_r = src.copy()
        src_r.thumbnail((card_w, card_h), Image.Resampling.LANCZOS)
        cx = (w - src_r.width) // 2
        cy = int(h * 0.34)
        d.rounded_rectangle([cx - 6, cy - 6, cx + src_r.width + 6, cy + src_r.height + 6], radius=16, fill=(255, 255, 255, 22), outline=(255, 255, 255, 75), width=2)
        frame.paste(src_r, (cx, cy))
        # Animated cursor moving to center-right and pulsing a ripple
        cur_p = _ease_in_out(min(1.0, t_norm / 0.55))
        cur_x = int(cx + src_r.width * (0.18 + 0.52 * cur_p))
        cur_y = int(cy + src_r.height * (0.25 + 0.38 * cur_p))
        if t_norm > 0.55:
            rp = (t_norm - 0.55) / 0.45
            rr = int(12 + rp * 48)
            d.ellipse([cur_x - rr, cur_y - rr, cur_x + rr, cur_y + rr], outline=(accent[0], accent[1], accent[2], int(230 * (1.0 - rp))), width=4)
        d.polygon([(cur_x, cur_y), (cur_x, cur_y + 22), (cur_x + 7, cur_y + 17), (cur_x + 15, cur_y + 20)], fill=(255, 255, 255, 255), outline=(16, 18, 24, 255))
    else:
        # Animated glass/tonal KPI cards & progress bars
        kpis = scene.get("metrics") or [
            {"label": "Speed", "value": 98, "suffix": "%"},
            {"label": "Accuracy", "value": 96, "suffix": "%"},
            {"label": "Tasks", "value": 124, "suffix": "+"},
        ]
        n = min(3, len(kpis))
        cw = int(w * 0.24)
        ch = int(h * 0.24)
        gap = int(w * 0.04)
        total_w = n * cw + (n - 1) * gap
        x0 = (w - total_w) // 2
        y0 = int(h * 0.46)
        f_lbl = _load_font(max(14, int(min(w, h) * 0.026)), bold=False)
        f_val = _load_font(max(28, int(min(w, h) * 0.068)), bold=True)
        for i in range(n):
            ep = _ease_out_back(min(1.0, max(0.0, (t_norm - i * 0.1) / 0.35)))
            lift = int((1.0 - min(1.05, ep)) * 34)
            kx = x0 + i * (cw + gap)
            ky = y0 + lift
            d.rounded_rectangle([kx, ky, kx + cw, ky + ch], radius=18, fill=(255, 255, 255, 24), outline=(255, 255, 255, 58), width=2)
            item = kpis[i]
            cur_val = int(round(float(item.get("value", 0)) * _ease_out_cubic(min(1.0, max(0.0, (t_norm - i * 0.1) / 0.55)))))
            d.text((kx + 20, ky + 18), str(item.get("label", "")), fill=(210, 220, 240, 235), font=f_lbl)
            d.text((kx + 20, ky + 50), f"{cur_val}{item.get('suffix', '')}", fill=(255, 255, 255, 255), font=f_val)
            # Progress bar
            pw = cw - 40
            fill_w = max(4, int(pw * _ease_out_cubic(min(1.0, max(0.0, (t_norm - i * 0.1) / 0.6)))))
            d.rounded_rectangle([kx + 20, ky + ch - 26, kx + 20 + pw, ky + ch - 14], radius=6, fill=(255, 255, 255, 36))
            d.rounded_rectangle([kx + 20, ky + ch - 26, kx + 20 + fill_w, ky + ch - 14], radius=6, fill=(accent[0], accent[1], accent[2], 245))

    return _draw_title_overlay(frame.convert("RGB"), scene.get("title", ""), scene.get("subtitle", ""), t_norm, style="2d", accent=accent, caption=scene.get("caption", ""))


def _render_cinematic_frame(w, h, t_norm, scene, accent, img_cache):
    """High-retention documentary/commercial visual language with kinetic typography, light rays, KPI cards & chapter bar."""
    c_top = _hex_rgb(scene.get("bgTop"), (10, 14, 24))
    c_bot = _hex_rgb(scene.get("bgBottom"), (24, 32, 54))
    frame = _make_gradient_bg(w, h, c_top, c_bot).convert("RGBA")

    img_path = scene.get("imagePath") or ""
    if img_path and Path(img_path).exists():
        if img_path not in img_cache:
            img_cache[img_path] = Image.open(img_path).convert("RGB")
        src = img_cache[img_path]
        zoom = 1.04 + 0.10 * _ease_in_out(t_norm)
        sw, sh = src.size
        tar = w / float(h)
        sar = sw / float(sh)
        bw, bh = (sh * tar, sh) if sar > tar else (sw, sw / tar)
        cw, ch = bw / zoom, bh / zoom
        px = (sw - cw) * (0.3 + 0.4 * _ease_in_out(t_norm))
        py = (sh - ch) * 0.5
        bg = src.crop((px, py, px + cw, py + ch)).resize((w, h), Image.Resampling.LANCZOS).convert("RGBA")
        scrim = Image.new("RGBA", (w, h), (10, 14, 24, 145))
        frame = Image.alpha_composite(bg, scrim)

    # Ambient volumetric glow orbs & subtle documentary grid
    ov = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    od = ImageDraw.Draw(ov)
    step = max(36, int(min(w, h) * 0.085))
    shift_x = int((t_norm * 24) % step)
    for gx in range(-step, w + step, step):
        od.line([(gx + shift_x, 0), (gx + shift_x, h)], fill=(255, 255, 255, 10), width=1)
    for gy in range(0, h, step):
        od.line([(0, gy), (w, gy)], fill=(255, 255, 255, 10), width=1)

    orb1_x = int(w * (0.20 + 0.18 * math.sin(t_norm * math.pi)))
    orb1_y = int(h * 0.28)
    orb2_x = int(w * (0.80 - 0.15 * math.sin(t_norm * math.pi)))
    orb2_y = int(h * 0.72)
    r1 = int(min(w, h) * 0.34)
    r2 = int(min(w, h) * 0.28)
    od.ellipse([orb1_x - r1, orb1_y - r1, orb1_x + r1, orb1_y + r1], fill=(accent[0], accent[1], accent[2], 46))
    od.ellipse([orb2_x - r2, orb2_y - r2, orb2_x + r2, orb2_y + r2], fill=(245, 166, 35, 36))
    ov = ov.filter(ImageFilter.GaussianBlur(radius=max(18, int(min(w, h) * 0.055))))
    frame = Image.alpha_composite(frame, ov)

    # Diagonal sweeping studio light ray
    ray = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    rd = ImageDraw.Draw(ray)
    rx = int(w * (-0.1 + 1.2 * _ease_in_out(t_norm)))
    rd.polygon([(rx - 80, 0), (rx + 110, 0), (rx + 300, h), (rx + 40, h)], fill=(255, 244, 214, 18))
    ray = ray.filter(ImageFilter.GaussianBlur(radius=16))
    frame = Image.alpha_composite(frame, ray)

    # Subtle editorial grain
    arr = np.asarray(frame.convert("RGB")).astype(np.float32)
    rng = np.random.default_rng(int(t_norm * 1000) + 19)
    arr += rng.normal(0.0, 2.2, arr.shape[:2])[:, :, None]
    frame = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), mode="RGB").convert("RGBA")

    ui = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(ui)
    alpha = int(255 * min(1.0, t_norm / 0.14))
    if t_norm > 0.88:
        alpha = int(alpha * max(0.0, (1.0 - t_norm) / 0.12))
    kicker = str(scene.get("kicker") or scene.get("chapter") or "").strip().upper()
    title = str(scene.get("title") or "").strip()
    subtitle = str(scene.get("subtitle") or "").strip()
    metrics = scene.get("metrics") or []
    is_portrait = h > w

    pad_x = int(w * 0.08)
    cur_y = int(h * (0.20 if metrics else 0.30))
    enter_y = int((1.0 - _ease_out_cubic(min(1.0, t_norm / 0.24))) * 26)

    if kicker:
        f_k = _load_font(max(13, int(min(w, h) * 0.025)), bold=True)
        kb = d.textbbox((0, 0), kicker, font=f_k)
        kw = kb[2] - kb[0]
        kh = kb[3] - kb[1]
        d.rounded_rectangle([pad_x, cur_y + enter_y, pad_x + kw + 24, cur_y + enter_y + kh + 14], radius=999, fill=(accent[0], accent[1], accent[2], int(alpha * 0.9)))
        d.text((pad_x + 12, cur_y + enter_y + 6 - kb[1]), kicker, fill=(255, 255, 255, alpha), font=f_k)
        cur_y += kh + 28

    if title:
        f_t = _load_font(max(28, int(min(w, h) * (0.072 if not is_portrait else 0.08))), bold=True)
        t_lines = _wrap_text(d, title, f_t, int(w * 0.84))[:3]
        for ln in t_lines:
            _draw_shadow_text(d, (pad_x, cur_y + enter_y), ln, f_t, (255, 255, 255, alpha), (0, 0, 0, int(alpha * 0.55)), offset=3)
            cur_y += int(f_t.size * 1.16)
        cur_y += 6

    # Animated accent rule underline
    bar_w = int(min(w * 0.28, 220) * _ease_out_cubic(min(1.0, t_norm / 0.36)))
    if bar_w > 2:
        d.rounded_rectangle([pad_x, cur_y + enter_y, pad_x + bar_w, cur_y + enter_y + 5], radius=3, fill=(245, 166, 35, alpha))
    cur_y += 18

    if subtitle:
        f_s = _load_font(max(16, int(min(w, h) * 0.036)), bold=False)
        s_lines = _wrap_text(d, subtitle, f_s, int(w * 0.82))[:2]
        for ln in s_lines:
            d.text((pad_x, cur_y + enter_y), ln, fill=(214, 224, 240, alpha), font=f_s)
            cur_y += int(f_s.size * 1.32)

    if metrics:
        n = min(3, len(metrics))
        gap = int(w * 0.03)
        card_w = int((w - pad_x * 2 - gap * (n - 1)) / max(1, n))
        card_h = max(68, int(h * 0.16))
        cy = min(int(h * 0.72), cur_y + 26)
        f_ml = _load_font(max(12, int(min(w, h) * 0.022)), bold=False)
        f_mv = _load_font(max(22, int(min(w, h) * 0.05)), bold=True)
        for mi in range(n):
            ep = _ease_out_cubic(min(1.0, max(0.0, (t_norm - 0.12 - mi * 0.08) / 0.32)))
            kx = pad_x + mi * (card_w + gap)
            ky = cy + int((1.0 - ep) * 24)
            ca = int(alpha * ep)
            d.rounded_rectangle([kx, ky, kx + card_w, ky + card_h], radius=12, fill=(255, 255, 255, int(ca * 0.09)), outline=(255, 255, 255, int(ca * 0.24)), width=2)
            raw_item = metrics[mi]
            if isinstance(raw_item, dict):
                lbl = str(raw_item.get("label") or raw_item.get("name") or "")
                raw_val = raw_item.get("value", raw_item.get("metric", ""))
                sfx = str(raw_item.get("suffix") or "")
                if isinstance(raw_val, (int, float)):
                    val_txt = f"{int(round(float(raw_val) * ep))}{sfx}"
                else:
                    val_txt = f"{raw_val}{sfx}".strip()
            elif isinstance(raw_item, str):
                parts = raw_item.strip().split(None, 1)
                val_txt = parts[0] if parts else raw_item
                lbl = parts[1] if len(parts) > 1 else ""
            else:
                lbl = ""
                val_txt = str(raw_item)
            d.text((kx + 14, ky + 12), val_txt[:18], fill=(255, 255, 255, ca), font=f_mv)
            if lbl:
                d.text((kx + 14, ky + card_h - int(f_ml.size * 1.55)), lbl[:26], fill=(194, 206, 228, ca), font=f_ml)

    # Bottom chapter progress bar
    prog_h = 5
    d.rectangle([0, h - prog_h, w, h], fill=(255, 255, 255, 28))
    d.rectangle([0, h - prog_h, int(w * max(0.02, t_norm)), h], fill=(accent[0], accent[1], accent[2], 235))

    return Image.alpha_composite(frame, ui).convert("RGB")


def _normalize_style(raw):
    s = str(raw or "2d").strip().lower().replace("_", "-")
    if s in ("cinematic", "documentary", "editorial", "brand-film"):
        return "cinematic"
    if s in ("real", "realistic", "photo", "photorealistic"):
        return "realistic"
    if s in ("cartoon", "comic", "cel", "toons"):
        return "cartoon"
    if s in ("paper-plane", "paperplane", "paper", "papercraft", "paper-craft", "origami", "stopmotion", "stop-motion"):
        return "paper-plane"
    if s in ("3d", "three-d", "isometric", "mesh"):
        return "3d"
    return "2d"


def _blend_transition(img_a, img_b, u, kind="fade"):
    u = max(0.0, min(1.0, float(u)))
    if kind == "cut":
        return img_b
    if kind in ("wipe-left", "wipeleft", "wipe"):
        w, h = img_a.size
        split = int(w * _ease_in_out(u))
        out = img_a.copy()
        if split > 0:
            out.paste(img_b.crop((0, 0, split, h)), (0, 0))
        return out
    if kind in ("slide-up", "slideup"):
        w, h = img_a.size
        off = int(h * _ease_in_out(u))
        out = img_a.copy()
        out.paste(img_b, (0, h - off))
        return out
    return Image.blend(img_a, img_b, _ease_in_out(u))


def _render_scene_frame(renderer_style, w, h, t_norm, scene, accent, img_cache):
    if renderer_style == "cinematic":
        return _render_cinematic_frame(w, h, t_norm, scene, accent, img_cache)
    if renderer_style == "realistic":
        return _render_realistic_frame(w, h, t_norm, scene, accent, img_cache)
    if renderer_style == "cartoon":
        return _render_cartoon_frame(w, h, t_norm, scene, accent, img_cache)
    if renderer_style == "paper-plane":
        return _render_paper_plane_frame(w, h, t_norm, scene, accent, img_cache)
    if renderer_style == "3d":
        return _render_3d_frame(w, h, t_norm, scene, accent, img_cache)
    return _render_2d_frame(w, h, t_norm, scene, accent, img_cache)


def _export_gif_ffmpeg(ffmpeg_exe, input_mp4, output_gif, width=480, fps=12):
    out_p = Path(output_gif).resolve()
    out_p.parent.mkdir(parents=True, exist_ok=True)
    vf = f"fps={fps},scale={width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer"
    res = subprocess.run(
        [ffmpeg_exe, "-y", "-i", str(input_mp4), "-vf", vf, str(out_p)],
        capture_output=True,
        text=True,
        creationflags=_win_flags(),
    )
    return res.returncode == 0 and out_p.exists()


def _cmd_create(args):
    ffmpeg_exe = resolve_ffmpeg()
    if not ffmpeg_exe:
        emit({"type": "result", "ok": False, "error": "FFmpeg binary not available inside .gravity-runtime/doc-venv."})
        return

    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    out_p = Path(args.output).resolve()
    out_p.parent.mkdir(parents=True, exist_ok=True)

    w, h = _resolve_dimensions(spec)
    fps = max(12, min(60, int(spec.get("fps") or 24)))
    global_style = _normalize_style(spec.get("style") or "2d")
    accent = _hex_rgb(spec.get("accentColor"), (66, 133, 244))
    transition = str(spec.get("transition") or "fade").lower()
    trans_sec = max(0.0, min(1.2, float(spec.get("transitionDuration") or 0.45)))

    scenes = spec.get("scenes") or []
    if not scenes:
        scenes = [{
            "style": global_style,
            "durationSec": float(spec.get("durationSec") or 4.0),
            "title": spec.get("title") or "Gravity Studio Video",
            "subtitle": spec.get("subtitle") or "",
            "caption": spec.get("caption") or "",
            "speech": spec.get("speech") or "",
            "imagePath": spec.get("imagePath") or "",
            "shape": spec.get("shape") or "cube",
        }]

    total_frames = 0
    scene_plans = []
    for sc in scenes:
        dur = max(0.8, min(60.0, float(sc.get("durationSec") or 3.5)))
        nf = max(10, int(round(dur * fps)))
        scene_plans.append((sc, nf, _normalize_style(sc.get("style") or global_style)))
        total_frames += nf
    total_sec = total_frames / float(fps)

    progress("render", 8, f"Rendering {len(scene_plans)} scene(s) ({w}x{h} @ {fps}fps, {total_sec:.1f}s)...")
    tmp_dir = Path(tempfile.mkdtemp(prefix="gravity-vid-"))
    silent_mp4 = tmp_dir / "silent.mp4"
    img_cache = {}

    cmd = [
        ffmpeg_exe, "-y",
        "-f", "rawvideo",
        "-vcodec", "rawvideo",
        "-s", f"{w}x{h}",
        "-pix_fmt", "rgb24",
        "-r", str(fps),
        "-i", "-",
        "-c:v", "libx264",
        "-pix_fmt", "yuv420p",
        "-preset", "fast",
        "-crf", str(int(spec.get("crf") or 20)),
        "-movflags", "+faststart",
        str(silent_mp4),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=_win_flags())

    trans_frames = min(int(round(trans_sec * fps)), 18) if len(scene_plans) > 1 else 0
    rendered_count = 0
    try:
        for si, (sc, nf, st) in enumerate(scene_plans):
            prev_sc, prev_nf, prev_st = scene_plans[si - 1] if si > 0 else (None, 0, None)
            for fi in range(nf):
                tn = fi / float(max(1, nf - 1))
                frame = _render_scene_frame(st, w, h, tn, sc, accent, img_cache)
                if si > 0 and trans_frames > 0 and fi < trans_frames:
                    prev_frame = _render_scene_frame(prev_st, w, h, 1.0, prev_sc, accent, img_cache)
                    frame = _blend_transition(prev_frame, frame, (fi + 1) / float(trans_frames + 1), transition)
                proc.stdin.write(frame.tobytes())
                rendered_count += 1
                if rendered_count % max(12, total_frames // 8) == 0:
                    pct = 10 + int(65 * rendered_count / max(1, total_frames))
                    progress("render", pct, f"Rendered {rendered_count}/{total_frames} frames...")
        proc.stdin.close()
        stderr_out = proc.stderr.read().decode("utf-8", errors="replace")
        proc.wait()
        if proc.returncode != 0 or not silent_mp4.exists():
            emit({"type": "result", "ok": False, "error": f"FFmpeg encode failed: {stderr_out[-600:]}"})
            return

        # Audio: optional narration TTS + procedural music / external tracks
        progress("audio", 80, "Synthesizing audio & mixing...")
        music_path = spec.get("musicPath") or ""
        if not music_path and spec.get("music"):
            music_wav = tmp_dir / "music.wav"
            _synthesize_music_wav(music_wav, total_sec, mood=str(spec.get("music")))
            music_path = str(music_wav)

        vo_path = spec.get("voiceoverPath") or ""
        narration = str(spec.get("voiceoverText") or spec.get("narration") or "").strip()
        if not narration:
            sc_narrs = [str(sc.get("narration") or "").strip() for sc in scenes if str(sc.get("narration") or "").strip()]
            narration = " ".join(sc_narrs)
        if not vo_path and narration:
            tts_engine = str(spec.get("ttsEngine") or "offline").lower()
            if tts_engine == "edge":
                vo_candidate = _generate_edge_tts_mp3(narration, tmp_dir / "vo.mp3", voice=str(spec.get("voice") or "en-US-AriaNeural"))
                if vo_candidate:
                    vo_path = vo_candidate
            if not vo_path:
                vo_candidate = _generate_offline_tts_wav(narration, tmp_dir / "vo.wav")
                if vo_candidate:
                    vo_path = vo_candidate

        _mix_audio_into_video(
            ffmpeg_exe,
            silent_mp4,
            out_p,
            music_path=music_path,
            vo_path=vo_path,
            music_vol=float(spec.get("musicVolume") or 0.35),
            duration_sec=total_sec,
        )

        gif_out = None
        if args.export_gif or spec.get("exportGif"):
            gif_target = args.export_gif or spec.get("exportGif")
            if isinstance(gif_target, str) and gif_target:
                if _export_gif_ffmpeg(ffmpeg_exe, out_p, gif_target):
                    gif_out = str(Path(gif_target).resolve())

        progress("verify", 94, "Probing rendered video & motion...")
        probe = _probe_video_file(out_p, contact_sheet_path=args.contact_sheet or spec.get("contactSheetPath") or "", frames_count=6)
        emit({
            "type": "result",
            "ok": bool(probe.get("ok") and not probe.get("isBlank")),
            "outputPath": str(out_p),
            "style": global_style,
            "audioAdded": bool(probe.get("hasAudio")),
            "voiceoverAdded": bool(vo_path),
            "gifPath": gif_out,
            "probe": probe,
        })
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


# ─────────────────────────────────────────────────────────────
# NONLINEAR VIDEO EDITING ENGINE
# ─────────────────────────────────────────────────────────────

def _build_atempo_chain(factor):
    f = max(0.25, min(4.0, float(factor)))
    parts = []
    while f > 2.0:
        parts.append("atempo=2.0")
        f /= 2.0
    while f < 0.5:
        parts.append("atempo=0.5")
        f /= 0.5
    parts.append(f"atempo={f:.4f}")
    return ",".join(parts)


def _write_srt(entries, srt_path):
    def fmt_ts(sec):
        sec = max(0.0, float(sec))
        hh = int(sec // 3600)
        mm = int((sec % 3600) // 60)
        ss = int(sec % 60)
        ms = int(round((sec - int(sec)) * 1000))
        return f"{hh:02d}:{mm:02d}:{ss:02d},{ms:03d}"

    lines = []
    for i, e in enumerate(entries, start=1):
        lines.append(str(i))
        lines.append(f"{fmt_ts(e['start'])} --> {fmt_ts(e['end'])}")
        lines.append(str(e["text"]).strip())
        lines.append("")
    out = Path(srt_path).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines), encoding="utf-8")
    return str(out)


def _apply_captions_pipe(ffmpeg_exe, input_mp4, output_mp4, entries, style="subtitle"):
    import cv2
    probe = _probe_video_file(input_mp4, frames_count=2)
    if not probe.get("ok"):
        return False, probe.get("error", "Probe failed")
    w, h = probe["width"], probe["height"]
    fps = probe["fps"] or 24.0
    tmp_vid = Path(output_mp4).with_suffix(".cap_tmp.mp4")

    cap = cv2.VideoCapture(str(input_mp4))
    cmd = [
        ffmpeg_exe, "-y",
        "-f", "rawvideo", "-vcodec", "rawvideo",
        "-s", f"{w}x{h}", "-pix_fmt", "rgb24", "-r", str(fps), "-i", "-",
        "-i", str(input_mp4),
        "-map", "0:v", "-map", "1:a?",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "fast", "-crf", "20",
        "-c:a", "copy", "-movflags", "+faststart",
        str(tmp_vid),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=_win_flags())
    f_cap = _load_font(max(18, int(min(w, h) * 0.044)), bold=True)
    fi = 0
    while True:
        ok, bgr = cap.read()
        if not ok or bgr is None:
            break
        t_sec = fi / fps
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        active = next((e for e in entries if float(e.get("start", 0)) <= t_sec <= float(e.get("end", 0))), None)
        if active and str(active.get("text") or "").strip():
            im = Image.fromarray(rgb).convert("RGBA")
            ov = Image.new("RGBA", (w, h), (0, 0, 0, 0))
            d = ImageDraw.Draw(ov)
            lines = _wrap_text(d, active["text"], f_cap, int(w * 0.86))[:2]
            lh = int(f_cap.size * 1.28)
            box_h = len(lines) * lh + 16
            max_tw = max(d.textbbox((0, 0), ln, font=f_cap)[2] for ln in lines) + 32
            bx = (w - max_tw) // 2
            by = int(h * (0.86 if style != "lower-third" else 0.78)) - box_h // 2
            d.rounded_rectangle([bx, by, bx + max_tw, by + box_h], radius=12, fill=(10, 12, 18, 200))
            ty = by + 8
            for ln in lines:
                tw = d.textbbox((0, 0), ln, font=f_cap)[2]
                d.text(((w - tw) // 2, ty), ln, fill=(255, 255, 255, 255), font=f_cap)
                ty += lh
            rgb = np.asarray(Image.alpha_composite(im, ov).convert("RGB"))
        proc.stdin.write(rgb.tobytes())
        fi += 1
    cap.release()
    proc.stdin.close()
    err = proc.stderr.read().decode("utf-8", errors="replace")
    proc.wait()
    if proc.returncode != 0 or not tmp_vid.exists():
        tmp_vid.unlink(missing_ok=True)
        return False, err[-400:]
    shutil.move(str(tmp_vid), str(output_mp4))
    return True, ""


_EMIT_CAPTURE = None


def _cmd_edit(args):
    ffmpeg_exe = resolve_ffmpeg()
    if not ffmpeg_exe:
        emit({"type": "result", "ok": False, "error": "FFmpeg binary not available."})
        return

    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    ops = spec.get("ops")
    if not isinstance(ops, list) or not ops:
        _edit_single(args, spec, ffmpeg_exe)
        return

    # ops[] pipeline: run each op sequentially, chaining outputs into the next op's input.
    global _EMIT_CAPTURE
    base = {k: v for k, v in spec.items() if k != "ops"}
    chain_dir = Path(tempfile.mkdtemp(prefix="gravity-ops-"))
    final_out = Path(args.output).resolve()
    prev_out = None
    try:
        for idx, raw in enumerate(ops):
            if not isinstance(raw, dict):
                emit({"type": "result", "ok": False, "error": f"ops[{idx}] must be an object."})
                return
            step = {**base, **raw}
            if not (step.get("operation") or step.get("op")):
                emit({"type": "result", "ok": False, "error": f"ops[{idx}] is missing 'op'."})
                return
            if prev_out is not None and not raw.get("input") and not raw.get("inputs"):
                step["input"] = str(prev_out)
            is_last = idx == len(ops) - 1
            step_op = str(step.get("operation") or step.get("op")).lower()
            if is_last:
                step_out = final_out
            else:
                step_out = chain_dir / f"step{idx}.{'gif' if step_op in ('export-gif', 'gif') else 'mp4'}"
            step_args = argparse.Namespace(
                spec=args.spec,
                output=str(step_out),
                contact_sheet=args.contact_sheet if is_last else "",
                export_srt=args.export_srt if is_last else "",
            )
            captured = []
            _EMIT_CAPTURE = captured
            try:
                _edit_single(step_args, step, ffmpeg_exe)
            finally:
                _EMIT_CAPTURE = None
            res = next((c for c in reversed(captured) if c.get("type") == "result"), None)
            if res is None or not res.get("ok") or not Path(step_out).exists():
                err = (res or {}).get("error") or f"ops[{idx}] ({step_op}) failed."
                emit({"type": "result", "ok": False, "operation": step_op, "error": err, "failedOpIndex": idx})
                return
            if is_last:
                res["operations"] = [str(o.get("operation") or o.get("op")) for o in ops]
                emit(res)
                return
            prev_out = step_out
    finally:
        shutil.rmtree(chain_dir, ignore_errors=True)


def _edit_single(args, spec, ffmpeg_exe):
    op = str(spec.get("operation") or spec.get("op") or "").strip().lower()
    out_p = Path(args.output).resolve()
    out_p.parent.mkdir(parents=True, exist_ok=True)
    tmp_dir = Path(tempfile.mkdtemp(prefix="gravity-edit-"))
    enc_args, used_enc = _resolve_video_encoder(ffmpeg_exe, _spec_encoder(spec))

    try:
        if op == "trim":
            inp = Path(spec["input"]).resolve()
            if not inp.exists():
                emit({"type": "result", "ok": False, "error": f"Input video not found: {inp}"})
                return
            start = float(spec.get("startSec") or 0.0)
            end = float(spec["endSec"]) if spec.get("endSec") is not None else None
            if start < 0 or (end is not None and end <= start):
                emit({"type": "result", "ok": False, "error": f"Invalid trim range: startSec={start}, endSec={end}."})
                return
            cmd = [ffmpeg_exe, "-y", "-ss", f"{start:.3f}", "-i", str(inp)]
            if end is not None:
                cmd += ["-t", f"{(end - start):.3f}"]
            cmd += enc_args + ["-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", str(out_p)]
            r = _run_ffmpeg_enc(cmd, enc_args, used_enc)
            if r.returncode != 0:
                emit({"type": "result", "ok": False, "error": r.stderr[-500:]})
                return

        elif op == "concat":
            inputs = [Path(x).resolve() for x in (spec.get("inputs") or [])]
            if len(inputs) < 2:
                emit({"type": "result", "ok": False, "error": "concat requires at least 2 input videos."})
                return
            for ip in inputs:
                if not ip.exists():
                    emit({"type": "result", "ok": False, "error": f"Input clip not found: {ip}"})
                    return
            tw, th = _resolve_dimensions(spec)
            fps = max(12, min(60, int(spec.get("fps") or 24)))
            trans = str(spec.get("transition") or "fade").lower()
            td = max(0.05, min(1.5, float(spec.get("transitionDuration") or 0.45)))

            # Normalize EVERY clip to identical WxH, fps, pix_fmt, and guarantee an audio stream (anullsrc if silent)
            norm_files = []
            durs = []
            for idx, ip in enumerate(inputs):
                pr = _parse_ffmpeg_probe(ffmpeg_exe, ip)
                nf = tmp_dir / f"norm_{idx}.mp4"
                vf = f"scale={tw}:{th}:force_original_aspect_ratio=decrease,pad={tw}:{th}:(ow-iw)/2:(oh-ih)/2:black,fps={fps},format=yuv420p"
                if pr["hasAudio"]:
                    ncmd = [ffmpeg_exe, "-y", "-i", str(ip), "-vf", vf] + enc_args + ["-c:a", "aac", "-ar", "44100", "-ac", "2", str(nf)]
                else:
                    ncmd = [ffmpeg_exe, "-y", "-i", str(ip), "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-vf", vf] + enc_args + ["-c:a", "aac", "-shortest", str(nf)]
                nr = _run_ffmpeg_enc(ncmd, enc_args, used_enc)
                if nr.returncode != 0 or not nf.exists():
                    emit({"type": "result", "ok": False, "error": f"Could not normalize clip {ip.name}: {nr.stderr[-300:]}"})
                    return
                norm_files.append(nf)
                durs.append(max(0.2, _parse_ffmpeg_probe(ffmpeg_exe, nf)["durationSec"] or 1.0))

            if trans == "cut":
                lst = tmp_dir / "concat.txt"
                lst.write_text("\n".join(f"file '{str(nf).replace(chr(39), '')}'" for nf in norm_files), encoding="utf-8")
                cr = subprocess.run([ffmpeg_exe, "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", "-movflags", "+faststart", str(out_p)], capture_output=True, text=True, creationflags=_win_flags())
                if cr.returncode != 0:
                    emit({"type": "result", "ok": False, "error": cr.stderr[-500:]})
                    return
            else:
                cmd = [ffmpeg_exe, "-y"]
                for nf in norm_files:
                    cmd += ["-i", str(nf)]
                fc = []
                cur_v = "[0:v]"
                cur_a = "[0:a]"
                offset = 0.0
                for i in range(1, len(norm_files)):
                    eff_td = min(td, max(0.08, min(durs[i - 1], durs[i]) * 0.4))
                    offset += max(0.1, durs[i - 1] - eff_td)
                    out_v = f"[v{i}]"
                    out_a = f"[a{i}]"
                    fc.append(f"{cur_v}[{i}:v]xfade=transition={trans}:duration={eff_td:.3f}:offset={offset:.3f}{out_v}")
                    fc.append(f"{cur_a}[{i}:a]acrossfade=d={eff_td:.3f}{out_a}")
                    cur_v = out_v
                    cur_a = out_a
                cmd += ["-filter_complex", ";".join(fc), "-map", cur_v, "-map", cur_a] + enc_args + ["-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", str(out_p)]
                cr = _run_ffmpeg_enc(cmd, enc_args, used_enc)
                if cr.returncode != 0:
                    emit({"type": "result", "ok": False, "error": cr.stderr[-500:]})
                    return

        elif op == "reframe":
            inp = Path(spec["input"]).resolve()
            if not inp.exists():
                emit({"type": "result", "ok": False, "error": f"Input video not found: {inp}"})
                return
            tw, th = _resolve_dimensions(spec)
            mode = str(spec.get("mode") or "blur-bg").lower()
            if mode == "crop":
                vf = f"scale={tw}:{th}:force_original_aspect_ratio=increase,crop={tw}:{th},format=yuv420p"
                cmd = [ffmpeg_exe, "-y", "-i", str(inp), "-vf", vf] + enc_args + ["-c:a", "copy", "-movflags", "+faststart", str(out_p)]
            elif mode == "letterbox":
                vf = f"scale={tw}:{th}:force_original_aspect_ratio=decrease,pad={tw}:{th}:(ow-iw)/2:(oh-ih)/2:black,format=yuv420p"
                cmd = [ffmpeg_exe, "-y", "-i", str(inp), "-vf", vf] + enc_args + ["-c:a", "copy", "-movflags", "+faststart", str(out_p)]
            else:
                fc = f"[0:v]scale={tw}:{th}:force_original_aspect_ratio=increase,crop={tw}:{th},gblur=sigma=24[bg];[0:v]scale={tw}:{th}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p[vout]"
                cmd = [ffmpeg_exe, "-y", "-i", str(inp), "-filter_complex", fc, "-map", "[vout]", "-map", "0:a?"] + enc_args + ["-c:a", "copy", "-movflags", "+faststart", str(out_p)]
            r = _run_ffmpeg_enc(cmd, enc_args, used_enc)
            if r.returncode != 0:
                emit({"type": "result", "ok": False, "error": r.stderr[-500:]})
                return

        elif op == "speed":
            inp = Path(spec["input"]).resolve()
            factor = max(0.25, min(4.0, float(spec.get("factor") or 1.5)))
            pr = _parse_ffmpeg_probe(ffmpeg_exe, inp)
            vf = f"setpts={1.0 / factor:.5f}*PTS,format=yuv420p"
            cmd = [ffmpeg_exe, "-y", "-i", str(inp), "-vf", vf]
            if pr["hasAudio"]:
                cmd += ["-af", _build_atempo_chain(factor), "-c:a", "aac"]
            cmd += enc_args + ["-movflags", "+faststart", str(out_p)]
            r = _run_ffmpeg_enc(cmd, enc_args, used_enc)
            if r.returncode != 0:
                emit({"type": "result", "ok": False, "error": r.stderr[-500:]})
                return

        elif op == "overlay":
            inp = Path(spec["input"]).resolve()
            ov_img = Path(spec["imagePath"]).resolve()
            if not inp.exists() or not ov_img.exists():
                emit({"type": "result", "ok": False, "error": "Input video or overlay image not found."})
                return
            pos = str(spec.get("position") or "bottom-right").lower()
            scale_w = max(32, int(spec.get("scaleWidth") or 160))
            opacity = max(0.05, min(1.0, float(spec.get("opacity") or 0.9)))
            coords = {
                "top-left": "24:24",
                "top-right": "W-w-24:24",
                "bottom-left": "24:H-h-24",
                "bottom-right": "W-w-24:H-h-24",
                "center": "(W-w)/2:(H-h)/2",
            }.get(pos, "W-w-24:H-h-24")
            fc = f"[1:v]scale={scale_w}:-1,format=rgba,colorchannelmixer=aa={opacity:.2f}[ov];[0:v][ov]overlay={coords}:format=auto,format=yuv420p[vout]"
            r = _run_ffmpeg_enc([ffmpeg_exe, "-y", "-i", str(inp), "-i", str(ov_img), "-filter_complex", fc, "-map", "[vout]", "-map", "0:a?"] + enc_args + ["-c:a", "copy", "-movflags", "+faststart", str(out_p)], enc_args, used_enc)
            if r.returncode != 0:
                emit({"type": "result", "ok": False, "error": r.stderr[-500:]})
                return

        elif op in ("grade", "filter"):
            inp = Path(spec["input"]).resolve()
            preset = str(spec.get("preset") or "cinematic").lower()
            vf_map = {
                "cinematic": "eq=contrast=1.1:brightness=0.02:saturation=1.12,vignette=PI/5",
                "noir": "hue=s=0,eq=contrast=1.3:brightness=-0.02,vignette=PI/4",
                "warm": "eq=contrast=1.06:saturation=1.15,colorbalance=rs=0.08:gs=0.03:bs=-0.08",
                "cool": "eq=contrast=1.05:saturation=1.08,colorbalance=rs=-0.08:bs=0.10",
                "vintage": "colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131,vignette=PI/4.5",
                "vivid": "eq=contrast=1.1:saturation=1.42",
                "sharpen": "unsharp=5:5:1.0:5:5:0.0",
            }
            vf = vf_map.get(preset, "eq=contrast=1.08:saturation=1.1") + ",format=yuv420p"
            r = _run_ffmpeg_enc([ffmpeg_exe, "-y", "-i", str(inp), "-vf", vf] + enc_args + ["-c:a", "copy", "-movflags", "+faststart", str(out_p)], enc_args, used_enc)
            if r.returncode != 0:
                emit({"type": "result", "ok": False, "error": r.stderr[-500:]})
                return

        elif op == "captions":
            inp = Path(spec["input"]).resolve()
            entries = spec.get("entries") or []
            if not inp.exists() or not entries:
                emit({"type": "result", "ok": False, "error": "captions requires an existing input video and non-empty entries."})
                return
            shutil.copy2(str(inp), str(out_p))
            ok_cap, err_cap = _apply_captions_pipe(ffmpeg_exe, inp, out_p, entries, style=str(spec.get("style") or "subtitle"))
            if not ok_cap:
                emit({"type": "result", "ok": False, "error": f"Caption burn-in failed: {err_cap}"})
                return
            srt_out = args.export_srt or spec.get("exportSrtPath") or ""
            if srt_out:
                _write_srt(entries, srt_out)

        elif op == "audio":
            inp = Path(spec["input"]).resolve()
            pr = _parse_ffmpeg_probe(ffmpeg_exe, inp)
            music_path = spec.get("musicPath") or ""
            if not music_path and spec.get("music"):
                music_wav = tmp_dir / "music.wav"
                _synthesize_music_wav(music_wav, pr["durationSec"] or 4.0, mood=str(spec["music"]))
                music_path = str(music_wav)
            vo_path = spec.get("voiceoverPath") or ""
            if not vo_path and spec.get("voiceoverText"):
                vo_cand = _generate_offline_tts_wav(spec["voiceoverText"], tmp_dir / "vo.wav")
                if vo_cand:
                    vo_path = vo_cand
            _mix_audio_into_video(ffmpeg_exe, inp, out_p, music_path=music_path, vo_path=vo_path, music_vol=float(spec.get("musicVolume") or 0.35), duration_sec=pr["durationSec"] or 0.0)

        elif op in ("polish", "enhance"):
            inp = Path(spec["input"]).resolve()
            if not inp.exists():
                emit({"type": "result", "ok": False, "error": f"Input video not found: {inp}"})
                return
            pr = _parse_ffmpeg_probe(ffmpeg_exe, inp)
            orig_dur = float(pr.get("durationSec") or 0.0)
            start = float(spec.get("startSec") or 0.0)
            end = float(spec["endSec"]) if spec.get("endSec") is not None else None
            if start < 0 or (end is not None and end <= start):
                emit({"type": "result", "ok": False, "error": f"Invalid polish trim range: startSec={start}, endSec={end}."})
                return
            eff_dur = (end - start) if end is not None else max(0.5, orig_dur - start)
            preset = str(spec.get("preset") or "cinematic").lower()
            do_denoise = spec.get("denoise", True) is not False
            do_sharpen = spec.get("sharpen", True) is not False
            do_norm_audio = spec.get("normalizeAudio", True) is not False
            fade_in = max(0.0, min(2.0, float(spec.get("fadeInSec") if spec.get("fadeInSec") is not None else 0.0)))
            fade_out = max(0.0, min(2.0, float(spec.get("fadeOutSec") if spec.get("fadeOutSec") is not None else 0.0)))

            v_filters = []
            if spec.get("aspect"):
                tw, th = _resolve_dimensions(spec)
                v_filters.append(f"scale={tw}:{th}:force_original_aspect_ratio=decrease,pad={tw}:{th}:(ow-iw)/2:(oh-ih)/2:black")
            if do_denoise:
                v_filters.append("hqdn3d=1.2:1.2:3.5:3.5")
            preset_grades = {
                "cinematic": "eq=contrast=1.08:brightness=0.015:saturation=1.12,colorbalance=rs=0.03:bs=-0.02,vignette=PI/6",
                "clean-editorial": "eq=contrast=1.05:brightness=0.01:saturation=1.06",
                "warm": "eq=contrast=1.06:saturation=1.14,colorbalance=rs=0.07:gs=0.02:bs=-0.07",
                "vivid": "eq=contrast=1.08:saturation=1.28",
                "noir": "hue=s=0,eq=contrast=1.26:brightness=-0.02,vignette=PI/4.5",
            }
            v_filters.append(preset_grades.get(preset, preset_grades["cinematic"]))
            lut_path = str(spec.get("lutPath") or spec.get("lut") or "").strip()
            if lut_path and Path(lut_path).exists():
                v_filters.append(f"lut3d=file='{_ffmpeg_escape_filter_path(lut_path)}'")
            if do_sharpen:
                v_filters.append("unsharp=5:5:0.75:5:5:0.0")
            if fade_in > 0.01:
                v_filters.append(f"fade=t=in:st=0:d={fade_in:.2f}")
            if fade_out > 0.01 and eff_dur > fade_out + 0.5:
                v_filters.append(f"fade=t=out:st={max(0.1, eff_dur - fade_out):.2f}:d={fade_out:.2f}")
            v_filters.append("format=yuv420p")

            # Optional title / lower-third text badge drawn with Pillow? Keep single fast FFmpeg pass via safe drawtext
            raw_title = str(spec.get("title") or spec.get("lowerThird") or "").strip()
            if raw_title:
                safe_title = raw_title.replace("\\", "").replace(":", "\\:").replace("'", "").replace("%", "")
                font_file = Path(os.environ.get("WINDIR", "C:\\Windows")) / "Fonts" / "segoeuib.ttf"
                if font_file.exists():
                    ff_font = str(font_file).replace("\\", "/").replace(":", "\\:")
                    v_filters.append(
                        f"drawtext=fontfile='{ff_font}':text='{safe_title}':fontcolor=white:fontsize=h*0.042:"
                        f"box=1:boxcolor=black@0.58:boxborderw=14:x=(w-text_w)/2:y=h*0.84:enable='between(t,0.3,{min(eff_dur, 4.2):.2f})'"
                    )

            cmd = [ffmpeg_exe, "-y"]
            if start > 0:
                cmd += ["-ss", f"{start:.3f}"]
            cmd += ["-i", str(inp)]
            if end is not None:
                cmd += ["-t", f"{(end - start):.3f}"]

            music_path = str(spec.get("musicPath") or "").strip()
            has_ext_music = bool(music_path and Path(music_path).exists())
            if has_ext_music:
                cmd += ["-stream_loop", "-1", "-i", str(Path(music_path).resolve())]

            progress("polish", 35, f"Polishing video ({preset}, encoder={used_enc})...")
            if has_ext_music and pr.get("hasAudio"):
                mv = max(0.05, min(0.6, float(spec.get("musicVolume") or 0.14)))
                a_voice = "highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11" if do_norm_audio else "anull"
                fc = (
                    f"[0:v]{','.join(v_filters)}[vout];"
                    f"[0:a]{a_voice}[va];"
                    f"[1:a]volume={mv:.2f},afade=t=in:st=0:d=0.6,afade=t=out:st={max(0.1, eff_dur - 0.8):.2f}:d=0.8[ma];"
                    f"[va][ma]amix=inputs=2:duration=first:dropout_transition=2[aout]"
                )
                cmd += ["-filter_complex", fc, "-map", "[vout]", "-map", "[aout]"] + enc_args + ["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(out_p)]
            elif has_ext_music and not pr.get("hasAudio"):
                mv = max(0.08, min(0.8, float(spec.get("musicVolume") or 0.32)))
                fc = f"[0:v]{','.join(v_filters)}[vout];[1:a]volume={mv:.2f},atrim=0:{eff_dur:.3f},afade=t=in:st=0:d=0.6,afade=t=out:st={max(0.1, eff_dur - 0.8):.2f}:d=0.8[aout]"
                cmd += ["-filter_complex", fc, "-map", "[vout]", "-map", "[aout]"] + enc_args + ["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(out_p)]
            else:
                cmd += ["-vf", ",".join(v_filters)] + enc_args
                if pr.get("hasAudio"):
                    if do_norm_audio:
                        af_chain = "highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11"
                        if fade_in > 0.01:
                            af_chain += f",afade=t=in:st=0:d={fade_in:.2f}"
                        if fade_out > 0.01 and eff_dur > fade_out + 0.5:
                            af_chain += f",afade=t=out:st={max(0.1, eff_dur - fade_out):.2f}:d={fade_out:.2f}"
                        cmd += ["-af", af_chain, "-c:a", "aac", "-b:a", "192k"]
                    else:
                        cmd += ["-c:a", "copy"]
                cmd += ["-movflags", "+faststart", str(out_p)]

            # NVENC with automatic, robust libx264 CPU fallback (exact encoder-block swap)
            r = _run_ffmpeg_enc(cmd, enc_args, used_enc)
            if r.returncode != 0:
                emit({"type": "result", "ok": False, "error": r.stderr[-500:]})
                return

        elif op in ("export-gif", "gif"):
            inp = Path(spec["input"]).resolve()
            ok_g = _export_gif_ffmpeg(ffmpeg_exe, inp, out_p, width=int(spec.get("width") or 480), fps=int(spec.get("fps") or 12))
            if not ok_g:
                emit({"type": "result", "ok": False, "error": "GIF export failed."})
                return
            emit({"type": "result", "ok": True, "operation": op, "outputPath": str(out_p), "sizeBytes": out_p.stat().st_size})
            return

        else:
            emit({"type": "result", "ok": False, "error": f"Unsupported edit operation: {op}"})
            return

        probe = _probe_video_file(out_p, contact_sheet_path=args.contact_sheet or spec.get("contactSheetPath") or "", frames_count=6)
        emit({
            "type": "result",
            "ok": bool(probe.get("ok") and not probe.get("isBlank")),
            "operation": op,
            "outputPath": str(out_p),
            "probe": probe,
        })
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def _cmd_probe(args):
    res = _probe_video_file(
        args.input,
        contact_sheet_path=args.contact_sheet or "",
        frames_count=int(args.frames or 6),
        inline_sheet=bool(args.inline_contact_sheet),
    )
    emit({"type": "result", **res})


def main():
    parser = argparse.ArgumentParser(description="Gravity Studio Local Video Engine")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("health")

    p_pr = sub.add_parser("probe")
    p_pr.add_argument("--input", required=True)
    p_pr.add_argument("--contact-sheet", default="")
    p_pr.add_argument("--frames", type=int, default=6)
    p_pr.add_argument("--inline-contact-sheet", action="store_true")

    p_cr = sub.add_parser("create")
    p_cr.add_argument("--spec", required=True)
    p_cr.add_argument("--output", required=True)
    p_cr.add_argument("--contact-sheet", default="")
    p_cr.add_argument("--export-gif", default="")

    p_ed = sub.add_parser("edit")
    p_ed.add_argument("--spec", required=True)
    p_ed.add_argument("--output", required=True)
    p_ed.add_argument("--contact-sheet", default="")
    p_ed.add_argument("--export-srt", default="")

    args = parser.parse_args()
    handlers = {
        "health": _cmd_health,
        "probe": _cmd_probe,
        "create": _cmd_create,
        "edit": _cmd_edit,
    }
    try:
        handlers[args.cmd](args)
    except Exception as exc:
        emit({
            "type": "result",
            "ok": False,
            "error": str(exc),
            "trace": traceback.format_exc()[-1200:],
        })
        sys.exit(1)


if __name__ == "__main__":
    main()
