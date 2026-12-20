//! The cogload promo: one dot, from the first prompt of the day to the end card.
//! Times are seconds on a 120 bpm grid; `scripts/promo-score.ts` plays the same ones.
use fframes::{
    AudioMap, AudioTimestamp::*, AudioTrack, Color, Duration, FFramesContext, FontQuery, Frame,
    Svgr, Transform, Video, include_media_dir,
};

include_media_dir!(pub struct PromoMedia, "media", stereo);

const SECONDS: f32 = 20.0;
const GRID_AT: f32 = 4.0;
const REST_AT: f32 = 8.0;
const SEND_AT: f32 = 12.0;
const CAST_AT: f32 = 14.0;
const END_AT: f32 = 16.5;

const BG: &str = "#07070a";
const PANEL: &str = "#131318";
const INK: &str = "#f5f5f7";
const MUTED: &str = "#a1a1aa";
const DIM: &str = "#6b6b76";

type Rgb = [f32; 3];
const CALM: Rgb = [126., 226., 163.];
const WARM: Rgb = [251., 215., 122.];
const HEAT: Rgb = [255., 135., 0.];
const FRIED: Rgb = [255., 77., 77.];

const SANS: &str = "Inter";
const MONO: &str = "JetBrains Mono";
/// The advance of every JetBrains Mono glyph, as a fraction of the font size.
const MONO_ADVANCE: f32 = 0.6;

/// Each prompt: when it is sent, its text and the clock once it is gone.
const PROMPTS: [(f32, &str, &str); 9] = [
    (1.0, "one more prompt", "09:40"),
    (1.75, "ok, last one", "10:30"),
    (2.5, "just this one fix", "11:15"),
    (3.0, "and the tests", "12:00"),
    (3.25, "one more prompt", "12:35"),
    (3.5, "last one, really", "13:10"),
    (3.625, "one more", "13:45"),
    (3.75, "one more", "14:15"),
    (3.875, "one more", "14:40"),
];

/// The week of `tests/fixtures/busy-week`, as `cogload` prints it.
const WEEK: [(&str, &str); 7] = [
    ("Mon", ".........cccfff.....cc.c"),
    ("Tue", "..........ccccwwwc......"),
    ("Wed", "........................"),
    ("Thu", "...........cc..........."),
    ("Fri", "...............h........"),
    ("Sat", "cc......................"),
    ("Sun", "........................"),
];
/// Monday 14:00, the fixture's peak hour, 87.
const PEAK: (usize, usize) = (0, 14);

const HELD: &str = "add a retry to the fetch call";

fn seg(t: f32, from: f32, to: f32) -> f32 {
    ((t - from) / (to - from)).clamp(0., 1.)
}
fn out(p: f32) -> f32 {
    1. - (1. - p).powi(3)
}
fn inn(p: f32) -> f32 {
    p.powi(3)
}
fn in_out(p: f32) -> f32 {
    p * p * (3. - 2. * p)
}
fn lerp(a: f32, b: f32, p: f32) -> f32 {
    a + (b - a) * p
}
/// 0 to 1 with a small overshoot, from `at`.
fn pop(t: f32, at: f32) -> f32 {
    let d = t - at;
    if d <= 0. {
        0.
    } else {
        1. - (-9. * d).exp() * (13. * d).cos()
    }
}
/// Visible from `from` to `to`, with short fades inside.
fn window(t: f32, from: f32, to: f32) -> f32 {
    out(seg(t, from, from + 0.3)) * (1. - inn(seg(t, to - 0.25, to)))
}
fn hex(c: Rgb) -> String {
    format!("#{:02x}{:02x}{:02x}", c[0] as u8, c[1] as u8, c[2] as u8)
}
fn blend(a: Rgb, b: Rgb, p: f32) -> Rgb {
    [
        lerp(a[0], b[0], p),
        lerp(a[1], b[1], p),
        lerp(a[2], b[2], p),
    ]
}
fn heat(p: f32) -> Rgb {
    let stops = [CALM, WARM, HEAT, FRIED];
    let x = p.clamp(0., 1.) * 3.;
    let i = (x as usize).min(2);
    blend(stops[i], stops[i + 1], x - i as f32)
}
fn zoom(x: f32, y: f32, s: f32) -> String {
    format!("translate({} {}) scale({s})", x * (1. - s), y * (1. - s))
}

