import { SUPABASE_URL, SUPABASE_KEY } from '../config.js';

let clientInstance = null;

function loadScript(src, timeoutMs = 7000) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timer = setTimeout(() => {
      script.remove();
      reject(new Error('Таймаут загрузки библиотеки'));
    }, timeoutMs);
    script.src = src;
    script.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    script.onerror = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error('Ошибка сети при загрузке Supabase'));
    };
    document.head.appendChild(script);
  });
}

async function ensureSupabaseLibrary() {
  if (window.supabase?.createClient) return;
  const cdns = [
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2',
    'https://unpkg.com/@supabase/supabase-js@2/dist/umd/supabase.js'
  ];
  for (const url of cdns) {
    try {
      await loadScript(url, 7000);
      if (window.supabase?.createClient) return;
    } catch (e) {}
  }
  throw new Error('Не удалось загрузить библиотеку Supabase. Проверьте интернет.');
}

export async function getDb() {
  if (clientInstance) return clientInstance;
  await ensureSupabaseLibrary();
  clientInstance = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  return clientInstance;
}

export function withTimeout(promise, ms = 12000, errorText = 'Превышено время ожидания') {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(errorText)), ms))
  ]);
}

export function compressImage(file, maxSide = 1280, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxSide || height > maxSide) {
        if (width >= height) {
          height = Math.round((height * maxSide) / width);
          width = maxSide;
        } else {
          width = Math.round((width * maxSide) / height);
          height = maxSide;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        blob => (blob ? resolve(blob) : reject(new Error('Не удалось сжать изображение'))),
        'image/jpeg',
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Не удалось прочитать изображение'));
    };
    img.src = url;
  });
}
