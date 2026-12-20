# The promo video

Twenty seconds, drawn in Rust with [fframes](https://github.com/dmtrKovalenko/fframes) 1.5.0: `src/lib.rs` holds every scene. The week and its peak of 87 are the synthetic fixture's (`tests/fixtures/busy-week`), the texts in the rest are the plugin's own. Fonts and characters in `media/` come from `assets/`, the sound from `scripts/promo-score.ts`.

Needs Rust 1.100 and, on macOS, `brew install pkg-config ffmpeg x264 x265 opus nasm ninja`. From this directory:

```bash
cargo run --release -- preview                                   # watch it
cargo run --release -- render -o ../promo.mp4                    # 1920x1080
cargo run --release -- --tall render -o ~/Downloads/promo-tall.mp4  # 1080x1920, for social networks; not in git
```

The README's WebP is made from `promo.mp4` as in step 2 of `assets/demo.tape`, at 800 pixels wide.
