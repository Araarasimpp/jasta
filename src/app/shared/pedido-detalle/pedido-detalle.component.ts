import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { IonIcon } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { arrowBackOutline, chatbubbleEllipsesOutline, chevronForwardOutline, closeOutline, callOutline, logoWhatsapp } from 'ionicons/icons';
import { PedidosService } from '../../core/services/pedidos.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { NotificacionesService } from '../../core/services/notificaciones.service';
import { PresenciaService } from '../../core/services/presencia.service';
import { ToastService } from '../toast/toast.service';
import { DevolucionComponent } from '../devolucion/devolucion.component';
import { EntregarComponent } from '../entregar/entregar.component';
import { RotulosService } from '../rotulo/rotulos.service';
import { enlaceWhatsapp, productosDelPedido } from '../whatsapp';
import { EstadoPedido, Nota, Pedido, PedidoItem, Usuario, estadoLabel } from '../modelos';
import { mensajeError, pesos, urlImagen, urlMini } from '../formato';
import { formatoFechaCO, formatoHoraCO } from '../fecha-colombia';
import { ChatPedidoComponent } from '../chat-pedido/chat-pedido.component';
import { AvatarComponent } from '../avatar/avatar.component';
import { VisorService } from '../visor/visor.service';
import { fotoDeItem, nombreConVariante, variante } from '../variante';
import { urlsComprobantes } from '../comprobantes';
import { EsqueletoComponent } from '../esqueleto/esqueleto.component';
import { DespacharNacionalComponent } from '../envio-nacional/despachar-nacional.component';
import { CobroLinkComponent } from '../cobro-link/cobro-link.component';
import { mensajeGuia } from '../envio-nacional/envio-nacional';

