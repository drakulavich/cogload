#!/usr/bin/env bun
// Synthesizes the promo video's sound, so it needs no licence. 120 bpm. Run it again after
// a time in assets/video/src/lib.rs changes. Usage:
//   bun scripts/promo-score.ts score.wav && ffmpeg -i score.wav -c:a aac -b:a 192k assets/video/media/score.m4a
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const RATE = 48_000;
const SECONDS = 20;
const N = RATE * SECONDS;
const scenes = readFileSync(join(import.meta.dir, "../assets/video/src/lib.rs"), "utf8");
const SENT = [...scenes.matchAll(/^ {4}\(([\d.]+), "[^"]+", "\d\d:\d\d"\),$/gm)].map((m) => Number(m[1]));
const CUTS = [...scenes.matchAll(/^const \w+_AT: f32 = ([\d.]+);$/gm)].map((m) => Number(m[1]));
if (SENT.length !== 9 || CUTS.join() !== "4,8,12,14,16.5") {
  console.error("the scenes moved: the score below is written for 9 prompts and cuts at 4, 8, 12, 14 and 16.5 s");
  process.exit(1);
}
const TAU = Math.PI * 2;

const left = new Float32Array(N);
const right = new Float32Array(N);
const wetLeft = new Float32Array(N);
const wetRight = new Float32Array(N);

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

type Voice = { at: number; length: number; gain: number; pan?: number; wet?: number; wave: (s: number) => number };

const play = ({ at, length, gain, pan = 0, wet = 0.2, wave }: Voice) => {
  const start = Math.round(at * RATE);
  const count = Math.round(length * RATE);
  const l = gain * Math.cos(((pan + 1) * Math.PI) / 4);
  const r = gain * Math.sin(((pan + 1) * Math.PI) / 4);
  for (let i = 0; i < count && start + i < N; i++) {
    const tail = Math.min(1, (count - i) / (RATE * 0.01));
    const v = wave(i / RATE) * tail;
    const n = start + i;
    left[n] = (left[n] ?? 0) + v * l;
    right[n] = (right[n] ?? 0) + v * r;
    wetLeft[n] = (wetLeft[n] ?? 0) + v * l * wet;
    wetRight[n] = (wetRight[n] ?? 0) + v * r * wet;
  }
};

let seed = 7;
const noise = () => {
  seed = (seed * 16_807) % 2_147_483_647;
  return (seed / 2_147_483_647) * 2 - 1;
};

const kick = (at: number, gain = 0.8) =>
  play({ at, length: 0.35, gain, wet: 0.05, wave: (s) => Math.sin(TAU * (48 * s + 5.5 * (1 - Math.exp(-s * 32)))) * Math.exp(-s * 11) });

const hat = (at: number, gain = 0.09) => {
  let last = 0;
  play({
    at,
    length: 0.06,
    gain,
    pan: 0.25,
    wave: (s) => {
      const x = noise();
      const high = x - last;
      last = x;
      return high * Math.exp(-s * 80);
    },
  });
};

const key = (at: number, gain = 0.07) =>
  play({ at, length: 0.03, gain, pan: noise() * 0.4, wet: 0.1, wave: (s) => (noise() * 0.6 + Math.sin(TAU * 1900 * s)) * Math.exp(-s * 220) });

const pluck = (at: number, midi: number, gain = 0.2, pan = 0, length = 0.6) => {
  const f = hz(midi);
  play({
    at,
    length,
    gain,
    pan,
    wet: 0.45,
    wave: (s) => (Math.sin(TAU * f * s + 1.6 * Math.exp(-s * 14) * Math.sin(TAU * f * 2 * s)) + 0.25 * Math.sin(TAU * f * 2 * s)) * Math.exp(-s * 7),
  });
};

const bell = (at: number, midi: number, gain = 0.16, pan = 0) => {
  const f = hz(midi);
  play({
    at,
    length: 2.4,
    gain,
    pan,
    wet: 0.8,
    wave: (s) => (Math.sin(TAU * f * s) + 0.4 * Math.sin(TAU * f * 2.76 * s) * Math.exp(-s * 5)) * Math.exp(-s * 2.2) * Math.min(1, s * 300),
  });
};

const bass = (at: number, midi: number, length: number, gain = 0.3) => {
  const f = hz(midi);
  play({
    at,
    length,
    gain,
    wet: 0.02,
    wave: (s) => Math.tanh(1.8 * Math.sin(TAU * f * s) + 0.5 * Math.sin(TAU * f * 2 * s)) * Math.min(1, s * 120) * Math.exp(-s * 3),
  });
};

const pad = (at: number, length: number, notes: number[], gain = 0.07, rise = 0.6) => {
  for (const [i, midi] of notes.entries())
    for (const detune of [-0.06, 0.06]) {
      const f = hz(midi + detune);
      play({
        at,
        length,
        gain,
        pan: (i / (notes.length - 1)) * 1.2 - 0.6 + detune,
        wet: 0.7,
        wave: (s) =>
          (Math.sin(TAU * f * s) + 0.3 * Math.sin(TAU * f * 2 * s) + 0.12 * Math.sin(TAU * f * 3 * s)) *
          Math.min(1, s / rise) *
          Math.min(1, (length - s) / 0.5),
      });
    }
};

const sweep = (at: number, length: number, gain: number, up: boolean) => {
  let low = 0;
  play({
    at,
    length,
    gain,
    wet: 0.4,
    wave: (s) => {
      const p = s / length;
      low += (noise() - low) * (0.01 + 0.35 * (up ? p * p : (1 - p) ** 2));
      return low * (up ? p ** 2 : (1 - p) ** 2 * Math.min(1, s * 60));
    },
  });
};

// Prompts: keys between sends, and a send a step higher each time.
const CLIMB = [57, 60, 62, 64, 65, 68, 69, 71, 72];
for (const [i, at] of SENT.entries()) {
  const from = i === 0 ? 0 : (SENT[i - 1] ?? 0);
  const keys = Math.min(12, Math.round((at - from) * 14));
  for (let k = 0; k < keys; k++) key(from + ((at - from) * 0.8 * k) / keys);
  pluck(at, (CLIMB[i] ?? 57) + 12, 0.24, i % 2 === 0 ? -0.3 : 0.3);
  kick(at, 0.5 + i * 0.04);
}
for (let at = 0; at < 4; at += 0.5) bass(at, 33, 0.4, 0.16 + at * 0.04);
pad(0, 4.2, [45, 52, 57], 0.04, 2);
sweep(2.5, 1.5, 0.5, true);

// The week: a running pattern that lights the hours.
const RUN = [57, 64, 69, 72, 76, 72, 69, 64];
for (let i = 0; i < 32; i++) {
  const at = 4 + i * 0.125;
  if (at < 7.5) pluck(at, (RUN[i % 8] ?? 57) + (i >= 16 ? 3 : 0), 0.13, Math.sin(i * 0.8) * 0.6, 0.35);
  if (i % 4 === 0 && at < 7.5) kick(at, 0.75);
  if (i % 4 === 2) hat(at, 0.12);
  if (i % 2 === 0 && at < 7.5) bass(at, i >= 16 ? 36 : 33, 0.22, 0.28);
}
pad(4, 3.6, [57, 60, 64, 69], 0.045);
sweep(6.4, 1.6, 0.9, true);

// The rest: one hit, then almost nothing.
play({ at: 8, length: 2.2, gain: 0.95, wet: 0.5, wave: (s) => Math.sin(TAU * (36 * s + 4 * (1 - Math.exp(-s * 18)))) * Math.exp(-s * 2.4) });
sweep(8, 1.2, 0.7, false);
pad(8.2, 4.2, [53, 60, 64, 67, 72], 0.085, 1.1);
for (const [i, midi] of [84, 79, 76, 79].entries()) bell(8.75 + i * 0.9, midi, 0.13, i % 2 === 0 ? -0.4 : 0.4);

// The queued prompt goes.
sweep(11.7, 0.5, 0.5, true);
for (const [i, midi] of [72, 76, 79, 84].entries()) pluck(12 + i * 0.0625, midi, 0.22, i * 0.3 - 0.45, 0.9);

// The characters and the end card.
const CHORDS: [number, number[]][] = [
  [12, [60, 65, 69, 72]],
  [14, [59, 62, 67, 74]],
  [16.5, [60, 64, 67, 72, 79]],
];
for (const [at, notes] of CHORDS) pad(at, at === 16.5 ? 3.5 : 2.5, notes, 0.07, 0.15);
for (let i = 0; i < 18; i++) {
  const at = 12 + i * 0.25;
  if (i % 2 === 0) kick(at, 0.62);
  else hat(at, 0.12);
  bass(at, at < 14 ? 41 : 43, 0.2, 0.22);
}
for (const [i, midi] of [67, 71, 74, 79].entries()) pluck(14.1 + i * 0.25, midi + 12, 0.24, i * 0.4 - 0.6, 0.9);
kick(16.5, 0.9);
bass(16.5, 36, 1.8, 0.4);
for (const [i, midi] of [84, 88, 91, 96].entries()) bell(16.65 + i * 0.125, midi, 0.12, i * 0.3 - 0.45);

// A small room: four combs a side, then the mix to 16-bit stereo.
const room = (dry: Float32Array, delays: number[]) => {
  const sum = new Float32Array(N);
  for (const ms of delays) {
    const d = Math.round((ms / 1000) * RATE);
    const line = new Float32Array(N);
    let low = 0;
    for (let i = 0; i < N; i++) {
      low += ((i >= d ? (line[i - d] ?? 0) : 0) - low) * 0.45;
      line[i] = (dry[i] ?? 0) + low * 0.8;
      sum[i] = (sum[i] ?? 0) + (line[i] ?? 0) * 0.16;
    }
  }
  return sum;
};
const roomLeft = room(wetLeft, [29.7, 37.1, 41.1, 43.7]);
const roomRight = room(wetRight, [30.9, 35.3, 40.3, 45.1]);

const wav = new DataView(new ArrayBuffer(44 + N * 4));
for (const [at, text] of [
  [0, "RIFF"],
  [8, "WAVEfmt "],
  [36, "data"],
] as const)
  for (let i = 0; i < text.length; i++) wav.setUint8(at + i, text.charCodeAt(i));
wav.setUint32(4, 36 + N * 4, true);
wav.setUint32(16, 16, true);
wav.setUint16(20, 1, true);
wav.setUint16(22, 2, true);
wav.setUint32(24, RATE, true);
wav.setUint32(28, RATE * 4, true);
wav.setUint16(32, 4, true);
wav.setUint16(34, 16, true);
wav.setUint32(40, N * 4, true);
for (let i = 0; i < N; i++) {
  const fade = Math.min(1, (N - i) / (RATE * 1.2));
  wav.setInt16(44 + i * 4, Math.tanh(((left[i] ?? 0) + (roomLeft[i] ?? 0)) * 1.1) * fade * 29_000, true);
  wav.setInt16(46 + i * 4, Math.tanh(((right[i] ?? 0) + (roomRight[i] ?? 0)) * 1.1) * fade * 29_000, true);
}

const out = process.argv[2];
if (out === undefined) {
  console.error("usage: bun scripts/promo-score.ts <out.wav>");
  process.exit(2);
}
writeFileSync(out, wav);