/// Positions that differ between the wide and the tall cut.
struct Layout {
    cx: f32,
    box_w: f32,
    box_y: f32,
    clock_y: f32,
    clock: f32,
    mono: f32,
    title: f32,
    grid: (f32, f32),
    cell: (f32, f32),
    pitch: (f32, f32),
    head_y: f32,
    ring: (f32, f32),
    rest_y: f32,
    rest_box_y: f32,
    cast_y: f32,
    cast_h: f32,
    logo_y: f32,
    logo: f32,
}

const WIDE: Layout = Layout {
    cx: 960.,
    box_w: 1180.,
    box_y: 820.,
    clock_y: 235.,
    clock: 190.,
    mono: 46.,
    title: 92.,
    grid: (264., 396.),
    cell: (50., 50.),
    pitch: (60., 60.),
    head_y: 240.,
    ring: (340., 190.),
    rest_y: 645.,
    rest_box_y: 925.,
    cast_y: 860.,
    cast_h: 470.,
    logo_y: 330.,
    logo: 190.,
};
const TALL: Layout = Layout {
    cx: 540.,
    box_w: 900.,
    box_y: 1270.,
    clock_y: 520.,
    clock: 260.,
    mono: 40.,
    title: 78.,
    grid: (182., 560.),
    cell: (98., 30.),
    pitch: (110., 38.),
    head_y: 330.,
    ring: (610., 240.),
    rest_y: 1030.,
    rest_box_y: 1290.,
    cast_y: 1010.,
    cast_h: 430.,
    logo_y: 560.,
    logo: 190.,
};

pub struct Promo<'a, const W: usize, const H: usize> {
    pub media: &'a PromoMedia,
}

impl<const W: usize, const H: usize> std::fmt::Debug for Promo<'_, W, H> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Promo")
    }
}

/// A line of text whose words rise one after another.
#[derive(Clone, Copy)]
struct Line<'t> {
    text: &'t str,
    x: f32,
    y: f32,
    size: f32,
    at: f32,
    until: f32,
    gap: f32,
    centered: bool,
}

fn line<'a>(
    frame: &mut Frame,
    ctx: &FFramesContext<'a, '_>,
    t: f32,
    l: Line<'a>,
) -> Option<Svgr<'a>> {
    if t < l.at || t >= l.until {
        return None;
    }
    let font = FontQuery {
        family: SANS,
        size: l.size as usize,
        weight: 800,
        ..Default::default()
    };
    let tracking = -l.size * 0.03;
    let words: Vec<(String, f32)> = l
        .text
        .split(' ')
        .map(|w| {
            let width = frame.text_width(ctx, font, w).unwrap_or(0) as f32;
            (w.to_owned(), width + tracking * w.len() as f32)
        })
        .collect();
    let space = l.size * 0.24;
    let total = words.iter().map(|w| w.1).sum::<f32>() + space * (words.len() - 1) as f32;
    let mut x = if l.centered { l.x - total / 2. } else { l.x };
    let leave = inn(seg(t, l.until - 0.25, l.until));
    let children: Vec<Svgr> = words
        .into_iter()
        .enumerate()
        .map(|(i, (word, width))| {
            let at = l.at + i as f32 * l.gap;
            let y = l.y + (1. - pop(t, at)) * l.size * 0.6;
            let here = x;
            x += width + space;
            fframes::svgr!(<text x={here} y={y} opacity={out(seg(t, at, at + 0.2))} letter-spacing={tracking}>{word}</text>)
        })
        .collect();
    Some(fframes::svgr!(
        <g font-family={SANS} font-weight="800" font-size={l.size} fill={INK} opacity={1. - leave}
            transform={Transform::translate(0., -24. * leave)}>{children}</g>
    ))
}

fn chevron<'a>(x: f32, y: f32, size: f32, color: String) -> Svgr<'a> {
    let (w, h) = (size * 0.24, size * 0.34);
    fframes::svgr!(<path d={format!("M{} {} L{} {} L{} {}", x, y - h, x + w, y, x, y + h)}
        fill="none" stroke={color} stroke-width={size * 0.11} stroke-linecap="round" stroke-linejoin="round" />)
}

