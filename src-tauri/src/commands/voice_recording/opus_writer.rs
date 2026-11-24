//! Streaming mono PCM -> RFC 7845 Ogg/Opus writer for desktop voice capture.

use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::Path;

use ogg::{PacketWriteEndInfo, PacketWriter};
use opus_codec::{Application, Bitrate, Channels, Encoder, SampleRate};

const OPUS_SPEECH_BITRATE_BPS: i32 = 24_000;
const OPUS_GRANULE_RATE: u32 = 48_000;
const OPUS_FRAME_MS: u32 = 20;
const OPUS_GRANULE_STEP: u64 = (OPUS_GRANULE_RATE / 1000 * OPUS_FRAME_MS) as u64;
pub(crate) const OPUS_SUPPORTED_RATES: [u32; 5] = [16_000, 48_000, 24_000, 12_000, 8_000];
const FALLBACK_ENCODER_RATE: u32 = 16_000;
const DEFAULT_PRE_SKIP_48K: u16 = 312;
const MAX_OPUS_PACKET_BYTES: usize = 4000;

fn is_opus_rate(rate: u32) -> bool {
    OPUS_SUPPORTED_RATES.contains(&rate)
}

fn opus_sample_rate(rate: u32) -> Option<SampleRate> {
    match rate {
        8_000 => Some(SampleRate::Hz8000),
        12_000 => Some(SampleRate::Hz12000),
        16_000 => Some(SampleRate::Hz16000),
        24_000 => Some(SampleRate::Hz24000),
        48_000 => Some(SampleRate::Hz48000),
        _ => None,
    }
}

/// Linear resampler used only when the capture device cannot run at an
/// Opus-native sample rate (e.g. 44,100 Hz or 96,000 Hz).
struct PcmResampler {
    input_rate: u32,
    target_rate: u32,
    input_frames: u64,
    next_sample: u64,
    previous: i16,
}

impl PcmResampler {
    fn new(input_rate: u32, target_rate: u32) -> Self {
        Self {
            input_rate,
            target_rate,
            input_frames: 0,
            next_sample: 0,
            previous: 0,
        }
    }

    fn push(&mut self, sample: i16, out: &mut Vec<i16>) {
        let frame_position = self.input_frames * u64::from(self.target_rate);
        while self.next_sample * u64::from(self.input_rate) <= frame_position {
            let position = self.next_sample * u64::from(self.input_rate);
            let rem = (position % u64::from(self.target_rate)) as i32;
            let output = if self.input_frames == 0 || rem == 0 {
                sample
            } else {
                let prev = i32::from(self.previous);
                let curr = i32::from(sample);
                let interp = prev + ((curr - prev) * rem) / self.target_rate as i32;
                interp.clamp(i32::from(i16::MIN), i32::from(i16::MAX)) as i16
            };
            out.push(output);
            self.next_sample += 1;
        }
        self.previous = sample;
        self.input_frames += 1;
    }

    fn finish(&mut self, out: &mut Vec<i16>) {
        let target_len =
            self.input_frames * u64::from(self.target_rate) / u64::from(self.input_rate);
        while self.next_sample < target_len {
            out.push(self.previous);
            self.next_sample += 1;
        }
    }
}

fn build_opus_head(channels: u8, pre_skip: u16, input_sample_rate: u32) -> Vec<u8> {
    let mut head = Vec::with_capacity(19);
    head.extend_from_slice(b"OpusHead");
    head.push(1); // RFC 7845 version
    head.push(channels);
    head.extend_from_slice(&pre_skip.to_le_bytes());
    head.extend_from_slice(&input_sample_rate.to_le_bytes());
    head.extend_from_slice(&0i16.to_le_bytes()); // output gain
    head.push(0); // channel mapping family 0
    head
}

fn build_opus_tags(vendor: &str) -> Vec<u8> {
    let vendor_bytes = vendor.as_bytes();
    let mut tags = Vec::with_capacity(16 + vendor_bytes.len());
    tags.extend_from_slice(b"OpusTags");
    tags.extend_from_slice(&(vendor_bytes.len() as u32).to_le_bytes());
    tags.extend_from_slice(vendor_bytes);
    tags.extend_from_slice(&0u32.to_le_bytes()); // user comment list length
    tags
}

