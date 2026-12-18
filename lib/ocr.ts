import {
  AlphaAction,
  ImageMagick,
  initializeImageMagick,
  MagickColors,
  MagickError,
  MagickFormat,
  MagickReadSettings,
  type IMagickImageCollection,
} from "@imagemagick/magick-wasm";
import { readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createWorker, OEM, PSM } from "tesseract.js";

const [scratch, ...files] = process.argv.slice(2);
await initializeImageMagick(
  readFileSync(new URL(import.meta.resolve("@imagemagick/magick-wasm/magick.wasm"))),
);

// Tesseract expects all languages under one path. The scanner owns this per-run directory.
symlinkSync(
  fileURLToPath(import.meta.resolve("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz")),
  join(scratch, "eng.traineddata.gz"),
);
symlinkSync(
  fileURLToPath(import.meta.resolve("@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz")),
  join(scratch, "deu.traineddata.gz"),
);
const worker = await createWorker("eng+deu", OEM.LSTM_ONLY, {
  langPath: scratch,
  cacheMethod: "none",
});

async function readOcrFrames(frames: IMagickImageCollection) {
  if (!frames.length) return undefined;
  const format = frames[0].format;
  if (format === MagickFormat.Gif || format === MagickFormat.WebP) frames.coalesce();
  const lines: string[] = [];
  for (const frame of frames) {
    frame.autoOrient();
    const grounds = frame.isOpaque
      ? [MagickColors.White]
      : [MagickColors.White, MagickColors.Black];
    if (Math.max(frame.width, frame.height) > 2400) frame.resize(2400, 2400);
    for (const ground of grounds) {
      const pixels = frame.clone((image) => {
        image.backgroundColor = ground;
        image.alpha(AlphaAction.Remove);
        return image.write(MagickFormat.Pgm, (bytes) => Buffer.from(bytes));
      });
      const { data } = await worker.recognize(pixels);
      lines.push(data.text);
    }
  }
  return lines.join("\n");
}

try {
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
  for (const file of files) {
    const settings = new MagickReadSettings(
      /\.ico$/i.test(file) ? { format: MagickFormat.Ico } : {},
    );
    try {
      const text = await ImageMagick.readCollection(readFileSync(file), settings, readOcrFrames);
      if (text !== undefined) console.log(`== ${file}\n${text}`);
    } catch (error) {
      // As with Vision, no block means the whole image is refused and remains uncached.
      if (!(error instanceof MagickError)) throw error;
    }
  }
} finally {
  await worker.terminate();
}
