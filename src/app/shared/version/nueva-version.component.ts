import { IonIcon } from '@ionic/angular';
import { Component, OnDestroy, OnInit, signal } from '@angular/core';

/**
 * Aviso de "hay una actualización": cada tanto (y al volver a la app) se revisa si se
 * publicó una versión con novedades, comparando la marca <meta name="jasta-aviso"> de
 * index.html (la última novedad, puesta al publicar) con la que está cargada. Si cambió,
 * aparece arriba un aviso con el botón para actualizar. Las publicaciones sin novedad
 * no cambian la marca y no avisan: esas se cargan solas, sin preguntar, al volver a la app
 * (si cambió el archivo principal y no se está llenando un pedido).
 */
@Component({
  selector: 'app-nueva-version',
  standalone: true,
  imports: [IonIcon],
  styles: [
    `
      .aviso { position: fixed; top: calc(10px + env(safe-area-inset-top)); left: 50%; transform: translateX(-50%); z-index: 200;
        display: flex; align-items: center; gap: 10px; max-width: calc(100vw - 24px); padding: 8px 8px 8px 16px; border-radius: 999px;
        background: var(--text); color: var(--bg); box-shadow: var(--shadow-pop); font-size: 14px; font-weight: 600; animation: baja 260ms var(--ease) both; }
      @keyframes baja { from { opacity: 0; transform: translate(-50%, -12px); } }
      .aviso span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .aviso button { flex-shrink: 0; height: 32px; padding: 0 14px; border: 0; border-radius: 999px; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
      .act { background: var(--oro); color: #1a1408; }
      .luego { background: transparent; color: inherit; opacity: .7; }
    `,
  ],
  template: `
    @if (hay()) {
      <div class="aviso" role="status">
        <span><ion-icon class="ico" name="sparkles" aria-hidden="true"></ion-icon>Nueva versión de Jasta</span>
        <button class="act" (click)="actualizar()">Actualizar</button>
        <button class="luego" (click)="luego()" aria-label="Recordar más tarde">Luego</button>
      </div>
    }
  `,
})
export class NuevaVersionComponent implements OnInit, OnDestroy {
  hay = signal(false);
  private actual = NuevaVersionComponent.principalCargado();
  /** Archivo principal cargado (main-XXXX.js): si en el servidor cambió, hay versión nueva */
  private codigo = document.querySelector<HTMLScriptElement>('script[src*="main-"]')?.getAttribute('src')?.match(/main-[\w-]+\.js/)?.[0] ?? null;
  private reloj?: ReturnType<typeof setInterval>;
  private callarHasta = 0;

  ngOnInit(): void {
    document.addEventListener('visibilitychange', this.alOcultarVolver);
    // Solo en la app publicada (en desarrollo la marca no se pone)
    if (!this.actual) return;
    this.reloj = setInterval(() => void this.revisar(), 5 * 60 * 1000);
    document.addEventListener('visibilitychange', this.alVolver);
  }

  ngOnDestroy(): void {
    document.removeEventListener('visibilitychange', this.alOcultarVolver);
    clearInterval(this.reloj);
    document.removeEventListener('visibilitychange', this.alVolver);
  }

  /**
   * El celular deja la app "congelada" en segundo plano: al volver después de mucho rato
   * (sesión vencida, conexiones muertas) a veces quedaba sin información. Pasados 20 minutos
   * se recarga sola, salvo que esté llenando o editando un pedido.
   */
  private ocultaDesde = 0;
  private alOcultarVolver = (): void => {
    if (document.visibilityState === 'hidden') {
      this.ocultaDesde = Date.now();
      return;
    }
    const llenando = /\/pedidos\/(nuevo|\d+\/editar)/.test(location.pathname);
    if (this.ocultaDesde && Date.now() - this.ocultaDesde > 20 * 60 * 1000 && !llenando) location.reload();
    this.ocultaDesde = 0;
  };

  private alVolver = (): void => {
    if (document.visibilityState === 'visible') void this.revisar(true);
  };

  private static principalCargado(): string | null {
    const marca = document.querySelector<HTMLMetaElement>('meta[name="jasta-aviso"]')?.content;
    return marca && marca !== 'dev' ? marca : null;
  }

  private async revisar(volviendo = false): Promise<void> {
    if (this.hay() || Date.now() < this.callarHasta) return;
    try {
      const r = await fetch('/index.html?v=' + Date.now(), { cache: 'no-store' });
      const html = await r.text();
      const nuevo = html.match(/name="jasta-aviso" content="([^"]+)"/)?.[1];
      if (nuevo && nuevo !== 'dev' && nuevo !== this.actual) this.hay.set(true);
      else if (volviendo && document.visibilityState === 'visible') {
        // Versión sin novedad: al volver a la app se carga sola (sin interrumpir un pedido a medio llenar)
        const codigo = html.match(/main-[\w-]+\.js/)?.[0];
        const llenando = /\/pedidos\/(nuevo|\d+\/editar)/.test(location.pathname);
        if (codigo && this.codigo && codigo !== this.codigo && !llenando) location.reload();
      }
    } catch {
      /* sin internet: se revisa la próxima vez */
    }
  }

  actualizar(): void {
    location.reload();
  }

  luego(): void {
    this.hay.set(false);
    this.callarHasta = Date.now() + 30 * 60 * 1000;
  }
}