/** Hoja lateral con todo el pedido y las acciones que le tocan a cada rol */
@Component({
  selector: 'app-pedido-detalle',
  standalone: true,
  imports: [EsqueletoComponent, FormsModule, IonIcon, EntregarComponent, ChatPedidoComponent, AvatarComponent, DevolucionComponent, DespacharNacionalComponent, CobroLinkComponent],
  styles: [
    `
      .resumen { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
      .total { font-size: 26px; font-weight: 600; letter-spacing: -0.03em; }
      .ruta { list-style: none; margin: -6px 0 0; padding: 0; display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
      .ruta li { display: flex; flex-direction: column; gap: 6px; font-size: 12px; font-weight: 500; color: var(--text-muted); }
      .ruta .punto { height: 4px; border-radius: 2px; background: var(--border); transition: background 300ms var(--ease); }
      .ruta li.hecho { color: var(--text-2); }
      .ruta li.hecho .punto { background: var(--text); }
      .ruta li.actual { color: var(--text); font-weight: 650; }
      .ruta li.actual:nth-child(2) .punto { background: var(--st-alistado); }
      .ruta li.actual:nth-child(3) .punto { background: var(--st-ruta); }
      .ruta li.actual:nth-child(4) .punto, .ruta li.hecho:nth-child(4) .punto { background: var(--efectivo); }
      .lineas { width: 100%; border-collapse: collapse; font-size: 13px; }
      .lineas td { padding: 5px 0; vertical-align: baseline; }
      .lineas td:last-child { text-align: right; white-space: nowrap; }
      .lineas .cant { width: 36px; color: var(--text-soft); }
      .lider { display: flex; align-items: baseline; gap: 8px; padding-right: 8px; }
      .item-nom { display: flex; flex-direction: column; gap: 1px; }
      .variante { font-size: 12px; font-weight: 600; color: var(--oro-texto); }
      .lider::after { content: ''; flex: 1; min-width: 16px; border-bottom: 1px dotted var(--border-strong); transform: translateY(-4px); }
      .lineas tfoot tr:first-child td { border-top: var(--perfora); padding-top: 9px; }
      .lineas tfoot td { color: var(--text-soft); }
      .lineas tfoot tr.fin td { padding-top: 9px; border-bottom: 3px double var(--text); color: var(--text); font-size: 15px; font-weight: 650; }
      .lineas tfoot tr.fin td:first-child { border-bottom: none; }
      .fotos { display: flex; gap: 8px; flex-wrap: wrap; }
      .fotos button { display: block; width: 88px; height: 88px; padding: 0; border-radius: var(--radius-sm); overflow: hidden;
        border: 1px solid var(--border); background: var(--surface-2); cursor: zoom-in; }
      .fotos img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .mini-foto { flex-shrink: 0; width: 30px; height: 30px; padding: 0; align-self: center; border: 1px solid var(--border);
        border-radius: 6px; overflow: hidden; background: var(--surface-2); cursor: zoom-in; }
      .mini-foto img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .lineas td { vertical-align: middle; }
      .historial { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; font-size: 13px; }
      .historial li { display: grid; grid-template-columns: 92px 1fr; gap: 10px; }
      .historial time { color: var(--text-muted); font-family: var(--mono-font); font-size: 11.5px; }
      .contacto { display: flex; gap: 6px; }
      .despachar { display: flex; gap: 8px; }
      .despachar select { flex: 1; }
      .cargando { padding: 40px 20px; color: var(--text-soft); font-size: 14px; }
      .abrir-chat { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 56px; padding: 10px 14px; border: 1px solid var(--accent-soft);
        border-radius: var(--radius-lg); background: var(--accent-wash); color: var(--text); font: inherit; text-align: left; cursor: pointer;
        transition: background 120ms var(--ease); -webkit-tap-highlight-color: transparent; }
      .abrir-chat > ion-icon:first-child { font-size: 22px; color: var(--accent); flex-shrink: 0; }
      .abrir-chat > ion-icon:last-child { margin-left: auto; color: var(--text-muted); flex-shrink: 0; }
      .abrir-chat span { display: flex; flex-direction: column; gap: 1px; font-size: 14.5px; font-weight: 600; }
      .abrir-chat small { font-size: 12.5px; font-weight: 400; color: var(--text-soft); }
      .abrir-chat .nuevo { margin-left: auto; padding: 2px 9px; border-radius: 999px; background: var(--danger); color: #fff; font-size: 11.5px; font-weight: 700; }
      .abrir-chat .nuevo + ion-icon { margin-left: 0 !important; }
      .abrir-chat:active { background: var(--accent-soft); }
      @media (hover: hover) { .abrir-chat:hover { background: var(--accent-soft); } }
      /* En el celular la ventana de chat usa casi toda la pantalla */
      /* En el celular el chat ocupa toda la pantalla, como una app de mensajes */
      @media (max-width: 760px) {
        .hoja-chat { top: 0; height: 100dvh; max-height: none; border-top: 0; border-radius: 0; padding-top: env(safe-area-inset-top); }
        .hoja-chat::before { display: none; }
        .hoja-chat .hoja-head { touch-action: auto; }
      }
      /* Cabecera del chat como en WhatsApp: foto y nombre de con quién se habla */
      .hoja-chat .hoja-head { padding-left: 10px; gap: 8px; }
      .wa { display: flex; align-items: center; gap: 10px; min-width: 0; margin-right: auto; }
      .wa-fotos { display: flex; flex-shrink: 0; }
      .wa-fotos .foto { display: flex; border-radius: 50%; box-shadow: 0 0 0 2px var(--surface); }
      .wa-fotos .foto + .foto { margin-left: -14px; }
      .wa-txt { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
      .wa-txt strong { font-size: 16px; font-weight: 650; line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .wa-txt span { font-size: 12.5px; color: var(--text-soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .wa-txt span.escribe { color: var(--accent); font-weight: 600; }
      .chat-cab { display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 14px; border: 0; border-bottom: 1px solid var(--border); background: var(--surface-2);
        color: var(--text-soft); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
      .chat-cli { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .chat-cli strong { font-weight: 650; color: var(--text); }
      .chat-cab ion-icon { flex-shrink: 0; color: var(--text-muted); }
      .chat-cab .estado { flex-shrink: 0; }
    `,
  ],
  template: `
    <button class="velo" aria-label="Cerrar" (click)="cerrar.emit()"></button>
    <aside class="hoja" [class.hoja-chat]="enChat()" role="dialog" aria-labelledby="t-pedido">
      <div class="hoja-head">
        @if (enChat()) {
          <button class="b b-icono" aria-label="Ver el pedido" (click)="vista.set('pedido')"><ion-icon name="arrow-back-outline"></ion-icon></button>
          <div class="wa">
            <span class="wa-fotos" aria-hidden="true">
              @for (c of contactos(); track c.nombre) {
                <span class="foto"><app-avatar [nombre]="c.nombre" [foto]="c.foto" [usuario]="c.id" [tam]="40"></app-avatar></span>
              }
            </span>
            <span class="wa-txt">
              <strong id="t-pedido">{{ tituloChat() }}</strong>
              @if (escribe(); as q) {
                <span class="escribe">{{ contactos().length > 1 ? q + ' está escribiendo…' : 'escribiendo…' }}</span>
              } @else {
                <span>{{ subtituloChat() }}</span>
              }
            </span>
          </div>
        } @else {
          <h2 id="t-pedido">Pedido <span class="guia guia-grande">#{{ pedidoId }}</span></h2>
        }
        <button class="b b-icono" aria-label="Cerrar" (click)="cerrar.emit()"><ion-icon name="close-outline"></ion-icon></button>
      </div>

      @if (pedido(); as p) {
        @if (enChat()) {
          <!-- Ventana de chat: solo lo justo del pedido arriba y la conversación ocupa el resto -->
          <button type="button" class="chat-cab" (click)="vista.set('pedido')" aria-label="Ver pedido completo">
            <span class="chat-cli"><strong>{{ p.cliente_nombre }}</strong> · <span class="num">{{ pesos(p.total) }}</span>@if (p.barrio) { · {{ p.barrio }} }</span>
            <span class="estado {{ p.estado }}">{{ estadoLabel(p.estado) }}</span>
            <ion-icon name="chevron-forward-outline" aria-hidden="true"></ion-icon>
          </button>
          @for (id of [pedidoId]; track id) {
            <app-chat-pedido [pedidoId]="id" [completo]="true" (escribiendo)="escribe.set($event)"></app-chat-pedido>
          }
        } @else {
        <div class="hoja-body">
          <div class="resumen">
            <span class="estado {{ p.estado }}">{{ estadoLabel(p.estado) }}</span>
            <span class="total num">{{ pesos(p.total) }}</span>
          </div>

          @if (participa()) {
            <button type="button" class="abrir-chat" (click)="vista.set('chat')">
              <ion-icon name="chatbubble-ellipses-outline" aria-hidden="true"></ion-icon>
              <span>Chat del pedido<small>Habla con {{ conQuien() }}</small></span>
              @if (avisos.pedidosConMensajes().has(pedidoId)) { <span class="nuevo">Nuevo</span> }
              <ion-icon name="chevron-forward-outline" aria-hidden="true"></ion-icon>
            </button>
          }

          @if (p.estado !== 'cancelado' && p.canal !== 'local') {
            <ol class="ruta" aria-label="Recorrido del pedido">
              @for (paso of pasos; track paso.id; let i = $index) {
                <li [class.hecho]="i <= pasoActual()" [class.actual]="i === pasoActual()">
                  <span class="punto"></span>{{ paso.label }}
                </li>
              }
            </ol>
          }

          <section>
            <h3 class="seccion-titulo">Cliente</h3>
            <dl class="datos">
              <dt>Nombre</dt><dd>{{ p.cliente_nombre }}</dd>
              <dt>Teléfono</dt>
              <dd>
                @if (p.cliente_telefono) {
                  <span class="contacto">
                    <a [href]="'tel:' + p.cliente_telefono">{{ p.cliente_telefono }}</a>
                    · <a [href]="whatsapp(p.cliente_telefono)" target="_blank" rel="noopener">WhatsApp</a>
                  </span>
                } @else { — }
              </dd>
              @if (p.seguimiento && p.estado !== 'cancelado' && !soloMensajero()) {
                <dt>Seguimiento</dt>
                <dd>
                  <span class="contacto">
                    @if (p.cliente_telefono) {
                      <a [href]="whatsappSeguimiento(p.cliente_telefono)" target="_blank" rel="noopener">Enviar enlace por WhatsApp</a> ·
                    }
                    <a href="" (click)="$event.preventDefault(); copiarSeguimiento()">Copiar enlace</a>
                  </span>
                </dd>
              }
              <dt>Dirección</dt><dd>{{ p.direccion || '—' }}</dd>
              @if (p.envio_nacional) {
                <dt>Envío a</dt><dd><strong>{{ p.destino_ciudad }}</strong>{{ p.destino_departamento ? ', ' + p.destino_departamento : '' }} · por transportadora</dd>
                <dt>Cédula</dt><dd>{{ p.destinatario_cedula || '—' }}</dd>
                @if (p.guia) {
                  <dt>Guía</dt><dd><strong>{{ p.guia }}</strong> · {{ p.transportadora }}{{ p.costo_envio ? ' · el envío costó ' + pesos(p.costo_envio) : '' }}</dd>
                }
              } @else {
                <dt>Barrio</dt><dd>{{ p.barrio || '—' }}</dd>
              }
              @if (p.observaciones) {
                <dt>Observaciones</dt><dd>{{ p.observaciones }}</dd>
              }
            </dl>
          </section>

          <section>
            <h3 class="seccion-titulo">Productos</h3>
            <table class="lineas">
              <tbody>
                @for (i of p.pedido_items ?? []; track i.id) {
                  <tr><td class="cant num">{{ i.cantidad }}×</td><td><span class="lider">@if (urlImagen(fotoDeItem(i)); as u) {<button type="button" class="mini-foto" (click)="verProducto(i)" [attr.aria-label]="'Ver foto de ' + i.nombre"><img [src]="urlMini(u)" alt="" loading="lazy" /></button>}<span class="item-nom">{{ i.nombre }}@if (variante(i); as v) {<small class="variante">{{ v }}</small>}</span></span></td><td class="num">{{ pesos(i.total) }}</td></tr>
                }
              </tbody>
              <tfoot>
                <tr><td></td><td><span class="lider">Domicilio</span></td><td class="num">{{ pesos(p.valor_domicilio) }}</td></tr>
                <tr class="fin"><td></td><td><span class="lider">Total</span></td><td class="num">{{ pesos(p.total) }}</td></tr>
              </tfoot>
            </table>
          </section>

          <section>
            <h3 class="seccion-titulo">Seguimiento</h3>
            <dl class="datos">
              <dt>Canal</dt><dd>{{ p.canal === 'local' ? 'Venta en el local' : 'Domicilio' }}</dd>
              <dt>Creado</dt><dd>{{ fecha(p.subido_at || p.created_at) }}@if (p.subido_at) { <small class="suave">(subido después de las 8 p. m.: cuenta para el día siguiente)</small> }</dd>
              <dt>Vendedora</dt><dd>{{ p.vendedora?.nombre || '—' }}</dd>
              <dt>Mensajero</dt><dd>{{ p.mensajero?.nombre || 'Sin asignar' }}</dd>
              @if (p.entregado_at) {
                <dt>Entregado</dt><dd>{{ fecha(p.entregado_at) }}</dd>
              }
              @if (!p.pagado_linea && p.cobro_estado) {
                <dt>Cobro por link</dt><dd><ion-icon class="ico" [name]="p.cobro_estado === 'rechazado' ? 'warning' : 'hourglass-outline'" aria-hidden="true"></ion-icon>{{ p.cobro_estado === 'rechazado' ? 'El pago fue rechazado: puede intentarlo otra vez con el mismo link o mándale uno nuevo' : 'Esperando que el cliente pague' }}</dd>
              }
              @if (p.pagado_linea) {
                <dt>Pago en línea</dt><dd><ion-icon class="ico" name="card" aria-hidden="true"></ion-icon>{{ pesos(p.pagado_linea) }} con Wompi desde el catálogo{{ +p.pagado_linea >= +p.total ? ': no se cobra al entregar' : '' }}</dd>
              }
              @if (p.tipo_recaudo && !p.pagado_linea) {
                <dt>Pago</dt>
                <dd>
                  {{ p.tipo_recaudo === 'mixto' ? 'Mixto' : p.tipo_recaudo === 'efectivo' ? 'Efectivo' : 'Transferencia' }}
                  @if (p.tipo_recaudo === 'mixto') {
                    · efectivo {{ pesos(p.valor_efectivo) }} · transferencia {{ pesos(p.valor_transferencia) }}
                  }
                </dd>
              }
              <dt>Rótulo</dt><dd>{{ p.rotulo_impreso_at ? 'Impreso ' + fechaCorta(p.rotulo_impreso_at) : 'Sin imprimir' }}</dd>
              <dt>Cuadre</dt><dd>{{ p.cuadre_id ? 'Cuadrado' : p.estado === 'entregado' ? 'Pendiente' : '—' }}</dd>
            </dl>
          </section>

          @if (p.evidencias?.length) {
            <section>
              <h3 class="seccion-titulo">Comprobantes</h3>
              <div class="fotos">
                @for (f of p.evidencias; track f; let i = $index) {
                  <button type="button" (click)="verComprobantes(i)" aria-label="Ver comprobante"><img [src]="comprobantes()[i]" alt="" loading="lazy" /></button>
                }
              </div>
            </section>
          }

          @if (p.envio_nacional && p.guia && !soloMensajero()) {
            <section>
              <h3 class="seccion-titulo">Avisarle al cliente</h3>
              <div class="despachar">
                @if (p.cliente_telefono) { <a class="b b-pri" [href]="whatsappGuia(p)" target="_blank" rel="noopener">Mandar la guía por WhatsApp</a> }
                <button class="b" (click)="copiarGuia(p)">Copiar mensaje</button>
              </div>
            </section>
          }

          @if (puedeAsignar()) {
            <section>
              <h3 class="seccion-titulo">{{ p.estado === 'alistado' ? 'Despachar' : 'Mensajero' }}</h3>
              <div class="despachar">
                <select class="inp" [(ngModel)]="mensajeroSel" aria-label="Mensajero">
                  <option [ngValue]="null">Elige un mensajero…</option>
                  @for (m of mensajeros(); track m.id) {
                    <option [ngValue]="m.id">{{ m.nombre }}</option>
                  }
                </select>
                @if (p.estado === 'alistado') {
                  <button class="b b-pri" [disabled]="!mensajeroSel || ocupado()" (click)="accion('despachado', mensajeroSel)">Despachar</button>
                } @else {
                  <button class="b" [disabled]="!mensajeroSel || mensajeroSel === p.mensajero_id || ocupado()" (click)="asignar()">Asignar</button>
                }
              </div>
            </section>
          }

          @if (notas().length) {
            <section>
              <h3 class="seccion-titulo">Historial</h3>
              <ul class="historial">
                @for (n of notas(); track n.id) {
                  <li><time>{{ fechaCorta(n.created_at) }}</time><span>{{ n.nota }}@if (n.autor) { <span class="suave"> · {{ n.autor }}</span> }</span></li>
                }
              </ul>
            </section>
          }
        </div>

        @if (acciones().length) {
          <div class="hoja-pie">
            @for (a of acciones(); track a.id) {
              <button class="b" [class.b-pri]="a.principal" [class.b-peligro]="a.peligro" [disabled]="ocupado()" (click)="ejecutar(a.id)">
                {{ a.label }}
              </button>
            }
          </div>
        }
        }
      } @else {
        @if (error()) { <div class="cargando">{{ error() }}</div> } @else { <div style="padding: 20px"><app-esqueleto forma="texto" [filas]="8"></app-esqueleto></div> }
      }
    </aside>

    @if (devolviendo() && pedido()) {
      <app-devolucion [pedido]="pedido()!" (cerrar)="devolviendo.set(false)" (registrado)="alDevolver()"></app-devolucion>
    }
    @if (cobrando() && pedido()) {
      <app-cobro-link [pedido]="pedido()!" (cerrar)="cobrando.set(false); cargar()"></app-cobro-link>
    }
    @if (despachandoNac() && pedido()) {
      <app-despachar-nacional [pedido]="pedido()!" (cerrar)="despachandoNac.set(false)" (despachado)="alDespacharNac()"></app-despachar-nacional>
    }
    @if (entregando() && pedido()) {
      <app-entregar [pedido]="pedido()!" (cerrar)="entregando.set(false)" (entregado)="alEntregar()"></app-entregar>
    }
  `,
})
export class PedidoDetalleComponent implements OnChanges {
  @Input({ required: true }) pedidoId!: number;
  /** Abre el pedido directo en la conversación (desde un aviso de mensaje) */
  @Input() chat = false;
  @Output() cerrar = new EventEmitter<void>();
  @Output() cambiado = new EventEmitter<void>();

