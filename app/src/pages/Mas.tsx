import { Link } from 'react-router-dom'
import { useAuth } from '../auth'
import { useState } from 'react'
import Icono from '../components/Icono'
import { pinGuardado } from '../lib/pinGuardado'

export default function Mas() {
  const { esDueno, perfil, sesion, salir } = useAuth()
  const email = sesion?.user.email ?? ''
  const [guardado, setGuardado] = useState(() => pinGuardado.tiene(email))
  const items = [
    ...(esDueno ? [
      { to: '/resumen', n: 'grafico', t: 'Resumen del negocio', d: 'Ventas, ganancia, stock y más vendidos' },
      { to: '/importar-precios', n: 'subir', t: 'Importar precios de venta', d: 'Actualizá todos los precios desde un Excel' },
      { to: '/pedidos', n: 'camion', t: 'Pedido a proveedores', d: 'Qué pedir según ventas y stock, por WhatsApp' },
      { to: '/comparador', n: 'balanza', t: 'Comparador de proveedores', d: 'Subí listas de precios y compará' },
      { to: '/equivalencias', n: 'lista', t: 'Equivalencias de proveedores', d: 'Nombre en la factura → tu nombre corto' },
    ] : []),
    { to: '/envios', n: 'envio', t: 'Envíos', d: 'Pedidos para entregar' },
    { to: '/ajustes', n: 'ajustes', t: esDueno ? 'Ajustes' : 'Mi PIN', d: esDueno ? 'Usuarios, márgenes, Google Sheets' : 'Cambiar mi PIN' },
  ]
  return (
    <div className="space-y-3">
      <ul className="tarjeta divide-y divide-stone-100">
        {items.map((i) => (
          <li key={i.to}><Link to={i.to} className="flex items-center gap-3 px-4 py-3.5">
            <span className="w-10 h-10 rounded-xl bg-marca-claro text-marca grid place-items-center"><Icono n={i.n} /></span>
            <span className="flex-1"><b>{i.t}</b><span className="block text-sm text-stone-500">{i.d}</span></span>
            <Icono n="flecha" className="w-4 h-4 text-stone-400" />
          </Link></li>
        ))}
      </ul>
      <button onClick={() => confirm('¿Cerrar sesión?') && salir()} className="btn-secundario w-full"><Icono n="salir" /> Salir ({perfil?.nombre})</button>
      {guardado && (
        <button onClick={() => { pinGuardado.olvidar(email); setGuardado(false) }} className="w-full text-sm text-stone-500 underline">
          Olvidar mi PIN guardado en este dispositivo
        </button>
      )}
      <p className="text-center text-xs text-stone-400">Tip: en el celular, abrí el menú del navegador y elegí “Agregar a pantalla de inicio”.</p>
    </div>
  )
}
