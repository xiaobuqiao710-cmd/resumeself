/**
 * 浏览器侧录音 → WAV（单声道 / 16-bit PCM / 16kHz）。
 *
 * 为什么不用 MediaRecorder：它给的是 webm/opus 容器，而 DeepSeek 的 ASR 只收
 * **16-bit PCM WAV 或 Ogg Opus**（按文件内容判断格式）。Chrome 的 MediaRecorder
 * 不支持 ogg，于是那条路必须在前端转码 —— 不如直接自己采 PCM：AudioContext 用
 * 16kHz 创建，浏览器负责重采样，ScriptProcessor 收样本，手写 44 字节 WAV 头即可。
 */

export const SAMPLE_RATE = 16000;
/** ASR 单次时长上限 120 秒 */
export const MAX_SECONDS = 120;
const BUFFER_SIZE = 4096;

export interface Recording {
  stop: () => Promise<Blob | null>;
  cancel: () => void;
  analyser: AnalyserNode;
}

function encodeWav(chunks: Float32Array[], sampleRate: number): Blob {
  let length = 0;
  for (const c of chunks) length += c.length;
  const buffer = new ArrayBuffer(44 + length * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);            // PCM
  view.setUint16(22, 1, true);            // 单声道
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, length * 2, true);
  let offset = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++) {
      const s = Math.max(-1, Math.min(1, c[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

/** 麦克风不可用时的中文原因（比浏览器原生英文报错有用得多） */
export function micErrorMessage(e: unknown): string {
  const name = (e as { name?: string })?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return '无法使用麦克风，请在浏览器地址栏的权限设置里允许访问';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return '未检测到麦克风设备';
  if (name === 'NotReadableError') return '麦克风被其它应用占用，关掉后重试';
  if (!window.isSecureContext) return '非 HTTPS 页面无法使用语音输入';
  return `语音输入启动失败：${(e as Error)?.message || name || '未知错误'}`;
}

export async function startRecording(onLimit: () => void): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  let context: AudioContext | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let processor: ScriptProcessorNode | undefined;
  let analyser: AnalyserNode | undefined;
  let released = false;
  const chunks: Float32Array[] = [];
  let timer = 0;

  const release = () => {
    if (released) return;
    released = true;
    window.clearTimeout(timer);
    if (processor) processor.onaudioprocess = null;
    for (const node of [processor, analyser, source]) {
      try { node?.disconnect(); } catch { /* 单个节点断开失败不能拦住麦克风释放 */ }
    }
    for (const track of stream.getTracks()) track.stop();
    void context?.close().catch(() => {});
  };

  try {
    context = new AudioContext({ sampleRate: SAMPLE_RATE });
    source = context.createMediaStreamSource(stream);
    processor = context.createScriptProcessor(BUFFER_SIZE, 1, 1);
    // 分析节点串在链路中间（原样透传）：WebKit 不处理没连到输出的分析节点
    analyser = context.createAnalyser();
    analyser.fftSize = 256;
    processor.onaudioprocess = (e) => {
      const data = e.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(data));
    };
    source.connect(processor);
    processor.connect(analyser);
    analyser.connect(context.destination);
    timer = window.setTimeout(onLimit, MAX_SECONDS * 1000);
  } catch (e) {
    release();
    throw e;
  }

  return {
    analyser: analyser!,
    stop: async () => {
      release();
      const all = chunks.filter((c) => c.length);
      if (!all.length) return null;
      return encodeWav(all, SAMPLE_RATE);
    },
    cancel: release,
  };
}

/** 播放一段音频 Blob，返回停止函数 */
export function playAudio(blob: Blob): { stop: () => void; done: Promise<void> } {
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  const done = audio.play().then(() => new Promise<void>((resolve) => {
    audio.onended = () => resolve();
    audio.onerror = () => resolve();
  })).catch(() => { /* 自动播放被拦截时静默失败 */ });
  return {
    stop: () => { audio.pause(); audio.src = ''; URL.revokeObjectURL(url); },
    done: done.finally(() => URL.revokeObjectURL(url)),
  };
}
