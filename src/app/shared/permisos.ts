/**
 * Páginas de administrador que un admin le puede abrir a otra persona sin hacerla admin.
 * La clave es el final de la ruta (/app/<clave>) y la misma que revisa la base de datos
 * con public.puede(...) (ver supabase/sql/permisos_por_pagina.sql).
 */
export interface PaginaPermiso {
  clave: string;
  label: string;
  ayuda: string;
}

export const PAGINAS_PERMISO: PaginaPermiso[] = [
  { clave: 'inicio', label: 'Inicio del admin', ayuda: 'Resumen del negocio: ventas, ganancia y pendientes. Ve todos los pedidos.' },
  { clave: 'rentabilidad', label: 'Rentabilidad', ayuda: 'Ganancia por producto.' },
  { clave: 'cierre-dia', label: 'Cierre del día', ayuda: 'Hacer y anular cierres, metas y retiros del ahorro.' },
  { clave: 'gastos', label: 'Gastos', ayuda: 'Ver, registrar y quitar gastos del negocio.' },
  { clave: 'gastos-personales', label: 'Gastos personales', ayuda: 'Los gastos personales del admin.' },
  { clave: 'transferencias', label: 'Transferencias', ayuda: 'Revisar y confirmar transferencias. Ve todos los pedidos.' },
  { clave: 'cuentas', label: 'Cuentas por cobrar', ayuda: 'Entregas al costo y abonos. Ve los costos de los productos.' },
  { clave: 'deudas', label: 'Deudas', ayuda: 'Deudas con proveedores, compras y abonos. Ve los costos.' },
  { clave: 'actividad', label: 'Actividad', ayuda: 'Historial de cambios. Ve todos los pedidos.' },
  { clave: 'quietos', label: 'Productos quietos', ayuda: 'Productos que no se están vendiendo.' },
  { clave: 'cupones', label: 'Cupones', ayuda: 'Crear, cambiar y borrar cupones de descuento.' },
  { clave: 'productos', label: 'Productos', ayuda: 'Crear y editar productos, precios, fotos y videos.' },
  { clave: 'barrios', label: 'Barrios', ayuda: 'Tarifas de domicilio por barrio.' },
];

/** Acciones sueltas que el admin le puede dar a alguien (no son páginas) */
export const ACCIONES_PERMISO: PaginaPermiso[] = [
  { clave: 'cancelar-pedidos', label: 'Cancelar y reactivar pedidos', ayuda: 'Cancelar pedidos que aún no se entregan y reactivar los cancelados.' },
];

const CLAVES = new Set(PAGINAS_PERMISO.map((p) => p.clave));

/** La clave de permiso de una ruta como '/app/gastos' o 'gastos' (null si esa página no se puede dar) */
export function clavePermiso(ruta: string | undefined | null): string | null {
  const k = (ruta ?? '').replace(/^\/?app\//, '').replace(/^\//, '').split(/[/?#]/)[0];
  return CLAVES.has(k) ? k : null;
}