pub struct OggOpusWriter {
    packet_writer: PacketWriter<'static, BufWriter<File>>,
    encoder: Encoder,
    serial: u32,
    encoder_rate: u32,
    frame_samples: usize,
    pre_skip: u16,
    total_encoder_samples: u64,
    encoded_granule: u64,
    pending: Vec<i16>,
    packet_buf: Vec<u8>,
    resampler: Option<PcmResampler>,
}

impl OggOpusWriter {
    pub fn create(path: &Path, input_sample_rate: u32) -> Result<Self, String> {
        if input_sample_rate == 0 {
            return Err("sample rate must be positive".to_string());
        }

        let encoder_rate = if is_opus_rate(input_sample_rate) {
            input_sample_rate
        } else {
            FALLBACK_ENCODER_RATE
        };
        let opus_rate = opus_sample_rate(encoder_rate)
            .ok_or_else(|| format!("unsupported Opus sample rate: {encoder_rate}"))?;
        let resampler = (encoder_rate != input_sample_rate)
            .then(|| PcmResampler::new(input_sample_rate, encoder_rate));

        let mut encoder = Encoder::new(opus_rate, Channels::Mono, Application::Voip)
            .map_err(|e| format!("opus encoder init failed: {e}"))?;
        encoder
            .set_bitrate(Bitrate::Custom(OPUS_SPEECH_BITRATE_BPS))
            .map_err(|e| format!("opus set_bitrate failed: {e}"))?;
        encoder
            .set_vbr(true)
            .map_err(|e| format!("opus set_vbr failed: {e}"))?;

        let granule_scale = OPUS_GRANULE_RATE / encoder_rate;
        let pre_skip = encoder
            .lookahead()
            .ok()
            .and_then(|samples| u16::try_from(samples.max(0) as u32 * granule_scale).ok())
            .unwrap_or(DEFAULT_PRE_SKIP_48K);

        let file = File::create(path).map_err(|e| e.to_string())?;
        let mut packet_writer = PacketWriter::new(BufWriter::new(file));

        let raw_serial = uuid::Uuid::new_v4().as_u128() as u32;
        let serial = if raw_serial == 0 { 1 } else { raw_serial };

        let head = build_opus_head(1, pre_skip, input_sample_rate);
        packet_writer
            .write_packet(head, serial, PacketWriteEndInfo::EndPage, 0)
            .map_err(|e| format!("ogg write OpusHead failed: {e}"))?;

        let tags = build_opus_tags("nevo");
        packet_writer
            .write_packet(tags, serial, PacketWriteEndInfo::EndPage, 0)
            .map_err(|e| format!("ogg write OpusTags failed: {e}"))?;

        let frame_samples = (encoder_rate / 1000 * OPUS_FRAME_MS) as usize;
        Ok(Self {
            packet_writer,
            encoder,
            serial,
            encoder_rate,
            frame_samples,
            pre_skip,
            total_encoder_samples: 0,
            encoded_granule: 0,
            pending: Vec::with_capacity(frame_samples * 2),
            packet_buf: vec![0u8; MAX_OPUS_PACKET_BYTES],
            resampler,
        })
    }

    pub fn write_samples(&mut self, samples: &[i16]) -> Result<(), String> {
        let before = self.pending.len();
        if let Some(resampler) = self.resampler.as_mut() {
            for &sample in samples {
                resampler.push(sample, &mut self.pending);
            }
        } else {
            self.pending.extend_from_slice(samples);
        }
        self.total_encoder_samples += (self.pending.len() - before) as u64;

        let mut offset = 0usize;
        while self.pending.len() - offset >= self.frame_samples {
            let frame = &self.pending[offset..offset + self.frame_samples];
            let encoded_len = self
                .encoder
                .encode(frame, &mut self.packet_buf)
                .map_err(|e| format!("opus encode failed: {e}"))?;
            self.encoded_granule += OPUS_GRANULE_STEP;
            self.packet_writer
                .write_packet(
                    self.packet_buf[..encoded_len].to_vec(),
                    self.serial,
                    PacketWriteEndInfo::NormalPacket,
                    self.encoded_granule,
                )
                .map_err(|e| format!("ogg write packet failed: {e}"))?;
            offset += self.frame_samples;
        }
        if offset > 0 {
            self.pending.drain(..offset);
        }
        Ok(())
    }