  private ps = inject(PedidosService);
  private sb = inject(SupabaseService);
  private router = inject(Router);
  private toast = inject(ToastService);
  private rotulos = inject(RotulosService);
  private visor = inject(VisorService);

  pedido = signal<Pedido | null>(null);
  /** Direcciones (firmadas si son privadas) de las fotos de los comprobantes */
  comprobantes = signal<string[]>([]);
  notas = signal<Nota[]>([]);
  mensajeros = signal<Usuario[]>([]);
  error = signal('');
  ocupado = signal(false);
  entregando = signal(false);
  despachandoNac = signal(false);
  cobrando = signal(false);
  mensajeroSel: number | null = null;
  /** 'chat' = ventana de la conversación, aparte de la información del pedido */
  vista = signal<'pedido' | 'chat'>('pedido');
  /** Quién está escribiendo ahora en el chat (lo avisa el chat) */
  escribe = signal<string | null>(null);
  enChat = computed(() => this.vista() === 'chat' && this.participa());
  avisos = inject(NotificacionesService);
  presencia = inject(PresenciaService);

  pesos = pesos;
  urlImagen = urlImagen;
  urlMini = urlMini;
  fotoDeItem = fotoDeItem;
  variante = variante;
  estadoLabel = estadoLabel;

  pasos = [
    { id: 'por_alistar', label: 'Por alistar' },
    { id: 'alistado', label: 'Alistado' },
    { id: 'despachado', label: 'En ruta' },
    { id: 'entregado', label: 'Entregado' },
  ];
  pasoActual = computed(() => this.pasos.findIndex((x) => x.id === this.pedido()?.estado));

