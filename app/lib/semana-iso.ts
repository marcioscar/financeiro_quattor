/** Semana ISO 8601 de uma data e o ano ISO a que ela pertence. */
export function semanaIso(data = new Date()): { semana: number; ano: number } {
	const d = new Date(data);
	d.setHours(0, 0, 0, 0);
	const day = d.getDay() || 7;
	// a quinta-feira da semana define o ano ISO (29/12 pode ser semana 1 do ano seguinte)
	d.setDate(d.getDate() + 4 - day);
	const yearStart = new Date(d.getFullYear(), 0, 1);
	const semana = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
	return { semana, ano: d.getFullYear() };
}

const ymd = (d: Date) =>
	`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dm = (d: Date) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;

/** A semana atual e as `quantas - 1` seguintes, para escolher onde cadastrar. */
export function proximasSemanas(quantas = 6, hoje = new Date()) {
	const segunda = new Date(hoje);
	segunda.setHours(12, 0, 0, 0);
	segunda.setDate(segunda.getDate() - ((segunda.getDay() || 7) - 1));
	return Array.from({ length: quantas }, (_, i) => {
		const ini = new Date(segunda);
		ini.setDate(ini.getDate() + i * 7);
		const fim = new Date(ini);
		fim.setDate(fim.getDate() + 6);
		const { semana, ano } = semanaIso(ini);
		return { valor: ymd(ini), semana, ano, atual: i === 0, periodo: `${dm(ini)} a ${dm(fim)}` };
	});
}

/** "2026-12-14" → data local ao meio-dia, ou null. */
export function lerDiaLocal(v: unknown) {
	const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
	return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) : null;
}
