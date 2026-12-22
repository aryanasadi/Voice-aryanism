import type { NoiseCancellationMode } from '../types';

export interface ProcessedAudioPipeline {
  rawStream: MediaStream;
  processedStream: MediaStream;
  stop: () => void;
  updateSettings: (opts: {
    noiseCancellation: NoiseCancellationMode;
    inputVolume: number;
    micSensitivity: number;
    muted: boolean;
  }) => void;
  getLevel: () => number;
}

export async function createProcessedAudioPipeline(options: {
  deviceId?: string;
  noiseCancellation: NoiseCancellationMode;
  echoCancellation: boolean;
  autoGainControl: boolean;
  inputVolume: number;
  micSensitivity: number;
  muted?: boolean;
}): Promise<ProcessedAudioPipeline> {
  const constraints: MediaStreamConstraints = {
    audio: {
      deviceId: options.deviceId && options.deviceId !== 'default' ? { exact: options.deviceId } : undefined,
      echoCancellation: options.noiseCancellation === 'off' ? false : options.echoCancellation,
      noiseSuppression: options.noiseCancellation !== 'off',
      autoGainControl: options.noiseCancellation === 'off' ? false : options.autoGainControl,
    },
    video: false,
  };

  const rawStream = await navigator.mediaDevices.getUserMedia(constraints);
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  const source = ctx.createMediaStreamSource(rawStream);

  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 85;
  highpass.Q.value = 0.7;

  const humNotch = ctx.createBiquadFilter();
  humNotch.type = 'notch';
  humNotch.frequency.value = 50;
  humNotch.Q.value = 6;

  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 3200;
  presence.Q.value = 1.2;
  presence.gain.value = 0;

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 18000;
  lowpass.Q.value = 0.7;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -24;
  compressor.knee.value = 24;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.005;
  compressor.release.value = 0.12;

  const gateGain = ctx.createGain();
  gateGain.gain.value = 1;

  const userGain = ctx.createGain();
  userGain.gain.value = options.muted ? 0 : Math.max(0, Math.min(1.5, options.inputVolume / 100));

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.72;

  const dest = ctx.createMediaStreamDestination();

  // Wire DSP chain
  source.connect(highpass);
  highpass.connect(humNotch);
  humNotch.connect(presence);
  presence.connect(lowpass);
  lowpass.connect(compressor);
  compressor.connect(analyser);
  analyser.connect(gateGain);
  gateGain.connect(userGain);
  userGain.connect(dest);

  let mode: NoiseCancellationMode = options.noiseCancellation;
  let sensitivity = options.micSensitivity;
  let isMuted = Boolean(options.muted);
  let targetGain = isMuted ? 0 : Math.max(0, Math.min(1.5, options.inputVolume / 100));
  let currentLevel = 0;
  const freqData = new Uint8Array(analyser.frequencyBinCount);

  function applyFilterProfile() {
    const now = ctx.currentTime;
    if (mode === 'off') {
      highpass.frequency.setTargetAtTime(20, now, 0.05);
      humNotch.Q.setTargetAtTime(0.01, now, 0.05);
      presence.gain.setTargetAtTime(0, now, 0.05);
      lowpass.frequency.setTargetAtTime(20000, now, 0.05);
      compressor.ratio.setTargetAtTime(1, now, 0.05);
    } else if (mode === 'standard') {
      highpass.frequency.setTargetAtTime(75, now, 0.05);
      humNotch.Q.setTargetAtTime(0.01, now, 0.05);
      presence.gain.setTargetAtTime(0, now, 0.05);
      lowpass.frequency.setTargetAtTime(14000, now, 0.05);
      compressor.ratio.setTargetAtTime(2, now, 0.05);
    } else if (mode === 'advanced') {
      highpass.frequency.setTargetAtTime(95, now, 0.05);
      humNotch.Q.setTargetAtTime(8, now, 0.05);
      presence.gain.setTargetAtTime(1.5, now, 0.05);
      lowpass.frequency.setTargetAtTime(7800, now, 0.05);
      compressor.ratio.setTargetAtTime(4.5, now, 0.05);
    } else {
      // studio (Premium)
      highpass.frequency.setTargetAtTime(105, now, 0.05);
      humNotch.Q.setTargetAtTime(10, now, 0.05);
      presence.gain.setTargetAtTime(2.8, now, 0.05);
      lowpass.frequency.setTargetAtTime(9500, now, 0.05);
      compressor.threshold.setTargetAtTime(-28, now, 0.05);
      compressor.ratio.setTargetAtTime(6, now, 0.05);
    }
  }

  applyFilterProfile();

  const meterInterval = window.setInterval(() => {
    analyser.getByteFrequencyData(freqData);
    // Focus on human speech band bins
    let sum = 0;
    const count = Math.min(48, freqData.length);
    for (let i = 1; i < count; i++) {
      sum += freqData[i];
    }
    const avg = sum / Math.max(1, count - 1);
    currentLevel = Math.min(100, Math.round((avg / 145) * 100));

    // Adaptive Noise Gate for advanced/studio modes
    const gateActive = mode === 'advanced' || mode === 'studio';
    const threshold = mode === 'studio' ? Math.max(8, sensitivity * 0.65) : Math.max(6, sensitivity * 0.5);
    const shouldOpen = !isMuted && (!gateActive || currentLevel >= threshold);
    gateGain.gain.setTargetAtTime(shouldOpen ? 1 : 0.06, ctx.currentTime, shouldOpen ? 0.02 : 0.09);
    userGain.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.03);
  }, 55);

  return {
    rawStream,
    processedStream: dest.stream,
    getLevel: () => (isMuted ? 0 : currentLevel),
    updateSettings: (next) => {
      mode = next.noiseCancellation;
      sensitivity = next.micSensitivity;
      isMuted = next.muted;
      targetGain = isMuted ? 0 : Math.max(0, Math.min(1.5, next.inputVolume / 100));
      applyFilterProfile();
    },
    stop: () => {
      window.clearInterval(meterInterval);
      rawStream.getTracks().forEach((t) => t.stop());
      ctx.close().catch(() => {});
    },
  };
}
