import { BASE_URL, requestJson } from './api/client';

export function catalogVideoUrl(path: string) {
  return path.startsWith('/api/parrilla/media/') ? `${BASE_URL}${path.slice('/api'.length)}` : path;
}

export interface MediaQuality {
  status: 'APROBADO_TECNICO' | 'OBSERVADO' | 'PENDIENTE' | 'RECHAZADO';
  checked_at?: string;
  issues: string[];
  duration_ms?: number;
  size_bytes?: number;
  extension?: string;
  format_name?: string | null;
  bit_rate?: number | null;
  video?: { codec_name?: string; profile?: string; width?: number; height?: number; display_aspect_ratio?: string; pix_fmt?: string; field_order?: string; avg_frame_rate?: string; bit_rate?: string } | null;
  audio?: { codec_name?: string; channels?: number; channel_layout?: string; sample_rate?: string; bit_rate?: string } | null;
  operator_note?: { text: string; author: string; updated_at: string };
  manual_approval?: { author: string; approved_at: string };
  rejection?: { text: string; author: string; updated_at: string };
}

export const qualityLabels = {
  APROBADO_TECNICO: 'Aprobado técnico',
  OBSERVADO: 'Observado',
  RECHAZADO: 'Rechazado',
  PENDIENTE: 'Pendiente',
};

export interface CatalogFile {
  id: string;
  titulo: string;
  ruta: string;
  duracion_ms: number;
  origen: string;
  disponible?: boolean;
  estado_mam?: string;
  formato?: string;
  resolucion?: string;
  observaciones?: string | null;
  nota_qc?: string | null;
  qc?: MediaQuality | null;
}

export const mediaHeaders = () => ({
  Accept: 'application/json',
  Authorization: 'Bearer ' + (localStorage.getItem('playout_token') || ''),
});

export type UploadProgress =
  | { phase: 'upload'; percent: number | null; bytesSent: number; totalBytes: number | null; updatedAt: number }
  | { phase: 'qc'; updatedAt: number };
export const catalogVideoSizeLimit = 500 * 1024 * 1024;

export function uploadProgressLabel(progress: UploadProgress, name: string) {
  if (progress.phase === 'qc') return `Archivo transferido. Analizando ${name}…`;
  return `Subiendo ${name}${progress.percent === null ? '…' : ` · ${progress.percent}%`}`;
}

export async function uploadCatalogVideo(
  file: File,
  programId?: number | null,
  onProgress?: (progress: UploadProgress) => void,
): Promise<CatalogFile> {
  if (!file.size) throw new Error('El archivo está vacío.');
  if (file.size > catalogVideoSizeLimit) throw new Error('El archivo supera el límite de 500 MB.');

  const form = new FormData();
  form.append('video', file);
  form.append('title', file.name.replace(/\.[^.]+$/, '').slice(0, 255) || 'Video');
  if (programId) form.append('program_id', String(programId));

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let transferred = false;
    let waitTimer: number | undefined;
    const resetWait = (milliseconds: number) => {
      window.clearTimeout(waitTimer);
      waitTimer = window.setTimeout(() => xhr.abort(), milliseconds);
    };
    xhr.open('POST', `${BASE_URL}/parrilla/archivos`);
    xhr.timeout = 15 * 60_000;
    Object.entries(mediaHeaders()).forEach(([name, value]) => xhr.setRequestHeader(name, value));
    const finishTransfer = () => {
      if (transferred) return;
      transferred = true;
      onProgress?.({ phase: 'qc', updatedAt: Date.now() });
      resetWait(120_000);
    };
    xhr.upload.onprogress = event => {
      if (transferred) return;
      const total = event.lengthComputable && event.total > 0 ? event.total : null;
      if (total !== null && event.loaded >= total) {
        finishTransfer();
        return;
      }
      resetWait(60_000);
      onProgress?.({
        phase: 'upload',
        percent: total === null ? null : Math.floor(100 * event.loaded / total),
        bytesSent: event.loaded,
        totalBytes: total,
        updatedAt: Date.now(),
      });
    };
    xhr.upload.onload = finishTransfer;
    xhr.onloadend = () => window.clearTimeout(waitTimer);
    xhr.onerror = () => reject(new Error('Se interrumpió la conexión durante la subida. Revisa el catálogo antes de volver a enviarla.'));
    xhr.ontimeout = xhr.onabort = () => reject(new Error(transferred
      ? 'El servidor no confirmó el análisis a tiempo. Actualiza el catálogo antes de volver a subir el archivo.'
      : 'La transferencia superó el tiempo de espera. Vuelve a intentar con una conexión estable.'));
    xhr.onload = () => {
      let result: (CatalogFile & { message?: string; errors?: Record<string, string[]> }) | undefined;
      try { result = JSON.parse(xhr.responseText); } catch { /* Some server errors are plain text. */ }
      if (xhr.status >= 200 && xhr.status < 300 && result?.id) {
        resolve(result);
        return;
      }
      const message = xhr.status === 401 ? 'Tu sesión expiró. Vuelve a iniciar sesión.'
        : xhr.status === 413 ? 'El servidor rechazó el tamaño del video.'
        : Object.values(result?.errors ?? {})[0]?.[0] || result?.message || `No se pudo guardar el video (HTTP ${xhr.status}).`;
      reject(new Error(message));
    };
    onProgress?.({ phase: 'upload', percent: null, bytesSent: 0, totalBytes: null, updatedAt: Date.now() });
    resetWait(60_000);
    xhr.send(form);
  });
}

export function searchCatalogVideos(query: string, signal?: AbortSignal) {
  return requestJson<CatalogFile[]>(`${BASE_URL}/parrilla/archivos?q=${encodeURIComponent(query)}`, { headers: mediaHeaders(), signal });
}

export function isReadyCatalogVideo(file: CatalogFile) {
  return file.disponible ?? (file.id.startsWith('mam:') || file.qc?.status === 'APROBADO_TECNICO');
}

export type AnalysisProgress = {
  percent: number;
  stage: 'starting' | 'checking' | 'reading' | 'saving';
};

type AnalysisEvent<File> =
  | (AnalysisProgress & { type: 'progress' })
  | { type: 'done'; file: File }
  | { type: 'error' };

export async function reanalyzeCatalogVideo<File>(id: number, onProgress: (progress: AnalysisProgress) => void): Promise<File> {
  const response = await fetch(`${BASE_URL}/parrilla/qc/${id}`, {
    method: 'POST',
    headers: { ...mediaHeaders(), Accept: 'application/x-ndjson' },
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok || !response.body) {
    throw new Error(response.status === 401 ? 'Tu sesión expiró. Vuelve a iniciar sesión.' : 'No se pudo iniciar el análisis.');
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += chunk.value;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line) as AnalysisEvent<File>;
        if (event.type === 'progress') onProgress(event);
        if (event.type === 'done') return event.file;
        if (event.type === 'error') throw new Error('No se pudo guardar el resultado del análisis.');
      }
    }
    throw new Error('Se perdió la respuesta del análisis. Actualiza el catálogo antes de volver a intentarlo.');
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
