/**
 * Lector de QR del video: el del celular (BarcodeDetector, Android y Chrome) si existe;
 * si no (iPhone), jsQR sobre el cuadro de la cámara, probando también el centro ampliado.
 */
export async function crearLector(): Promise<(v: HTMLVideoElement) => Promise<string | null>> {
  const BD = (globalThis as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): { detect(s: CanvasImageSource): Promise<{ rawValue: string }[]> }; getSupportedFormats?(): Promise<string[]> } }).BarcodeDetector;
  if (BD) {
    try {
      const formatos = (await BD.getSupportedFormats?.()) ?? [];
      if (formatos.includes('qr_code')) {
        const d = new BD({ formats: ['qr_code'] });
        return async (v) => (await d.detect(v))[0]?.rawValue ?? null;
      }
    } catch { /* se usa jsQR */ }
  }
  const jsQR = (await import('jsqr')).default;
  const lienzo = document.createElement('canvas');
  const ctx = lienzo.getContext('2d', { willReadFrequently: true })!;
  let vuelta = 0;
  return async (v) => {
    const w = v.videoWidth, h = v.videoHeight;
    if (!w || !h) return null;
    // Un cuadro entero (reducido) y, una vuelta sí y otra no, el centro sin reducir (QR pequeños o lejos)
    const centro = vuelta++ % 2 === 1;
    const lado = Math.min(w, h);
    const sx = centro ? (w - lado * 0.6) / 2 : 0, sy = centro ? (h - lado * 0.6) / 2 : 0;
    const sw = centro ? lado * 0.6 : w, sh = centro ? lado * 0.6 : h;
    const escala = Math.min(1, 720 / Math.max(sw, sh));
    lienzo.width = Math.round(sw * escala);
    lienzo.height = Math.round(sh * escala);
    ctx.drawImage(v, sx, sy, sw, sh, 0, 0, lienzo.width, lienzo.height);
    const img = ctx.getImageData(0, 0, lienzo.width, lienzo.height);
    return jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
  };
}
