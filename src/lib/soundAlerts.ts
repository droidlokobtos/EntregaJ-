export type AlertSoundType =
  | 'new_order'
  | 'delayed_order'
  | 'scheduled_waking'
  | 'pix_proof_sent'
  | 'system_alert';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

export function isAudioContextUnlocked(): boolean {
  if (!sharedAudioCtx) return false;
  return sharedAudioCtx.state === 'running';
}

export async function unlockAudioContext(): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    // Silent tiny pulse to satisfy strict iOS/Safari unlock
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.02);
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  volume: number,
  type: OscillatorType = 'triangle'
): void {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  const clampedVol = Math.max(0.02, Math.min(1, volume)) * 0.45;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(clampedVol, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

export async function playAlertSound(
  type: AlertSoundType,
  volume = 0.85,
  customSoundUrl?: string
): Promise<boolean> {
  if (type === 'new_order' && customSoundUrl && customSoundUrl.trim().length > 0) {
    try {
      const audio = new Audio(customSoundUrl);
      audio.volume = Math.max(0, Math.min(1, volume));
      await audio.play();
      return true;
    } catch {
      // Fallback to Web Audio synthesizer
    }
  }

  const ctx = getAudioContext();
  if (!ctx) return false;
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      return false;
    }
  }
  if (ctx.state !== 'running') return false;

  switch (type) {
    case 'new_order':
      // Energetic kitchen/counter bell
      scheduleTone(ctx, 523.25, 0.0, 0.16, volume, 'triangle');
      scheduleTone(ctx, 659.25, 0.12, 0.16, volume, 'triangle');
      scheduleTone(ctx, 783.99, 0.24, 0.18, volume, 'triangle');
      scheduleTone(ctx, 1046.5, 0.38, 0.36, volume, 'sine');
      break;
    case 'delayed_order':
      // Urgent double pulse
      scheduleTone(ctx, 440, 0.0, 0.18, volume, 'sawtooth');
      scheduleTone(ctx, 349.23, 0.22, 0.24, volume, 'sawtooth');
      scheduleTone(ctx, 440, 0.5, 0.22, volume, 'sawtooth');
      break;
    case 'scheduled_waking':
      // Distinct ascending chime for scheduled order window
      scheduleTone(ctx, 659.25, 0.0, 0.2, volume, 'sine');
      scheduleTone(ctx, 987.77, 0.18, 0.35, volume, 'sine');
      break;
    case 'pix_proof_sent':
      // Crisp bright triple chime for Pix proof notification
      scheduleTone(ctx, 880, 0.0, 0.12, volume, 'sine');
      scheduleTone(ctx, 1174.66, 0.11, 0.14, volume, 'sine');
      scheduleTone(ctx, 1318.51, 0.24, 0.28, volume, 'triangle');
      break;
    case 'system_alert':
      scheduleTone(ctx, 880, 0.0, 0.14, volume * 0.8, 'sine');
      break;
  }
  return true;
}
