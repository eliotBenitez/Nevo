use std::io::ErrorKind;

use opus_codec::{Channels, Decoder, SampleRate};
use symphonia::core::codecs::CodecParameters;
use symphonia::core::errors::Error as AudioError;
use symphonia::core::formats::FormatReader;

const WHISPER_SAMPLE_RATE: usize = 16_000;
const OPUS_GRANULE_PER_16K_SAMPLE: usize = 3; // 48_000 / 16_000
const MAX_OPUS_FRAME_SAMPLES_16K: usize = 1920; // 120 ms at 16 kHz

pub(super) fn decode_opus_track(
    format: &mut dyn FormatReader,
    track_id: u32,
    codec_params: &CodecParameters,
    max_seconds: usize,
) -> Result<Vec<f32>, String> {
    let extra = codec_params.extra_data.as_deref();
    if let Some(head) = extra.filter(|d| d.len() >= 19 && &d[..8] == b"OpusHead") {
        // RFC 7845 channel mapping family 0 is mono/stereo; multistream families
        // require a multistream decoder and are not supported here.
        if head[18] != 0 {
            return Err("audio_unsupported".to_string());
        }
    }

    let channel_count = codec_params
        .channels
        .map(|c| c.count())
        .or_else(|| {
            extra
                .filter(|d| d.len() >= 19 && &d[..8] == b"OpusHead")
                .map(|d| usize::from(d[9]))
        })
        .ok_or_else(|| "audio_unsupported".to_string())?;

    let channels = match channel_count {
        1 => Channels::Mono,
        2 => Channels::Stereo,
        _ => return Err("audio_unsupported".to_string()),
    };

    // Prefer RFC 7845 `OpusHead` `pre_skip` over `codec_params.delay`: Symphonia's
    // OggReader overwrites `delay` with its own page-level `start_delay` offset
    // (`page_dur - absgp`) and adds that same offset to `packet.ts()`.
    let pre_skip = extra
        .filter(|d| d.len() >= 12 && &d[..8] == b"OpusHead")
        .map(|d| u32::from(u16::from_le_bytes([d[10], d[11]])))
        .or(codec_params.delay)
        .unwrap_or(0);
    let symphonia_delay = codec_params.delay.unwrap_or(0);

    let mut decoder =
        Decoder::new(SampleRate::Hz16000, channels).map_err(|_| "audio_unsupported".to_string())?;
    let mut decode_buf = vec![0.0f32; MAX_OPUS_FRAME_SAMPLES_16K * channel_count];
    let pre_skip_16k = (pre_skip as usize) / OPUS_GRANULE_PER_16K_SAMPLE;
    let max_samples = max_seconds
        .saturating_mul(WHISPER_SAMPLE_RATE)
        .saturating_add(pre_skip_16k);

    let mut pcm = Vec::new();
    let mut last_end_48k: Option<u64> = None;

    loop {
        let packet = match format.next_packet() {
            Ok(packet) => packet,
            Err(AudioError::IoError(error)) if error.kind() == ErrorKind::UnexpectedEof => break,
            Err(_) => return Err("audio_decode_failed".to_string()),
        };
        if packet.track_id() != track_id {
            continue;
        }
        let decoded_frames = match decoder.decode_float(packet.buf(), &mut decode_buf, false) {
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
        if packet.dur() > 0 {
            last_end_48k = Some(packet.ts().saturating_add(packet.dur()));
        }
    }

    if pre_skip_16k > 0 {
        let drop_len = pre_skip_16k.min(pcm.len());
        pcm.drain(..drop_len);
    }

    if let Some(end_48k) = last_end_48k {
        let actual_end_48k = end_48k.saturating_sub(u64::from(symphonia_delay));
        if actual_end_48k <= u64::from(pre_skip) {
            pcm.clear();
        } else {
            let expected_len = ((actual_end_48k - u64::from(pre_skip))
                / OPUS_GRANULE_PER_16K_SAMPLE as u64) as usize;
            if expected_len < pcm.len() {
                pcm.truncate(expected_len);
            }
        }
    }

    if pcm.is_empty() {
        return Err("audio_decode_failed".to_string());
    }
    Ok(pcm)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::transcription::decode::decode_audio;
    use crate::commands::voice_recording::opus_writer::OggOpusWriter;
    use ogg::{PacketWriteEndInfo, PacketWriter};
    use opus_codec::{Application, Encoder};
    use std::f32::consts::TAU;
    use std::fs::File;
    use std::io::{BufWriter, Write};
    use symphonia::core::audio::Channels as SymphoniaChannels;
    use symphonia::core::codecs::CODEC_TYPE_OPUS;
    use symphonia::core::formats::FormatOptions;
    use symphonia::core::io::MediaSourceStream;
    use symphonia::core::meta::MetadataOptions;
    use symphonia::core::probe::Hint;

    fn scratch_ogg(label: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("nevo-opus-dec-{}-{}", label, uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("sample.ogg")
    }

    fn probe_ogg(path: &std::path::Path) -> (Box<dyn FormatReader>, u32, CodecParameters) {
        let file = File::open(path).unwrap();
        let mut hint = Hint::new();
        hint.with_extension("ogg");
        let source = MediaSourceStream::new(Box::new(file), Default::default());
        let format = symphonia::default::get_probe()
            .format(
                &hint,
                source,
                &FormatOptions::default(),
                &MetadataOptions::default(),
            )
            .unwrap()
            .format;
        let (track_id, params) = {
            let track = format.tracks().first().unwrap();
            (track.id, track.codec_params.clone())
        };
        (format, track_id, params)
    }

    #[test]
    fn rejects_empty_ogg_opus_recording() {
        let path = scratch_ogg("empty");
        let writer = OggOpusWriter::create(&path, 16_000).unwrap();
        writer.finalize().unwrap();
        assert_eq!(decode_audio(&path), Err("audio_decode_failed".to_string()));
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn rejects_unsupported_channel_mapping_family() {
        let path = scratch_ogg("mapping");
        let writer = OggOpusWriter::create(&path, 16_000).unwrap();
        writer.finalize().unwrap();

        let (mut format, track_id, mut params) = probe_ogg(&path);
        let mut head = params.extra_data.as_deref().unwrap().to_vec();
        head[18] = 1;
        params.with_extra_data(head.into_boxed_slice());

        assert_eq!(
            decode_opus_track(format.as_mut(), track_id, &params, 60),
            Err("audio_unsupported".to_string())
        );
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn rejects_unsupported_channel_count() {
        let path = scratch_ogg("channels");
        let writer = OggOpusWriter::create(&path, 16_000).unwrap();
        writer.finalize().unwrap();

        let (mut format, track_id, mut params) = probe_ogg(&path);
        params.for_codec(CODEC_TYPE_OPUS).with_channels(
            SymphoniaChannels::FRONT_LEFT
                | SymphoniaChannels::FRONT_CENTRE
                | SymphoniaChannels::FRONT_RIGHT,
        );

        assert_eq!(
            decode_opus_track(format.as_mut(), track_id, &params, 60),
            Err("audio_unsupported".to_string())
        );
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn enforces_max_audio_seconds_limit() {
        let path = scratch_ogg("too_long");
        let mut writer = OggOpusWriter::create(&path, 16_000).unwrap();
        writer.write_samples(&vec![1_000i16; 32_000]).unwrap();
        writer.finalize().unwrap();

        let (mut format, track_id, params) = probe_ogg(&path);
        assert_eq!(
            decode_opus_track(format.as_mut(), track_id, &params, 1),
            Err("audio_too_long".to_string())
        );
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn downmixes_stereo_ogg_opus_to_mono() {
        let path = scratch_ogg("stereo");
        let mut encoder =
            Encoder::new(SampleRate::Hz16000, Channels::Stereo, Application::Voip).unwrap();
        let pre_skip = (encoder.lookahead().unwrap().max(0) as u16) * 3;
        let mut pw = PacketWriter::new(BufWriter::new(File::create(&path).unwrap()));
        let serial = 42u32;

        let mut head = Vec::with_capacity(19);
        head.extend_from_slice(b"OpusHead");
        head.push(1);
        head.push(2); // stereo
        head.extend_from_slice(&pre_skip.to_le_bytes());
        head.extend_from_slice(&16_000u32.to_le_bytes());
        head.extend_from_slice(&0i16.to_le_bytes());
        head.push(0);
        pw.write_packet(head, serial, PacketWriteEndInfo::EndPage, 0)
            .unwrap();

        let mut tags = Vec::new();
        tags.extend_from_slice(b"OpusTags");
        tags.extend_from_slice(&4u32.to_le_bytes());
        tags.extend_from_slice(b"nevo");
        tags.extend_from_slice(&0u32.to_le_bytes());
        pw.write_packet(tags, serial, PacketWriteEndInfo::EndPage, 0)
            .unwrap();

        let frame_samples = 320; // 20 ms at 16 kHz
        let total_frames = 50usize; // 1 second
        let mut pkt_buf = vec![0u8; 4000];
        for frame_idx in 0..=total_frames {
            let mut stereo = Vec::with_capacity(frame_samples * 2);
            for s in 0..frame_samples {
                let idx = frame_idx * frame_samples + s;
                let sample = if frame_idx < total_frames {
                    ((TAU * 220.0 * (idx as f32 / 16_000.0)).sin() * 12_000.0) as i16
                } else {
                    0
                };
                stereo.push(sample);
                stereo.push(0);
            }
            let len = encoder.encode(&stereo, &mut pkt_buf).unwrap();
            let is_last = frame_idx == total_frames;
            let absgp = if is_last {
                u64::from(pre_skip) + 48_000
            } else {
                (frame_idx as u64 + 1) * 960
            };
            let end_info = if is_last {
                PacketWriteEndInfo::EndStream
            } else {
                PacketWriteEndInfo::NormalPacket
            };
            pw.write_packet(pkt_buf[..len].to_vec(), serial, end_info, absgp)
                .unwrap();
        }
        pw.into_inner().flush().unwrap();

        let pcm = decode_audio(&path).unwrap();
        assert!(
            pcm.len().abs_diff(16_000) <= 320,
            "unexpected decoded length: {}",
            pcm.len()
        );
        let rms = (pcm.iter().map(|s| s * s).sum::<f32>() / pcm.len() as f32).sqrt();
        assert!(
            rms > 0.03,
            "expected audible downmixed energy, got rms={rms}"
        );
        std::fs::remove_file(path).ok();
    }
}
