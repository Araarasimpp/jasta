import { Component, ElementRef, EventEmitter, OnDestroy, OnInit, Output, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonIcon } from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  alertCircleOutline, arrowBackOutline, bicycleOutline, checkmarkOutline, closeOutline, cubeOutline, logoWhatsapp,
  qrCodeOutline, searchOutline, shieldCheckmarkOutline, storefrontOutline,
} from 'ionicons/icons';
import { SupabaseService } from '../../core/services/supabase.service';
import { ComprobantesInputComponent } from '../comprobantes/comprobantes-input.component';
import { PesosDirective } from '../pesos/pesos.directive';
import { crearEnvioDevolucion } from '../rotulo/rotulo-devolucion';
import { crearLector } from '../lector-qr';
import { pedirCamara, soltarCamara } from '../medios';
import { enlaceWhatsapp } from '../whatsapp';
import { mensajeError, pesos } from '../formato';
import { formatoFechaCO } from '../fecha-colombia';
import { ToastService } from '../toast/toast.service';

interface ItemCompra {
  id: number;
  nombre: string;
  color: string | null;
  talla: string | null;
  cantidad: number;
  precio_venta: number;
  imagen: string | null;
  garantia_abierta: boolean;
}

interface Compra {
  id: number;
  canal: string;
  fecha: string;
  cliente: string;
  telefono: string | null;
  direccion: string | null;
  barrio: string | null;
  valor_domicilio: number | null;
  total: number;
  seguimiento: string | null;
  items: ItemCompra[];
}

type Paso = 'compra' | 'producto' | 'falla' | 'entrega' | 'listo';
const PASOS: { id: Paso; label: string }[] = [
  { id: 'compra', label: 'Compra' },
  { id: 'producto', label: 'Producto' },
  { id: 'falla', label: 'Falla' },
  { id: 'entrega', label: 'Entrega' },
];

const FALLAS = [
  'No prende', 'No carga', 'Se apaga solo', 'Falla la pantalla', 'No suena', 'No conecta',
  'Llegó roto', 'Hace un ruido raro', 'Se calienta', 'Otra falla',
];

/**
 * Registrar una garantía paso a paso, pensado para el local: se busca la compra (escaneando
 * el QR del ticket o del rótulo, o con el teléfono, el nombre o el número), se toca el
 * producto, se marca qué le pasa (con fotos si se quiere) y cómo vuelve al cliente.
 * Al final se le puede avisar al cliente por WhatsApp con el enlace para seguir su garantía.
 */