    pub fn finalize(mut self) -> Result<(), String> {
        if let Some(resampler) = self.resampler.as_mut() {
            let before = self.pending.len();
            resampler.finish(&mut self.pending);
            self.total_encoder_samples += (self.pending.len() - before) as u64;
        }

        let granule_scale = u64::from(OPUS_GRANULE_RATE / self.encoder_rate);
        let final_absgp = u64::from(self.pre_skip) + self.total_encoder_samples * granule_scale;

        let start_granule = self.encoded_granule;
        let mut tail_packets: Vec<Vec<u8>> = Vec::new();
        let mut frame_buf = vec![0i16; self.frame_samples];

        loop {
            frame_buf.fill(0);
            let take = self.pending.len().min(self.frame_samples);
            if take > 0 {
                frame_buf[..take].copy_from_slice(&self.pending[..take]);
                self.pending.drain(..take);
            }
            let encoded_len = self
                .encoder
                .encode(&frame_buf, &mut self.packet_buf)
                .map_err(|e| format!("opus encode tail failed: {e}"))?;
            tail_packets.push(self.packet_buf[..encoded_len].to_vec());
            self.encoded_granule += OPUS_GRANULE_STEP;

            if self.pending.is_empty() && self.encoded_granule >= final_absgp {
                break;
            }
        }

        let count = tail_packets.len();
        for (idx, packet) in tail_packets.into_iter().enumerate() {
            let is_last = idx + 1 == count;
            let end_info = if is_last {
                PacketWriteEndInfo::EndStream
            } else {
                PacketWriteEndInfo::NormalPacket
            };
            let absgp = if is_last {
                final_absgp
            } else {
                start_granule + (idx as u64 + 1) * OPUS_GRANULE_STEP
            };
            self.packet_writer
                .write_packet(packet, self.serial, end_info, absgp)
                .map_err(|e| format!("ogg write tail packet failed: {e}"))?;
        }

        let mut writer = self.packet_writer.into_inner();
        writer.flush().map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ogg::PacketReader;
    use std::f32::consts::TAU;

    fn scratch_ogg(label: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("nevo-opus-{}-{}", label, uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("recording.ogg")
    }

    #[test]
    fn rejects_zero_sample_rate() {
        let path = scratch_ogg("zero_rate");
        assert!(OggOpusWriter::create(&path, 0).is_err());
    }

    #[test]
    fn writes_valid_rfc7845_headers_and_eos() {
        let path = scratch_ogg("headers");
        let mut writer = OggOpusWriter::create(&path, 16_000).unwrap();
        let samples = vec![1_000i16; 16_000];
        writer.write_samples(&samples).unwrap();
        writer.finalize().unwrap();

        let mut reader = PacketReader::new(File::open(&path).unwrap());
        let head = reader.read_packet().unwrap().unwrap();
        assert!(head.data.len() >= 19);
        assert_eq!(&head.data[..8], b"OpusHead");
        assert_eq!(head.data[8], 1); // version
        assert_eq!(head.data[9], 1); // mono
        let pre_skip = u16::from_le_bytes([head.data[10], head.data[11]]);
        assert!(pre_skip > 0);
        let rate = u32::from_le_bytes([head.data[12], head.data[13], head.data[14], head.data[15]]);
        assert_eq!(rate, 16_000);

        let tags = reader.read_packet().unwrap().unwrap();
        assert!(tags.data.starts_with(b"OpusTags"));

        let mut audio_packets = 0usize;
        let mut last_eos = false;
        let mut last_absgp = 0u64;
        while let Some(pkt) = reader.read_packet().unwrap() {
            audio_packets += 1;
            last_eos = pkt.last_in_stream();
            last_absgp = pkt.absgp_page();
        }
        assert!(audio_packets >= 50);
        assert!(last_eos);
        assert_eq!(last_absgp, u64::from(pre_skip) + 48_000);
    }

    #[test]
    fn encodes_native_48khz_without_resampling() {
        let path = scratch_ogg("48k");
        let mut writer = OggOpusWriter::create(&path, 48_000).unwrap();
        let samples = vec![500i16; 48_000];
        writer.write_samples(&samples).unwrap();
        writer.finalize().unwrap();

        let mut reader = PacketReader::new(File::open(&path).unwrap());
        let head = reader.read_packet().unwrap().unwrap();
        let pre_skip = u16::from_le_bytes([head.data[10], head.data[11]]);
        let input_rate =
            u32::from_le_bytes([head.data[12], head.data[13], head.data[14], head.data[15]]);
        assert_eq!(input_rate, 48_000);
        let _tags = reader.read_packet().unwrap().unwrap();
        let mut last_absgp = 0u64;
        while let Some(pkt) = reader.read_packet().unwrap() {
            last_absgp = pkt.absgp_page();
        }
        assert_eq!(last_absgp, u64::from(pre_skip) + 48_000);
    }

    #[test]
    fn compresses_speech_significantly_smaller_than_pcm() {
        let path = scratch_ogg("ratio");
        let mut writer = OggOpusWriter::create(&path, 16_000).unwrap();
        let mut samples = Vec::with_capacity(32_000);
        for i in 0..32_000 {
            let t = i as f32 / 16_000.0;
            let signal = (TAU * 220.0 * t).sin() * 0.5 + (TAU * 440.0 * t).sin() * 0.25;
            samples.push((signal * 16_000.0) as i16);
        }
        writer.write_samples(&samples).unwrap();
        writer.finalize().unwrap();

        let bytes = std::fs::metadata(&path).unwrap().len();
        let raw_pcm_bytes = 32_000 * 2;
        assert!(
            bytes * 6 < raw_pcm_bytes,
            "expected >6x compression, got {} bytes vs {} PCM bytes",
            bytes,
            raw_pcm_bytes
        );
    }

    #[test]
    fn resamples_non_opus_sample_rate_44100_cleanly() {
        let path = scratch_ogg("resample44100");
        let mut writer = OggOpusWriter::create(&path, 44_100).unwrap();
        let samples: Vec<i16> = (0..44_100)
            .map(|i| ((TAU * 300.0 * (i as f32 / 44_100.0)).sin() * 12_000.0) as i16)
            .collect();
        writer.write_samples(&samples).unwrap();
        writer.finalize().unwrap();

        let mut reader = PacketReader::new(File::open(&path).unwrap());
        let head = reader.read_packet().unwrap().unwrap();
        let pre_skip = u16::from_le_bytes([head.data[10], head.data[11]]);
        let input_rate =
            u32::from_le_bytes([head.data[12], head.data[13], head.data[14], head.data[15]]);
        assert_eq!(input_rate, 44_100);
        let _tags = reader.read_packet().unwrap().unwrap();
        let mut last_absgp = 0u64;
        while let Some(pkt) = reader.read_packet().unwrap() {
            last_absgp = pkt.absgp_page();
        }
        let expected = u64::from(pre_skip) + 48_000;
        assert!(
            last_absgp.abs_diff(expected) <= 960,
            "absgp={last_absgp}, expected≈{expected}"
        );
    }

    #[test]
    fn handles_empty_recording_cleanly() {
        let path = scratch_ogg("empty");
        let writer = OggOpusWriter::create(&path, 16_000).unwrap();
        writer.finalize().unwrap();

        let mut reader = PacketReader::new(File::open(&path).unwrap());
        assert!(reader
            .read_packet()
            .unwrap()
            .unwrap()
            .data
            .starts_with(b"OpusHead"));
        assert!(reader
            .read_packet()
            .unwrap()
            .unwrap()
            .data
            .starts_with(b"OpusTags"));
        let last = reader.read_packet().unwrap().unwrap();
        assert!(last.last_in_stream());
        assert!(reader.read_packet().unwrap().is_none());
    }
}
