/**
 * 附件处理：图片走 vision（base64 内联），文档走 OCR 取文本。
 *
 * 两条路的分工不是随意的：
 *  · 图片：deepseek-flash 本身能"看"像素（图表、截图、手写都行），OCR 只会把
 *    版面和图例丢掉，反而变差。
 *  · 文档：声明联网搜索后（deepseek_web_search），Messages 接口的 document 块会
 *    返回 400 —— 扩展模式只接受图片块。所以 PDF/Word/PPT 必须先 OCR 成文本，
 *    再作为普通文本拼进用户消息。
 *  · 纯文本 / md / csv / json：本地直接读，不花一分钱也不上传。
 */
import type { AiConfig } from '../lib/ai';
import { cleanOcrText, ocrFile } from './client';

export type AttKind = 'image' | 'document' | 'text';

export interface Attachment {
  id: string;
  name: string;
  size: number;
  kind: AttKind;
  /** 图片：data URL 用的 media type */
  mediaType?: string;
  /** 图片：base64（不含前缀） */
  base64?: string;
  /** 文档/文本：已抽出的正文 */
  text?: string;
  /** OCR 页数，用于提示花了多少钱 */
  pages?: number;
  status: 'reading' | 'ready' | 'failed';
  error?: string;
}

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp)$/i;
const DOC_EXT = /\.(pdf|docx?|pptx?|wps)$/i;
const TEXT_EXT = /\.(txt|md|markdown|csv|json|ya?ml|html?|xml|log)$/i;

export const ACCEPT = [
  'image/png', 'image/jpeg', 'image/webp', 'image/gif',
  'application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain', 'text/markdown', 'text/csv', 'application/json',
].join(',');

export function kindOf(file: File): AttKind | null {
  const n = file.name || '';
  if (IMAGE_EXT.test(n) || /^image\//.test(file.type)) return 'image';
  if (DOC_EXT.test(n) || /pdf|msword|officedocument\.(word|presentation)|ms-powerpoint/.test(file.type)) return 'document';
  if (TEXT_EXT.test(n) || /^text\/|json/.test(file.type)) return 'text';
  return null;
}

/** 单个文件上限：图片 20MB（vision 单图上限 32MiB，留出压缩余量）、文档 100MB（OCR 上限） */
export function sizeLimit(kind: AttKind): number {
  return kind === 'document' ? 100 * 1024 * 1024 : 20 * 1024 * 1024;
}

const b64 = (buf: Uint8Array) => {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < buf.length; i += CHUNK) bin += String.fromCharCode(...buf.subarray(i, i + CHUNK));
  return btoa(bin);
};

/** 图片压到长边 1568px：官方按约 1300×1300 重采样计 token，再大只是白花流量 */
async function toBase64Image(file: File): Promise<{ mediaType: string; base64: string }> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) {
    // 少数格式（如 TIFF/BMP）createImageBitmap 解不了：原样上传，交给服务端判格式
    const buf = new Uint8Array(await file.arrayBuffer());
    return { mediaType: file.type || 'image/png', base64: b64(buf) };
  }
  const max = 1568;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('当前浏览器不支持 Canvas，无法处理图片');
  }
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  // GIF 动图会被压成首帧静态图 —— 对话场景下第一帧足够，也避免几 MB 的动图撑爆请求体
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.86));
  if (!blob) throw new Error('图片编码失败');
  const buf = new Uint8Array(await blob.arrayBuffer());
  return { mediaType: 'image/jpeg', base64: b64(buf) };
}

export async function prepareAttachment(
  file: File,
  cfg: AiConfig,
  onStage?: (stage: string) => void,
): Promise<Attachment> {
  const kind = kindOf(file);
  const id = `f_${Math.random().toString(36).slice(2, 10)}`;
  const base: Attachment = { id, name: file.name, size: file.size, kind: kind || 'text', status: 'reading' };
  if (!kind) {
    return { ...base, status: 'failed', error: '暂不支持这个格式' };
  }
  if (file.size > sizeLimit(kind)) {
    return { ...base, status: 'failed', error: `超过 ${Math.round(sizeLimit(kind) / 1024 / 1024)}MB 上限` };
  }
  try {
    if (kind === 'image') {
      onStage?.('压缩图片');
      const img = await toBase64Image(file);
      return { ...base, status: 'ready', mediaType: img.mediaType, base64: img.base64 };
    }
    if (kind === 'text') {
      onStage?.('读取文本');
      const text = await file.text();
      return { ...base, status: 'ready', text: text.slice(0, 200_000) };
    }
    onStage?.('识别文档（可能要十几秒）');
    const out = await ocrFile(cfg, file);
    const text = cleanOcrText(out.text);
    if (!text) return { ...base, status: 'failed', error: '没识别出文字（可能是纯图片型 PDF，请改传图片）' };
    return {
      ...base, status: 'ready', pages: out.pageCount,
      text: out.truncated ? `${text}\n\n（文档较长，末尾部分未完整识别）` : text,
    };
  } catch (e) {
    return { ...base, status: 'failed', error: (e as Error).message || '处理失败' };
  }
}
