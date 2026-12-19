/**
 * Звук синтезируется на WebAudio: ни одного mp3 в бандле, а «поп» совпадения и
 * «вжух» ракеты звучат сразу. Вне VK и на iOS контекст стартует по первому
 * касанию — play() до этого тихо молчит.
 */

type Voice = "pop" | "swap" | "rocket" | "bomb" | "prism" | "win" | "lose" | "tap" | "coin";

let ctx: AudioContext | null = null;
let enabled = true;
let master: GainNode | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = 0.22;
    master.connect(ctx.destination);
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

export function setSound(on: boolean): void {
  enabled = on;
  if (master) master.gain.value = on ? 0.22 : 0;
}

function blip(freq: number, dur: number, type: OscillatorType, gain = 1, sweep = 0): void {
  const ac = audio();
  if (!ac || !master || !enabled) return;
  const osc = ac.createOscillator();
  const vol = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ac.currentTime);
  if (sweep) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + sweep), ac.currentTime + dur);
  vol.gain.setValueAtTime(0.0001, ac.currentTime);
  vol.gain.exponentialRampToValueAtTime(0.9 * gain, ac.currentTime + 0.012);
  vol.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
  osc.connect(vol).connect(master);
  osc.start();
  osc.stop(ac.currentTime + dur + 0.02);
}

function noise(dur: number, cutoff: number): void {
  const ac = audio();
  if (!ac || !master || !enabled) return;
  const buffer = ac.createBuffer(1, Math.ceil(ac.sampleRate * dur), ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = cutoff;
  const vol = ac.createGain();
  vol.gain.value = 0.5;
  src.connect(filter).connect(vol).connect(master);
  src.start();
}

export const sfx = {
  play(voice: Voice, step = 0): void {
    switch (voice) {
      case "tap":
        blip(420 + step * 40, 0.07, "triangle");
        break;
      case "swap":
        blip(300, 0.09, "sine", 0.7, 180);
        break;
      case "pop":
        blip(520 + Math.min(9, step) * 70, 0.11, "triangle", 0.9, 220);
        break;
      case "coin":
        blip(880, 0.08, "square", 0.35);
        blip(1320, 0.1, "square", 0.25);
        break;
      case "rocket":
        blip(240, 0.22, "sawtooth", 0.5, 900);
        break;
      case "bomb":
        noise(0.32, 780);
        blip(120, 0.28, "sine", 0.8, -60);
        break;
      case "prism":
        noise(0.5, 1800);
        blip(660, 0.4, "sine", 0.5, 1200);
        break;
      case "win":
        [523, 659, 784, 1046].forEach((f, i) => window.setTimeout(() => blip(f, 0.22, "triangle", 0.8), i * 110));
        break;
      case "lose":
        [392, 330, 262].forEach((f, i) => window.setTimeout(() => blip(f, 0.26, "sine", 0.7), i * 130));
        break;
    }
  },
};