@Component({
  selector: 'app-garantia-facil',
  standalone: true,
  imports: [FormsModule, IonIcon, ComprobantesInputComponent, PesosDirective],
  styles: [
    `
      .gf { position: fixed; inset: 0; z-index: 201; display: flex; flex-direction: column; background: var(--surface);
        padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom); }
      /* Con el tema de vidrio: casi sólido y desenfocado, para leer bien encima del fondo */
      :host-context(body.vidrio) .gf { background: rgba(var(--vd-rgb), .9); -webkit-backdrop-filter: blur(28px) saturate(1.3); backdrop-filter: blur(28px) saturate(1.3); }
      :host-context(body.vidrio) .pie { background: transparent; }
      @media (min-width: 761px) {
        .gf { inset: 4vh auto; left: 50%; width: min(620px, 94vw); transform: translateX(-50%); border-radius: 22px;
          box-shadow: 0 24px 80px rgba(0, 0, 0, .28); overflow: hidden; background: var(--surface); }
        .fondo { position: fixed; inset: 0; z-index: 200; border: 0; background: rgba(0, 0, 0, .35); cursor: default; }
      }
      .top { display: flex; align-items: center; gap: 8px; padding: 12px 14px 6px; }
      .top h2 { flex: 1; margin: 0; font-size: 17px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
      .top h2 ion-icon { color: var(--oro-texto, var(--accent)); font-size: 20px; }
      .ic { width: 40px; height: 40px; display: grid; place-items: center; border: 0; border-radius: 12px; background: var(--surface-2);
        color: var(--text); font-size: 20px; cursor: pointer; }
      .ic:disabled { visibility: hidden; }
      .pasos { display: flex; gap: 6px; padding: 4px 16px 10px; }
      .pasos div { flex: 1; display: flex; flex-direction: column; gap: 5px; font-size: 11.5px; color: var(--text-muted); }
      .pasos i { display: block; height: 4px; border-radius: 4px; background: var(--border-strong); transition: background .35s ease; }
      .pasos .hecho i, .pasos .actual i { background: var(--accent); }
      .pasos .actual { color: var(--accent); font-weight: 650; }
      .cuerpo { flex: 1; overflow-y: auto; padding: 6px 16px 18px; }
      .anim { animation: entra .32s cubic-bezier(.2, .8, .2, 1); }
      .anim.atras { animation-name: entra-atras; }
      @keyframes entra { from { opacity: 0; transform: translateX(28px); } to { opacity: 1; transform: none; } }
      @keyframes entra-atras { from { opacity: 0; transform: translateX(-28px); } to { opacity: 1; transform: none; } }
      .pregunta { margin: 4px 0 12px; font-size: 21px; font-weight: 750; letter-spacing: -.01em; line-height: 1.2; }
      .sub { margin: -6px 0 14px; font-size: 13.5px; color: var(--text-soft); }
      .gf-buscar { display: flex; gap: 8px; }
      .gf-buscar label { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; height: 52px; padding: 0 14px; border: 1.5px solid var(--border-strong);
        border-radius: 14px; background: var(--surface); }
      .gf-buscar label:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-wash); }
      .gf-buscar label ion-icon { font-size: 20px; color: var(--text-muted); }
      .gf-buscar input { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: none; color: var(--text); font: inherit; font-size: 16px; }
      .escanear { flex: none; height: 52px; padding: 0 16px; display: flex; align-items: center; gap: 8px; border: 0; border-radius: 14px;
        background: var(--accent); color: var(--on-accent, #fff); font: inherit; font-size: 14.5px; font-weight: 650; cursor: pointer; }
      .escanear ion-icon { font-size: 22px; }
      .camara { position: relative; margin-top: 12px; border-radius: 16px; overflow: hidden; background: #000; aspect-ratio: 4 / 3; }
      .camara video { width: 100%; height: 100%; object-fit: cover; display: block; }
      .camara .marco { position: absolute; inset: 18% 22%; border: 3px solid rgba(255, 255, 255, .9); border-radius: 18px; box-shadow: 0 0 0 999px rgba(0, 0, 0, .35); }
      .camara .marco::after { content: ''; position: absolute; left: 6%; right: 6%; height: 2px; top: 50%; background: var(--accent); animation: barre 1.6s ease-in-out infinite; }
      @keyframes barre { 0%, 100% { transform: translateY(-60px); } 50% { transform: translateY(60px); } }
      .camara p { position: absolute; left: 0; right: 0; bottom: 10px; margin: 0; text-align: center; color: #fff; font-size: 13px; text-shadow: 0 1px 4px rgba(0,0,0,.6); }
      .camara button { position: absolute; top: 10px; right: 10px; }
      .titulo-lista { margin: 18px 0 8px; font-size: 12.5px; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; color: var(--text-muted); }
      .compras { display: flex; flex-direction: column; gap: 8px; }
      .compra { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 12px; align-items: center; width: 100%; padding: 12px 14px;
        border: 1px solid var(--border); border-radius: 14px; background: var(--surface); color: var(--text); font: inherit; text-align: left; cursor: pointer;
        transition: transform .12s ease, border-color .15s ease; }
      .compra:active { transform: scale(.985); }
      .compra:hover { border-color: var(--accent); }
      .compra .num { grid-row: span 2; width: 50px; height: 50px; display: grid; place-items: center; border-radius: 12px; background: var(--surface-2);
        font-family: var(--mono-font); font-size: 12.5px; font-weight: 700; color: var(--text-soft); }
      .compra strong { font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .compra small { font-size: 12.5px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .vacio { margin: 18px 0; text-align: center; color: var(--text-soft); font-size: 14px; }
      .cargando { display: flex; flex-direction: column; gap: 8px; }
      .cargando i { height: 72px; border-radius: 14px; background: var(--surface-2); animation: late 1.2s ease-in-out infinite; }
      @keyframes late { 50% { opacity: .5; } }
      .cliente { display: flex; align-items: center; gap: 10px; margin: 0 0 14px; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); font-size: 13.5px; }
      .cliente strong { font-size: 14.5px; }
      .cliente button { margin-left: auto; border: 0; background: none; color: var(--accent); font: inherit; font-weight: 600; cursor: pointer; }
      .productos { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
      .prod { position: relative; display: flex; flex-direction: column; padding: 0; border: 2px solid var(--border); border-radius: 16px; background: var(--surface);
        color: var(--text); font: inherit; text-align: left; overflow: hidden; cursor: pointer; transition: border-color .15s ease, transform .12s ease; }
      .prod:active { transform: scale(.98); }
      .prod.on { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-wash); }
      .prod:disabled { opacity: .55; cursor: default; }
      .prod .img { aspect-ratio: 1; display: grid; place-items: center; background: var(--surface-2); color: var(--text-muted); font-size: 34px; }
      .prod .img img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .prod .info { padding: 8px 10px 10px; }
      .prod .info b { display: block; font-size: 13.5px; font-weight: 650; line-height: 1.25; }
      .prod .info small { display: block; margin-top: 2px; font-size: 12px; color: var(--text-muted); }
      .prod .marca { position: absolute; top: 8px; right: 8px; width: 28px; height: 28px; display: grid; place-items: center; border-radius: 50%;
        background: var(--accent); color: var(--on-accent, #fff); font-size: 17px; animation: pop .25s cubic-bezier(.3, 1.6, .5, 1); }
      .prod .ya { position: absolute; top: 8px; left: 8px; right: 8px; padding: 3px 8px; border-radius: 8px; background: var(--oro-wash); color: var(--oro-texto);
        font-size: 11.5px; font-weight: 650; text-align: center; }
      @keyframes pop { from { transform: scale(0); } to { transform: scale(1); } }
      .cant { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 0 10px 10px; }
      .cant button { width: 34px; height: 34px; border: 1px solid var(--border-strong); border-radius: 10px; background: var(--surface); color: var(--text); font-size: 18px; cursor: pointer; }
      .cant span { min-width: 20px; text-align: center; font-family: var(--mono-font); font-weight: 700; }
      .fallas { display: flex; flex-wrap: wrap; gap: 8px; }
      .falla { min-height: 44px; padding: 0 16px; border: 1.5px solid var(--border-strong); border-radius: 999px; background: var(--surface); color: var(--text);
        font: inherit; font-size: 14.5px; cursor: pointer; transition: all .15s ease; }
      .falla.on { border-color: var(--accent); background: var(--accent); color: var(--on-accent, #fff); font-weight: 650; }
      textarea.mas { width: 100%; margin-top: 14px; min-height: 80px; padding: 12px 14px; border: 1.5px solid var(--border-strong); border-radius: 14px;
        background: var(--surface); color: var(--text); font: inherit; font-size: 15px; resize: vertical; box-sizing: border-box; }
      textarea.mas:focus { outline: 0; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-wash); }
      .fotos { margin-top: 14px; }
      .opciones { display: flex; flex-direction: column; gap: 10px; }
      .opcion { display: flex; align-items: center; gap: 14px; width: 100%; padding: 16px; border: 2px solid var(--border); border-radius: 16px; background: var(--surface);
        color: var(--text); font: inherit; text-align: left; cursor: pointer; transition: border-color .15s ease; }
      .opcion.on { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-wash); }
      .opcion ion-icon { flex: none; width: 46px; height: 46px; padding: 11px; box-sizing: border-box; border-radius: 14px; background: var(--surface-2); color: var(--accent); }
      .opcion b { display: block; font-size: 15.5px; }
      .opcion small { display: block; margin-top: 2px; font-size: 13px; color: var(--text-soft); }
      .envio { display: flex; flex-direction: column; gap: 10px; margin-top: 12px; padding: 12px 14px; border-radius: 14px; background: var(--surface-2); }
      .envio .fila { display: flex; gap: 16px; flex-wrap: wrap; font-size: 14px; }
      .envio label { display: flex; align-items: center; gap: 8px; }
      .envio input[type='radio'], .envio input[type='checkbox'] { width: 18px; height: 18px; margin: 0; accent-color: var(--accent); }
      .resumen { margin-top: 18px; padding: 14px; border: 1px dashed var(--border-strong); border-radius: 14px; font-size: 14px; }
      .resumen h3 { margin: 0 0 8px; font-size: 13px; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; color: var(--text-muted); }
      .resumen p { margin: 4px 0; }
      .pie { display: flex; gap: 10px; padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); border-top: 1px solid var(--border); background: var(--surface); }
      .pie .b { flex: 1; height: 52px; font-size: 15.5px; border-radius: 14px; }
      .error { margin: 12px 0 0; color: var(--danger); font-size: 14px; }
      .listo { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 28px 8px 10px; }
      .listo svg { width: 96px; height: 96px; }
      .listo circle { fill: var(--ok-wash, var(--accent-wash)); stroke: var(--efectivo-texto, var(--accent)); stroke-width: 3; stroke-dasharray: 290; stroke-dashoffset: 290;
        animation: traza .6s ease-out forwards; }
      .listo path { fill: none; stroke: var(--efectivo-texto, var(--accent)); stroke-width: 6; stroke-linecap: round; stroke-linejoin: round;
        stroke-dasharray: 70; stroke-dashoffset: 70; animation: traza .4s .5s ease-out forwards; }
      @keyframes traza { to { stroke-dashoffset: 0; } }
      .listo h3 { margin: 16px 0 6px; font-size: 22px; font-weight: 750; }
      .listo p { margin: 0 0 4px; font-size: 14.5px; color: var(--text-soft); max-width: 420px; }
      .acciones { display: flex; flex-direction: column; gap: 10px; width: 100%; max-width: 380px; margin-top: 22px; }
      .acciones .b { height: 50px; font-size: 15px; border-radius: 14px; justify-content: center; }
      .wa { background: #25d366 !important; border-color: #25d366 !important; color: #fff !important; }
      @media (prefers-reduced-motion: reduce) {
        .anim, .prod .marca, .camara .marco::after, .cargando i { animation: none; }
        .listo circle, .listo path { animation: none; stroke-dashoffset: 0; }
      }
    `,
  ],
  template: `
    <button class="fondo" aria-label="Cerrar" tabindex="-1" (click)="cerrar.emit()"></button>
    <section class="gf" role="dialog" aria-labelledby="gf-t">
      <div class="top">
        <button class="ic" aria-label="Atrás" [disabled]="paso() === 'compra' || paso() === 'listo'" (click)="atras()"><ion-icon name="arrow-back-outline"></ion-icon></button>
        <h2 id="gf-t"><ion-icon name="shield-checkmark-outline" aria-hidden="true"></ion-icon>Nueva garantía</h2>
        <button class="ic" aria-label="Cerrar" (click)="cerrar.emit()"><ion-icon name="close-outline"></ion-icon></button>
      </div>
      @if (paso() !== 'listo') {
        <div class="pasos" aria-hidden="true">
          @for (p of pasos; track p.id; let i = $index) {
            <div [class.hecho]="i < indice()" [class.actual]="i === indice()"><i></i>{{ p.label }}</div>
          }
        </div>
      }

      <div class="cuerpo">
        @switch (paso()) {
          @case ('compra') {
            <div class="anim" [class.atras]="haciaAtras()">
              <p class="pregunta">¿De qué compra es?</p>
              <p class="sub">Escanea el QR del ticket o del rótulo, o búscala por teléfono, nombre o número de pedido.</p>
              <div class="gf-buscar">
                <label><ion-icon name="search-outline" aria-hidden="true"></ion-icon>
                  <input #campo type="search" inputmode="search" autocomplete="off" [ngModel]="texto()" (ngModelChange)="escribir($event)"
                    placeholder="Teléfono, nombre o #" aria-label="Buscar la compra" /></label>
                <button type="button" class="escanear" (click)="camaraOn() ? cerrarCamara() : abrirCamara()">
                  <ion-icon name="qr-code-outline" aria-hidden="true"></ion-icon>{{ camaraOn() ? 'Cerrar' : 'Escanear' }}</button>
              </div>
              @if (camaraOn()) {
                <div class="camara">
                  <video #video playsinline muted></video>
                  <div class="marco"></div>
                  <p>Apunta al QR del ticket o del rótulo</p>
                </div>
              }
              @if (errorCamara()) { <p class="error">{{ errorCamara() }}</p> }

              <p class="titulo-lista">{{ texto().trim() ? 'Resultados' : 'Últimas ventas del local' }}</p>
              @if (buscando() && !compras().length) {
                <div class="cargando"><i></i><i></i><i></i></div>
              } @else {
                <div class="compras">
                  @for (c of compras(); track c.id) {
                    <button type="button" class="compra" (click)="elegirCompra(c)">
                      <span class="num">#{{ c.id }}</span>
                      <strong>{{ c.cliente }}</strong>
                      <small>{{ fecha(c.fecha) }} · {{ resumenItems(c) }}</small>
                    </button>
                  } @empty {
                    <p class="vacio">{{ texto().trim() ? 'No encontramos compras entregadas con eso. Prueba con el teléfono o el número del pedido.' : 'No hay ventas recientes.' }}</p>
                  }
                </div>
              }
            </div>
          }

          @case ('producto') {
            <div class="anim" [class.atras]="haciaAtras()">
              @if (compra(); as c) {
                <div class="cliente"><span><strong>{{ c.cliente }}</strong><br />Compra #{{ c.id }} · {{ fecha(c.fecha) }}</span>
                  <button type="button" (click)="ir('compra')">Cambiar</button></div>
                <p class="pregunta">¿Cuál producto trae?</p>
                <div class="productos">
                  @for (i of c.items; track i.id) {
                    <div>
                      <button type="button" class="prod" style="width: 100%" [class.on]="!!cant()[i.id]" [disabled]="i.garantia_abierta" (click)="tocarProducto(i)"
                        [attr.aria-pressed]="!!cant()[i.id]">
                        <span class="img">@if (i.imagen) { <img [src]="i.imagen" alt="" loading="lazy" /> } @else { <ion-icon name="cube-outline"></ion-icon> }</span>
                        <span class="info"><b>{{ i.nombre }}</b><small>{{ variante(i) }}Compró {{ i.cantidad }} · {{ pesos(i.precio_venta) }}</small></span>
                        @if (cant()[i.id]) { <span class="marca"><ion-icon name="checkmark-outline"></ion-icon></span> }
                        @if (i.garantia_abierta) { <span class="ya">Ya está en garantía</span> }
                      </button>
                      @if (cant()[i.id] && i.cantidad > 1) {
                        <div class="cant">
                          <button type="button" aria-label="Menos" (click)="cambiarCant(i, -1)">−</button>
                          <span>{{ cant()[i.id] }}</span>
                          <button type="button" aria-label="Más" (click)="cambiarCant(i, 1)">+</button>
                        </div>
                      }
                    </div>
                  }
                </div>
              }
            </div>
          }

          @case ('falla') {
            <div class="anim" [class.atras]="haciaAtras()">
              <p class="pregunta">¿Qué le pasa?</p>
              <p class="sub">Toca todas las que apliquen.</p>
              <div class="fallas">
                @for (f of fallas; track f) {
                  <button type="button" class="falla" [class.on]="fallasSel().includes(f)" [attr.aria-pressed]="fallasSel().includes(f)" (click)="tocarFalla(f)">{{ f }}</button>
                }
              </div>
              <textarea class="mas" maxlength="240" [(ngModel)]="detalle" aria-label="Más detalles"
                placeholder="Cuéntanos más (opcional): desde cuándo, qué intentaron…"></textarea>
              <div class="fotos">
                <app-comprobantes-input [obligatorio]="false" titulo="Fotos del producto (opcional)" pista="Toma fotos de la falla o del daño."
                  [rutas]="fotos()" (cambio)="fotos.set($event)"></app-comprobantes-input>
              </div>
            </div>
          }

          @case ('entrega') {
            <div class="anim" [class.atras]="haciaAtras()">
              <p class="pregunta">¿Cómo llega el producto?</p>
              <div class="opciones" role="radiogroup">
                <button type="button" class="opcion" role="radio" [attr.aria-checked]="!conEnvio()" [class.on]="!conEnvio()" (click)="conEnvio.set(false)">
                  <ion-icon name="storefront-outline"></ion-icon><span><b>Lo trajo a la tienda</b><small>Queda recibido aquí. Cuando esté listo, el cliente lo recoge.</small></span>
                </button>
                <button type="button" class="opcion" role="radio" [attr.aria-checked]="conEnvio()" [class.on]="conEnvio()" (click)="conEnvio.set(true)">
                  <ion-icon name="bicycle-outline"></ion-icon><span><b>Lo recoge un mensajero</b><small>Se crea el envío con su rótulo para Despachar.</small></span>
                </button>
              </div>
              @if (conEnvio()) {
                <div class="envio">
                  <div class="campo" style="margin: 0"><label for="gf-dom">Domicilio</label>
                    <input pesos id="gf-dom" class="num" [(ngModel)]="domicilio" placeholder="$ 0" /></div>
                  @if (+(domicilio ?? 0) > 0) {
                    <div class="fila" role="radiogroup" aria-label="Quién paga el domicilio">
                      <label><input type="radio" name="gf-paga" [value]="false" [(ngModel)]="pagaCliente" />Lo paga el negocio</label>
                      <label><input type="radio" name="gf-paga" [value]="true" [(ngModel)]="pagaCliente" />Lo paga el cliente</label>
                    </div>
                  }
                  <label class="fila"><input type="checkbox" [(ngModel)]="conRotulo" />Imprimir el rótulo ahora</label>
                </div>
              }
              @if (compra(); as c) {
                <div class="resumen">
                  <h3>Revisa antes de guardar</h3>
                  <p><strong>{{ c.cliente }}</strong> · compra #{{ c.id }}</p>
                  <p>{{ elegidosTxt() }}</p>
                  <p>Falla: {{ notaFinal() }}</p>
                  @if (fotos().length) { <p>{{ fotos().length }} {{ fotos().length === 1 ? 'foto' : 'fotos' }}</p> }
                </div>
              }
            </div>
          }

          @case ('listo') {
            <div class="listo">
              <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="45" /><path d="M30 52 l14 14 l27 -30" /></svg>
              <h3>Garantía registrada</h3>
              <p>{{ elegidosTxt() }} de {{ compra()?.cliente }} quedó como <strong>Recibida en la tienda</strong>.</p>
              <p>Cuando cambie, actualízala en Cambios y garantías.</p>
              <div class="acciones">
                @if (compra()?.telefono) {
                  <a class="b wa" [href]="enlaceAviso()" target="_blank" rel="noopener"><ion-icon name="logo-whatsapp"></ion-icon>Avisarle al cliente por WhatsApp</a>
                }
                <button type="button" class="b" (click)="otra()">Registrar otra garantía</button>
                <button type="button" class="b b-pri" (click)="cerrar.emit()">Listo</button>
              </div>
            </div>
          }
        }
        @if (error()) { <p class="error" role="alert"><ion-icon name="alert-circle-outline" aria-hidden="true"></ion-icon> {{ error() }}</p> }
      </div>

      @if (paso() === 'producto' || paso() === 'falla' || paso() === 'entrega') {
        <div class="pie">
          @if (paso() === 'entrega') {
            <button type="button" class="b b-pri" [disabled]="guardando()" (click)="guardar()">{{ guardando() ? 'Guardando…' : 'Registrar garantía' }}</button>
          } @else {
            <button type="button" class="b b-pri" (click)="siguiente()">Siguiente</button>
          }
        </div>
      }
    </section>
  `,
})
export class GarantiaFacilComponent implements OnInit, OnDestroy {
  private sb = inject(SupabaseService);
  private toast = inject(ToastService);
  @Output() cerrar = new EventEmitter<void>();
  /** Se registró al menos una (para recargar la lista de atrás) */
  @Output() listo = new EventEmitter<void>();

