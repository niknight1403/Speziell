import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, stat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { validateUpload } from '../studio/validateUpload.js';
import { ShowcaseError } from '../showcase/showcaseService.js';

const exec = promisify(execFile);
export const MAX_INPUT = 4 * 1024 * 1024;
export const MAX_STORED = 3 * 1024 * 1024;
export const MAX_SECONDS = 12;
let videoRunning = false;
const invalid = () => new ShowcaseError(400, 'CRAFT_INVALID_MEDIA');
export function decodeMedia(value: string) {
  if (!value.length || value.length > Math.ceil(MAX_INPUT / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4) throw invalid();
  const data = Buffer.from(value, 'base64');
  if (data.length > MAX_INPUT || data.toString('base64') !== value) throw invalid();
  return data;
}
export async function cleanCraftMedia(input: Buffer, mime: 'image/jpeg' | 'video/mp4') {
  if (!input.length || input.length > MAX_INPUT) throw invalid();
  if (mime === 'image/jpeg') {
    const image = await validateUpload(input);
    if (!image || image.mime !== mime || image.data.length > MAX_STORED) throw invalid();
    return image.data;
  }
  // Accept a single bounded MP4 video, not arbitrary playlist/container input.
  if (input.length < 16 || input.subarray(4, 8).toString('ascii') !== 'ftyp') throw invalid();
  if (videoRunning) throw new ShowcaseError(503, 'FILE_BUSY');
  videoRunning = true;
  let dir: string | undefined;
  try {
    dir = await mkdtemp(join(tmpdir(), 'speziell-clip-'));
    const src = join(dir, 'input.mp4'), dest = join(dir, 'clean.mp4');
    await writeFile(src, input, { mode: 0o600, flag: 'wx' });
    // Force the parser and restrict protocols. No user-controlled path or filter.
    const { stdout } = await exec('ffprobe', ['-v','error','-max_alloc','67108864','-protocol_whitelist','file,pipe','-f','mov','-enable_drefs','0','-use_absolute_path','0','-show_entries','format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,duration','-of','json',src], { timeout: 5000, maxBuffer: 64 * 1024 });
    const info = JSON.parse(stdout);
    const videos = (info.streams ?? []).filter((s: {codec_type:string}) => s.codec_type === 'video');
    const v = videos[0];
    const duration = Number(info.format?.duration);
    const [num,den] = String(v?.avg_frame_rate ?? '').split('/').map(Number);
    const fps = (num ?? 0) / (den ?? 0);
    if (videos.length !== 1 || !v || !['h264','hevc'].includes(v.codec_name) || !Number.isFinite(duration) || duration <= 0 || duration > MAX_SECONDS ||
      !Number.isFinite(fps) || fps <= 0 || fps > 60 || !Number.isInteger(v.width) || !Number.isInteger(v.height) || v.width < 2 || v.height < 2 || v.width > 1920 || v.height > 1920 || v.width * v.height > 2073600) throw invalid();
    // Re-encode pixels, remove audio, GPS, metadata, extra tracks and chapters.
    // This is a muted visual work sample, not the original recording.
    await exec('ffmpeg', ['-nostdin','-v','error','-xerror','-max_alloc','67108864','-protocol_whitelist','file,pipe','-f','mov','-enable_drefs','0','-use_absolute_path','0','-threads','1','-i',src,'-map','0:v:0','-an','-sn','-dn','-map_metadata','-1','-map_chapters','-1','-filter_threads','1','-vf',"scale='min(960,iw)':'min(960,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,fps=24",'-c:v','libx264','-preset','veryfast','-crf','25','-maxrate','1400k','-bufsize','1400k','-pix_fmt','yuv420p','-threads','1','-t',String(MAX_SECONDS),'-movflags','+faststart',dest], { timeout: 18000, maxBuffer: 64 * 1024 });
    const size = (await stat(dest)).size;
    if (size < 256 || size > MAX_STORED) throw invalid();
    const output = await readFile(dest);
    // Verify the output has an actual decoded video stream and no other stream.
    const result = await exec('ffprobe',['-v','error','-protocol_whitelist','file,pipe','-show_entries','format=duration:stream=codec_name,codec_type,width,height','-of','json',dest],{timeout:5000,maxBuffer:64*1024});
    const verified=JSON.parse(result.stdout);
    if (verified.streams?.length!==1 || verified.streams[0]?.codec_type!=='video' || verified.streams[0]?.codec_name!=='h264' || !(Number(verified.format?.duration)>0) || Number(verified.format?.duration)>MAX_SECONDS+0.05) throw invalid();
    return output;
  } catch (error) {
    if (error instanceof ShowcaseError) throw error;
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ShowcaseError(503, 'CRAFT_VIDEO_UNAVAILABLE');
    throw invalid();
  } finally {
    videoRunning = false;
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
