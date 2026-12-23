import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { Cuadre, EstadoPedido, Nota, Pedido, Producto, TarifaDomicilio, TipoRecaudo, Usuario } from '../../shared/modelos';
import { PRODUCTO_DE_ITEM } from '../../shared/variante';
import { finDiaColombia, inicioDiaColombia } from '../../shared/fecha-colombia';

export const SELECT_PEDIDO =
  '*, vendedora:usuarios!pedidos_vendedora_id_fkey(nombre, avatar_url), mensajero:usuarios!pedidos_mensajero_id_fkey(nombre, avatar_url)';

export interface FiltroPedidos {
  estado?: EstadoPedido | null;
  /** Varios estados a la vez (tiene prioridad sobre `estado`) */
  estados?: EstadoPedido[] | null;
  texto?: string;
  /** Pedidos que tienen un producto que coincide con el texto (de idsPorProducto) */
  idsProducto?: number[] | null;
  desde?: string | null; // ISO
  hasta?: string | null; // ISO
  vendedoraId?: number | null;
  mensajeroId?: number | null;
  rotulo?: 'pendiente' | 'impreso' | null;
  conItems?: boolean;
  canal?: 'domicilio' | 'local' | null;
  tipoRecaudo?: string | null;
  pagina?: number;
  porPagina?: number;
}

export interface ItemNuevo {
  producto_id: number;
  cantidad: number;
  precio_venta: number;
  color?: string | null;
  talla?: string | null;
}

@Injectable({ providedIn: 'root' })
export class PedidosService {
  private sb = inject(SupabaseService);

  private get db() {
    return this.sb.client;
  }

  private check<T>(r: { data: T; error: unknown }): T {
    if (r.error) throw r.error;
    return r.data;
  }

  async listar(f: FiltroPedidos): Promise<{ filas: Pedido[]; total: number }> {
    const porPagina = f.porPagina ?? 50;
    const pagina = f.pagina ?? 0;
    const campos = f.conItems
      ? SELECT_PEDIDO + `, pedido_items(id, producto_id, nombre, cantidad, color, talla, ${PRODUCTO_DE_ITEM})`
      : SELECT_PEDIDO;
    let q = this.db.from('pedidos').select(campos, { count: 'exact' });
    if (f.estados?.length) q = q.in('estado', f.estados);
    else if (f.estado) q = q.eq('estado', f.estado);
    if (f.vendedoraId) q = q.eq('vendedora_id', f.vendedoraId);
    if (f.tipoRecaudo) q = q.eq('tipo_recaudo', f.tipoRecaudo);
    q = this.filtrosComunes(q, f);
    // Los alistados: el último que se alistó va primero (…3°, 2°, 1°)
    // En ruta, en el orden en que se le asignaron al mensajero
    q = f.estado === 'alistado'
      ? q.order('alistado_at', { ascending: false, nullsFirst: false }).order('id', { ascending: false })
      : f.estado === 'despachado'
        ? q.order('asignado_at', { ascending: true, nullsFirst: true }).order('id')
        : q.order('created_at', { ascending: false });
    const r = await q.range(pagina * porPagina, pagina * porPagina + porPagina - 1);
    if (r.error) throw r.error;
    return { filas: (r.data ?? []) as unknown as Pedido[], total: r.count ?? 0 };
  }

  /** Pedidos completos (con productos) por id, para imprimir rótulos */
  async conItems(ids: number[]): Promise<Pedido[]> {
    if (!ids.length) return [];
    const r = this.check(await this.db.from('pedidos').select(SELECT_PEDIDO + ', pedido_items(*)').in('id', ids));
    const porId = new Map(((r ?? []) as unknown as Pedido[]).map((p) => [p.id, p]));
    return ids.map((id) => porId.get(id)).filter((p): p is Pedido => !!p);
  }

