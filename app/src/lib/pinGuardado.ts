// PIN recordado en ESTE dispositivo (opcional, lo elige cada persona al entrar).
// Se guarda sólo en el navegador de este celular/computadora, nunca en el servidor.
const K = 'br-pin-recordado'

type Mapa = Record<string, string>
const leer = (): Mapa => { try { return JSON.parse(localStorage.getItem(K) ?? '{}') } catch { return {} } }
const ofuscar = (s: string) => btoa(s.split('').reverse().join(''))
const desofuscar = (s: string) => { try { return atob(s).split('').reverse().join('') } catch { return '' } }

export const pinGuardado = {
  obtener: (email: string) => { const v = leer()[email]; return v ? desofuscar(v) : null },
  guardar: (email: string, pin: string) => { const m = leer(); m[email] = ofuscar(pin); localStorage.setItem(K, JSON.stringify(m)) },
  olvidar: (email: string) => { const m = leer(); delete m[email]; localStorage.setItem(K, JSON.stringify(m)) },
  tiene: (email: string) => !!leer()[email],
}