  /** La conversación la ven admin, alistamiento y la vendedora y el mensajero del pedido */
  participa = computed(() => {
    const p = this.pedido();
    const yo = this.sb.usuario()?.id;
    return !!p && (this.sb.tiene('admin', 'alistador') || p.vendedora_id === yo || p.mensajero_id === yo);
  });

  puedeAsignar = computed(() => {
    const p = this.pedido();
    return !!p && !p.envio_nacional && this.sb.tiene('admin', 'alistador') && ['por_alistar', 'alistado', 'despachado'].includes(p.estado);
  });

  acciones = computed(() => {
    const p = this.pedido();
    if (!p) return [];
    const yo = this.sb.usuario()?.id;
    const admin = this.sb.tiene('admin');
    const out: { id: string; label: string; principal?: boolean; peligro?: boolean }[] = [];
    if (p.estado === 'por_alistar' && this.sb.tiene('admin', 'alistador'))
      out.push({ id: 'alistado', label: 'Marcar alistado', principal: true });
    if (p.envio_nacional && ['por_alistar', 'alistado', 'despachado'].includes(p.estado) && this.sb.tiene('admin', 'alistador'))
      out.push({ id: 'nacional', label: 'Despachar por transportadora', principal: true });
    if (p.estado === 'despachado' && !p.envio_nacional && (admin || p.mensajero_id === yo))
      out.push({ id: 'entregar', label: 'Entregar', principal: true });
    // Cobrar por link: el admin o la vendedora del pedido
    if (p.estado !== 'cancelado' && !p.pagado_linea && !(p.canal === 'local' && p.estado === 'entregado') && (admin || (p.vendedora_id === yo && this.sb.tiene('vendedora'))))
      out.push({ id: 'cobro', label: p.cobro_estado ? 'Link de pago' : 'Cobrar por link' });
    // El admin cancela cualquiera; a quien el admin le dio el permiso, los que aún no se entregan
    if (p.estado !== 'cancelado' && (admin || (p.estado !== 'entregado' && this.sb.puede('cancelar-pedidos'))))
      out.push({ id: 'cancelado', label: 'Cancelar pedido', peligro: true });
    if (p.estado !== 'cancelado' && this.sb.tiene('admin', 'alistador'))
      out.push({ id: 'rotulo', label: p.rotulo_impreso_at ? 'Reimprimir rótulo' : 'Imprimir rótulo' });
    if (p.estado !== 'cancelado' && admin) out.push({ id: 'editar', label: 'Editar' });
    if (p.estado === 'cancelado' && this.sb.puede('cancelar-pedidos')) out.push({ id: 'por_alistar', label: 'Reactivar' });
    if (p.estado === 'entregado' && this.sb.tiene('admin', 'alistador', 'venta_local', 'cuadres'))
      out.push({ id: 'devolucion', label: 'Cambio o garantía' });
    return out;
  });

