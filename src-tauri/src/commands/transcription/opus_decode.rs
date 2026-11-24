use std::fs::File;
use std::io::BufReader;
use std::path::Path;

use ogg::PacketReader;
use opus_codec::{Channels, Decoder, SampleRate};

const WHISPER_SAMPLE_RATE: usize = 16_000;
const OPUS_GRANULE_PER_16K_SAMPLE: usize = 3; // 48_000 / 16_000
const MAX_OPUS_FRAME_SAMPLES_16K: usize = 1920; // 120 ms at 16 kHz

pub(super) fn decode_ogg_opus(path: &Path, max_seconds: usize) -> Result<Vec<f32>, String> {
    let file = File::open(path).map_err(|_| "audio_unavailable".to_string())?;
    let mut reader = PacketReader::new(BufReader::new(file));

    let head = reader
        .read_packet()
        .map_err(|_| "audio_decode_failed".to_string())?
        .ok_or_else(|| "audio_decode_failed".to_string())?;
    if head.data.len() < 19 || &head.data[..8] != b"OpusHead" {
        return Err("audio_unsupported".to_string());
    }
    let head_serial = head.stream_serial();
    let channels = match head.data[9] {
        1 => Channels::Mono,
        2 => Channels::Stereo,
        _ => return Err("audio_unsupported".to_string()),
    };
    let channel_count = channels.as_usize();
    let pre_skip = u16::from_le_bytes([head.data[10], head.data[11]]);

    let _tags = reader
        .read_packet()
        .map_err(|_| "audio_decode_failed".to_string())?
        .ok_or_else(|| "audio_decode_failed".to_string())?;

    let mut decoder =
        Decoder::new(SampleRate::Hz16000, channels).map_err(|_| "audio_unsupported".to_string())?;
    let mut decode_buf = vec![0.0f32; MAX_OPUS_FRAME_SAMPLES_16K * channel_count];
    let pre_skip_16k = usize::from(pre_skip) / OPUS_GRANULE_PER_16K_SAMPLE;
    let max_samples = max_seconds
        .saturating_mul(WHISPER_SAMPLE_RATE)
        .saturating_add(pre_skip_16k);

    let mut pcm = Vec::new();
    let mut last_absgp = 0u64;

    loop {
        let packet = match reader.read_packet() {
            Ok(Some(packet)) => packet,
            Ok(None) => break,
            Err(_) => return Err("audio_decode_failed".to_string()),
        };
        if packet.stream_serial() != head_serial {
            continue;
        }
        let decoded_frames = match decoder.decode_float(&packet.data, &mut decode_buf, false) {
            Ok(frames) => frames,
            // Skip damaged packets, matching Symphonia's behavior in `decode.rs`.
            Err(_) => continue,
        };
        if pcm.len().saturating_add(decoded_frames) > max_samples {
            return Err("audio_too_long".to_string());
        }
        if channel_count == 1 {
            pcm.extend_from_slice(&decode_buf[..decoded_frames]);
        } else {
            for frame in decode_buf[..decoded_frames * 2].chunks_exact(2) {
                pcm.push((frame[0] + frame[1]) * 0.5);
            }
        }
        last_absgp = packet.absgp_page();
    }

    if pre_skip_16k > 0 {
        let drop_len = pre_skip_16k.min(pcm.len());
        pcm.drain(..drop_len);
    }

    if last_absgp > u64::from(pre_skip) {
        let expected_len =
            ((last_absgp - u64::from(pre_skip)) / OPUS_GRANULE_PER_16K_SAMPLE as u64) as usize;
        if expected_len > 0 && expected_len < pcm.len() {
            pcm.truncate(expected_len);
        }
    }

    if pcm.is_empty() {
        return Err("audio_decode_failed".to_string());
    }
    Ok(pcm)
}
