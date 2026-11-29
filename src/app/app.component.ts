import { Component, Injector, OnDestroy, OnInit, inject } from '@angular/core';
import { ThemeService } from './core/services/theme.service';
import { IonApp, IonRouterOutlet } from '@ionic/angular';
import { VisorComponent } from './shared/visor/visor.component';
import { NuevaVersionComponent } from './shared/version/nueva-version.component';
import { activarArrastreDeHojas } from './shared/arrastrar-hojas';
import { registrarIconos } from './shared/iconos';
import { activarCopiadoVisual } from './shared/animar/animar';
import { sinMini } from './shared/formato';

@Component({
  selector: 'app-root',
  template: `<ion-app><ion-router-outlet></ion-router-outlet><app-visor></app-visor><app-nueva-version></app-nueva-version></ion-app>`,
  imports: [IonApp, IonRouterOutlet, VisorComponent, NuevaVersionComponent],
})
export class AppComponent implements OnInit, OnDestroy {
  constructor() {
    registrarIconos();
    activarCopiadoVisual();
    // El service worker controla toda la app: así se puede abrir sin señal (si el servidor lo permite)
    if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/assets/sw-push.js', { scope: '/' }).catch(() => undefined);
  }

  private timer?: ReturnType<typeof setTimeout>;
  private quitarArrastre?: () => void;

  // iPhone: al cerrar el teclado Safari a veces deja la página corrida hacia
  // arriba (con el body fijo de Ionic) y los toques caen en el lugar
  // equivocado, como si la app se trabara. Al salir de un campo se devuelve.
  private alSalirDeCampo = (): void => {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const activo = document.activeElement;
      const enCampo = activo instanceof HTMLInputElement || activo instanceof HTMLTextAreaElement || activo instanceof HTMLSelectElement;
      if (!enCampo && (window.scrollY !== 0 || window.scrollX !== 0)) window.scrollTo(0, 0);
    }, 120);
  };

  // Si una miniatura no existe (fotos viejas o recién subidas), se muestra la foto original
  private sinMini = (e: Event): void => {
    const img = e.target;
    const original = img instanceof HTMLImageElement ? sinMini(img.src) : null;
    if (original) (img as HTMLImageElement).src = original;
  };

  private injector = inject(Injector);

  ngOnInit(): void {
    // Modo claro u oscuro desde el arranque (así el login también sale oscuro). Las páginas de los
    // clientes (catálogo, seguimiento, pago) tienen su propio diseño y no lo usan.
    if (!/^\/(tienda|seguimiento|pago)(\/|$)/.test(location.pathname)) this.injector.get(ThemeService);
    document.addEventListener('error', this.sinMini, true);
    document.addEventListener('focusout', this.alSalirDeCampo);
    this.quitarArrastre = activarArrastreDeHojas();
  }

  ngOnDestroy(): void {
    document.removeEventListener('error', this.sinMini, true);
    document.removeEventListener('focusout', this.alSalirDeCampo);
    this.quitarArrastre?.();
  }
}