/// The prompt box: `text` in it and the caret after it.
fn prompt_box<'a>(
    l: &'static Layout,
    y: f32,
    text: String,
    ink: &'a str,
    caret: bool,
    edge: String,
) -> Svgr<'a> {
    let left = l.cx - l.box_w / 2.;
    let h = l.mono * 2.5;
    let end = left + l.mono * 2.1 + text.chars().count() as f32 * l.mono * MONO_ADVANCE;
    let caret = caret.then(|| {
        fframes::svgr!(<rect x={end + 6.} y={y - l.mono * 0.58} width={l.mono * 0.55} height={l.mono * 1.16} rx="3" fill={INK} />)
    });
    fframes::svgr!(<g>
        <rect x={left} y={y - h / 2.} width={l.box_w} height={h} rx="22" fill={PANEL} stroke={edge} stroke-width="2.5" />
        {chevron(left + l.mono * 1.1, y, l.mono, INK.to_owned())}
        <text x={left + l.mono * 2.1} y={y + l.mono * 0.35} font-family={MONO} font-size={l.mono} font-weight="500" fill={ink}>{text}</text>
        {caret}
    </g>)
}

impl<'m, const W: usize, const H: usize> Promo<'m, W, H> {
    const TALL: bool = H > W;

    pub fn new(media: &'m PromoMedia) -> Self {
        Self { media }
    }

