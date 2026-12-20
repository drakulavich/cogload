use fframes::{EncoderOptions, RenderOptions, StaticMediaProvider, cli, cli::clap};
#[cfg(all(
    not(test),
    feature = "dynamic-linking",
    any(target_os = "macos", target_os = "linux"),
    not(target_feature = "crt-static"),
))]
use fframes_dylib as _;
use fframes_skia_renderer::{SkiaFFramesRenderer, SkiaPipelineConfig, metal::SkiaMetalCtx};
use std::process::ExitCode;
use video::{Promo, PromoMedia};

#[derive(Debug, clap::Args)]
struct PromoArgs {
    /// The 1080x1920 cut for social networks instead of the 1920x1080 one
    #[arg(long, global = true)]
    tall: bool,
}

fn run<const W: usize, const H: usize>(args: cli::Cli<PromoArgs>) -> ExitCode {
    let media = PromoMedia::prepare().expect("media");
    let video = Promo::<W, H>::new(&media);
    let gpu = SkiaMetalCtx::new(W, H).expect("GPU context");
    cli::new(
        &video,
        RenderOptions {
            media: Some(&media),
            video_encoder_options: EncoderOptions {
                preferred_encoder: Some("libx264"),
                codec_params: Some(&[("crf", "20"), ("preset", "slow"), ("tune", "animation")]),
                ..Default::default()
            },
            ..Default::default()
        },
    )
    .args(args)
    .backend(
        SkiaFFramesRenderer::new_metal(&gpu, SkiaPipelineConfig::default()).expect("skia renderer"),
    )
    .preview(fframes_native_player::cli_preview)
    .run()
}

fn main() -> ExitCode {
    let args = cli::parse::<PromoArgs>();
    if args.app.tall {
        run::<1080, 1920>(args)
    } else {
        run::<1920, 1080>(args)
    }
}