  constructor() {
    addIcons({ arrowBackOutline, chatbubbleEllipsesOutline, chevronForwardOutline, closeOutline, callOutline, logoWhatsapp });
  }

  ngOnChanges(cambios: SimpleChanges): void {
    if (cambios['chat'] || cambios['pedidoId']) this.vista.set(this.chat ? 'chat' : 'pedido');
    void this.cargar();
    if (this.sb.tiene('admin', 'alistador') && !this.mensajeros().length) {
      this.ps.mensajeros().then((m) => this.mensajeros.set(m)).catch(() => undefined);
    }
  }

  async cargar(): Promise<void> {
    try {
      const { pedido, notas } = await this.ps.detalle(this.pedidoId);
      this.pedido.set(pedido);
      void this.presencia.cargarVistos([pedido.vendedora_id, pedido.mensajero_id]);
      this.notas.set(notas);
      if (pedido.evidencias?.length) urlsComprobantes(this.sb.client, pedido.evidencias).then((u) => this.comprobantes.set(u)).catch(() => undefined);
      this.mensajeroSel = pedido.mensajero_id;
    } catch (e) {
      this.error.set('No se pudo cargar el pedido: ' + mensajeError(e));
    }
  }

  async ejecutar(id: string): Promise<void> {
    if (id === 'entregar') return this.entregando.set(true);
    if (id === 'nacional') return this.despachandoNac.set(true);
    if (id === 'cobro') return this.cobrando.set(true);
    if (id === 'devolucion') return this.devolviendo.set(true);
    if (id === 'editar') {
      void this.router.navigate(['/app/pedidos', this.pedidoId, 'editar']);
      return;
    }
    if (id === 'rotulo') {
      if (await this.rotulos.imprimir([this.pedido()!])) {
        await this.cargar();
        this.cambiado.emit();
      }
      return;
    }
    if (id === 'cancelado' && !confirm('¿Cancelar el pedido #' + this.pedidoId + '?')) return;
    await this.accion(id as EstadoPedido);
  }