    fn layout(&self) -> &'static Layout {
        if Self::TALL { &TALL } else { &WIDE }
    }

    /// The centre of an hour's cell; the tall grid is turned, days across and hours down.
    fn cell(&self, day: usize, hour: usize) -> (f32, f32) {
        let l = self.layout();
        let (col, row) = if Self::TALL { (day, hour) } else { (hour, day) };
        (
            l.grid.0 + col as f32 * l.pitch.0 + l.cell.0 / 2.,
            l.grid.1 + row as f32 * l.pitch.1 + l.cell.1 / 2.,
        )
    }

    fn band(&self, box_y: f32) -> (f32, f32) {
        let l = self.layout();
        (l.cx - l.box_w / 2. + l.mono * 0.45, box_y - l.mono * 1.95)
    }

    /// Where the dot is, its radius and its color.
    fn dot(&self, t: f32) -> (f32, f32, f32, Rgb) {
        let l = self.layout();
        let small = l.mono * 0.3;
        let a = self.band(l.box_y);
        let b = self.cell(PEAK.0, PEAK.1);
        let d = self.band(l.rest_box_y);
        let logo = (l.cx - l.logo * 2.02, l.logo_y - l.logo * 0.27);
        let keys: [(f32, f32, f32, f32, f32); 7] = [
            (0.0, 0.1, a.0, a.1, small),
            (GRID_AT - 0.05, GRID_AT + 0.75, b.0, b.1, l.cell.1 * 0.36),
            (REST_AT - 0.55, REST_AT, l.cx, l.ring.0, l.ring.1 * 0.74),
            (SEND_AT - 0.1, SEND_AT + 0.25, d.0, d.1, small),
            (
                CAST_AT - 0.2,
                CAST_AT + 0.35,
                l.cx,
                l.cast_y - l.cast_h * if Self::TALL { 1.68 } else { 1.48 },
                small,
            ),
            (END_AT - 0.1, END_AT + 0.45, logo.0, logo.1, l.logo * 0.16),
            (SECONDS, SECONDS + 1., logo.0, logo.1, l.logo * 0.16),
        ];
        let (mut x, mut y, mut r) = (a.0, a.1, small);
        for (i, k) in keys.iter().enumerate() {
            let p = seg(t, k.0, k.1);
            let p = if i == 2 { inn(p) } else { in_out(p) };
            (x, y, r) = (lerp(x, k.2, p), lerp(y, k.3, p), lerp(r, k.4, p));
        }
        let sent = PROMPTS.iter().filter(|p| t >= p.0).count() as f32;
        let color = if t < REST_AT + 0.6 {
            heat((sent / 8.).powf(0.85))
        } else {
            heat(1. - in_out(seg(t, REST_AT + 0.6, SEND_AT - 0.1)))
        };
        let breath = seg(t, REST_AT, REST_AT + 0.5) * (1. - seg(t, SEND_AT - 0.1, SEND_AT + 0.1));
        r *= 1. + 0.07 * breath * ((t - REST_AT) * std::f32::consts::PI).sin();
        let beat = PROMPTS
            .iter()
            .filter(|p| t >= p.0)
            .map(|p| 1. - seg(t, p.0, p.0 + 0.25))
            .fold(0., f32::max);
        r *= 1. + 0.45 * beat * (1. - seg(t, GRID_AT, GRID_AT + 0.2));
        (x, y, r, color)
    }

    /// Prompts that pile up while the clock runs away.
    fn pile<'a>(&self, t: f32) -> Option<Svgr<'a>> {
        if t >= GRID_AT + 0.5 {
            return None;
        }
        let l = self.layout();
        let sent = PROMPTS.iter().filter(|p| t >= p.0).count();
        let step = l.mono * 1.6;
        let left = l.cx - l.box_w / 2. + l.mono * 1.1;
        let first = l.box_y - l.mono * 3.5;
        let lines: Vec<Svgr> = (0..sent)
            .filter_map(|i| {
                let rank: f32 = PROMPTS[i + 1..sent].iter().map(|p| out(seg(t, p.0, p.0 + 0.16))).sum();
                let up = out(seg(t, PROMPTS[i].0, PROMPTS[i].0 + 0.2));
                let y = lerp(l.box_y, first - rank * step, up);
                let opacity = (0.95 - rank * 0.19) * seg(up, 0.6, 1.);
                (opacity > 0.).then(|| {
                    fframes::svgr!(<g opacity={opacity}>
                        {chevron(left, y, l.mono, DIM.to_owned())}
                        <text x={left + l.mono} y={y + l.mono * 0.35} font-family={MONO} font-size={l.mono} font-weight="500" fill={MUTED}>{PROMPTS[i].1}</text>
                    </g>)
                })
            })
            .collect();
        let typed = PROMPTS.get(sent).map_or("", |p| {
            let from = if sent == 0 {
                -0.45
            } else {
                PROMPTS[sent - 1].0
            };
            let n = (p.1.len() as f32 * (seg(t, from, lerp(from, p.0, 0.8)))).ceil() as usize;
            &p.1[..n.min(p.1.len())]
        });
        let clock = if sent == 0 {
            "09:05"
        } else {
            PROMPTS[sent - 1].2
        };
        let hit = if sent == 0 {
            0.
        } else {
            1. - seg(t, PROMPTS[sent - 1].0, PROMPTS[sent - 1].0 + 0.2)
        };
        let color = match sent {
            0 | 1 => CALM,
            2 | 3 => WARM,
            4 | 5 => HEAT,
            _ => FRIED,
        };
        let target = self.cell(PEAK.0, PEAK.1);
        let away = in_out(seg(t, GRID_AT, GRID_AT + 0.45));
        let shake = (sent as f32 - 3.).max(0.) * 1.6 * (t * 71.).sin() * (1. - away);
        let edge = hex(blend([48., 48., 58.], color, 0.25 + 0.75 * hit));
        Some(fframes::svgr!(
            <g opacity={1. - away} transform={zoom(target.0, target.1, 1. - 0.75 * away)}>
                <g transform={Transform::translate(shake, 0.)}>
                    <text x={l.cx} y={l.clock_y} text-anchor="middle" font-family={MONO} font-size={l.clock} font-weight="500"
                        fill={hex(blend([245., 245., 247.], color, 0.25 + 0.75 * hit))} letter-spacing={-l.clock * 0.04}
                        transform={zoom(l.cx, l.clock_y - l.clock * 0.35, 1. + 0.05 * hit)}>{clock}</text>
                    {lines}
                    {prompt_box(l, l.box_y, typed.to_owned(), INK, true, edge)}
                </g>
            </g>
        ))
    }

    /// The week as a grid, hour by hour, then a dive into its worst hour.
    fn week<'a>(
        &self,
        frame: &mut Frame,
        ctx: &FFramesContext<'a, '_>,
        t: f32,
    ) -> Option<Svgr<'a>> {
        if !(GRID_AT..REST_AT).contains(&t) {
            return None;
        }
        let l = self.layout();
        let target = self.cell(PEAK.0, PEAK.1);
        let enter = out(seg(t, GRID_AT, GRID_AT + 0.7));
        let dive = inn(seg(t, REST_AT - 0.55, REST_AT));
        let sweep = lerp(-1., 36., in_out(seg(t, GRID_AT + 0.5, GRID_AT + 3.1)));
        let mut cells = Vec::with_capacity(200);
        for (day, (_, hours)) in WEEK.iter().enumerate() {
            for (hour, level) in hours.bytes().enumerate() {
                let (x, y) = self.cell(day, hour);
                let color = match level {
                    b'c' => Some(CALM),
                    b'w' => Some(WARM),
                    b'h' => Some(HEAT),
                    b'f' => Some(FRIED),
                    _ => None,
                };
                let lit = if (day, hour) == PEAK {
                    0.
                } else {
                    pop(sweep * 0.09, hour as f32 * 0.09 + day as f32 * 0.02)
                };
                let (w, h) = l.cell;
                cells.push(fframes::svgr!(<rect x={x - w / 2.} y={y - h / 2.} width={w} height={h} rx="9" fill="#15151b" />));
                if let (Some(c), true) = (color, lit > 0.02) {
                    cells.push(fframes::svgr!(<rect x={x - w * lit / 2.} y={y - h * lit / 2.} width={w * lit} height={h * lit} rx="9" fill={hex(c)} />));
                }
            }
        }
        let days: Vec<Svgr> = WEEK
            .iter()
            .enumerate()
            .map(|(i, (name, _))| {
                let (x, y) = self.cell(i, 0);
                let (x, y, anchor) = if Self::TALL {
                    (x, l.grid.1 - 18., "middle")
                } else {
                    (l.grid.0 - 20., y + 10., "end")
                };
                fframes::svgr!(<text x={x} y={y} text-anchor={anchor}>{*name}</text>)
            })
            .collect();
        let hours: Vec<Svgr> = (0..24)
            .step_by(3)
            .map(|h| {
                let (x, y) = self.cell(0, h);
                let (x, y, anchor) = if Self::TALL {
                    (l.grid.0 - 20., y + 10., "end")
                } else {
                    (x, l.grid.1 - 22., "middle")
                };
                fframes::svgr!(<text x={x} y={y} text-anchor={anchor}>{format!("{h:02}")}</text>)
            })
            .collect();
        let (gx, gy) = (if Self::TALL { 90. } else { l.grid.0 }, l.head_y);
        let headline = line(
            frame,
            ctx,
            t,
            Line {
                text: "Every hour gets a score.",
                x: gx,
                y: gy,
                size: if Self::TALL { 74. } else { 88. },
                at: GRID_AT + 0.35,
                until: REST_AT - 0.3,
                gap: 0.07,
                centered: false,
            },
        );
        let count = 87. * out(seg(t, GRID_AT + 1.0, GRID_AT + 2.6));
        let (nx, ny, anchor) = if Self::TALL {
            (90., gy + 120., "start")
        } else {
            (l.grid.0, 960., "start")
        };
        let (level, color) = match count as u32 {
            0..30 => ("calm", CALM),
            30..60 => ("warming", WARM),
            60..85 => ("heating", HEAT),
            _ => ("fried", FRIED),
        };
        let shown = window(t, GRID_AT + 0.9, REST_AT - 0.25);
        let score = fframes::svgr!(<text x={nx} y={ny} text-anchor={anchor} opacity={shown} font-family={MONO} font-weight="500"
            font-size={if Self::TALL { 84. } else { 120. }} fill={hex(color)}>{format!("{:.0} {level}", count.floor())}</text>);
        Some(fframes::svgr!(<g>
            <g opacity={enter * (1. - dive)} transform={zoom(target.0, target.1, 1.5 - 0.5 * enter + 5. * dive)}>
                {cells}
                <g font-family={MONO} font-weight="500" font-size="28" fill={DIM}>{days}{hours}</g>
            </g>
            {headline}
            {score}
        </g>))
    }

    /// The rest: a ring drains while the prompt waits in the box, then goes by itself.
    fn rest<'a>(
        &self,
        frame: &mut Frame,
        ctx: &FFramesContext<'a, '_>,
        t: f32,
        color: Rgb,
    ) -> Option<Svgr<'a>> {
        if !(REST_AT..CAST_AT + 0.3).contains(&t) {
            return None;
        }
        let l = self.layout();
        let (ry, r) = l.ring;
        let left = 1. - in_out(seg(t, REST_AT + 0.7, SEND_AT - 0.35));
        let around = std::f32::consts::TAU * r;
        let ring = window(t, REST_AT + 0.1, SEND_AT + 0.05);
        let burst = out(seg(t, SEND_AT, SEND_AT + 0.7));
        let secs = (600. * left).round() as u32;
        let phrases = [
            ("Stand up and stretch.", 9.0, 10.6),
            ("The code will wait.", 10.6, 12.1),
        ];
        let phrase = phrases.iter().find(|p| t >= p.1 && t < p.2).map(|p| {
            fframes::svgr!(<text x={l.cx} y={l.rest_y + l.title * 0.85} text-anchor="middle" font-family={SANS} font-weight="400"
                font-size={l.title * 0.52} fill={MUTED} opacity={window(t, p.1, p.2)}>{p.0}</text>)
        });
        let first = line(
            frame,
            ctx,
            t,
            Line {
                text: "cogload makes you rest.",
                x: l.cx,
                y: l.rest_y,
                size: l.title,
                at: REST_AT + 0.25,
                until: SEND_AT,
                gap: 0.1,
                centered: true,
            },
        );
        let sent_y = if Self::TALL { 760. } else { 420. };
        let second = line(
            frame,
            ctx,
            t,
            Line {
                text: "Then your prompt sends itself.",
                x: l.cx,
                y: sent_y - l.title * 0.9,
                size: l.title * if Self::TALL { 0.75 } else { 1. },
                at: SEND_AT + 0.2,
                until: CAST_AT,
                gap: 0.08,
                centered: true,
            },
        );
        let waiting = t < SEND_AT;
        let body = window(t, REST_AT + 0.5, CAST_AT + 0.1);
        let edge = hex(blend(
            [48., 48., 58.],
            color,
            if waiting {
                0.5
            } else {
                1. - 0.7 * seg(t, SEND_AT, SEND_AT + 0.8)
            },
        ));
        let tag = waiting.then(|| {
            let (x, y) = self.band(l.rest_box_y);
            fframes::svgr!(<text x={x - l.mono * 0.3} y={y + l.mono * 0.28} font-family={MONO} font-size={l.mono * 0.8} font-weight="500" fill={hex(color)}>"queued for 14:50"</text>)
        });
        let fly = (!waiting).then(|| {
            let p = pop(t, SEND_AT + 0.15).min(1.08);
            let y = lerp(l.rest_box_y, sent_y + l.mono * 1.6, p);
            let x = l.cx - l.box_w / 2. + l.mono * 1.1;
            fframes::svgr!(<g opacity={1. - inn(seg(t, CAST_AT - 0.2, CAST_AT + 0.1))}>
                <rect x={x - l.mono * 1.1} y={y - l.mono * 1.1} width={l.box_w} height={l.mono * 2.2} rx="18" fill={hex(CALM)} opacity={0.16 * seg(p, 0.5, 1.)} />
                {chevron(x, y, l.mono, hex(CALM))}
                <text x={x + l.mono} y={y + l.mono * 0.35} font-family={MONO} font-size={l.mono} font-weight="500" fill={INK}>{HELD}</text>
            </g>)
        });
        let text = if waiting {
            HELD.to_owned()
        } else {
            String::new()
        };
        Some(fframes::svgr!(<g>
            <g opacity={ring}>
                <circle cx={l.cx} cy={ry} r={r} fill="none" stroke="#24242c" stroke-width="14" />
                <circle cx={l.cx} cy={ry} r={r} fill="none" stroke={hex(color)} stroke-width="14" stroke-linecap="round"
                    stroke-dasharray={around} stroke-dashoffset={around * (1. - left.max(0.002))} transform={format!("rotate(-90 {} {ry})", l.cx)} />
            </g>
            <circle cx={l.cx} cy={ry} r={r * (1. + 1.6 * burst)} fill="none" stroke={hex(CALM)} stroke-width={14. * (1. - burst) + 0.5}
                opacity={if waiting { 0. } else { 1. - burst }} />
            {first}
            {phrase}
            {second}
            <g opacity={body}>
                {tag}
                {prompt_box(l, l.rest_box_y, text, MUTED, t >= SEND_AT + 0.2, edge)}
            </g>
            {fly}
            <text x={l.cx} y={ry + r * 0.12} text-anchor="middle" font-family={MONO} font-weight="500" font-size={r * 0.4} fill={BG}
                opacity={window(t, REST_AT + 0.35, SEND_AT - 0.05)}>{format!("{}:{:02}", secs / 60, secs % 60)}</text>
        </g>))
    }

    /// The four characters of `cogload card`, which stay under the end card.
    fn cast<'a>(
        &self,
        frame: &mut Frame,
        ctx: &FFramesContext<'a, '_>,
        t: f32,
    ) -> Option<Svgr<'a>> {
        if t < CAST_AT {
            return None;
        }
        let l = self.layout();
        let names = [
            "The Conductor",
            "The Supervisor",
            "The Marathoner",
            "The Night Owl",
        ];
        let files = [
            "conductor.png",
            "supervisor.png",
            "marathoner.png",
            "night_owl.png",
        ];
        let sizes = [(543., 556.), (389., 517.), (512., 447.), (461., 420.)];
        let accents = ["#8b5cf6", "#22d3ee", "#f59e0b", "#60a5fa"];
        let settle = in_out(seg(t, END_AT - 0.1, END_AT + 0.5));
        let people: Vec<Svgr> = (0..4)
            .filter_map(|i| {
                let at = CAST_AT + 0.25 * i as f32 + 0.1;
                let p = pop(t, at);
                let image = ctx.get_image(files[i])?;
                let (w, h): (f32, f32) = sizes[i];
                let (x, y, tall) = if Self::TALL {
                    let (col, row) = ((i % 2) as f32, (i / 2) as f32);
                    let end = (l.cx + (i as f32 - 1.5) * 235., 1440.);
                    (lerp(l.cx + (col - 0.5) * 470., end.0, settle), lerp(l.cast_y + row * 530. - 30., end.1, settle), lerp(l.cast_h, 250., settle))
                } else {
                    (l.cx + (i as f32 - 1.5) * lerp(430., 350., settle), lerp(l.cast_y, 990., settle), lerp(l.cast_h, 300., settle))
                };
                let s = tall / 540.;
                let bob = 7. * (t * 2.1 + i as f32 * 1.3).sin();
                let side = if i % 2 == 0 { -1. } else { 1. };
                let y = y + (1. - p) * 260. + bob * 0.5;
                let name = 1. - seg(t, END_AT - 0.2, END_AT);
                Some(fframes::svgr!(<g opacity={out(seg(t, at, at + 0.15))}>
                    <ellipse cx={x} cy={y - 4. - bob * 0.5} rx={w * s * 0.4} ry={h * s * 0.05} fill={accents[i]} opacity="0.28" />
                    <g transform={format!("translate({x} {y}) rotate({})", side * 9. * (1. - p))}>
                        <image href={image.href()} x={-w * s / 2.} y={-h * s} width={w * s} height={h * s} />
                    </g>
                    <text x={x} y={y - bob * 0.5 + 62.} text-anchor="middle" font-family={SANS} font-weight="700" font-size="34" fill={INK} opacity={name}>{names[i]}</text>
                </g>))
            })
            .collect();
        let question = line(
            frame,
            ctx,
            t,
            Line {
                text: if Self::TALL {
                    "which one are you?"
                } else {
                    "Your last 14 days: which one are you?"
                },
                x: l.cx,
                y: l.cast_y - l.cast_h * if Self::TALL { 1.18 } else { 1.22 },
                size: if Self::TALL { l.title } else { 80. },
                at: CAST_AT + if Self::TALL { 0.3 } else { 0.05 },
                until: END_AT,
                gap: 0.08,
                centered: true,
            },
        );
        let days = if Self::TALL {
            line(
                frame,
                ctx,
                t,
                Line {
                    text: "Your last 14 days:",
                    x: l.cx,
                    y: l.cast_y - l.cast_h * 1.4,
                    size: l.title,
                    at: CAST_AT + 0.05,
                    until: END_AT,
                    gap: 0.06,
                    centered: true,
                },
            )
        } else {
            None
        };
        let word = pop(t, END_AT + 0.15);
        let command = out(seg(t, END_AT + 0.5, END_AT + 0.85));
        let (cw, cs) = if Self::TALL {
            (960., 37.)
        } else {
            (1060., 42.)
        };
        let cy = l.logo_y + if Self::TALL { 280. } else { 208. };
        let end = (t >= END_AT).then(|| {
            fframes::svgr!(<g>
                <text x={l.cx - l.logo * 1.75} y={l.logo_y + (1. - word) * 60.} font-family={SANS} font-weight="800" font-size={l.logo}
                    letter-spacing={-l.logo * 0.04} fill={INK} opacity={out(seg(t, END_AT + 0.15, END_AT + 0.35))}>"cogload"</text>
                <text x={l.cx} y={l.logo_y + 100.} text-anchor="middle" font-family={SANS} font-weight="400" font-size="46" fill={MUTED}
                    opacity={out(seg(t, END_AT + 0.35, END_AT + 0.7))}>"Wellbeing for Claude Code"</text>
                <g opacity={command} transform={Transform::translate(0., 30. * (1. - command))}>
                    <rect x={l.cx - cw / 2.} y={cy - 46.} width={cw} height="92" rx="20" fill={PANEL} stroke={hex(CALM)} stroke-width="2.5" />
                    <text x={l.cx} y={cy + cs * 0.35} text-anchor="middle" font-family={MONO} font-weight="500" font-size={cs} fill={INK}>"bunx @drakulavich/cogload@latest card"</text>
                </g>
                <text x={l.cx} y={cy + 108.} text-anchor="middle" font-family={SANS} font-weight="400" font-size="34" fill={MUTED}
                    opacity={out(seg(t, END_AT + 0.9, END_AT + 1.2))}>"Want the rest too? Install the plugin."</text>
            </g>)
        });
        Some(fframes::svgr!(<g>{people}{days}{question}{end}</g>))
    }
}

