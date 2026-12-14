/**
 * Zona horaria de las pruebas de extremo a extremo. La de la tienda es la de Toronto,
 * pero el back office siembra ventas «de hoy» entre las 7:00 y las 15:45: hace falta que,
 * en la zona de las pruebas, ya sea tarde. Se usa Toronto cuando allá son entre las 16:00
 * y las 22:59; si no, una zona fija (Etc/GMT±N, sin horario de verano) donde sean las
 * 20:00, y ejecutar.sh hace que la copia del sitio la tome como zona de la tienda (para
 * que la caja y el back office no avisen de zona). Imprime el nombre de la zona.
 */
const TIENDA = 'America/Toronto';
const ahora = new Date();
const horaTienda = Number(new Intl.DateTimeFormat('en-CA', { timeZone: TIENDA, hour: 'numeric', hourCycle: 'h23' }).format(ahora));
let zona = TIENDA;
if (horaTienda < 16 || horaTienda > 22) {
  let n = 20 - ahora.getUTCHours(); // UTC+n
  if (n > 14) n -= 24;
  zona = n === 0 ? 'Etc/UTC' : `Etc/GMT${n > 0 ? '-' : '+'}${Math.abs(n)}`; // Etc/GMT-5 es UTC+5
}
process.stdout.write(zona);
