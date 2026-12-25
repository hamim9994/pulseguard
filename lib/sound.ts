type AudioContextCtor = typeof AudioContext;

let audioCtx: AudioContext | null = null;
let sirenTimer: number | null = null;
let sirenOscillators: OscillatorNode[] = [];
let sirenGain: GainNode | null = null;

function getContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor: AudioContextCtor | undefined =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return audioCtx;
}

/** Must be called from a user gesture. Returns true when audio is running. */
export async function unlockAudio(): Promise<boolean> {
  const ctx = getContext();
  if (!ctx) return false;
  try {
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.03);
    return ctx.state === "running";
  } catch {
    return false;
  }
}

export function isAudioRunning(): boolean {
  return audioCtx?.state === "running";
}

export function startSiren(): boolean {
  const ctx = getContext();
  if (!ctx || ctx.state !== "running") return false;

  stopSiren();

  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, ctx.currentTime);
  master.gain.exponentialRampToValueAtTime(0.085, ctx.currentTime + 0.08);
  master.connect(ctx.destination);

  const main = ctx.createOscillator();
  main.type = "triangle";
  main.connect(master);

  const harmonic = ctx.createOscillator();
  harmonic.type = "sine";
  const harmonicGain = ctx.createGain();
  harmonicGain.gain.value = 0.32;
  harmonic.connect(harmonicGain);
  harmonicGain.connect(master);

  main.start();
  harmonic.start();

  let high = false;
  const sweep = () => {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const base = high ? 932 : 740;
    main.frequency.cancelScheduledValues(now);
    main.frequency.setValueAtTime(base * 0.82, now);
    main.frequency.exponentialRampToValueAtTime(base, now + 0.24);
    harmonic.frequency.cancelScheduledValues(now);
    harmonic.frequency.setValueAtTime(base * 1.5, now);
    high = !high;
  };

  sweep();
  sirenGain = master;
  sirenOscillators = [main, harmonic];
  sirenTimer = window.setInterval(sweep, 340);
  return true;
}

export function stopSiren(): void {
  if (sirenTimer !== null) {
    window.clearInterval(sirenTimer);
    sirenTimer = null;
  }
  const ctx = audioCtx;
  const gain = sirenGain;
  const oscillators = sirenOscillators;
  sirenGain = null;
  sirenOscillators = [];
  if (!ctx) return;
  try {
    if (gain) {
      gain.gain.cancelScheduledValues(ctx.currentTime);
      gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.12);
    }
    window.setTimeout(() => {
      for (const osc of oscillators) {
        try {
          osc.stop();
          osc.disconnect();
        } catch {
          // already stopped
        }
      }
      try {
        gain?.disconnect();
      } catch {
        // already disconnected
      }
    }, 160);
  } catch {
    // context closed
  }
}

/** A calm two-note chime used for sound checks. */
export function playChime(): boolean {
  const ctx = getContext();
  if (!ctx || ctx.state !== "running") return false;
  const notes = [523.25, 783.99];
  notes.forEach((freq, index) => {
    const start = ctx.currentTime + index * 0.16;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.09, start + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.32);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.36);
  });
  return true;
}