  pasos = PASOS;
  fallas = FALLAS;
  pesos = pesos;
  paso = signal<Paso>('compra');
  haciaAtras = signal(false);
  indice = computed(() => PASOS.findIndex((p) => p.id === this.paso()));

  texto = signal('');
  compras = signal<Compra[]>([]);
  buscando = signal(false);
  compra = signal<Compra | null>(null);
  cant = signal<Record<number, number>>({});
  fallasSel = signal<string[]>([]);
  detalle = '';
  fotos = signal<string[]>([]);
  conEnvio = signal(false);
  domicilio: number | null = null;
  pagaCliente = false;
  conRotulo = true;
  error = signal('');
  guardando = signal(false);

  camaraOn = signal(false);
  errorCamara = signal('');
  private video = viewChild<ElementRef<HTMLVideoElement>>('video');
  private campo = viewChild<ElementRef<HTMLInputElement>>('campo');
  private stream: MediaStream | null = null;
  private lector: ((v: HTMLVideoElement) => Promise<string | null>) | null = null;
  private corriendo = false;
  private timer?: ReturnType<typeof setTimeout>;
  private consulta = 0;

  elegidos = computed(() => (this.compra()?.items ?? []).filter((i) => this.cant()[i.id]));
  elegidosTxt = computed(() => this.elegidos().map((i) => (this.cant()[i.id] > 1 ? this.cant()[i.id] + ' × ' : '') + i.nombre).join(', '));
  notaFinal = computed(() => {
    const d = this.detalleSig().trim();
    const f = this.fallasSel().join(', ');
    return f && d ? `${f}: ${d}` : f || d;
  });
  private detalleSig = signal('');

