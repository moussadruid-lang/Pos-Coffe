import { getSupabaseClient } from './supabaseClient';
import { generateUuidV4 } from './crypto';

export type ImageUploadKind = 'product' | 'logo' | 'cover';

const IMAGE_CONSTRAINTS: Record<ImageUploadKind, { maxWidth: number; maxBytes: number }> = {
  product: { maxWidth: 400, maxBytes: 60 * 1024 },
  logo: { maxWidth: 256, maxBytes: 45 * 1024 },
  cover: { maxWidth: 960, maxBytes: 60 * 1024 },
};

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('تعذر قراءة ملف الصورة'));
    };
    img.src = objectUrl;
  });
}

function canvasToWebpBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('فشل ضغط الصورة إلى WebP'));
          return;
        }
        resolve(blob);
      },
      'image/webp',
      quality
    );
  });
}

/**
 * Compresses any uploaded image locally via Canvas to WebP under strict dimension & byte limits.
 * Never persists Base64 inside database tables.
 */
export async function compressImageToWebp(
  file: File,
  kind: ImageUploadKind
): Promise<{ blob: Blob; width: number; height: number; byteSize: number }> {
  const { maxWidth, maxBytes } = IMAGE_CONSTRAINTS[kind];
  const img = await loadImageFromFile(file);

  const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.drawImage(img, 0, 0, width, height);

  let quality = 0.82;
  let blob = await canvasToWebpBlob(canvas, quality);

  while (blob.size > maxBytes && quality > 0.32) {
    quality -= 0.1;
    blob = await canvasToWebpBlob(canvas, quality);
  }

  // If still above budget on complex cover photo, step down resolution once
  if (blob.size > maxBytes && width > 320) {
    const smallerCanvas = document.createElement('canvas');
    smallerCanvas.width = Math.round(width * 0.78);
    smallerCanvas.height = Math.round(height * 0.78);
    const sCtx = smallerCanvas.getContext('2d');
    if (sCtx) {
      sCtx.drawImage(canvas, 0, 0, smallerCanvas.width, smallerCanvas.height);
      blob = await canvasToWebpBlob(smallerCanvas, 0.72);
      return {
        blob,
        width: smallerCanvas.width,
        height: smallerCanvas.height,
        byteSize: blob.size,
      };
    }
  }

  return { blob, width, height, byteSize: blob.size };
}

/**
 * Compresses image locally to WebP (< 60KB) and uploads directly to Supabase Storage (`tenant-assets`).
 * Returns public URL only — Base64 is never stored in tables.
 */
export async function uploadTenantAssetImage(
  file: File,
  tenantId: string,
  kind: ImageUploadKind
): Promise<{ url: string; byteSize: number; uploadedToCloud: boolean }> {
  const compressed = await compressImageToWebp(file, kind);
  const client = getSupabaseClient();

  if (!client || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    // Store temporary local object URL for immediate UI preview without polluting DB tables with Base64
    const localBlobUrl = URL.createObjectURL(compressed.blob);
    return {
      url: localBlobUrl,
      byteSize: compressed.byteSize,
      uploadedToCloud: false,
    };
  }

  const filePath = `${tenantId}/${kind}/${generateUuidV4()}.webp`;
  const { error } = await client.storage.from('tenant-assets').upload(filePath, compressed.blob, {
    contentType: 'image/webp',
    upsert: true,
    cacheControl: '2592000',
  });

  if (error) {
    throw new Error(`فشل رفع الصورة السحابي: ${error.message}`);
  }

  const { data } = client.storage.from('tenant-assets').getPublicUrl(filePath);
  return {
    url: data.publicUrl,
    byteSize: compressed.byteSize,
    uploadedToCloud: true,
  };
}