  async accion(estado: EstadoPedido, mensajero: number | null = null): Promise<void> {
    this.ocupado.set(true);
    try {
      await this.ps.cambiarEstado(this.pedidoId, estado, mensajero);
      this.toast.ok(`Pedido #${this.pedidoId}: ${estadoLabel(estado).toLowerCase()}`);
      await this.cargar();
      this.cambiado.emit();
    } catch (e) {
      this.toast.error(mensajeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  async asignar(): Promise<void> {
    if (!this.mensajeroSel) return;
    this.ocupado.set(true);
    try {
      await this.ps.asignarMensajero(this.pedidoId, this.mensajeroSel);
      this.toast.ok('Mensajero asignado');
      await this.cargar();
      this.cambiado.emit();
    } catch (e) {
      this.toast.error(mensajeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  devolviendo = signal(false);

  async alDevolver(): Promise<void> {
    this.devolviendo.set(false);
    this.toast.ok(`Devolución del pedido #${this.pedidoId} registrada`);
    await this.cargar();
    this.cambiado.emit();
  }

  async alDespacharNac(): Promise<void> {
    this.despachandoNac.set(false);
    this.toast.ok(`Pedido #${this.pedidoId} enviado. Mándale la guía al cliente.`);
    await this.cargar();
    this.cambiado.emit();
  }

  whatsappGuia(p: Pedido): string {
    return enlaceWhatsapp(p.cliente_telefono, mensajeGuia(p));
  }

  async copiarGuia(p: Pedido): Promise<void> {
    try {
      await navigator.clipboard.writeText(mensajeGuia(p));
      this.toast.ok('Mensaje copiado');
    } catch {
      this.toast.error('No se pudo copiar');
    }
  }

  async alEntregar(): Promise<void> {
    this.entregando.set(false);
    this.toast.ok(`Pedido #${this.pedidoId} entregado`);
    await this.cargar();
    this.cambiado.emit();
  }

  /** Quien solo es mensajero no manda el enlace de seguimiento (ya habla con el cliente en la entrega) */
  soloMensajero = computed(() => !this.sb.tiene('admin', 'vendedora', 'alistador', 'cuadres', 'venta_local'));

  enlaceSeguimiento(): string {
    return `${location.origin}/seguimiento/${this.pedido()?.seguimiento ?? ''}`;
  }

  whatsappSeguimiento(tel: string): string {
    const p = this.pedido();
    const nombre = p?.cliente_nombre.split(' ')[0] ?? '';
    return enlaceWhatsapp(tel, `Hola ${nombre}, aquí puedes ver en qué va tu pedido #${p?.id} de Jasta: ${this.enlaceSeguimiento()}`);
  }

  async copiarSeguimiento(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.enlaceSeguimiento());
      this.toast.ok('Enlace de seguimiento copiado');
    } catch {
      this.toast.error('No se pudo copiar: ' + this.enlaceSeguimiento());
    }
  }

  whatsapp(tel: string): string {
    const p = this.pedido();
    const nombre = p?.cliente_nombre.split(' ')[0] ?? '';
    const que = p?.pedido_items?.length ? `tu pedido de ${productosDelPedido(p.pedido_items)}` : 'tu pedido';
    // El mensajero escribe en camino; los demás, desde Jasta
    const texto = this.sb.tiene('mensajero') && p?.mensajero_id === this.sb.usuario()?.id
      ? `Hola ${nombre}, soy ${this.sb.usuario()?.nombre.split(' ')[0] ?? ''}, mensajero de Jasta. Voy en camino con ${que} por ${pesos(p?.total)}.`
      : `Hola ${nombre}, te escribimos de Jasta por ${que}.`;
    return enlaceWhatsapp(tel, texto);
  }

  /** Con quién se habla en el chat (foto y nombre de la cabecera), según quién lo abre */
  contactos = computed<{ id: number | null; nombre: string; foto: string | null; rol: string }[]>(() => {
    const p = this.pedido();
    if (!p) return [];
    const yo = this.sb.usuario()?.id;
    const vend = p.vendedora_id ? { id: p.vendedora_id as number | null, nombre: p.vendedora?.nombre ?? 'Vendedora', foto: p.vendedora?.avatar_url ?? null, rol: 'Vendedora' } : null;
    const mens = p.mensajero_id ? { id: p.mensajero_id as number | null, nombre: p.mensajero?.nombre ?? 'Mensajero', foto: p.mensajero?.avatar_url ?? null, rol: 'Mensajero' } : null;
    let lista: (typeof vend)[];
    if (yo === p.mensajero_id && yo !== p.vendedora_id) lista = [vend];
    else if (yo === p.vendedora_id && yo !== p.mensajero_id) lista = [mens];
    else lista = [vend, mens];
    const quedan = lista.filter((c): c is NonNullable<typeof c> => !!c);
    return quedan.length ? quedan : [{ id: null, nombre: 'Jasta', foto: null, rol: 'Tienda' }];
  });

  tituloChat(): string {
    const c = this.contactos();
    return c.length > 1 ? c.map((x) => x.nombre.trim().split(/\s+/)[0]).join(' y ') : c[0]?.nombre ?? 'Chat';
  }

  /** Con una persona: su estado (Activo, Ausente, Desconectado · visto hace…), como en Discord; con dos, el punto de cada foto */
  subtituloChat(): string {
    const c = this.contactos();
    if (c.length === 1 && c[0].id != null) return `${this.presencia.texto(c[0].id)} · ${c[0].rol} · #${this.pedidoId}`;
    const quien = c.length > 1 ? 'Vendedora y mensajero' : c[0]?.rol ?? '';
    return `${quien} · Pedido #${this.pedidoId}`;
  }

  /** Con quién se habla en el chat, según quién lo abre */
  conQuien(): string {
    const p = this.pedido();
    const yo = this.sb.usuario()?.id;
    if (p?.mensajero_id === yo && p?.vendedora_id !== yo) return 'la vendedora y la tienda';
    if (p?.vendedora_id === yo && p?.mensajero_id !== yo) return p?.mensajero?.nombre ? `${p.mensajero.nombre.split(' ')[0]} y la tienda` : 'la tienda';
    return 'la vendedora y el mensajero';
  }

  fecha(iso: string): string {
    return formatoFechaCO(iso, { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' + formatoHoraCO(iso);
  }

  fechaCorta(iso: string): string {
    return formatoFechaCO(iso, { day: 'numeric', month: 'short' }) + ' ' + formatoHoraCO(iso);
  }

  verComprobantes(i: number): void {
    this.visor.abrir(
      this.comprobantes().map((url, n) => ({ url, titulo: `Comprobante ${n + 1} de #${this.pedidoId}` })),
      i
    );
  }

  verProducto(it: PedidoItem): void {
    const conFoto = (this.pedido()?.pedido_items ?? []).filter((x) => urlImagen(fotoDeItem(x)));
    this.visor.abrir(
      conFoto.map((x) => ({ url: urlImagen(fotoDeItem(x))!, titulo: nombreConVariante(x) })),
      conFoto.findIndex((x) => x.id === it.id)
    );
  }
}