  constructor() {
    addIcons({
      alertCircleOutline, arrowBackOutline, bicycleOutline, checkmarkOutline, closeOutline, cubeOutline, logoWhatsapp,
      qrCodeOutline, searchOutline, shieldCheckmarkOutline, storefrontOutline,
    });
  }

  ngOnInit(): void {
    void this.buscar();
  }

  ngOnDestroy(): void {
    this.cerrarCamara();
    clearTimeout(this.timer);
  }

  // ------------------------------------------------------------------ Paso 1: la compra

  escribir(t: string): void {
    this.texto.set(t);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.buscar(), 300);
  }

  private async buscar(autoElegir = false): Promise<void> {
    const n = ++this.consulta;
    this.buscando.set(true);
    const { data, error } = await this.sb.client.rpc('garantia_buscar_compras', { p_texto: this.texto().trim() });
    if (n !== this.consulta) return;
    this.buscando.set(false);
    if (error) return this.error.set(mensajeError(error));
    this.error.set('');
    const lista = (data ?? []) as Compra[];
    this.compras.set(lista);
    // Escaneado: si es una sola compra, se sigue de una vez
    if (autoElegir && lista.length === 1) this.elegirCompra(lista[0]);
  }

  elegirCompra(c: Compra): void {
    this.cerrarCamara();
    if (this.compra()?.id !== c.id) {
      this.compra.set(c);
      const libres = c.items.filter((i) => !i.garantia_abierta);
      // Con un solo producto, ya queda elegido
      this.cant.set(libres.length === 1 ? { [libres[0].id]: 1 } : {});
      this.domicilio = Number(c.valor_domicilio) || null;
    }
    this.ir('producto');
  }

  async abrirCamara(): Promise<void> {
    this.errorCamara.set('');
    if (!navigator.mediaDevices?.getUserMedia) {
      this.errorCamara.set('Este celular no deja usar la cámara aquí. Escribe el teléfono o el número del pedido.');
      return;
    }
    try {
      this.stream = await pedirCamara();
    } catch {
      this.errorCamara.set('No se pudo abrir la cámara. Dale permiso a la app para usarla y vuelve a intentar.');
      return;
    }
    this.camaraOn.set(true);
    await new Promise((r) => setTimeout(r));
    const v = this.video()?.nativeElement;
    if (!v) return;
    v.srcObject = this.stream;
    await v.play().catch(() => undefined);
    this.lector ??= await crearLector();
    this.corriendo = true;
    void this.bucle(v);
  }

  cerrarCamara(): void {
    this.corriendo = false;
    if (this.stream) soltarCamara();
    this.stream = null;
    const v = this.video()?.nativeElement;
    if (v) v.srcObject = null;
    this.camaraOn.set(false);
  }

  private async bucle(v: HTMLVideoElement): Promise<void> {
    while (this.corriendo) {
      if (v.readyState >= 2 && this.lector) {
        const leido = await this.lector(v).catch(() => null);
        if (leido && this.corriendo) {
          navigator.vibrate?.(60);
          this.cerrarCamara();
          this.texto.set(leido);
          await this.buscar(true);
          if (!this.compras().length) this.texto.set('');
          return;
        }
      }
      await new Promise((r) => setTimeout(r, 180));
    }
  }

  // ------------------------------------------------------------------ Paso 2: el producto

  tocarProducto(i: ItemCompra): void {
    this.error.set('');
    this.cant.update((c) => {
      const n = { ...c };
      if (n[i.id]) delete n[i.id];
      else n[i.id] = 1;
      return n;
    });
  }

  cambiarCant(i: ItemCompra, d: number): void {
    this.cant.update((c) => {
      const v = Math.min(i.cantidad, (c[i.id] || 0) + d);
      const n = { ...c };
      if (v <= 0) delete n[i.id];
      else n[i.id] = v;
      return n;
    });
  }

  // ------------------------------------------------------------------ Paso 3: la falla

  tocarFalla(f: string): void {
    this.error.set('');
    this.fallasSel.update((l) => (l.includes(f) ? l.filter((x) => x !== f) : [...l, f]));
  }

  // ------------------------------------------------------------------ Navegación

  siguiente(): void {
    this.error.set('');
    if (this.paso() === 'producto') {
      if (!this.elegidos().length) return this.error.set('Toca el producto que trae el cliente.');
      return this.ir('falla');
    }
    if (this.paso() === 'falla') {
      this.detalleSig.set(this.detalle);
      if (!this.notaFinal()) return this.error.set('Marca qué le pasa o escríbelo.');
      return this.ir('entrega');
    }
  }

  atras(): void {
    const i = this.indice();
    if (i > 0) this.ir(PASOS[i - 1].id);
  }

  ir(p: Paso): void {
    const antes = PASOS.findIndex((x) => x.id === this.paso());
    const despues = PASOS.findIndex((x) => x.id === p);
    this.haciaAtras.set(despues < antes);
    this.error.set('');
    if (this.paso() === 'falla') this.detalleSig.set(this.detalle);
    if (p !== 'compra') this.cerrarCamara();
    this.paso.set(p);
    if (p === 'compra') setTimeout(() => this.campo()?.nativeElement.focus({ preventScroll: true }), 50);
  }

  // ------------------------------------------------------------------ Guardar

  async guardar(): Promise<void> {
    const c = this.compra();
    if (!c || this.guardando()) return;
    const items = this.elegidos().map((i) => ({ item_id: i.id, cantidad: this.cant()[i.id] }));
    const nota = this.notaFinal().slice(0, 300);
    this.guardando.set(true);
    this.error.set('');
    const { data: id, error } = await this.sb.client.rpc('registrar_devolucion', {
      p_pedido: c.id, p_items: items, p_tipo: 'garantia', p_motivo: 'defectuoso', p_estado_producto: 'vuelve_stock',
      p_reemplazo: false, p_reembolso: 0, p_metodo: 'efectivo', p_descontar_comision: false, p_nota: nota, p_fotos: this.fotos(),
    });
    if (error) {
      this.guardando.set(false);
      return this.error.set(mensajeError(error));
    }
    if (this.conEnvio()) {
      try {
        const n = await crearEnvioDevolucion(this.sb.client, Number(id), {
          tipo: 'garantia', pedido_id: c.id, cliente: c.cliente, cliente_telefono: c.telefono, direccion: c.direccion, barrio: c.barrio,
          fecha: new Date().toISOString(), items: this.elegidos().map((i) => ({ nombre: i.nombre, cantidad: this.cant()[i.id] })),
          nota, garantia_estado: 'recibida',
        }, Number(this.domicilio) || 0, this.conRotulo, undefined, this.pagaCliente);
        this.toast.ok(`Envío #${n} creado: escanéalo en Despachar para asignárselo al mensajero`);
      } catch (e) {
        this.toast.error('La garantía quedó, pero no se pudo crear el envío: ' + mensajeError(e));
      }
    }
    this.guardando.set(false);
    this.listo.emit();
    this.paso.set('listo');
  }

  enlaceAviso(): string {
    const c = this.compra();
    if (!c) return '';
    const nombre = c.cliente.split(' ')[0];
    const seguir = c.seguimiento ? `\n\nPuedes ver cómo va aquí: ${location.origin}/seguimiento/${c.seguimiento}` : '';
    return enlaceWhatsapp(c.telefono, `Hola ${nombre}, recibimos tu ${this.elegidosTxt()} en garantía (${this.notaFinal()}). Te avisamos apenas esté listo.${seguir}`);
  }

  otra(): void {
    this.compra.set(null);
    this.cant.set({});
    this.fallasSel.set([]);
    this.detalle = '';
    this.detalleSig.set('');
    this.fotos.set([]);
    this.conEnvio.set(false);
    this.texto.set('');
    this.paso.set('compra');
    void this.buscar();
  }

  // ------------------------------------------------------------------ Textos

  fecha(iso: string): string {
    return formatoFechaCO(iso, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  variante(i: ItemCompra): string {
    const v = [i.color, i.talla].filter(Boolean).join(' · ');
    return v ? v + ' · ' : '';
  }

  resumenItems(c: Compra): string {
    if (!c.items.length) return 'sin productos';
    const primero = c.items[0].nombre;
    return c.items.length === 1 ? primero : `${primero} y ${c.items.length - 1} más`;
  }
}