  /** Alistados sin rótulo, en orden de alistamiento */
  async alistadosSinRotulo(): Promise<Pedido[]> {
    const r = this.check(
      await this.db
        .from('pedidos')
        .select(SELECT_PEDIDO + ', pedido_items(*)')
        .eq('estado', 'alistado')
        .is('rotulo_impreso_at', null)
        .order('alistado_at', { ascending: true, nullsFirst: true })
        .order('id')
    );
    return (r ?? []) as unknown as Pedido[];
  }

  /** Filtros que comparten la lista y los conteos: fechas, canal, mensajero, rótulo y búsqueda */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private filtrosComunes<Q extends { gte: any; lte: any; eq: any; is: any; not: any; or: any }>(q: Q, f: FiltroPedidos): Q {
    if (f.desde) q = q.gte('created_at', f.desde);
    if (f.hasta) q = q.lte('created_at', f.hasta);
    if (f.canal) q = q.eq('canal', f.canal);
    if (f.mensajeroId) q = q.eq('mensajero_id', f.mensajeroId);
    if (f.rotulo === 'pendiente') q = q.is('rotulo_impreso_at', null);
    if (f.rotulo === 'impreso') q = q.not('rotulo_impreso_at', 'is', null);
    const t = (f.texto ?? '').trim().replace(/^#/, '').replace(/[,()%]/g, ' ').trim();
    if (t) {
      const porProducto = f.idsProducto?.length ? `,id.in.(${f.idsProducto.join(',')})` : '';
      if (/^\d+$/.test(t)) q = q.or(`id.eq.${t},cliente_telefono.ilike.%${t}%${porProducto}`);
      else q = q.or(`cliente_nombre.ilike.%${t}%,barrio.ilike.%${t}%,direccion.ilike.%${t}%${porProducto}`);
    }
    return q;
  }

  /** Pedidos (los más recientes) que tienen un producto cuyo nombre contiene el texto */
  async idsPorProducto(texto: string): Promise<number[]> {
    const t = texto.trim().replace(/^#/, '').replace(/[,()%]/g, ' ').trim();
    if (t.length < 3 || /^\d+$/.test(t)) return [];
    const r = this.check(
      await this.db.from('pedido_items').select('pedido_id').ilike('nombre', `%${t}%`).order('pedido_id', { ascending: false }).limit(400)
    );
    return [...new Set(((r ?? []) as { pedido_id: number }[]).map((x) => x.pedido_id))];
  }

  /**
   * Cuántos pedidos hay en cada estado, con los mismos filtros de la lista (una sola consulta).
   * Los alistados que volvieron con novedad vienen aparte en `novedad` (no se cuentan en `alistado`).
   */
  async conteoPorEstado(
    f: Pick<FiltroPedidos, 'desde' | 'hasta' | 'canal' | 'rotulo' | 'mensajeroId' | 'texto' | 'idsProducto'> = {}
  ): Promise<Record<string, number>> {
    const t = (f.texto ?? '').trim().replace(/^#/, '').replace(/[,()%]/g, ' ').trim();
    const r = this.check(
      await this.db.rpc('conteo_pedidos', {
        p_desde: f.desde || null,
        p_hasta: f.hasta || null,
        p_canal: f.canal || null,
        p_mensajero: f.mensajeroId || null,
        p_rotulo: f.rotulo || null,
        p_texto: t || null,
        p_ids: t && f.idsProducto?.length ? f.idsProducto : null,
      })
    ) as Record<string, number> | null;
    const out: Record<string, number> = {};
    for (const e of ['por_alistar', 'novedad', 'alistado', 'despachado', 'entregado', 'cancelado']) out[e] = Number(r?.[e] ?? 0);
    return out;
  }

  async cola(estados: EstadoPedido[], mensajeroId?: number): Promise<Pedido[]> {
    let q = this.db.from('pedidos').select(SELECT_PEDIDO + ', pedido_items(*)').in('estado', estados);
    if (mensajeroId) q = q.eq('mensajero_id', mensajeroId);
    // En ruta: en el orden en que se le fueron asignando al mensajero (el primero arriba)
    q = estados.length === 1 && estados[0] === 'despachado'
      ? q.order('asignado_at', { ascending: true, nullsFirst: true }).order('id')
      : q.order('created_at', { ascending: true });
    return this.check(await q.limit(300)) as unknown as Pedido[];
  }

  async detalle(id: number): Promise<{ pedido: Pedido; notas: Nota[] }> {
    const [p, n] = await Promise.all([
      this.db.from('pedidos').select(SELECT_PEDIDO + `, pedido_items(*, ${PRODUCTO_DE_ITEM})`).eq('id', id).single(),
      this.db.from('pedido_notas').select('id, created_at, autor, nota').eq('pedido_id', id).order('created_at').order('id'),
    ]);
    return { pedido: this.check(p) as unknown as Pedido, notas: (this.check(n) ?? []) as Nota[] };
  }

  async crearVentaLocal(datos: {
    cliente_nombre: string;
    cliente_telefono: string;
    observaciones: string;
    items: ItemNuevo[];
    tipo: string;
    efectivo: number;
    transferencia: number;
    /** Vendedora a la que se le suma la venta (su ganancia); null = sin vendedora */
    vendedora: number | null;
    /** Fotos del comprobante (obligatorias con transferencia o mixto) */
    evidencias: string[];
  }): Promise<number> {
    return this.check(
      await this.db.rpc('registrar_venta_local', {
        p_cliente_nombre: datos.cliente_nombre,
        p_cliente_telefono: datos.cliente_telefono,
        p_observaciones: datos.observaciones,
        p_items: datos.items,
        p_tipo: datos.tipo,
        p_efectivo: datos.efectivo,
        p_transferencia: datos.transferencia,
        p_vendedora: datos.vendedora,
        p_evidencias: datos.evidencias,
      })
    ) as number;
  }

  async editar(
    id: number,
    datos: { cliente_nombre: string; cliente_telefono: string; direccion: string; barrio: string; observaciones: string; valor_domicilio: number; items: ItemNuevo[] }
  ): Promise<void> {
    this.check(
      await this.db.rpc('editar_pedido', {
        p_pedido: id,
        p_cliente_nombre: datos.cliente_nombre,
        p_cliente_telefono: datos.cliente_telefono,
        p_direccion: datos.direccion,
        p_barrio: datos.barrio,
        p_observaciones: datos.observaciones,
        p_valor_domicilio: datos.valor_domicilio,
        p_items: datos.items,
      })
    );
  }

  async crear(datos: {
    cliente_nombre: string;
    cliente_telefono: string;
    direccion: string;
    barrio: string;
    observaciones: string;
    valor_domicilio: number;
    items: ItemNuevo[];
  }): Promise<number> {
    return this.check(
      await this.db.rpc('crear_pedido', {
        p_cliente_nombre: datos.cliente_nombre,
        p_cliente_telefono: datos.cliente_telefono,
        p_direccion: datos.direccion,
        p_barrio: datos.barrio,
        p_observaciones: datos.observaciones,
        p_valor_domicilio: datos.valor_domicilio,
        p_items: datos.items,
      })
    ) as number;
  }

  async cambiarEstado(id: number, estado: EstadoPedido, mensajeroId: number | null = null): Promise<void> {
    this.check(await this.db.rpc('cambiar_estado', { p_pedido: id, p_estado: estado, p_mensajero: mensajeroId }));
  }

  /** No se pudo entregar: queda el motivo y el pedido sigue en ruta (reintentar) o vuelve a la tienda (devolver) */
  async reportarNovedad(id: number, motivo: string, detalle: string, accion: 'reintentar' | 'devolver'): Promise<void> {
    this.check(await this.db.rpc('reportar_novedad', { p_pedido: id, p_motivo: motivo, p_detalle: detalle, p_accion: accion }));
  }

  /** Admin: un entregado (aún sin cuadre) vuelve a En ruta para que el mensajero lo entregue de nuevo */
  async devolverEntrega(id: number): Promise<void> {
    this.check(await this.db.rpc('devolver_entrega', { p_pedido: id }));
  }

  async asignarMensajero(id: number, mensajeroId: number | null): Promise<void> {
    this.check(await this.db.rpc('asignar_mensajero', { p_pedido: id, p_mensajero: mensajeroId }));
  }

  /** Puesto (1°, 2°…) de cada alistado según el orden en que se alistó, sin importar los filtros */
  async ordenAlistados(): Promise<Map<number, number>> {
    const r = this.check(
      await this.db.from('pedidos').select('id').eq('estado', 'alistado')
        .order('alistado_at', { ascending: true, nullsFirst: true }).order('id').limit(1000)
    );
    return new Map(((r ?? []) as { id: number }[]).map((p, i) => [p.id, i + 1]));
  }

  /**
   * Puesto (1°, 2°…) de cada pedido en ruta dentro de los de su mensajero, en el orden
   * en que se le fueron asignando (no por número de pedido)
   */
  async ordenEnRuta(): Promise<Map<number, number>> {
    const r = this.check(
      await this.db.from('pedidos').select('id, mensajero_id').eq('estado', 'despachado')
        .order('asignado_at', { ascending: true, nullsFirst: true }).order('id').limit(1000)
    );
    const cuenta = new Map<number, number>();
    return new Map(((r ?? []) as { id: number; mensajero_id: number | null }[]).map((p) => {
      const n = (cuenta.get(p.mensajero_id ?? 0) ?? 0) + 1;
      cuenta.set(p.mensajero_id ?? 0, n);
      return [p.id, n];
    }));
  }

  /** Borra un pedido que no se ha entregado (solo el admin; los productos se borran con él) */
  async eliminar(id: number): Promise<void> {
    const r = await this.db.from('pedidos').delete({ count: 'exact' }).eq('id', id).neq('estado', 'entregado');
    if (r.error) throw r.error;
    if (!r.count) throw new Error('No se pudo eliminar el pedido');
  }

  /** propina = lo que el cliente transfirió de más (es del mensajero; solo se manda si hay) */
  async entregar(id: number, tipo: TipoRecaudo, efectivo: number, transferencia: number, evidencias: string[], propina = 0): Promise<void> {
    this.check(
      await this.db.rpc('entregar_pedido', {
        p_pedido: id, p_tipo: tipo, p_efectivo: efectivo, p_transferencia: transferencia, p_evidencias: evidencias,
        ...(propina > 0 ? { p_propina: propina } : {}),
      })
    );
  }

  async mensajeros(): Promise<Usuario[]> {
    const r = this.check(
      await this.db.from('usuarios').select('*').contains('roles', ['mensajero']).eq('activo', true).order('nombre')
    );
    return (r ?? []) as Usuario[];
  }

  /** Vendedoras, también las inactivas (para filtrar reportes de meses anteriores) */
  async vendedoras(): Promise<Usuario[]> {
    const r = this.check(
      await this.db.from('usuarios').select('*').contains('roles', ['vendedora']).order('activo', { ascending: false }).order('nombre')
    );
    return (r ?? []) as Usuario[];
  }

  async usuarios(): Promise<Usuario[]> {
    return (this.check(await this.db.from('usuarios').select('*').order('activo', { ascending: false }).order('nombre')) ??
      []) as Usuario[];
  }

  async productosActivos(): Promise<Producto[]> {
    return ((this.check(
      await this.db
        .from('productos')
        .select('id,nombre,sku,codigo_barras,precio_venta,precio_base,precio_compra,stock,controla_stock,imagen_url,activo,tallas,tallas_agotadas,colores:producto_colores(id,nombre,hex,imagen_url,orden,disponible)')
        .eq('activo', true)
        .order('nombre')
    ) ?? []) as Producto[]).map((p) => ({ ...p, colores: [...(p.colores ?? [])].sort((a, b) => a.orden - b.orden || a.id - b.id) }));
  }

  /** Productos (activos o no) con sus colores y tallas, para editar pedidos viejos */
  async productosPorId(ids: number[]): Promise<Producto[]> {
    return ((this.check(
      await this.db
        .from('productos')
        .select('id,nombre,sku,codigo_barras,precio_venta,precio_base,precio_compra,stock,controla_stock,imagen_url,activo,tallas,tallas_agotadas,colores:producto_colores(id,nombre,hex,imagen_url,orden,disponible)')
        .in('id', ids)
    ) ?? []) as Producto[]).map((p) => ({ ...p, colores: [...(p.colores ?? [])].sort((a, b) => a.orden - b.orden || a.id - b.id) }));
  }

  /** Barrios con su valor de domicilio (los activos de "Barrios y domicilios") */
  async barrios(): Promise<{ barrio: string; domicilio: number }[]> {
    return (this.check(await this.db.from('tarifas_domicilio').select('barrio,domicilio').eq('activo', true).order('barrio')) ?? []) as {
      barrio: string;
      domicilio: number;
    }[];
  }

  async tarifas(): Promise<TarifaDomicilio[]> {
    return (this.check(await this.db.from('tarifas_domicilio').select('id,barrio,domicilio,activo,updated_at').order('barrio')) ?? []) as TarifaDomicilio[];
  }

  async guardarTarifa(t: { id?: number; barrio: string; domicilio: number; activo: boolean }): Promise<TarifaDomicilio> {
    const fila = { barrio: t.barrio.trim(), domicilio: t.domicilio, activo: t.activo, updated_at: new Date().toISOString() };
    const q = t.id ? this.db.from('tarifas_domicilio').update(fila).eq('id', t.id) : this.db.from('tarifas_domicilio').insert(fila);
    return this.check(await q.select('id,barrio,domicilio,activo,updated_at').single()) as TarifaDomicilio;
  }

  async buscarCliente(tel: string) {
    const r = this.check(await this.db.rpc('buscar_cliente', { p_telefono: tel })) as {
      cliente_nombre: string;
      direccion: string;
      barrio: string;
      valor_domicilio: number;
      pedidos: number;
    }[];
    return r?.[0] ?? null;
  }

  /** Lo que falta por cuadrar: uno por mensajero y día de entrega (el más viejo primero) */
  async cuadresPendientes() {
    return (this.check(await this.db.rpc('cuadres_pendientes_dia')) ?? []) as {
      mensajero_id: number;
      nombre: string;
      /** Día de entrega, YYYY-MM-DD (hora Colombia) */
      fecha: string;
      pedidos: number;
      efectivo: number;
      transferencia: number;
      domicilios: number;
      desde: string;
      hasta: string;
    }[];
  }

  /** Cierra el cuadre de un mensajero de UN día de entrega (los otros días quedan pendientes) */
  async cerrarCuadre(mensajeroId: number, fecha: string): Promise<number> {
    return this.check(await this.db.rpc('cerrar_cuadre', { p_mensajero: mensajeroId, p_fecha: fecha })) as number;
  }

  /** Cuadres que entregó el mensajero y la oficina todavía no confirma (de uno o de todos) */
  async cuadresPorConfirmar(mensajeroId?: number | null): Promise<Cuadre[]> {
    let q = this.db.from('cuadres').select('*, mensajero:usuarios!cuadres_mensajero_id_fkey(nombre)').eq('estado', 'pendiente');
    if (mensajeroId) q = q.eq('mensajero_id', mensajeroId);
    return (this.check(await q.order('cerrado_at')) ?? []) as unknown as Cuadre[];
  }

  /** La oficina confirma que recibió la plata del cuadre */
  async confirmarCuadre(cuadreId: number): Promise<void> {
    this.check(await this.db.rpc('confirmar_cuadre', { p_cuadre: cuadreId }));
  }

  /** Historial por día de entrega (desde/hasta: YYYY-MM-DD), no por el día en que se cerró */
  async historialCuadres(pagina: number, mensajeroId?: number | null, desde?: string | null, hasta?: string | null): Promise<Cuadre[]> {
    let q = this.db.from('cuadres').select('*, mensajero:usuarios!cuadres_mensajero_id_fkey(nombre)').neq('estado', 'anulado');
    if (mensajeroId) q = q.eq('mensajero_id', mensajeroId);
    if (desde) q = q.gte('fecha_entrega', desde);
    if (hasta) q = q.lte('fecha_entrega', hasta);
    return (this.check(
      await q.order('fecha_entrega', { ascending: false }).order('cerrado_at', { ascending: false }).range(pagina * 30, pagina * 30 + 29)
    ) ?? []) as unknown as Cuadre[];
  }

  async pedidosDeCuadre(cuadreId: number): Promise<Pedido[]> {
    return (this.check(
      await this.db.from('pedidos').select(SELECT_PEDIDO).eq('cuadre_id', cuadreId).order('entregado_at')
    ) ?? []) as unknown as Pedido[];
  }

  /** Pedidos que entregó un mensajero en un rango (por fecha de entrega) */
  async entregadosPor(mensajeroId: number, desde: string | null, hasta: string | null): Promise<Pedido[]> {
    let q = this.db.from('pedidos').select(SELECT_PEDIDO).eq('mensajero_id', mensajeroId).eq('estado', 'entregado');
    if (desde) q = q.gte('entregado_at', desde);
    if (hasta) q = q.lte('entregado_at', hasta);
    return (this.check(await q.order('entregado_at', { ascending: false }).limit(300)) ?? []) as unknown as Pedido[];
  }

  /** Entregados sin cuadre de un mensajero; con `fecha` (YYYY-MM-DD), solo los de ese día */
  async pendientesDe(mensajeroId: number, fecha?: string): Promise<Pedido[]> {
    let q = this.db.from('pedidos').select(SELECT_PEDIDO).eq('mensajero_id', mensajeroId).eq('estado', 'entregado').is('cuadre_id', null);
    if (fecha) q = q.gte('entregado_at', inicioDiaColombia(fecha).toISOString()).lte('entregado_at', finDiaColombia(fecha).toISOString());
    return (this.check(await q.order('entregado_at')) ?? []) as unknown as Pedido[];
  }

  /**
   * Avisa cuando cambia cualquier pedido (para refrescar listas). También avisa al volver
   * a la app o al reconectarse, para traer lo que llegó mientras la conexión estaba caída.
   */
  /** Quienes están pendientes de los cambios de pedidos (comparten un solo canal) */
  private oyentes = new Set<{ cambio: () => void; alVolver: () => void }>();
  private cerrarCanal?: () => void;

  /**
   * Avisa cuando cambian los pedidos. La base de datos manda un aviso corto ("algo cambió") por
   * un solo canal compartido, en vez de revisar cada cambio para cada persona conectada.
   * Para no cansar la base de datos: si llegan muchos cambios seguidos se recarga una sola vez
   * cada 4 s, y con la app en segundo plano no se recarga nada (al volver se recarga una vez).
   */
  escuchar(cb: () => void): () => void {
    let ultimo = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const correr = () => {
      timer = undefined;
      if (document.visibilityState !== 'visible') return;
      ultimo = Date.now();
      cb();
    };
    const oyente = {
      cambio: () => {
        if (timer || document.visibilityState !== 'visible') return;
        timer = setTimeout(correr, Math.max(300, 4000 - (Date.now() - ultimo)));
      },
      alVolver: () => {
        clearTimeout(timer);
        timer = undefined;
        ultimo = Date.now();
        cb();
      },
    };
    this.oyentes.add(oyente);
    this.cerrarCanal ??= this.sb.enVivo(
      'pedidos-cambios',
      (c) => c.on('broadcast', { event: 'cambio' }, () => this.oyentes.forEach((o) => o.cambio())),
      () => this.oyentes.forEach((o) => o.alVolver()),
      true
    );
    return () => {
      clearTimeout(timer);
      this.oyentes.delete(oyente);
      if (!this.oyentes.size) {
        this.cerrarCanal?.();
        this.cerrarCanal = undefined;
      }
    };
  }

}
