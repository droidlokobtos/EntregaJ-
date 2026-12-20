import { getDownloadURL, getStorage, ref, uploadBytes } from 'firebase/storage';
import { app } from './firebase';

export interface CompressedImageResult {
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
}

export async function compressImageFile(
  file: File,
  maxDimension = 1200,
  initialQuality = 0.82
): Promise<CompressedImageResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Selecione um arquivo de imagem válido (JPG, PNG ou WebP).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Navegador sem suporte a canvas para compressão.');

    ctx.drawImage(img, 0, 0, width, height);

    let quality = initialQuality;
    let dataUrl = canvas.toDataURL('image/webp', quality);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }

    // Keep fallback compact if Storage bucket isn't available
    let blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Falha ao gerar arquivo comprimido.'))),
        'image/webp',
        quality
      );
    }).catch(async () => {
      return new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Falha ao gerar JPEG comprimido.'))),
          'image/jpeg',
          quality
        );
      });
    });

    // If fallback dataUrl is larger than 120KB, create a compact thumbnail dataUrl for Firestore-safe fallback
    if (dataUrl.length > 120000) {
      const fallbackCanvas = document.createElement('canvas');
      const fallbackScale = Math.min(1, 640 / Math.max(width, height));
      fallbackCanvas.width = Math.max(1, Math.round(width * fallbackScale));
      fallbackCanvas.height = Math.max(1, Math.round(height * fallbackScale));
      const fCtx = fallbackCanvas.getContext('2d');
      if (fCtx) {
        fCtx.drawImage(canvas, 0, 0, fallbackCanvas.width, fallbackCanvas.height);
        quality = 0.72;
        dataUrl = fallbackCanvas.toDataURL('image/jpeg', quality);
      }
    }

    return { blob, dataUrl, width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function uploadStoreMenuImage(
  file: File,
  storeId: string,
  folder: 'products' | 'theme' = 'products'
): Promise<string> {
  const compressed = await compressImageFile(file, 1200, 0.82);

  try {
    const storage = getStorage(app);
    const safeName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.webp`;
    const storageRef = ref(storage, `stores/${storeId}/${folder}/${safeName}`);
    await uploadBytes(storageRef, compressed.blob, {
      contentType: compressed.blob.type || 'image/webp',
      cacheControl: 'public, max-age=31536000',
    });
    return await getDownloadURL(storageRef);
  } catch (err) {
    console.warn('Firebase Storage indisponível; utilizando versão comprimida local:', err);
    if (compressed.dataUrl.length <= 145000) {
      return compressed.dataUrl;
    }
    throw new Error(
      'Não foi possível enviar a imagem para o Storage e o arquivo excedeu o limite compacto. Tente uma imagem menor ou informe uma URL.'
    );
  }
}

export async function uploadCourierImage(
  file: File,
  uid: string,
  folder: 'avatar' | 'proof' = 'avatar'
): Promise<string> {
  const compressed = await compressImageFile(file, 900, 0.78);

  try {
    const storage = getStorage(app);
    const safeName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.webp`;
    const storageRef = ref(storage, `couriers/${uid}/${folder}/${safeName}`);
    await uploadBytes(storageRef, compressed.blob, {
      contentType: compressed.blob.type || 'image/webp',
      cacheControl: 'public, max-age=31536000',
    });
    return await getDownloadURL(storageRef);
  } catch (err) {
    console.warn('Firebase Storage indisponível; utilizando versão comprimida local:', err);
    if (compressed.dataUrl.length <= 145000) {
      return compressed.dataUrl;
    }
    throw new Error(
      'Não foi possível enviar a imagem para o Storage e a foto excedeu 145 KB. Tente outra foto.'
    );
  }
}
