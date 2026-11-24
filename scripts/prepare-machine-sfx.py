import argparse
import array
import hashlib
import json
import math
import subprocess
import wave
from pathlib import Path

SAMPLE_RATE = 44100
PEAK_DB = -12

parser = argparse.ArgumentParser(description='Prepare private machine samples using ffmpeg.')
parser.add_argument('--spin', type=Path, required=True)
parser.add_argument('--coin', type=Path, required=True)
parser.add_argument('--out', type=Path, default=Path('.local/audio-sfx-281'))
args = parser.parse_args()
args.out.mkdir(parents=True, exist_ok=True)
manifest = []
for name, source, start, end, fade_in, fade_out in [
    ('spin-tick', args.spin, 1.007, 1.047, 2, 8),
    ('coin', args.coin, 0.314, 0.494, 5, 25),
]:
    raw = subprocess.check_output([
        'ffmpeg', '-v', 'error', '-i', str(source),
        '-f', 'f32le', '-ac', '1', '-ar', str(SAMPLE_RATE), '-',
    ])
    samples = list(array.array('f', raw))[round(start * SAMPLE_RATE):round(end * SAMPLE_RATE)]
    fade_in_frames = round(fade_in * SAMPLE_RATE / 1000)
    fade_out_frames = round(fade_out * SAMPLE_RATE / 1000)
    if len(samples) != round(end * SAMPLE_RATE) - round(start * SAMPLE_RATE):
        raise ValueError(f'{name}: input is too short for the requested excerpt')
    for i in range(fade_in_frames):
        samples[i] *= i / (fade_in_frames - 1)
    for i in range(fade_out_frames):
        samples[i - fade_out_frames] *= 1 - i / (fade_out_frames - 1)
    scale = 10 ** (PEAK_DB / 20) / max(abs(value) for value in samples)
    pcm = array.array('h', [round(value * scale * 32767) for value in samples])
    output = args.out / (name + '.wav')
    with wave.open(str(output), 'wb') as wav:
        wav.setparams((1, 2, SAMPLE_RATE, 0, 'NONE', 'not compressed'))
        wav.writeframes(pcm.tobytes())
    rms = math.sqrt(sum((value / 32768) ** 2 for value in pcm) / len(pcm))
    manifest.append({
        'name': name, 'source': source.name, 'sourceSha256': hashlib.sha256(source.read_bytes()).hexdigest(),
        'start': start, 'end': end, 'loopCrossfadeMs': 0, 'fadeInMs': fade_in, 'fadeOutMs': fade_out,
        'duration': len(samples) / SAMPLE_RATE, 'sampleRate': SAMPLE_RATE, 'channels': 1,
        'peakDbFS': PEAK_DB, 'rmsDbFS': 20 * math.log10(rms),
        'sha256': hashlib.sha256(output.read_bytes()).hexdigest(), 'bytes': output.stat().st_size,
    })

summary = json.dumps(manifest, ensure_ascii=False, indent=2)
(args.out / 'manifest.json').write_text(summary + '\n', encoding='utf-8')
print(summary)