impl<const W: usize, const H: usize> Video for Promo<'_, W, H> {
    const FPS: usize = 30;
    const WIDTH: usize = W;
    const HEIGHT: usize = H;
    const BACKGROUND_COLOR: Color = Color::BLACK;

    fn duration(&self) -> Duration<'_> {
        Duration::Seconds(SECONDS)
    }

    fn audio(&self) -> AudioMap<'_> {
        AudioMap::from([AudioTrack::new("score.m4a", Second(0.)..Second(SECONDS))])
    }

    fn render_frame<'a>(&'a self, mut frame: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let t = frame.seconds();
        let (x, y, r, color) = self.dot(t);
        let glow = hex(color);
        let hit = 1. - seg(t, REST_AT, REST_AT + 0.5);
        let wash = 0.2 + 0.35 * if t >= REST_AT { hit } else { 0. };
        let reach = (W.max(H) as f32) * 0.55;
        let pile = self.pile(t);
        let week = self.week(&mut frame, ctx, t);
        let rest = self.rest(&mut frame, ctx, t, color);
        let cast = self.cast(&mut frame, ctx, t);
        fframes::svgr!(
            <svg xmlns="http://www.w3.org/2000/svg" width={W} height={H}>
                <defs>
                    <radialGradient id="glow">
                        <stop offset="0" stop-color={glow.clone()} stop-opacity="1" />
                        <stop offset="0.35" stop-color={glow.clone()} stop-opacity="0.35" />
                        <stop offset="1" stop-color={glow.clone()} stop-opacity="0" />
                    </radialGradient>
                </defs>
                <rect width={W} height={H} fill={BG} />
                <circle cx={x} cy={y} r={reach} fill="url(#glow)" opacity={wash} />
                {pile}
                {week}
                <circle cx={x} cy={y} r={r * 2.1} fill="url(#glow)" opacity="0.55" />
                <circle cx={x} cy={y} r={r} fill={glow} />
                {rest}
                {cast}
            </svg>
        )
    }
}
